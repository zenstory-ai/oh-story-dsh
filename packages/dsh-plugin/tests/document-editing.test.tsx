// @vitest-environment jsdom
import { act, createRef, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useAgentFollow } from "../src/client/agent-follow.js";
import { diffParagraphs, reopenConflict, settleConflict } from "../src/client/document-conflict.js";
import { documentFormat } from "../src/client/document-content.js";
import { DocumentHeader, DocumentNotices, readingModes } from "../src/client/document-header.js";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import type { GameDocumentBuffer } from "../src/client/game-workspace-types.js";
import { VideoDocuments } from "../src/client/video-documents.js";
import type { VideoProject } from "../src/client/video-workspace-model.js";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom does not implement it.
  HTMLElement.prototype.showPopover = () => undefined;
});

const roots: Root[] = [];
afterEach(() => {
  act(() => { for (const root of roots.splice(0)) root.unmount(); });
  document.body.innerHTML = "";
});

function render(node: React.ReactNode): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => { root.render(node); });
  return host;
}
const button = (host: Element, label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  if (found === undefined) throw new Error(`${label} is not offered: ${host.textContent ?? ""}`);
  return found;
};

const path = "正文/第1章_军宣新星.md";
const draft = "第一段\r\n我改的这段\r\n第三段\r\n";
const asked: GameDocumentBuffer = {
  content: draft, saved: "第一段\r\n旧的\r\n第三段\r\n", version: "1", source: "human",
  conflict: { theirs: "第一段\n新写的这段\n第三段\n", theirsVersion: "2" }
};

describe("a document changed under an unsaved draft", () => {
  let current: GameDocumentBuffer;
  function Notices() {
    const [buffer, setBuffer] = useState(asked);
    current = buffer;
    return <DocumentNotices selected={path} buffer={buffer} onResolveConflict={(keepLocal) => { setBuffer(settleConflict(buffer, keepLocal)); }} onUndoConflict={() => { setBuffer(reopenConflict(buffer)); }} />;
  }

  it("names the document by its title and takes 用新版本 back byte for byte", () => {
    const host = render(<Notices />);
    expect(host.querySelector('[role="alert"]')?.textContent).toBe("「第1章 军宣新星」刚被改过，可能是 AI 写的。用哪一版？");
    expect(host.innerHTML).not.toMatch(/磁盘|正文\//u);
    const useNew = button(host, "用新版本");
    useNew.focus();
    act(() => { useNew.click(); });
    expect(current).toMatchObject({ content: asked.conflict!.theirs, source: "disk", version: "2" });
    expect(host.textContent).toBe("已换成新版本撤销");
    expect(document.activeElement).toBe(button(host, "撤销"));
    act(() => { button(host, "撤销").click(); });
    expect(current).toEqual(asked);
    expect(document.activeElement).toBe(button(host, "用新版本"));
  });

  it("says what saving will do after 留我的版本, and takes that back too", () => {
    const host = render(<Notices />);
    act(() => { button(host, "留我的版本").click(); });
    // The kept draft takes the new version's line endings; 撤销 still returns the original text.
    expect(current).toMatchObject({ content: draft.replaceAll("\r\n", "\n"), saved: asked.conflict!.theirs, version: "2", source: "human" });
    expect(host.textContent).toBe("按保存后会替换新版本撤销");
    act(() => { button(host, "撤销").click(); });
    expect(current).toEqual(asked);
  });

  it("compares the two versions paragraph by paragraph, read-only", () => {
    const host = render(<Notices />);
    expect(button(host, "对比两版").getAttribute("aria-expanded")).toBe("false");
    act(() => { button(host, "对比两版").click(); });
    const rows = [...host.querySelectorAll<HTMLElement>('[role="region"] p')].map((row) => [row.dataset.side, row.textContent]);
    expect(rows).toEqual([["same", "1 段相同"], ["mine", "我的我改的这段"], ["theirs", "新版新写的这段"], ["same", "1 段相同"]]);
    expect(host.querySelector("textarea, input")).toBeNull();
  });

  it("keeps the rejected text while the Agent writes the file again", () => {
    const buffersRef = { current: { [path]: settleConflict(asked, false) } as Record<string, GameDocumentBuffer> };
    const activity = { callId: "call", name: "write", argsRaw: "", stage: "running", path, operation: "replace-file", oldText: undefined, newText: "AI 又写了一版", replaceAll: false } as const;
    const props: Parameters<typeof useAgentFollow>[0] = {
      writes: { runningCalls: [], activities: [activity], settledMutation: undefined, settledMutationTurn: undefined, liveTurn: undefined },
      agent: { normalizedActivities: [{ activity, path }], activityPaths: new Set([path]), settledPath: undefined, activity, activityPath: path },
      documents: { buffersRef, setBuffers: (update) => { buffersRef.current = typeof update === "function" ? update(buffersRef.current) : update; } },
      paused: false, cwd: "/书", workbench: "story", selected: path, expandPath: vi.fn(), revealPath: vi.fn(), reload: vi.fn(),
      useStore: ((select: (memory: object) => unknown) => select({})) as Parameters<typeof useAgentFollow>[0]["useStore"],
      actions: {} as Parameters<typeof useAgentFollow>[0]["actions"]
    };
    function Follow() { useAgentFollow(props); return null; }
    render(<Follow />);
    expect(buffersRef.current[path]).toMatchObject({ content: "AI 又写了一版", source: "agent", settled: { draft } });
  });

  it("shows the line being written again when the question takes its room", () => {
    const page = (buffer: GameDocumentBuffer) => <section>
      <DocumentNotices selected={path} buffer={buffer} onResolveConflict={vi.fn()} onUndoConflict={vi.fn()} />
      <textarea defaultValue={draft} style={{ lineHeight: "20px" }} />
    </section>;
    const host = render(page({ ...asked, conflict: undefined }));
    const box = host.querySelector("textarea")!;
    box.focus();
    box.scrollTop = 100;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ height: 48 } as DOMRect);
    vi.spyOn(Element.prototype, "scrollHeight", "get").mockReturnValue(740);
    vi.spyOn(box, "clientHeight", "get").mockReturnValue(600);
    act(() => { roots.at(-1)!.render(page(asked)); });
    expect(box.scrollTop).toBe(140);
    expect(document.activeElement).toBe(box);
    vi.restoreAllMocks();
  });

  it("only says the Agent is writing while there is no second version yet", () => {
    const host = render(<DocumentNotices selected={path} buffer={{ ...asked, conflict: {} }} onResolveConflict={vi.fn()} onUndoConflict={vi.fn()} />);
    expect(host.textContent).toBe("AI 正在改「第1章 军宣新星」，你没保存的改动不会被覆盖。");
    expect(host.querySelector("button")).toBeNull();
  });
});

describe("paragraph comparison", () => {
  it("keeps shared paragraphs between two changes apart from them", () => {
    expect(diffParagraphs("a\nb\nc\nd\n", "a\nB\nc\nd\ne\n")).toEqual([
      { side: "same", count: 1 }, { side: "mine", text: "b" }, { side: "theirs", text: "B" }, { side: "same", count: 2 }, { side: "theirs", text: "e" }
    ]);
    expect(diffParagraphs("a\r\n\r\nb", "a\nb\n")).toEqual([{ side: "same", count: 2 }]);
  });

  it("stays quick for two long texts that share nothing", () => {
    const text = (name: string): string => Array.from({ length: 20_000 }, (_, index) => `${name}${String(index)}`).join("\n");
    const start = performance.now();
    expect(diffParagraphs(text("甲"), text("乙"))).toHaveLength(40_000);
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

describe("document header", () => {
  const editorRef = createRef<HTMLTextAreaElement>();
  const onSave = vi.fn();
  const onDiscuss = vi.fn();
  const human: GameDocumentBuffer = { content: "新", saved: "旧", version: "1", source: "human" };
  let show: (buffer: GameDocumentBuffer) => void;
  function Header({ initial, mode }: { readonly initial: GameDocumentBuffer; readonly mode: "preview" | "source" }) {
    const [buffer, setBuffer] = useState(initial);
    show = setBuffer;
    const format = documentFormat(path);
    return <>
      <DocumentHeader
        hidden={false} workbench="story" selected={path} buffer={buffer} format={format} justSaved={false}
        modes={readingModes({ previewable: format.previewable, buffer, media: false, showProduction: false })}
        editorMode={mode} panelId="panel" editorRef={editorRef} onMode={vi.fn()} onSave={onSave} onDiscuss={onDiscuss}
      />
      <div id="panel">{mode === "source" && <textarea ref={editorRef} />}</div>
    </>;
  }

  it("keeps 保存 in place and focused while saving, then hands the focus to the editor", () => {
    const host = render(<Header initial={human} mode="source" />);
    const save = button(host, "保存");
    save.focus();
    act(() => { save.click(); show({ ...human, saving: true }); });
    expect(document.activeElement).toBe(save);
    expect(save.textContent).toBe("保存中…");
    expect(save.disabled).toBe(false);
    act(() => { save.click(); });
    expect(onSave).toHaveBeenCalledExactlyOnceWith(path);
    act(() => { show({ content: "新", saved: "新", version: "2", source: "disk" }); });
    expect(host.querySelector(".oh-story-save")).toBeNull();
    expect(document.activeElement).toBe(editorRef.current);
  });

  it("hands the focus to the reading mode when no editor is on screen, and leaves it alone elsewhere", () => {
    const host = render(<Header initial={human} mode="preview" />);
    button(host, "保存").focus();
    act(() => { show({ content: "新", saved: "新", version: "2", source: "disk" }); });
    expect(document.activeElement).toBe(button(host, "预览"));
    act(() => { show(human); });
    button(host, "讨论").focus();
    act(() => { show({ content: "新", saved: "新", version: "2", source: "disk" }); });
    expect(document.activeElement).toBe(button(host, "讨论"));
  });

  it("calls the text box 编辑 for prose and 源码 for data", () => {
    const labels = (name: string): string[] => {
      const format = documentFormat(name);
      const host = render(<DocumentHeader
        hidden={false} workbench="story" selected={name} buffer={human} format={format} justSaved={false} modes={["preview", "source"]}
        editorMode="preview" panelId="panel" editorRef={editorRef} onMode={vi.fn()} onSave={onSave} onDiscuss={onDiscuss}
      />);
      return [...host.querySelectorAll('[role="tab"]')].map((tab) => tab.textContent);
    };
    expect(labels("正文/第1章.md")).toEqual(["预览", "编辑"]);
    expect(labels("正文/第2章.txt")).toEqual(["预览", "编辑"]);
    expect(labels("素材/记录.jsonl")).toEqual(["预览", "源码"]);
  });

  it("offers 讨论 beside the reading modes, and points them at their panel", () => {
    const host = render(<Header initial={human} mode="preview" />);
    act(() => { button(host, "讨论").click(); });
    expect(onDiscuss).toHaveBeenCalledExactlyOnceWith(path);
    expect([...host.querySelectorAll('[role="tab"]')].map((tab) => [tab.id, tab.getAttribute("aria-controls")])).toEqual([["panel-preview", "panel"], ["panel-source", "panel"]]);
  });
});

describe("saving a video's narration", () => {
  const narration = "video-recaps/recap/work/narration.json";
  const text = (first: string): string => JSON.stringify([{ start: 0, end: 2, narration: first }, { start: 2, end: 4, narration: "第二段" }]);
  const project: VideoProject = {
    id: "recap", root: "video-recaps/recap", title: "雨夜来信", state: "working", stage: "narration", stageLabel: "解说", previews: [],
    artifacts: [{ path: narration, version: "1", label: "解说稿", kind: "script" }]
  };
  const human: GameDocumentBuffer = { content: text("改过"), saved: text("旧"), version: "1", source: "human" };
  const textareaRef = createRef<HTMLTextAreaElement>();
  let show: (buffer: GameDocumentBuffer) => void;
  function Documents() {
    const [buffer, setBuffer] = useState(human);
    show = setBuffer;
    const editor: GameDocumentEditor = {
      selected: narration, buffers: { [narration]: buffer }, mode: "source", textareaRef, errors: {},
      onSelect: vi.fn(), onEdit: vi.fn(), onSave: vi.fn(), onMode: vi.fn(), onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscuss: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn()
    };
    return <VideoDocuments project={project} editor={editor} onChat={vi.fn()} />;
  }
  const save = (host: HTMLElement): string | null | undefined => {
    act(() => { button(host, "保存").focus(); });
    act(() => { show({ ...human, saving: true }); });
    expect(document.activeElement?.textContent).toBe("保存中…");
    act(() => { show({ content: text("改过"), saved: text("改过"), version: "2", source: "disk" }); });
    return document.activeElement?.getAttribute("aria-label");
  };

  it("hands the focus back to the segment being edited, never to 阅读文稿", () => {
    const host = render(<Documents />);
    act(() => { host.querySelector<HTMLTextAreaElement>('[data-row="1"]')!.focus(); });
    expect(save(host)).toBe("第 2 段解说");
  });

  it("starts at the first segment when none was edited since the document opened", () => {
    expect(save(render(<Documents />))).toBe("第 1 段解说");
  });
});
