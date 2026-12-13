# Agent Note: 插件路由的信任、试玩隔离与错误契约

Status: implemented

## Problem

架构评审 M10、M11 与路由相关的低优先级条目：

1. **试玩隔离（M10）**：试玩响应的 CSP 沙箱总带 `allow-same-origin`。工作台在回环上把试玩框到别名源（`127.0.0.1` ↔ `localhost`），这时独立源是对的；但直接以 DSH 页面同源打开，或远程部署（没有别名），游戏脚本就与 DSH 页面同源。响应还对所有来源返回 `Access-Control-Allow-Origin: *`。
2. **冷会话被唤醒（M11，原标注「待确认」）**：试玩只凭令牌、无需登录，却通过 `typert.lookups.get("agent")` 解析会话。
3. **lookup 错误一律 404**：会话被子 Agent 占用、正被另一进程写入，前端都只看到「会话不可用」。
4. **`trustedHosts` 重复**：插件有自己的 `trustedHosts` 与一套仿 DSH 的 Host/Origin 判断（`isTrustedWorkspaceRequest` 等），与 DSH `client-connection.trustedHosts` 重复；未绑定 Host 的旧令牌还要靠这份列表放行。
5. **错误体**：`{ error: "..." }`，英文与中文混用，前端只能按 HTTP 状态猜原因（编辑器冲突视图靠 `412`）。

## Decision

核实（三条线逐一 `git show`）：

- M11 成立：`packages/api/session-controller/src/agent.ts` 在 0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.1 上都 `lookups.configure('agent', …)` 指向 `resolveAgent`，注释写明「Resolve or resume one ordinary Session」。失败抛 `RemoteError`，`ApiSessionAgentError` 的码为 `session/not-found`、`session/agent-busy`、`session/writer-held`、`gateway/internal`。`ctx.agents`（AgentRegistry）的 `get` 只返回已在运行的 Agent，三条线相同。
- `webserver/request`（waterfall，在 `webserver/authorize` 与命名路由之前）只在 0.2.3-alpha.4 与 0.3.0-rc.1 存在；0.2.2-rc.5 两个事件都没有，匿名前缀路由直接应答。
- DSH 登录 Cookie 是 host-only 且 `SameSite=Strict`：0.2.2-rc.5 `packages/client/connection/src/browser-auth.ts:138`，0.2.3-alpha.4 与 0.3.0-rc.1 `packages/host/authentication-token/src/browser-auth.ts`（远程登录 `remote-auth.ts` 同样）。
- 社区插件不能加 `@Remote`：`docs/api-gateway.md`（三条线）第 80 行「Client applications assemble only `@deepseek-ai/dsh-api-remotes`」，第 89 行 Remote 契约由 `dsh-typert-generator` 在 DSH 构建时从 Host 的 `ts.Program` 生成。插件包不在该 Program 里，所以路由只能是 `connection.fetch.register` 的 Fetch 路由。

决定：

- **试玩只在回环别名上保留独立源**：`isLoopbackAliasRequest(request, boundHost)` 为真（请求 Host 是令牌绑定 Host 的回环别名、端口相同、主机名不同）时 CSP 沙箱带 `allow-same-origin`，否则一律不透明沙箱。远程部署没有别名，永远不透明。`Access-Control-Allow-Origin` 只对 `Origin: null` 的请求返回 `null`（并 `Vary: Origin`）；独立源文档加载同源资源，不需要 CORS。
- **保留 `webserver/request` 拦截与 0.2.2-rc.5 的前缀路由**：不透明源的子资源请求带 `Sec-Fetch-Site: cross-site`，0.2.3+ 的 `webserver/authorize` 会在命名路由前拒绝；拦截器只认 `/oh-story/game-preview/` 前缀，其余 `await next()`。新增契约测试：用该线真实的 `WebServer`，挂一个全部拒绝的 `webserver/authorize`，请求一个跨站试玩子资源，必须由插件的处理器应答（无活会话时为 JSON 409），而不是 DSH 的 `forbidden`。默认线在 `tests/preview-interception.test.ts`，其余两线在 `pnpm typecheck:hosts`（在 `compat/hosts/<line>` 的依赖上运行同一探针）。去掉拦截器时 alpha 线报「answered 403 "forbidden"」。
- **试玩不唤醒 Agent**：试玩改用 `context.get("agents")?.get(SessionId)`，没有活 Agent 时返回 `409 oh-story/session-not-live`。工作台路由（已登录）仍用 lookup，打开会话本来就该恢复它；工作台先请求工作区再渲染试玩框，所以正常使用时会话已在运行。
- **lookup 错误映射**：只认带 `isDSHRemoteError` 品牌的错误（不值导入 DSH 协议包）；`session/not-found` 404，`session/agent-busy` 与 `session/writer-held` 409，其余 503。
- **`trustedHosts` 弃用一版**：令牌总绑定签发请求的 Host（签发请求已由 DSH 的 Connection 放行，所以这就是 DSH 的 Host 决定）；没有可用 Host 时不生成试玩链接；不带 `h` 的令牌拒绝。删去插件自己的 Host/Origin 判断（`isTrustedWorkspaceRequest`、`isTrustedPreviewNavigation`、`isTrustedPreviewAssetRequest` 等），只留令牌绑定检查。配置项仍接受、仍校验格式，非空时记一条弃用警告；下一版删除。
- **错误契约**：所有 JSON 错误体为 `{ code: "oh-story/<reason>", message }`，`message` 为中文。前端 `routeErrorBody` 只认 `oh-story/` 前缀，编辑器冲突视图改按 `oh-story/stale-version` 判断。

## Alternatives considered

- **试玩一律不透明沙箱**：已在 [2026-11-28 的决定](2026-11-28-dsh-0.2.3-upstream-sync-and-ux-polish.md) 中否决，会失去游戏内 `localStorage` 存档；本次只把独立源限定在别名上，那份决定的其余部分不变。
- **试玩也走 lookup，再检查会话是否刚被恢复**：恢复已经发生，副作用（加载会话、启动 Agent 上下文）无法撤回。
- **保留插件的 `trustedHosts` 作为未绑定令牌的兜底**：等于保留一套与 DSH 并行的信任判断；0.1.33 起签发的令牌都带 Host，旧链接刷新工作台即可更新。
- **`@Remote` 方法代替 Fetch 路由**：见上，社区插件做不到。

## Consequences

- 直接在 DSH 同源打开试玩地址时游戏没有可用的 `localStorage`（不透明源），工作台里的试玩不受影响。
- 会话未在运行时试玩地址返回 409，需在 DSH 中打开会话。
- 直接调用 `/api/oh-story/*` 的外部脚本需改读 `code`/`message`（CHANGELOG 已写明）。
- 0.1.33 之前生成的试玩链接失效。

## Verification

- `tests/workspace-route.test.ts`：同源响应不带 `allow-same-origin`、别名带；只有 `Origin: null` 得到 `access-control-allow-origin: null`；试玩从不调用 lookup，会话不活时 409；未绑定 Host 的令牌 403 `oh-story/preview-token-invalid`；无 Host 时不生成链接；错误体格式；四种 `RemoteError` 码的映射，非 DSH 错误即使带同名 `code` 也不当作 404；保存冲突返回 `oh-story/stale-version`。
- `tests/workspace-request-trust.test.ts`：模块只剩四个导出；别名判断。`tests/game-preview-boundary.test.ts`：CSP 两种形态。`tests/request-error.test.ts`：前端只认新错误体。`tests/plugin-manifest.test.ts`：弃用说明、警告一次、格式仍校验。
- `tests/preview-interception.test.ts` 与 `pnpm typecheck:hosts`：三条线的真实 `WebServer` 上插件处理器先于路由准入应答。
- 打包冒烟（三条线）：同源与别名的 CSP/ACAO；别名源请求 `/api/oh-story/config` 不带 Cookie 与带 Cookie 跨站时都是 401/403；工作台内试玩照常加载与操作。
