import { ToolArgsError, type ToolRunContext } from "@deepseek-ai/dsh-tools";
import { describe, expect, it } from "vitest";
import { createOhStoryProductionTool } from "../src/production-tool.js";
import { OH_STORY_PRODUCTION_TOOL_NAME, validateProductionIntent } from "../src/production-intent.js";

describe("native short-drama production intent tool", () => {
  it("validates semantic focus, sequence and tracked-job intents", () => {
    expect(validateProductionIntent({
      action: "focus_target",
      episode: "剧集/EP001/",
      targetId: "SHOT-EP001-008",
      section: "shots"
    })).toEqual({ action: "focus_target", episode: "剧集/EP001", targetId: "SHOT-EP001-008", section: "shots" });
    expect(validateProductionIntent({
      action: "set_sequence",
      episode: "剧集/EP002",
      shotIds: ["SHOT-EP002-002", "SHOT-EP002-001"]
    }).shotIds).toEqual(["SHOT-EP002-002", "SHOT-EP002-001"]);
    expect(() => validateProductionIntent({ action: "focus_target", episode: "../EP001", targetId: "SHOT-001" })).toThrow(/剧集\/EP001/u);
    expect(() => validateProductionIntent({ action: "focus_target", episode: "剧集/EP001", targetId: "" })).toThrow(/targetId/u);
    expect(() => validateProductionIntent({ action: "set_sequence", episode: "剧集/EP001", shotIds: ["SHOT-A", "SHOT-A"] })).toThrow(/unique/u);
  });

  it("takes the episode of a project in a folder of the workspace, and nothing deeper or outside", () => {
    const open = (episode: string) => validateProductionIntent({ action: "open_section", episode, section: "shots" }).episode;
    expect(open("替嫁夜/剧集/EP001/")).toBe("替嫁夜/剧集/EP001");
    expect(open("剧集/EP001")).toBe("剧集/EP001");
    for (const episode of ["合集/替嫁夜/剧集/EP001", "../剧集/EP001", "./剧集/EP001", "/剧集/EP001", ".git/剧集/EP001", "交付/剧集/EP001", "替嫁夜/EP001", "替嫁夜/剧集/EP001/分镜.md"]) {
      expect(() => open(episode), episode).toThrow("<project folder>/剧集/EP001");
    }
  });

  it("reports an invalid intent as correctable tool arguments", async () => {
    const tool = createOhStoryProductionTool();
    const rejected = tool.execute({ action: "focus_target", episode: "../EP001", targetId: "SHOT-001" }, {} as ToolRunContext);
    await expect(rejected).rejects.toBeInstanceOf(ToolArgsError);
    await expect(rejected).rejects.toThrow(/剧集\/EP001/u);
  });

  describe("in a workspace with several projects", () => {
    /** A Session over these files, on this machine unless `remote`. */
    const call = (files: readonly string[], args: Record<string, unknown>, remote = false) => {
      const listDir = (path: string) => {
        const inside = files.flatMap((file) => path === "/w" ? [file] : file.startsWith(`${path.slice(3)}/`) ? [file.slice(path.length - 2)] : []);
        if (inside.length === 0) return Promise.reject(new Error("ENOENT"));
        return Promise.resolve([...new Set(inside.map((file) => file.split("/")[0]!))].map((name) => ({ name, type: inside.includes(name) ? "file" : "directory" })));
      };
      const services: Record<string, unknown> = {
        fs: { resolve: (path: string) => Promise.resolve(path.startsWith("/") ? path : `/w/${path}`), listDir },
        workingDirectory: { get: () => "/w", host: () => remote ? { id: "h", cwd: "/w" } : undefined }
      };
      const agent = { session: { header: { cwd: "/w" } }, ctx: { get: (name: string) => services[name] } };
      return createOhStoryProductionTool().execute({ action: "track_job", episode: "剧集/EP001", targetId: "SHOT-EP001-001", jobId: "j", jobKind: "image", ...args } as never, { agent, signal: new AbortController().signal } as unknown as ToolRunContext);
    };
    const two = ["甲/剧集/EP001/分镜.md", "乙/剧集/EP001/分镜.md", "资料/a.md"];

    it("records no job under an episode that does not exist, and names those that do", async () => {
      const rejected = call(two, {});
      await expect(rejected).rejects.toBeInstanceOf(ToolArgsError);
      await expect(rejected).rejects.toThrow("甲/剧集/EP001 or 乙/剧集/EP001");
      await expect(call(two, { action: "set_sequence", shotIds: ["SHOT-EP001-001"] })).rejects.toThrow("甲/剧集/EP001");
      // Media written to the wrong place does not make an episode of it.
      await expect(call([...two, "剧集/EP001/制作成果/a.png"], {})).rejects.toThrow("甲/剧集/EP001");
      await expect(call(["剧集/EP001/剧本.md"], { episode: "w/剧集/EP001" })).rejects.toThrow("episode set to 剧集/EP001.");
    });

    it("takes the exact episode, a new one, and any where it cannot look", async () => {
      await expect(call(two, { episode: "甲/剧集/EP001" })).resolves.toMatchObject({ episode: "甲/剧集/EP001" });
      await expect(call([...two, "剧集/EP001/剧本.md"], {})).resolves.toMatchObject({ episode: "剧集/EP001" });
      await expect(call(two, { episode: "甲/剧集/EP002" })).resolves.toMatchObject({ episode: "甲/剧集/EP002" });
      await expect(call(two, {}, true)).resolves.toMatchObject({ episode: "剧集/EP001" });
    });

    it("calls a job off by its ID, whatever episode it names", async () => {
      await expect(call(two, { action: "cancel_job" })).resolves.toMatchObject({ action: "cancel_job" });
    });
  });

  it("returns a canonical projection result without touching media or files", async () => {
    const tool = createOhStoryProductionTool();
    expect(tool.name).toBe(OH_STORY_PRODUCTION_TOOL_NAME);
    const result = await tool.execute({
      action: "track_job",
      episode: "剧集/EP001",
      targetId: "SHOT-EP001-003",
      jobId: "agent-job-003",
      jobKind: "video",
      expectedOutputs: 1,
      prompt: "从冻结关键帧开始运动"
    }, {} as ToolRunContext);
    expect(result).toEqual(expect.objectContaining({ action: "track_job", episode: "剧集/EP001" }));
  });
});
