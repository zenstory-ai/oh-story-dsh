import { useEffect, type RefObject } from "react";
import type { ProductionIntentEntry } from "../production-intent.js";
import { createPendingJob, endPreparation } from "./production-runtime.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";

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
    for (const { intent } of pending) {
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
      } else {
        const { jobId, targetId, jobKind } = intent;
        actions.setProductionJobs((current) => {
          const jobs = current[intent.episode] ?? [];
          if (jobs.some((job) => job.id === jobId)) {
            return {
              ...current,
              [intent.episode]: jobs.map((job) => job.id === jobId ? {
                ...job,
                targetId,
                kind: jobKind,
                status: "running",
                progress: Math.max(10, job.progress),
                prompt: intent.prompt ?? job.prompt,
                expectedOutputs: intent.expectedOutputs ?? job.expectedOutputs,
                error: undefined
              } : job)
            };
          }
          return {
            ...current,
            [intent.episode]: [...jobs, {
              ...createPendingJob({
                id: jobId,
                targetId,
                kind: jobKind,
                prompt: intent.prompt ?? "",
                expectedOutputs: intent.expectedOutputs
              }),
              status: "running",
              progress: 10
            }]
          };
        });
      }
    }
    actions.setProductionIntentSeq(latest.seq);
  }, [actions, expandPath, productionIntentSeq, productionIntents, setEditorMode, setProductionSection, setSelected, setWorkbench, workbenchModes, workspace]);
}
