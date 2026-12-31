import { BookSparkIcon, ClapperIcon, GameSparkIcon } from "./workbench-icons.js";

/** A failed workspace request, and project files the plugin could not parse, above whatever still shows. */
export function WorkspaceProblems({ error, metadataErrors, warningRole, onRefresh }: {
  readonly error: string | undefined;
  readonly metadataErrors: readonly string[] | undefined;
  readonly warningRole?: "status" | undefined;
  readonly onRefresh: () => void;
}) {
  return <>
    {error !== undefined && <div className="oh-story-error" role="alert"><span>{error}</span><button type="button" onClick={onRefresh}>重试</button></div>}
    {metadataErrors?.map((message) => <div className="oh-story-warning" key={message} role={warningRole}>{message}</div>)}
  </>;
}

/** The game or video studio before its workspace is read, or when it cannot be. */
export function StudioPending({ workbench, id, error }: {
  readonly workbench: "game" | "video";
  readonly id: string;
  readonly error: string | undefined;
}) {
  return workbench === "game"
    ? <main id={id} className="oh-game-studio"><div className={`oh-game-design-empty${error === undefined ? " oh-loading-state" : ""}`}>{error ?? "正在连接游戏工作台…"}</div></main>
    : <main id={id} className="oh-video-studio"><div className={`oh-video-preview-empty${error === undefined ? " oh-loading-state" : ""}`}>{error ?? "正在连接视频工作台…"}</div></main>;
}

/** An episode whose documents are still being read, or cannot be. */
export function EpisodePending({ error, onRefresh }: { readonly error: string | undefined; readonly onRefresh: () => void }) {
  return error !== undefined
    ? <div className="oh-story-empty" role="alert">暂时无法读取本集文稿：{error}<button type="button" onClick={onRefresh}>重新读取</button></div>
    : <div className="oh-story-empty oh-loading-state" role="status">正在整理本集概况…</div>;
}

/** A selected document that is still being read, or cannot be. */
export function DocumentPending({ error, onRetry }: { readonly error: string | undefined; readonly onRetry: () => void }) {
  return error !== undefined
    ? <div className="oh-story-empty" role="alert" title={error}><p>这个文件暂时打不开</p><button type="button" onClick={onRetry}>重新读取</button></div>
    : <div className="oh-story-empty oh-loading-state" role="status">正在打开…</div>;
}

const CREATE_EMPTY = {
  story: { icon: <BookSparkIcon size={22} />, title: "开始一部新作品", text: "聊聊想写的故事，大纲与正文会在这里展开。", action: "和 AI 聊聊新故事" },
  drama: { icon: <ClapperIcon size={22} />, title: "从第一集开始创作", text: "聊聊想拍的故事，人物、分镜和成片会在这里展开。", action: "和 AI 讨论第一集" }
} as const;

/** The story or drama workbench of a workspace without work for it. */
export function CreateEmpty({ workbench, onStart }: { readonly workbench: keyof typeof CREATE_EMPTY; readonly onStart: () => void }) {
  const { icon, title, text, action } = CREATE_EMPTY[workbench];
  return <div className="oh-story-create-empty">
    <span className="oh-story-create-icon" aria-hidden="true">{icon}</span>
    <h2>{title}</h2>
    <p>{text}</p>
    <button type="button" className="oh-story-create-primary" onClick={onStart}>{action}</button>
  </div>;
}

export function GameCreateEmpty({ onStart }: { readonly onStart: () => void }) {
  return <div className="oh-game-create-empty"><span className="oh-game-create-icon" aria-hidden="true"><GameSparkIcon size={22} /></span><h2>把故事做成可玩的世界</h2><p>聊聊题材或想法，直接开始做试玩。</p><button type="button" className="oh-game-primary" onClick={onStart}>和 AI 讨论游戏想法</button></div>;
}
