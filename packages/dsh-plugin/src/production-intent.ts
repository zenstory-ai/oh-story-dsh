import type { SessionProjectionSummaryExcluded } from "@deepseek-ai/dsh-session-projection/types";
import { dramaPath } from "./creative-paths.js";

export const OH_STORY_PRODUCTION_TOOL_NAME = "oh_story_production";

export const PRODUCTION_INTENT_ACTIONS = [
  "open_section",
  "focus_target",
  "set_sequence",
  "track_job",
  "cancel_job"
] as const;

export const PRODUCTION_INTENT_SECTIONS = ["shots", "assets", "tasks", "sequence", "canvas"] as const;
export const PRODUCTION_INTENT_JOB_KINDS = ["image", "video", "composition"] as const;

export type ProductionIntentAction = typeof PRODUCTION_INTENT_ACTIONS[number];
export type ProductionIntentSection = typeof PRODUCTION_INTENT_SECTIONS[number];
export type ProductionIntentJobKind = typeof PRODUCTION_INTENT_JOB_KINDS[number];

export interface ProductionIntentArgs {
  readonly action: ProductionIntentAction;
  readonly episode: string;
  readonly section?: ProductionIntentSection | undefined;
  readonly targetId?: string | undefined;
  readonly shotIds?: readonly string[] | undefined;
  readonly jobId?: string | undefined;
  readonly jobKind?: ProductionIntentJobKind | undefined;
  readonly expectedOutputs?: number | undefined;
  readonly prompt?: string | undefined;
}

export type ValidatedProductionIntent =
  | {
      readonly action: "open_section";
      readonly episode: string;
      readonly section: ProductionIntentSection;
    }
  | {
      readonly action: "focus_target";
      readonly episode: string;
      readonly targetId: string;
      readonly section?: ProductionIntentSection | undefined;
    }
  | {
      readonly action: "set_sequence";
      readonly episode: string;
      readonly shotIds: readonly string[];
    }
  | {
      readonly action: "track_job";
      readonly episode: string;
      readonly jobId: string;
      readonly targetId: string;
      readonly jobKind: ProductionIntentJobKind;
      readonly expectedOutputs?: number | undefined;
      readonly prompt?: string | undefined;
    }
  | {
      /** The creator called off an order in Chat before confirming it. */
      readonly action: "cancel_job";
      readonly episode: string;
      readonly jobId: string;
    };

/** The turn that was asked to prepare this job ended: its parameters are in Chat, or it was cut short. */
export interface PreparationEnded {
  readonly action: "preparation_ended";
  readonly jobId: string;
  readonly outcome: "shown" | "stopped" | "failed";
}

/** One intent still in effect, at the Session event that settled it. */
export interface ProductionIntentEntry {
  readonly seq: number;
  readonly intent: ValidatedProductionIntent | PreparationEnded;
  /** The job was registered before this Session was forked, so a run of the original Session may be generating it. */
  readonly inherited?: true;
}

declare module "@deepseek-ai/dsh-session-projection/types" {
  interface SessionProjectionMap {
    /** Production intents in effect in this Session, oldest first (see production-projection.ts). */
    ohStoryProduction: SessionProjectionSummaryExcluded<readonly ProductionIntentEntry[]>;
  }
}

/**
 * An invalid production intent. This module is shared with the browser bundle, so it cannot import
 * DSH's Host-side `ToolArgsError`; the oh_story_production tool rethrows this error as one.
 */
export class ProductionIntentError extends Error {
  override readonly name = "ProductionIntentError";
}

function requiredText(value: string | undefined, field: string): string {
  const normalized = value?.trim();
  if (!normalized) throw new ProductionIntentError(`oh_story_production ${field} is required for this action.`);
  if (normalized.length > 512) throw new ProductionIntentError(`oh_story_production ${field} is too long.`);
  return normalized;
}

/** `剧集/EP001`, or the same below the folder of a project that shares its workspace. */
export function isEpisodeDirectory(path: string): boolean {
  return /^剧集\/EP\d{3,}$/u.test(dramaPath(path)?.inProject ?? "");
}

/** Validate the cross-runtime UI intent without reading or mutating workspace state. */
export function validateProductionIntent<A extends ProductionIntentAction>(
  args: ProductionIntentArgs & { readonly action: A }
): Extract<ValidatedProductionIntent, { readonly action: A }>;
export function validateProductionIntent(args: ProductionIntentArgs): ValidatedProductionIntent;
export function validateProductionIntent(args: ProductionIntentArgs): ValidatedProductionIntent {
  const episode = args.episode.trim().replaceAll("\\", "/").replace(/\/$/u, "");
  if (!isEpisodeDirectory(episode)) {
    throw new ProductionIntentError("oh_story_production episode must use the creator path form 剧集/EP001, or <project folder>/剧集/EP001 when the project is a folder in the workspace.");
  }
  if (args.action === "open_section") {
    if (args.section === undefined) throw new ProductionIntentError("oh_story_production section is required for open_section.");
    return { action: args.action, episode, section: args.section };
  }
  if (args.action === "focus_target") {
    return { action: args.action, episode, targetId: requiredText(args.targetId, "targetId"), section: args.section };
  }
  if (args.action === "set_sequence") {
    const shotIds = args.shotIds?.map((value) => value.trim()).filter((value) => value !== "") ?? [];
    if (shotIds.length === 0) throw new ProductionIntentError("oh_story_production shotIds must contain at least one shot for set_sequence.");
    if (shotIds.length > 500 || new Set(shotIds).size !== shotIds.length || shotIds.some((value) => !/^SHOT-[A-Z0-9-]+$/u.test(value))) {
      throw new ProductionIntentError("oh_story_production shotIds must be unique canonical SHOT-* identifiers.");
    }
    return { action: args.action, episode, shotIds };
  }
  if (args.action === "cancel_job") return { action: args.action, episode, jobId: requiredText(args.jobId, "jobId") };
  // Leave expectedOutputs/prompt undefined when the caller omits them: track_job re-registers a job the
  // workbench already created, and defaulting here would silently reset a batch's count to 1.
  const expectedOutputs = args.expectedOutputs;
  if (expectedOutputs !== undefined && (!Number.isInteger(expectedOutputs) || expectedOutputs < 1 || expectedOutputs > 500)) {
    throw new ProductionIntentError("oh_story_production expectedOutputs must be an integer between 1 and 500.");
  }
  if (args.jobKind === undefined) throw new ProductionIntentError("oh_story_production jobKind is required for track_job.");
  const prompt = args.prompt?.trim();
  return {
    action: args.action,
    episode,
    jobId: requiredText(args.jobId, "jobId"),
    targetId: requiredText(args.targetId, "targetId"),
    jobKind: args.jobKind,
    expectedOutputs,
    prompt: prompt === "" ? undefined : prompt
  };
}
