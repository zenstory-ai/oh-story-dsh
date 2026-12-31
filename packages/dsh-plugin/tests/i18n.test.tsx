// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CHINESE, errorText, I18nContext, I18nStore, message, pluralMessage, UiError, useI18n, type I18n, type PlainKey } from "../src/client/i18n.js";
import { ConflictNotice } from "../src/client/conflict-notice.js";
import { WorkbenchErrorBoundary } from "../src/client/workbench-error-boundary.js";
import { enI18n, localeService, renderInLanguage, zhI18n } from "./support/i18n.js";

describe("texts", () => {
  it("fills placeholders, also with text of its own language", () => {
    const failed = message("shared.detail.reason", { message: message("shared.request.failed"), reason: { en: "disk full", zh: "磁盘已满" } });
    expect(zhI18n.text(failed)).toBe("DSH 没能完成这次请求，请稍后重试。（磁盘已满）");
    expect(enI18n.text(failed)).toBe("DSH could not complete this request. Try again later. (disk full)");
    expect(enI18n.t("shared.draft.label", { title: "剧本" })).toBe("剧本 local draft");
    expect(zhI18n.t("shared.draft.label", { title: "$& {title}" })).toBe("$& {title} 本地草稿");
  });

  it("shows a file's own words as they are", () => {
    expect(enI18n.text("第三章 {count}")).toBe("第三章 {count}");
    expect(enI18n.text({ en: "Final cut", zh: "成片" })).toBe("Final cut");
    expect(zhI18n.text({ en: "Final cut", zh: "成片" })).toBe("成片");
  });

  it("has a text of its own for one thing, also when it is decided before it is shown", () => {
    expect([1, 2, 0].map((count) => enI18n.plural("shared.conflict.sameParagraphs", count))).toEqual([
      "1 paragraph is the same", "2 paragraphs are the same", "0 paragraphs are the same"
    ]);
    expect(zhI18n.plural("shared.conflict.sameParagraphs", 1)).toBe("1 段相同");
    expect(enI18n.text(pluralMessage("shared.conflict.sameParagraphs", 1))).toBe("1 paragraph is the same");
  });

  it("joins an enumeration and puts elements into a sentence", () => {
    expect(zhI18n.list(["甲", message("shared.failed")])).toBe("甲、失败");
    expect(enI18n.list(["A", message("shared.failed")])).toBe("A, Failed");
    const sentence = (i18n: I18n): string => renderToStaticMarkup(<p>{i18n.rich("shared.canvas.node", { kind: <b>K</b>, title: "T" })}</p>);
    expect(sentence(zhI18n)).toBe("<p><b>K</b>：T</p>");
    expect(sentence(enI18n)).toBe("<p><b>K</b>: T</p>");
  });

  it("keeps the text of an error for the reader and Chinese for the log", () => {
    const error = new UiError(message("shell.session.unavailable"));
    expect(error.message).toBe("DSH 会话当前不可用。");
    expect(enI18n.text(errorText(error))).toBe("The DSH session is not available right now.");
    expect(errorText(new TypeError("Failed to fetch"))).toBe("Failed to fetch");
    expect(errorText("closed")).toBe("closed");
  });

  it("checks keys and placeholders when it is compiled", () => {
    const labels: Readonly<Record<"done" | "failed", PlainKey>> = { done: "shared.completed", failed: "shared.failed" };
    expect(CHINESE.t(labels.done)).toBe("已完成");
    const misuse = (): void => {
      // @ts-expect-error - the placeholder is missing
      CHINESE.t("shared.draft.label");
      // @ts-expect-error - the placeholder has another name
      message("shared.draft.label", { name: "x" });
      // @ts-expect-error - no such text
      CHINESE.t("shared.nothing");
      // @ts-expect-error - the text has a placeholder, so a table cannot hold it
      const table: PlainKey = "shared.draft.label"; void table;
      // @ts-expect-error - the text has no form for one
      CHINESE.plural("shared.failed", 1);
      // @ts-expect-error - count is passed on its own
      pluralMessage("shared.conflict.sameParagraphs", 1, { count: 1 });
    };
    expect(misuse).toBeTypeOf("function");
  });
});

describe("the interface's language", () => {
  it("is Chinese without DSH's locale service, follows it while it is there and is Chinese again after", () => {
    const store = new I18nStore();
    const { service, setLocale, listeners } = localeService("en");
    const changed = vi.fn();
    store.subscribe(changed);
    expect(store.getSnapshot()).toBe(CHINESE);
    const disconnect = store.connect(service);
    const english = store.getSnapshot();
    expect([english.language, english.t("shared.save")]).toEqual(["en", "Save"]);
    setLocale("zh");
    // Hooks that depend on the object run again although DSH's bound function stays the same.
    expect(store.getSnapshot()).not.toBe(english);
    expect(store.getSnapshot().t("shared.save")).toBe("保存");
    disconnect();
    expect(store.getSnapshot()).toBe(CHINESE);
    expect(listeners.size).toBe(0);
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("switches what is on screen without mounting it again", () => {
    const store = new I18nStore();
    const { service, setLocale } = localeService("zh");
    store.connect(service);
    const mounted = vi.fn(() => "draft");
    const Label = () => { const { t } = useI18n(); return <textarea aria-label={t("shared.save")} defaultValue={mounted()} />; };
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => { root.render(<I18nContext.Provider value={store}><Label /></I18nContext.Provider>); });
    const box = host.querySelector("textarea")!;
    box.value = "unsaved";
    expect(box.getAttribute("aria-label")).toBe("保存");
    act(() => { setLocale("en"); });
    expect(host.querySelector("textarea")).toBe(box);
    expect([box.getAttribute("aria-label"), box.value]).toEqual(["Save", "unsaved"]);
    act(() => { root.unmount(); });
  });

  it("reaches the shared widgets, and a view that failed to render", () => {
    const buffer = { content: "a", saved: "b", source: "human", version: "1", conflict: { theirs: "c", theirsVersion: "2" } } as const;
    const notice = <ConflictNotice title="剧本" buffer={buffer} onResolve={() => undefined} onUndo={() => undefined} />;
    expect(renderInLanguage("zh", notice)).toContain("「剧本」刚被改过，可能是 AI 写的。用哪一版？");
    expect(renderInLanguage("en", notice)).toContain("&quot;剧本&quot; was just changed, possibly by the AI.");

    const store = new I18nStore();
    const { service, setLocale } = localeService("zh");
    store.connect(service);
    const Broken = (): never => { throw new Error("no shots"); };
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => { root.render(<I18nContext.Provider value={store}><WorkbenchErrorBoundary><Broken /></WorkbenchErrorBoundary></I18nContext.Provider>); });
    expect(host.textContent).toBe("创作工作台渲染遇到问题no shots重新加载视图");
    act(() => { setLocale("en"); });
    expect(host.textContent).toBe("Workbench could not be shownno shotsReload view");
    act(() => { root.unmount(); });
    log.mockRestore();
  });
});
