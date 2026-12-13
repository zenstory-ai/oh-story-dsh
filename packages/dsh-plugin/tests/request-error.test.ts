import { describe, expect, it } from "vitest";
import { routeErrorBody, WorkspaceRequestError } from "../src/client/request-error.js";

describe("workbench route error bodies", () => {
  it("reads the { code: 'oh-story/<reason>', message } body every route answers with", () => {
    expect(routeErrorBody({ code: "oh-story/stale-version", message: "文件已在磁盘上更新。" }))
      .toEqual({ code: "oh-story/stale-version", message: "文件已在磁盘上更新。" });
  });

  it("does not mistake the legacy { error } body, foreign codes or blank messages for a route error", () => {
    expect(routeErrorBody({ error: "Oh Story route not found." })).toBeUndefined();
    expect(routeErrorBody({ code: "session/not-found", message: "x" })).toBeUndefined();
    expect(routeErrorBody({ code: "oh-story/internal", message: "  " })).toBeUndefined();
    expect(routeErrorBody(undefined)).toBeUndefined();
    expect(routeErrorBody("oh-story/internal")).toBeUndefined();
  });

  it("keeps the code on the thrown request error so the editor can branch on it", () => {
    const error = new WorkspaceRequestError(412, "文件已在磁盘上更新。", "oh-story/stale-version");
    expect(error.code).toBe("oh-story/stale-version");
    expect(error.status).toBe(412);
  });
});
