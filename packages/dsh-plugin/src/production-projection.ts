/**
 * Folds successful `oh_story_production` calls into the intents still in effect, so the workbench
 * reads the current shot order, jobs and focus from the whole Session instead of from the Chat rows
 * the browser happens to have loaded. It also records how each turn that was asked to prepare a job
 * ended: only then is it the creator's turn, usually to confirm the job's parameters in Chat.
 */
import type { SessionEvent, SessionHeader } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-session-projection";
import type {} from "@deepseek-ai/dsh-tool-registry-ptc/types";
import * as z from "zod";
import {
  isEpisodeDirectory,
  OH_STORY_PRODUCTION_TOOL_NAME,
  validateProductionIntent,
  type PreparationEnded,
  type ProductionIntentArgs,
  type ProductionIntentEntry,
  type ValidatedProductionIntent
} from "./production-intent.js";

interface ProductionProjectionState {
  /** Arguments of our calls whose result has not arrived, by call ID. */
  readonly pending: Readonly<Record<string, string>>;
  readonly intents: readonly ProductionIntentEntry[];
  /** Jobs the creator asked the open turn to prepare, by the 任务 ID label in the message. */
  readonly preparing: readonly string[];
  /** The episode each of the creator's orders is for, by job ID, as the message's 放到 line says. */
  readonly ordered: Readonly<Record<string, string>>;
  /** How many events, from the first, this Session's log copied from the one it was forked from. */
  readonly inheritedEvents: number;
}

/** The validated intent without its undefined fields: projection state must be plain JSON. */
function intentOf(args: unknown): ValidatedProductionIntent | undefined {
  try {
    return JSON.parse(JSON.stringify(validateProductionIntent(args as ProductionIntentArgs))) as ValidatedProductionIntent;
  } catch {
    return undefined;
  }
}

function parsed(json: string): unknown {
  try { return JSON.parse(json) as unknown; } catch { return undefined; }
}

const navigates = ({ intent }: ProductionIntentEntry): boolean => intent.action === "open_section" || intent.action === "focus_target";

/** What a newer intent replaces: the open section, the focused target, one episode's shot order, or one job. */
function slotOf(intent: ProductionIntentEntry["intent"]): string {
  if (intent.action === "preparation_ended") return `preparation:${intent.jobId}`;
  if (intent.action === "set_sequence") return `sequence:${intent.episode}`;
  // Beside the registration, never instead of it: that one still tells which run is whose.
  if (intent.action === "cancel_job") return `cancel:${intent.jobId}`;
  if (intent.action === "track_job") return `job:${intent.episode}:${intent.jobId}`;
  return intent.action;
}

/** The jobs a message of the workbench orders, each with the episode its results go to. */
function ordersIn(text: string): readonly { readonly jobId: string; readonly episode: string | undefined }[] {
  let episode: string | undefined;
  return text.split(/\r?\n/u).flatMap((line) => {
    episode = /^放到\s*[：:]\s*(.+?)\/制作成果(?:\/|\s*$)/u.exec(line)?.[1] ?? episode;
    return [...line.matchAll(/任务\s*ID\s*[：:]\s*([^\s.,;、。]+)/gu)].flatMap((match) => match[1] === undefined ? [] : [{ jobId: match[1], episode }]);
  });
}

function settle(state: ProductionProjectionState, seq: number, args: unknown): ProductionProjectionState {
  const asked = intentOf(args);
  if (asked === undefined) return state;
  // The Agent may name the episode without the folder of its project. Filed under another episode, a
  // running job would leave its shot free to order, and to charge, again.
  const intent = asked.action === "track_job" ? { ...asked, episode: state.ordered[asked.jobId] ?? asked.episode } : asked;
  const slot = slotOf(intent);
  const previous = state.intents.find((entry) => slotOf(entry.intent) === slot);
  // Re-registering a job may omit its prompt and output count, which then stay as recorded.
  const merged = intent.action === "track_job" ? { ...previous?.intent, ...intent } : intent;
  const inherited = intent.action === "track_job" && (seq < state.inheritedEvents || previous?.inherited === true);
  return { ...state, intents: [...state.intents.filter((entry) => entry !== previous), { seq, intent: merged, ...inherited ? { inherited } : {} }] };
}

function apply(state: ProductionProjectionState, event: SessionEvent): ProductionProjectionState {
  switch (event.type) {
    // A page follows a focus request while its Turn is the latest one; opening the Session later must
    // not jump back to it.
    case "turn/start":
      return state.intents.some(navigates) ? { ...state, intents: state.intents.filter((entry) => !navigates(entry)) } : state;
    case "user/message": {
      if (event.data.source.kind !== "user") return state;
      const text = event.data.content.flatMap((block) => block.type === "text" ? [block.text] : []).join("\n");
      const orders = ordersIn(text);
      if (orders.length === 0) return state;
      const placed = orders.flatMap(({ jobId, episode }) => episode !== undefined && isEpisodeDirectory(episode) ? [[jobId, episode] as const] : []);
      return { ...state, preparing: [...state.preparing, ...orders.map(({ jobId }) => jobId)], ordered: { ...state.ordered, ...Object.fromEntries(placed) } };
    }
    case "turn/end": {
      if (state.preparing.length === 0) return state;
      const { kind } = event.data.reason;
      const outcome = kind === "completed" ? "shown" : kind === "aborted" ? "stopped" : "failed";
      const ended = [...new Set(state.preparing)].map((jobId) => ({ seq: event.seq, intent: { action: "preparation_ended", jobId, outcome } as const }));
      const replaced = new Set(ended.map(({ intent }) => slotOf(intent)));
      return { ...state, preparing: [], intents: [...state.intents.filter((entry) => !replaced.has(slotOf(entry.intent))), ...ended] };
    }
    case "tool/call":
      return event.data.name === OH_STORY_PRODUCTION_TOOL_NAME
        ? { ...state, pending: { ...state.pending, [event.data.callId]: event.data.arguments } }
        : state;
    case "tool/result": {
      const { toolCallId, isError } = event.data.message;
      const { [toolCallId]: args, ...pending } = state.pending;
      if (args === undefined) return state;
      const next = { ...state, pending };
      return isError === true ? next : settle(next, event.seq, parsed(args));
    }
    // Agent Mode calls the tool from inside `run_code`; one event carries both the call and its outcome.
    case "tool/ptc-dispatch":
      return event.data.name === OH_STORY_PRODUCTION_TOOL_NAME && !event.data.isError
        ? settle(state, event.seq, event.data.arguments)
        : state;
    default:
      return state;
  }
}

const preparationSchema: z.ZodType<PreparationEnded> = z.object({
  action: z.literal("preparation_ended"),
  jobId: z.string(),
  outcome: z.enum(["shown", "stopped", "failed"])
});
const intentsSchema = z.array(z.object({
  seq: z.number(),
  intent: z.union([preparationSchema, z.custom<ValidatedProductionIntent>((value) => intentOf(value) !== undefined)]),
  inherited: z.literal(true).optional()
})) as z.ZodType<readonly ProductionIntentEntry[]>;

const stateSchema: z.ZodType<ProductionProjectionState> = z.object({
  pending: z.record(z.string(), z.string()),
  intents: intentsSchema,
  preparing: z.array(z.string()),
  ordered: z.record(z.string(), z.string()),
  inheritedEvents: z.number()
});

export const productionProjection = {
  key: "ohStoryProduction" as const,
  stateVersion: 3,
  stateSchema,
  init: (_header: SessionHeader, inheritedEventCount: number): ProductionProjectionState => ({ pending: {}, intents: [], preparing: [], ordered: {}, inheritedEvents: inheritedEventCount }),
  apply,
  wire: {
    // Kept out of Session list rows (the map entry carries the matching type mark).
    summary: false,
    viewSchema: intentsSchema,
    view: (state: ProductionProjectionState) => state.intents
  }
};
