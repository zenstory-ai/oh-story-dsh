import { defineStore } from "@deepseek-ai/dsh-client-store";
import type { PropsRuntime, PropsStore } from "@deepseek-ai/dsh-client-ui-slots";
import { createContext, useContext } from "react";
import type { CanvasViewport } from "./canvas-viewport.js";
import type { SessionMemoryCache } from "./client-runtime.js";
import type { DramaProductionSection } from "./drama-production.js";
import type { WorkbenchMode } from "./file-activity.js";
import type { GameCanvasState, GameDocumentBuffer as FileBuffer, GameWorkspaceTab } from "./game-workspace-types.js";
import type { Passage } from "./passage.js";
import type { CanvasPoint, ProductionJob, ProductionSequenceItem } from "./production-runtime.js";
import type { VideoWorkspaceTab } from "./video-studio.js";
import type { WorkbenchPreference } from "./workbench-presence.js";

declare module "@deepseek-ai/dsh-client-ui-slots" {
  interface SlotMap {
    "oh-story.workspace": { kind: "single"; scope: "session" };
  }
}

export interface WorkbenchMemory {
  buffers: Record<string, FileBuffer>;
  workbenchPreference: WorkbenchPreference | undefined;
  editorMode: "preview" | "source" | "production";
  dramaPane: "canvas" | "documents";
  dramaFilesOpen: boolean;
  dramaChatOpen: boolean;
  dramaCompactPane: "studio" | "chat";
  dramaEpisode: string | undefined;
  storyPane: "studio" | "chat";
  storyChatOpen: boolean;
  /** The tree of the story and drama workbenches while it slides over the document. */
  treeDrawerOpen: boolean;
  storySidebarCollapsed: boolean;
  storyArchetypesOpen: boolean;
  expanded: Record<string, boolean>;
  selected: string | undefined;
  workbench: WorkbenchMode;
  gameTab: GameWorkspaceTab;
  gameChatOpen: boolean;
  gameCanvas: Record<string, GameCanvasState>;
  gameProjectId: string | undefined;
  gamePane: "studio" | "chat";
  videoTab: VideoWorkspaceTab;
  videoChatOpen: boolean;
  videoCanvas: Record<string, GameCanvasState>;
  videoProjectId: string | undefined;
  videoPane: "studio" | "chat";
  productionSection: DramaProductionSection;
  productionSelectedIds: Record<string, string | undefined>;
  productionJobs: Record<string, ProductionJob[]>;
  productionSelections: Record<string, Record<string, string>>;
  productionReferences: Record<string, Record<string, string[]>>;
  productionSequence: Record<string, ProductionSequenceItem[]>;
  productionCanvas: Record<string, Record<string, CanvasPoint>>;
  productionViewport: Record<string, CanvasViewport>;
  /** Session event of the latest production intent this workbench has applied; -1 before the first. */
  productionIntentSeq: number;
  /** Latest settled Agent write the workbench has already followed or taken as history. */
  settledMutation: string | undefined;
  /** The Agent Turn whose writes no longer move the selection: the creator went to read elsewhere. */
  pausedTurn: number | undefined;
  /** The document the Agent is writing on screen, and the reading mode to put back afterwards. */
  heldMode: { readonly path: string; readonly mode: WorkbenchMemory["editorMode"] } | undefined;
  /** False only in a Store instance the plugin has not restored this Session's memory into yet. */
  hydrated: boolean;
}

type Update<T> = T | ((current: T) => T);

function applyUpdate<T>(current: T, update: Update<T>): T {
  return typeof update === "function" ? (update as (value: T) => T)(current) : update;
}

/** Unsaved drafts, production jobs and layout survive a fresh Store instance through this cache; see {@link SessionMemoryCache}. */
export const WorkbenchMemoryContext = createContext<SessionMemoryCache<WorkbenchMemory> | undefined>(undefined);

export function useWorkbenchMemoryCache(): SessionMemoryCache<WorkbenchMemory> {
  const cache = useContext(WorkbenchMemoryContext);
  if (cache === undefined) throw new Error("oh-story workbench rendered outside its plugin runtime.");
  return cache;
}

export function createWorkbenchStore() {
  return defineStore({
    init: (): WorkbenchMemory => ({
      buffers: {},
      workbenchPreference: undefined,
      editorMode: "preview",
      dramaPane: "canvas",
      dramaFilesOpen: false,
      dramaChatOpen: false,
      dramaCompactPane: "studio",
      dramaEpisode: undefined,
      storyPane: "studio",
      storyChatOpen: true,
      treeDrawerOpen: false,
      storySidebarCollapsed: false,
      storyArchetypesOpen: false,
      expanded: {},
      selected: undefined,
      workbench: "story",
      gameTab: "preview",
      gameChatOpen: true,
      gameCanvas: {},
      gameProjectId: undefined,
      gamePane: "studio",
      videoTab: "preview",
      videoChatOpen: false,
      videoCanvas: {},
      videoProjectId: undefined,
      videoPane: "studio",
      productionSection: "overview",
      productionSelectedIds: {},
      productionJobs: {},
      productionSelections: {},
      productionReferences: {},
      productionSequence: {},
      productionCanvas: {},
      productionViewport: {},
      productionIntentSeq: -1,
      settledMutation: undefined,
      pausedTurn: undefined,
      heldMode: undefined,
      hydrated: false
    }),
    actions: {
      restore: (draft, memory: WorkbenchMemory | undefined) => {
        if (memory !== undefined) {
          Object.assign(draft, memory);
          // A save in flight belonged to the dropped instance; its completion never lands here.
          draft.buffers = Object.fromEntries(Object.entries(memory.buffers).map(([path, buffer]) => [path, { ...buffer, saving: undefined }]));
        }
        draft.hydrated = true;
      },
      setSettledMutation: (draft, value: string | undefined) => {
        draft.settledMutation = value;
      },
      setPausedTurn: (draft, turn: number | undefined) => { draft.pausedTurn = turn; },
      setHeldMode: (draft, held: WorkbenchMemory["heldMode"]) => { draft.heldMode = held; },
      setBuffers: (draft, update: Update<Record<string, FileBuffer>>) => {
        draft.buffers = applyUpdate(draft.buffers, update);
      },
      setWorkbenchPreference: (draft, update: Update<WorkbenchPreference | undefined>) => {
        draft.workbenchPreference = applyUpdate(draft.workbenchPreference, update);
      },
      setEditorMode: (draft, update: Update<WorkbenchMemory["editorMode"]>) => {
        draft.editorMode = applyUpdate(draft.editorMode, update);
      },
      setDramaPane: (draft, pane: WorkbenchMemory["dramaPane"]) => { draft.dramaPane = pane; },
      setDramaFilesOpen: (draft, open: boolean) => { draft.dramaFilesOpen = open; },
      setDramaChatOpen: (draft, open: boolean) => { draft.dramaChatOpen = open; },
      setDramaCompactPane: (draft, pane: WorkbenchMemory["dramaCompactPane"]) => { draft.dramaCompactPane = pane; },
      setDramaEpisode: (draft, episode: string | undefined) => { draft.dramaEpisode = episode; },
      setStoryPane: (draft, pane: WorkbenchMemory["storyPane"]) => { draft.storyPane = pane; },
      setStoryChatOpen: (draft, open: boolean) => { draft.storyChatOpen = open; },
      setTreeDrawerOpen: (draft, open: boolean) => { draft.treeDrawerOpen = open; },
      setStorySidebarCollapsed: (draft, collapsed: boolean) => { draft.storySidebarCollapsed = collapsed; },
      setStoryArchetypesOpen: (draft, open: boolean) => { draft.storyArchetypesOpen = open; },
      setExpanded: (draft, update: Update<Record<string, boolean>>) => {
        draft.expanded = applyUpdate(draft.expanded, update);
      },
      setSelected: (draft, update: Update<string | undefined>) => {
        draft.selected = applyUpdate(draft.selected, update);
      },
      setWorkbench: (draft, update: Update<WorkbenchMode>) => {
        draft.workbench = applyUpdate(draft.workbench, update);
      },
      setGameTab: (draft, update: Update<WorkbenchMemory["gameTab"]>) => {
        draft.gameTab = applyUpdate(draft.gameTab, update);
      },
      setGameChatOpen: (draft, open: boolean) => { draft.gameChatOpen = open; },
      setGameCanvas: (draft, update: Update<WorkbenchMemory["gameCanvas"]>) => { draft.gameCanvas = applyUpdate(draft.gameCanvas, update); },
      setGameProjectId: (draft, update: Update<string | undefined>) => {
        draft.gameProjectId = applyUpdate(draft.gameProjectId, update);
      },
      setGamePane: (draft, update: Update<WorkbenchMemory["gamePane"]>) => {
        draft.gamePane = applyUpdate(draft.gamePane, update);
      },
      setVideoTab: (draft, update: Update<WorkbenchMemory["videoTab"]>) => {
        draft.videoTab = applyUpdate(draft.videoTab, update);
      },
      setVideoChatOpen: (draft, open: boolean) => { draft.videoChatOpen = open; },
      setVideoCanvas: (draft, update: Update<WorkbenchMemory["videoCanvas"]>) => { draft.videoCanvas = applyUpdate(draft.videoCanvas, update); },
      setVideoProjectId: (draft, update: Update<string | undefined>) => {
        draft.videoProjectId = applyUpdate(draft.videoProjectId, update);
      },
      setVideoPane: (draft, update: Update<WorkbenchMemory["videoPane"]>) => {
        draft.videoPane = applyUpdate(draft.videoPane, update);
      },
      setProductionSection: (draft, update: Update<DramaProductionSection>) => {
        draft.productionSection = applyUpdate(draft.productionSection, update);
      },
      setProductionSelectedIds: (draft, update: Update<Record<string, string | undefined>>) => {
        draft.productionSelectedIds = applyUpdate(draft.productionSelectedIds, update);
      },
      setProductionJobs: (draft, update: Update<Record<string, ProductionJob[]>>) => {
        draft.productionJobs = applyUpdate(draft.productionJobs, update);
      },
      setProductionSelections: (draft, update: Update<Record<string, Record<string, string>>>) => {
        draft.productionSelections = applyUpdate(draft.productionSelections, update);
      },
      setProductionReferences: (draft, update: Update<Record<string, Record<string, string[]>>>) => {
        draft.productionReferences = applyUpdate(draft.productionReferences, update);
      },
      setProductionSequence: (draft, update: Update<Record<string, ProductionSequenceItem[]>>) => {
        draft.productionSequence = applyUpdate(draft.productionSequence, update);
      },
      setProductionCanvas: (draft, update: Update<Record<string, Record<string, CanvasPoint>>>) => {
        draft.productionCanvas = applyUpdate(draft.productionCanvas, update);
      },
      setProductionViewport: (draft, update: Update<Record<string, CanvasViewport>>) => {
        draft.productionViewport = applyUpdate(draft.productionViewport, update);
      },
      setProductionIntentSeq: (draft, seq: number) => { draft.productionIntentSeq = seq; }
    }
  });
}

export interface ProductionConversationFace {
  readonly sendProductionPrompt: (prompt: string) => Promise<void>;
  readonly focusProductionChat: (context?: string, mention?: string, passage?: Passage) => boolean;
  readonly appendToChat: (prompt: string) => boolean;
  readonly onChatSent: (sent: () => void) => () => void;
  readonly onDraftCleared: (cleared: (draft: string) => void, filled?: string) => () => void;
  readonly onNextReference: (added: () => void) => () => void;
  readonly cancelProduction: () => Promise<void>;
  readonly removeQueuedProduction: (itemId: string) => Promise<void>;
}

export type WorkbenchSlotProps = PropsRuntime<"oh-story.workspace"> & PropsStore<ReturnType<typeof createWorkbenchStore>> & ProductionConversationFace;
export type WorkbenchStore = WorkbenchSlotProps["useStore"];
export type WorkbenchActions = WorkbenchSlotProps["actions"];
