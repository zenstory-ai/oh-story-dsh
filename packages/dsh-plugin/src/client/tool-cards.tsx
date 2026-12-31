import { DisclosureRow } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import type { ReactNode } from "react";
import type { WorkOutcome } from "../background-work.js";
import type { ProductionIntentAction } from "../production-intent.js";
import { roleParent, roleState, useMediaRuns, type MediaRunStatus, type RoleState } from "./background-work.js";
import { useClientRuntime } from "./client-runtime.js";
import { BookSparkIcon, ClapperIcon } from "./workbench-icons.js";

type Stage = "preparing" | "running" | "stopped" | "error" | "done";
type StageLabels = Readonly<Record<Stage, string>>;
/** How a card shows work that goes on after its call returned. */
type Shown = readonly [stage: Stage, label: string];

const ROLE_STAGES: StageLabels = { preparing: "准备中", running: "运行中", stopped: "已停止", error: "失败", done: "完成" };
const PRODUCTION_STAGES: StageLabels = { preparing: "准备中", running: "执行中", stopped: "已停止", error: "失败", done: "已应用" };
const PRODUCTION_ACTIONS: Readonly<Record<ProductionIntentAction, string>> = {
  open_section: "切换生产视图",
  focus_target: "聚焦目标",
  set_sequence: "调整镜头顺序",
  track_job: "登记任务",
  cancel_job: "撤下任务"
};

const ROLE_STATES: Readonly<Record<RoleState, Shown>> = {
  started: ["done", "已在后台启动"],
  running: ["running", "运行中"],
  finished: ["done", "完成"],
  failed: ["error", "失败"],
  stopped: ["stopped", "已停止"],
  interrupted: ["stopped", "已中断"],
  ended: ["stopped", "已结束"],
  lost: ["stopped", "已结束"]
};
/** What the creator can expect of a Role, unless its label says it all. `parent` is the Session that started it. */
function roleNote(state: RoleState, outcome: WorkOutcome | undefined, parent: string | undefined, sessionId: string): string | undefined {
  const working = state === "started" || state === "running";
  // An end recorded in this Session's log came before the fork.
  if (parent !== undefined && parent !== sessionId && (working || outcome === undefined)) return "这个 Role 属于原来的对话，结果会发到那里，不会出现在这里。";
  if (working) return parent === undefined ? undefined : "这个 Role 在后台工作，结果会作为新消息发到对话里。";
  return state === "interrupted" || state === "ended" || state === "lost"
    ? "这个 Role 没来得及把结果送回对话就停了。需要的话，可以让 Agent 接着做或重新派出。"
    : undefined;
}
const MEDIA_STATES: Readonly<Record<MediaRunStatus, Shown>> = {
  running: ["running", "运行中"],
  stopping: ["running", "正在停止"],
  finished: ["done", "完成"],
  failed: ["error", "失败（可能已计费）"],
  stopped: ["stopped", "已停止（可能已计费）"],
  interrupted: ["stopped", "已中断（可能已计费）"],
  lost: ["stopped", "状态未知（可能已计费）"],
  elsewhere: ["done", "在原来的对话里生成"]
};
const MEDIA_WORKING = "生成在后台进行，停止对话不会停止它；结束后会有新消息。";
const MEDIA_NOTES: Partial<Record<MediaRunStatus, string>> = {
  running: MEDIA_WORKING,
  lost: "没有这次生成结束的记录，它可能还在运行，也可能已经计费。请先等一等并检查成果，不要直接重新生成。",
  elsewhere: "这次生成是在原来的对话里开始的，这里看不到它是否完成，也不会收到消息。请先回到那个对话核对；在这里重新生成，可能会重复扣费。"
};
const MEDIA_SCRIPTS: Readonly<Record<string, string>> = {
  "short-drama-produce/production_tool.py": "短剧画面与音乐",
  "video-recap/tts.py": "配音",
  "video-recap/transcribe.py": "语音转文字"
};

/** DSH's codes for a call the user stopped, one stopped before it started, and one cut off by a restart. */
const STOPPED_CODES: ReadonlySet<string> = new Set(["ABORTED", "ABORTED_BEFORE_DISPATCH", "interrupted"]);

function stageOf({ phase, block }: ToolCallViewProps): Stage {
  if (phase === "preparing") return "preparing";
  if (phase === "start") return "running";
  if (!block.isError) return "done";
  return STOPPED_CODES.has(block.error?.code ?? "") ? "stopped" : "error";
}

/**
 * One finished string argument, or undefined while the model is still writing it. Read this during
 * render: a preparing call's `args` grows in place and DSH re-renders the card for the fields it read.
 */
function argument({ block }: ToolCallViewProps, key: string): string | undefined {
  return block.args.complete(key) ? block.args.text(key) : undefined;
}

/** A settled call's `presentationMeta`; calls recorded by older versions have none. */
function metaOf({ phase, block }: ToolCallViewProps): Readonly<Record<string, unknown>> {
  return phase === "result" && !block.isError && typeof block.meta === "object" && block.meta !== null ? block.meta as Record<string, unknown> : {};
}

function outputOf(call: ToolCallViewProps): string | undefined {
  return call.phase === "result"
    ? call.block.content.map((item) => item.type === "text" ? item.text : JSON.stringify(item, null, 2)).join("\n")
    : undefined;
}

function ToolCard({ call, icon, title, subject, stages, shown, note }: {
  readonly call: ToolCallViewProps;
  readonly icon: ReactNode;
  readonly title: string;
  readonly subject: string | undefined;
  readonly stages: StageLabels;
  /** Replaces the call's own stage once the call has started background work. */
  readonly shown?: Shown | undefined;
  readonly note?: string | undefined;
}) {
  const { expanded, toggle } = call.useDisclosure();
  const [stage, label] = shown ?? [stageOf(call), stages[stageOf(call)]];
  const output = outputOf(call);
  const { inspect } = call;
  const expandable = output !== undefined || inspect !== undefined;
  return <DisclosureRow
    icon={icon}
    title={title}
    open={expanded && expandable}
    expandable={expandable}
    expandOnRowClick
    keepContentWhenOpen
    onToggle={toggle}
    running={stage === "preparing" || stage === "running"}
    collapsedContent={<span className="oh-story-tool-summary" data-stage={stage}>
      {subject !== undefined && <strong>{subject}</strong>}
      <em>{label}</em>
    </span>}
  >
    <div className="oh-story-tool-body">
      {note !== undefined && <p>{note}</p>}
      {output !== undefined && <pre>{output}</pre>}
      {inspect !== undefined && <button type="button" onClick={inspect}>在轨迹中检查</button>}
    </div>
  </DisclosureRow>;
}

export function RoleToolView(call: ToolCallViewProps) {
  const { kind, runId } = metaOf(call);
  const child = kind === "started" && typeof runId === "string" ? runId : undefined;
  const outcome = call.useProjection("ohStoryBackground", (work) => child === undefined ? undefined : work?.roles[child]);
  const state = call.useSessions((sessions) => child === undefined ? undefined : roleState(sessions, child, outcome));
  const parent = call.useSessions((sessions) => child === undefined ? undefined : roleParent(sessions, child));
  return <ToolCard
    call={call}
    icon={<BookSparkIcon size={14} />}
    title="Role"
    subject={argument(call, "role")}
    stages={ROLE_STAGES}
    shown={state && ROLE_STATES[state]}
    note={state && roleNote(state, outcome, parent, call.sessionId)}
  />;
}

/** How a run that the call waited for ended. Older versions recorded it only in the result text. */
function waitedOutcome(call: ToolCallViewProps): WorkOutcome {
  const meta = metaOf(call);
  const code = meta.kind === "foreground" ? meta.exitCode : /^\S+ exited with (signal|\d+)/u.exec(outputOf(call) ?? "")?.[1] ?? 0;
  if (code === null || code === "signal") return "stopped";
  return Number(code) === 0 ? "finished" : "failed";
}

export function MediaRunToolView(call: ToolCallViewProps) {
  const { kind, jobId } = metaOf(call);
  const runs = useMediaRuns(useClientRuntime().jobs, call.sessionId, call.useProjection("ohStoryBackground"));
  const script = argument(call, "script");
  const background = kind === "background";
  const status = background ? runs.find((run) => run.jobId === jobId)?.status : stageOf(call) === "done" ? waitedOutcome(call) : undefined;
  return <ToolCard
    call={call}
    icon={<ClapperIcon size={14} />}
    title="媒体生成"
    subject={script === undefined ? undefined : MEDIA_SCRIPTS[script] ?? script}
    stages={ROLE_STAGES}
    shown={status === undefined ? background ? ROLE_STATES.started : undefined : MEDIA_STATES[status]}
    note={background ? MEDIA_NOTES[status ?? "running"] : undefined}
  />;
}

export function ProductionToolView(call: ToolCallViewProps) {
  const action = argument(call, "action");
  const label = action === undefined ? undefined : (PRODUCTION_ACTIONS as Readonly<Record<string, string>>)[action] ?? action;
  const subject = [argument(call, "episode"), label].filter((part) => part !== undefined).join(" · ");
  return <ToolCard call={call} icon={<ClapperIcon size={14} />} title="短剧生产" subject={subject === "" ? undefined : subject} stages={PRODUCTION_STAGES} />;
}
