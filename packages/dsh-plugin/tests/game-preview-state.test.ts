import { describe, expect, it } from "vitest";
import {
  appendRuntimeError,
  clearRuntimeError,
  onlyMissingFiles,
  formatRuntimeErrorPrompt,
  formatRuntimeErrorsPrompt,
  gamePreviewStatus as previewStatus,
  normalizeRuntimeError,
  previewUrls,
  runtimeErrorText,
  type GamePreviewObservation
} from "../src/client/game-preview-state.js";
import { gameProjectTitle } from "../src/workspace-route.js";
import { enI18n, zhI18n } from "./support/i18n.js";

const settled: GamePreviewObservation = { frameLoaded: true, frameError: false, probe: "ok", building: false, pending: false, isolated: true };
/** The status with its label as a Chinese reader sees it. */
const gamePreviewStatus = (state: GamePreviewObservation): { readonly tone: string; readonly label: string } => {
  const { tone, label } = previewStatus(state);
  return { tone, label: zhI18n.t(label) };
};

describe("game preview status", () => {
  it("reports a loaded build as ready", () => {
    expect(gamePreviewStatus(settled)).toEqual({ tone: "ready", label: "预览已载入" });
    expect(gamePreviewStatus({ ...settled, isolated: false }).label).toContain("暂不支持本地存档");
  });

  it("reports a failed probe for the build on screen as an error", () => {
    expect(gamePreviewStatus({ ...settled, probe: "failed" }).tone).toBe("error");
    expect(gamePreviewStatus({ ...settled, frameLoaded: false, frameError: true }).tone).toBe("error");
  });

  it("does not let an iframe load hide a failure the probe saw", () => {
    expect(gamePreviewStatus({ ...settled, frameLoaded: true, probe: "failed" }).tone).toBe("error");
  });

  // Audit 2026-10-19 #15: the red dot sat beside a working game while a newer build waited.
  it("shows a waiting new version, not a failure, once a newer build replaced the one that failed", () => {
    expect(gamePreviewStatus({ ...settled, probe: "failed", pending: true })).toEqual({ tone: "loading", label: "新版本已就绪 · 由你决定何时载入" });
    expect(gamePreviewStatus({ ...settled, pending: true })).toEqual({ tone: "ready", label: "新版本已就绪 · 由你决定何时载入" });
  });

  it("shows the Agent's rewrite in progress instead of a failure caused by it", () => {
    expect(gamePreviewStatus({ ...settled, probe: "failed", building: true }).tone).toBe("building");
  });

  it("waits for the frame before claiming the build is loaded", () => {
    expect(gamePreviewStatus({ ...settled, frameLoaded: false, probe: "pending" })).toEqual({ tone: "loading", label: "正在载入预览…" });
  });

  it("surfaces runtime errors even after iframe load and clears cleanly on retry", () => {
    const failedStatus = gamePreviewStatus({ ...settled, runtimeError: "ReferenceError: player is not defined" });
    expect(failedStatus.tone).toBe("error");
    expect(failedStatus.label).toContain("运行报错");
    expect(gamePreviewStatus({ ...settled, runtimeError: clearRuntimeError() })).toEqual({ tone: "ready", label: "预览已载入" });
    expect(gamePreviewStatus({ ...settled, runtimeError: "boom", building: true }).tone).toBe("building");
    expect(gamePreviewStatus({ ...settled, runtimeError: "boom", pending: true })).toEqual({ tone: "loading", label: "新版本已就绪 · 由你决定何时载入" });
    expect(normalizeRuntimeError("  ")).toBeNull();
    expect(normalizeRuntimeError(null)).toBeNull();
    expect(normalizeRuntimeError({
      type: "oh-story:game-preview-error",
      message: "ReferenceError: player is not defined",
      filename: "http://localhost:3180/app/main.js",
      lineno: 42,
      colno: 13
    })).toBe("ReferenceError: player is not defined (http://localhost:3180/app/main.js:42:13)");
    expect(normalizeRuntimeError({
      type: "oh-story:game-preview-error",
      message: "Resource failed to load: http://localhost:3180/app/missing.png",
      filename: "http://localhost:3180/app/missing.png"
    })).toBe("Resource failed to load: http://localhost:3180/app/missing.png");
    // The signed preview address is long and says nothing; the file does.
    const address = "http://localhost:3180/oh-story/game-preview/eyJzZXNzaW9u.c2ln";
    const absent = normalizeRuntimeError({ message: `Resource failed to load: ${address}/styles.css`, filename: `${address}/styles.css` })!;
    expect(zhI18n.text(runtimeErrorText(absent))).toBe("缺少 styles.css");
    expect(enI18n.text(runtimeErrorText(absent))).toBe("Missing styles.css");
    expect(runtimeErrorText("TypeError: x")).toBe("TypeError: x");
    expect(normalizeRuntimeError({ message: "TypeError: x", filename: `${address}/src/%E4%B8%BB.js?build=2`, lineno: 4, colno: 2 })).toBe("TypeError: x (src/主.js:4:2)");
    expect(onlyMissingFiles([absent])).toBe(true);
    expect(onlyMissingFiles([absent, "TypeError: x"])).toBe(false);
    expect(gamePreviewStatus({ ...settled, unfinished: true })).toEqual({ tone: "building", label: "正在更新 · 还有文件没写完" });
    expect(normalizeRuntimeError({
      type: "oh-story:game-preview-error",
      message: "Unhandled promise rejection"
    })).toBe("Unhandled promise rejection");
    expect(normalizeRuntimeError({ type: "oh-story:game-preview-error", message: "   " })).toBeNull();
    expect(normalizeRuntimeError(["not an error"])).toBeNull();
    expect(formatRuntimeErrorPrompt(zhI18n, "雪夜渡", "TypeError: x")).toContain("雪夜渡");
    expect(formatRuntimeErrorPrompt(zhI18n, "雪夜渡", "TypeError: x")).toContain("TypeError: x");

    // Multi-error runtime log deduplicates and caps at 10 (retaining newest).
    let list: readonly string[] = [];
    list = appendRuntimeError(list, null);
    list = appendRuntimeError(list, "   ");
    expect(list).toEqual([]);
    list = appendRuntimeError(list, "Err 1");
    expect(appendRuntimeError(list, "Err 1")).toBe(list);
    for (let i = 2; i <= 12; i += 1) {
      list = appendRuntimeError(list, `Err ${String(i)}`);
    }
    expect(list).toHaveLength(10);
    expect(list[0]).toBe("Err 3");
    expect(list.at(-1)).toBe("Err 12");

    expect(formatRuntimeErrorsPrompt(zhI18n, "雪夜渡", ["TypeError: x"])).toBe(formatRuntimeErrorPrompt(zhI18n, "雪夜渡", "TypeError: x"));
    const multiPrompt = formatRuntimeErrorsPrompt(zhI18n, "雪夜渡", ["TypeError: x", "ReferenceError: y"]);
    expect(multiPrompt).toContain("2 条运行报错");
    expect(multiPrompt).toContain("1. TypeError: x");
    expect(multiPrompt).toContain("2. ReferenceError: y");
    expect(formatRuntimeErrorsPrompt(enI18n, "雪夜渡", ["TypeError: x", absent])).toBe("\"雪夜渡\" hit 2 runtime errors in the game preview. Find the cause of each and fix them:\n1. TypeError: x\n2. Missing styles.css");
  });
});

describe("game preview URLs", () => {
  it("frames the other loopback alias under both http and https while probing the page's own origin", () => {
    const urls = previewUrls("/oh-story/game-preview/s/p/index.html", "v1", 2, "http://127.0.0.1:3180");
    expect(urls.isolated).toBe(true);
    expect(new URL(urls.href).origin).toBe("http://localhost:3180");
    expect(new URL(urls.probeHref).origin).toBe("http://127.0.0.1:3180");
    expect(new URL(urls.href).search).toBe(new URL(urls.probeHref).search);
    expect(new URL(urls.href).searchParams.get("build")).toBe("v1");

    const httpsFromIp = previewUrls("/oh-story/game-preview/s/p/index.html", "v2", 0, "https://127.0.0.1:8443");
    expect(httpsFromIp.isolated).toBe(true);
    expect(new URL(httpsFromIp.href).origin).toBe("https://localhost:8443");
    expect(new URL(httpsFromIp.probeHref).origin).toBe("https://127.0.0.1:8443");

    const httpsFromLocalhost = previewUrls("/oh-story/game-preview/s/p/index.html", "v2", 0, "https://localhost:8443");
    expect(httpsFromLocalhost.isolated).toBe(true);
    expect(new URL(httpsFromLocalhost.href).origin).toBe("https://127.0.0.1:8443");
    expect(new URL(httpsFromLocalhost.probeHref).origin).toBe("https://localhost:8443");
  });

  it("is not isolated on a host without a loopback alias", () => {
    const urls = previewUrls("/oh-story/game-preview/s/p/index.html", "v1", 0, "https://dsh.example.test");
    expect(urls.isolated).toBe(false);
    expect(urls.href).toBe(urls.probeHref);
  });
});

describe("game project title", () => {
  it("drops the brief label, its separator and the work's 书名号", () => {
    // Audit 2026-10-19 #17: rendered as 「我的项目 · — 《雪夜渡》」 and 「《— 《雪夜渡》》」.
    expect(gameProjectTitle("# PRODUCT_BRIEF — 《雪夜渡》\n\n## 一句话", "xue-ye-du")).toBe("雪夜渡");
    expect(gameProjectTitle("# PRODUCT_BRIEF · 雪夜渡", "id")).toBe("雪夜渡");
    expect(gameProjectTitle("# Product Brief: Snow Ferry", "id")).toBe("Snow Ferry");
    expect(gameProjectTitle("# 《雪夜渡》", "id")).toBe("雪夜渡");
    expect(gameProjectTitle("# 产品简报｜[audit]末班来电", "id")).toBe("[audit]末班来电");
  });

  it("keeps 书名号 that do not wrap the whole name", () => {
    expect(gameProjectTitle("# 《雪夜渡》改编试玩", "id")).toBe("《雪夜渡》改编试玩");
  });

  it("falls back to the project directory", () => {
    expect(gameProjectTitle(undefined, "xue-ye-du")).toBe("xue-ye-du");
    expect(gameProjectTitle("# PRODUCT_BRIEF", "xue-ye-du")).toBe("xue-ye-du");
    expect(gameProjectTitle("正文没有标题", "xue-ye-du")).toBe("xue-ye-du");
  });
});
