// @vitest-environment jsdom
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudioNotices } from "../src/client/conflict-notice.js";
import { draftOverDisk } from "../src/client/document-conflict.js";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import type { GameDocumentBuffer } from "../src/client/game-workspace-types.js";
import { editTimelineLine } from "../src/client/timeline-lines.js";
import { VideoStudio, type VideoProject, type VideoStudioProps } from "../src/client/video-studio.js";
import { videoRevoicePrompt } from "../src/client/video-workspace-model.js";
import { summarizeVideoProject } from "../src/video-project.js";
import { zhI18n } from "./support/i18n.js";

const ROOT = "video-recaps/老收音机";
const TIMELINE = `${ROOT}/work/timeline_v2.json`;
const FILM = `${ROOT}/work/out/final.mp4`;
const document3 = (text: string) => ({
  schema_version: 3, sources: {}, video: [],
  audio: { narration: [
    { id: "n1", at: 1.1, file: "media/vo/n1.wav", text: "里面，留着一个人的声音。", duration: 4.7279, gain: 1 },
    { id: "n2", at: 6.55, file: "media/vo/n2.wav", text, spoken_text: "一修，就是三十年", duration: 4.7314, gain: 1 }
  ] },
  subtitles: [{ id: "n1", start: 1.1, end: 5.8279, text: "里面，留着一个人的声音。" }, { id: "n2", start: 6.55, end: 11.2814, text: "一修，就是30年" }]
});
const SAVED = `${JSON.stringify(document3("一修，就是30年"), null, 1)}\n`;

const projectWith = (content: string, timelineAt = 1): VideoProject => summarizeVideoProject(ROOT, [
  { path: TIMELINE, bytes: 1, version: String(content.length), kind: "text", modified: timelineAt },
  { path: FILM, bytes: 1, version: "1", kind: "media", mimeType: "video/mp4", modified: 2 }
], { timelines: [{ path: TIMELINE, value: JSON.parse(content) }] });

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (label: string): HTMLButtonElement | undefined => [...host.querySelectorAll("button")].find((item) => item.textContent === label);
const press = (label: string): void => { act(() => { button(label)!.click(); }); };
const type = (box: HTMLTextAreaElement, text: string): void => {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, text);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

describe("改稿 in a timeline.json project", () => {
  const onContinueInChat = vi.fn();
  let draft = "";
  let change: (update: (buffer: GameDocumentBuffer) => GameDocumentBuffer) => void = () => undefined;
  /** The studio with the workbench's editor around it. */
  function Page({ project, over }: { readonly project: VideoProject; readonly over: Partial<VideoStudioProps> }) {
    const [tab, setTab] = useState<"preview" | "canvas" | "docs">("preview");
    const [mode, setMode] = useState<GameDocumentEditor["mode"]>("preview");
    const [selected, setSelected] = useState<string>();
    const [buffer, setBuffer] = useState<GameDocumentBuffer>({ content: SAVED, saved: SAVED, version: String(SAVED.length), source: "disk" });
    draft = buffer.content;
    change = setBuffer;
    const editor: GameDocumentEditor = {
      selected, mode, buffers: { [TIMELINE]: buffer }, textareaRef: createRef<HTMLTextAreaElement>(), errors: {},
      onSelect: setSelected, onMode: setMode, onEdit: (_path, content) => { setBuffer({ ...buffer, content, source: "human" }); },
      onSave: () => { setBuffer({ ...buffer, saved: buffer.content, source: "disk" }); return Promise.resolve(); },
      onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscuss: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn()
    };
    return <VideoStudio sessionId="s1" projects={[project]} files={[]} running={false} projectId={project.id} tab={tab} hidden={false} paneId="pane"
      onProject={vi.fn()} onTab={setTab} onWorkbench={vi.fn()} onCollapse={vi.fn()} chatOpen={false} onChatOpen={vi.fn()} onContinueInChat={onContinueInChat} editor={editor} {...over} />;
  }
  const show = (project: VideoProject, over: Partial<VideoStudioProps> = {}): void => { act(() => { root.render(<Page project={project} over={over} />); }); };

  it("edits the line itself, keeps every other byte, and asks the AI to speak the new words", () => {
    show(projectWith(SAVED));
    act(() => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((item) => item.textContent === "改稿")[1]!.click(); });
    const box = document.activeElement as HTMLTextAreaElement;
    expect(box.getAttribute("aria-label")).toBe("第 2 段解说");
    expect(host.textContent).toContain("成片解说稿");
    expect(host.textContent).not.toContain("schema_version");
    expect(host.textContent).toContain("这里只改文字");

    type(box, "一修，就是半辈子");
    expect(draft).toBe(SAVED.replace('"text": "一修，就是30年",', '"text": "一修，就是半辈子",'));
    expect(JSON.parse(draft).subtitles).toEqual(JSON.parse(SAVED).subtitles);
    press("保存");
    show(projectWith(draft, 3));
    expect(host.textContent).toContain("文字已改，配音还是旧的");
    // Also at the line itself: far down the script the notice is out of view.
    expect([...host.querySelectorAll(".oh-video-script-document section")].map((row) => row.textContent?.includes("文字已改 · 配音还是旧的"))).toEqual([false, true]);
    expect(onContinueInChat).not.toHaveBeenCalled();
    press("请 AI 重配这几段");
    expect(onContinueInChat).toHaveBeenCalledTimes(1);
    expect(onContinueInChat.mock.calls[0]?.[0]).toContain("第 2 段：一修，就是半辈子（原来的读法：一修，就是三十年）");
    expect(onContinueInChat.mock.calls[0]?.[0]).toContain("其他段落也不要重新配音；如果只能整篇重配，先告诉我一共几段、会重新收费，等我同意");
    expect(onContinueInChat.mock.calls[0]?.[0]).toContain(TIMELINE);
    press("预览");
    expect(host.querySelector('.oh-video-script-panel [data-segment-id="n2"]')?.textContent).toContain("配音还是旧的");
    expect(host.querySelector('.oh-video-script-panel [data-segment-id="n1"]')?.textContent).not.toContain("配音还是旧的");
  });

  it("empties a line that has a reading of its own, and brings the reading back with new words", () => {
    show(projectWith(SAVED));
    act(() => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((item) => item.textContent === "改稿")[1]!.click(); });
    const box = document.activeElement as HTMLTextAreaElement;
    type(box, "");
    expect(box.value).toBe("");
    type(box, "半辈子");
    expect(draft).toBe(SAVED.replace('"text": "一修，就是30年",', '"text": "半辈子",'));
    type(box, "");
    press("保存");
    expect(box.value).toBe("");
    // Saved without words of its own, the line shows its reading; that can be emptied as well.
    const spoken = '{"audio":{"narration":[{"at":0,"text":"","spoken_text":"三十年"}]}}';
    const emptied = editTimelineLine(spoken, 0, "", spoken)!;
    expect(JSON.parse(emptied).audio.narration[0]).toEqual({ at: 0, text: "", spoken_text: "" });
    expect(editTimelineLine(emptied, 0, "三十年", spoken)).toBe(spoken);
  });

  it("leaves the cursor in its line when the AI adds one in front", () => {
    show(projectWith(SAVED));
    act(() => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((item) => item.textContent === "改稿")[1]!.click(); });
    const box = document.activeElement as HTMLTextAreaElement;
    type(box, "一修，就是半");
    const disk = document3("一修，就是30年");
    disk.audio.narration.unshift({ id: "n0", at: 0, file: "media/vo/n0.wav", text: "新开头", duration: 1, gain: 1 });
    act(() => { change((buffer) => draftOverDisk(buffer, { content: JSON.stringify(disk), version: "2" })); });
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe("一修，就是半");
    expect(box.getAttribute("aria-label")).toBe("第 3 段解说");
    // 保存 and 讨论 go by the same box.
    expect([...host.querySelectorAll("[data-document]")]).toEqual([box]);
    type(box, "一修，就是半辈子");
    expect((JSON.parse(draft) as typeof disk).audio.narration.map((line) => line.text)).toEqual(["新开头", "里面，留着一个人的声音。", "一修，就是半辈子"]);
  });

  /** jsdom lays nothing out: a box is 100px high from `top`, and the notice covers the 48px above 692. */
  const layOut = (box: HTMLTextAreaElement, top: number): void => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const [from, to] = this === box ? [top, top + 100] : this.classList.contains("oh-game-document-notices") ? [644, 692] : [0, 700];
      return { top: from, bottom: to, height: to - from, left: 0, right: 700 } as DOMRect;
    });
  };
  const asksAgain = (): void => { act(() => { change((buffer) => draftOverDisk(buffer, { content: JSON.stringify(document3("AI 改的这句"), null, 1), version: "2" })); }); };
  const failsToSave = (): void => { act(() => { change((buffer) => ({ ...buffer, error: "没保存成功" })); }); };

  it.each([["the question", asksAgain], ["a failed save", failsToSave]])("keeps the line being written clear of %s", (_name, happens) => {
    show(projectWith(SAVED));
    act(() => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((item) => item.textContent === "改稿")[1]!.click(); });
    const box = document.activeElement as HTMLTextAreaElement;
    type(box, "一修，就是半辈子");
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(100);
    vi.spyOn(box, "clientHeight", "get").mockReturnValue(100);
    layOut(box, 590);
    happens();
    expect(host.querySelector(".oh-game-document-body")!.scrollTop).toBeGreaterThanOrEqual(690 - 644);
    expect(document.activeElement).toBe(box);
  });

  // The text box ends where the notice begins, 48px higher than before.
  it.each([
    ["shows the last line again in a text box that gives the notice room", 740, 140],
    ["shows a new last line that already stood a little below the edge", 755, 155],
    ["leaves a text box alone whose line is still in view", 600, 100],
    ["leaves a text box alone whose line had been scrolled away", 900, 100]
  ])("%s", (_name, lineEnd, scrolled) => {
    const buffer: GameDocumentBuffer = { content: "我写的", saved: "原来的", version: "1", source: "human" };
    const draw = (now: GameDocumentBuffer): void => { act(() => { root.render(<section>
      <textarea defaultValue="我写的" style={{ lineHeight: "20px" }} />
      <StudioNotices title="策划案" buffer={now} onResolve={vi.fn()} onUndo={vi.fn()} />
    </section>); }); };
    draw(buffer);
    const box = host.querySelector("textarea")!;
    box.focus();
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(lineEnd);
    vi.spyOn(box, "clientHeight", "get").mockReturnValue(600);
    box.scrollTop = 100;
    layOut(box, 44);
    draw({ ...buffer, conflict: { theirs: "AI 写的", theirsVersion: "2" } });
    expect(box.scrollTop).toBe(scrolled);
  });

  it("asks which version to keep beside the line, and compares the lines' words", () => {
    show(projectWith(SAVED));
    act(() => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((item) => item.textContent === "改稿")[1]!.click(); });
    const box = document.activeElement as HTMLTextAreaElement;
    type(box, "一修，就是半辈子");
    asksAgain();
    const question = [...host.querySelectorAll('[role="alert"]')].find((item) => item.textContent?.endsWith("用哪一版？"))!;
    expect(question.closest(".oh-game-document-notices")?.parentElement).toBe(host.querySelector(".oh-game-document-body"));
    expect(document.activeElement).toBe(box);

    press("对比两版");
    const compared = (): (string | null)[] => [...host.querySelectorAll('[role="region"][aria-label="两版对比"] p')].map((row) => row.textContent);
    expect(compared()).toEqual(["1 段相同", "我的一修，就是半辈子", "新版AI 改的这句"]);
    // Beside the JSON itself, the JSON is what is compared.
    press("高级：JSON");
    expect(compared().join()).toContain('"text": "AI 改的这句"');
  });

  it("says in view of the line why it was not saved", () => {
    show(projectWith(SAVED));
    press("文稿");
    act(() => { change((buffer) => ({ ...buffer, content: SAVED.replace("30年", "半辈子"), source: "human", error: "没保存成功" })); });
    expect(host.querySelector('.oh-game-document-notices > [role="alert"]')?.textContent).toBe("没保存成功");
  });

  it("changes the same line in the plan of a long film, and nothing else there", () => {
    const film = (text: string, spoken: string, first = "开头") => JSON.stringify({
      recap: { items: [{ id: "n1", type: "narr", text: "开头" }, { id: "n2", type: "orig", text: "原声" }, { id: "n2", type: "narr", text, spoken_text: spoken, shots: [[1.50, 2]] }] },
      audio: { narration: [{ id: "n1", at: 0, text: first }, { id: "n2", at: 3, text, spoken_text: spoken }] }
    }, null, 1);
    const saved = film("30年", "三十年").replace("1.5,", "1.50,");
    const edited = editTimelineLine(saved, 1, "半辈子", saved)!;
    expect(edited).toBe(film("半辈子", "三十年").replace("1.5,", "1.50,"));
    expect(editTimelineLine(edited, 1, "30年", saved)).toBe(saved);
    expect(editTimelineLine(film("同", "同"), 1, "改", film("同", "同"))).toBe(film("改", "改"));
  });

  it("keeps the JSON one press away", () => {
    show(projectWith(SAVED));
    press("文稿");
    expect(host.querySelector("pre")).toBeNull();
    press("高级：JSON");
    expect(host.querySelector("pre")?.textContent).toBe(SAVED);
    press("回到解说稿");
    expect(host.textContent).toContain("第 2 段");
  });

  it("changes what the voice reads only where that repeats the words shown", () => {
    const line = (text: string, spoken: string) => JSON.stringify({ audio: { narration: [{ at: 0, text, spoken_text: spoken }] } });
    expect(editTimelineLine(line("开篇", "开篇"), 0, "开场", line("开篇", "开篇"))).toBe(line("开场", "开场"));
    const tagged = line("2026开篇", "[兴奋]二零二六开篇");
    expect(editTimelineLine(tagged, 0, "2026开场", tagged)).toBe(line("2026开场", "[兴奋]二零二六开篇"));
    // Typing past the spelled-out words does not turn them into a copy.
    const passing = editTimelineLine(line("3年", "三年"), 0, "三年", line("3年", "三年"))!;
    expect(editTimelineLine(passing, 0, "三年半", line("3年", "三年"))).toBe(line("三年半", "三年"));
  });

  it("never asks for a new voice without saying for which lines", () => {
    expect(videoRevoicePrompt(zhI18n, projectWith(SAVED), [])).toContain("告诉我哪几段的文字和配音不一样，再只重做那几段配音");
  });

  it("stays on the revised script when it is saved before its film was checked", () => {
    const [first, firstFilm, film] = [`${ROOT}/work/timeline.json`, FILM, `${ROOT}/work/out/final_v2.mp4`];
    const revised = (timelineAt: number, content: string): VideoProject => summarizeVideoProject(ROOT, [
      { path: first, bytes: 1, version: "1", kind: "text", modified: 90 },
      { path: firstFilm, bytes: 1, version: "1", kind: "media", mimeType: "video/mp4", modified: 100 },
      { path: TIMELINE, bytes: 1, version: String(content.length), kind: "text", modified: timelineAt },
      { path: film, bytes: 2, version: "1", kind: "media", mimeType: "video/mp4", modified: 210 }
    ], { timelines: [{ path: first, value: document3("第一版的句子") }, { path: TIMELINE, value: JSON.parse(content) }] });
    show(revised(200, SAVED));
    act(() => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-script-panel button")].filter((item) => item.textContent === "改稿")[1]!.click(); });
    type(document.activeElement as HTMLTextAreaElement, "一修，就是半辈子");
    press("保存");
    show(revised(300, draft));
    expect(host.textContent).toContain("文字已改，配音还是旧的");
    expect(host.textContent).not.toContain("schema_version");
    expect([...host.querySelectorAll<HTMLTextAreaElement>("textarea")].map((box) => box.value)).toContain("一修，就是半辈子");
    press("预览");
    expect(host.querySelector(".oh-video-script-panel")?.textContent).not.toContain("第一版的句子");
  });

  it("brings a line back as it was saved, spelling and spoken words included", () => {
    const changed = editTimelineLine(SAVED, 1, "改了", SAVED)!;
    expect(editTimelineLine(changed, 1, "一修，就是30年", SAVED)).toBe(SAVED);
    const escaped = '{"audio":{"narration":[{"at":0,"text":"\\u6700"}]}}';
    expect(editTimelineLine(editTimelineLine(escaped, 0, "后", escaped)!, 0, "最", escaped)).toBe(escaped);
    expect(editTimelineLine(escaped, 0, '引"号', escaped)).toBe('{"audio":{"narration":[{"at":0,"text":"引\\"号"}]}}');
    expect(editTimelineLine(escaped, 3, "没有", escaped)).toBeUndefined();
    expect(editTimelineLine("{", 0, "坏", escaped)).toBeUndefined();
  });

  it("says that a film can be watched while its Session goes on, and asks for a check afterwards", () => {
    const pill = (): string | undefined => host.querySelector(".oh-video-stage-pill")?.textContent;
    const project = projectWith(SAVED);
    show(project, { sessionRunning: true });
    expect(pill()).toBe("成片待体检");
    // A write of this project puts it in work for as long as the Session runs.
    show(project, { sessionRunning: true, running: true });
    show(project, { sessionRunning: true });
    expect(pill()).toBe("可以先看 · 仍在制作");
    show(project, { sessionRunning: false });
    expect(pill()).toBe("成片待体检");
    press("请 AI 体检");
    expect(onContinueInChat).toHaveBeenLastCalledWith(expect.stringContaining(FILM));
  });
});

describe("the empty video page", () => {
  it("says where the footage goes, and starts with a video that is already there", () => {
    const onContinueInChat = vi.fn();
    const show = (footage: readonly string[]): void => {
      act(() => { root.render(<VideoStudio sessionId="s1" projects={[]} files={[]} running={false} projectId={undefined} tab="preview" hidden={false} paneId="pane" folder="我的作品" footage={footage}
        onProject={vi.fn()} onTab={vi.fn()} onWorkbench={vi.fn()} onCollapse={vi.fn()} chatOpen={false} onChatOpen={vi.fn()} onContinueInChat={onContinueInChat} editor={{} as GameDocumentEditor} />); });
    };
    show([]);
    expect(host.textContent).toContain("把原片放进「我的作品」文件夹");
    show(["老收音机.mp4"]);
    press("用 老收音机.mp4 做解说");
    expect(onContinueInChat).toHaveBeenCalledWith("我想做一条视频解说，原片是：老收音机.mp4。");
  });
});
