# Agent Note: 按宿主线逐条类型检查，跨线差异集中到 dsh-compat.ts

Status: implemented

## Problem

架构评审 M1：插件声明支持三条 DSH 宿主线（默认 `0.2.2-rc.5`、`0.2.3-alpha.4`、`0.3.0-rc.1`），但编译器只见过默认线的类型——devDependencies 与 `pnpm-workspace.yaml` 的 overrides 都钉在默认线，overrides 还让其他版本根本装不进 workspace。新线上的差异靠手写结构类型和 `as` 绕过类型检查：

- `tool-environment.ts` 在 `defineTool` 之后用 `Object.assign` 加 `environment` / `host`，并用结构 cast 读 `exec.environment` / `exec.host` / `exec.definition`；
- `workspace-route.ts` 手写 `ConnectionFetchRouteSpec` / `ConnectionFetchService`，`context.inject(["connection"] as never, …)`，`context.get("webServer") as {host?, protocol?}`，`webServer.register({... auth}) as Parameters<…>[0]`，`(context.on as …)("webserver/request", …)`，`header as { parentSession?, origin?: string }`；
- `index.ts` 手写 `SettingsPolicyService` 并 `child.get("settings") as …`；
- `role-identity.ts` 用 `event.data as { label?: unknown }`；
- `client/file-activity.ts` 用 `chat.legacy.nodes as readonly unknown[]`。

此外 `registerWorkspaceRoute` 里有只为测试桩存在的分支：`typeof context.inject/on === "function"` 判断，以及 Context 没有 `inject` 时直接 `context.get("connection")` 的 `directConn` 路径。真实 Cordis Context 总有 `inject` 与 `on`，这些分支在生产中是死代码。

## Decision

- **类型矩阵**：每条非默认线在 `compat/hosts/<line id>/` 有一个类型检查项目，自带 `pnpm-workspace.yaml`（`packages: []`，使它成为独立的 pnpm 根，不读仓库的 overrides 与 `.npmrc`）、`packageManager: pnpm@11.7.0` 与自己的 lockfile。`devDependencies` 里的 `@deepseek-ai/dsh-*` 由 `pnpm hosts:write` 生成：集合等于插件 manifest 的 `@deepseek-ai/dsh-*` 开发依赖，版本等于该线版本；Cordis `4.2.0`、Schemastery `3.20.0`（两条线 `npm view @deepseek-ai/dsh@<v>` 的 `~4.2.0-alpha.3` / `~4.2.0` 与对应 Schemastery 范围都解析到它们）、`@types/node`、React（现为 19）及其类型由项目自己钉。`pnpm hosts:check` 对漂移、缺失的项目、已不在 `dsh-hosts.json` 中的项目报错。
- `scripts/typecheck-hosts.ts`（`pnpm typecheck:hosts`，接入 `pnpm verify`，排在 `hosts:check` 之后）对每个项目做 `--frozen-lockfile --prefer-offline` 安装，把 `packages/dsh-plugin/src` 复制到临时目录（取 realpath，使诊断路径可改写回仓库路径），在其中放一个指向该项目 `node_modules` 的链接和一份与插件 `tsconfig.json` 相同编译选项、只含 `src` 的 tsconfig，再用 workspace 的 TypeScript 编译。`--listFiles` 核对过：除 TypeScript 自带 lib 外，所有声明文件都来自该线的项目，没有一个来自仓库根或插件的 `node_modules`。`--update` 用于 `hosts:write` 改版本后刷新 lockfile；可传线 id 只查一条。CI 的 `Quality gate` 通过 `pnpm verify` 运行它，四个受保护检查名不变；该 Job 的 pnpm 缓存键加入 `compat/hosts/*/pnpm-lock.yaml`。
- **`src/dsh-compat.ts`**：凡是 DSH 在各线上类型或行为不同的 API 都只经过这里，每个 shim 注释写明服务哪条线与删除条件（均为「0.3 成为最旧支持线 / 放弃 0.2.2 线后」）：
  - `independentTool`、`boundToEnvironment`、`baseToolName`（自 `tool-environment.ts` 迁入并删除原文件）：`ToolDefinition.environment` / `ToolExecution.environment` 只在 alpha.4，`host` 只在 rc.1，`ToolExecution.definition` 与 `ToolDefinition.origin` 从 alpha.4 起才有，rc.5 三者皆无（各 tag 的 `packages/core/tools/src/contracts.ts`）。
  - `isChildSessionHeader`：`SessionHeader.origin` 在 rc.5 只有 `'subagent'`，alpha.4 为 `'subagent' | 'side'`，rc.1 加 `'rewind'`；直接比较 `'side'` / `'rewind'` 在旧线上是编译错误，shim 把值放宽为 `string` 后比较。
  - `registerAnonymousWebRoute`：`WebRoute.auth` 从 alpha.4 起才有（省略即要求认证），rc.5 无路由认证；`WebRoute & { auth: 'anonymous' }` 在三条线上都可直接传给 `webServer.register`，去掉了 `as Parameters<…>[0]`。
  - `onWebServerRequest`：`webserver/request` 事件从 alpha.4 起才声明并触发，rc.5 既不声明也不触发（监听器在 rc.5 上无效，rc.5 也没有需要绕开的前置授权）。这是 dsh-compat 中唯一保留的 cast，评审建议 5 即如此处理。
- **三条线类型一致的 API 直接导入**（逐 tag 核对）：
  - `ConnectionFetchRoute` 与 `Context.connection: HostConnectionHandle`（`fetch.register(route): () => Promise<void>`）在三条线的 `packages/client/connection/src/{rpc,rpc-host}.ts` 相同。新增 `@deepseek-ai/dsh-client-connection` 为插件 devDependency，`import type`；路由经 `context.inject(["connection"], …)` 可选注入，在注入子作用域的 effect 中注册、随服务撤销。
  - `Context.settings: SettingsForms` 及 `configure(presentation, owner)` 在三条线的 `packages/settings/settings/src/index.ts` 相同。新增 `@deepseek-ai/dsh-settings` 为 devDependency，`import type {}`，运行时仍是可选 `inject(["settings"])`。两个包都只在类型层出现，构建期打包检查确认它们没有进入 `lib/index.js` 的值导入，因此不是 peer。
  - `WebServer.host` / `protocol` getter 三条线都有，改读 `context.webServer`。
  - `'subagent/descriptor'` 在三条线都由 `dsh-subagent` 声明进 `SessionEventMap`，`SessionEvent` 是按 `type` 判别的联合，`event.type` 判断后 `event.data.label` 即有类型，去掉 cast。没有改用 `foldSubagentDescriptor`：它是值导入，会让 `dsh-subagent` 成为 peer，而这里只需要首个 descriptor 的 label（首个即权威的语义由 `roleSessions.has` 保持）。
  - `LegacyConversationSlice.nodes: readonly ConversationNode[]` 在三条线相同，`kind === "tool-result"` 即收窄到带 `callId` 的 `ToolResultNode`，去掉 cast。原 cast 的真正原因不是跨线差异：三条线发布的 `dsh-client-ui-conversation` 的 `records.d.ts` 都 `import type … from '@deepseek-ai/dsh-llm-retry/types'`，但该包只列在它的 `devDependencies`（`npm view @deepseek-ai/dsh-client-ui-conversation@<v>`，三个版本相同），消费方装不到，`ConversationNode` 中的 `ModelRetryNode` 成为错误类型；`skipLibCheck` 让 tsc 不报，但类型感知的 ESLint 把整个联合视为无法解析。插件把 `@deepseek-ai/dsh-llm-retry` 加为 devDependency（版本随宿主线生成），pnpm 默认把它提升到 `node_modules/.pnpm/node_modules`，DSH 声明文件即可解析；compat 项目经 `hosts:write` 同样带上它。DSH 修正该依赖声明后可删除。
- **删除测试专用分支**：`registerWorkspaceRoute` 无条件使用 `context.inject` 与 `context.on`，删除 `directConn` 路径；测试桩改为提供 `inject`（把 `connection` 交给回调）与带 `host` / `protocol` 的 `webServer`，并按真实 Cordis 的方式依次执行所有 effect 的清理。

## Alternatives considered

- **在 workspace 内按线切换 overrides 再装**：会改写根 lockfile，且同一工作树无法并存三套类型，CI 也要串行重装。
- **compat 项目用 `--ignore-workspace` 安装**：可行，但任何人在该目录直接运行 `pnpm install` 都会落回仓库根 workspace；自带 `pnpm-workspace.yaml` 让目录本身就是独立根。
- **tsconfig `paths` 把 `@deepseek-ai/*` 映射到 compat 的 `node_modules`、原地编译 `src`**：`paths` 也作用于 DSH 声明文件内部的导入，未提升到顶层的传递依赖要靠回退解析，正确性难以确认；复制到临时目录后普通的 `node_modules` 向上查找即可保证只看到该线的包。
- **把 `webserver/request` 写成 Cordis `Events` 的模块增强**：会在 rc.5 的类型上全局声称一个不存在的事件，比局部 cast 更不诚实。
- **把 `typert.lookups.get("agent")` 的 `as Agent` 也移入 dsh-compat**：`TypertLookupRegistry.get(key: string)` 在三条线上都返回未带类型参数的 `TypertLookupProvider`，这不是跨线差异，保留原地 cast 并注释原因。同理 `client/index.tsx` 的 `context.sessions as unknown as ISessions`（`binding` 不在任何一条线的 `SessionStore` 类型上）不属于本条。

## Consequences

- 某个 DSH API 在新线上改名或改形状时，`pnpm verify` 直接在对应线失败并指向插件源码行；变异验证：临时加入只在 alpha.4 存在的 `ToolDefinition["environment"]` 引用，`pnpm typecheck:hosts next` 以 `TS2339` 失败，alpha 通过。
- 首次运行 `pnpm verify` 需要联网安装两个 compat 项目（约 120 个包，pnpm 缓存命中后约 2 秒）；`pnpm-workspace.yaml` 中没有 `minimumReleaseAgeExclude`，新线版本发布不足 24 小时时 `--update` 会被 pnpm 11 的发布冷却拒绝，等满即可。
- 运行时行为不变：`connection` 与 `settings` 仍是可选注入；`webserver/request` 与匿名路由在 rc.5 上的效果与之前相同。
- 类型矩阵只证明编译期契约；运行时漂移（如 apply_patch 参数名）仍靠单测契约与三条线的打包冒烟。
- 放弃 0.2.2 线时，dsh-compat 中注明「放弃 0.2.2」的 shim 按各自注释内联后删除，`compat/hosts/` 随 `dsh-hosts.json` 调整。

## Verification

- `pnpm typecheck:hosts`：`0.2.3-alpha.4` 与 `0.3.0-rc.1` 均通过；`pnpm typecheck` 覆盖默认线。
- `pnpm verify` 通过（含新增的 `scripts/dsh-hosts.test.ts` compat 用例、`tests/dsh-compat.test.ts` 的 Session origin 与 webServer shim 用例、`tests/workspace-route.test.ts` 的「只经注入的 connection 注册并在 dispose 时撤销」用例）。

来源：deepseek-harness `dsh-v0.2.2-rc.5`、`dsh-v0.2.3-alpha.4`、`dsh-v0.3.0-rc.1`（`packages/client/connection/src/{rpc,rpc-host,index}.ts`、`packages/settings/settings/src/index.ts`、`packages/host/webserver/src/index.ts`、`packages/core/tools/src/contracts.ts`、`packages/subagent/subagent/src/descriptor.ts`、`packages/core/session/src/types.ts`、`packages/client/ui-chat/src/client/contract/snapshot.ts`、`packages/client/ui-conversation/src/client/contract/records.ts`、`packages/typert/protocol/src/types.ts`）
