import { DisclosureRow } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import type { ReactNode } from "react";
import type { ProductionIntentAction } from "../production-intent.js";
import { BookSparkIcon, ClapperIcon } from "./workbench-icons.js";

type Stage = "preparing" | "running" | "stopped" | "error" | "done";
type StageLabels = Readonly<Record<Stage, string>>;

const ROLE_STAGES: StageLabels = { preparing: "准备中", running: "运行中", stopped: "已停止", error: "失败", done: "完成" };
const PRODUCTION_STAGES: StageLabels = { preparing: "准备中", running: "执行中", stopped: "已停止", error: "失败", done: "已应用" };
const PRODUCTION_ACTIONS: Readonly<Record<ProductionIntentAction, string>> = {
  open_section: "切换生产视图",
  focus_target: "聚焦目标",
  set_sequence: "调整镜头顺序",
  track_job: "登记任务"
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

function ToolCard({ call, icon, title, subject, stages }: {
  readonly call: ToolCallViewProps;
  readonly icon: ReactNode;
  readonly title: string;
  readonly subject: string | undefined;
  readonly stages: StageLabels;
}) {
  const { expanded, toggle } = call.useDisclosure();
  const stage = stageOf(call);
  const output = call.phase === "result"
    ? call.block.content.map((item) => item.type === "text" ? item.text : JSON.stringify(item, null, 2)).join("\n")
    : undefined;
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
      <em>{stages[stage]}</em>
    </span>}
  >
    <div className="oh-story-tool-body">
      {output !== undefined && <pre>{output}</pre>}
      {inspect !== undefined && <button type="button" onClick={inspect}>在轨迹中检查</button>}
    </div>
  </DisclosureRow>;
}

export function RoleToolView(call: ToolCallViewProps) {
  return <ToolCard call={call} icon={<BookSparkIcon size={14} />} title="Role" subject={argument(call, "role")} stages={ROLE_STAGES} />;
}

export function ProductionToolView(call: ToolCallViewProps) {
  const action = argument(call, "action");
  const label = action === undefined ? undefined : (PRODUCTION_ACTIONS as Readonly<Record<string, string>>)[action] ?? action;
  const subject = [argument(call, "episode"), label].filter((part) => part !== undefined).join(" · ");
  return <ToolCard call={call} icon={<ClapperIcon size={14} />} title="短剧生产" subject={subject === "" ? undefined : subject} stages={PRODUCTION_STAGES} />;
}
