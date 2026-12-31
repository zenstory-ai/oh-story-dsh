import type { AssistantChatData, ChatSnapshot } from "@deepseek-ai/dsh-client-ui-chat/client";
import type {
  ConversationTimelineSnapshot,
  PartialAssistant,
  RunningToolCall,
  ToolCallBlock
} from "@deepseek-ai/dsh-client-ui-conversation/client";
import {
  DRAMA_PROJECT_FILE,
  dramaPath,
  editableCreativePath,
  GAME_DIRECTORY,
  isCreativeRootPath,
  isDeliveryDocument,
  isMultiBookStoryPath,
  isPublishRootFile,
  isStoryDirectory,
  pathExtension,
  safeRelativePath,
  SHORT_STORY_FILE_SET,
  storyBook,
  unprovenDramaProject,
  VIDEO_DIRECTORY
} from "../creative-paths.js";
import { createPathOrder, isChapterPath } from "../manuscript.js";
import { videoRecordName } from "../video-files.js";
import type { I18n, PlainKey } from "./i18n.js";
import { programFileCalls } from "./program-calls.js";

export type MutationToolName = "write" | "edit" | "str_replace_editor";

export interface FileMutationActivity {
  readonly callId: string;
  readonly name: MutationToolName;
  readonly argsRaw: string;
  readonly stage: "streaming" | "running";
  readonly path: string | undefined;
  readonly operation: "replace-file" | "replace-text" | "insert-text" | undefined;
  readonly oldText: string | undefined;
  readonly newText: string | undefined;
  readonly replaceAll: boolean;
}

interface JsonStringPrefix {
  readonly value: string;
  readonly complete: boolean;
}

export type WorkbenchMode = "story" | "drama" | "game" | "video";

const WORKBENCH_LABELS: Readonly<Record<WorkbenchMode, PlainKey>> = {
  story: "shell.mode.story",
  drama: "shell.mode.drama",
  game: "shell.mode.game",
  video: "shell.mode.video"
};

export function workbenchLabel({ t }: I18n, mode: WorkbenchMode): string {
  return t(WORKBENCH_LABELS[mode]);
}

export interface WorkspaceFilePath {
  readonly path: string;
}

/** Oh Story short fiction: one book as three files at the workspace root. */
export const SHORT_STORY_FILES: ReadonlySet<string> = SHORT_STORY_FILE_SET;
const MUTATING_CALLS = new Set(["write", "edit", "str_replace_editor", "apply_patch", "bash", "run_code", "oh_story_role"]);

/** Read the latest running Assistant step, including tool-only steps hidden from the Chat list. */
export function streamingAssistant(timeline: ConversationTimelineSnapshot): PartialAssistant | null {
  for (const turnNumber of timeline.turnOrder.toReversed()) {
    const turn = timeline.turns.get(turnNumber);
    if (turn === undefined) continue;
    for (const step of turn.steps.toReversed()) {
      const assistant: AssistantChatData | undefined = step.data.get("assistant-step");
      if (assistant?.status === "running") return assistant;
    }
  }
  return null;
}

function decodeEscape(character: string): string | undefined {
  switch (character) {
    case "\"": return "\"";
    case "\\": return "\\";
    case "/": return "/";
    case "b": return "\b";
    case "f": return "\f";
    case "n": return "\n";
    case "r": return "\r";
    case "t": return "\t";
    default: return undefined;
  }
}

/** Read a JSON string even while the model is still streaming its closing quote. */
export function jsonStringPrefix(raw: string, key: string): JsonStringPrefix | undefined {
  const match = new RegExp(`"${key.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}"\\s*:\\s*"`, "u").exec(raw);
  if (match === null) return undefined;
  let value = "";
  for (let index = match.index + match[0].length; index < raw.length; index += 1) {
    const character = raw[index] ?? "";
    if (character === "\"") return { value, complete: true };
    if (character !== "\\") { value += character; continue; }
    const escape = raw[index + 1];
    if (escape === undefined) return { value, complete: false };
    if (escape === "u") {
      const hex = raw.slice(index + 2, index + 6);
      if (!/^[\da-f]{4}$/iu.test(hex)) return { value, complete: false };
      value += String.fromCharCode(Number.parseInt(hex, 16));
      index += 5;
      continue;
    }
    const decoded = decodeEscape(escape);
    if (decoded === undefined) return { value, complete: false };
    value += decoded;
    index += 1;
  }
  return { value, complete: false };
}

function completedString(raw: string, key: string): string | undefined {
  const value = jsonStringPrefix(raw, key);
  return value?.complete === true ? value.value : undefined;
}

function parsedArgs(raw: string): Record<string, unknown> | undefined {
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
  } catch { return undefined; }
}

function mutationFromArgs(name: string, callId: string, argsRaw: string, stage: FileMutationActivity["stage"], argumentsComplete?: boolean): FileMutationActivity | undefined {
  const complete = parsedArgs(argsRaw);
  if (name === "write") {
    return {
      callId, name, argsRaw, stage,
      path: jsonStringPrefix(argsRaw, "file_path")?.value,
      operation: "replace-file",
      oldText: undefined,
      newText: jsonStringPrefix(argsRaw, "content")?.value,
      replaceAll: false
    };
  }
  if (name === "edit") {
    return {
      callId, name, argsRaw, stage,
      path: jsonStringPrefix(argsRaw, "file_path")?.value,
      operation: "replace-text",
      oldText: completedString(argsRaw, "old_string"),
      newText: jsonStringPrefix(argsRaw, "new_string")?.value,
      replaceAll: complete?.replace_all === true
    };
  }
  if (name !== "str_replace_editor") return undefined;
  const command = completedString(argsRaw, "command");
  if (command === "view") return undefined;
  const path = jsonStringPrefix(argsRaw, "path")?.value;
  if (command === "create") {
    return {
      callId, name, argsRaw, stage, path,
      operation: "replace-file",
      oldText: undefined,
      newText: jsonStringPrefix(argsRaw, "file_text")?.value,
      replaceAll: false
    };
  }
  if (command === "str_replace") {
    return {
      callId, name, argsRaw, stage, path,
      operation: "replace-text",
      oldText: completedString(argsRaw, "old_str"),
      newText: jsonStringPrefix(argsRaw, "new_str")?.value ?? ((argumentsComplete ?? complete !== undefined) ? "" : undefined),
      replaceAll: complete?.replace_all === true
    };
  }
  if (command === "insert") {
    return {
      callId, name, argsRaw, stage, path,
      operation: "insert-text",
      oldText: undefined,
      newText: jsonStringPrefix(argsRaw, "new_str")?.value,
      replaceAll: false
    };
  }
  return { callId, name, argsRaw, stage, path, operation: undefined, oldText: undefined, newText: undefined, replaceAll: false };
}

function visitRunning(blocks: readonly ToolCallBlock[], visit: (call: RunningToolCall) => void): void {
  for (const block of blocks) {
    if (!("kind" in block)) visit(block);
    visitRunning(block.subCalls, visit);
  }
}

/** A call a finished Assistant step issued that DSH has not settled yet. */
export interface UndispatchedCall {
  readonly callId: string;
  readonly name: string;
  readonly argsRaw: string;
}

/**
 * Calls of the open Turn whose Assistant step has finished streaming but that have no result yet.
 * DSH 0.1.7 hides such a call's tool row until its durable `tool/call` event — through pre-execute
 * hooks and any approval — so it is in neither `partial` nor the running calls, and a call it does
 * list on rc.2 stays `preparing` without arguments. The step's own tool-call block still holds them.
 */
export function undispatchedCalls(chat: ChatSnapshot): UndispatchedCall[] {
  const turnNumber = chat.timeline.turnOrder.at(-1);
  const turn = turnNumber === undefined ? undefined : chat.timeline.turns.get(turnNumber);
  // Only a closed Turn is finished: a Turn whose start fell outside the loaded history window
  // reports `unknown` while it still runs. Callers pass the result only while the Session runs.
  if (turn === undefined || turn.status === "closed") return [];
  const calls: UndispatchedCall[] = [];
  for (const step of turn.steps) {
    const assistant: AssistantChatData | undefined = step.data.get("assistant-step");
    if (assistant?.status !== "settled") continue;
    for (const block of assistant.blocks) {
      if (block.kind === "tool-call") calls.push({ callId: block.callId, name: block.name, argsRaw: block.argsRaw });
    }
  }
  if (calls.length === 0) return calls;
  const settled = new Set<string>();
  for (const root of toolCallRoots(chat)) {
    if ("kind" in root) settled.add(root.callId);
  }
  return calls.filter((call) => !settled.has(call.callId));
}

/**
 * The root block of every visible tool-call row, in Chat order.
 *
 * Read from Chat's own rows rather than the `legacy` compatibility slice. On 0.2.2-rc.5,
 * 0.2.3-alpha.4 and 0.3.0-rc.1 alike, the legacy slice is built from every tool-call node
 * (`chat-snapshot-builder.ts`, `case 'tool-call'`), while `order` holds only visible nodes
 * (`orderedVisibleChatNodes` / `isVisibleChatNode`). This reader therefore drops the hidden rows the
 * legacy slice kept: interrupted calls still `preparing` and rows whose state lost its root. Those
 * were stale "running" entries, so dropping them is intended. The Chat publishes no typed reader for
 * a row's payload outside its own package, so the root is read structurally.
 */
export function toolCallRoots(chat: ChatSnapshot): ToolCallBlock[] {
  const roots: ToolCallBlock[] = [];
  for (const key of chat.order) {
    const node = chat.nodes.get(key);
    if (node?.kind !== "tool-call") continue;
    const root = (node.data as { readonly root?: ToolCallBlock }).root;
    if (root !== undefined) roots.push(root);
  }
  return roots;
}

/** Tool calls still running, in Chat order: the roots that have no result yet. */
export function runningToolCalls(chat: ChatSnapshot): RunningToolCall[] {
  return toolCallRoots(chat).filter((root): root is RunningToolCall => !("kind" in root));
}

/** Same running calls by identity, so a selector re-renders only when the set changes. */
export function sameRunningCalls(left: readonly RunningToolCall[], right: readonly RunningToolCall[]): boolean {
  return left.length === right.length && left.every((call, index) => call === right[index]);
}

/** Same file mutations as far as the workbench renders them: target, stage and streamed arguments. */
export function sameFileMutations(left: readonly FileMutationActivity[], right: readonly FileMutationActivity[]): boolean {
  return left.length === right.length && left.every((activity, index) => {
    const other = right[index];
    if (other === undefined) return false;
    // Compare over both sides' keys so an optional field present on only one side counts as a change.
    const keys = new Set([...Object.keys(activity), ...Object.keys(other)] as (keyof FileMutationActivity)[]);
    return [...keys].every((key) => activity[key] === other[key]);
  });
}

export function sameUndispatchedCalls(left: readonly UndispatchedCall[], right: readonly UndispatchedCall[]): boolean {
  return left.length === right.length && left.every((call, index) => (
    call.callId === right[index]?.callId && call.argsRaw === right[index].argsRaw
  ));
}

/** The program text of a `run_code` call, however much of it has streamed. */
function programSource(call: RunningToolCall): string | undefined {
  return call.phase === "start" ? jsonStringPrefix(call.argsRaw, "code")?.value : call.args?.text("code");
}

/** Nested calls that finish at once: a program that only looked around is still about to write. */
const QUICK_CALLS: ReadonlySet<string> = new Set(["read", "glob", "grep", "oh_story_bundled_reference"]);

/**
 * File mutations of an Agent Mode program, in source order. While the program streams and until it
 * makes its first lasting call, these are the ones written out in its text; from then on only the
 * calls DSH has dispatched, so the workbench never waits on a write that comes after a long Role
 * run. A dispatched call keeps the id its text had, so an edit is previewed over the text it
 * started from. `dispatched` collects the nested calls accounted for here.
 */
function programMutations(callId: string, source: string, subCalls: readonly ToolCallBlock[], dispatched: Set<string>): FileMutationActivity[] {
  const nested = subCalls.map((block) => ({ block, call: "kind" in block ? block.call : block.phase === "start" ? block : null }));
  const pending = nested.every(({ call }) => call !== null && QUICK_CALLS.has(call.name));
  const paths = new Set<string>();
  return programFileCalls(source).flatMap(({ name, args }, index) => {
    const id = `${callId}:program:${index}`;
    const planned = mutationFromArgs(name, id, JSON.stringify(args), "streaming", false);
    if (planned?.path === undefined) return [];
    const { path } = planned;
    const actual = nested.find(({ block, call }) => call?.name === name && !dispatched.has(block.callId) && mutationFromArgs(name, id, call.argsRaw, "running")?.path === path);
    if (actual !== undefined) {
      dispatched.add(actual.block.callId);
      return "kind" in actual.block ? [] : [mutationFromArgs(name, id, actual.call!.argsRaw, "running")!];
    }
    // A later edit of the same file starts from text that does not exist yet.
    const readable = planned.newText !== undefined && (planned.operation === "replace-file" || !paths.has(path) && (planned.operation !== "replace-text" || planned.oldText !== undefined));
    paths.add(path);
    return pending && readable ? [planned] : [];
  });
}

/** Return every active file mutation in official DSH dispatch order, including nested Code Mode calls. */
export function fileMutations(
  runningCalls: readonly RunningToolCall[],
  partial: PartialAssistant | null = null,
  undispatched: readonly UndispatchedCall[] = []
): FileMutationActivity[] {
  const values: FileMutationActivity[] = [];
  const programs = new Set<string>();
  const dispatched = new Set<string>();
  const addProgram = (callId: string, source: string | undefined, subCalls: readonly ToolCallBlock[] = []): void => {
    if (source === undefined || source === "" || programs.has(callId)) return;
    programs.add(callId);
    values.push(...programMutations(callId, source, subCalls, dispatched));
  };
  visitRunning(runningCalls, (call) => {
    if (dispatched.has(call.callId)) return;
    if (call.name === "run_code") {
      addProgram(call.callId, programSource(call), call.subCalls);
      return;
    }
    if (call.phase === "start") {
      const mutation = mutationFromArgs(call.name, call.callId, call.argsRaw, "running");
      if (mutation !== undefined) values.push(mutation);
      return;
    }
    // Alpha publishes lazy arguments while preparing; rc.2 still relies on the
    // Assistant block below. Read on every projection, since args grows in place.
    if (call.args === undefined || !["write", "edit", "str_replace_editor"].includes(call.name)) return;
    const fields: Record<string, unknown> = {};
    for (const key of ["file_path", "path", "content", "file_text", "new_string", "new_str", "old_string", "old_str", "command", "insert_line", "replace_all"]) {
      if (["old_string", "old_str", "command"].includes(key) && !call.args.complete(key)) continue;
      const value = call.args.text(key) ?? call.args.value(key);
      if (value !== undefined) fields[key] = value;
    }
    if (Object.keys(fields).length === 0) return;
    const mutation = mutationFromArgs(call.name, call.callId, JSON.stringify(fields), "streaming", call.args.closed());
    if (mutation !== undefined) values.push(mutation);
  });
  for (const call of undispatched) {
    if (call.name === "run_code") { addProgram(call.callId, jsonStringPrefix(call.argsRaw, "code")?.value); continue; }
    if (values.some((candidate) => candidate.callId === call.callId)) continue;
    const mutation = mutationFromArgs(call.name, call.callId, call.argsRaw, "running");
    if (mutation !== undefined) values.push(mutation);
  }
  for (const block of partial?.blocks ?? []) {
    if (block.kind !== "tool-call") continue;
    if (block.name === "run_code") { addProgram(block.callId, jsonStringPrefix(block.argsRaw, "code")?.value); continue; }
    const value = mutationFromArgs(block.name, block.callId, block.argsRaw, "streaming");
    if (value !== undefined && !values.some((candidate) => candidate.callId === value.callId)) values.push(value);
  }
  return values;
}

/** Running calls whose settlement may have changed creative files. */
export function mutatingCallIds(runningCalls: readonly RunningToolCall[]): ReadonlySet<string> {
  const ids = new Set<string>();
  visitRunning(runningCalls, (call) => { if (MUTATING_CALLS.has(call.name)) ids.add(call.callId); });
  return ids;
}

function settledMutationSignals(block: ToolCallBlock): string[] {
  const nested = block.subCalls.flatMap(settledMutationSignals);
  if (!("kind" in block) || block.isError) return nested;
  if (block.call === null) return nested;
  const mutation = mutationFromArgs(block.call.name, block.callId, block.call.argsRaw, "running");
  return mutation?.path === undefined ? nested : [`${block.callId}\0${mutation.path}`, ...nested];
}

function latestSettledWrite(chat: ChatSnapshot): { readonly signal: string; readonly turn: number | undefined } | undefined {
  for (const key of chat.order.toReversed()) {
    const node = chat.nodes.get(key);
    if (node?.kind !== "tool-call") continue;
    const root = (node.data as { readonly root?: ToolCallBlock }).root;
    const signal = root === undefined ? undefined : settledMutationSignals(root).at(-1);
    if (signal === undefined) continue;
    const location = node.location;
    return { signal, turn: location.kind === "turn" || location.kind === "step" ? location.turn.turn : undefined };
  }
  return undefined;
}

/** Latest durable successful mutation, used when a fast call skips the live render window. */
export function latestSettledMutation(chat: ChatSnapshot): string | undefined {
  return latestSettledWrite(chat)?.signal;
}

/** The Turn that produced {@link latestSettledMutation}, when the Chat still locates it. */
export function latestSettledMutationTurn(chat: ChatSnapshot): number | undefined {
  return latestSettledWrite(chat)?.turn;
}

/** The last Turn while it is open. A reloaded Session shows history Turns as closed. */
export function openTurn(chat: ChatSnapshot): number | undefined {
  const turnNumber = chat.timeline.turnOrder.at(-1);
  if (turnNumber === undefined) return undefined;
  return chat.timeline.turns.get(turnNumber)?.status === "open" ? turnNumber : undefined;
}

/** The folders the workspace lists as short-drama projects, `/` between them: one value, so that a new listing alone changes nothing. */
export function dramaProjectFolders(files: readonly WorkspaceFilePath[] = []): string {
  return [...new Set(files.map((file) => dramaPath(file.path)?.project))].join("/");
}

/**
 * Convert a DSH tool path to the creative-relative path accepted by the narrow route. Without `projects`,
 * from {@link dramaProjectFolders}, a folder that only shares a name with short-drama ones is not taken for a project.
 */
export function creativeRelativePath(path: string | undefined, cwd: string | undefined, projects = ""): string | undefined {
  if (path === undefined || path === "") return undefined;
  const normalized = path.replaceAll("\\", "/");
  const root = cwd?.replaceAll("\\", "/").replace(/\/$/u, "");
  const insideRoot = root !== undefined && normalized.startsWith(`${root}/`);
  if ((normalized.startsWith("/") || /^[a-z]:\//iu.test(normalized) || normalized.startsWith("file:")) && !insideRoot) return undefined;
  const relative = insideRoot ? normalized.slice(root.length + 1) : normalized.replace(/^\.\//u, "");
  if (!safeRelativePath(relative) || !isCreativeRootPath(relative) || !editableCreativePath(relative)) return undefined;
  const folder = unprovenDramaProject(relative);
  return folder === undefined || projects.split("/").includes(folder) ? relative : undefined;
}

export function workbenchModeForPath(path: string | undefined): WorkbenchMode | undefined {
  if (path === undefined || path === "") return undefined;
  if (SHORT_STORY_FILE_SET.has(path) || isPublishRootFile(path) || isMultiBookStoryPath(path)) return "story";
  const directory = path.split("/", 1)[0];
  if (directory !== undefined && isStoryDirectory(directory)) return "story";
  if (dramaPath(path) !== undefined) return "drama";
  if (directory === GAME_DIRECTORY) return "game";
  if (directory === VIDEO_DIRECTORY) return "video";
  return undefined;
}

const VIDEO_ACTIVITY_LABELS: Readonly<Record<string, PlainKey>> = {
  "EDIT_PLAN.md": "shared.file.editPlan",
  "BRIEF.md": "shared.file.brief",
  "MEDIA_NOTES.md": "shared.file.mediaNotes",
  "STORYBOARD.md": "shared.file.storyboard",
  "SCRIPT.md": "shared.file.script",
  "PROMO.md": "shared.file.promo",
  "REFERENCE_NOTES.md": "shared.file.referenceNotes",
  "reference_metrics.json": "shared.file.referenceMetrics",
  "timeline.json": "shared.file.timeline",
  "check.json": "shared.file.check",
  "probe.json": "shared.file.probe",
  "transcript.json": "shared.file.transcript",
  "measure.json": "shared.file.measure",
  "plan.json": "shell.activity.shotReport",
  "narration.json": "shared.file.narration",
  "recap_story_plan.json": "shell.activity.storyPlan",
  "assembly_manifest.json": "shell.activity.assembly",
  "preview.mp4": "shared.file.roughCut",
  "edited_source.mp4": "shared.file.editedSource",
  "final.mp4": "shell.activity.finalVideo"
};

const GAME_ACTIVITY_LABELS: Readonly<Record<string, PlainKey>> = {
  "PRODUCT_BRIEF.md": "shell.activity.gameBrief",
  "SOURCE_BIBLE.md": "game.document.source",
  "CONCEPT.md": "shell.activity.gameConcept",
  "GAME_DESIGN.md": "shell.activity.gameDesign",
  "ART_DIRECTION.md": "shell.activity.gameArt",
  "BUILD_BRIEF.md": "shell.activity.gameBuildBrief",
  "verification.json": "shell.activity.gameVerification"
};

const AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".m4a", ".aac", ".flac"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".mkv", ".webm"]);

/** Names what a creative file is, by the Skills' file layouts (Video v0.8.0 / Story v0.11.0 / Drama v0.13.0 / Game v0.9.0). */
function fileActivityKey(path: string | undefined): PlainKey | undefined {
  if (path === undefined || path === "") return undefined;
  const normalized = path.replaceAll("\\", "/");
  const parts = normalized.split("/");
  const name = parts.at(-1) ?? "";
  const ext = pathExtension(name);
  const mode = workbenchModeForPath(normalized);

  if (mode === "video") {
    const exact = VIDEO_ACTIVITY_LABELS[videoRecordName(name)];
    if (exact !== undefined) return exact;
    if (ext === ".srt") return "shell.activity.srt";
    if (ext === ".ass") return "shell.activity.ass";
    if (VIDEO_EXTENSIONS.has(ext) && (parts.includes("out") || parts.includes("outputs") || /^recap_/iu.test(name))) {
      return "shell.activity.output";
    }
    if (VIDEO_EXTENSIONS.has(ext) && parts.includes("sources")) return "shell.activity.footage";
    return "shared.file.videoProject";
  }

  if (mode === "game") {
    const exact = GAME_ACTIVITY_LABELS[name];
    if (exact !== undefined) return exact;
    if (parts.includes("build")) return "shell.activity.gameBuild";
    return "game.project";
  }

  if (mode === "story") {
    if (isPublishRootFile(name)) return "shell.activity.publishing";
    const section = isMultiBookStoryPath(normalized) ? parts[1] : parts[0];
    switch (section) {
      case "拆文库": return "shell.activity.breakdown";
      case "扫榜": return "shell.activity.charts";
      case "封面": return "shell.activity.cover";
      case "对标": return "shell.activity.comparables";
      case "参考资料": return "shell.activity.references";
      case "正文":
      case "正文.md": return "shell.activity.manuscript";
      case "大纲":
      case "小节大纲.md": return "shell.activity.outline";
      case "设定":
      case "设定.md": return "shell.activity.storySettings";
      case "追踪": return "shell.activity.tracking";
      default: return "shell.activity.story";
    }
  }

  if (mode === "drama") {
    const inProject = dramaPath(normalized)?.inProject;
    if (inProject === DRAMA_PROJECT_FILE) return "shell.activity.dramaConfig";
    if (parts.some((segment) => /^MUSIC-/u.test(segment))) return "shell.activity.music";
    if (parts.some((segment) => /^GROUP-/u.test(segment))) return "shell.activity.shotGroup";
    if (AUDIO_EXTENSIONS.has(ext)) return "shell.activity.audio";
    if (name === "剧本.md" || name.toLocaleLowerCase() === "screenplay.md") return "shell.activity.screenplay";
    if (name === "分镜.md") return "shared.file.storyboard";
    if (name === "视觉设定.md") return "shared.file.visualDesign";
    if (name === "图片提示词.md") return "shell.activity.imagePrompts";
    if (name === "视频提示词.md") return "shell.activity.videoPrompts";
    if (name === "剪辑单.md") return "shell.activity.cutList";
    switch (inProject?.split("/", 1)[0]) {
      case "项目开发": return "shell.activity.development";
      case "设定集": return "shell.activity.dramaSettings";
      case "审查": return "shell.activity.review";
      case "输入": return "shell.activity.input";
      case "创作者决策": return "shell.activity.decisions";
      case "交付": return "shell.activity.delivery";
      case "剧集":
        if (parts.includes("成片")) return "shell.activity.output";
        if (parts.includes("制作成果")) return "shell.activity.productionMedia";
        return "shell.activity.episode";
      default: return "shell.activity.drama";
    }
  }

  return undefined;
}

/** {@link fileActivityKey} in the reader's language. */
export function fileActivityLabel({ t }: I18n, path: string | undefined): string | undefined {
  const key = fileActivityKey(path);
  return key === undefined ? undefined : t(key);
}

/**
 * The workbench to show when a Session first opens a workspace: the current one when it has
 * work, otherwise the first of 小说, 短剧, 游戏, 视频 that does.
 */
export function initialWorkbenchMode(
  current: WorkbenchMode,
  files: readonly WorkspaceFilePath[],
  games: readonly unknown[],
  videos: readonly unknown[]
): WorkbenchMode {
  return workbenchWithWork(current, files, games, videos) ?? current;
}

/**
 * The workbench that holds work, preferring the current one, or `undefined`
 * while the workspace holds no creative work at all. A blank workspace has no
 * answer yet: the caller keeps waiting instead of settling on the default.
 */
export function workbenchWithWork(
  current: WorkbenchMode,
  files: readonly WorkspaceFilePath[],
  games: readonly unknown[],
  videos: readonly unknown[]
): WorkbenchMode | undefined {
  const hasWork = (mode: WorkbenchMode): boolean => mode === "game"
    ? games.length > 0
    : mode === "video" ? videos.length > 0 : files.some((file) => workbenchModeForPath(file.path) === mode);
  if (hasWork(current)) return current;
  return (["story", "drama", "game", "video"] as const).find(hasWork);
}

/**
 * What the Skills note down for themselves: `_meta.json`, `_progress.md`, `_index.json`, `_coverage.md` and
 * everything in `_analysis_cache/`. It stays in the tree, but only the creator opens it. Other names with a
 * leading underscore may be the creator's own.
 */
export function isAgentRecord(path: string): boolean {
  return /(?:^|\/)(?:_(?:meta|index)\.json|_(?:progress|coverage)\.md|_analysis_cache\/.+)$/u.test(path);
}

/** Choose the first useful document when a creative workbench opens. */
export function preferredWorkbenchFile(
  files: readonly WorkspaceFilePath[],
  mode: WorkbenchMode
): string | undefined {
  const matching = files.filter((file) => workbenchModeForPath(file.path) === mode && !isAgentRecord(file.path));
  // Short dramas compare within their project, one that is the workspace itself first.
  if (mode === "drama") matching.sort((left, right) => Number(dramaPath(left.path)?.project !== "") - Number(dramaPath(right.path)?.project !== ""));
  const compared = (path: string): string => mode === "drama" ? dramaPath(path)?.inProject ?? path : path;
  const preferences = mode === "story"
    ? [
        /^正文\/.*\.(?:md|txt)$/u,
        /^[^/]+\/正文\/.*\.(?:md|txt)$/u,
        /^正文\.md$/u,
        /^[^/]+\/正文\.md$/u,
        /^小节大纲\.md$/u,
        /^大纲\/.*\.md$/u,
        /^[^/]+\/大纲\/.*\.md$/u,
        /^发布资料-[^/]+\.md$/u,
        /^拆文库\/.*\.md$/u,
        /^扫榜\/.*\.md$/u,
        /^封面\/.*\.md$/u,
        /\.md$/u
      ]
    : mode === "drama" ? [
        /^剧集\/EP0*1\/剧本\.md$/u,
        /^剧集\/.*\/剧本\.md$/u,
        /^剧集\/EP0*1\/screenplay\.md$/iu,
        /^剧集\/.*\/screenplay\.md$/iu,
        /^项目开发\/creative-brief\.md$/u,
        /^输入\/.*\.md$/u,
        /\.md$/u,
        /^short-drama\.json$/u
      ] : mode === "game" ? [
        /^game-adaptations\/[^/]+\/PRODUCT_BRIEF\.md$/u,
        /^game-adaptations\/[^/]+\/design\/GAME_DESIGN\.md$/u,
        /^game-adaptations\/[^/]+\/qa\/verification\.json$/u,
        /^game-adaptations\/[^/]+\/build\/app\/index\.html$/u,
        /\.md$/u
      ] : [
        /^video-recaps\/[^/]+\/work\/EDIT_PLAN\.md$/u,
        /^video-recaps\/[^/]+\/work\/BRIEF\.md$/u,
        /^video-recaps\/[^/]+\/work\/STORYBOARD\.md$/u,
        /^video-recaps\/[^/]+\/work\/SCRIPT\.md$/u,
        /^video-recaps\/[^/]+\/work\/MEDIA_NOTES\.md$/u,
        /^video-recaps\/[^/]+\/work\/timeline\.json$/u,
        /^video-recaps\/[^/]+\/work\/check\.json$/u,
        /^video-recaps\/[^/]+\/work\/REFERENCE_NOTES\.md$/u,
        /^video-recaps\/[^/]+\/work\/reference_metrics\.json$/u,
        /^video-recaps\/[^/]+\/work\/narration\.json$/u,
        /^video-recaps\/[^/]+\/work\/recap_story_plan\.json$/u,
        /^video-recaps\/[^/]+\/work\/assembly_manifest\.json$/u,
        /^video-recaps\/[^/]+\/.*\.srt$/iu
      ];
  for (const pattern of preferences) {
    const match = matching.find((file) => pattern.test(compared(file.path)));
    if (match !== undefined) return match.path;
  }
  return (matching.find((file) => !isDeliveryDocument(file.path)) ?? matching[0])?.path;
}

export interface AdjacentStoryChapters {
  readonly prev?: string | undefined;
  readonly next?: string | undefined;
  readonly index?: number | undefined;
  readonly total?: number | undefined;
}

/**
 * Find the previous and next `.md` or `.txt` chapter inside the same story `正文/` directory
 * (supports both root `正文/` and multi-book `{书名}/正文/`), in the project tree's order.
 */
export function adjacentStoryChapters(
  files: readonly WorkspaceFilePath[],
  selected?: string
): AdjacentStoryChapters {
  if (selected === undefined || selected === "" || workbenchModeForPath(selected) !== "story") return {};
  if (!isChapterPath(selected)) return {};
  const book = storyBook(selected);
  const unique = new Set(files.map((file) => file.path).filter((path) => isChapterPath(path) && storyBook(path) === book));
  const chapters = [...unique].sort(createPathOrder());
  const index = chapters.indexOf(selected);
  if (index < 0) return {};
  const prev = index > 0 ? chapters[index - 1] : undefined;
  const next = index + 1 < chapters.length ? chapters[index + 1] : undefined;
  return {
    ...(prev === undefined ? {} : { prev }),
    ...(next === undefined ? {} : { next }),
    index,
    total: chapters.length
  };
}

/** Project one streamed mutation over its immediate predecessor. */
export function previewMutation(activity: FileMutationActivity, base: string): string | undefined {
  if (activity.operation === "replace-file") return activity.newText;
  if (activity.operation === "replace-text") {
    if (activity.oldText === undefined || activity.newText === undefined || activity.oldText === "") return undefined;
    if (activity.replaceAll) return base.includes(activity.oldText) ? base.split(activity.oldText).join(activity.newText) : undefined;
    const at = base.indexOf(activity.oldText);
    return at < 0 ? undefined : `${base.slice(0, at)}${activity.newText}${base.slice(at + activity.oldText.length)}`;
  }
  if (activity.operation === "insert-text") {
    if (activity.newText === undefined) return undefined;
    const rawLine = /"insert_line"\s*:\s*(\d+)/u.exec(activity.argsRaw)?.[1];
    if (rawLine === undefined) return undefined;
    const line = Number.parseInt(rawLine, 10);
    const parts = base.split("\n");
    const at = Math.max(0, Math.min(parts.length, line));
    parts.splice(at, 0, activity.newText);
    return parts.join("\n");
  }
  return undefined;
}
