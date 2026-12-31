import { describe, expect, it } from "vitest";
import { CHINESE } from "../src/client/i18n.js";
import { failureDetail, json, routeErrorBody, WorkspaceRequestError } from "../src/client/request-error.js";
import { enI18n } from "./support/i18n.js";

describe("workbench route error bodies", () => {
  it("reads the { code: 'oh-story/<reason>', message } body every route answers with", () => {
    expect(routeErrorBody({ code: "oh-story/stale-version", message: "文件已在磁盘上更新。" }))
      .toEqual({ code: "oh-story/stale-version", message: "文件已在磁盘上更新。" });
  });

  it("takes the message in both languages, and shows the one of the interface", async () => {
    const message = { en: "The file is too large.", zh: "文件太大。" };
    expect(routeErrorBody({ code: "oh-story/too-large", message })).toEqual({ code: "oh-story/too-large", message });
    expect(routeErrorBody({ code: "oh-story/too-large", message: { en: "The file is too large." } })).toBeUndefined();
    expect(routeErrorBody({ code: "oh-story/too-large", message: { en: " ", zh: "文件太大。" } })).toBeUndefined();
    const reason = await json(Response.json({ code: "oh-story/too-large", message }, { status: 413 })).catch((error: unknown) => error);
    expect(enI18n.text(failureDetail(reason))).toBe("The file is too large. (oh-story/too-large, HTTP 413)");
    expect(CHINESE.text(failureDetail(reason))).toBe("文件太大。（oh-story/too-large，HTTP 413）");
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

  it("puts a plain sentence before every technical reason", async () => {
    const failure = async (response: Response): Promise<string> => CHINESE.text(failureDetail(await json(response).catch((reason: unknown) => reason)));
    const type = { headers: { "content-type": "application/json" } };
    expect(await failure(new Response("<h1>Bad gateway</h1>", { status: 502 }))).toBe("DSH 没能完成这次请求，请稍后重试。（HTTP 502）");
    expect(await failure(Response.json({ code: "oh-story/too-large", message: "文件太大。" }, { status: 413 }))).toBe("文件太大。（oh-story/too-large，HTTP 413）");
    expect(await failure(new Response("<html>", { headers: { "content-type": "text/html" } }))).toBe("DSH 返回的内容读不出来，请刷新页面再试。（不是 JSON：text/html）");
    expect(await failure(new Response("{", type))).toBe("DSH 返回的内容读不出来，请刷新页面再试。（JSON 不完整）");
    expect(CHINESE.text(failureDetail(new TypeError("Failed to fetch")))).toBe("连不上 DSH，请确认它还在运行。（Failed to fetch）");
  });
});
