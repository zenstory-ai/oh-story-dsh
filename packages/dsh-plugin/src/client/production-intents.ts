import { useEffect, type RefObject } from "react";
import { dramaPath } from "../creative-paths.js";
import type { ProductionIntentEntry } from "../production-intent.js";
import { episodeDirectoryForPath, episodeProject, isCreatorDocumentPath } from "./drama-production.js";
import { endPreparation, trackJob, withdrawUnconfirmed } from "./production-runtime.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";

/**
 * The episode the Agent means. It may leave out the folder of the project, as upstream's scripts do,
 * or name the folder of a project that is the workspace itself.
 */
export function intentEpisode(episode: string, episodes: readonly string[]): string {
  if (episodes.some((directory) => episodeProject(directory) === episodeProject(episode))) return episode;
  const candidates = episodes.filter((directory) => dramaPath(directory)?.inProject === dramaPath(episode)?.inProject);
  return candidates.length === 1 ? candidates[0]! : episode;
}

/** Applies what the Agent asked of the drama workbench through the production tool, each intent once. */
export function useProductionIntents({ productionIntents, workspace, workbenchModes, initialWorkbenchFor, expandPath, useStore, actions }: {
  readonly productionIntents: readonly ProductionIntentEntry[];
  readonly workspace: WorkspacePayload | undefined;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly initialWorkbenchFor: RefObject<string | undefined>;
  readonly expandPath: (path: string) => void;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): void {
  const { setWorkbench, setSelected, setEditorMode, setProductionSection } = actions;
  const productionIntentSeq = useStore((memory) => memory.productionIntentSeq);
  useEffect(() => {
    if (workspace === undefined) return;
    const pending = productionIntents.filter(({ seq }) => seq > productionIntentSeq);
    const latest = pending.at(-1);
    if (latest === undefined) return;
    const episodes = [...new Set(workspace.files.flatMap(({ path }) => isCreatorDocumentPath(path) ? episodeDirectoryForPath(path) ?? [] : []))];
    for (const { intent: asked, inherited } of pending) {
      const intent = asked.action === "preparation_ended" ? asked : { ...asked, episode: intentEpisode(asked.episode, episodes) };
      if (intent.action === "open_section" || intent.action === "focus_target") {
        const documentPath = ["分镜.md", "图片提示词.md", "视觉设定.md", "剧本.md", "视频提示词.md"]
          .map((name) => `${intent.episode}/${name}`)
          .find((path) => workspace.files.some((file) => file.path === path));
        if (documentPath !== undefined && workbenchModes.includes("drama")) {
          initialWorkbenchFor.current = workspace.cwd;
          setWorkbench("drama");
          actions.setDramaEpisode(intent.episode);
          actions.setDramaPane("canvas");
          setSelected(documentPath);
          expandPath(documentPath);
          globalThis.setTimeout(() => { setEditorMode("production"); }, 0);
        }
      }
      if (intent.action === "open_section") setProductionSection(intent.section);
      else if (intent.action === "focus_target") {
        actions.setProductionSelectedIds((current) => ({ ...current, [intent.episode]: intent.targetId }));
        setProductionSection(intent.section ?? (intent.targetId.startsWith("SHOT-") ? "shots" : "assets"));
      } else if (intent.action === "set_sequence") {
        actions.setProductionSequence((current) => ({
          ...current,
          [intent.episode]: intent.shotIds.map((shotId) => ({ shotId }))
        }));
      } else if (intent.action === "preparation_ended") {
        actions.setProductionJobs((current) => Object.fromEntries(
          Object.entries(current).map(([episode, jobs]) => [episode, endPreparation(jobs, intent)])
        ));
      } else if (intent.action === "cancel_job") {
        actions.setProductionJobs((current) => Object.fromEntries(
          Object.entries(current).map(([episode, jobs]) => [episode, withdrawUnconfirmed(jobs, intent.jobId)])
        ));
      } else {
        actions.setProductionJobs((current) => ({ ...current, [intent.episode]: trackJob(current[intent.episode] ?? [], intent, inherited) }));
      }
    }
    actions.setProductionIntentSeq(latest.seq);
  }, [actions, expandPath, productionIntentSeq, productionIntents, setEditorMode, setProductionSection, setSelected, setWorkbench, workbenchModes, workspace]);
}
