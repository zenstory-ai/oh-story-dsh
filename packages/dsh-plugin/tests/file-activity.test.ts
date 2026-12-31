import type { ChatSnapshot } from "@deepseek-ai/dsh-client-ui-chat/client";
import type { ConversationTimelineSnapshot, RunningToolCall } from "@deepseek-ai/dsh-client-ui-conversation/client";
import { describe, expect, it } from "vitest";
import { PartialArguments } from "@deepseek-ai/dsh-util-values";
import {
  adjacentStoryChapters,
  creativeRelativePath,
  fileActivityLabel,
  fileMutations,
  initialWorkbenchMode,
  workbenchWithWork,
  jsonStringPrefix,
  latestSettledMutation,
  latestSettledMutationTurn,
  mutatingCallIds,
  openTurn,
  isAgentRecord,
  preferredWorkbenchFile,
  previewMutation,
  runningToolCalls,
  sameFileMutations,
  sameRunningCalls,
  sameUndispatchedCalls,
  streamingAssistant,
  undispatchedCalls,
  workbenchModeForPath
} from "../src/client/file-activity.js";
import { zhI18n } from "./support/i18n.js";

describe("official DSH file activity", () => {
  it("reads a tool-only Assistant from official Step location data", () => {
    const assistant = {
      status: "running" as const,
      turn: 2,
      step: 1,
      time: 1,
      blocks: [{ kind: "tool-call" as const, callId: "write-hidden", name: "write", argsRaw: "{}" }]
    };
    const timeline = {
      turnOrder: [2],
      turns: new Map([[2, {
        turn: 2,
        status: "open",
        start: undefined,
        end: undefined,
        data: { get: () => undefined },
        steps: [{
          turn: 2,
          step: 1,
          status: "open",
          start: undefined,
          end: undefined,
          data: { get: () => assistant }
        }]
      }]])
    } as unknown as ConversationTimelineSnapshot;

    expect(streamingAssistant(timeline)).toBe(assistant);
  });

  it("decodes a still-streaming JSON string prefix", () => {
    expect(jsonStringPrefix('{"file_path":"正文/第011章.md","content":"雨声\\n越来', "content"))
      .toEqual({ value: "雨声\n越来", complete: false });
    expect(jsonStringPrefix('{"content":"雨声\\n越来。"}', "content"))
      .toEqual({ value: "雨声\n越来。", complete: true });
  });

  it("projects a streaming write call before tool execution starts", () => {
    const activity = fileMutations([], {
      turn: 1,
      step: 1,
      blocks: [{
        kind: "tool-call",
        callId: "write-1",
        name: "write",
        argsRaw: '{"file_path":"正文/第011章.md","content":"第一行\\n第二'
      }]
    }).at(-1);
    expect(activity).toMatchObject({
      callId: "write-1",
      stage: "streaming",
      path: "正文/第011章.md",
      operation: "replace-file",
      newText: "第一行\n第二"
    });
    expect(previewMutation(activity!, "旧正文")).toBe("第一行\n第二");
  });

  it("uses the executing DSH call and previews targeted edits", () => {
    const running = [{
      phase: "start",
      args: PartialArguments.EMPTY,

      callId: "edit-1",
      name: "edit",
      argsRaw: '{"file_path":"正文/第002章.md","old_string":"旧句","new_string":"新句正在生成',
      turn: 1,
      step: 1,
      time: 1,
      subCalls: []
    }] as RunningToolCall[];
    const activity = fileMutations(running).at(-1);
    expect(activity).toMatchObject({ stage: "running", oldText: "旧句", newText: "新句正在生成" });
    expect(previewMutation(activity!, "开头。旧句。结尾。")).toBe("开头。新句正在生成。结尾。");
  });

  it("walks nested calls and preserves concurrent mutations", () => {
    const child = (callId: string, path: string): RunningToolCall => ({
      phase: "start",
      args: PartialArguments.EMPTY,
      callId,
      name: "write",
      argsRaw: JSON.stringify({ file_path: path, content: callId }),
      turn: 1,
      step: 1,
      time: 1,
      subCalls: []
    });
    const running: RunningToolCall[] = [{
      phase: "start",
      args: PartialArguments.EMPTY,

      callId: "code-1",
      name: "run_code",
      argsRaw: "{}",
      turn: 1,
      step: 1,
      time: 1,
      subCalls: [child("write-a", "正文/A.md"), child("write-b", "正文/B.md")]
    }];
    expect(fileMutations(running).map((value) => value.path)).toEqual(["正文/A.md", "正文/B.md"]);
    expect([...mutatingCallIds(running)]).toEqual(["code-1", "write-a", "write-b"]);
  });

  it("waits for a preparing DSH call to receive its arguments", () => {
    const preparing: RunningToolCall[] = [{ phase: "preparing", args: PartialArguments.EMPTY, callId: "write-next", name: "write", turn: 1, step: 1, time: 1, subCalls: [] }];
    expect(fileMutations(preparing)).toEqual([]);
    expect([...mutatingCallIds(preparing)]).toEqual(["write-next"]);
  });

  it("follows alpha preparing arguments as their view grows in place", () => {
    const args = new PartialArguments();
    args.append('{"file_path":"正文/新章.md","content":"雨声');
    const call: RunningToolCall = { phase: "preparing", args, callId: "alpha-write", name: "write", turn: 1, step: 1, time: 1, subCalls: [] };
    expect(fileMutations([call]).at(-1)).toMatchObject({ stage: "streaming", path: "正文/新章.md", newText: "雨声" });
    args.append('越来越近"}');
    expect(args.refresh()).toBe(true);
    expect(fileMutations([call]).at(-1)?.newText).toBe("雨声越来越近");
  });

  describe("in an Agent Mode program", () => {
    const code = 'await tools.write({ file_path: "正文/一.md", content: ["# 一", "雨夜"].join("\\n") });\nawait tools.edit({ file_path: "正文/二.md", old_string: "旧", new_string: "旧和新" });';
    const nested = (callId: string, name: string, args: object): RunningToolCall => ({ phase: "start", args: PartialArguments.EMPTY, callId, name, argsRaw: JSON.stringify(args), turn: 1, step: 1, time: 1, subCalls: [] });
    const program = (subCalls: RunningToolCall["subCalls"]): RunningToolCall => ({ ...nested("run", "run_code", { code, description: "写两章" }), subCalls });
    const writeOne = nested("run:ptc:1", "write", { file_path: "正文/一.md", content: "# 一\n雨夜" });
    const settled = (call: RunningToolCall): RunningToolCall["subCalls"][number] => ({
      kind: "tool-result", callId: call.callId, isError: false, call: { name: call.name, argsRaw: (call as { argsRaw: string }).argsRaw }, subCalls: []
    }) as unknown as RunningToolCall["subCalls"][number];

    it("shows a chapter while the program is still streaming", () => {
      const args = new PartialArguments();
      args.append('{"code":"await tools.write({ file_path: \\"正文/一.md\\", content: [\\"# 一\\", \\"雨');
      const call: RunningToolCall = { phase: "preparing", args, callId: "run", name: "run_code", turn: 1, step: 1, time: 1, subCalls: [] };
      expect(fileMutations([call])).toMatchObject([{ callId: "run:program:0", name: "write", stage: "streaming", path: "正文/一.md", newText: "# 一\n雨" }]);
      args.append('夜');
      // DSH republishes the call only for a field somebody read.
      expect(args.refresh()).toBe(true);
      expect(fileMutations([call])[0]?.newText).toBe("# 一\n雨夜");
    });

    it("keeps the preview from the end of the stream to the first lasting call", () => {
      const held = { callId: "run", name: "run_code", argsRaw: JSON.stringify({ code }) };
      const ids = ["run:program:0", "run:program:1"];
      const lookup = nested("run:ptc:1", "read", { file_path: "正文/二.md" });
      expect(fileMutations([], null, [held]).map(({ callId }) => callId)).toEqual(ids);
      expect(fileMutations([program([])], null, [held]).map(({ callId }) => callId)).toEqual(ids);
      expect(fileMutations([program([settled(lookup)])], null, [held]).map(({ callId }) => callId)).toEqual(ids);
      // A Role can run for minutes; the workbench must not be held on a file written after it.
      const role = nested("run:ptc:2", "oh_story_role", { role: "narrative-writer", prompt: "写" });
      expect(fileMutations([program([settled(lookup), role])], null, [held])).toEqual([]);
    });

    it("follows only the calls DSH dispatched, under the id their text had", () => {
      expect(fileMutations([program([writeOne])])).toMatchObject([{ callId: "run:program:0", stage: "running", path: "正文/一.md" }]);
      const editTwo = nested("run:ptc:2", "edit", { file_path: "正文/二.md", old_string: "旧", new_string: "旧和新" });
      const running = fileMutations([program([settled(writeOne), editTwo])]);
      expect(running).toMatchObject([{ callId: "run:program:1", stage: "running" }]);
      expect(previewMutation(running[0]!, "旧")).toBe("旧和新");
      expect(fileMutations([program([settled(writeOne), settled(editTwo)])])).toEqual([]);
    });

    it("shows a dispatched call the program text did not spell out", () => {
      const other = nested("run:ptc:1", "write", { file_path: "正文/三.md", content: "三" });
      expect(fileMutations([program([other])]).map(({ callId }) => callId)).toEqual(["run:ptc:1"]);
    });

    it("leaves out a call with no text to show, and an edit of text the program has yet to write", () => {
      const source = 'await tools.write({ file_path: "正文/一.md", content: body });\nawait tools.write({ file_path: "正文/二.md", content: `# 二\\n${body}` });\nawait tools.edit({ file_path: "正文/二.md", old_string: "二", new_string: "贰" });';
      expect(fileMutations([], null, [{ callId: "run", name: "run_code", argsRaw: JSON.stringify({ code: source }) }]).map(({ callId }) => callId)).toEqual(["run:program:1"]);
    });
  });

  it("does not apply an edit until its old-string argument is complete", () => {
    const args = new PartialArguments();
    args.append('{"file_path":"正文/新章.md","new_string":"新句","old_string":"旧');
    const call: RunningToolCall = { phase: "preparing", args, callId: "alpha-edit", name: "edit", turn: 1, step: 1, time: 1, subCalls: [] };
    expect(previewMutation(fileMutations([call])[0]!, "旧句")).toBeUndefined();
    args.append('句"}');
    expect(previewMutation(fileMutations([call])[0]!, "旧句")).toBe("新句");
  });

  it("does not preview a deletion while str_replace arguments are still open", () => {
    const args = new PartialArguments();
    args.append('{"command":"str_replace","path":"正文/新章.md","old_str":"旧句"');
    const call: RunningToolCall = { phase: "preparing", args, callId: "alpha-replace", name: "str_replace_editor", turn: 1, step: 1, time: 1, subCalls: [] };
    expect(previewMutation(fileMutations([call])[0]!, "旧句")).toBeUndefined();
    args.append(',"new_str":"新');
    expect(previewMutation(fileMutations([call])[0]!, "旧句")).toBe("新");
    const deletion = { ...call, args: PartialArguments.fromText('{"command":"str_replace","path":"正文/新章.md","old_str":"旧句"}') };
    expect(previewMutation(fileMutations([deletion])[0]!, "旧句")).toBe("");
  });

  it("keeps a streamed write visible while DSH holds it before dispatch", () => {
    // DSH 0.1.7 hides a call between its finished step and the durable tool/call event
    // (pre-execute hooks, approval). Losing the activity there dropped the live preview and let
    // the workbench reset the selection before the file existed.
    const write = { kind: "tool-call" as const, callId: "write-held", name: "write", argsRaw: '{"file_path":"设定/角色/新人物.md","content":"完整内容"}' };
    const chat = (status: "running" | "settled", turnStatus: "open" | "closed" | "unknown", results: readonly string[] = []) => ({
      timeline: {
        turnOrder: [3],
        turns: new Map([[3, {
          turn: 3,
          status: turnStatus,
          steps: [{ turn: 3, step: 2, data: { get: () => ({ status, turn: 3, step: 2, time: 1, blocks: [write, { kind: "text", text: "写入" }] }) } }]
        }]])
      },
      // A settled tool-call row's root carries `kind`; read from Chat's rows, not the legacy slice.
      order: results.map((callId) => `tool:${callId}`),
      nodes: { get: (key: string) => ({ kind: "tool-call", data: { root: { kind: "tool-result", callId: key.slice(5), subCalls: [] } } }) }
    }) as unknown as ChatSnapshot;

    const held = undispatchedCalls(chat("settled", "open"));
    expect(held).toEqual([{ callId: "write-held", name: "write", argsRaw: write.argsRaw }]);
    expect(fileMutations([], null, held).at(-1)).toMatchObject({ callId: "write-held", stage: "running", path: "设定/角色/新人物.md", newText: "完整内容" });
    // A preparing row DSH still lists adds nothing on its own and does not duplicate the held call.
    const preparing: RunningToolCall[] = [{ phase: "preparing", args: PartialArguments.EMPTY, callId: "write-held", name: "write", turn: 3, step: 2, time: 1, subCalls: [] }];
    expect(fileMutations(preparing, null, held)).toHaveLength(1);
    // Streaming steps belong to `partial`; settled calls and closed Turns are no longer pending.
    expect(undispatchedCalls(chat("running", "open"))).toEqual([]);
    expect(undispatchedCalls(chat("settled", "open", ["write-held"]))).toEqual([]);
    expect(undispatchedCalls(chat("settled", "closed"))).toEqual([]);
    // A running Turn whose start fell outside the loaded history window reports `unknown`.
    expect(undispatchedCalls(chat("settled", "unknown")).map((call) => call.callId)).toEqual(["write-held"]);
    expect(sameUndispatchedCalls(held, undispatchedCalls(chat("settled", "open")))).toBe(true);
  });

  it("reads running calls from Chat's tool-call rows, as the legacy slice derives them", () => {
    const running: RunningToolCall = { phase: "start", argsRaw: '{"file_path":"正文/a.md","content":"x"}', args: PartialArguments.fromText('{"file_path":"正文/a.md","content":"x"}'), callId: "run-1", name: "write", turn: 1, step: 1, time: 1, subCalls: [] };
    const settled = { kind: "tool-result", callId: "done-1", subCalls: [] };
    const rows = new Map<string, unknown>([
      ["user:1", { kind: "user", data: {} }],
      ["tool:done-1", { kind: "tool-call", data: { root: settled } }],
      ["tool:run-1", { kind: "tool-call", data: { root: running } }]
    ]);
    const chat = { order: [...rows.keys()], nodes: { get: (key: string) => rows.get(key) } } as unknown as ChatSnapshot;
    expect(runningToolCalls(chat)).toEqual([running]);
    expect(sameRunningCalls(runningToolCalls(chat), [running])).toBe(true);
    expect(sameRunningCalls([running], [{ ...running }])).toBe(false);
  });

  it("compares file mutations by what the workbench renders", () => {
    const base = fileMutations([{ phase: "start", argsRaw: '{"file_path":"正文/a.md","content":"x"}', args: PartialArguments.fromText('{"file_path":"正文/a.md","content":"x"}'), callId: "c", name: "write", turn: 1, step: 1, time: 1, subCalls: [] }]);
    const same = fileMutations([{ phase: "start", argsRaw: '{"file_path":"正文/a.md","content":"x"}', args: PartialArguments.fromText('{"file_path":"正文/a.md","content":"x"}'), callId: "c", name: "write", turn: 1, step: 1, time: 1, subCalls: [] }]);
    const grown = fileMutations([{ phase: "start", argsRaw: '{"file_path":"正文/a.md","content":"xy"}', args: PartialArguments.fromText('{"file_path":"正文/a.md","content":"xy"}'), callId: "c", name: "write", turn: 1, step: 1, time: 1, subCalls: [] }]);
    expect(sameFileMutations(base, same)).toBe(true);
    expect(sameFileMutations(base, grown)).toBe(false);
    expect(sameFileMutations(base, [])).toBe(false);
    const [first] = base;
    if (first === undefined) throw new Error("expected one file mutation");
    // A key present on only one side is a change in either direction.
    const extra = [{ ...first, extra: "x" }] as unknown as typeof base;
    expect(sameFileMutations(base, extra)).toBe(false);
    expect(sameFileMutations(extra, base)).toBe(false);
  });

  it("uses the latest durable DSH call when a fast call leaves the live window", () => {
    const node = {
      key: "tool:write-1",
      kind: "tool-call",
      location: { kind: "step", turn: { turn: 1 }, step: { step: 1 } },
      data: {
        root: {
          kind: "tool-result",
          callId: "write-1",
          isError: false,
          call: { name: "write", argsRaw: '{"file_path":"正文/新章.md","content":"完成"}' },
          subCalls: []
        }
      }
    };
    const chat = {
      order: [node.key],
      nodes: { get: (key: string) => key === node.key ? node : undefined }
    } as unknown as ChatSnapshot;
    expect(latestSettledMutation(chat)).toBe("write-1\0正文/新章.md");
  });

  it("locates the Turn of the latest settled write and reports only an open last Turn", () => {
    const node = {
      key: "tool:write-9",
      kind: "tool-call",
      location: { kind: "step", turn: { turn: 4 }, step: { step: 1 } },
      data: { root: { kind: "tool-result", callId: "write-9", isError: false, call: { name: "write", argsRaw: '{"file_path":"正文/第009章.md","content":"x"}' }, subCalls: [] } }
    };
    const chat = (status: "open" | "closed") => ({
      order: [node.key],
      nodes: { get: (key: string) => key === node.key ? node : undefined },
      timeline: { turnOrder: [3, 4], turns: new Map([[4, { turn: 4, status }]]) }
    }) as unknown as ChatSnapshot;
    expect(latestSettledMutationTurn(chat("open"))).toBe(4);
    expect(openTurn(chat("open"))).toBe(4);
    // A reloaded Session shows the same write inside a closed Turn: history, not live work.
    expect(openTurn(chat("closed"))).toBeUndefined();
  });

  it("supports replace-all and deletion", () => {
    const replaceAll = fileMutations([{
      phase: "start",
      args: PartialArguments.EMPTY,

      callId: "edit-all",
      name: "edit",
      argsRaw: '{"file_path":"正文/A.md","old_string":"旧","new_string":"新","replace_all":true}',
      turn: 1,
      step: 1,
      time: 1,
      subCalls: []
    }]).at(-1);
    expect(previewMutation(replaceAll!, "旧/旧")).toBe("新/新");

    const deletion = fileMutations([{
      phase: "start",
      args: PartialArguments.EMPTY,

      callId: "delete-text",
      name: "str_replace_editor",
      argsRaw: '{"command":"str_replace","path":"正文/A.md","old_str":"删掉"}',
      turn: 1,
      step: 1,
      time: 1,
      subCalls: []
    }]).at(-1);
    expect(previewMutation(deletion!, "保留删掉结尾")).toBe("保留结尾");
  });

  it("accepts only editable story paths inside the current DSH workspace", () => {
    const cwd = "/books/demo";
    expect(creativeRelativePath("/books/demo/正文/第003章.md", cwd)).toBe("正文/第003章.md");
    expect(creativeRelativePath("设定/人物.json", cwd)).toBe("设定/人物.json");
    expect(creativeRelativePath("正文/script.ts", cwd)).toBeUndefined();
    expect(creativeRelativePath("剧集/EP001/index.html", cwd)).toBeUndefined();
    expect(creativeRelativePath("video-recaps/ep1/work/subtitles.srt", cwd)).toBe("video-recaps/ep1/work/subtitles.srt");
    expect(creativeRelativePath("video-recaps/ep1/work/subtitles.ass", cwd)).toBe("video-recaps/ep1/work/subtitles.ass");
    expect(creativeRelativePath("/books/demo/src/app.ts", cwd)).toBeUndefined();
    expect(creativeRelativePath("/正文/越界.md", cwd)).toBeUndefined();
    expect(creativeRelativePath("../正文/逃逸.md", cwd)).toBeUndefined();
  });

  it("recognizes short-drama files and chooses the matching workbench", () => {
    const cwd = "/shows/demo";
    expect(creativeRelativePath("/shows/demo/剧集/第01集.md", cwd)).toBe("剧集/第01集.md");
    expect(creativeRelativePath("short-drama.json", cwd)).toBe("short-drama.json");
    expect(creativeRelativePath(".short-drama/private.json", cwd)).toBeUndefined();
    expect(workbenchModeForPath("剧集/第01集.md")).toBe("drama");
    expect(workbenchModeForPath("正文/第001章.md")).toBe("story");
  });

  it("recognizes an Oh Story short story kept as three files at the workspace root", () => {
    const cwd = "/books/short";
    for (const name of ["正文.md", "设定.md", "小节大纲.md"]) {
      expect(creativeRelativePath(`/books/short/${name}`, cwd)).toBe(name);
      expect(workbenchModeForPath(name)).toBe("story");
    }
    expect(creativeRelativePath("/books/short/笔记.md", cwd)).toBeUndefined();
    expect(workbenchModeForPath("笔记.md")).toBeUndefined();
    expect(preferredWorkbenchFile([{ path: "设定.md" }, { path: "小节大纲.md" }, { path: "正文.md" }], "story")).toBe("正文.md");
  });

  it("leaves a blank workspace undecided so the first work the Agent creates picks the workbench", () => {
    expect(workbenchWithWork("story", [], [], [])).toBeUndefined();
    expect(workbenchWithWork("story", [{ path: "笔记.md" }], [], [])).toBeUndefined();
    expect(workbenchWithWork("story", [{ path: "剧集/EP001/剧本.md" }], [], [])).toBe("drama");
    expect(workbenchWithWork("drama", [{ path: "剧集/EP001/分镜.md" }, { path: "正文.md" }], [], [])).toBe("drama");
  });

  it("opens a new Session on the workbench that holds the workspace's work", () => {
    expect(initialWorkbenchMode("story", [{ path: "剧集/EP001/剧本.md" }], [], [])).toBe("drama");
    expect(initialWorkbenchMode("story", [], [{ id: "letter" }], [])).toBe("game");
    expect(initialWorkbenchMode("story", [], [], [{}])).toBe("video");
    expect(initialWorkbenchMode("story", [{ path: "正文.md" }, { path: "剧集/EP001/剧本.md" }], [], [])).toBe("story");
    expect(initialWorkbenchMode("drama", [{ path: "正文/第001章.md" }, { path: "剧集/EP001/剧本.md" }], [], [])).toBe("drama");
    // A workspace with no work keeps the current workbench.
    expect(initialWorkbenchMode("story", [], [], [])).toBe("story");
  });

  it("recognizes NovelToGame artifacts and prefers the product brief", () => {
    const cwd = "/games/demo";
    expect(creativeRelativePath("/games/demo/game-adaptations/ledger/build/app/index.html", cwd))
      .toBe("game-adaptations/ledger/build/app/index.html");
    expect(creativeRelativePath("game-adaptations/ledger/build/app/js/main.js", cwd))
      .toBe("game-adaptations/ledger/build/app/js/main.js");
    expect(creativeRelativePath("game-adaptations/../secrets.txt", cwd)).toBeUndefined();
    expect(workbenchModeForPath("game-adaptations/ledger/qa/verification.json")).toBe("game");
    expect(preferredWorkbenchFile([
      { path: "game-adaptations/ledger/design/GAME_DESIGN.md" },
      { path: "game-adaptations/ledger/PRODUCT_BRIEF.md" },
      { path: "game-adaptations/ledger/qa/verification.json" }
    ], "game")).toBe("game-adaptations/ledger/PRODUCT_BRIEF.md");
  });

  it("prefers the v0.6 creator-first screenplay without dropping v0.5 read-only fallback", () => {
    expect(preferredWorkbenchFile([
      { path: "剧集/EP001/screenplay.md" },
      { path: "项目开发/creative-brief.md" },
      { path: "剧集/EP001/剧本.md" }
    ], "drama")).toBe("剧集/EP001/剧本.md");
    expect(preferredWorkbenchFile([
      { path: "short-drama.json" },
      { path: "剧集/EP001/screenplay.md" }
    ], "drama")).toBe("剧集/EP001/screenplay.md");
  });
});

describe("agent path resolution before the workspace loads", () => {
  it("cannot resolve an absolute mutation path without a cwd", () => {
    // Why the settled-mutation effect waits for workspace.cwd instead of consuming the signal:
    // the mutation carries an absolute path, so resolving it early yields undefined and the
    // follow-the-agent selection would be dropped permanently.
    expect(creativeRelativePath("/home/runner/work/story/设定/角色/a.md", undefined)).toBeUndefined();
    expect(creativeRelativePath("/home/runner/work/story/设定/角色/a.md", "/home/runner/work/story")).toBe("设定/角色/a.md");
  });
});

describe("v0.8.0 video, v0.11.0 story and v0.13.0 drama activity recognition", () => {
  it("labels v0.8.0 video artifacts and prefers EDIT_PLAN.md / timeline.json / check.json", () => {
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/EDIT_PLAN.md")).toBe("剪辑与旁白方案");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/timeline.json")).toBe("成片时间线");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/check.json")).toBe("成片体检");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/timeline_v2.json")).toBe("成片时间线");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/REFERENCE_NOTES.md")).toBe("参考笔记");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/reference_metrics.json")).toBe("参考指标");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/out/preview.mp4")).toBe("粗剪预览");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/out/final.mp4")).toBe("最终成片");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/out/episode_cut.mp4")).toBe("成片输出");
    expect(fileActivityLabel(zhI18n, "video-recaps/ep1/work/out/episode_cut.srt")).toBe("SRT 字幕");
    expect(preferredWorkbenchFile([
      { path: "video-recaps/ep1/work/reference_metrics.json" },
      { path: "video-recaps/ep1/work/check.json" },
      { path: "video-recaps/ep1/work/timeline.json" }
    ], "video")).toBe("video-recaps/ep1/work/timeline.json");
    // Without a plan, open what the document list shows first.
    expect(preferredWorkbenchFile([
      { path: "video-recaps/ep1/work/recap_story_plan.json" },
      { path: "video-recaps/ep1/work/narration.json" }
    ], "video")).toBe("video-recaps/ep1/work/narration.json");
  });

  it("takes the creator's own file with a leading underscore for a document", () => {
    expect(isAgentRecord("设定/角色/_备用人物.md")).toBe(false);
    expect(isAgentRecord("拆文库/雨夜/_progress.md")).toBe(true);
  });

  it("never picks what the Skills keep for themselves, however deep in _analysis_cache/ it lies", () => {
    const records = ["拆文库/雨夜/_meta.json", "拆文库/雨夜/_analysis_cache/legacy/拆文报告.md", "拆文库/雨夜/_analysis_cache/legacy/旧章号/第1章.md"];
    expect(preferredWorkbenchFile(records.map((path) => ({ path })), "story")).toBeUndefined();
    expect(preferredWorkbenchFile([...records, "拆文库/雨夜/拆文报告.md"].map((path) => ({ path })), "story")).toBe("拆文库/雨夜/拆文报告.md");
  });

  it("recognizes Oh Story v0.11.0 directories, publish files and multi-book paths", () => {
    const cwd = "/books/demo";
    for (const [path, label] of [
      ["拆文库/热文拆解.md", "拆文分析"],
      ["扫榜/番茄男频.md", "榜单分析"],
      ["封面/封面提示词.md", "封面设计"],
      ["发布资料-番茄.md", "发布资料"],
      ["霜雪录/正文/第001章.md", "小说正文"],
      ["霜雪录/拆文库/拆解.md", "拆文分析"]
    ] as const) {
      expect(workbenchModeForPath(path)).toBe("story");
      expect(creativeRelativePath(`${cwd}/${path}`, cwd)).toBe(path);
      expect(fileActivityLabel(zhI18n, path)).toBe(label);
    }
    expect(preferredWorkbenchFile([
      { path: "发布资料-番茄.md" },
      { path: "霜雪录/正文/第001章.md" }
    ], "story")).toBe("霜雪录/正文/第001章.md");
  });

  it("recognizes Drama v0.13.0 GROUP-*, MUSIC-* and audio asset activities", () => {
    expect(workbenchModeForPath("剧集/EP001/制作成果/GROUP-EP001-01/shot.mp4")).toBe("drama");
    expect(fileActivityLabel(zhI18n, "剧集/EP001/制作成果/GROUP-EP001-01/shot.mp4")).toBe("镜头组素材");
    expect(fileActivityLabel(zhI18n, "剧集/EP001/制作成果/MUSIC-EP001-01/bgm.mp3")).toBe("配乐素材");
    expect(fileActivityLabel(zhI18n, "剧集/EP001/制作成果/VOICE-01/line.wav")).toBe("音频素材");
  });

  it("labels every known creative directory and document without returning undefined", () => {
    for (const [path, label] of [
      ["剧集/EP001/剪辑单.md", "剪辑单"],
      ["项目开发/creative-brief.md", "项目开发"],
      ["设定集/人物总表.md", "设定集"],
      ["审查/EP001-审稿.md", "审查记录"],
      ["输入/原著节选.md", "输入资料"],
      ["创作者决策/视觉方向.md", "创作者决策"],
      ["交付/EP001/成片.mp4", "交付成果"],
      ["对标/竞品拆解.md", "对标资料"],
      ["参考资料/时代考据.md", "参考资料"],
      ["霜雪录/对标/热书分析.md", "对标资料"],
      ["霜雪录/参考资料/典故.md", "参考资料"],
      ["game-adaptations/ledger/PRODUCT_BRIEF.md", "游戏立项书"],
      ["game-adaptations/ledger/design/GAME_DESIGN.md", "游戏设计稿"],
      ["game-adaptations/ledger/qa/verification.json", "游戏验证报告"],
      ["game-adaptations/ledger/build/app/index.html", "游戏构建文件"],
      ["game-adaptations/ledger/PLAYTEST_NOTES.md", "游戏项目"],
      ["video-recaps/ep1/work/recap_story_plan.json", "故事规划"],
      ["video-recaps/ep1/work/other.txt", "视频项目"]
    ] as const) {
      expect(fileActivityLabel(zhI18n, path), path).toBe(label);
    }
    expect(fileActivityLabel(zhI18n, "笔记.md")).toBeUndefined();
    expect(fileActivityLabel(zhI18n, undefined)).toBeUndefined();
  });

  it("finds adjacent story chapters in natural Chinese order for root and multi-book 正文/ directories", () => {
    const rootFiles = [
      { path: "正文/第10章.md" },
      { path: "正文/第2章.md" },
      { path: "正文/第1章.md" },
      { path: "正文/第3章.txt" },
      { path: "正文/封面.png" },
      { path: "大纲/卷纲.md" },
      { path: "霜雪录/正文/第1章.md" },
      { path: "霜雪录/正文/第2章.md" },
      { path: "青云志/正文/第1章.md" }
    ];
    expect(adjacentStoryChapters(rootFiles, "正文/第1章.md")).toEqual({
      next: "正文/第2章.md",
      index: 0,
      total: 4
    });
    expect(adjacentStoryChapters(rootFiles, "正文/第2章.md")).toEqual({
      prev: "正文/第1章.md",
      next: "正文/第3章.txt",
      index: 1,
      total: 4
    });
    expect(adjacentStoryChapters(rootFiles, "正文/第10章.md")).toEqual({
      prev: "正文/第3章.txt",
      index: 3,
      total: 4
    });
    expect(adjacentStoryChapters(rootFiles, "霜雪录/正文/第1章.md")).toEqual({
      next: "霜雪录/正文/第2章.md",
      index: 0,
      total: 2
    });
    expect(adjacentStoryChapters(rootFiles, "青云志/正文/第1章.md")).toEqual({
      index: 0,
      total: 1
    });
    expect(adjacentStoryChapters(rootFiles, "大纲/卷纲.md")).toEqual({});
    expect(adjacentStoryChapters(rootFiles, "正文/封面.png")).toEqual({});
    expect(adjacentStoryChapters(rootFiles, "剧集/正文/第1章.md")).toEqual({});
    expect(adjacentStoryChapters(rootFiles, undefined)).toEqual({});
  });

  it("walks chapters numbered in Chinese from 第一章 on, in books of any depth", () => {
    const files = ["一", "二", "三", "十", "十一"].map((numeral) => ({ path: `系列/雨夜/正文/第${numeral}章.md` })).reverse();
    expect(adjacentStoryChapters(files, "系列/雨夜/正文/第一章.md")).toEqual({ next: "系列/雨夜/正文/第二章.md", index: 0, total: 5 });
    expect(adjacentStoryChapters(files, "系列/雨夜/正文/第十章.md")).toEqual({ prev: "系列/雨夜/正文/第三章.md", next: "系列/雨夜/正文/第十一章.md", index: 3, total: 5 });
  });
});
