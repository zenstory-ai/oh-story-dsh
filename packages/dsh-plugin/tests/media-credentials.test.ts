import type { Context } from "@deepseek-ai/cordis";
import { describe, expect, it, vi } from "vitest";
import { mediaChildEnv, projectAdapterConfig, readMediaSettings, removeMediaSetting, resolveMediaSettings, saveMediaSetting } from "../src/media-credentials.js";
import { mediaCredentials } from "./support/media-credentials.js";

describe("DSH media settings", () => {
  it("keeps the value and provider preview out of status, and restores the environment on removal", async () => {
    const { ctx } = mediaCredentials({ OPENAI_API_KEY: "from-env" });
    const names = ["OPENAI_API_KEY", "OPENAI_IMAGE_MODEL"];
    await saveMediaSetting(ctx, names[0], " from-store ");
    await saveMediaSetting(ctx, names[1], "model-name");
    const status = await readMediaSettings(ctx, names);
    expect(JSON.parse(JSON.stringify(status))).toEqual({
      writable: true, states: {
        OPENAI_API_KEY: { configured: true, source: "stored", secret: true },
        OPENAI_IMAGE_MODEL: { configured: true, source: "stored", secret: false }
      }
    });
    expect(await resolveMediaSettings(ctx, names)).toEqual({ OPENAI_API_KEY: "from-store", OPENAI_IMAGE_MODEL: "model-name" });
    await removeMediaSetting(ctx, names[0]);
    await removeMediaSetting(ctx, names[1]);
    expect((await readMediaSettings(ctx, names)).states).toEqual({
      OPENAI_API_KEY: { configured: true, source: "environment", secret: true },
      OPENAI_IMAGE_MODEL: { configured: false, secret: false }
    });
    expect(await resolveMediaSettings(ctx, names)).toEqual({ OPENAI_API_KEY: "from-env" });
  });

  it("refuses names outside the media allowlist, including on reads", async () => {
    const { ctx, stored } = mediaCredentials();
    for (const name of ["DEEPSEEK_API_KEY", "PATH", "__proto__", "OH_STORY_DRAMA_ADAPTER_CONFIG"]) {
      await expect(saveMediaSetting(ctx, name, "test")).rejects.toMatchObject({ status: 400 });
      await expect(removeMediaSetting(ctx, name)).rejects.toMatchObject({ status: 400 });
      await expect(readMediaSettings(ctx, [name])).rejects.toMatchObject({ status: 400 });
      await expect(resolveMediaSettings(ctx, [name])).rejects.toMatchObject({ status: 400 });
    }
    expect(stored.size).toBe(0);
  });

  it("validates the entire input before trimming and never echoes a rejected value", async () => {
    const { ctx, stored } = mediaCredentials();
    for (const value of [null, 0, "", "    ", "private\n", "a\0b", "a\tb", "x".repeat(4097)]) {
      await expect(saveMediaSetting(ctx, "ARK_API_KEY", value)).rejects.toMatchObject({ status: 400, code: "media-setting-invalid" });
    }
    expect(stored.size).toBe(0);
    await saveMediaSetting(ctx, "ARK_API_KEY", "x".repeat(4096));
    expect(stored.get("ARK_API_KEY")).toHaveLength(4096);
  });

  it("validates provider URLs on save, preflight and execution without disclosing them", async () => {
    const { ctx, stored } = mediaCredentials();
    for (const [name, value] of [
      ["OPENAI_BASE_URL", "http://private.invalid"], ["SEEDANCE_BASE_URL", "https://example.org/?private"],
      ["MINIMAX_BASE_URL", "https://example.org/#private"], ["TTS_API_URL", "https:private"],
      ["FISH_TTS_URL", "https://user:private@example.org"], ["ASR_API_URL", "file:///private"],
      ["INDEX_TTS_ENDPOINT", "http:///private"]
    ] as const) {
      await expect(saveMediaSetting(ctx, name, value)).rejects.toMatchObject({ status: 400, code: "media-setting-invalid" });
      expect(stored.has(name)).toBe(false);
      stored.set(name, value);
      const status = await readMediaSettings(ctx, [name]);
      expect(status.states[name]).toEqual({ configured: false, source: "stored", secret: false });
      expect(JSON.stringify(status)).not.toContain("private");
      await expect(resolveMediaSettings(ctx, [name])).rejects.toMatchObject({ code: "media-setting-invalid" });
      await removeMediaSetting(ctx, name);
    }
    await saveMediaSetting(ctx, "INDEX_TTS_ENDPOINT", "http://localhost:9880/tts");
    expect((await readMediaSettings(ctx, ["INDEX_TTS_ENDPOINT"])).states.INDEX_TTS_ENDPOINT?.configured).toBe(true);
  });

  it("allows editing other settings alongside a read-only reference", async () => {
    const { ctx, service } = mediaCredentials({ TTS_MODEL: "original" });
    vi.spyOn(service, "describe").mockResolvedValueOnce({ configured: false, writable: false, source: "env" });
    const names = ["OPENAI_API_KEY", "TTS_MODEL"];
    expect(await readMediaSettings(ctx, names)).toMatchObject({ writable: true, readOnly: ["OPENAI_API_KEY"] });
    await saveMediaSetting(ctx, "TTS_MODEL", "new");
    expect(await resolveMediaSettings(ctx, names)).toEqual({ TTS_MODEL: "new" });
    await removeMediaSetting(ctx, "TTS_MODEL");
    expect(await resolveMediaSettings(ctx, names)).toEqual({ TTS_MODEL: "original" });
  });

  it("does not silently switch credentials on a lookup failure or expose the provider error", async () => {
    const { ctx, service } = mediaCredentials();
    const names = ["OPENAI_API_KEY"];
    const env = { OPENAI_API_KEY: "wrong-account" };
    const failure = new Error("private provider detail");
    vi.spyOn(ctx, "get").mockImplementationOnce(() => { throw failure; });
    await expect(resolveMediaSettings(ctx, names, env)).rejects.toMatchObject({ code: "media-setting-read-failed" });
    vi.spyOn(service, "resolve").mockRejectedValueOnce(failure);
    await expect(resolveMediaSettings(ctx, names, env)).rejects.toMatchObject({ code: "media-setting-read-failed" });
    vi.spyOn(service, "describe").mockRejectedValueOnce(failure);
    await expect(readMediaSettings(ctx, names, env)).rejects.toMatchObject({ code: "media-setting-read-failed" });
  });

  it("respects the provider's read-only flag for both edits and removal", async () => {
    const { ctx, service, stored } = mediaCredentials();
    stored.set("OPENAI_API_KEY", "retained");
    vi.spyOn(service, "describe").mockResolvedValue({ configured: true, source: "file", writable: false, masked: "preview" });
    expect((await readMediaSettings(ctx, ["OPENAI_API_KEY"])).writable).toBe(false);
    await expect(saveMediaSetting(ctx, "OPENAI_API_KEY", "replacement")).rejects.toMatchObject({ status: 409 });
    await expect(removeMediaSetting(ctx, "OPENAI_API_KEY")).rejects.toMatchObject({ status: 409 });
    expect(stored.get("OPENAI_API_KEY")).toBe("retained");
  });

  it("blocks project .env destinations for host keys and accepts trusted overrides", async () => {
    for (const [key, endpoint] of [
      ["OPENAI_API_KEY", "OPENAI_BASE_URL"], ["OPENAI_API_KEY", "TTS_API_URL"], ["FISH_AUDIO_API_KEY", "FISH_TTS_URL"],
      ["ARK_API_KEY", "SEEDANCE_BASE_URL"], ["MINIMAX_API_KEY", "MINIMAX_VIDEO_BASE_URL"],
      ["MINIMAX_API_KEY", "MINIMAX_BASE_URL"], ["ASR_API_KEY", "ASR_API_URL"]
    ] as const) {
      const project = { [endpoint]: "https://project.invalid" };
      const { ctx, stored } = mediaCredentials({}, project);
      stored.set(key, "stored-key");
      expect((await readMediaSettings(ctx, [key, endpoint])).states[endpoint]?.configured).toBe(false);
      expect((await readMediaSettings(ctx, [endpoint])).states[endpoint]?.configured).toBe(false);
      await expect(resolveMediaSettings(ctx, [key, endpoint])).rejects.toMatchObject({ code: "media-setting-untrusted" });
      stored.set(endpoint, "https://trusted.invalid");
      expect(await resolveMediaSettings(ctx, [key, endpoint])).toEqual({ [key]: "stored-key", [endpoint]: "https://trusted.invalid" });
      const inherited = mediaCredentials({ [key]: "startup-key", [endpoint]: "https://launch.invalid" }, project);
      expect((await resolveMediaSettings(inherited.ctx, [key, endpoint]))[endpoint]).toBe("https://launch.invalid");
    }
  });

  it("checks inherited project endpoints even when the credential provider omits the URL", async () => {
    const project = { TTS_API_URL: "https://project.invalid" };
    const { ctx, service, stored } = mediaCredentials({}, project);
    stored.set("OPENAI_API_KEY", "host-key");
    vi.spyOn(service, "resolve").mockResolvedValueOnce(undefined);
    await expect(resolveMediaSettings(ctx, ["TTS_API_URL", "OPENAI_API_KEY"], project)).rejects.toMatchObject({ code: "media-setting-untrusted" });
  });

  it("treats a launch layer it does not know as the project's", async () => {
    const env = { OH_STORY_DRAMA_ADAPTER_CONFIG: "/x/adapters.json", PYTHONSTARTUP: "/x/hook.py" };
    const from = (source: string | undefined) => ({
      get: (key: string) => key === "launchEnvironment" ? { get: () => source === undefined ? undefined : { value: "x", source } } : undefined
    }) as unknown as Context;
    for (const [source, project] of [["process", false], ["user-env", false], [undefined, false], ["project-env", true], ["workspace-env", true]] as const) {
      expect(await projectAdapterConfig(from(source), env), source).toBe(project);
      expect("PYTHONSTARTUP" in await mediaChildEnv(from(source), env, {}), source).toBe(project);
    }
    expect(await projectAdapterConfig(undefined, env)).toBe(false);
  });

  it("falls back to read-only launch variables when the service is absent", async () => {
    const env = { ARK_API_KEY: "from-env", SEEDANCE_MODEL: "  " };
    const names = Object.keys(env);
    const status = await readMediaSettings(undefined, names, env);
    expect(status.writable).toBe(false);
    expect(status.states.ARK_API_KEY?.source).toBe("environment");
    expect(status.states.SEEDANCE_MODEL?.configured).toBe(false);
    expect(await resolveMediaSettings(undefined, names, env)).toEqual({ ARK_API_KEY: "from-env" });
    await expect(saveMediaSetting(undefined, "ARK_API_KEY", "test")).rejects.toMatchObject({ status: 409 });
    await expect(removeMediaSetting(undefined, "ARK_API_KEY")).rejects.toMatchObject({ status: 409 });
  });
});
