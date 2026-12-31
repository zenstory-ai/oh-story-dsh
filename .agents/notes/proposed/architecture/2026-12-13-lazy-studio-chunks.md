# Agent Note: 四个工作室改为按需加载的包内 chunk

Status: proposed

## Problem

插件客户端是一个 cjs bundle（`lib/client.js`）。不论用户打开哪个工作台，小说、短剧、游戏、视频四个工作室的代码都会在启动时一起下载、一起执行。用 esbuild metafile 实测，压缩后的 JS 共 324 KB，其中只属于工作室的模块约 135 KB：`drama-production-view` 43 KB、`video-studio` 31 KB、`production-canvas` 13 KB、`video-documents` 10 KB、`game-documents` 7 KB、`video-workspace-model` 6.5 KB 等。`GameStudio` 当时还在 `index.tsx` 里，没算进去；它现在是 `game-studio.tsx` 与 `game-preview.tsx`。架构评审把这一项列为低优先级。

## Proposal

- 把短剧、视频、游戏三个工作室拆成 `client.drama.js`、`client.video.js`、`client.game.js`。入口在用户第一次切到对应模式时调用 `require.async("./client.<name>.js")`，chunk 到达之前显示加载状态。
- 共享模块（`file-activity`、`workbench-ui`、`production-runtime`、`creative-paths` 等）按 DSH 线分开处理：
  - 0.2.3-alpha.4 与 0.3.0-rc.1：放进 `client.shared.js`，工作室 chunk 的注册写 `deps: ["./client.shared.js"]`，代码里同步 `require("./client.shared.js")`。这两条线的 `client-modules/src/client/system.ts` 由 `requireChunk` 应答这种 require，`arriveChunks` 负责先下载 deps。
  - 0.2.2-rc.5：`register()` 只读 `id`、`chunk`、`factory`，没有 `deps`；同步 require 相对路径会 miss 模块表。可以让入口导出共享模块，chunk 用 `require("@oh-story/dsh")` 取用（rc.5 的 `makeRequire` 会从 `loadCache` 返回已物化的入口）。这条兼容路径要注明它只服务 rc.5，并写明退出条件：最低支持线升到 alpha.4 及以上时删除。
- 构建改为多次 esbuild，每个产物各带 `__ModuleLoader__.load({ id, chunk, factory })` 注册头。`evaluateClientRegistration`、`clientViolations`、包内文件清单与体积预算都改成支持多文件。
- 三条线的打包冒烟都加断言：首屏只请求入口，切换工作室后 chunk 到达，工作室可用。

## Alternatives considered

- **每个 chunk 各自带一份共享模块**：三条线都不用写兼容分支，但总下载量会变大，同一个模块也会有多份实例。`client-runtime` 的 Context 与 `file-activity` 的选择器都要求模块实例唯一，所以不采用。
- **维持单 bundle**：入口脚本在 400 KB 预算内，也没有用户报告首屏慢。v0.1.33 就是这样处理的。

## Risks

- 三条线的 chunk 协议不同，rc.5 必须单独走一条路径；只在一条线上冒烟，挡不住另外两条线的回归。
- 开启热重载或重新 `apply` 时，入口与 chunk 的代次（`generations`）必须一致，否则可能拿到旧入口的共享模块。
- 用户首次切换工作室会多一次往返；网络慢时需要加载状态，并且要能在失败后重试。

来源：v0.1.33 架构评审 G5 低优先级行；评估见 [`implemented/architecture/2026-12-13-client-runtime-and-chat-selectors.md`](../../implemented/architecture/2026-12-13-client-runtime-and-chat-selectors.md)。
