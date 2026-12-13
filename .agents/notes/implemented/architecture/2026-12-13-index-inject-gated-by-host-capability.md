# Agent Note: 按宿主能力决定是否注入工作台样式表

Status: implemented

## Problem

[客户端的 DSH DOM 契约账本](2026-12-13-client-dsh-dom-contract.md) 让 DSH `0.2.3-alpha.4` 与 `0.3.0-rc.1` 从客户端注册的 `meta().stylesheets` 安装工作台样式，并由客户端在看到 `<style data-plugin data-path>` 后移除 `#oh-story-workbench-css`。当时把「服务端按宿主线决定是否注入」列为备选而放弃。

0.1.33 在 rc.1 上的真实模型 E2E 发现：`webserver/index-inject` 仍在每条线的 HTML `<head>` 里输出 `<link>`，浏览器在客户端移除它之前就开始下载。四个工作台的 network.log 都有 1–2 次 `/api/oh-story/workbench.css`（约 150 KB），与 CHANGELOG「不再单独请求」的说法不符。

## Decision

- Host 侧按能力而不是版本号判断。`dsh-compat.ts` 的 `hostInstallsModuleStylesheets(context)` 用 `context.get("clientModules")` 读取 DSH 的 `ClientModuleRegistry`，以它是否有 `graphFor(principal)` 为准：
  - alpha.4 与 rc.1：`packages/client/modules/src/index.ts:756` 有 `graphFor`。同一发布的 `ui-renderer/src/client/styles/document-styles.ts` 安装 `meta().stylesheets`。
  - rc.5：该服务只有 `graph()`（同文件 `:719`），renderer 没有 document-styles，loader 忽略 `meta`。
- `registerWorkspaceRoute` 的 index-inject 监听在 `hostInstallsModuleStylesheets` 为真时不输出任何行。rc.5 照旧输出带内容哈希的 `<link>`。
- 客户端兜底不变：`ensureWorkbenchStylesheet` 找不到模块 `<style>` 时自己补链并重试。服务端误判的代价最多是一次无样式首屏，工作台不会一直没有样式。
- 退出条件：放弃 0.2.2 线时删除 index-inject、该函数、`/api/oh-story/workbench.css` 路由与 `lib/workbench.css`。

## Alternatives considered

- **按 DSH 版本号判断**：插件拿不到可靠的宿主版本。DSH 是打包发行的，插件 peer 包的 `package.json` 不一定存在，`process.argv` 路径在桌面端也不同。
- **输出 `media="not all"` 的 link，由 rc.5 客户端改成可用**：浏览器仍会以低优先级下载不匹配媒体查询的样式表，省不下这次请求。
- **只改 CHANGELOG**：能修正错误说法，但 alpha.4 与 rc.1 用户仍每次多下载 150 KB。

## Consequences

- alpha.4 与 rc.1 的页面不再请求 `/api/oh-story/workbench.css`，CHANGELOG 0.1.33 的说法成立。
- 判断依据是 `client-modules` 的一个公开方法，而不是 DSH 承诺的样式能力。若将来的 rc.5 补丁版也加了 `graphFor` 却没有 document-styles，那条线会先出现一次无样式首屏，随后由客户端补链。这种情况由打包冒烟的 first-run 场景拦下。

## Verification

- `tests/workspace-route.test.ts`：`clientModules` 缺失或只有 `graph()` 时注入 `<link>`；有 `graphFor()` 时不注入任何行。
- 打包冒烟 first-run：alpha.4 与 rc.1 上整页加载期间 `/api/oh-story/workbench.css` 请求数为 0；rc.5 上至少一次，且 `<head>` 里有该链接。

来源：0dc39a2（fix: real-model E2E findings for 0.1.33）。
