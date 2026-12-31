# Agent Note: Role 子代理按自身作用域继承预设里的读写与命令行工具

Status: implemented

外层视图查不到 DSH 的网络工具，并不等于 `restrict()` 接受的名单，筛选改由 `restrict()` 判断，见 [跟随 DSH 的实时状态](../architecture/2026-12-31-agent-tools-follow-dsh-state.md)。

`ptc`（Agent Mode）预设当时没有实测，实际仍不可用；查找方式已由 [Agent Mode 里按注册表查工具](2026-12-30-role-tools-in-agent-mode.md) 改正。

## Problem

[#167](https://github.com/zenstory-ai/oh-story-dsh/issues/167)：在 DSH Web / Desktop 上，`oh_story_role` 派出的 Role 子代理只拿到 `oh_story_bundled_reference`，`read`、`glob`、`grep`、`write`、`edit` 与命令行工具全部缺失。需要读项目文件的 Role（story-architect、character-designer、narrative-writer、consistency-checker、story-explorer、chapter-extractor）因此读不到书稿。主会话自己的读写不受影响，所以正文仍能写出来，问题被掩盖。

v0.1.28（#151）给 `restrictableRoleTools` 加了「全局视图也要能看到」的条件（`tools.get(name) !== undefined`），本意是避开 `tools.restrict({ allow })` 拒绝非继承工具名。但 DSH Web 的根 `cordis.patch.yml`（`0.2.2-rc.2` 起，`0.2.3-alpha.4` 不变）把全局 `tool-fs`、`tool-fs-search`、`tool-bash`、`tool-pwsh` 设为 `disabled`，改由 Agent 预设（如 `presets/standard.patch.yml`）在预设作用域里注册。Agent 作用域通过 `bindScopeParent` 挂在预设作用域之下，所以这些工具对 Agent 可见、也在 `restrict()` 认可的「全局层 + 祖先层」名单里，唯独全局视图看不到，于是被全部筛掉。

另外 narrative-writer、story-researcher 只列了 `bash`，而 Windows 上的预设只注册 `pwsh`，这两个 Role 在 Windows 上没有命令行。

原有 `native-dsh-smoke` 只让子代理调用 `oh_story_bundled_reference`，恰好是唯一幸存的工具，所以 CI 没发现。

## Decision

- `restrictableRoleTools` 不再看全局视图，改看 Agent 的外层作用域：名字要同时对 Agent 自身可见（`tools.get(name, agent)`）且对其外层作用域可见（`tools.get(name, scopeParentOf(agent))`，`scopeParentOf` 来自 `@deepseek-ai/dsh-scope`，新增为与其他 DSH 包同范围的 peer 依赖）。DSH 预设注册表用 `bindScopeParent` 把每个 Agent 挂在预设作用域下，外层视图正好等于 Agent 继承到、`restrict()` 也接受的工具；只注册在 Agent 自有作用域的同名工具仍被排除，保留 v0.1.28 想要的「不让 `restrict()` 报错」保证。Agent 没有外层作用域时退回全局视图，与旧行为一致。`oh_story_role` 执行时按调用方 Agent 预筛，子代理 `agent/created` 配置时按子代理自身再筛一次。
- narrative-writer 与 story-researcher 同时列出 `bash` 与 `pwsh`，过滤后保留宿主实际注册的那个。Role 定义与上游 frontmatter 的对照测试把 `pwsh` 记为 `bash` 的插件补充。
- 需要读项目的 Role 若过滤后没有 `read`（例如会话选了不带文件工具的预设），`oh_story_role` 直接报错并提示换用带文件工具的预设，不再派出一个读不了文件的子代理。
- `native-dsh-smoke` 在 Role 子代理轮次检查模型实际收到的工具：必须含 `oh_story_bundled_reference`、`read`、`glob`、`grep`、`write`、`edit` 与当前平台的命令行工具，且不含 `oh_story_role`（证明限制仍生效）；子代理随后用 `read` 读取项目正文并核对原文。

## Alternatives considered

- 只按 Agent 自身视图过滤（`tools.get(name, agent)`）：不需新增依赖，也修好了 #167，但会把只注册在 Agent 自有作用域的工具交给 `restrict()`，让 DSH 抛错，`role-tool-context` 合同测试因此失败。`dsh-tools` 的 `view()`（含 `restrictableNames`）是私有方法，不能直接用。
- 保留全局检查，在子代理作用域里补注册读写工具：会绕开宿主预设的配置（如 `applyPatch: false`、按平台禁用的 shell），也越过「工具归 DSH」的边界。
- 只按平台把 `bash` 改写成 `pwsh`：两者都列、由宿主可见性决定更简单，也兼容将来同时注册两者的预设。

## Consequences

- DSH Web / Desktop 的 `standard` 等直接提供文件工具的预设下，Role 子代理恢复读写项目文件；story-review full/lean、长篇拆文分批提取不再被迫退回主会话单独执行。
- 选了不带 `read` 的预设时，派需要读项目的 Role 会明确失败，主流程按既有 `Fallback spawn failed -> solo` 处理，而不是拿到一个空洞的结果。
- 插件多了一个 `@deepseek-ai/dsh-scope` peer 依赖（`0.2.2-rc.5`、`0.2.3-alpha.3`、`0.2.3-alpha.4` 都导出 `scopeParentOf`）；DSH 若改变预设作用域的挂载方式，需要重新核对外层视图是否仍等于可限制名单。

## Verification

- `packages/dsh-plugin/tests/role-tool.test.ts`：测试工具查找按 DSH Web 建模（全局只有插件工具、文件与命令行工具只对 Agent 可见）。Agent 按 DSH 方式用 `bindScopeParent` 挂在预设作用域下。旧过滤下 5 个用例失败；新增 Windows 预设只给 `pwsh`、Agent 自有作用域工具不进放行名单、无 `read` 时拒绝派发三个用例。去掉外层视图检查时，自有作用域用例与 `role-tool-context.contract.test.ts` 的 scope-local 用例都会失败。`pnpm verify:release` 全部通过（373 个单测，两条宿主线的打包烟测均 `ok: true`）。
- `pnpm test:dsh`（DSH `0.2.2-rc.5`）：修复前子代理只收到 `oh_story_bundled_reference`（`role-child-tools-mismatch`），修复后与 `pnpm test:dsh:alpha`（`0.2.3-alpha.4`）均 `ok: true`，Role 轨迹为 `role-parent-start → role-child-reference-start → role-child-read-start → role-child-read-resume → role-parent-resume`。
