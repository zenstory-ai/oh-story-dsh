import { DisclosureRow } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import type { ReactNode } from "react";
import type { WorkOutcome } from "../background-work.js";
import type { ProductionIntentAction } from "../production-intent.js";
import { roleParent, roleState, useMediaRuns, type MediaRunStatus, type RoleState } from "./background-work.js";
import { useClientRuntime } from "./client-runtime.js";
import { useI18n, type PlainKey } from "./i18n.js";
import { BookSparkIcon, ClapperIcon } from "./workbench-icons.js";

type Stage = "preparing" | "running" | "stopped" | "error" | "done";
type StageLabels = Readonly<Record<Stage, PlainKey>>;
/** How a card shows work that goes on after its call returned. */
type Shown = readonly [stage: Stage, label: PlainKey];

const ROLE_STAGES: StageLabels = { preparing: "shell.tool.preparing", running: "shell.tool.running", stopped: "shell.tool.stopped", error: "shared.failed", done: "shell.tool.done" };
const PRODUCTION_STAGES: StageLabels = { preparing: "shell.tool.preparing", running: "shell.tool.applying", stopped: "shell.tool.stopped", error: "shared.failed", done: "shell.tool.applied" };
const PRODUCTION_ACTIONS: Readonly<Record<ProductionIntentAction, PlainKey>> = {
  open_section: "shell.tool.action.section",
  focus_target: "shell.tool.action.focus",
  set_sequence: "shell.tool.action.sequence",
  track_job: "shell.tool.action.track",
  cancel_job: "shell.tool.action.cancel"
};

const ROLE_STATES: Readonly<Record<RoleState, Shown>> = {
  started: ["done", "shell.tool.started"],
  running: ["running", "shell.tool.running"],
  finished: ["done", "shell.tool.done"],
  failed: ["error", "shared.failed"],
  stopped: ["stopped", "shell.tool.stopped"],
  interrupted: ["stopped", "shell.tool.interrupted"],
  ended: ["stopped", "shell.tool.ended"],
  lost: ["stopped", "shell.tool.ended"]
};
/** What the creator can expect of a Role, unless its label says it all. `parent` is the Session that started it. */
function roleNote(state: RoleState, outcome: WorkOutcome | undefined, parent: string | undefined, sessionId: string): PlainKey | undefined {
  const working = state === "started" || state === "running";
  // An end recorded in this Session's log came before the fork.
  if (parent !== undefined && parent !== sessionId && (working || outcome === undefined)) return "shell.tool.role.elsewhere";
  if (working) return parent === undefined ? undefined : "shell.tool.role.background";
  return state === "interrupted" || state === "ended" || state === "lost"
    ? "shell.tool.role.lost"
    : undefined;
}
const MEDIA_STATES: Readonly<Record<MediaRunStatus, Shown>> = {
  running: ["running", "shell.tool.running"],
  stopping: ["running", "shell.tool.stopping"],
  finished: ["done", "shell.tool.done"],
  failed: ["error", "shell.tool.media.failed"],
  stopped: ["stopped", "shell.tool.media.stopped"],
  interrupted: ["stopped", "shell.tool.media.interrupted"],
  lost: ["stopped", "shell.tool.media.lost"],
  elsewhere: ["done", "shell.tool.media.elsewhere"]
};
const MEDIA_NOTES: Partial<Record<MediaRunStatus, PlainKey>> = {
  running: "shell.tool.media.running.note",
  lost: "shell.tool.media.lost.note",
  elsewhere: "shell.tool.media.elsewhere.note"
};
const MEDIA_SCRIPTS: Readonly<Record<string, PlainKey>> = {
  "short-drama-produce/production_tool.py": "shell.tool.media.drama",
  "video-recap/tts.py": "shared.media.voiceover",
  "video-recap/transcribe.py": "shared.media.transcription"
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
  readonly title: PlainKey;
  readonly subject: string | undefined;
  readonly stages: StageLabels;
  /** Replaces the call's own stage once the call has started background work. */
  readonly shown?: Shown | undefined;
  readonly note?: PlainKey | undefined;
}) {
  const { t } = useI18n();
  const { expanded, toggle } = call.useDisclosure();
  const [stage, label] = shown ?? [stageOf(call), stages[stageOf(call)]];
  const output = outputOf(call);
  const { inspect } = call;
  const expandable = output !== undefined || inspect !== undefined;
  return <DisclosureRow
    icon={icon}
    title={t(title)}
    open={expanded && expandable}
    expandable={expandable}
    expandOnRowClick
    keepContentWhenOpen
    onToggle={toggle}
    running={stage === "preparing" || stage === "running"}
    collapsedContent={<span className="oh-story-tool-summary" data-stage={stage}>
      {subject !== undefined && <strong>{subject}</strong>}
      <em>{t(label)}</em>
    </span>}
  >
    <div className="oh-story-tool-body">
      {note !== undefined && <p>{t(note)}</p>}
      {output !== undefined && <pre>{output}</pre>}
      {inspect !== undefined && <button type="button" onClick={inspect}>{t("shell.tool.inspect")}</button>}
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
    title="shell.tool.role"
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
  const { t } = useI18n();
  const { kind, jobId } = metaOf(call);
  const runs = useMediaRuns(useClientRuntime().jobs, call.sessionId, call.useProjection("ohStoryBackground"));
  const script = argument(call, "script");
  const scriptLabel = script === undefined ? undefined : MEDIA_SCRIPTS[script];
  const background = kind === "background";
  const status = background ? runs.find((run) => run.jobId === jobId)?.status : stageOf(call) === "done" ? waitedOutcome(call) : undefined;
  return <ToolCard
    call={call}
    icon={<ClapperIcon size={14} />}
    title="shell.tool.media"
    subject={scriptLabel === undefined ? script : t(scriptLabel)}
    stages={ROLE_STAGES}
    shown={status === undefined ? background ? ROLE_STATES.started : undefined : MEDIA_STATES[status]}
    note={background ? MEDIA_NOTES[status ?? "running"] : undefined}
  />;
}

export function ProductionToolView(call: ToolCallViewProps) {
  const { t } = useI18n();
  const action = argument(call, "action");
  const label = action === undefined ? undefined : (PRODUCTION_ACTIONS as Readonly<Record<string, PlainKey>>)[action];
  const subject = [argument(call, "episode"), label === undefined ? action : t(label)].filter((part) => part !== undefined).join(" · ");
  return <ToolCard call={call} icon={<ClapperIcon size={14} />} title="shell.tool.production" subject={subject === "" ? undefined : subject} stages={PRODUCTION_STAGES} />;
}
