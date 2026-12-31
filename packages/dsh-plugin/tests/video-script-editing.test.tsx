// @vitest-environment jsdom
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import type { GameDocumentBuffer } from "../src/client/game-workspace-types.js";
import { editTimelineLine } from "../src/client/video-documents.js";
import { VideoStudio, type VideoProject, type VideoStudioProps } from "../src/client/video-studio.js";
import { summarizeVideoProject } from "../src/video-project.js";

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
  /** The studio with the workbench's editor around it. */
  function Page({ project, over }: { readonly project: VideoProject; readonly over: Partial<VideoStudioProps> }) {
    const [tab, setTab] = useState<"preview" | "canvas" | "docs">("preview");
    const [mode, setMode] = useState<GameDocumentEditor["mode"]>("preview");
    const [selected, setSelected] = useState<string>();
    const [buffer, setBuffer] = useState<GameDocumentBuffer>({ content: SAVED, saved: SAVED, version: String(SAVED.length), source: "disk" });
    draft = buffer.content;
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
    expect(draft).toBe(SAVED.replace('"text": "一修，就是30年",', '"text": "一修，就是半辈子",').replace('"spoken_text": "一修，就是三十年"', '"spoken_text": "一修，就是半辈子"'));
    expect(JSON.parse(draft).subtitles).toEqual(JSON.parse(SAVED).subtitles);
    press("保存");
    show(projectWith(draft, 3));
    expect(host.textContent).toContain("文字已改，配音还是旧的");
    expect(onContinueInChat).not.toHaveBeenCalled();
    press("请 AI 重配这几段");
    expect(onContinueInChat).toHaveBeenCalledTimes(1);
    expect(onContinueInChat.mock.calls[0]?.[0]).toContain("第 2 段：一修，就是半辈子");
    expect(onContinueInChat.mock.calls[0]?.[0]).toContain(TIMELINE);
    press("预览");
    expect(host.querySelector('.oh-video-script-panel [data-segment-id="n2"]')?.textContent).toContain("配音还是旧的");
    expect(host.querySelector('.oh-video-script-panel [data-segment-id="n1"]')?.textContent).not.toContain("配音还是旧的");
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
