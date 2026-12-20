import { describe, expect, it } from "vitest";
import { readMediaSettings, removeMediaSetting, resolveMediaSettings, saveMediaSetting } from "../src/media-credentials.js";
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
