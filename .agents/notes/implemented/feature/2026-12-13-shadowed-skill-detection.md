# Agent Note: 发现插件 Skill 被更近层的同名副本遮蔽

Status: implemented

选了执行主机的会话现在到那台主机上检查，见 [跟随 DSH 的实时状态](../architecture/2026-12-31-agent-tools-follow-dsh-state.md)。

## Problem

架构评审 H3：插件把四套 Skill provider 注册在 DSH 的全局层，而 DSH Web 的 Agent preset 在自己的作用域层挂载 `dsh-skill-filesystem`，读取项目的 `.dsh/skills`、`.agents/skills` 与用户的 `~/.dsh/skills`、`~/.agents/skills`。上游 `story-setup` 给其他宿主部署时恰好会往 `.agents/skills` 放一份 `story` 等 Skill。评审推断这份副本会替代插件为 DSH 改写的版本，且用户与模型都看不出来。

先核实层级规则（三条线 `packages/skill/skill/src/index.ts` 的 `SkillRegistry.collectFresh` 与类注释一致）：读取时合并全局层与查看者作用域链上的各层，**更近的层对同名条目直接胜出**，rank 只在同一层内排序。所以 preset 层的文件系统副本对该 preset 的所有 Agent 胜过插件的全局 provider，评审结论成立。三条线上 `skill` 工具的参数都是 `name`，查找都带 `{ cwd, signal, scope: agent }`；`SkillRegistry.snapshot()` 与 `SkillSummary.{name, provider, source, path}` 三条线都有；`dsh-skill-filesystem` 给出的 `path` 对目录式 Skill 是 `<dir>/SKILL.md`，对单文件 Skill 是 `<root>/<name>.md`。

## Decision

不改 Skill 名称（会破坏上游文档里的 `/story` 等用法），改为发现并告知：

- `src/skill-shadowing.ts` 的 `skillShadows(skills, published, agent, cwd, signal)` 用 `ctx.skills.snapshot({ cwd, scope: agent })` 读该 Agent 实际看到的目录，挑出「名字是插件发布的、胜出 provider 却不是插件的」条目。`PublishedSkills` 持有插件四个 provider 实例（`apply` 里只创建一次），缓存它们发布的名字。
- **工具调用前检查**：`tools/pre-execute` 挂 `createSkillShadowCheck`。只处理 `skill` 工具（按 `definition.origin` 取基础名）、有 Agent 与 cwd、参数 `name` 是字符串、且未绑定远程执行主机的调用。先让后续监听器决定；结果是 `allow` 且请求的名字被遮蔽时，改为 `ask`，`reason` 告诉模型将加载哪份副本、可能要求部署 agents 或用其他宿主的工具、先问用户；`displayReason` 给出 `en` 与 `zh`（DSH locale id 是 `zh`），写明副本路径与「重命名或删除 `<target>`」。其他监听器的 `deny` 原样保留；目录读取失败只记 `context.logger("oh-story").warn` 并放行（这是提示，不应挡住加载），已取消则抛出。
- **为什么是 `ask`**：三条线的 `PreToolDecision` 都只有 `allow`/`deny`/`cancel`/`ask`，`tools/pre-execute` 没有 additional context 通道（`additionalContexts` 只在 `PostToolDecision` 上）。`ask` 让用户仍可选择用自己的副本；`deny` 会让本地副本完全不可用，不合适。没有审批服务的环境（含所有子 Agent：DSH 的 `SUBAGENT_DELEGATION_CONTEXT` 写明需审批的操作自动拒绝）里 DSH 把 `ask` 当作拒绝，模型会收到 `reason`。
- **工作台横幅的服务端契约（G5 渲染）**：`GET /api/oh-story/skill-shadows?sessionId=<id>`，与其他 `/api/oh-story/*` 一样经 `connection.fetch.register` 挂载、走同一套 Host/Origin/Fetch Metadata 检查与 `workspaceRealmForSession`（缺 sessionId 400，会话不可用 404，子 Agent 与旁路会话 403，无 cwd 409）。响应 200：

  ```json
  { "shadows": [{ "name": "story", "provider": "filesystem", "source": "project-agents",
                  "path": "/book/.agents/skills/story/SKILL.md", "target": "/book/.agents/skills/story" }],
    "complete": true }
  ```

  `name` 被遮蔽的插件 Skill；`provider`/`source` 是胜出副本的 DSH provider 与发现来源（`project-dsh`、`project-agents`、`user-dsh`、`user-agents`、`custom` 等）；`path` 是胜出的 Skill 文件（provider 不给路径时省略）；`target` 是建议重命名或删除的对象——目录式 Skill 为其目录，单文件 Skill 为该文件；`complete: false` 表示 DSH 本次发现不完整（横幅应注明结果可能不全）。`shadows` 为空表示没有遮蔽。横幅文案建议与 `displayReason` 一致：「`<name>` 将加载 `<path>` 处的副本，而不是 oh-story-dsh 为 DSH 改造的版本。要用改造版，请重命名或删除 `<target>`。」

## Alternatives considered

- **把 provider 注册进每个 preset 的作用域**：插件拿不到 preset 的 standing composition 上下文，DSH 也没有让外部插件把 provider 放进别的作用域层的 API。
- **改名（如 `oh-story-story`）**：评审明确不做；上游 Skill 正文与用户习惯都依赖原名。
- **在 `list()` 里把本地副本过滤掉**：插件看不到也不应改写别的 provider 的结果；用户有时就是想用自己的副本。
- **只做横幅**：用户直接 `/story` 调用不经过工具，横幅能覆盖；但模型自行加载时只有工具调用前检查能在当场提醒。

## Consequences

- 有副本时，模型每次加载被遮蔽的名字都会触发一次审批；用户批准即加载副本。DSH 的 Skill 目录按 cwd/scope 缓存，检查不额外扫描文件系统。
- 远程执行主机上的项目 Skill 由该主机发现，本机目录不能代表它，所以绑定远程主机的调用不检查。
- 上游请求（尚未提出）：DSH 若提供「插件拥有的名字跨层保持」或在目录里标出被遮蔽的条目，本检查可以收缩为只读该标记。

## Verification

- `tests/skill-shadowing.test.ts`：用 DSH 真实 `SkillRegistry`，插件 provider 在全局层、模拟的文件系统 provider 在 preset 作用域层，证实 preset 的 Agent 看到副本（目录式与单文件 `target` 各一例）、作用域外的 Agent 看不到；`skill` 调用从 `allow` 变为 `ask`，`displayReason` 含 en/zh 与修复路径；非插件名、非 `skill` 工具、非字符串参数、已 `deny`、远程主机均不受影响；目录读取失败记日志并放行，取消时抛出；`complete: false` 原样透出。
- `tests/workspace-route.test.ts`：路由返回报告并以会话的 Agent 与 cwd 调用；缺 sessionId 400、未知会话 404、子 Agent 会话 403。
