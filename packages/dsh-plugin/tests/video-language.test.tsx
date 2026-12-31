// @vitest-environment jsdom
import { act, createRef, useState, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameDocumentEditor } from "../src/client/game-documents.js";
import type { GameDocumentBuffer } from "../src/client/game-workspace-types.js";
import { I18nContext, I18nStore } from "../src/client/i18n.js";
import { MediaServicesEntry } from "../src/client/media-services.js";
import { readableJson } from "../src/client/video-documents.js";
import { VideoDiagnosticsRows, VideoEnvironment } from "../src/client/video-environment.js";
import { VideoStudio, type VideoProject, type VideoStudioProps } from "../src/client/video-studio.js";
import { videoCanvasModel, videoDiscussPrompt, videoDocumentTitle, videoPreviewLabel, videoRecheckPrompt, videoRevoicePrompt } from "../src/client/video-workspace-model.js";
import { DRAMA_ADAPTERS, dramaAdapterStatuses } from "../src/drama-adapters.js";
import { VIDEO_RECAP_SETTINGS } from "../src/media-credentials.js";
import { summarizeVideoProject, visibleVideoPath, type VideoText } from "../src/video-project.js";
import type { VideoPreflightStatus } from "../src/workspace-route.js";
import { enI18n, localeService, renderInLanguage, zhI18n } from "./support/i18n.js";

const CHINESE = /[\u3000-\u303f\u3400-\u9fff\uff00-\uffef]/u;
const ROOT = "video-recaps/radio";
const TIMELINE = `${ROOT}/work/timeline.json`;
const PLAN = `${ROOT}/work/recap_story_plan.json`;
/** Words of the creator, the only Chinese an English interface shows. */
const TITLE = "老收音机";
const LINES = ["里面，留着一个人的声音。", "一修，就是三十年"] as const;
const FINDING = "第二段人声偏小";

const TIMELINE_CONTENT = JSON.stringify({
  schema_version: 3, sources: { a: "sources/a.mp4" }, video: [{ id: "c1", source: "a", in: 0, out: 6, at: 0 }],
  audio: { narration: [{ id: "n1", at: 1, text: LINES[0], duration: 4 }, { id: "n2", at: 6, text: LINES[1], duration: 4 }] },
  subtitles: [{ start: 1, end: 5, text: LINES[0] }]
});
const CHECK = {
  media: "out/final.mp4", ok: true,
  checks: {
    container_valid: { status: "pass", detail: "mp4", evidence: { size_bytes: 1 } },
    audio_health: { status: "warn", detail: FINDING },
    visual_health: { status: "warn", detail: "", evidence: { black_spans: [[2, 3]], freeze_spans: [[4, 5], [6, 7]] } }
  },
  review_hints: [{ check: "visual_health", code: "black_span", start: 2, end: 3 }, { check: "audio_health", code: "dead_air", spans_s: [3, 4] }]
};
const project = (withCheck = true): VideoProject => summarizeVideoProject(ROOT, [
  { path: `${ROOT}/project.json`, bytes: 1, version: "1", kind: "text", modified: 1 },
  { path: `${ROOT}/sources/a.mp4`, bytes: 9, version: "1", kind: "media", mimeType: "video/mp4", modified: 1 },
  { path: PLAN, bytes: 1, version: "1", kind: "text", modified: 1 },
  { path: TIMELINE, bytes: 1, version: "1", kind: "text", modified: 1 },
  { path: `${ROOT}/work/preview.mp4`, bytes: 5, version: "1", kind: "media", mimeType: "video/mp4", modified: 2 },
  { path: `${ROOT}/work/out/final.mp4`, bytes: 1, version: "1", kind: "media", mimeType: "video/mp4", modified: 3 },
  ...withCheck ? [{ path: `${ROOT}/work/check.json`, bytes: 1, version: "1", kind: "text" as const, modified: 4 }] : []
], {
  project: { title: TITLE },
  timelines: [{ path: TIMELINE, value: JSON.parse(TIMELINE_CONTENT) }],
  ...withCheck ? { qualityChecks: [{ path: `${ROOT}/work/check.json`, value: CHECK }] } : {}
});

const preflight = (ready: boolean): VideoPreflightStatus => ({
  writable: ready,
  settings: Object.fromEntries(VIDEO_RECAP_SETTINGS.map((name) => [name, { configured: ready, secret: name.endsWith("_KEY"), ...ready ? { source: "stored" as const } : {} }])),
  python: ready ? { ok: true, version: "3.12.1", minimum: "3.10" } : { ok: false, minimum: "3.10" },
  ffmpeg: { ok: ready, subtitles: false },
  ffprobe: { ok: ready },
  tts: { local: { ok: ready }, fish: ready, openai: false, openaiApiKey: ready, indexTts: ready },
  asr: { localWhisper: { ok: ready }, remote: ready },
  hostOnlyKeys: ready ? ["FISH_API_KEY"] : []
});

let root: Root;
let host: HTMLElement;
let locale: ReturnType<typeof localeService>;
let store: I18nStore;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(
    url.includes("/video-preflight") ? Response.json(preflight(true))
      : url.includes("/drama-preflight") ? Response.json({
        writable: true, settings: Object.fromEntries(DRAMA_ADAPTERS.flatMap((adapter) => [...adapter.requiredEnv, ...adapter.optionalEnv]).map((name) => [name, { configured: false, secret: name.endsWith("_KEY") }]))
      })
        : new Response(null, { status: 400 })
  )));
  (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  locale = localeService("en");
  store = new I18nStore();
  store.connect(locale.service);
});
afterEach(() => {
  act(() => { root.unmount(); });
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const show = (node: ReactNode) => act(async () => { root.render(<I18nContext.Provider value={store}>{node}</I18nContext.Provider>); });
const button = (label: string): HTMLButtonElement => {
  const found = [...host.querySelectorAll("button")].find((item) => item.textContent === label || item.getAttribute("aria-label") === label);
  if (found === undefined) throw new Error(`No button ${label}`);
  return found;
};
const press = (label: string) => act(async () => { button(label).click(); });
const switchTo = (language: "zh" | "en"): void => { act(() => { locale.setLocale(language); }); };
/** Text and attributes on screen without the creator's words. */
const interfaceText = (): string => [TITLE, ...LINES, FINDING].reduce((html, words) => html.replaceAll(words, ""), host.innerHTML);
const expectEnglish = (): void => { expect(CHINESE.exec(interfaceText())?.input?.match(/.{0,40}[\u3000-\u9fff\uff00-\uffef]+.{0,20}/gu) ?? []).toEqual([]); };

const onContinueInChat = vi.fn<(prompt: string) => void>();
const onDiscuss = vi.fn<(path: string, prompt: string) => void>();

/** The studio with the workbench's editor around it. */
function Page({ current, over = {} }: { readonly current?: VideoProject | undefined; readonly over?: Partial<VideoStudioProps> }) {
  const [tab, setTab] = useState<"preview" | "canvas" | "docs">("preview");
  const [mode, setMode] = useState<GameDocumentEditor["mode"]>("preview");
  const [selected, setSelected] = useState<string>();
  const [buffers, setBuffers] = useState<Readonly<Record<string, GameDocumentBuffer>>>(() => ({
    [TIMELINE]: { content: TIMELINE_CONTENT, saved: TIMELINE_CONTENT, version: "1", source: "disk" },
    [PLAN]: { content: JSON.stringify({ viewer_promise: "a", beats: [{ title: "b", emotional_start: "c", emotional_end: "d" }] }), saved: "{}", version: "1", source: "disk" }
  }));
  const editor: GameDocumentEditor = {
    selected, mode, buffers, textareaRef: createRef<HTMLTextAreaElement>(), errors: {},
    onSelect: setSelected, onMode: setMode,
    onEdit: (path, content) => { setBuffers((all) => ({ ...all, [path]: { ...all[path]!, content, source: "human" } })); },
    onSave: () => Promise.resolve(), onDiscuss,
    onConflict: vi.fn(), onUndoConflict: vi.fn(), onDiscard: vi.fn(), onRememberPosition: vi.fn(), onRetry: vi.fn()
  };
  return <VideoStudio sessionId="s1" projects={current === undefined ? [] : [current]} files={[]} running={false} projectId={current?.id} tab={tab} hidden={false} paneId="pane"
    onProject={vi.fn()} onTab={setTab} onWorkbench={vi.fn()} onCollapse={vi.fn()} onRefresh={vi.fn()} onCreateProject={vi.fn()} chatOpen={false} onChatOpen={vi.fn()} onContinueInChat={onContinueInChat} editor={editor} {...over} />;
}

describe("the video workbench in English", () => {
  it("invites to start, with and without videos in the folder", async () => {
    await show(<Page over={{ folder: "clips" }} />);
    expect(host.textContent).toContain("Put the source video into the folder \"clips\"");
    expectEnglish();
    await show(<Page over={{ footage: ["a.mp4"] }} />);
    expect(host.textContent).toContain("These videos are in the current folder.");
    expectEnglish();
    await press("Make a recap of a.mp4");
    expect(onContinueInChat).toHaveBeenLastCalledWith("I want to make a video recap. The source video is: a.mp4.");
  });

  it("shows the preview, the check and the narration script", async () => {
    await show(<Page current={project()} over={{ running: true }} />);
    expect([...host.querySelectorAll('.oh-video-version-tabs [role="tab"]')].map((tab) => tab.textContent)).toEqual(["Source video", "Rough cut preview", "Final cut"]);
    expect(host.querySelector(".oh-video-stage-pill")?.textContent).toBe("Final cut ready");
    expect(host.querySelector(".oh-video-script-panel h3")?.textContent).toBe("Narration script 2 segments");
    expect(host.querySelector(".oh-video-qc-summary")?.textContent).toBe("Check passed, 2 places to look at");
    await press(host.querySelector(".oh-video-qc-toggle")!.textContent!);
    expect(host.textContent).toContain("Found 1 black screen and 2 frozen pictures");
    expect(host.textContent).toContain("2–3 s: black screen (1 s)");
    expectEnglish();
    // The report's own words stay as they were written.
    expect(host.textContent).toContain(FINDING);
    const hint = host.querySelector(".oh-video-qc-hint-actions")!;
    await act(async () => { [...hint.querySelectorAll("button")].at(-1)!.click(); });
    expect(onContinueInChat).toHaveBeenLastCalledWith(`I want to fix "Black screen" (time 00:02–00:03) from the final cut check of "${TITLE}": 2–3 s: black screen (1 s).\nCheck report: ${ROOT}/work/check.json\nWork out the cause from the timeline and the footage, and suggest how to fix it.`);
  });

  it("marks a segment that still has its old voice-over", async () => {
    await show(<Page current={{ ...project(), unvoiced: [1] }} />);
    await press("Documents");
    expect([...host.querySelectorAll(".oh-video-script-document section header")].map((row) => row.querySelector("small")?.textContent)).toEqual([undefined, "Text changed · old voice-over"]);
    expectEnglish();
  });

  it("asks for a check where there is none", async () => {
    await show(<Page current={project(false)} />);
    expect(host.querySelector(".oh-video-stage-pill")?.textContent).toBe("Final cut not checked yet");
    expectEnglish();
    await press("Ask the AI to check");
    expect(onContinueInChat.mock.lastCall?.[0].replaceAll(TITLE, "")).not.toMatch(CHINESE);
  });

  it("reads and edits the script and a plan", async () => {
    await show(<Page current={project()} />);
    await press("Documents");
    expect(host.querySelector("h2")?.textContent).toBe("Final cut narration script");
    expectEnglish();
    await press("Edit narration");
    expect([...host.querySelectorAll("textarea")].map((box) => box.getAttribute("aria-label"))).toEqual(["Narration of segment 1", "Narration of segment 2"]);
    expectEnglish();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>(".oh-video-doc-actions button")].at(-1)!.click(); });
    expect(onDiscuss).toHaveBeenLastCalledWith(TIMELINE, `I want to keep discussing "Final cut narration script" of "${TITLE}". Document: ${TIMELINE}. Discuss the wording and how to change it first.`);
    await press("Advanced: JSON");
    await press("Read document");
    await press("Story and telling");
    expect([...host.querySelectorAll(".oh-video-readable-plan h3")].map((heading) => heading.textContent)).toEqual(["What viewers will see", "This part", "Emotional arc"]);
    expectEnglish();
  });

  it("shows the production details and the environment", async () => {
    await show(<Page current={project()} />);
    await press("Production details");
    const details = host.querySelector("dialog")!;
    expect(details.textContent).toContain("2 narration segments");
    expect(details.textContent).toContain("3 files");
    expect(details.textContent).toContain("This production record cannot be read right now");
    expect(details.textContent).toContain("Local Whisper: available (CLI)");
    expectEnglish();
    await show(<VideoEnvironment calmDiagnostics />);
    expect(host.textContent).toContain("4 services set");
    const missing = renderInLanguage("en", <VideoDiagnosticsRows preflight={preflight(false)} />);
    expect(missing).toContain("Python Not found · 3.10+ needed");
    expect(missing).not.toMatch(CHINESE);
  });

  it("names every media service", async () => {
    await show(<MediaServicesEntry />);
    await press(host.querySelector("button")!.textContent!);
    expect(host.querySelectorAll("[data-media-service]")).toHaveLength(9);
    await press("Edit Seedance video");
    expect(host.querySelector("form")?.getAttribute("aria-label")).toBe("Seedance video settings");
    expectEnglish();
  });
});

describe("a language switch", () => {
  it("changes a notice that is already on screen and keeps the typed text", async () => {
    await show(<Page current={project()} over={{ running: true }} />);
    // jsdom has no full screen, so the request fails.
    Object.assign(host.querySelector(".oh-video-preview-shell")!, { requestFullscreen: () => Promise.reject(new Error("no")) });
    await press("Full screen preview");
    const notice = host.querySelector(".oh-video-notice")!;
    expect(notice.textContent).toBe("Full screen is not available here. You can open the video in a new window.");
    switchTo("zh");
    expect(host.querySelector(".oh-video-notice")).toBe(notice);
    expect(notice.textContent).toBe("当前环境暂不支持全屏，可以在新窗口打开视频。");
    expect(host.querySelector(".oh-video-qc-summary")?.textContent).toBe("体检通过，2 处要看一下");

    await press("文稿");
    await press("编辑解说");
    const box = host.querySelector("textarea")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, "new words");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.textContent).toContain("改稿草稿 · 尚未保存");
    switchTo("en");
    expect(host.querySelector("textarea")).toBe(box);
    expect(box.value).toBe("new words");
    expect(host.textContent).toContain("Draft · not saved yet");
  });

  it("changes why a media setting was not saved", async () => {
    await show(<VideoEnvironment />);
    await press("Edit OpenAI speech");
    const form = host.querySelector("form")!;
    await act(async () => { form.requestSubmit(); });
    expect(form.querySelector('[role="alert"]')?.textContent).toBe("Nothing has been entered yet.");
    form.querySelector<HTMLInputElement>('[data-media-setting="TTS_API_URL"] input')!.value = "x";
    await act(async () => { form.requestSubmit(); });
    expect(form.querySelector('[role="alert"]')?.textContent).toMatch(/^API address was not saved\. Enter an address that starts with http/u);
    switchTo("zh");
    expect(form.querySelector('[role="alert"]')?.textContent).toBe("API 地址没有保存。请填写 http:// 或 https:// 开头的地址，不要带用户名和密码。");
    expect(form.querySelector<HTMLInputElement>('[data-media-setting="TTS_API_URL"] input')?.value).toBe("x");
  });
});

describe("messages the creator sends", () => {
  it("are written in the interface's language", () => {
    const current = project();
    const [segment] = current.narrative!.segments;
    const lines = [{ index: 0, text: "a" }, { index: 1, text: "b", reading: "c" }];
    const messages = [
      videoRevoicePrompt(enI18n, current, []), videoRevoicePrompt(enI18n, current, lines), videoRecheckPrompt(enI18n, current), videoRecheckPrompt(enI18n, { ...current, previews: [] }),
      ...[undefined, "Final cut"].flatMap((preview) => [undefined, segment, { ...segment!, kind: "original" as const }].flatMap((picked) => [
        videoDiscussPrompt(enI18n, { title: "Radio", preview, time: 3, segment: picked, picked: true }),
        videoDiscussPrompt(enI18n, { title: "Radio", preview, time: 3, segment: picked })
      ]))
    ].map((text) => text.replaceAll(TITLE, "Radio"));
    for (const text of messages) expect(text).not.toMatch(CHINESE);
    expect(messages[1]).toContain("the old one.\nSegment 1: a\nSegment 2: b (read so far as: c)\nRedo the voice-over of these segments only");
    expect(messages[1]).toContain("Adapt the old readings to the new text");
    // The words of the message are the same as before the interface had a second language.
    expect(videoRevoicePrompt(zhI18n, current, lines)).toBe(`我改了《${TITLE}》解说稿的文字，配音还是旧的。\n第 1 段：a\n第 2 段：b（原来的读法：c）\n请按 ${TIMELINE} 里的新文字只重做这几段配音，同步字幕，再重新出片和体检。原来的读法请按新文字改好，没改的部分照旧读。画面和其他段落不要动，其他段落也不要重新配音；如果只能整篇重配，先告诉我一共几段、会重新收费，等我同意。新配音放不下时也先告诉我。`);
    expect(videoRecheckPrompt(zhI18n, current)).toBe(`请给《${TITLE}》现在的成片重新体检：${ROOT}/work/out/final.mp4。有问题先告诉我在第几秒、听起来或看起来怎样，再商量要不要改。`);
  });
});

describe("labels", () => {
  it("name a preview by what it is, whatever language its label is in", () => {
    const previews = project().previews.map((asset) => ({ ...asset, label: "x" }));
    const names = (i18n: typeof zhI18n) => previews.map((asset) => videoPreviewLabel(i18n, asset));
    expect(names(zhI18n)).toEqual(["原片", "粗剪预览", "成片"]);
    expect(names(enI18n)).toEqual(["Source video", "Rough cut preview", "Final cut"]);
    expect(videoPreviewLabel(enI18n, { role: "edited", editedKind: "edited", path: "a/edited_source.mp4" })).toBe("Edited video");
  });

  it("have both languages for every file, stage and finding the Host names", () => {
    const names = ["BRIEF.md", "check_v2.json", "plan.json", "README.md", "subtitles.srt", "film.ass", "recap_run_manifest.json", "delivery_qc.json", "final_qc.md", "resource_lock.json"];
    const files = names.map((name) => ({ path: `${ROOT}/work/${name}`, bytes: 1, version: "1", kind: "text" as const }));
    expect(files.every((file) => visibleVideoPath(file.path))).toBe(true);
    const codes = ["black_span", "freeze_span", "edge_speech_truncation", "narration_bed_audio_leak", "flash_sliver", "dead_air", "subtitle_long_gap", "luma_jump", "something_new"];
    const keys = ["container_valid", "decode_integrity", "geometry_and_cfr", "av_sync", "audio_health", "visual_health", "subtitle_and_timing", "something_new"];
    const labels: VideoText[] = [];
    for (const status of ["pass", "warn", "fail", "skip"]) {
      for (const evidence of [{}, { width: 1280, height: 720, fps: 25, duration_s: 9 }]) {
        for (const span of [{}, { start: 2, end: 4, duration_s: 1, tail_s: 1, clip_id: "c1", edge: "out", spans_s: [3] }]) {
          const summary = summarizeVideoProject(ROOT, [...files, { path: `${ROOT}/work/check.json`, bytes: 1, version: "1", kind: "text" }], { qualityChecks: [{ path: `${ROOT}/work/check.json`, value: {
            checks: Object.fromEntries(keys.map((key) => [key, { status, detail: "x", evidence }])),
            review_hints: codes.map((code) => ({ check: "visual_health", code, ...span }))
          } }] });
          const check = summary.qualityCheck!;
          labels.push(summary.stageLabel, check.summary, ...summary.artifacts.map((item) => item.label),
            ...check.checks.flatMap((item) => item.key === "something_new" ? [item.detail] : [item.label, item.detail]), ...check.reviewHints.flatMap((item) => [item.label, item.message]));
        }
      }
    }
    expect(labels.filter((label) => typeof label === "string")).toEqual([]);
    for (const label of labels) {
      expect(zhI18n.text(label)).toMatch(CHINESE);
      expect(enI18n.text(label)).not.toMatch(CHINESE);
    }
    for (const status of dramaAdapterStatuses()) for (const { label, note } of status.optionalEnv ?? []) expect(enI18n.text(label) + enI18n.text(note)).not.toMatch(CHINESE);
  });

  it("follow the interface's language in the document list, the plan and the canvas", () => {
    const current = project();
    expect(current.artifacts.map((artifact) => videoDocumentTitle(enI18n, artifact, current))).not.toContainEqual(expect.stringMatching(CHINESE));
    expect(readableJson(enI18n, JSON.stringify({ beats: ["a", "b"] })).map((item) => item.label)).toEqual(["Story beats 1", "Story beats 2"]);
    const { nodes, edges } = videoCanvasModel(enI18n, current, current.narrative);
    expect(nodes.map((node) => [node.title, node.eyebrow])).toContainEqual(["Narration segment 1", "Final cut 00:01–00:05"]);
    expect([...nodes.map((node) => node.eyebrow), ...edges.map((edge) => edge.label)]).not.toContainEqual(expect.stringMatching(CHINESE));
  });
});
