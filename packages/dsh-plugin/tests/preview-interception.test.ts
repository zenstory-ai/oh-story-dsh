import { describe, expect, it } from "vitest";
import { previewInterceptionProblems } from "./support/preview-interception.js";

describe("game preview interception order", () => {
  it("answers game previews from the plugin's own handler on DSH's real WebServer, ahead of DSH's route admission", async () => {
    expect(await previewInterceptionProblems()).toEqual([]);
  });
});
