/**
 * Folds successful `oh_story_production` calls into the intents still in effect, so the workbench
 * reads the current shot order, jobs and focus from the whole Session instead of from the Chat rows
 * the browser happens to have loaded.
 */
import type { SessionEvent, SessionHeader } from "@deepseek-ai/dsh-session";
import type {} from "@deepseek-ai/dsh-session-projection";
import type {} from "@deepseek-ai/dsh-tool-registry-ptc/types";
import * as z from "zod";
import {
  OH_STORY_PRODUCTION_TOOL_NAME,
  validateProductionIntent,
  type ProductionIntentArgs,
  type ProductionIntentEntry,
  type ValidatedProductionIntent
} from "./production-intent.js";

interface ProductionProjectionState {
  /** Arguments of our calls whose result has not arrived, by call ID. */
  readonly pending: Readonly<Record<string, string>>;
  readonly intents: readonly ProductionIntentEntry[];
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
function slotOf(intent: ValidatedProductionIntent): string {
  if (intent.action === "set_sequence") return `sequence:${intent.episode}`;
  if (intent.action === "track_job") return `job:${intent.episode}:${intent.jobId}`;
  return intent.action;
}

function settle(state: ProductionProjectionState, seq: number, args: unknown): ProductionProjectionState {
  const intent = intentOf(args);
  if (intent === undefined) return state;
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

const intentsSchema = z.array(z.object({
  seq: z.number(),
  intent: z.custom<ValidatedProductionIntent>((value) => intentOf(value) !== undefined),
  inherited: z.literal(true).optional()
})) as z.ZodType<readonly ProductionIntentEntry[]>;

const stateSchema: z.ZodType<ProductionProjectionState> = z.object({ pending: z.record(z.string(), z.string()), intents: intentsSchema, inheritedEvents: z.number() });

export const productionProjection = {
  key: "ohStoryProduction" as const,
  stateVersion: 1,
  stateSchema,
  init: (_header: SessionHeader, inheritedEventCount: number): ProductionProjectionState => ({ pending: {}, intents: [], inheritedEvents: inheritedEventCount }),
  apply,
  wire: {
    // Kept out of Session list rows (the map entry carries the matching type mark).
    summary: false,
    viewSchema: intentsSchema,
    view: (state: ProductionProjectionState) => state.intents
  }
};
