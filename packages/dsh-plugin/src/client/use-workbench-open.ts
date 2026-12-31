import { useCallback, useMemo } from "react";
import type { WorkspacePayload } from "./use-workspace.js";
import type { WorkbenchActions, WorkbenchStore } from "./workbench-memory.js";
import {
  hasCreativeProject,
  readWorkbenchPreference,
  resolveWorkbenchOpen,
  workbenchPreferenceStorage,
  writeWorkbenchPreference,
  type WorkbenchPreference
} from "./workbench-presence.js";

/** Whether the workbench is open in this Session, and the creator's way to change it. */
export function useWorkbenchOpen({ workspace, useStore, actions }: {
  readonly workspace: WorkspacePayload | undefined;
  readonly useStore: WorkbenchStore;
  readonly actions: WorkbenchActions;
}): { readonly open: boolean; readonly creativeProject: boolean; readonly choose: (preference: WorkbenchPreference) => void } {
  const chosenPreference = useStore((memory) => memory.workbenchPreference);
  const creativeProject = hasCreativeProject(workspace);
  // The Session Store holds this Session's choice; localStorage carries the workspace's
  // last choice across restarts. Reading it here keeps the decision in the same render
  // that learns the workspace, so a collapsed workbench never flashes the layout open.
  const storedPreference = useMemo(
    () => readWorkbenchPreference(workbenchPreferenceStorage(), workspace?.cwd),
    [workspace?.cwd]
  );
  const setWorkbenchPreference = actions.setWorkbenchPreference;
  const choose = useCallback((preference: WorkbenchPreference): void => {
    setWorkbenchPreference(preference);
    // Opening the workbench before any creative work exists is a one-off visit: remembering it
    // would decide the layout of the creator's first real project in this workspace. A choice
    // the workspace already remembers stays the creator's to change.
    const storage = workbenchPreferenceStorage();
    if (creativeProject || readWorkbenchPreference(storage, workspace?.cwd) !== undefined) {
      writeWorkbenchPreference(storage, workspace?.cwd, preference);
    }
  }, [creativeProject, setWorkbenchPreference, workspace?.cwd]);
  return { open: resolveWorkbenchOpen(chosenPreference ?? storedPreference, creativeProject), creativeProject, choose };
}
