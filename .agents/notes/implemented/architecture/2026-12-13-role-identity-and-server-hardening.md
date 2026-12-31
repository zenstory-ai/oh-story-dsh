# Agent Note: Role 身份走 DSH 描述符折叠并失败即关闭；服务端策略加固

Status: implemented

身份读取时机、重载后的恢复、子会话判断与参考工具的防冒名检查已由 [跟随 DSH 的实时状态](2026-12-31-agent-tools-follow-dsh-state.md) 更新。

## Problem

架构评审 M6 及低优先级表中的服务端几行：

1. Role 身份只在插件听到事件时记录：`session/event` 里的 `subagent/descriptor`，或 `agent/created` 时扫描该 Agent 的 `ownEvents()`（恢复的子 Agent 走这条）。插件在子 Agent 创建之后才加载（热替换、插件更新）时，两条路都错过，围栏不认识已存在的子 Agent。描述符字段由插件自己读 `label`，不经过 DSH 的版本与形状校验。
2. 标签带 `oh-story:` 却认不出 Role（未知 Role 名、新版本描述符、损坏的描述符）的子 Agent 被当作普通子 Agent，拆文助手围栏对它完全放开。
3. Role 的 persona 与工具限制直接在 `agent.ctx` 上注册，用字面量 `"deployment:persona-prefix"`，默认会做 `{{name}}` 插值；插件卸载时不会撤销这些注册。`RoleRun.localAgent` 从未被赋值，是死代码。
4. 写作门禁与拆文围栏的 `deny` 只有文字 `reason`，没有结构化 `info`；参数错误抛普通 `Error`，DSH 无法把它归为可修正的参数错误。
5. 拆文围栏只是一个 `tools/pre-execute` 监听器；监听器链可以被排在前面的监听器短路（直接返回 `allow` 不调 `next`），围栏就不会执行。
6. 多处 `catch` 吞掉错误不留日志；`oh_story_bundled_reference` 的 `readFile` 不响应取消；`index.ts` 末尾有一行不可达的 `fiber.uid === null` 检查；Role 白名单里被宿主缺失的工具被悄悄过滤。

## Decision

逐项核对三条线（0.2.2-rc.5、0.2.3-alpha.4、0.3.0-rc.1）后实施：

- **身份读取**：`@deepseek-ai/dsh-subagent` 的 `foldSubagentDescriptor(events)` 三条线都导出、行为一致（以第一个描述符为准；`version !== 3` 返回 `undefined`；当前版本形状不对时抛错；一次性描述符只允许 `version/mode/provider/label`）。`role-identity.ts` 用它读标签；折叠返回空或抛错、而原始第一个描述符的 `label` 仍以 `oh-story:` 开头时，判为 `UNRECOGNIZED_OH_STORY_ROLE`。`ohStoryRoleOfSession` 在 WeakMap 未命中时，对子 Session（`isChildSessionHeader`：`origin: subagent`/`side` 或有 `parentSession` 的非 rewind 会话；三条线的 `childSessionMeta` 都写 `origin: 'subagent'`）折叠其 `ownEvents()` 一次并缓存；顶层 Session 从不折叠。`session/event` 监听保留，作为首个描述符写入时的快速路径。
- **失败即关闭**：`UNRECOGNIZED` 的子 Agent 不加 persona（`agent/created` 记一条警告），`decideChapterExtractorWrite` 与 guard 都拒绝它的一切文件改动（读不受影响）。
- **persona 与限制的注册**：`PERSONA_PREFIX_SECTION`（`@deepseek-ai/dsh-system-prompt`，三条线都导出且值相同）替代字面量；`PromptSection.interpolate` 三条线都有，传 `false`，上游 Role 正文按原文进入提示词。按 DSH `dsh-doc/references/practices.md`「Stability」（rc.5 与 rc.1 相同）的做法，`RoleAgents.configure` 把 `section()` 与 `tools.restrict()` 的撤销函数放进一个 `agent.ctx.effect()`，并在插件侧按 Agent 保存该 effect 的撤销函数；`registerOhStoryRoleTool` 用 `context.effect` 在插件卸载时全部撤销。Agent 先被销毁时，effect 自己清掉插件侧的记录。`dsh-subagent` 与 `dsh-system-prompt` 由此成为值导入，按 G1 的规则加为 peer（`dsh-hosts.json` 的 `peers.dsh`，`hosts:write` 生成）。删除 `RoleRun.localAgent`。
- **结构化拒绝**：三条线 `deny` 与 `ToolGuardDenial` 都有 `info?: ToolErrorInfo { name, code }`。门禁用 `{ name: "OhStoryPolicy", code: "OH_STORY_PROSE_GATE" }`，拆文围栏用 `OH_STORY_EXTRACTOR_FENCE`，参考工具的遮蔽 guard 用 `OH_STORY_REFERENCE_SHADOWED`。
- **参数错误**：`ToolArgsError(violations)`（`@deepseek-ai/dsh-tools`，三条线都导出，code `INVALID_ARGS`，不新增 peer）。`oh_story_role` 的未打包 Role、`oh_story_bundled_reference` 的未打包参考直接抛它；`production-intent.ts` 同时被浏览器包导入、不能依赖 Host 包，所以抛自有的 `ProductionIntentError`，由 `oh_story_production` 工具转成 `ToolArgsError`。
- **围栏拆分**：三条线的 `ctx.tools.guard` 都是同步的 `(execution) => string | ToolGuardDenial | undefined`，在全部 `tools/pre-execute` 监听器之后、仅当结果为允许时运行，且只能拒绝。`extractorFenceGuard` 做不需要文件系统的检查：未识别的 Role、没有路径、文件名不是 `输入-{RAW|REUSE}-{起章}-{止章}.md`（含章号范围）、父目录名不是 `_analysis_cache`。对路径先做纯字面的 `.`/`..` 归一（把 `\\` 当分隔符）；解析不改变文件名与父目录名，所以 guard 拒绝的写入 pre-execute 几乎都会拒绝，且理由文本相同；唯一例外是 Session cwd 本身就是 `_analysis_cache/` 时写裸文件名：pre-execute 按解析后的父目录放行，guard 看不到字面父目录而拒绝。拆文助手的工作目录是书目录、不会出现这种情况，所以保留这一更严的结果，不在 guard 里读 Session cwd。需要读工作区的检查（解析失败、工作区外、拆文目录标记）留在 pre-execute。
- **其余低优先级项**：Drama 适配器预热、取消 Role 时的销毁失败都改为 `context.logger("oh-story").warn`；参考工具的 `readFile` 传 `exec.signal`；删除 `index.ts` 的不可达检查；Role 白名单中宿主没有提供的工具按「Role + 工具名」只记一次警告（另一平台的 shell 除外），打包冒烟改为直接用 `roleToolFilter("narrative-writer")` 断言每个名字都出现在真实 Standard preset 给子 Agent 的工具列表里。

## Alternatives considered

- **读 `subagent` 投影（`projection.ts`）**：投影是 DSH Web 的 UI 状态，结构在三条线间变过；描述符折叠是 DSH 自己恢复子 Agent 时用的同一函数，契约更稳。
- **为 `UNRECOGNIZED` 仍给一个默认 persona**：无法确定该给哪个 Role 的权限，宁可不给并拒绝写入。
- **把整个围栏挪进 guard**：guard 必须同步，读不了文件系统；DSH 实践文档也写明需要等待的判断走 `tools/pre-execute`。
- **在 `production-intent.ts` 直接导入 `ToolArgsError`**：会把 `@deepseek-ai/dsh-tools` 带进浏览器包，而它不在 shell 的基线模块表里。

## Consequences

- 围栏对 Role 子 Agent 的识别不再依赖插件加载时机：错过事件的子 Session 在第一次工具调用时从自身日志折叠。
- 标签被篡改或来自未来版本的 `oh-story:` 子 Agent 无法写文件，模型会收到「无法确认它是哪个 Role」的拒绝。
- 插件热替换或卸载时，已运行的 Role 子 Agent 的 persona 与工具限制会被撤销。
- 拆文围栏的字面部分不再受监听器顺序影响。

## Verification

- `tests/role-identity.contract.test.ts`：用 DSH 的 `snapshotSubagentDescriptor` 与真实 `SessionStore` 写描述符，序列化后作为 seed 建新 Session（模拟恢复），插件未听到事件也能读出 `chapter-extractor`；带 `oh-story:` 的退役 Role 名判为 `UNRECOGNIZED`；顶层 Session 不折叠。
- `tests/native-hooks.test.ts`：未知 Role、多余字段的描述符、`version: 4` 三种情况都拒绝 `write` 与 `apply_patch`、放行 `read`；未观察到事件时从子 Session 自身日志读出 Role；guard 与 pre-execute 的理由一致，各种等价路径写法不误拒；排在前面的监听器直接 `allow` 时 guard 仍拒绝；`registerOhStoryHooks` 注册了 guard；拒绝带 `info`。
- `tests/role-tool.test.ts`：persona 以 `PERSONA_PREFIX_SECTION` 与 `interpolate: false` 注册；`RoleAgents.dispose()` 撤销 section 与限制且幂等；缺失工具只记一次、不为另一平台 shell 记录；未打包 Role 抛 `ToolArgsError`。
- 打包冒烟 `pnpm test:dsh:next`、`pnpm test:dsh` 覆盖 Role 端到端流程（结果见本次提交的 PR 说明）。
