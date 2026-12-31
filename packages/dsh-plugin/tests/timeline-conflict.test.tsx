// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictNotice } from "../src/client/conflict-notice.js";
import type { DocumentBuffers } from "../src/client/document-buffers.js";
import { draftOverDisk, reopenConflict, settleConflict } from "../src/client/document-conflict.js";
import { useDocumentSave } from "../src/client/document-save.js";
import type { GameDocumentBuffer } from "../src/client/game-workspace-types.js";
import { editTimelineLine } from "../src/client/timeline-lines.js";

interface Line { readonly id?: string; readonly at: number; readonly text: string; readonly file: string; readonly duration: number }
const lines = (...texts: string[]): Line[] => texts.map((text, index) => ({ id: `n${String(index + 1)}`, at: index * 4, text, file: `${String(index + 1)}.wav`, duration: 3 }));
const film = (rows: readonly Line[]): string => `${JSON.stringify({ schema_version: 3, audio: { narration: rows } }, null, 2)}\n`;
const rows = (content: string): Line[] => (JSON.parse(content) as { audio: { narration: Line[] } }).audio.narration;

const old = lines("第一句", "第二句", "第三句");
const SAVED = film(old);
const edit = (row: number, text: string, content = SAVED, saved = SAVED): string => editTimelineLine(content, row, text, saved)!;
const draftOf = (content: string, saved = SAVED): GameDocumentBuffer => ({ content, saved, version: "1", source: "human" });
/** The first line voiced again, by the Agent, while the creator went on writing. */
const revoiced = [{ ...old[0]!, file: "1b.wav", duration: 5.5 }, { ...old[1]!, at: 6.5 }, { ...old[2]!, at: 10.5 }];

describe("a film's script that changed on disk under rewritten lines", () => {
  it("puts them into the new version without a question while no line was changed twice", () => {
    const disk = film(revoiced);
    const after = draftOverDisk(draftOf(edit(1, "我改的第二句")), { content: disk, version: "2" });
    expect(after.conflict).toBeUndefined();
    expect(after).toMatchObject({ saved: disk, version: "2", source: "human" });
    expect(after.content).toBe(disk.replace("第二句", "我改的第二句"));
    // Another line rewritten, one added in front, and the ids still tell which line is meant.
    const moved = film([{ ...old[0]!, id: "n0", text: "新加的开头" }, old[0]!, old[1]!, { ...old[2]!, text: "AI 改的第三句" }]);
    expect(rows(draftOverDisk(draftOf(edit(1, "我改的第二句")), { content: moved, version: "2" }).content).map((row) => row.text)).toEqual(["新加的开头", "第一句", "我改的第二句", "AI 改的第三句"]);
  });

  it("asks when one line was changed on both sides, and then keeps the words over the new voices", () => {
    const disk = film([revoiced[0]!, { ...revoiced[1]!, text: "AI 改的第二句" }, { ...revoiced[2]!, text: "AI 改的第三句" }]);
    const asked = draftOverDisk(draftOf(edit(1, "我改的第二句")), { content: disk, version: "2" });
    expect(asked.conflict).toEqual({ theirs: disk, theirsVersion: "2" });
    const kept = settleConflict(asked, true);
    expect(kept).toMatchObject({ content: disk.replace("AI 改的第二句", "我改的第二句"), saved: disk, version: "2", source: "human" });
    expect(reopenConflict(kept)).toEqual({ ...draftOf(asked.content), conflict: asked.conflict });
    expect(settleConflict(asked, false).content).toBe(disk);

    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => { root.render(<ConflictNotice title="成片解说稿" buffer={kept} onResolve={vi.fn()} onUndo={vi.fn()} />); });
    expect(host.textContent).toBe("你改的字已放进新版本，保存后生效撤销");
    act(() => { root.unmount(); });
  });

  it("asks as before where the lines cannot be told apart or more than words changed", () => {
    const mine = edit(1, "我改的第二句");
    const asks = (draft: string, disk: string, saved = SAVED): void => {
      const asked = draftOverDisk(draftOf(draft, saved), { content: disk, version: "2" });
      expect(asked.conflict?.theirs).toBe(disk);
      expect(settleConflict(asked, true).content).toBe(draft);
    };
    asks(mine, film([old[0]!, old[2]!]));
    asks(mine, film([old[0]!, old[1]!, old[1]!]));
    // Numbered again after a line was added or removed: the id of the rewritten line is another line's now.
    asks(mine, film(lines("新加的开头", "第一句", "第二句", "第三句")));
    asks(mine, film(lines("新加的开头", "第一句", "AI 改的第二句", "第三句")));
    asks(mine, film(lines("第二句", "第三句")));
    const twice = film(lines("嗯", "第二句", "嗯", "嗯"));
    asks(edit(2, "好", twice, twice), film(lines("新加的开头", "嗯", "第二句", "嗯", "嗯")), twice);
    asks(mine.replace('"duration": 3', '"duration": 2'), film(revoiced));
    asks(mine, "{");
    const nameless = old.map(({ at, text, file, duration }) => ({ at, text, file, duration }));
    asks(edit(1, "我改的第二句", film(nameless), film(nameless)), film([nameless[0]!, ...nameless]), film(nameless));
    // Lines without an id go by their place while none was added; an id given to them since is that place.
    expect(rows(draftOverDisk(draftOf(edit(1, "我改的第二句", film(nameless), film(nameless)), film(nameless)), { content: film(revoiced), version: "2" }).content)[1]).toEqual({ ...revoiced[1], text: "我改的第二句" });
  });
});

describe("saving rewritten lines over a script that changed meanwhile", () => {
  const path = "video-recaps/a/work/timeline.json";
  let disk: { content: string; version: string };
  let buffers: Record<string, GameDocumentBuffer>;
  let whileSaving: (() => void) | undefined;
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    disk = { content: film(revoiced), version: "2" };
    whileSaving = undefined;
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => {
      const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));
      if (init?.method === "POST") {
        const { content, baseVersion } = JSON.parse(init.body as string) as { content: string; baseVersion: string };
        if (baseVersion !== disk.version) return reply(409, { code: "oh-story/stale-version", message: "文件已经改变。" });
        disk = { content, version: "3" };
        whileSaving?.();
      }
      return reply(200, { path, bytes: 1, ...disk });
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  const save = async (): Promise<string | undefined> => {
    const buffersRef = { current: buffers };
    const documents = {
      buffersRef, saveLocks: { current: new Map() }, readOrder: { invalidate: vi.fn() },
      setBuffers: (update: (current: typeof buffers) => typeof buffers) => { buffers = update(buffers); buffersRef.current = buffers; }
    } as unknown as DocumentBuffers;
    let run: ReturnType<typeof useDocumentSave> | undefined;
    function Hook() { run = useDocumentSave(documents, { sessionId: "s1", selected: path, reload: vi.fn(), rememberEditorPosition: vi.fn() }); return null; }
    const root = createRoot(document.createElement("div"));
    act(() => { root.render(<Hook />); });
    let text: string | undefined;
    await act(async () => { text = await run!.saveDocument(path); });
    act(() => { root.unmount(); });
    return text;
  };

  it("writes the words into the new voices and times", async () => {
    buffers = { [path]: draftOf(edit(1, "我改的第二句")) };
    const merged = film(revoiced).replace("第二句", "我改的第二句");
    expect(await save()).toBe(merged);
    expect(disk.content).toBe(merged);
    expect(buffers[path]).toMatchObject({ content: merged, saved: merged, source: "disk", version: "3" });
  });

  it("goes on with what was typed during the save", async () => {
    const mine = edit(1, "我改的第二句");
    buffers = { [path]: draftOf(mine) };
    whileSaving = () => { buffers = { [path]: { ...buffers[path]!, content: edit(2, "又改了第三句", mine) } }; };
    await save();
    expect(buffers[path]).toMatchObject({ content: disk.content.replace("第三句", "又改了第三句"), saved: disk.content, source: "human", version: "3", saving: false });
    expect(rows(disk.content)[0]).toMatchObject({ file: "1b.wav", duration: 5.5 });
  });
});
