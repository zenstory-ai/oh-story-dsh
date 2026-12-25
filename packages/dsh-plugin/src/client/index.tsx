import type { Context as ClientContext } from "@deepseek-ai/cordis";
import type { ISessions } from "@deepseek-ai/dsh-api-session-controller/client";
import { defineStore } from "@deepseek-ai/dsh-client-store";
import type { IConversation, RunningToolCall } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type {} from "@deepseek-ai/dsh-client-ui-chat/client";
import type {} from "@deepseek-ai/dsh-client-ui-layout/client";
import type {} from "@deepseek-ai/dsh-client-ui-renderer/client";
import type {} from "@deepseek-ai/dsh-client-ui-session/client";
import type { PropsRenderSlots, PropsRuntime, PropsStore } from "@deepseek-ai/dsh-client-ui-slots";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import { Component, createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type UIEvent } from "react";
import { createPortal } from "react-dom";
import {
  adjacentStoryChapters,
  creativeRelativePath,
  fileActivityLabel,
  fileMutations,
  latestSettledMutation,
  latestSettledMutationTurn,
  mutatingCallIds,
  openTurn,
  initialWorkbenchMode,
  workbenchWithWork,
  preferredWorkbenchFile,
  previewMutation,
  runningToolCalls,
  sameFileMutations,
  sameRunningCalls,
  SHORT_STORY_FILES,
  streamingAssistant,
  undispatchedCalls,
  workbenchLabel,
  workbenchModeForPath,
  type FileMutationActivity,
  type WorkbenchMode
} from "./file-activity.js";
import { buildFileTree, displayFileName, type FileTreeNode } from "./file-tree.js";
import { ConfirmButton } from "./confirm-button.js";
import { JsonlPreview } from "./jsonl-preview.js";
import { MarkdownPreview } from "./markdown-preview.js";
import { ZenStoryMark } from "./zenstory-mark.js";
import {
  creatorDocumentPaths,
  episodeDirectoryForPath,
  episodeDocumentToReveal,
  isCreatorDocumentPath,
  parseEpisodeProduction,
  productionKnownTargets,
  resolveMediaTargetIds,
  targetDisplayName,
  type DramaDocumentTarget,
  type DramaProductionSection
} from "./drama-production.js";
import { DramaProductionView } from "./drama-production-view.js";
import type { CanvasViewport } from "./canvas-viewport.js";
import { createPendingJob, type
  CanvasPoint,
  mediaTargetFromPath,
  productionQueueFromInbox,
  type ProductionJob,
  type ProductionMediaVersion,
  type ProductionQueueEntry,
  type ProductionSequenceItem
} from "./production-runtime.js";
import { sameSettledProductionIntents, settledProductionIntents, type SettledProductionIntent } from "./production-intents.js";
import { OH_STORY_PRODUCTION_TOOL_NAME } from "../production-intent.js";
import { VideoStudio, type VideoProject, type VideoWorkspaceTab } from "./video-studio.js";
import {
  hasCreativeProject,
  readWorkbenchPreference,
  resolveWorkbenchOpen,
  workbenchPreferenceStorage,
  writeWorkbenchPreference,
  type WorkbenchPreference
} from "./workbench-presence.js";
import {
  OhStoryPluginConfig,
  type WelcomeConfigForm
} from "./welcome-guide.js";
import { gameCreativeDocuments } from "./game-canvas-model.js";
import { GameDocuments, type GameDocumentEditor } from "./game-documents.js";
import type { GameCanvasState, GameProject, GameWorkspaceTab } from "./game-workspace-types.js";
import { videoCreativeDocuments } from "./video-workspace-model.js";
import { appendRuntimeError, formatRuntimeErrorsPrompt, gamePreviewStatus, normalizeRuntimeError, previewUrls } from "./game-preview-state.js";
import { focusChatContext } from "./chat-context.js";
import { WorkbenchModeTabs } from "./workbench-mode-tabs.js";
import { ArrowLeftIcon, ArrowRightIcon, BookSparkIcon, CheckIcon, ClapperIcon, CloseIcon, GameSparkIcon, PanelRightIcon, RefreshIcon, SidebarIcon } from "./workbench-icons.js";
import { WorkbenchSelect } from "./workbench-select.js";
import { positionAfterPreviewScroll, scrollRatio, scrollTopForRatio, textWidth, type ReadingPosition } from "./reading-position.js";
import { resolveVisibleWorkbench } from "./workbench-settings.js";
import { WorkbenchSettingsButton, WorkbenchSettingsPanel } from "./workbench-settings-panel.js";
import { endpoint, handleTabKey } from "./workbench-ui.js";
import { routeErrorBody, WorkspaceRequestError } from "./request-error.js";
import { SkillShadowBanner, useSkillShadows } from "./skill-shadow-banner.js";
import { HeroWelcomeFrame } from "./hero-welcome-frame.js";
import { ClientRuntimeContext, createClientRuntime, SessionMemoryCache, useClientRuntime } from "./client-runtime.js";
import { composerSeatOf, findSessionSlot, insideComposer, OWNED, topChatFlowOf } from "./dsh-dom-contract.js";


function countCreativeWords(text: string): number {
  const cjk = text.match(/[\u4E00-\u9FFF\u3400-\u4DBF]/gu)?.length ?? 0;
  const latin = text.replace(/[\u4E00-\u9FFF\u3400-\u4DBF]/gu, " ").match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/gu)?.length ?? 0;
  return cjk + latin;
}

function normalizeRelativeWorkspacePath(baseFilePath: string | undefined, rawSrc: string): string | undefined {
  const stripped = rawSrc.trim().split(/[?#]/u, 1)[0] ?? "";
  let decoded: string;
  try {
    decoded = decodeURIComponent(stripped);
  } catch {
    decoded = stripped;
  }
  const cleaned = decoded.replaceAll("\\", "/");
  if (cleaned === "" || cleaned.startsWith("/") || /^[a-z][a-z0-9+.-]*:/iu.test(cleaned)) return undefined;
  const baseSegments = baseFilePath === undefined ? [] : baseFilePath.split("/").slice(0, -1);
  const combined = [...baseSegments, ...cleaned.split("/")];
  const resolved: string[] = [];
  for (const segment of combined) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (resolved.length === 0) return undefined;
      resolved.pop();
    } else {
      resolved.push(segment);
    }
  }
  return resolved.length === 0 ? undefined : resolved.join("/");
}

class WorkbenchErrorBoundary extends Component<
  { readonly children: ReactNode; readonly label?: string; readonly onCollapse?: () => void },
  { readonly error?: Error | undefined }
> {
  override state: { readonly error?: Error | undefined } = {};
  static getDerivedStateFromError(error: Error): { readonly error: Error } { return { error }; }
  override render(): ReactNode {
    if (this.state.error === undefined) return this.props.children;
    return <div className="oh-story-error-boundary" role="alert">
      <strong>{this.props.label ?? "创作工作台"}渲染遇到问题</strong>
      <p>{this.state.error.message || "发生了意外的界面错误。"}</p>
      <div>
        <button type="button" onClick={() => { this.setState({ error: undefined }); }}>重新加载视图</button>
        {this.props.onCollapse !== undefined && <button type="button" onClick={() => { this.setState({ error: undefined }); this.props.onCollapse?.(); }}>收起工作台</button>}
      </div>
    </div>;
  }
}

export const name = "oh-story";
export const inject = ["slots", "sessions", "conversation"];

declare module "@deepseek-ai/cordis" {
  interface Events {
    "connection/reset"(): void;
  }
}

declare module "@deepseek-ai/dsh-client-ui-slots" {
  interface SlotMap {
    "oh-story.workspace": { kind: "single"; scope: "session" };
    "plugins.bundle.config": { kind: "keyed"; scope: "root"; owner: { readonly view: "summary" | "page" } };
  }
}

interface ConfigFormsService {
  get(entryId: string): WelcomeConfigForm;
}

interface WorkspaceFile {
  readonly path: string;
  readonly bytes: number;
  readonly version: string;
  readonly kind: "text" | "media";
  readonly mimeType?: string | undefined;
}
interface WorkspacePayload {
  readonly cwd: string;
  readonly files: readonly WorkspaceFile[];
  readonly truncated?: boolean | undefined;
  readonly games: readonly GameProject[];
  readonly videos: readonly VideoProject[];
  readonly metadataErrors: readonly string[];
  readonly welcomeGuide?: boolean | undefined;
}
interface FilePayload {
  readonly path: string;
  readonly content: string;
  readonly bytes: number;
  readonly version: string;
}
interface FileBuffer {
  readonly content: string;
  readonly saved: string;
  readonly source: "disk" | "human" | "agent";
  readonly version: string;
  readonly saving?: boolean | undefined;
  readonly error?: string | undefined;
  /** The technical reason behind `error`, for its tooltip. */
  readonly errorDetail?: string | undefined;
  readonly missing?: boolean | undefined;
  readonly conflict?: {
    readonly message: string;
    readonly theirs?: string | undefined;
    readonly theirsVersion?: string | undefined;
  } | undefined;
}

interface WorkbenchMemory {
  buffers: Record<string, FileBuffer>;
  workbenchPreference: WorkbenchPreference | undefined;
  editorMode: "preview" | "source" | "production";
  dramaPane: "canvas" | "documents";
  dramaFilesOpen: boolean;
  dramaChatOpen: boolean;
  dramaEpisode: string | undefined;
  storyPane: "studio" | "chat";
  storyChatOpen: boolean;
  storyFilesOpen: boolean;
  storySidebarCollapsed: boolean;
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
  productionIntentCalls: Record<string, boolean>;
  /** Latest settled Agent write the workbench has already followed or taken as history. */
  settledMutation: string | undefined;
  /** False only in a Store instance the plugin has not restored this Session's memory into yet. */
  hydrated: boolean;
}

type Update<T> = T | ((current: T) => T);

function applyUpdate<T>(current: T, update: Update<T>): T {
  return typeof update === "function" ? (update as (value: T) => T)(current) : update;
}

/** Unsaved drafts, production jobs and layout survive a fresh Store instance through this cache; see {@link SessionMemoryCache}. */
const MAX_SESSION_MEMORY = 32;
const WorkbenchMemoryContext = createContext<SessionMemoryCache<WorkbenchMemory> | undefined>(undefined);

/** Apply-scoped pub/sub fan-out triggered on DSH `connection/reset` so mounted workbenches silently re-sync. */
class WorkspaceReconnectSignal {
  private readonly listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  emit(): void {
    for (const listener of [...this.listeners]) listener();
  }
}

const ReconnectSignalContext = createContext<WorkspaceReconnectSignal | undefined>(undefined);

function useWorkbenchMemoryCache(): SessionMemoryCache<WorkbenchMemory> {
  const cache = useContext(WorkbenchMemoryContext);
  if (cache === undefined) throw new Error("oh-story workbench rendered outside its plugin runtime.");
  return cache;
}

function createWorkbenchStore() {
  return defineStore({
    init: (): WorkbenchMemory => ({
      buffers: {},
      workbenchPreference: undefined,
      editorMode: "preview",
      dramaPane: "canvas",
      dramaFilesOpen: false,
      dramaChatOpen: false,
      dramaEpisode: undefined,
      storyPane: "studio",
      storyChatOpen: true,
      storyFilesOpen: false,
      storySidebarCollapsed: false,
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
      productionIntentCalls: {},
      settledMutation: undefined,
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
      setDramaEpisode: (draft, episode: string | undefined) => { draft.dramaEpisode = episode; },
      setStoryPane: (draft, pane: WorkbenchMemory["storyPane"]) => { draft.storyPane = pane; },
      setStoryChatOpen: (draft, open: boolean) => { draft.storyChatOpen = open; },
      setStoryFilesOpen: (draft, open: boolean) => { draft.storyFilesOpen = open; },
      setStorySidebarCollapsed: (draft, collapsed: boolean) => { draft.storySidebarCollapsed = collapsed; },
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
      setProductionIntentCalls: (draft, update: Update<Record<string, boolean>>) => {
        draft.productionIntentCalls = applyUpdate(draft.productionIntentCalls, update);
      }
    }
  });
}

const STORY_AUXILIARY_GROUPS = new Set(["拆文库", "扫榜", "封面", "发布资料", "对标", "参考资料"]);

const GROUP_ORDER: Readonly<Record<WorkbenchMode, readonly string[]>> = {
  story: ["短篇", "正文", "大纲", "设定", "追踪", "拆文库", "扫榜", "封面", "发布资料", "对标", "参考资料"],
  drama: ["项目", "输入", "项目开发", "设定集", "剧集", "审查", "创作者决策", "交付"],
  game: ["game-adaptations"],
  video: ["video-recaps"]
};

const EDITOR_MODES = ["preview", "source", "production"] as const;

function groupForPath(path: string): string {
  if (path === "short-drama.json") return "项目";
  if (SHORT_STORY_FILES.has(path)) return "短篇";
  if (/^发布资料(?:-[^/]+)?\.md$/u.test(path)) return "发布资料";
  return path.split("/", 1)[0] ?? "其他";
}

function isTrackingPath(path: string | undefined): boolean {
  return path !== undefined && (path.startsWith("追踪/") || path.includes("/追踪/"));
}

async function json<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type") ?? "";
  const isJson = contentType.toLocaleLowerCase().includes("application/json");
  if (!response.ok) {
    if (isJson) {
      const body = routeErrorBody(await response.json().catch(() => undefined));
      if (body !== undefined) throw new WorkspaceRequestError(response.status, body.message, body.code);
    }
    throw new WorkspaceRequestError(response.status, `请求失败（HTTP ${String(response.status)}）`);
  }
  if (!isJson) {
    throw new WorkspaceRequestError(response.status, `响应不是有效的 JSON（${contentType || "unknown"}）`);
  }
  try {
    return await response.json() as T;
  } catch {
    throw new WorkspaceRequestError(response.status, "无法解析服务端返回的 JSON 数据。");
  }
}

/**
 * One level of the workbench file tree. Memoized with stable callbacks and a memoized tree, so a
 * streamed Agent token that changes nothing the tree shows does not re-render every file row.
 */
const FileTreeNodes = memo(function FileTreeNodes({
  nodes,
  depth,
  expanded,
  selected,
  activityPath,
  dirtyPaths,
  missingPaths,
  onToggle,
  onSelect
}: {
  readonly nodes: readonly FileTreeNode[];
  readonly depth: number;
  readonly expanded: Readonly<Record<string, boolean>>;
  readonly selected: string | undefined;
  readonly activityPath: string | undefined;
  readonly dirtyPaths: ReadonlySet<string>;
  readonly missingPaths: ReadonlySet<string>;
  readonly onToggle: (path: string, open: boolean) => void;
  readonly onSelect: (path: string) => void;
}) {
  return <>{nodes.map((node) => {
    if (node.kind === "file") {
      const isDirty = dirtyPaths.has(node.path);
      const isMissing = missingPaths.has(node.path);
      return <button
        type="button"
        key={node.path}
        style={{ "--oh-story-indent": `${String(depth * 14)}px` } as CSSProperties}
        title={isMissing ? `${node.path}（已从工作区移除 · 本地草稿）` : isDirty ? `${node.path}（未保存）` : node.path}
        aria-label={node.path}
        data-file-path={node.path}
        data-agent-target={node.path === activityPath || undefined}
        data-dirty={isDirty || undefined}
        data-missing={isMissing || undefined}
        aria-current={node.path === selected ? "page" : undefined}
        onClick={() => { onSelect(node.path); }}
      ><span>{displayFileName(node.name)}</span>{isMissing && <em className="oh-story-file-missing">已删除</em>}{isDirty && <i className="oh-story-dirty-dot" title="尚未保存" aria-hidden />}</button>;
    }
    const open = selected?.startsWith(`${node.path}/`) === true || expanded[node.path] === true;
    return <details className="oh-story-file-folder" key={node.path} open={open} onToggle={(event) => { onToggle(node.path, event.currentTarget.open); }}>
      <summary style={{ "--oh-story-indent": `${String(depth * 14)}px` } as CSSProperties} title={node.path}>{node.name}<span>{node.fileCount}</span></summary>
      <FileTreeNodes
        nodes={node.children}
        depth={depth + 1}
        expanded={expanded}
        selected={selected}
        activityPath={activityPath}
        dirtyPaths={dirtyPaths}
        missingPaths={missingPaths}
        onToggle={onToggle}
        onSelect={onSelect}
      />
    </details>;
  })}</>;
});

/** A callback whose identity never changes but which always runs the latest render's closure. */
function useStableCallback<Args extends unknown[], Result>(callback: (...args: Args) => Result): (...args: Args) => Result {
  const latest = useRef(callback);
  useLayoutEffect(() => { latest.current = callback; });
  return useCallback((...args: Args) => latest.current(...args), []);
}

const SAVE_FAILED_MESSAGE = "没保存成功，你的改动还在，请再按一次保存。";
const READ_FAILED_MESSAGE = "没能读到最新内容，请点刷新再试。";
const conflictMessage = (path: string): string => `${path} 刚在别处改过，可能是 AI 写的。用哪一版？`;

const EMPTY_FILE_TREE: readonly FileTreeNode[] = [];

/** How often the workspace is re-listed while the Session runs; see {@link useWorkspace}. */
const LIVE_WORKSPACE_REFRESH_MS = 4_000;

function useWorkspace(sessionId: string, live: boolean): {
  readonly workspace: WorkspacePayload | undefined;
  readonly error: string | undefined;
  readonly loading: boolean;
  readonly reload: () => void;
} {
  const reconnect = useContext(ReconnectSignalContext);
  const [version, setVersion] = useState(0);
  const [workspace, setWorkspace] = useState<WorkspacePayload>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const listed = useRef<string | undefined>(undefined);
  const inFlight = useRef<AbortController | undefined>(undefined);
  const reload = useCallback(() => {
    setLoading(true);
    setVersion((value) => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    inFlight.current = controller;
    void fetch(endpoint("workspace", sessionId), { signal: controller.signal })
      .then((response) => json<WorkspacePayload>(response))
      .then((payload) => {
        // Cleared only on success: a quiet refresh that fails again must not blink the error away.
        setError(undefined);
        // An unchanged listing keeps the same object, so a quiet refresh re-renders nothing.
        const text = JSON.stringify(payload);
        if (text === listed.current) return;
        listed.current = text;
        setWorkspace(payload);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        // An aborted request settles after its successor started; only the owner clears the flag.
        if (inFlight.current === controller) inFlight.current = undefined;
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => { controller.abort(); };
  }, [sessionId, version]);
  // Writes by Role subagents, background jobs and scripts happen outside this Session's own tool
  // calls, so nothing here settles until the whole run ends (a Role can write for ten minutes).
  // While the Session runs, re-list the workspace quietly so new files reach the tree.
  useEffect(() => {
    if (!live) return;
    const timer = globalThis.setInterval(() => {
      if (inFlight.current !== undefined || globalThis.document.visibilityState === "hidden") return;
      setVersion((value) => value + 1);
    }, LIVE_WORKSPACE_REFRESH_MS);
    return () => { globalThis.clearInterval(timer); };
  }, [live]);
  useEffect(() => {
    let lastFocusRefresh = 0;
    const refreshQuietly = (): void => {
      if (globalThis.document?.visibilityState === "hidden" || inFlight.current !== undefined) return;
      const now = Date.now();
      if (now - lastFocusRefresh < 500) return;
      lastFocusRefresh = now;
      setVersion((value) => value + 1);
    };
    const onVisibilityChange = (): void => {
      if (globalThis.document?.visibilityState === "visible") refreshQuietly();
    };
    globalThis.document?.addEventListener("visibilitychange", onVisibilityChange);
    globalThis.addEventListener?.("focus", refreshQuietly);
    return () => {
      globalThis.document?.removeEventListener("visibilitychange", onVisibilityChange);
      globalThis.removeEventListener?.("focus", refreshQuietly);
    };
  }, []);
  useEffect(() => {
    if (reconnect === undefined) return;
    return reconnect.subscribe(() => {
      setVersion((value) => value + 1);
    });
  }, [reconnect]);
  return { workspace, error, loading, reload };
}

/**
 * An iframe fires `load`, not `error`, when a navigation commits an HTTP error response, so the
 * frame's own events cannot tell a working preview from the route's JSON error body. Probe the
 * same build out of band (on the page's own origin, see previewUrls) and report a non-OK or
 * non-HTML answer as a real failure.
 */
function PreviewProbe({ href, onResult }: { readonly href: string; readonly onResult: (href: string, result: "ok" | "failed") => void }) {
  // Hold the callback in a ref so an inline arrow from the caller cannot re-trigger the probe.
  const resultRef = useRef(onResult);
  useEffect(() => { resultRef.current = onResult; }, [onResult]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(href, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        const type = response.headers.get("content-type") ?? "";
        resultRef.current(href, response.ok && type.includes("text/html") ? "ok" : "failed");
      })
      .catch(() => { if (!controller.signal.aborted) resultRef.current(href, "failed"); });
    return () => { controller.abort(); };
  }, [href]);
  return null;
}

function GamePreview({ project, building, onDiscuss }: {
  readonly project: GameProject;
  readonly building: boolean;
  readonly onDiscuss: (prompt: string) => void;
}) {
  const shellRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fullscreenButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFullscreenFocus = useRef(false);
  const [focused, setFocused] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [runtimeErrors, setRuntimeErrors] = useState<readonly string[]>([]);
  const [errorsExpanded, setErrorsExpanded] = useState(false);
  const [probe, setProbe] = useState<{ readonly href: string; readonly result: "ok" | "failed" }>();
  const [revision, setRevision] = useState(0);
  const lastPlayable = useRef<GameProject>(project);
  if (project.previewReady) lastPlayable.current = project;
  const [acceptedVersion, setLoadedVersion] = useState<string | undefined>(project.previewReady ? project.previewVersion : undefined);
  const [acceptedPreviewUrl, setAcceptedPreviewUrl] = useState<string | undefined>(project.previewReady ? project.previewUrl : undefined);
  const loadedVersion = acceptedVersion ?? project.previewVersion;
  useEffect(() => {
    if (project.previewReady && acceptedVersion === undefined) {
      setLoadedVersion(project.previewVersion);
      setAcceptedPreviewUrl(project.previewUrl);
    }
  }, [acceptedVersion, project.previewReady, project.previewUrl, project.previewVersion]);
  const [device, setDevice] = useState<"desktop" | "phone">("desktop");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fullscreenNotice, setFullscreenNotice] = useState<string>();
  useEffect(() => {
    const document = shellRef.current?.ownerDocument;
    if (document === undefined) return;
    const sync = (): void => {
      const active = shellRef.current !== null && document.fullscreenElement === shellRef.current;
      setIsFullscreen(active);
      if (document.fullscreenElement !== null || !restoreFullscreenFocus.current) return;
      restoreFullscreenFocus.current = false;
      fullscreenButtonRef.current?.focus();
    };
    document.addEventListener("fullscreenchange", sync);
    return () => { document.removeEventListener("fullscreenchange", sync); };
  }, []);
  useEffect(() => {
    // Clicks inside the frame never reach the iframe element's own focus events; only this window's do.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sync = (): void => {
      globalThis.clearTimeout(timer);
      timer = globalThis.setTimeout(() => { setFocused(iframeRef.current !== null && document.activeElement === iframeRef.current); }, 0);
    };
    globalThis.addEventListener("blur", sync);
    globalThis.addEventListener("focus", sync);
    return () => {
      globalThis.clearTimeout(timer);
      globalThis.removeEventListener("blur", sync);
      globalThis.removeEventListener("focus", sync);
    };
  }, []);
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      if (iframeRef.current === null || event.source !== iframeRef.current.contentWindow) return;
      const data = event.data as { readonly type?: unknown } | null | undefined;
      if (typeof data !== "object" || data === null || data.type !== "oh-story:game-preview-error") return;
      const normalized = normalizeRuntimeError(data);
      if (normalized !== null) setRuntimeErrors((current) => appendRuntimeError(current, normalized, 10));
    };
    globalThis.addEventListener("message", onMessage);
    return () => { globalThis.removeEventListener("message", onMessage); };
  }, []);
  const playable = lastPlayable.current;
  const effectivePreviewUrl = acceptedPreviewUrl ?? playable.previewUrl;
  if (!playable.previewReady || effectivePreviewUrl === undefined) return <div className="oh-game-create-empty">
    <span className="oh-game-create-icon" aria-hidden="true"><GameSparkIcon size={22} /></span>
    <h2>还没有可试玩版本</h2>
    <p>先基于现有故事做一小段能玩的体验。</p>
    <button type="button" className="oh-game-primary" onClick={() => { onDiscuss(`先把「${project.title}」做成一小段可以玩的体验，请先和我核对故事、玩法和范围。`); }}>和 AI 做一段试玩</button>
  </div>;
  const previewBase = typeof globalThis.document === "object"
    && typeof globalThis.document.baseURI === "string"
    && /^https?:\/\//iu.test(globalThis.document.baseURI)
    ? globalThis.document.baseURI
    : globalThis.location.origin;
  const previewPath = effectivePreviewUrl.startsWith("/") ? effectivePreviewUrl.slice(1) : effectivePreviewUrl;
  const preview = previewUrls(previewPath, loadedVersion, revision, previewBase);
  const pending = project.previewReady && project.previewVersion !== loadedVersion;
  const latestRuntimeError = runtimeErrors.at(-1) ?? null;
  /** Accept the newer build the creator just chose. */
  const reload = (): void => {
    setLoaded(false);
    setLoadError(false);
    setRuntimeErrors([]);
    setErrorsExpanded(false);
    setLoadedVersion(project.previewVersion);
    setAcceptedPreviewUrl(project.previewUrl);
    setRevision((value) => value + 1);
  };
  /** Re-run the build the creator already accepted; never silently adopt a newer one. */
  const refresh = (): void => {
    setLoaded(false);
    setLoadError(false);
    setRuntimeErrors([]);
    setErrorsExpanded(false);
    if (project.previewUrl !== undefined && !pending) setAcceptedPreviewUrl(project.previewUrl);
    setRevision((value) => value + 1);
  };
  const status = gamePreviewStatus({
    frameLoaded: loaded,
    frameError: loadError,
    // A result for an earlier URL describes a build the frame no longer shows.
    probe: probe?.href === preview.probeHref ? probe.result : "pending",
    building,
    pending,
    isolated: preview.isolated,
    runtimeError: latestRuntimeError
  });
  const runtimeState = status.label;
  const fullscreen = (): void => {
    const shell = shellRef.current;
    if (shell === null) return;
    const doc = shell.ownerDocument;
    if (doc.fullscreenElement === shell) {
      void doc.exitFullscreen().catch(() => { setFullscreenNotice("暂时无法退出全屏，请按 Esc 键退出。"); });
      return;
    }
    setFullscreenNotice(undefined);
    restoreFullscreenFocus.current = true;
    void shell.requestFullscreen().catch(() => {
      restoreFullscreenFocus.current = false;
      setFullscreenNotice("当前环境暂不支持全屏试玩。");
    });
  };
  /** 对话 is behind a fullscreen game, so leave fullscreen first and let the Composer take the focus. */
  const toChat = (prompt: string): void => {
    const doc = shellRef.current?.ownerDocument;
    const discuss = (): void => { onDiscuss(prompt); };
    if (doc === undefined || doc.fullscreenElement !== shellRef.current) { discuss(); return; }
    restoreFullscreenFocus.current = false;
    void doc.exitFullscreen().then(discuss, discuss);
  };
  return <div ref={shellRef} className="oh-game-preview-shell" data-state={status.tone} data-device={device} data-update={pending && !building ? "pending" : undefined} data-runtime-error={latestRuntimeError !== null || undefined}>
    {fullscreenNotice !== undefined && <div className="oh-story-production-notice" role="status"><span>{fullscreenNotice}</span><button type="button" aria-label="关闭提示" onClick={() => { setFullscreenNotice(undefined); }}><CloseIcon size={14} /></button></div>}
    {pending && !building && latestRuntimeError === null && <div className="oh-game-new-version" role="status"><p><strong>新的试玩版本已准备好</strong><span>可以玩完这一局再载入。</span></p><button type="button" onClick={reload}>载入新版本</button></div>}
    {latestRuntimeError !== null && <div className="oh-game-runtime-error" role="alert">
      <div className="oh-game-runtime-error-copy">
        <strong>游戏出错了</strong>
        {runtimeErrors.length > 1 && errorsExpanded
          ? <ol className="oh-game-runtime-error-list">{runtimeErrors.map((item) => <li key={item}>{item}</li>)}</ol>
          : <span title={runtimeErrors[0]}>{runtimeErrors[0]}</span>}
      </div>
      <div className="oh-game-runtime-error-actions">
        {/* A build loaded while the Agent was still writing it reports errors from half-written files;
            the finished build is one press away here instead of in a second banner. */}
        {pending && !building && <button type="button" onClick={reload}>载入新版本</button>}
        {runtimeErrors.length > 1 && <button type="button" aria-expanded={errorsExpanded} onClick={() => { setErrorsExpanded((current) => !current); }}>
          {errorsExpanded ? "收起" : `查看全部 ${String(runtimeErrors.length)} 条`}
        </button>}
        <button type="button" onClick={() => { toChat(formatRuntimeErrorsPrompt(project.title, runtimeErrors)); }}>让 AI 修复</button>
        <button type="button" className="oh-workbench-icon-btn" aria-label="忽略这次出错" title="忽略" onClick={() => { setRuntimeErrors([]); setErrorsExpanded(false); }}><CloseIcon size={14} /></button>
      </div>
    </div>}
    <div className="oh-game-preview-status">
      <span className="oh-game-runtime-state" role="status" aria-live="polite" title={runtimeState}><i aria-hidden /><em>{runtimeState}</em></span>
      {/* In the status bar, not over the stage: a game's own corner controls stay visible. */}
      {!focused && status.tone === "ready" && <span className="oh-game-focus-hint">点一下画面即可操作</span>}
      <div>
        <button type="button" className="oh-game-device" title="桌面端预览" aria-label="桌面预览" aria-pressed={device === "desktop"} onClick={() => { setDevice("desktop"); }}><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden><rect x="2" y="3" width="16" height="11" rx="1" /><path d="M10 14v3M6 17h8" /></svg></button>
        <button type="button" className="oh-game-device" title="手机端预览 (9:19.5)" aria-label="手机预览" aria-pressed={device === "phone"} onClick={() => { setDevice("phone"); }}><svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden><rect x="6" y="2" width="8" height="16" rx="1" /><path d="M9 15h2" /></svg></button>
        <button className="oh-game-reload" type="button" disabled={pending || building || !project.previewReady} title={pending ? "请先载入新版本" : "从头重新载入这一版"} onClick={refresh} aria-label="重新载入游戏"><RefreshIcon size={14} /><b>重玩</b></button>
        <button type="button" className="oh-game-discuss" title="和 AI 聊聊手感和想调整的地方" onClick={() => { toChat(`我刚试玩了《${project.title}》，想一起聊聊当前手感、节奏和接下来想调整的地方。`); }}>讨论试玩</button>
        <button ref={fullscreenButtonRef} type="button" aria-pressed={isFullscreen} onClick={fullscreen}>{isFullscreen ? "退出全屏" : "全屏试玩"}</button>
      </div>
    </div>
    <PreviewProbe href={preview.probeHref} onResult={(href, result) => { setProbe({ href, result }); }} />
    <div className="oh-game-iframe-stage">
      {/* Behind the frame, so the game covers it with its first painted screen. */}
      {!loaded && status.tone !== "error" && <p aria-hidden="true">正在载入试玩…</p>}
      <iframe
        ref={iframeRef}
        key={`${project.id}:${loadedVersion}:${String(revision)}`}
        src={preview.href}
        title={`《${project.title}》可试玩预览`}
        sandbox={preview.isolated
          ? "allow-scripts allow-same-origin allow-forms allow-modals allow-downloads"
          : "allow-scripts allow-forms allow-modals allow-downloads"}
        allow="autoplay; fullscreen; gamepad"
        referrerPolicy="no-referrer"
        onLoad={() => { setLoaded(true); }}
        onError={() => { setLoaded(false); setLoadError(true); }}
      />
      {status.tone === "error" && latestRuntimeError === null && <div className="oh-game-error-overlay" role="alert">
        <strong>预览暂时无法载入</strong>
        <p>{status.label}</p>
        <div>
          <button type="button" onClick={refresh}>重试载入</button>
          <button type="button" onClick={() => { toChat(`《${project.title}》的网页试玩预览无法载入（${status.label}），请帮我检查构建产物并修复。`); }}>让 AI 排查</button>
        </div>
      </div>}
    </div>
  </div>;
}

function GameStudio({ workspace, workspaceError, building, gameTab, gameProjectId, hidden, onGameTab, onGameProject, paneId, onWorkbench, workbenchModes, onWorkbenchSettings, onCollapse, onRefresh, fileReadError, onRetryRead, resolveImageSrc, justSaved, editor, chatOpen, onChatOpen, onContinueInChat }: {
  readonly workspace: WorkspacePayload;
  readonly workspaceError?: string | undefined;
  readonly building: boolean;
  readonly gameTab: GameWorkspaceTab;
  readonly gameProjectId: string | undefined;
  readonly hidden: boolean;
  readonly onGameTab: (tab: GameWorkspaceTab) => void;
  readonly onGameProject: (id: string) => void;
  readonly paneId: string;
  readonly onWorkbench: (mode: WorkbenchMode) => void;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly onWorkbenchSettings: () => void;
  readonly onCollapse: () => void;
  readonly onRefresh: () => void;
  readonly fileReadError?: string | null | undefined;
  readonly onRetryRead?: (() => void) | undefined;
  readonly resolveImageSrc?: ((src: string, basePath?: string) => string | undefined) | undefined;
  readonly justSaved?: boolean | undefined;
  readonly editor: GameDocumentEditor;
  readonly chatOpen: boolean;
  readonly onChatOpen: (open: boolean) => void;
  readonly onContinueInChat: (prompt: string) => void;
}) {
  const project = gameProjectId === "" ? undefined : workspace.games.find((item) => item.id === gameProjectId) ?? workspace.games[0];
  const knownGameIds = useRef<ReadonlySet<string>>(new Set(workspace.games.map((item) => item.id)));
  const studioRef = useRef<HTMLElement>(null);
  const tabsId = useId();
  const effectiveTab: "preview" | "design" = gameTab === "design" ? "design" : "preview";
  useLayoutEffect(() => {
    const studio = studioRef.current;
    if (studio === null) return;
    const measure = () => {
      // The document list no longer fits beside the text.
      studio.toggleAttribute("data-oh-game-compact", studio.clientWidth <= 580);
      // The workbench tabs no longer fit beside the 制作/对话 switch.
      studio.toggleAttribute("data-oh-game-narrow", studio.clientWidth <= 340);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(studio);
    return () => { observer.disconnect(); };
  }, []);
  useEffect(() => {
    const currentIds = new Set(workspace.games.map((item) => item.id));
    if (gameProjectId === "") {
      const created = workspace.games.find((item) => !knownGameIds.current.has(item.id));
      if (created !== undefined) onGameProject(created.id);
    }
    knownGameIds.current = currentIds;
  }, [gameProjectId, onGameProject, workspace.games]);
  useEffect(() => { if (project !== undefined && project.id !== gameProjectId) onGameProject(project.id); }, [gameProjectId, onGameProject, project]);
  useEffect(() => {
    if (hidden || project === undefined || effectiveTab !== "design" || editor.selected?.startsWith(`${project.root}/`) === true) return;
    const first = gameCreativeDocuments(project, workspace.files)[0]?.path;
    if (first !== undefined) editor.onSelect(first);
  }, [editor.selected, effectiveTab, hidden, project?.id, workspace.files]);
  const selectTab = (tab: "preview" | "design") => {
    onGameTab(tab);
    if (tab === "design" && project !== undefined && editor.selected?.startsWith(`${project.root}/`) !== true) {
      const first = gameCreativeDocuments(project, workspace.files)[0]?.path;
      if (first !== undefined) editor.onSelect(first);
    }
  };
  const tabLabels = { preview: "试玩", design: "文稿" } as const;
  const tabs = ["preview", "design"] as const;
  return <main ref={studioRef} id={paneId} className="oh-game-studio" hidden={hidden}>
    <header className="oh-game-toolbar">
      <div className="oh-workbench-cluster"><WorkbenchModeTabs className="oh-game-mode-tabs" current="game" modes={workbenchModes} onSelect={onWorkbench} /><WorkbenchSettingsButton onClick={onWorkbenchSettings} /></div>
      {workspace.games.length > 0 && <div className="oh-game-project" title="切换项目将重新载入试玩"><span>游戏项目</span><WorkbenchSelect ariaLabel="游戏项目；切换将重新载入试玩" title="切换项目将重新载入试玩" value={project?.id ?? ""} placeholder="新建游戏想法" options={[{ value: "", label: "新建游戏想法" }]} groups={[{ label: "我的项目", options: workspace.games.map((item) => ({ value: item.id, label: item.title })) }]} onChange={onGameProject} /></div>}
      {project !== undefined && <div className="oh-game-tabs" role="tablist" aria-label="游戏工作台">{tabs.map((tab) => <button key={tab} type="button" role="tab" tabIndex={effectiveTab === tab ? 0 : -1} aria-selected={effectiveTab === tab} id={`${tabsId}-${tab}-tab`} aria-controls={`${tabsId}-${tab}-panel`} onKeyDown={(event) => { handleTabKey(event, tabs, effectiveTab, selectTab); }} onClick={() => { selectTab(tab); }}>{tabLabels[tab]}</button>)}</div>}
      <div className="oh-game-toolbar-actions"><button type="button" className="oh-game-chat-toggle" aria-label={chatOpen ? "收起原生 Chat" : "展开原生 Chat"} title={chatOpen ? "收起对话栏" : "展开对话栏"} aria-expanded={chatOpen} onClick={() => { onChatOpen(!chatOpen); }}><PanelRightIcon size={15} /><span>对话</span></button><button type="button" className="oh-workbench-icon-btn" aria-label="刷新游戏项目" title="刷新游戏项目" onClick={onRefresh}><RefreshIcon /></button><button className="oh-workbench-collapse oh-workbench-icon-btn" type="button" title="收起创作工作台" aria-label="收起创作工作台" onClick={onCollapse}><CloseIcon /></button></div>
    </header>
    {workspaceError !== undefined && workspaceError !== "" && <div className="oh-story-error oh-game-workspace-error" role="alert"><span>{workspaceError}</span><button type="button" onClick={onRefresh}>重试</button></div>}
    {workspace.truncated === true && <div className="oh-story-warning oh-story-truncated-banner" role="status">工作区文件数已达上限，部分文件未列出；请清理临时目录或刷新。</div>}
    {project === undefined ? <div className="oh-game-create-empty"><span className="oh-game-create-icon" aria-hidden="true"><GameSparkIcon size={22} /></span><h2>把故事做成可玩的世界</h2><p>聊聊题材或想法，直接开始做试玩。</p><button type="button" className="oh-game-primary" onClick={() => { onContinueInChat("我有一个游戏想法，想先聊聊故事和玩家的体验。"); }}>和 AI 讨论游戏想法</button></div>
      : <div className="oh-game-panels">
        <div className="oh-game-panel oh-game-play-panel" role="tabpanel" id={`${tabsId}-preview-panel`} aria-labelledby={`${tabsId}-preview-tab`} hidden={effectiveTab !== "preview"}>
          <GamePreview key={project.id} project={project} building={building} onDiscuss={onContinueInChat} />
        </div>
        <div className="oh-game-panel" role="tabpanel" id={`${tabsId}-design-panel`} aria-labelledby={`${tabsId}-design-tab`} hidden={effectiveTab !== "design"}>{!hidden && effectiveTab === "design" && <GameDocuments project={project} files={workspace.files} editor={editor} onChat={onContinueInChat} fileReadError={fileReadError} onRetryRead={onRetryRead} resolveImageSrc={resolveImageSrc} justSaved={justSaved} />}</div>
      </div>}
  </main>;
}

function CreativeWorkbench({
  sessionId,
  runningCalls,
  activities,
  settledMutation,
  settledMutationTurn,
  liveTurn,
  sessionRunning,
  productionQueue,
  productionIntents,
  sendProductionPrompt,
  focusProductionChat,
  cancelProduction,
  removeQueuedProduction,
  workspace,
  workbench,
  workbenchModes,
  error,
  workspaceLoading,
  reload,
  open,
  compactLayout,
  creativeProject,
  useStore,
  actions
}: {
  readonly sessionId: string;
  readonly runningCalls: readonly RunningToolCall[];
  /** Active file mutations, selected in the bridge so a streamed token re-renders only when one changes. */
  readonly activities: readonly FileMutationActivity[];
  readonly settledMutation: string | undefined;
  /** Turn of {@link settledMutation}; only a write from a Turn this mount saw open is followed. */
  readonly settledMutationTurn: number | undefined;
  /** The Session's last Turn while it is open. */
  readonly liveTurn: number | undefined;
  readonly sessionRunning: boolean;
  readonly productionQueue: readonly ProductionQueueEntry[];
  readonly productionIntents: readonly SettledProductionIntent[];
  readonly workspace: WorkspacePayload | undefined;
  readonly workbench: WorkbenchMode;
  readonly workbenchModes: readonly WorkbenchMode[];
  readonly error: string | undefined;
  readonly workspaceLoading: boolean;
  readonly reload: () => void;
  readonly open: boolean;
  readonly compactLayout: boolean;
  readonly creativeProject: boolean;
} & Pick<WorkbenchSlotProps, "useStore" | "actions" | "sendProductionPrompt" | "focusProductionChat" | "cancelProduction" | "removeQueuedProduction">) {
  const runtime = useClientRuntime();
  const skillShadows = useSkillShadows(sessionId, sessionRunning);
  const normalizedActivities = useMemo(() => activities.flatMap((activity) => {
    const path = creativeRelativePath(activity.path, workspace?.cwd);
    return path === undefined ? [] : [{ activity, path }];
  }), [activities, workspace?.cwd]);
  const primaryActivity = normalizedActivities.at(-1);
  const activityPaths = useMemo(() => new Set(normalizedActivities.map((value) => value.path)), [normalizedActivities]);
  const latestActivityPaths = useRef(activityPaths);
  latestActivityPaths.current = activityPaths;
  const settledPath = settledMutation === undefined
    ? undefined
    : creativeRelativePath(settledMutation.slice(settledMutation.indexOf("\0") + 1), workspace?.cwd);
  const activity = primaryActivity?.activity;
  const activityPath = primaryActivity?.path;
  const [settingsOpen, setSettingsOpen] = useState(false);
  const setWorkbench = actions.setWorkbench;
  const gameTab = useStore((memory) => memory.gameTab);
  const gameChatOpen = useStore((memory) => memory.gameChatOpen);
  const setGameTab = actions.setGameTab;
  const gameProjectId = useStore((memory) => memory.gameProjectId);
  const setGameProjectId = actions.setGameProjectId;
  const gamePane = useStore((memory) => memory.gamePane);
  const setGamePane = actions.setGamePane;
  const videoTab = useStore((memory) => memory.videoTab);
  const setVideoTab = actions.setVideoTab;
  const videoProjectId = useStore((memory) => memory.videoProjectId);
  const setVideoProjectId = actions.setVideoProjectId;
  const videoChatOpen = useStore((memory) => memory.videoChatOpen);
  const videoPane = useStore((memory) => memory.videoPane);
  const setVideoPane = actions.setVideoPane;
  const videoCanvasByProject = useStore((memory) => memory.videoCanvas);
  const dramaPane = useStore((memory) => memory.dramaPane);
  const dramaFilesOpen = useStore((memory) => memory.dramaFilesOpen);
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const dramaEpisode = useStore((memory) => memory.dramaEpisode);
  const storyPane = useStore((memory) => memory.storyPane);
  const storyChatOpen = useStore((memory) => memory.storyChatOpen);
  const storyFilesOpen = useStore((memory) => memory.storyFilesOpen);
  const storySidebarCollapsed = useStore((memory) => memory.storySidebarCollapsed);
  const dramaCanvasActive = workbench === "drama" && dramaPane === "canvas";
  /** At phone width the open conversation covers the whole drama studio, its tabs' panels and drawer included. */
  const dramaChatCovers = compactLayout && dramaChatOpen;
  const selected = useStore((memory) => memory.selected);
  const setSelected = actions.setSelected;
  const buffers = useStore((memory) => memory.buffers);
  const setBuffers = actions.setBuffers;
  const buffersRef = useRef<Record<string, FileBuffer>>({});
  const expanded = useStore((memory) => memory.expanded);
  const setExpanded = actions.setExpanded;
  const [manualChatContext, setManualChatContext] = useState<string>();
  const [contextCopyStatus, setContextCopyStatus] = useState<"copied" | "failed">();
  const [missingCopyStatus, setMissingCopyStatus] = useState<string>();
  const [savedPathNotice, setSavedPathNotice] = useState<string>();
  const savedNoticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [unlockedTracking, setUnlockedTracking] = useState<Readonly<Record<string, boolean>>>({});
  const [creativeLoadAttempt, setCreativeLoadAttempt] = useState(0);
  const [refreshStarted, setRefreshStarted] = useState(false);
  const refreshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => { globalThis.clearTimeout(refreshTimer.current); }, []);
  const [fileReadAttempts, setFileReadAttempts] = useState<Readonly<Record<string, number>>>({});
  const [fileReadErrors, setFileReadErrors] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => { setMissingCopyStatus(undefined); }, [selected]);
  useEffect(() => () => { if (savedNoticeTimer.current !== undefined) globalThis.clearTimeout(savedNoticeTimer.current); }, []);
  const retryReadFile = useCallback((path: string): void => {
    setFileReadErrors((current) => {
      if (!(path in current)) return current;
      const next = { ...current };
      delete next[path];
      return next;
    });
    setFileReadAttempts((current) => ({ ...current, [path]: (current[path] ?? 0) + 1 }));
  }, []);
  const activeGame = gameProjectId === "" ? undefined : workspace?.games.find((project) => project.id === gameProjectId) ?? workspace?.games[0];
  const gameDocuments = useMemo(() => activeGame === undefined ? [] : gameCreativeDocuments(activeGame, workspace?.files ?? []), [activeGame, workspace?.files]);
  const activeVideo = videoProjectId === "" ? undefined : workspace?.videos.find((project) => project.id === videoProjectId) ?? workspace?.videos[0];
  const videoDocuments = useMemo(() => activeVideo === undefined ? [] : videoCreativeDocuments(activeVideo), [activeVideo]);
  const creativeDocuments = workbench === "video" ? videoDocuments : gameDocuments;
  useEffect(() => {
    if ((workbench !== "video" || activeVideo === undefined) && (workbench !== "game" || activeGame === undefined)) return;
    const missing = creativeDocuments.filter(({ path }) => {
      const current = buffersRef.current[path];
      const file = workspace?.files.find((item) => item.path === path);
      return !activityPaths.has(path) && (current === undefined || current.source === "agent" || (current.version !== file?.version && current.content === current.saved));
    });
    if (missing.length === 0) return;
    const controller = new AbortController();
    void Promise.all(missing.map(async ({ path }) => {
      try {
        const file = await json<FilePayload>(await fetch(endpoint("file", sessionId, path), { signal: controller.signal }));
        if (controller.signal.aborted) return;
        setBuffers((current) => {
          const existing = current[path];
          if (existing?.source === "human" && existing.content !== existing.saved) return current;
          if (latestActivityPaths.current.has(path)) return current;
          return { ...current, [path]: { content: file.content, saved: file.content, source: "disk", version: file.version } };
        });
        setFileReadErrors((current) => {
          if (!(path in current)) return current;
          const next = { ...current };
          delete next[path];
          return next;
        });
      } catch (reason) {
        if (!controller.signal.aborted) setFileReadErrors((current) => ({ ...current, [path]: reason instanceof Error ? reason.message : String(reason) }));
      }
    }));
    return () => { controller.abort(); };
  }, [activeGame?.id, activeVideo?.id, activityPaths, creativeDocuments, creativeLoadAttempt, sessionId, setBuffers, workbench, workspace?.files]);
  const productionSection = useStore((memory) => memory.productionSection);
  const setProductionSection = actions.setProductionSection;
  const productionSelectedIds = useStore((memory) => memory.productionSelectedIds);
  const productionJobsByEpisode = useStore((memory) => memory.productionJobs);
  const productionSelectionsByEpisode = useStore((memory) => memory.productionSelections);
  const productionReferencesByEpisode = useStore((memory) => memory.productionReferences);
  const productionSequenceByEpisode = useStore((memory) => memory.productionSequence);
  const productionCanvasByEpisode = useStore((memory) => memory.productionCanvas);
  const productionViewportByEpisode = useStore((memory) => memory.productionViewport);
  const productionIntentCalls = useStore((memory) => memory.productionIntentCalls);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const followWorkbenchTabFocus = useRef(false);
  useLayoutEffect(() => {
    if (!followWorkbenchTabFocus.current) return;
    followWorkbenchTabFocus.current = false;
    // Drama moves the same navigation into its workspace toolbar. Keep keyboard
    // focus on the newly mounted switcher trigger, not its detached predecessor.
    const triggers = surfaceRef.current?.querySelectorAll<HTMLButtonElement>('[data-oh-story-mode-tabs] .oh-workbench-switcher-trigger');
    Array.from(triggers ?? []).find((trigger) => trigger.getClientRects().length > 0)?.focus();
  }, [workbench]);
  const setWorkbenchPreference = actions.setWorkbenchPreference;
  const applyWorkbenchPreference = useCallback((preference: WorkbenchPreference): void => {
    setWorkbenchPreference(preference);
    // Opening the workbench before any creative work exists is a one-off visit: remembering it
    // would decide the layout of the creator's first real project in this workspace. A choice
    // the workspace already remembers stays the creator's to change.
    const storage = workbenchPreferenceStorage();
    if (creativeProject || readWorkbenchPreference(storage, workspace?.cwd) !== undefined) {
      writeWorkbenchPreference(storage, workspace?.cwd, preference);
    }
  }, [creativeProject, setWorkbenchPreference, workspace?.cwd]);
  const compactTabsId = useId();
  const compactStudioId = `${compactTabsId}-studio-panel`;
  const compactVideoStudioId = `${compactTabsId}-video-studio-panel`;
  const compactStoryId = `${compactTabsId}-story-panel`;
  const navRef = useRef<HTMLElement>(null);
  const activityBases = useRef(new Map<string, { readonly path: string; readonly base: string }>());
  const previousSignals = useRef<ReadonlySet<string>>(new Set());
  // The consumed signal lives in the Store so it survives a remount: DSH 0.1.7 reloads a Session's
  // Chat after a switch, and replaying its history must not look like a fresh Agent write.
  const consumedSettledMutation = useStore((memory) => memory.settledMutation);
  // A reloaded Session shows its history as closed Turns; only a Turn seen open is live work.
  const liveTurns = useRef(new Set<number>());
  if (liveTurn !== undefined) liveTurns.current.add(liveTurn);
  const saveLocks = useRef(new Set<string>());
  const buffer = selected === undefined ? undefined : buffers[selected];
  const selectedFile = workspace?.files.find((file) => file.path === selected);
  const selectedDiskVersion = selectedFile?.version;
  const selectedMedia = selectedFile?.kind === "media";
  const selectedInActivity = selected !== undefined && activityPaths.has(selected);
  const selectedReadAttempt = selected === undefined ? 0 : fileReadAttempts[selected] ?? 0;
  const selectedReadError = selected === undefined ? undefined : fileReadErrors[selected];
  const trackingFile = selected !== undefined && isTrackingPath(selected);
  const trackingLocked = trackingFile && unlockedTracking[selected] !== true;
  const dirtyPaths = useMemo(
    () => new Set(Object.entries(buffers).filter(([, value]) => value.source === "human" && value.content !== value.saved).map(([path]) => path)),
    [buffers]
  );
  const missingPaths = useMemo(
    () => new Set(Object.entries(buffers).filter(([, value]) => value.missing === true).map(([path]) => path)),
    [buffers]
  );
  const resolveImageSrc = useCallback((rawSrc: string, basePath?: string): string | undefined => {
    const trimmed = rawSrc.trim();
    if (trimmed === "") return undefined;
    if (/^https?:\/\//iu.test(trimmed)) return trimmed;
    if (trimmed.startsWith("/")) return trimmed;
    const effectiveBase = basePath ?? selected;
    const relativeResolved = normalizeRelativeWorkspacePath(effectiveBase, trimmed);
    const rootResolved = normalizeRelativeWorkspacePath(undefined, trimmed);
    const matched = (relativeResolved === undefined ? undefined : workspace?.files.find((file) => file.path === relativeResolved))
      ?? (rootResolved === undefined ? undefined : workspace?.files.find((file) => file.path === rootResolved));
    if (matched !== undefined) return endpoint("media", sessionId, matched.path, matched.version);
    const targetPath = relativeResolved ?? rootResolved;
    return targetPath === undefined ? undefined : endpoint("media", sessionId, targetPath);
  }, [selected, sessionId, workspace?.files]);
  const dirty = buffer?.source === "human" && buffer.content !== buffer.saved;
  const saving = buffer?.saving === true;
  const fileError = buffer?.error;
  const conflict = buffer?.conflict;
  const selectedLower = selected?.toLocaleLowerCase();
  const markdown = selectedLower?.endsWith(".md") === true;
  const jsonl = selectedLower?.endsWith(".jsonl") === true;
  const structured = jsonl || selectedLower?.endsWith(".json") === true;
  const previewable = markdown || jsonl;
  const dramaEpisodes = useMemo(() => [...new Set((workspace?.files ?? [])
    .filter((file) => isCreatorDocumentPath(file.path))
    .flatMap((file) => { const directory = episodeDirectoryForPath(file.path); return directory === undefined ? [] : [directory]; }))].sort(), [workspace?.files]);
  const selectedEpisode = episodeDirectoryForPath(selected);
  const episodeDirectory = workbench === "drama"
    ? dramaEpisode !== undefined && dramaEpisodes.includes(dramaEpisode) ? dramaEpisode : selectedEpisode ?? dramaEpisodes[0]
    : selectedEpisode;
  const productionAvailable = episodeDirectory !== undefined && (workbench === "drama" || (selected !== undefined && isCreatorDocumentPath(selected)));
  const showInlineProductionTab = productionAvailable && workbench !== "drama";
  const editorModes = showInlineProductionTab ? EDITOR_MODES : EDITOR_MODES.filter((mode) => mode !== "production");
  const episodeDocumentPaths = useMemo(
    () => episodeDirectory === undefined ? [] : creatorDocumentPaths(workspace?.files.filter((file) => file.kind === "text") ?? [], episodeDirectory),
    [episodeDirectory, workspace?.files]
  );
  const episodeReadPaths = useMemo(() => {
    if (episodeDirectory === undefined) return episodeDocumentPaths;
    const cutListPath = `${episodeDirectory}/剪辑单.md`;
    const hasCutList = workspace?.files.some((file) => file.kind === "text" && file.path === cutListPath) === true;
    return hasCutList ? [...episodeDocumentPaths, cutListPath] : episodeDocumentPaths;
  }, [episodeDirectory, episodeDocumentPaths, workspace?.files]);
  const [episodeLoadAttempt, setEpisodeLoadAttempt] = useState(0);
  const [episodeLoadFailure, setEpisodeLoadFailure] = useState<{ readonly episode: string; readonly message: string }>();
  const episodeDocuments = useMemo(() => Object.fromEntries(episodeReadPaths.flatMap((path) => {
    const current = buffers[path];
    return current === undefined || current.missing === true ? [] : [[path, current.content] as const];
  })), [buffers, episodeReadPaths]);
  const episodeProduction = useMemo(
    () => episodeDirectory === undefined ? undefined : parseEpisodeProduction(episodeDocuments, episodeDirectory),
    [episodeDirectory, episodeDocuments]
  );
  const productionLibrary = useMemo(() => (workspace?.files ?? []).flatMap((file): ProductionMediaVersion[] => {
    if (file.kind !== "media") return [];
    if (!file.path.startsWith("剧集/") && !file.path.startsWith("交付/")) return [];
    const kind: ProductionMediaVersion["kind"] = file.mimeType?.startsWith("image/") === true
      ? "image"
      : file.mimeType?.startsWith("audio/") === true
        ? "audio"
        : "video";
    const targetId = file.path.toLocaleUpperCase().match(/(?:SHOT|IMG|MOTION|VISUAL|GROUP|MUSIC)-[A-Z0-9-]+/u)?.[0]
      ?? file.path.split("/").at(-2)
      ?? "PROJECT-MEDIA";
    return [{
      id: `workspace:${file.path}:${file.version}`,
      targetId,
      kind,
      url: endpoint("media", sessionId, file.path, file.version),
      path: file.path
    }];
  }), [sessionId, workspace?.files]);
  const productionVersions = useMemo(() => {
    if (episodeProduction === undefined) return [];
    const episodeName = episodeProduction.episodeDirectory.split("/").at(-1) ?? "";
    const knownTargets = productionKnownTargets(episodeProduction);
    return productionLibrary.flatMap((version) => {
      if (version.path === undefined || (!version.path.startsWith(`${episodeProduction.episodeDirectory}/`) && !version.path.startsWith(`交付/${episodeName}/`))) return [];
      const matched = mediaTargetFromPath(version.path, knownTargets);
      // Drama Skills 0.7+ renders the assembled cut into 制作成果/成片/ (excluding 制作成果/成片/分段/,
      // 制作成果/成片/规格统一/, and 叠层.webm); earlier native compositions wrote 成片-<job>.mp4.
      const composition = /(?:^|\/)成片-[^/]+\.mp4$/iu.test(version.path)
        || (/(?:^|\/)制作成果\/成片\/[^/]+\.mp4$/iu.test(version.path) && !/(?:^|\/)叠层\.webm$/iu.test(version.path));
      if (matched === undefined && !composition) return [];
      if (matched === undefined) return [{ ...version, targetId: episodeProduction.episodeDirectory }];
      const resolvedTargets = resolveMediaTargetIds(episodeProduction, matched);
      const targets = resolvedTargets.length > 0 ? resolvedTargets : [matched];
      return targets.map((targetId) => ({ ...version, targetId }));
    });
  }, [episodeProduction, productionLibrary]);
  const productionSelectedId = episodeDirectory === undefined ? undefined : productionSelectedIds[episodeDirectory];
  const productionJobs = episodeDirectory === undefined ? [] : productionJobsByEpisode[episodeDirectory] ?? [];
  const productionSelections = episodeDirectory === undefined ? {} : productionSelectionsByEpisode[episodeDirectory] ?? {};
  const productionReferences = episodeDirectory === undefined ? {} : productionReferencesByEpisode[episodeDirectory] ?? {};
  const productionSequence = episodeDirectory === undefined ? [] : productionSequenceByEpisode[episodeDirectory] ?? [];
  const productionCanvas = episodeDirectory === undefined ? {} : productionCanvasByEpisode[episodeDirectory] ?? {};
  const productionViewport = episodeDirectory === undefined ? undefined : productionViewportByEpisode[episodeDirectory];
  const setProductionSelectedId = useCallback((selectedId: string | undefined) => {
    if (episodeDirectory !== undefined) actions.setProductionSelectedIds((current) => ({ ...current, [episodeDirectory]: selectedId }));
  }, [actions, episodeDirectory]);
  const setProductionJobs = useCallback((jobs: ProductionJob[]) => {
    if (episodeDirectory !== undefined) actions.setProductionJobs((current) => ({ ...current, [episodeDirectory]: jobs }));
  }, [actions, episodeDirectory]);
  const setProductionSelections = useCallback((selections: Record<string, string>) => {
    if (episodeDirectory !== undefined) actions.setProductionSelections((current) => ({ ...current, [episodeDirectory]: selections }));
  }, [actions, episodeDirectory]);
  const setProductionReferences = useCallback((references: Record<string, string[]>) => {
    if (episodeDirectory !== undefined) actions.setProductionReferences((current) => ({ ...current, [episodeDirectory]: references }));
  }, [actions, episodeDirectory]);
  const setProductionSequence = useCallback((sequence: ProductionSequenceItem[]) => {
    if (episodeDirectory !== undefined) actions.setProductionSequence((current) => ({ ...current, [episodeDirectory]: sequence }));
  }, [actions, episodeDirectory]);
  const setProductionCanvas = useCallback((canvas: Record<string, CanvasPoint>) => {
    if (episodeDirectory !== undefined) actions.setProductionCanvas((current) => ({ ...current, [episodeDirectory]: canvas }));
  }, [actions, episodeDirectory]);
  const setProductionViewport = useCallback((viewport: CanvasViewport) => {
    if (episodeDirectory !== undefined) actions.setProductionViewport((current) => ({ ...current, [episodeDirectory]: viewport }));
  }, [actions, episodeDirectory]);
  const editorMode = useStore((memory) => memory.editorMode);
  const setEditorMode = actions.setEditorMode;
  const modeSelection = useRef(selected);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const previewRef = useRef<HTMLElement | null>(null);
  const previewObserver = useRef<ResizeObserver | undefined>(undefined);
  const editorPositions = useRef(new Map<string, ReadingPosition>());
  const previewWidth = useRef<number | undefined>(undefined);
  const editorReady = buffer !== undefined && buffer.missing !== true;
  // A Session starts on 小说; once per workspace, move to the workbench that actually holds work.
  // A blank workspace does not use up that once: the first work the Agent creates there (a
  // drama started from the 编短剧 card, say) still picks its workbench when it appears. Work in a
  // hidden workbench still counts as work, so restoring hidden tabs never re-runs the choice.
  const initialWorkbenchFor = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (workspace === undefined || initialWorkbenchFor.current === workspace.cwd) return;
    if (workbenchWithWork(workbench, workspace.files, workspace.games, workspace.videos) === undefined) return;
    initialWorkbenchFor.current = workspace.cwd;
    setWorkbench(initialWorkbenchMode(workbench,
      workspace.files.filter((file) => workbenchModes.includes(workbenchModeForPath(file.path) ?? "story")),
      workbenchModes.includes("game") ? workspace.games : [],
      workbenchModes.includes("video") ? workspace.videos : []));
  }, [setWorkbench, workbench, workbenchModes, workspace]);
  const gameBuilding = activeGame !== undefined && normalizedActivities.some(({ path }) => path.startsWith(`${activeGame.root}/build/`));
  const videoBuilding = activeVideo !== undefined && normalizedActivities.some(({ path }) => path.startsWith(`${activeVideo.root}/`));

  useEffect(() => { buffersRef.current = buffers; }, [buffers]);

  const rememberEditorPosition = useCallback((): void => {
    const element = textareaRef.current;
    if (element === null || selected === undefined || element.getAttribute("aria-label") !== selected) return;
    editorPositions.current.set(selected, {
      ratio: scrollRatio(element),
      scrollTop: element.scrollTop,
      selectionStart: element.selectionStart,
      selectionEnd: element.selectionEnd
    });
  }, [selected]);
  // The preview gets its real text width after the first layout, and again whenever 对话 or 目录
  // toggles; text reflows each time, so put the same paragraph back.
  const attachPreview = useCallback((preview: HTMLElement | null): void => {
    previewRef.current = preview;
    previewObserver.current?.disconnect();
    previewWidth.current = undefined;
    if (preview === null || selected === undefined) return;
    const restore = (): void => { preview.scrollTop = scrollTopForRatio(preview, editorPositions.current.get(selected)?.ratio ?? 0); };
    restore();
    if (typeof ResizeObserver === "undefined") return;
    previewWidth.current = textWidth(preview);
    previewObserver.current = new ResizeObserver(() => {
      const width = textWidth(preview);
      // A height change (a notice coming or going) reflows nothing and must not move the reader.
      if (width === previewWidth.current) return;
      previewWidth.current = width;
      if (preview.clientWidth > 0) restore();
    });
    previewObserver.current.observe(preview);
  }, [selected]);
  const rememberPreviewPosition = (event: UIEvent<HTMLElement>): void => {
    // A scroll at a width not laid out yet is the browser clamping, not the creator reading on.
    if (selected === undefined || (previewWidth.current !== undefined && textWidth(event.currentTarget) !== previewWidth.current)) return;
    editorPositions.current.set(selected, positionAfterPreviewScroll(editorPositions.current.get(selected), event.currentTarget));
  };

  const restoreTrigger = useRef<{
    readonly selected?: string | undefined;
    readonly mode?: WorkbenchMemory["editorMode"] | undefined;
    readonly ready?: boolean | undefined;
    readonly diskVersion?: string | undefined;
  }>({});

  useLayoutEffect(() => {
    const prev = restoreTrigger.current;
    const isDiskUpdate = buffer?.source === "disk" && buffer.version !== prev.diskVersion;
    const isViewChange = selected !== prev.selected || editorMode !== prev.mode || editorReady !== prev.ready;
    restoreTrigger.current = {
      selected,
      mode: editorMode,
      ready: editorReady,
      diskVersion: buffer?.source === "disk" ? buffer.version : prev.diskVersion
    };
    if (selected === undefined || !editorReady) return;
    const position = editorPositions.current.get(selected);
    const preview = previewRef.current;
    if (preview !== null) {
      if (isViewChange) preview.scrollTop = scrollTopForRatio(preview, position?.ratio ?? 0);
      // The text grew or shrank under the reader, so the same place is now a different ratio.
      else if (preview.clientWidth > 0) editorPositions.current.set(selected, { selectionStart: 0, selectionEnd: 0, ...position, ratio: scrollRatio(preview) });
      return;
    }
    if (!isViewChange && !isDiskUpdate) return;
    const element = textareaRef.current;
    if (element === null) return;
    if (position !== undefined) {
      const end = Math.min(position.selectionEnd, element.value.length);
      element.setSelectionRange(Math.min(position.selectionStart, end), end);
    }
    element.scrollTop = position?.scrollTop ?? scrollTopForRatio(element, position?.ratio ?? 0);
  }, [buffer?.content, buffer?.source, buffer?.version, editorMode, editorReady, selected]);

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent): void => {
      if (!Object.values(buffersRef.current).some((value) => value.source === "human" && value.content !== value.saved)) return;
      event.preventDefault();
    };
    globalThis.addEventListener("beforeunload", warn);
    return () => { globalThis.removeEventListener("beforeunload", warn); };
  }, []);

  const expandPath = useCallback((path: string): void => {
    const segments = path.split("/");
    const ancestors = [groupForPath(path)];
    for (let index = 1; index < segments.length - 1; index += 1) ancestors.push(segments.slice(0, index + 1).join("/"));
    setExpanded((current) => {
      const next = { ...current };
      for (const ancestor of ancestors) next[ancestor] = true;
      return next;
    });
  }, []);

  const revealPath = useCallback((path: string): void => {
    const nextWorkbench = workbenchModeForPath(path) ?? "story";
    if (!workbenchModes.includes(nextWorkbench)) return;
    rememberEditorPosition();
    // An explicit switch settles the once-per-workspace initial choice.
    initialWorkbenchFor.current = workspace?.cwd;
    setWorkbench(nextWorkbench);
    if (nextWorkbench === "game") {
      modeSelection.current = path;
      setEditorMode("preview");
      const project = workspace?.games.find((item) => path.startsWith(`${item.root}/`));
      if (project !== undefined) setGameProjectId(project.id);
      if (!path.includes("/build/app/")) setGameTab("design");
    }
    if (nextWorkbench === "video") {
      modeSelection.current = path;
      setEditorMode("preview");
      const project = workspace?.videos.find((item) => path.startsWith(`${item.root}/`));
      if (project !== undefined) setVideoProjectId(project.id);
      if (!/\.(?:mp4|mov|webm|mkv)$/iu.test(path)) setVideoTab("docs");
    }
    setSelected(path);
    expandPath(path);
  }, [expandPath, rememberEditorPosition, setEditorMode, setGameProjectId, setVideoProjectId, setVideoTab, workbenchModes, workspace?.games, workspace?.videos]);

  useEffect(() => {
    if (workspace === undefined) return;
    const pending = productionIntents.filter(({ callId }) => productionIntentCalls[callId] !== true);
    if (pending.length === 0) return;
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
    actions.setProductionIntentCalls((current) => ({
      ...current,
      ...Object.fromEntries(pending.map(({ callId }) => [callId, true]))
    }));
  }, [actions, expandPath, productionIntentCalls, productionIntents, setEditorMode, setProductionSection, setSelected, setWorkbench, workbenchModes, workspace]);

  // Latch first entry into the game workbench: before that the Studio must not mount, or every
  // session downloads and runs a game in a display:none iframe. Once mounted it
  // stays mounted so the running game survives later navigation.
  const openedGame = useRef(false);
  if (workbench === "game") openedGame.current = true;
  const gameStudioMounted = openedGame.current;
  const openedVideo = useRef(false);
  if (workbench === "video") openedVideo.current = true;
  const videoStudioMounted = openedVideo.current;

  const followAgentPath = useCallback((path: string): void => {
    expandPath(path);
    const current = selected === undefined ? undefined : buffersRef.current[selected];
    const preserveUnsavedDraft = path !== selected
      && current?.source === "human"
      && current.content !== current.saved;
    if (preserveUnsavedDraft) return;
    // Never preempt a running game or video preview: agent writes may expand the tree, not navigate.
    if ((workbench === "game" && gameTab !== "design") || (workbench === "video" && videoTab !== "docs")) return;
    revealPath(path);
  }, [expandPath, gameTab, revealPath, selected, videoTab, workbench]);

  useEffect(() => {
    if (activityPath !== undefined && activityPath === selected && !selectedMedia) setEditorMode("source");
  }, [activityPath, selected, selectedMedia]);

  useEffect(() => {
    if (modeSelection.current === selected) return;
    modeSelection.current = selected;
    const defaultPreview = workbench === "video" || workbench === "game" || selectedMedia || previewable;
    setEditorMode(selected !== undefined && activityPaths.has(selected) ? "source" : defaultPreview ? "preview" : "source");
  }, [activityPaths, previewable, selected, selectedMedia, workbench]);

  useEffect(() => {
    if (workspaceLoading) return;
    if (activityPath !== undefined) return;
    if ((workbench === "game" && gameTab !== "design") || (workbench === "video" && videoTab !== "docs")) return;
    const activeProjectRoot = workbench === "game" ? activeGame?.root : workbench === "video" ? activeVideo?.root : undefined;
    const matchesWorkbench = selected !== undefined
      && ((workspace?.files.some((file) => file.path === selected) ?? false) || buffers[selected] !== undefined)
      && workbenchModeForPath(selected) === workbench
      && (activeProjectRoot === undefined || selected.startsWith(`${activeProjectRoot}/`));
    if (matchesWorkbench) return;
    const scopedFiles = activeProjectRoot === undefined
      ? (workspace?.files ?? [])
      : (workspace?.files ?? []).filter((file) => file.path.startsWith(`${activeProjectRoot}/`));
    setSelected(workspace === undefined ? undefined : preferredWorkbenchFile(scopedFiles, workbench));
  }, [activeGame?.root, activeVideo?.root, activityPath, buffers, gameTab, selected, videoTab, workbench, workspace, workspaceLoading]);

  useEffect(() => {
    if (workspace === undefined || workspaceLoading) return;
    const paths = new Set(workspace.files.map((file) => file.path));
    setBuffers((current) => {
      let changed = false;
      const next = { ...current };
      for (const [path, value] of Object.entries(current)) {
        if (paths.has(path) || activityPaths.has(path)) continue;
        // A write that just settled is on disk before the workspace reload lists it; keep its
        // preview (and so the selection) until then. A denied write never settles and is pruned.
        if (value.source === "agent" && sessionRunning && path === settledPath) continue;
        if (value.source === "human" && value.content !== value.saved) {
          if (value.missing !== true) {
            next[path] = { ...value, missing: true, error: "文件已从工作区移除。本地草稿仍保留，可复制后放弃草稿。" };
            changed = true;
          }
        } else {
          delete next[path];
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [activityPaths, sessionRunning, settledPath, workspace, workspaceLoading]);

  useEffect(() => {
    if (selected === undefined || selectedMedia || selectedDiskVersion === undefined || selectedInActivity) return;
    const controller = new AbortController();
    setFileReadErrors((current) => {
      if (!(selected in current)) return current;
      const next = { ...current };
      delete next[selected];
      return next;
    });
    setBuffers((current) => {
      const existing = current[selected];
      return existing === undefined ? current : { ...current, [selected]: { ...existing, error: undefined } };
    });
    void fetch(endpoint("file", sessionId, selected), { signal: controller.signal })
      .then((response) => json<FilePayload>(response))
      .then((file) => {
        rememberEditorPosition();
        setFileReadErrors((current) => {
          if (!(file.path in current)) return current;
          const next = { ...current };
          delete next[file.path];
          return next;
        });
        setBuffers((current) => {
          const existing = current[file.path];
          if (existing?.source === "human" && existing.content !== existing.saved) {
            if (existing.version === file.version) {
              return { ...current, [file.path]: { ...existing, missing: false, error: undefined, conflict: undefined } };
            }
            return {
              ...current,
              [file.path]: {
                ...existing,
                missing: false,
                error: undefined,
                conflict: {
                  message: conflictMessage(file.path),
                  theirs: file.content,
                  theirsVersion: file.version
                }
              }
            };
          }
          return {
            ...current,
            [file.path]: { content: file.content, saved: file.content, source: "disk", version: file.version }
          };
        });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        const message = reason instanceof Error ? reason.message : String(reason);
        setFileReadErrors((current) => ({ ...current, [selected]: message }));
        setBuffers((current) => {
          const existing = current[selected];
          return existing === undefined ? current : {
            ...current,
            [selected]: { ...existing, error: READ_FAILED_MESSAGE, errorDetail: message }
          };
        });
      });
    return () => { controller.abort(); };
  }, [rememberEditorPosition, selected, selectedDiskVersion, selectedInActivity, selectedMedia, selectedReadAttempt, sessionId, setBuffers]);

  useEffect(() => {
    if (!productionAvailable) return;
    const toLoad = episodeReadPaths.filter((path) => {
      if (activityPaths.has(path)) return false;
      const current = buffersRef.current[path];
      const file = workspace?.files.find((item) => item.path === path);
      return current === undefined
        || current.source === "agent"
        || (current.version !== file?.version && current.content === current.saved);
    });
    if (toLoad.length === 0) return;
    const controller = new AbortController();
    setEpisodeLoadFailure(undefined);
    void Promise.all(toLoad.map((path) => fetch(endpoint("file", sessionId, path), { signal: controller.signal }).then((response) => json<FilePayload>(response))))
      .then((files) => {
        setBuffers((current) => {
          const next = { ...current };
          for (const file of files) {
            const existing = next[file.path];
            if (existing?.source === "human" && existing.content !== existing.saved) continue;
            if (latestActivityPaths.current.has(file.path)) continue;
            next[file.path] = { content: file.content, saved: file.content, source: "disk", version: file.version };
          }
          return next;
        });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setEpisodeLoadFailure({ episode: episodeDirectory ?? "", message: reason instanceof Error ? reason.message : String(reason) });
          setBuffers((current) => {
            const next = { ...current };
            for (const path of toLoad) {
              const existing = next[path];
              if (existing !== undefined) next[path] = { ...existing, error: READ_FAILED_MESSAGE, errorDetail: reason instanceof Error ? reason.message : String(reason) };
            }
            return next;
          });
        }
      });
    return () => { controller.abort(); };
  }, [activityPaths, episodeDirectory, episodeLoadAttempt, episodeReadPaths, productionAvailable, sessionId, setBuffers, workspace?.files]);

  useEffect(() => {
    if (normalizedActivities.length === 0) return;
    for (const { path } of normalizedActivities) expandPath(path);
    if (activityPath !== undefined) followAgentPath(activityPath);
    setBuffers((current) => {
      let next = current;
      for (const { activity: currentActivity, path } of normalizedActivities) {
        const existing = next[path];
        if (existing?.source === "human" && existing.content !== existing.saved) {
          next = {
            ...next,
            [path]: {
              ...existing,
              conflict: { message: `AI 正在改 ${path}，你没保存的改动不会被覆盖。` }
            }
          };
          continue;
        }
        let basis = activityBases.current.get(currentActivity.callId);
        if (basis === undefined || basis.path !== path) {
          basis = { path, base: existing?.content ?? "" };
          activityBases.current.set(currentActivity.callId, basis);
        }
        const preview = previewMutation(currentActivity, basis.base);
        if (preview === undefined || (existing?.source === "agent" && existing.content === preview)) continue;
        next = {
          ...next,
          [path]: {
            content: preview,
            saved: existing?.saved ?? "",
            source: "agent",
            version: existing?.version ?? ""
          }
        };
      }
      return next;
    });
  }, [activityPath, expandPath, followAgentPath, normalizedActivities]);

  useEffect(() => {
    const signals = new Set(mutatingCallIds(runningCalls));
    for (const { activity: currentActivity } of normalizedActivities) signals.add(currentActivity.callId.split(":", 1)[0] ?? currentActivity.callId);
    const settled = [...previousSignals.current].some((callId) => !signals.has(callId));
    for (const callId of activityBases.current.keys()) {
      if (!signals.has(callId.split(":", 1)[0] ?? callId)) activityBases.current.delete(callId);
    }
    previousSignals.current = signals;
    if (!settled) return;
    reload();
  }, [normalizedActivities, reload, runningCalls]);

  useEffect(() => {
    if (settledMutation === undefined || settledMutation === consumedSettledMutation) return;
    // History replayed after a reload or a Session switch is not a fresh Agent write.
    if (settledMutationTurn === undefined || !liveTurns.current.has(settledMutationTurn)) {
      actions.setSettledMutation(settledMutation);
      return;
    }
    // The signal carries an absolute path, so creativeRelativePath cannot resolve it until the
    // workspace (and its cwd) has loaded. Consuming the signal first would burn it: the effect
    // re-runs when cwd arrives, but the guard above then short-circuits and the agent's file is
    // never selected. Wait for cwd instead of dropping the follow.
    if (workspace?.cwd === undefined) return;
    actions.setSettledMutation(settledMutation);
    const path = creativeRelativePath(settledMutation.slice(settledMutation.indexOf("\0") + 1), workspace.cwd);
    if (path !== undefined) followAgentPath(path);
    reload();
  }, [actions, consumedSettledMutation, followAgentPath, reload, settledMutation, settledMutationTurn, workspace?.cwd]);

  useEffect(() => {
    if (selected === undefined) return;
    for (const button of navRef.current?.querySelectorAll<HTMLButtonElement>("button[data-file-path]") ?? []) {
      if (button.dataset.filePath === selected) {
        button.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }, [selected]);

  useEffect(() => {
    if (!open || normalizedActivities.length > 0 || workspace === undefined) return;
    const sessionSurface = surfaceRef.current?.parentElement;
    if (sessionSurface === undefined || sessionSurface === null) return;
    const knownPaths = new Set(workspace.files.map((file) => file.path));
    const followOfficialFileLink = (event: MouseEvent): void => {
      const origin = event.target;
      if (!(origin instanceof Element)) return;
      const control = origin.closest<HTMLElement>("button, a");
      if (control === null || control.closest(".oh-story-split-surface") !== null) return;
      const candidates = [control.title, control.getAttribute("aria-label"), control.textContent];
      for (const candidate of candidates) {
        const path = creativeRelativePath(candidate?.trim().replace(/^(?:Open|打开)\s+/u, ""), workspace.cwd);
        if (path === undefined || !knownPaths.has(path)) continue;
        event.preventDefault();
        event.stopPropagation();
        revealPath(path);
        if (workbenchModeForPath(path) === "drama") { actions.setDramaPane("documents"); if (compactLayout) actions.setDramaChatOpen(false); else actions.setDramaFilesOpen(true); actions.setDramaEpisode(episodeDirectoryForPath(path)); }
        break;
      }
    };
    sessionSurface.addEventListener("click", followOfficialFileLink, true);
    return () => { sessionSurface.removeEventListener("click", followOfficialFileLink, true); };
  }, [actions, compactLayout, normalizedActivities.length, open, revealPath, workspace]);

  const savePath = useCallback(async (path: string) => {
    if (saveLocks.current.has(path)) return;
    const submitted = buffersRef.current[path];
    if (submitted === undefined || submitted.missing === true || submitted.content === submitted.saved) return;
    saveLocks.current.add(path);
    setBuffers((current) => {
      const existing = current[path];
      return existing === undefined ? current : { ...current, [path]: { ...existing, saving: true, error: undefined } };
    });
    try {
      const file = await json<FilePayload>(await fetch(endpoint("file", sessionId, path), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: submitted.content, baseVersion: submitted.version })
      }));
      rememberEditorPosition();
      setBuffers((current) => {
        const latest = current[path];
        if (latest === undefined) return current;
        const unchanged = latest.content === submitted.content;
        return {
          ...current,
          [path]: {
            content: unchanged ? file.content : latest.content,
            saved: file.content,
            source: unchanged ? "disk" : "human",
            version: file.version,
            saving: false
          }
        };
      });
      if (savedNoticeTimer.current !== undefined) globalThis.clearTimeout(savedNoticeTimer.current);
      setSavedPathNotice(path);
      savedNoticeTimer.current = globalThis.setTimeout(() => {
        setSavedPathNotice((current) => current === path ? undefined : current);
      }, 1800);
      reload();
    } catch (reason) {
      if (reason instanceof WorkspaceRequestError && reason.code === "oh-story/stale-version") {
        try {
          const theirs = await json<FilePayload>(await fetch(endpoint("file", sessionId, path)));
          setBuffers((current) => {
            const latest = current[path];
            if (latest === undefined) return current;
            return {
              ...current,
              [path]: {
                ...latest,
                saving: false,
                conflict: {
                  message: conflictMessage(path),
                  theirs: theirs.content,
                  theirsVersion: theirs.version
                }
              }
            };
          });
        } catch (refreshError) {
          setBuffers((current) => {
            const existing = current[path];
            return existing === undefined ? current : {
              ...current,
              [path]: { ...existing, saving: false, error: SAVE_FAILED_MESSAGE, errorDetail: refreshError instanceof Error ? refreshError.message : String(refreshError) }
            };
          });
        }
      } else {
        setBuffers((current) => {
          const existing = current[path];
          return existing === undefined ? current : {
            ...current,
            [path]: { ...existing, saving: false, error: SAVE_FAILED_MESSAGE, errorDetail: reason instanceof Error ? reason.message : String(reason) }
          };
        });
      }
    } finally {
      saveLocks.current.delete(path);
    }
  }, [reload, rememberEditorPosition, sessionId]);

  useEffect(() => {
    if (!open) return;
    const saveShortcut = (event: KeyboardEvent): void => {
      if (event.defaultPrevented) return;
      if (!(event.metaKey || event.ctrlKey) || event.key.toLocaleLowerCase() !== "s") return;
      if (insideComposer(event.target)) return;
      if ((workbench === "video" && videoTab !== "docs") || (workbench === "game" && (gameTab !== "design" || activeGame?.id === undefined))) return;
      if ((workbench === "story" || workbench === "drama") && (dramaCanvasActive || editorMode === "production")) return;
      if (selected === undefined) return;
      const activeBuffer = buffersRef.current[selected];
      if (activeBuffer === undefined || activeBuffer.missing === true || activeBuffer.content === activeBuffer.saved) return;
      event.preventDefault();
      void savePath(selected);
    };
    globalThis.addEventListener("keydown", saveShortcut);
    return () => { globalThis.removeEventListener("keydown", saveShortcut); };
  }, [activeGame?.id, dramaCanvasActive, editorMode, gameTab, open, savePath, selected, videoTab, workbench]);

  const groups = useMemo(() => {
    const value = new Map<string, WorkspaceFile[]>();
    const all = [...(workspace?.files ?? [])].filter((file) => workbenchModeForPath(file.path) === workbench);
    const seen = new Set(all.map((file) => file.path));
    if (activityPath !== undefined && workbenchModeForPath(activityPath) === workbench && !seen.has(activityPath)) {
      all.push({ path: activityPath, bytes: 0, version: "", kind: "text" });
      seen.add(activityPath);
    }
    for (const [path, entry] of Object.entries(buffers)) {
      if (entry.missing === true && workbenchModeForPath(path) === workbench && !seen.has(path)) {
        all.push({ path, bytes: entry.content.length, version: entry.version, kind: "text" });
        seen.add(path);
      }
    }
    all.sort((left, right) => left.path.localeCompare(right.path, "zh-Hans-CN"));
    for (const file of all) {
      const directory = groupForPath(file.path);
      const files = value.get(directory) ?? [];
      files.push(file);
      value.set(directory, files);
    }
    const order = GROUP_ORDER[workbench];
    const groupRank = (name: string): number => {
      if (workbench === "story") {
        const idx = order.indexOf(name);
        if (idx >= 0 && !STORY_AUXILIARY_GROUPS.has(name)) return idx;
        // Place multi-book `{书名}/` folders right after core story groups and ahead of auxiliary folders.
        if (idx < 0) return 5;
        return idx + 1;
      }
      const idx = order.indexOf(name);
      return idx < 0 ? order.length : idx;
    };
    return [...value.entries()].sort(([left], [right]) => (
      groupRank(left) - groupRank(right) || left.localeCompare(right, "zh-Hans-CN")
    ));
  }, [activityPath, buffers, workbench, workspace]);
  const groupTrees = useMemo(() => new Map(groups.map(([directory, files]) => [directory, buildFileTree(files, directory)])), [groups]);

  useEffect(() => {
    const drama = workbench === "drama";
    if (!compactLayout || !(drama ? dramaFilesOpen && !dramaChatOpen : workbench === "story" && storyFilesOpen)) return;
    const close = drama ? actions.setDramaFilesOpen : actions.setStoryFilesOpen;
    const toggle = drama ? ".oh-drama-files-toggle" : ".oh-story-files-toggle";
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      close(false);
      globalThis.requestAnimationFrame(() => {
        surfaceRef.current?.querySelector<HTMLButtonElement>(toggle)?.focus();
      });
    };
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".oh-story-tree") !== null || target.closest(toggle) !== null) return;
      close(false);
    };
    globalThis.addEventListener("keydown", onKeyDown);
    globalThis.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      globalThis.removeEventListener("keydown", onKeyDown);
      globalThis.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, [actions, compactLayout, dramaChatOpen, dramaFilesOpen, storyFilesOpen, workbench]);

  const selectWorkbench = (next: WorkbenchMode): void => {
    if (!workbenchModes.includes(next)) return;
    const focused = surfaceRef.current?.ownerDocument.activeElement;
    followWorkbenchTabFocus.current = focused?.closest("[data-oh-story-mode-tabs]") != null;
    initialWorkbenchFor.current = workspace?.cwd;
    if (next !== workbench) {
      rememberEditorPosition();
      setEditorMode("preview");
    }
    setWorkbench(next);
    if (next === "game" || next === "video") {
      if ((next === "game" && gameTab === "preview") || (next === "video" && videoTab === "preview")) {
        setSelected(undefined);
      }
      return;
    }
    const preferred = workspace === undefined ? undefined : preferredWorkbenchFile(workspace.files, next);
    // The episode picker survives the trip to another workbench, so 文稿 must reopen that episode.
    const target = next === "drama" ? episodeDocumentToReveal(workspace?.files ?? [], dramaEpisode, preferred) ?? preferred : preferred;
    if (target === undefined) setSelected(undefined);
    else revealPath(target);
  };
  const changeWorkbenchModes = (modes: readonly WorkbenchMode[]): void => {
    runtime.workbenchModes.set(workspace?.cwd, modes);
    const next = resolveVisibleWorkbench(workbench, modes);
    if (next !== workbench) selectWorkbench(next);
  };
  const closeWorkbenchSettings = (): void => {
    setSettingsOpen(false);
    globalThis.requestAnimationFrame(() => {
      const buttons = surfaceRef.current?.querySelectorAll<HTMLButtonElement>(".oh-workbench-settings-toggle");
      Array.from(buttons ?? []).find((button) => button.getClientRects().length > 0)?.focus();
    });
  };
  const selectEditorMode = (next: WorkbenchMemory["editorMode"]): void => {
    if (next === "preview") rememberEditorPosition();
    if (workbench === "drama") actions.setDramaPane(next === "production" ? "canvas" : "documents");
    setEditorMode(next);
  };
  /** 文稿 follows the episode picker. Unsaved edits stay in their own file's buffer. */
  const revealEpisodeDocument = (directory: string | undefined): void => {
    const path = episodeDocumentToReveal(workspace?.files ?? [], directory, selected);
    if (path !== undefined) revealPath(path);
  };
  const selectDramaEpisode = (directory: string): void => {
    actions.setDramaEpisode(directory);
    if (dramaPane === "documents") revealEpisodeDocument(directory);
  };
  const toggleDramaFiles = (): void => {
    actions.setDramaFilesOpen(dramaChatCovers || !dramaFilesOpen);
    if (compactLayout) actions.setDramaChatOpen(false);
  };
  const selectDramaPane = (pane: WorkbenchMemory["dramaPane"]): void => {
    if (compactLayout) actions.setDramaChatOpen(false);
    if (pane === "canvas") {
      rememberEditorPosition();
      if (dramaPane === "canvas" && !dramaChatCovers) setProductionSection("overview");
      actions.setDramaPane("canvas");
      actions.setDramaFilesOpen(false);
    } else {
      if (dramaPane !== "documents") revealEpisodeDocument(episodeDirectory);
      actions.setDramaPane("documents");
      actions.setDramaFilesOpen(!compactLayout);
      if (editorMode === "production") setEditorMode("preview");
    }
  };
  const navigateProductionTarget = (target: DramaDocumentTarget): void => {
    actions.setDramaPane("documents");
    actions.setDramaFilesOpen(!compactLayout);
    const content = buffersRef.current[target.path]?.content ?? "";
    const before = content.slice(0, target.offset);
    const approximateScrollTop = Math.max(0, before.split(/\r?\n/u).length * 28 - 96);
    editorPositions.current.set(target.path, { ratio: 0, scrollTop: approximateScrollTop, selectionStart: target.offset, selectionEnd: target.offset });
    modeSelection.current = target.path;
    revealPath(target.path);
    setEditorMode("source");
  };
  const openDramaDocument = (path: string): void => {
    if (workbenchModeForPath(path) === "drama") {
      actions.setDramaPane("documents");
      if (compactLayout) actions.setDramaFilesOpen(false);
      actions.setDramaEpisode(episodeDirectoryForPath(path) ?? episodeDirectory);
      if (editorMode === "production") setEditorMode("preview");
    } else if (workbench === "story") {
      actions.setStoryFilesOpen(false);
    }
    revealPath(path);
  };
  const focusContextInChat = (prompt?: string): void => {
    globalThis.setTimeout(() => {
      const applied = focusProductionChat(prompt);
      if (prompt !== undefined) { setManualChatContext(applied ? undefined : prompt); setContextCopyStatus(undefined); }
    }, 0);
  };
  const continueStoryInChat = (prompt: string): void => {
    actions.setStoryChatOpen(true);
    actions.setStoryPane("chat");
    focusContextInChat(prompt);
  };
  const continueDramaInChat = (targetId?: string, customPrompt?: string): void => {
    actions.setDramaChatOpen(true);
    if (customPrompt !== undefined) {
      focusContextInChat(customPrompt);
      return;
    }
    let title: string | undefined;
    if (targetId !== undefined && episodeProduction !== undefined) {
      const resolved = targetDisplayName(episodeProduction, targetId, episodeDocuments);
      title = resolved !== targetId || episodeProduction.targets.has(targetId) ? resolved : undefined;
    }
    const prompt = title === undefined
      ? episodeDirectory === undefined ? "我想先讨论这部短剧的第一集，从故事和角色开始。" : undefined
      : `我想继续调整 ${episodeDirectory?.split("/").at(-1) ?? "本集"} 的「${title}」。请先和我讨论思路，不生成任何素材。`;
    focusContextInChat(prompt);
  };
  const continueGameInChat = (prompt: string): void => {
    actions.setGameChatOpen(true);
    setGamePane("chat");
    focusContextInChat(prompt);
  };
  const continueVideoInChat = (prompt: string): void => {
    actions.setVideoChatOpen(true);
    setVideoPane("chat");
    focusContextInChat(prompt);
  };
  // The Chat button is wide-layout only; 制作/对话 owns the pane below 720px.
  const setVideoChatVisible = (visible: boolean): void => {
    actions.setVideoChatOpen(visible);
    if (!visible) setVideoPane("studio");
  };
  const setGameChatVisible = (visible: boolean): void => {
    actions.setGameChatOpen(visible);
    if (!visible) setGamePane("studio");
  };
  const resolveConflict = (keepLocal: boolean): void => {
    if (selected === undefined || conflict?.theirs === undefined || conflict.theirsVersion === undefined) return;
    const theirs = conflict.theirs;
    const theirsVersion = conflict.theirsVersion;
    setBuffers((current) => {
      const existing = current[selected];
      if (existing === undefined) return current;
      return {
        ...current,
        [selected]: keepLocal
          ? { ...existing, saved: theirs, version: theirsVersion, source: "human", conflict: undefined }
          : { content: theirs, saved: theirs, source: "disk", version: theirsVersion }
      };
    });
  };
  const refreshCreative = (): void => {
    // Most refreshes settle within a frame or two; keep the icon turning long enough to be seen.
    globalThis.clearTimeout(refreshTimer.current);
    setRefreshStarted(true);
    refreshTimer.current = globalThis.setTimeout(() => { setRefreshStarted(false); }, 700);
    setCreativeLoadAttempt((current) => current + 1);
    setEpisodeLoadAttempt((current) => current + 1);
    if (selected !== undefined) retryReadFile(selected);
    reload();
  };
  const gameEditor: GameDocumentEditor = {
    selected, buffers, mode: editorMode, textareaRef, errors: fileReadErrors,
    onSelect: revealPath, onMode: setEditorMode, onSave: savePath, onConflict: resolveConflict,
    onEdit: (path, content) => { setBuffers((current) => {
      const existing = current[path];
      return existing === undefined ? current : { ...current, [path]: { ...existing, content, source: "human" } };
    }); },
    onDiscard: (path) => { setBuffers((current) => { const next = { ...current }; delete next[path]; return next; }); setSelected(undefined); },
    onRememberPosition: rememberEditorPosition, onRetry: refreshCreative
  };
  const dispatchDramaPrompt = async (prompt: string): Promise<void> => {
    actions.setDramaChatOpen(true);
    await sendProductionPrompt(prompt);
  };
  const episodeDocumentsPending = episodeReadPaths.some((path) => buffers[path] === undefined && !activityPaths.has(path));
  const dramaProductionView = episodeProduction === undefined ? undefined : <WorkbenchErrorBoundary key={episodeDirectory ?? "drama"} label="短剧生产视图">
    {episodeDocumentsPending
      ? episodeLoadFailure !== undefined && episodeLoadFailure.episode === episodeDirectory
        ? <div className="oh-story-empty" role="alert">暂时无法读取本集文稿：{episodeLoadFailure.message}<button type="button" onClick={() => { setEpisodeLoadAttempt((current) => current + 1); }}>重新读取</button></div>
        : <div className="oh-story-empty oh-loading-state" role="status">正在整理本集概况…</div>
      : <DramaProductionView
        sessionId={sessionId}
        production={episodeProduction}
        documents={episodeDocuments}
        sessionRunning={sessionRunning}
        queue={productionQueue}
        section={productionSection}
        selectedId={productionSelectedId}
        jobs={productionJobs}
        versions={productionVersions}
        libraryVersions={productionLibrary}
        selections={productionSelections}
        manualReferences={productionReferences}
        sequence={productionSequence}
        canvas={productionCanvas}
        viewport={productionViewport}
        onSectionChange={setProductionSection}
        onSelect={setProductionSelectedId}
        onNavigate={navigateProductionTarget}
        onJobsChange={setProductionJobs}
        onSelectionsChange={setProductionSelections}
        onManualReferencesChange={setProductionReferences}
        onOpenMedia={openDramaDocument}
        onSequenceChange={setProductionSequence}
        onCanvasChange={setProductionCanvas}
        onViewportChange={setProductionViewport}
        onContinueInChat={continueDramaInChat}
        onDispatchPrompt={dispatchDramaPrompt}
        onCancelTurn={cancelProduction}
        onRemoveQueued={removeQueuedProduction}
        onRefresh={refreshCreative}
      />}
  </WorkbenchErrorBoundary>;
  const selectedLabel = selected ?? `在当前工作区中选择${workbenchLabel(workbench)}文件`;
  const selectedBasename = selected === undefined ? selectedLabel : displayFileName(selected.split("/").at(-1) ?? selected);
  const selectedDirname = selected !== undefined && selected.includes("/") ? selected.slice(0, selected.lastIndexOf("/") + 1) : undefined;
  const selectedGroup = selected === undefined ? undefined : groupForPath(selected);
  const storyWordCount = workbench === "story" && markdown && editorReady ? countCreativeWords(buffer.content) : undefined;
  const chapterNav = useMemo(
    () => workbench === "story" ? adjacentStoryChapters(workspace?.files ?? [], selected) : {},
    [selected, workbench, workspace?.files]
  );
  const hasChapterNav = workbench === "story" && (chapterNav.prev !== undefined || chapterNav.next !== undefined);
  const justSavedSelected = !dirty && !saving && savedPathNotice !== undefined && savedPathNotice === selected;
  const toggleGroup = useStableCallback((key: string, open: boolean): void => {
    setExpanded((current) => ({ ...current, [key]: open }));
  });
  const selectTreeFile = useStableCallback((path: string): void => { openDramaDocument(path); });

  if (!open) {
    // Without creative work there is nothing to reveal, so the plugin leaves the
    // official conversation exactly as DSH renders it. A failed workspace request
    // still offers the way in, because that error is only readable inside the workbench.
    if (!creativeProject && error === undefined) {
      return null;
    }
    return <div ref={surfaceRef} className="oh-story-split-surface" data-open="false">
      <button className="oh-story-launcher" type="button" title={error ?? "打开创作工作台"} aria-label="打开创作工作台" onClick={() => { applyWorkbenchPreference("open"); }}>
        <ZenStoryMark size={15} /><b>创作工作台</b>
      </button>
    </div>;
  }

  const compactPane = workbench === "game" ? gamePane : workbench === "video" ? videoPane : storyPane;
  const selectCompactPane = (pane: "studio" | "chat"): void => {
    if (workbench === "game") { setGamePane(pane); if (pane === "chat") actions.setGameChatOpen(true); }
    else if (workbench === "video") { setVideoPane(pane); if (pane === "chat") actions.setVideoChatOpen(true); }
    else { actions.setStoryPane(pane); if (pane === "chat") { actions.setStoryChatOpen(true); actions.setStoryFilesOpen(false); } }
  };
  const chatOpen = { story: storyChatOpen, drama: dramaChatOpen, game: gameChatOpen, video: videoChatOpen }[workbench];
  const chatVisible = chatOpen && (!compactLayout || workbench === "drama" || compactPane === "chat");
  const hasFiles = groups.length > 0;
  const storyEmpty = workbench === "story" && !hasFiles;
  const dramaDirectoryOpen = dramaFilesOpen && !dramaChatCovers;
  const dramaEmpty = <div className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true"><ClapperIcon size={22} /></span>
    <h2>从第一集开始创作</h2>
    <p>聊聊想拍的故事，人物、分镜和成片会在这里展开。</p>
    <button type="button" className="oh-story-create-primary" onClick={() => { continueDramaInChat(); }}>和 AI 讨论第一集</button>
  </div>;
  const storyDirectoryOpen = compactLayout ? storyFilesOpen : !storySidebarCollapsed;
  const toggleStoryDirectory = (): void => {
    if (compactLayout) actions.setStoryFilesOpen(!storyFilesOpen);
    else actions.setStorySidebarCollapsed(!storySidebarCollapsed);
  };

  return <div ref={surfaceRef} className="oh-story-split-surface" data-open="true" data-refreshing={refreshStarted || undefined} data-workbench={workbench} data-empty-story={storyEmpty ? "true" : undefined} data-drama-pane={dramaPane} data-drama-files={dramaFilesOpen ? "open" : "closed"} data-drama-chat={dramaChatOpen ? "open" : "closed"} data-story-chat={storyChatOpen ? "open" : "closed"} data-story-files={storyFilesOpen ? "open" : "closed"} data-story-sidebar={storySidebarCollapsed ? "collapsed" : "open"}>
    <SkillShadowBanner key={sessionId} report={skillShadows} />
    {settingsOpen && <WorkbenchSettingsPanel modes={workbenchModes} onChange={changeWorkbenchModes} onClose={closeWorkbenchSettings} />}
    {manualChatContext !== undefined && chatVisible && <div className="oh-story-context-anchor"><aside className="oh-story-context-fallback" aria-live="polite" aria-label="带到 Chat 的讨论内容">
      <header><strong>讨论内容已保留</strong><button type="button" className="oh-workbench-icon-btn" aria-label="关闭讨论内容" title="关闭" onClick={() => { setManualChatContext(undefined); }}><CloseIcon size={14} /></button></header>
      <p>{contextCopyStatus === "failed" ? "没能自动复制，请选中下面的内容手动复制。" : contextCopyStatus === "copied" ? "已复制，贴进输入框就能继续讨论。" : "这段讨论没有自动填入，可以复制后贴进去。"}</p>
      <blockquote data-full={contextCopyStatus === "failed" || undefined}>{manualChatContext}</blockquote>
      <button type="button" aria-label="复制讨论内容" onClick={() => { void navigator.clipboard.writeText(manualChatContext).then(() => { setContextCopyStatus("copied"); }).catch(() => { setContextCopyStatus("failed"); }); }}>{contextCopyStatus === "copied" ? "已复制" : "复制"}</button>
    </aside></div>}
    {/* A pair of pressed-state toggles, not tabs: the conversation pane is DSH's Chat, which the
        plugin neither owns nor relabels, so it cannot be a tabpanel of a plugin tablist. */}
    {(workbench === "game" || workbench === "video" || workbench === "story") && <div className="oh-game-mobile-switcher" role="group" aria-label={workbench === "game" ? "窄屏游戏工作台" : workbench === "video" ? "窄屏视频工作台" : "窄屏小说工作台"}>
      {(["studio", "chat"] as const).map((pane) => <button
        type="button"
        key={pane}
        aria-controls={pane === "chat" ? undefined : workbench === "game" ? compactStudioId : workbench === "video" ? compactVideoStudioId : compactStoryId}
        aria-pressed={compactPane === pane}
        onClick={() => { selectCompactPane(pane); }}
      >{pane === "studio" ? (workbench === "story" ? "文稿" : "制作") : "对话"}</button>)}
    </div>}
    {workbench === "game" && workspace === undefined && <main id={compactStudioId} className="oh-game-studio"><div className={`oh-game-design-empty${error === undefined ? " oh-loading-state" : ""}`}>{error ?? "正在连接游戏工作台…"}</div></main>}
    {workspace !== undefined && gameStudioMounted && <WorkbenchErrorBoundary label="游戏工作台" onCollapse={() => { applyWorkbenchPreference("closed"); }}><GameStudio
          workspace={workspace}
          workspaceError={error}
          building={gameBuilding}
          gameTab={gameTab}
          gameProjectId={gameProjectId}
          hidden={workbench !== "game"}
          onGameTab={(tab) => { setGameTab(tab); setGamePane("studio"); }}
          onGameProject={setGameProjectId}
          paneId={compactStudioId}
          onWorkbench={selectWorkbench}
          workbenchModes={workbenchModes}
          onWorkbenchSettings={() => { setSettingsOpen(true); }}
          onCollapse={() => { applyWorkbenchPreference("closed"); }}
          onRefresh={refreshCreative}
          fileReadError={selectedReadError}
          onRetryRead={() => { if (selected !== undefined) retryReadFile(selected); }}
          resolveImageSrc={resolveImageSrc}
          justSaved={justSavedSelected}
          editor={gameEditor}
          chatOpen={gameChatOpen}
          onChatOpen={setGameChatVisible}
          onContinueInChat={continueGameInChat}
        /></WorkbenchErrorBoundary>}
    {workbench === "video" && workspace === undefined && <main id={compactVideoStudioId} className="oh-video-studio"><div className={`oh-video-preview-empty${error === undefined ? " oh-loading-state" : ""}`}>{error ?? "正在连接视频工作台…"}</div></main>}
    {workspace !== undefined && videoStudioMounted && <WorkbenchErrorBoundary label="视频工作台" onCollapse={() => { applyWorkbenchPreference("closed"); }}><VideoStudio
          sessionId={sessionId}
          projects={workspace.videos}
          files={workspace.files}
          editor={gameEditor}
          chatOpen={videoChatOpen}
          onChatOpen={setVideoChatVisible}
          onContinueInChat={continueVideoInChat}
          canvasByProject={videoCanvasByProject}
          onCanvasChange={(id, value) => { actions.setVideoCanvas((current) => ({ ...current, [id]: value })); }}
          running={videoBuilding}
          projectId={videoProjectId}
          tab={videoTab}
          hidden={workbench !== "video"}
          paneId={compactVideoStudioId}
          onProject={setVideoProjectId}
          onTab={setVideoTab}
          onWorkbench={selectWorkbench}
          workbenchModes={workbenchModes}
          onWorkbenchSettings={() => { setSettingsOpen(true); }}
          onCollapse={() => { applyWorkbenchPreference("closed"); }}
          onRefresh={refreshCreative}
          onCreateProject={() => { setVideoProjectId(""); continueVideoInChat("我想新建一个视频解说项目，请先帮我确认目标画幅比例（3:4 / 9:16 / 16:9）、构图方式（cover / contain）与原片路径。"); }}
          fileReadError={selectedReadError}
          onRetryRead={() => { if (selected !== undefined) retryReadFile(selected); }}
          workspaceError={error}
          truncated={workspace.truncated}
          resolveImageSrc={resolveImageSrc}
          justSaved={justSavedSelected}
        /></WorkbenchErrorBoundary>}
    {workbench !== "game" && workbench !== "video" && <>
    {workbench === "drama" && <header className="oh-drama-workspace-toolbar">
      <div className="oh-drama-workspace-brand"><WorkbenchModeTabs className="oh-story-mode-tabs" current={workbench} modes={workbenchModes} onSelect={selectWorkbench} /><WorkbenchSettingsButton onClick={() => { setSettingsOpen(true); }} /></div>
      {dramaEpisodes.length > 0 && <div className="oh-drama-episode-picker"><WorkbenchSelect ariaLabel="选择短剧剧集" value={episodeDirectory ?? ""} options={dramaEpisodes.map((directory) => ({ value: directory, label: directory.split("/").at(-1) ?? directory }))} onChange={selectDramaEpisode} /></div>}
      {hasFiles && <div className="oh-drama-workspace-views" role="tablist" aria-label="短剧工作区">{(["canvas", "documents"] as const).map((pane) => <button type="button" role="tab" key={pane} aria-selected={dramaPane === pane && !dramaChatCovers} tabIndex={dramaPane === pane ? 0 : -1} onKeyDown={(event) => { handleTabKey(event, ["canvas", "documents"] as const, dramaPane, selectDramaPane); }} onClick={() => { selectDramaPane(pane); }}>{pane === "canvas" ? "制作" : "文稿"}</button>)}</div>}
      <div className="oh-drama-workspace-actions">{(hasFiles || dramaDirectoryOpen) && <button type="button" className="oh-drama-files-toggle" aria-label={dramaDirectoryOpen ? "收起项目文稿" : "展开项目文稿"} title={dramaDirectoryOpen ? "收起目录" : "展开目录"} aria-expanded={dramaDirectoryOpen} onClick={toggleDramaFiles}><SidebarIcon size={15} /><span>目录</span></button>}<button type="button" className="oh-drama-chat-toggle" aria-label={dramaChatOpen ? "收起原生 Chat" : "展开原生 Chat"} title={dramaChatOpen ? "收起对话栏" : "展开对话栏"} aria-expanded={dramaChatOpen} onClick={() => { actions.setDramaChatOpen(!dramaChatOpen); }}><PanelRightIcon size={15} /><span>对话</span></button><button type="button" className="oh-workbench-icon-btn" aria-label="刷新项目文件" title="刷新项目文件" onClick={refreshCreative}><RefreshIcon /></button><button type="button" className="oh-workbench-icon-btn" aria-label="收起创作工作台" title="收起创作工作台" onClick={() => { applyWorkbenchPreference("closed"); }}><CloseIcon /></button></div>
    </header>}
    {workbench === "story" && <header className="oh-story-workspace-toolbar">
      <div className="oh-story-workspace-brand"><WorkbenchModeTabs className="oh-story-mode-tabs" current={workbench} modes={workbenchModes} onSelect={selectWorkbench} /><WorkbenchSettingsButton onClick={() => { setSettingsOpen(true); }} /></div>
      <div className="oh-story-workspace-meta">{storyWordCount !== undefined && <span className="oh-story-workspace-words">{storyWordCount.toLocaleString("zh-Hans-CN")} 字</span>}</div>
      <div className="oh-story-workspace-actions">
        {hasFiles && <button type="button" className="oh-story-files-toggle" aria-label={storyDirectoryOpen ? "收起项目目录" : "展开项目目录"} title={storyDirectoryOpen ? "收起目录" : "展开目录"} aria-expanded={storyDirectoryOpen} onClick={toggleStoryDirectory}><SidebarIcon size={15} /><span>目录</span></button>}
        <button type="button" className="oh-story-chat-toggle" aria-label={storyChatOpen ? "收起原生 Chat" : "展开原生 Chat"} title={storyChatOpen ? "收起对话栏" : "展开对话栏"} aria-expanded={storyChatOpen} onClick={() => { const next = !storyChatOpen; actions.setStoryChatOpen(next); if (!next) actions.setStoryPane("studio"); }}><PanelRightIcon size={15} /><span>对话</span></button>
        <button type="button" className="oh-workbench-icon-btn" aria-label="刷新项目文件" title="刷新" onClick={refreshCreative}><RefreshIcon /></button>
        <button type="button" className="oh-workbench-icon-btn oh-workbench-collapse" aria-label="收起创作工作台" title="收起创作工作台" onClick={() => { applyWorkbenchPreference("closed"); }}><CloseIcon /></button>
      </div>
    </header>}
    <aside className="oh-story-tree" hidden={storyEmpty} aria-hidden={(workbench === "drama" && !dramaDirectoryOpen) || (workbench === "story" && (storyEmpty || !storyDirectoryOpen)) || undefined}>
      {error !== undefined && <div className="oh-story-error" role="alert"><span>{error}</span><button type="button" onClick={refreshCreative}>重试</button></div>}
      {workspace?.metadataErrors.map((message) => <div className="oh-story-warning" key={message}>{message}</div>)}
      <nav ref={navRef} aria-label={workbench === "story" ? "小说项目文件" : "短剧项目文件"}>
        {groups.map(([directory, files]) => {
          const groupOpen = selectedGroup === directory || expanded[directory] === true;
          return <details className="oh-story-file-group" key={directory} open={groupOpen} onToggle={(event) => { toggleGroup(directory, event.currentTarget.open); }}>
            <summary>{directory}<span>{files.length}</span></summary>
            <FileTreeNodes
              nodes={groupTrees.get(directory) ?? EMPTY_FILE_TREE}
              depth={1}
              expanded={expanded}
              selected={selected}
              activityPath={activityPath}
              dirtyPaths={dirtyPaths}
              missingPaths={missingPaths}
              onToggle={toggleGroup}
              onSelect={selectTreeFile}
            />
          </details>;
        })}
      </nav>
    </aside>
    <main
      id={workbench === "story" ? compactStoryId : undefined}
      className="oh-story-editor"
      data-drama-canvas={dramaCanvasActive || undefined}
    >
      <header hidden={dramaCanvasActive || selected === undefined}>
        <span className="oh-story-editor-path" title={selected}>
          <span>{selectedDirname !== undefined && <em>{selectedDirname}</em>}<b>{selectedBasename}</b></span>
          <strong>{selectedBasename}</strong>
        </span>
        <div className="oh-story-editor-actions">
          {justSavedSelected && <span className="oh-story-saved-pill" role="status"><CheckIcon size={13} />已保存</span>}
          {(dirty || saving) && selected !== undefined && buffer?.missing !== true && <button className="oh-story-save" data-dirty={dirty || undefined} title="保存（⌘S / Ctrl+S）" type="button" disabled={saving} onClick={() => { void savePath(selected); }}>
            {saving ? "保存中…" : "保存"}
          </button>}
          {(previewable || showInlineProductionTab) && !selectedMedia && buffer?.missing !== true && <div className="oh-story-editor-tabs" role="tablist" aria-label={showInlineProductionTab ? "短剧文档查看方式" : markdown ? "Markdown 查看方式" : "JSONL 查看方式"}>
            {editorModes.map((mode) => <button
              type="button"
              role="tab"
              key={mode}
              tabIndex={editorMode === mode ? 0 : -1}
              aria-selected={editorMode === mode}
              onKeyDown={(event) => { handleTabKey(event, editorModes, editorMode, selectEditorMode); }}
              onClick={() => { selectEditorMode(mode); }}
            >{mode === "preview" ? "预览" : mode === "source" ? "源码" : "生产"}</button>)}
          </div>}
        </div>
      </header>
      {((workbench === "drama" && !dramaFilesOpen) || (workbench === "story" && (storyEmpty || (compactLayout ? !storyFilesOpen : storySidebarCollapsed)))) && error !== undefined && <div className="oh-story-error" role="alert"><span>{error}</span><button type="button" onClick={refreshCreative}>重试</button></div>}
      {((workbench === "drama" && !dramaFilesOpen) || (workbench === "story" && (storyEmpty || (compactLayout ? !storyFilesOpen : storySidebarCollapsed)))) && workspace?.metadataErrors.map((message) => <div className="oh-story-warning" key={message} role="status">{message}</div>)}
      {workspace?.truncated === true && <div className="oh-story-warning oh-story-truncated-banner" role="status">工作区文件数已达上限，部分文件未列出；请清理临时目录或刷新。</div>}
      {activity !== undefined && activityPath !== undefined && activityPath === selected && <div className="oh-story-stream" data-stage={activity.stage} role="status" aria-live="polite">● {activity.stage === "running" ? `Agent 正在更新${fileActivityLabel(activityPath) ?? "文件"}` : `Agent 正在生成${fileActivityLabel(activityPath) ?? "文件"}`}</div>}
      {conflict !== undefined && <div className="oh-story-conflict" role="alert">
        <span>{conflict.message}</span>
        {conflict.theirs !== undefined && conflict.theirsVersion !== undefined && selected !== undefined && <div>
          <ConfirmButton label="载入磁盘版本" confirmLabel="确认覆盖本地草稿" onConfirm={() => { resolveConflict(false); }} />
          <button type="button" onClick={() => { resolveConflict(true); }}>保留本地草稿</button>
        </div>}
      </div>}
      {fileError !== undefined && buffer?.missing !== true && <div className="oh-story-error" role="alert" title={buffer?.errorDetail}>{fileError}</div>}
      {trackingFile && editorMode === "source" && editorReady && selected !== undefined && <div className="oh-story-warning oh-story-tracking-guard" role="note">
        <span>这份记录由 AI 写作时自动更新，一般不用手改。</span>
        <button type="button" onClick={() => { setUnlockedTracking((current) => ({ ...current, [selected]: !current[selected] })); }}>{trackingLocked ? "仍然解锁编辑" : "恢复只读"}</button>
      </div>}
      {dramaCanvasActive
        ? dramaProductionView ?? dramaEmpty
        : selected === undefined
        ? workbench === "story"
          ? <div className="oh-story-create-empty">
              <span className="oh-story-create-icon" aria-hidden="true"><BookSparkIcon size={22} /></span>
              <h2>开始一部新作品</h2>
              <p>聊聊想写的故事，大纲与正文会在这里展开。</p>
              <button type="button" className="oh-story-create-primary" onClick={() => { continueStoryInChat("我想开始写一个新故事，先聊聊题材、主角和想写的感觉。"); }}>和 AI 聊聊新故事</button>
            </div>
          : dramaEmpty
        : selectedMedia && selectedFile !== undefined
          ? <div className="oh-story-media-document">{selectedFile.mimeType?.startsWith("image/") === true
              ? <img src={endpoint("media", sessionId, selectedFile.path, selectedFile.version)} alt={selectedFile.path} />
              : selectedFile.mimeType?.startsWith("audio/") === true
                ? <audio src={endpoint("media", sessionId, selectedFile.path, selectedFile.version)} controls />
                : <video src={endpoint("media", sessionId, selectedFile.path, selectedFile.version)} controls preload="metadata" />}</div>
        : buffer === undefined
          ? selectedReadError !== undefined
            ? <div className="oh-story-empty" role="alert" title={selectedReadError}><p>这个文件暂时打不开</p><button type="button" onClick={() => { retryReadFile(selected); }}>重新读取</button></div>
            : <div className="oh-story-empty oh-loading-state" role="status">正在打开…</div>
        : buffer.missing === true
          ? <div className="oh-story-missing-draft-panel">
              <div className="oh-story-warning" role="alert">
                <span>文件已从工作区移除，本地草稿仍保留。请先复制需要的内容，再放弃草稿。</span>
                <div className="oh-story-missing-draft-actions">
                  <button type="button" onClick={() => {
                    void navigator.clipboard.writeText(buffer.content)
                      .then(() => { setMissingCopyStatus("已复制本地草稿。"); })
                      .catch(() => { setMissingCopyStatus("复制暂不可用，请在下方文本框全选复制。"); });
                  }}>复制草稿</button>
                  <ConfirmButton
                    label="放弃本地草稿"
                    confirmLabel="确认放弃"
                    onConfirm={() => {
                      setMissingCopyStatus(undefined);
                      setBuffers((current) => {
                        const next = { ...current };
                        delete next[selected];
                        return next;
                      });
                      setSelected(workspace === undefined ? undefined : preferredWorkbenchFile(workspace.files, workbench));
                    }}
                  />
                </div>
                {missingCopyStatus !== undefined && <p role="status">{missingCopyStatus}</p>}
              </div>
              <textarea className="oh-story-missing-draft" aria-label={`${selected} 本地草稿`} value={buffer.content} readOnly />
            </div>
        : editorMode === "production" && productionAvailable && episodeProduction !== undefined
          ? dramaProductionView
        : previewable && editorMode === "preview"
          ? markdown
            ? <MarkdownPreview content={buffer.content} label={selected} resolveImageSrc={resolveImageSrc} scrollRef={attachPreview} onScroll={rememberPreviewPosition} />
            : <JsonlPreview content={buffer.content} label={selected} />
          : <textarea
            ref={textareaRef}
            value={buffer.content}
            readOnly={trackingLocked}
            data-format={structured ? "structured" : "prose"}
            onBlur={rememberEditorPosition}
            onScroll={rememberEditorPosition}
            onSelect={rememberEditorPosition}
            onChange={(event) => {
              if (trackingLocked) return;
              const content = event.target.value;
              setBuffers((current) => ({
                ...current,
                [selected]: {
                  content,
                  saved: current[selected]?.saved ?? "",
                  source: "human",
                  version: current[selected]?.version ?? "",
                  conflict: current[selected]?.conflict,
                  saving: current[selected]?.saving
                }
              }));
            }}
            spellCheck={!structured}
            aria-label={selected}
          />}
      {hasChapterNav && editorReady && <nav className="oh-story-chapter-nav" aria-label="章节切换">
        <button type="button" disabled={chapterNav.prev === undefined} onClick={() => { if (chapterNav.prev !== undefined) revealPath(chapterNav.prev); }}><ArrowLeftIcon size={14} />上一章</button>
        {chapterNav.index !== undefined && chapterNav.total !== undefined && <span>第 {chapterNav.index + 1} / {chapterNav.total} 章</span>}
        <button type="button" disabled={chapterNav.next === undefined} onClick={() => { if (chapterNav.next !== undefined) revealPath(chapterNav.next); }}>下一章<ArrowRightIcon size={14} /></button>
      </nav>}
    </main>
    </>}
  </div>;
}

interface ProductionConversationFace {
  readonly sendProductionPrompt: (prompt: string) => Promise<void>;
  readonly focusProductionChat: (context?: string) => boolean;
  readonly cancelProduction: () => Promise<void>;
  readonly removeQueuedProduction: (itemId: string) => Promise<void>;
}

type WorkbenchSlotProps = PropsRuntime<"oh-story.workspace"> & PropsStore<ReturnType<typeof createWorkbenchStore>> & ProductionConversationFace;

/**
 * DSH 0.1.7's SessionProvider stopped keying its subtree by Session, so switching Sessions
 * would carry one Session's selection, drafts and dedup guards into the next. Keep the
 * one-mount-per-Session contract the workbench was written against.
 */
function CreativeSplitBridge(props: WorkbenchSlotProps) {
  return <WorkbenchErrorBoundary label="创作工作台"><SessionWorkbenchMemory key={props.sessionId} {...props} /></WorkbenchErrorBoundary>;
}

/** Restore this Session's workbench memory into a fresh Store before anything reads it. */
function SessionWorkbenchMemory(props: WorkbenchSlotProps) {
  const { sessionId, useStore, actions } = props;
  const memory = useWorkbenchMemoryCache();
  const hydrated = useStore((state) => state.hydrated);
  // Nothing renders from a fresh instance: its initial state would be mirrored over the saved
  // copy, and the workbench's own effects would act on an empty selection.
  useLayoutEffect(() => {
    if (!hydrated) actions.restore(memory.get(sessionId));
  }, [actions, hydrated, memory, sessionId]);
  return hydrated ? <>
    <WorkbenchMemoryMirror sessionId={sessionId} useStore={useStore} />
    <SessionWorkbenchBridge {...props} />
  </> : null;
}

/** Keeps the page-lifetime copy current without re-rendering the workbench on every edit. */
function WorkbenchMemoryMirror({ sessionId, useStore }: Pick<WorkbenchSlotProps, "sessionId" | "useStore">) {
  const cache = useWorkbenchMemoryCache();
  const memory = useStore((state) => state);
  useEffect(() => {
    cache.remember(sessionId, memory);
  }, [cache, memory, sessionId]);
  return null;
}

/** Attributes the bridge writes on DSH's scrollport while the workbench is open; all removed on close. */
const SCROLLER_LAYOUT_DATASET = [
  "ohStoryLayout", "ohStoryWorkbench", "ohStudioPane", "ohGameChat", "ohVideoChat",
  "ohDramaChat", "ohDramaFiles", "ohStoryChat", "ohStoryFiles", "ohStorySidebar", "emptyStory"
] as const;

/** Mount beside the official conversation without replacing Chat or Composer. */
function SessionWorkbenchBridge({ sessionId, useSession, useSessions, useProjection, useChat, useStore, actions, sendProductionPrompt, focusProductionChat, cancelProduction, removeQueuedProduction }: WorkbenchSlotProps) {
  const runtime = useClientRuntime();
  const marker = useRef<HTMLSpanElement>(null);
  const anchorRef = useRef<HTMLElement | null>(null);
  const [target, setTarget] = useState<HTMLElement>();
  // Narrow Chat selectors: the workbench re-renders when a file mutation, a settled write or a
  // production intent changes, not on every streamed token of an ordinary reply.
  const runningCalls = useChat(runningToolCalls, sameRunningCalls);
  const mutations = useChat((snapshot) => {
    const running = runningToolCalls(snapshot);
    const partial = streamingAssistant(snapshot.timeline);
    return { live: fileMutations(running, partial, undispatchedCalls(snapshot)), bare: fileMutations(running, partial) };
  }, (left, right) => sameFileMutations(left.live, right.live) && sameFileMutations(left.bare, right.bare));
  const settledMutation = useChat((snapshot) => latestSettledMutation(snapshot));
  const settledMutationTurn = useChat((snapshot) => latestSettledMutationTurn(snapshot));
  const liveTurn = useChat((snapshot) => openTurn(snapshot));
  const productionIntents = useChat(settledProductionIntents, sameSettledProductionIntents);
  const selectedWorkbench = useStore((memory) => memory.workbench);
  const gamePane = useStore((memory) => memory.gamePane);
  const gameChatOpen = useStore((memory) => memory.gameChatOpen);
  const videoChatOpen = useStore((memory) => memory.videoChatOpen);
  const videoPane = useStore((memory) => memory.videoPane);
  const dramaChatOpen = useStore((memory) => memory.dramaChatOpen);
  const dramaFilesOpen = useStore((memory) => memory.dramaFilesOpen);
  const storyPane = useStore((memory) => memory.storyPane);
  const storyChatOpen = useStore((memory) => memory.storyChatOpen);
  const storyFilesOpen = useStore((memory) => memory.storyFilesOpen);
  const storySidebarCollapsed = useStore((memory) => memory.storySidebarCollapsed);
  const hasMissingStoryBuffer = useStore((memory) => Object.entries(memory.buffers).some(
    ([path, entry]) => entry.missing === true && workbenchModeForPath(path) === "story"
  ));
  const sessionRunning = useSession((snapshot) => snapshot.running);
  // A Turn outside the loaded window reports `unknown`; its calls count only while the Session runs.
  const activities = sessionRunning ? mutations.live : mutations.bare;
  const inboxRows = useProjection("inbox", (inbox) => inbox?.["next-turn"]);
  const pendingSubmissions = useSession((snapshot) => snapshot.pendingSubmissions);
  const productionQueue = useMemo(() => productionQueueFromInbox(
    inboxRows,
    new Set(pendingSubmissions.filter((item) => item.placement === "transcript").map((item) => item.requestId))
  ), [inboxRows, pendingSubmissions]);
  const { workspace, error, loading: workspaceLoading, reload } = useWorkspace(sessionId, sessionRunning);
  const modesStore = runtime.workbenchModes;
  const subscribeModes = useCallback((notify: () => void) => modesStore.subscribe(workspace?.cwd, notify), [modesStore, workspace?.cwd]);
  const getModes = useCallback(() => modesStore.get(workspace?.cwd), [modesStore, workspace?.cwd]);
  const workbenchModes = useSyncExternalStore(subscribeModes, getModes);
  const workbench = resolveVisibleWorkbench(selectedWorkbench, workbenchModes);
  const storyEmpty = useMemo(() => {
    if (workbench !== "story") return false;
    if (workspace?.files.some((file) => workbenchModeForPath(file.path) === "story") === true) return false;
    if (activities.some((activity) => {
      const path = creativeRelativePath(activity.path, workspace?.cwd);
      return path !== undefined && workbenchModeForPath(path) === "story";
    })) return false;
    return !hasMissingStoryBuffer;
  }, [activities, hasMissingStoryBuffer, workbench, workspace?.cwd, workspace?.files]);
  useLayoutEffect(() => {
    if (selectedWorkbench !== workbench) actions.setWorkbench(workbench);
  }, [actions, selectedWorkbench, workbench]);
  const chosenPreference = useStore((memory) => memory.workbenchPreference);
  const creativeProject = hasCreativeProject(workspace);
  const welcomeController = runtime.welcome;
  // DSH 0.1.7 opens a fresh home straight into a blank Session in its default workspace, so
  // "no Session yet" no longer marks a first launch. A blank Session without creative work does.
  const sessionBlank = useSessions((state) => state.byId[sessionId]?.blank === true);
  useEffect(() => {
    if (sessionBlank && workspace !== undefined && !creativeProject && workspace.welcomeGuide === undefined) {
      welcomeController.ensureFallbackHostConfig();
    }
  }, [creativeProject, sessionBlank, welcomeController, workspace]);
  // The Session Store holds this Session's choice; localStorage carries the workspace's
  // last choice across restarts. Reading it here keeps the decision in the same render
  // that learns the workspace, so a collapsed workbench never flashes the layout open.
  const storedPreference = useMemo(
    () => readWorkbenchPreference(workbenchPreferenceStorage(), workspace?.cwd),
    [workspace?.cwd]
  );
  const preference = chosenPreference ?? storedPreference;
  const open = resolveWorkbenchOpen(preference, creativeProject);
  const [compactLayout, setCompactLayout] = useState(false);
  const startWelcomePrompt = useCallback((prompt: string): boolean => focusProductionChat(prompt), [focusProductionChat]);
  const heroWelcome = runtime.heroWelcome;
  useLayoutEffect(() => {
    const suppress = !sessionBlank || workspaceLoading || workspace === undefined || creativeProject || open;
    heroWelcome.set(sessionId, {
      suppress,
      workspaceWelcomeGuide: workspace?.welcomeGuide,
      focusChat: startWelcomePrompt
    });
  }, [creativeProject, heroWelcome, open, sessionBlank, sessionId, startWelcomePrompt, workspace, workspaceLoading]);
  useLayoutEffect(() => () => { heroWelcome.delete(sessionId); }, [heroWelcome, sessionId]);
  useLayoutEffect(() => {
    const doc = marker.current?.ownerDocument;
    if (doc === undefined) return;
    anchorRef.current = null;
    let bodyObserver: MutationObserver | undefined;
    let detachObserver: MutationObserver | undefined;
    // DSH renders the same conversation content inside the right sidebar's subagent chats, so
    // only this Session's main column is a valid seat (see findSessionSlot).
    const watchForDetach = (anchor: HTMLElement): void => {
      detachObserver?.disconnect();
      detachObserver = new MutationObserver(() => {
        if (anchorRef.current?.isConnected === true) return;
        detachObserver?.disconnect();
        detachObserver = undefined;
        anchorRef.current = null;
        setTarget(undefined);
        startBodyScan();
      });
      for (let parent = anchor.parentElement; parent !== null; parent = parent.parentElement) {
        detachObserver.observe(parent, { childList: true });
        if (parent === doc.body) break;
      }
    };
    const locate = (): void => {
      if (anchorRef.current?.isConnected === true) return;
      const anchor = findSessionSlot(doc, sessionId);
      if (anchor === undefined) return;
      anchorRef.current = anchor;
      bodyObserver?.disconnect();
      bodyObserver = undefined;
      setTarget((current) => current === anchor ? current : anchor);
      watchForDetach(anchor);
    };
    const startBodyScan = (): void => {
      locate();
      if (anchorRef.current?.isConnected === true) return;
      bodyObserver?.disconnect();
      bodyObserver = new MutationObserver(locate);
      bodyObserver.observe(doc.body, { childList: true, subtree: true });
    };
    startBodyScan();
    return () => {
      bodyObserver?.disconnect();
      detachObserver?.disconnect();
    };
  }, [sessionId]);
  // The plugin's stylesheets select only plugin-owned attributes; tag the DSH elements they lay out.
  useLayoutEffect(() => {
    const scroller = target?.parentElement;
    if (target === undefined || scroller === undefined || scroller === null) return;
    target.setAttribute(OWNED.sessionSlot, "");
    scroller.setAttribute(OWNED.scroller, "");
    return () => {
      target.removeAttribute(OWNED.sessionSlot);
      scroller.removeAttribute(OWNED.scroller);
    };
  }, [target]);
  useLayoutEffect(() => {
    const scroller = target?.parentElement;
    if (scroller === undefined || scroller === null) return;
    if (!open) {
      setCompactLayout(false);
      // A collapsed workbench returns the conversation to DSH untouched, so the only
      // measurement left is where that column sits: the launcher floats over its corner.
      const publishSeam = (): void => {
        const box = scroller.getBoundingClientRect();
        scroller.style.setProperty("--oh-story-seam-top", `${String(box.top)}px`);
        scroller.style.setProperty("--oh-story-seam-right", `${String(scroller.ownerDocument.documentElement.clientWidth - box.right)}px`);
      };
      publishSeam();
      const seams = new ResizeObserver(publishSeam);
      seams.observe(scroller);
      const view = scroller.ownerDocument.defaultView;
      view?.addEventListener("resize", publishSeam);
      return () => {
        seams.disconnect();
        view?.removeEventListener("resize", publishSeam);
        scroller.style.removeProperty("--oh-story-seam-top");
        scroller.style.removeProperty("--oh-story-seam-right");
      };
    }
    scroller.setAttribute(OWNED.open, "");
    const tagged = new Set<Element>();
    const tag = (element: Element | null, attribute: string): void => {
      if (element === null || element.hasAttribute(attribute)) return;
      element.setAttribute(attribute, "");
      tagged.add(element);
    };
    // The seat overlaps the Chat column here, so a reader parked at the tail has
    // to be carried across every layout pass; losing the tail does not merely
    // scroll it out of sight, it leaves the last lines behind the Composer.
    // Being parked cannot be read inside the pass — a reflow moves the tail
    // before the observer runs — and it cannot be read from scroll events alone
    // either: the Chat settles over several frames after a resize and every one
    // of those frames scrolls without the reader asking. So only a scroll the
    // reader actually drove releases the tail; reaching the bottom always
    // reclaims it.
    const parkedAtTail = (): boolean => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 8;
    let parked = parkedAtTail();
    let drivenAt = 0;
    const markDriven = (event: Event): void => {
      if (event.target instanceof Node && composerSeatOf(scroller)?.contains(event.target) === true) return;
      // A button click (for example switching the editor preview) is not a
      // scrollbar drag. Its subsequent reflow must not release the Chat tail.
      if (event.type === "pointerdown" && event.target !== scroller) return;
      drivenAt = performance.now();
    };
    const trackParked = (): void => {
      if (parkedAtTail()) parked = true;
      else if (performance.now() - drivenAt < 400) parked = false;
    };
    const publishLayout = (): void => {
      scroller.style.setProperty("--oh-story-scroll-height", `${String(scroller.clientHeight)}px`);
      const dramaToolbarHeight = scroller.querySelector(".oh-drama-workspace-toolbar")?.getBoundingClientRect().height;
      if (dramaToolbarHeight !== undefined && dramaToolbarHeight > 0) {
        scroller.style.setProperty("--oh-drama-toolbar-height", `${String(Math.ceil(dramaToolbarHeight))}px`);
      } else {
        scroller.style.removeProperty("--oh-drama-toolbar-height");
      }
      const storyToolbarHeight = scroller.querySelector(".oh-story-workspace-toolbar")?.getBoundingClientRect().height;
      if (storyToolbarHeight !== undefined && storyToolbarHeight > 0) {
        scroller.style.setProperty("--oh-story-toolbar-height", `${String(Math.ceil(storyToolbarHeight))}px`);
      } else {
        scroller.style.removeProperty("--oh-story-toolbar-height");
      }
      // Publish the seat's measured height beside DSH's own composer-height variable
      // rather than over it, so writing a variable DSH also owns can never turn into a
      // resize duel. DSH 0.1.2 grew the seat with the streaming Todo panel while
      // its variable reported the bare input height, and DSH 0.2.3-alpha.4
      // resets its variable to a registered 152px on the seat and inside the
      // transcript, so rules evaluated there read this measurement instead.
      // Publish only a real measurement: a valid 0px would override every CSS fallback.
      const seat = composerSeatOf(scroller);
      tag(seat, OWNED.composer);
      const seatHeight = seat?.getBoundingClientRect().height ?? 0;
      if (seatHeight > 0) scroller.style.setProperty("--oh-story-composer-height", `${String(seatHeight)}px`);
      else scroller.style.removeProperty("--oh-story-composer-height");
      scroller.dataset.ohStoryWorkbench = workbench;
      scroller.dataset.ohGameChat = gameChatOpen ? "open" : "closed";
      scroller.dataset.ohVideoChat = videoChatOpen ? "open" : "closed";
      scroller.dataset.ohDramaChat = dramaChatOpen ? "open" : "closed";
      scroller.dataset.ohDramaFiles = dramaFilesOpen ? "open" : "closed";
      scroller.dataset.ohStoryChat = storyChatOpen ? "open" : "closed";
      scroller.dataset.ohStoryFiles = storyFilesOpen ? "open" : "closed";
      scroller.dataset.ohStorySidebar = storySidebarCollapsed ? "collapsed" : "open";
      if (storyEmpty) scroller.dataset.emptyStory = "true";
      else delete scroller.dataset.emptyStory;
      const studioPane = workbench === "video" ? videoPane : workbench === "story" ? storyPane : gamePane;
      scroller.dataset.ohStudioPane = studioPane;
      const compactAt = workbench === "game" || workbench === "video" ? 720 : 620;
      const mediumAt = workbench === "game" || workbench === "video" ? 960 : 900;
      const layout = scroller.clientWidth < compactAt ? "compact" : scroller.clientWidth < mediumAt ? "medium" : "wide";
      if (scroller.dataset.ohStoryLayout !== layout) scroller.dataset.ohStoryLayout = layout;
      setCompactLayout((current) => current === (layout === "compact") ? current : layout === "compact");
      if (parked) scroller.scrollTop = scroller.scrollHeight - scroller.clientHeight;
    };
    const observer = new ResizeObserver(publishLayout);
    const observed = new WeakSet<Element>();
    // The official seat and Chat flow mount and remount independently of this
    // bridge. The flow is observed because a resized Chat keeps re-wrapping for
    // several frames afterwards: pinning once against the height the first frame
    // reports leaves the reader behind the Composer again once it settles.
    let flow: Element | null = null;
    const observePanes = (): void => {
      flow = topChatFlowOf(scroller);
      tag(flow, OWNED.chatFlow);
      const seat = composerSeatOf(scroller);
      tag(seat, OWNED.composer);
      const dramaToolbar = scroller.querySelector(".oh-drama-workspace-toolbar");
      const storyToolbar = scroller.querySelector(".oh-story-workspace-toolbar");
      for (const pane of [seat, flow, dramaToolbar, storyToolbar]) {
        if (pane === null || observed.has(pane)) continue;
        observed.add(pane);
        observer.observe(pane);
      }
    };
    publishLayout();
    scroller.addEventListener("scroll", trackParked, { passive: true });
    for (const driven of ["wheel", "touchmove", "pointerdown", "keydown"]) {
      scroller.addEventListener(driven, markDriven, { passive: true });
    }
    observer.observe(scroller);
    observePanes();
    const seats = new MutationObserver(() => { observePanes(); publishLayout(); });
    seats.observe(scroller, { childList: true });
    // The flow mounts below the seat's level, and streaming mutates it token by
    // token: look for it again only while the one found last is not connected.
    const panes = new MutationObserver(() => {
      if (flow?.isConnected === true) return;
      observePanes();
    });
    panes.observe(scroller, { childList: true, subtree: true });
    return () => {
      panes.disconnect();
      scroller.removeEventListener("scroll", trackParked);
      for (const driven of ["wheel", "touchmove", "pointerdown", "keydown"]) {
        scroller.removeEventListener(driven, markDriven);
      }
      observer.disconnect();
      seats.disconnect();
      scroller.removeAttribute(OWNED.open);
      for (const element of tagged) {
        element.removeAttribute(OWNED.composer);
        element.removeAttribute(OWNED.chatFlow);
      }
      scroller.style.removeProperty("--oh-story-scroll-height");
      scroller.style.removeProperty("--oh-drama-toolbar-height");
      scroller.style.removeProperty("--oh-story-toolbar-height");
      scroller.style.removeProperty("--oh-story-composer-height");
      for (const key of SCROLLER_LAYOUT_DATASET) delete scroller.dataset[key];
    };
  }, [dramaChatOpen, dramaFilesOpen, gameChatOpen, gamePane, open, storyChatOpen, storyEmpty, storyFilesOpen, storyPane, storySidebarCollapsed, target, videoChatOpen, videoPane, workbench]);
  return <>
    <span ref={marker} className="oh-story-bridge-marker" aria-hidden />
    {target === undefined ? null : createPortal(<CreativeWorkbench
      sessionId={sessionId}
      runningCalls={runningCalls}
      activities={activities}
      settledMutation={settledMutation}
      settledMutationTurn={settledMutationTurn}
      liveTurn={liveTurn}
      sessionRunning={sessionRunning}
      productionQueue={productionQueue}
      productionIntents={productionIntents}
      workspace={workspace}
      workbench={workbench}
      workbenchModes={workbenchModes}
      error={error}
      workspaceLoading={workspaceLoading}
      reload={reload}
      open={open}
      compactLayout={compactLayout}
      creativeProject={creativeProject}
      sendProductionPrompt={sendProductionPrompt}
      focusProductionChat={focusProductionChat}
      cancelProduction={cancelProduction}
      removeQueuedProduction={removeQueuedProduction}
      useStore={useStore}
      actions={actions}
    />, target)}
  </>;
}

type WorkbenchSeatProps = PropsRuntime<"shell.overlay"> & PropsRenderSlots<"oh-story.workspace">;

function WorkbenchSeat({ SessionProvider, renderSlot }: WorkbenchSeatProps) {
  return <SessionProvider>{renderSlot("oh-story.workspace", {})}</SessionProvider>;
}

function argsOf(block: ToolCallViewProps["block"]): Record<string, unknown> {
  const raw = ("kind" in block ? block.call?.argsRaw : block.phase === "start" ? block.argsRaw : undefined) ?? "{}";
  try {
    const value = JSON.parse(raw) as unknown;
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}

function resultOf(block: ToolCallViewProps["block"]): string | undefined {
  if (!("kind" in block)) return undefined;
  return block.content.map((item) => item.type === "text" ? item.text : JSON.stringify(item, null, 2)).join("\n");
}

function RoleToolView({ block, inspect }: ToolCallViewProps) {
  const args = argsOf(block);
  const role = typeof args.role === "string" ? args.role : "story-role";
  const output = resultOf(block);
  const state = !("kind" in block) ? "running" : block.isError ? "error" : "done";
  return <details className="oh-story-role" data-state={state}>
    <summary><span>✦ Role</span><strong>{role}</strong><em>{state === "running" ? "运行中" : state === "error" ? "失败" : "完成"}</em></summary>
    {output !== undefined && <pre>{output}</pre>}
    {inspect !== undefined && <button type="button" onClick={inspect}>在轨迹中检查</button>}
  </details>;
}

const PRODUCTION_ACTION_LABELS: Readonly<Record<string, string>> = {
  focus_target: "聚焦目标",
  record_decision: "记录决策",
  sync_sequence: "同步镜头顺序",
  open_section: "切换生产视图"
};

function ProductionToolView({ block, inspect }: ToolCallViewProps) {
  const args = argsOf(block);
  const rawAction = typeof args.action === "string" ? args.action : "production";
  const action = PRODUCTION_ACTION_LABELS[rawAction] ?? rawAction;
  const episode = typeof args.episode === "string" ? args.episode : "短剧";
  const output = resultOf(block);
  const state = !("kind" in block) ? "running" : block.isError ? "error" : "done";
  return <details className="oh-story-role" data-state={state}>
    <summary><span>▦ 生产</span><strong>{episode} · {action}</strong><em>{state === "running" ? "执行中" : state === "error" ? "失败" : "已应用"}</em></summary>
    {output !== undefined && <pre>{output}</pre>}
    {inspect !== undefined && <button type="button" onClick={inspect}>在轨迹中检查</button>}
  </details>;
}

/** Register only official DSH surfaces; the split bridge never replaces Chat. */
export function apply(context: ClientContext): void {
  // Everything that outlives a render belongs to this plugin instance: a reload, a second
  // instance or a test gets its own welcome form, mode choices, Session memory and file targets.
  const runtime = createClientRuntime();
  const memory = new SessionMemoryCache<WorkbenchMemory>(MAX_SESSION_MEMORY);
  const reconnect = new WorkspaceReconnectSignal();
  context.on("connection/reset", () => { reconnect.emit(); });
  const controller = runtime.welcome;
  const withRuntime = (node: ReactNode): ReactNode => <ClientRuntimeContext.Provider value={runtime}>
    <ReconnectSignalContext.Provider value={reconnect}>
      <WorkbenchMemoryContext.Provider value={memory}>{node}</WorkbenchMemoryContext.Provider>
    </ReconnectSignalContext.Provider>
  </ClientRuntimeContext.Provider>;
  void context.inject(["configForms"], (child) => {
    const configForms = child.get("configForms") as ConfigFormsService | undefined;
    if (configForms === undefined) return;
    const form = configForms.get("oh-story");
    child.effect(() => controller.connectForm(form));
  });
  context.slots.inject("plugins.bundle.config", () => context.slots.register({
    name: "plugins.bundle.config",
    key: "@oh-story/dsh"
  }, ({ view }) => <OhStoryPluginConfig view={view} controller={controller} />));
  context.slots.inject("conversation.hero.frame", () => context.slots.register({
    name: "conversation.hero.frame",
    id: "oh-story-welcome"
  }, (props: { readonly hero: boolean; readonly children?: ReactNode }) => withRuntime(<HeroWelcomeFrame {...props} />)));
  context.slots.inject("shell.overlay", () => {
    const disposeSeat = context.slots.register({
      name: "shell.overlay",
      id: "oh-story-workspace",
      order: -100,
      children: { "oh-story.workspace": { kind: "single", scope: "session" } }
    }, (props: WorkbenchSeatProps) => withRuntime(<WorkbenchSeat {...props} />));
    const disposeWorkbench = context.slots.register({
      name: "oh-story.workspace",
      store: createWorkbenchStore,
      inject: (sessionId) => {
        const binding = (context.sessions as unknown as ISessions).binding(sessionId);
        const conversation = binding?.ctx.get("conversation");
        if (binding === undefined || conversation === undefined) {
          return {
            sendProductionPrompt: () => Promise.reject(new Error("DSH 会话当前不可用。")),
            focusProductionChat: () => false,
            cancelProduction: () => Promise.reject(new Error("DSH 会话当前不可用。")),
            removeQueuedProduction: () => Promise.reject(new Error("DSH 会话当前不可用。"))
          };
        }
        return {
          sendProductionPrompt: (prompt: string) => conversation.send(prompt),
          focusProductionChat: (prompt?: string) => {
            return focusChatContext(conversation.input, binding, prompt);
          },
          cancelProduction: () => conversation.cancel(),
          removeQueuedProduction: (itemId: string) => conversation.updateQueue(itemId as Parameters<IConversation["updateQueue"]>[0], { kind: "remove" })
        };
      }
    }, (props: WorkbenchSlotProps) => withRuntime(<CreativeSplitBridge {...props} />));
    return [disposeSeat, disposeWorkbench];
  });
  context.slots.inject("tool.call.toolview", () => context.slots.register({
    name: "tool.call.toolview",
    key: "oh_story_role"
  }, RoleToolView));
  context.slots.inject("tool.call.toolview", () => context.slots.register({
    name: "tool.call.toolview",
    key: OH_STORY_PRODUCTION_TOOL_NAME
  }, ProductionToolView));
}

export default { name, inject, apply };
