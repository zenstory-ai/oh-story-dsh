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
