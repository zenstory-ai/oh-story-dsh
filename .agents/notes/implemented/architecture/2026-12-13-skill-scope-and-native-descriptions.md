# Agent Note: Skill 作用域与被替换 Skill 的描述、上游复审锁

Status: implemented

## Problem

架构评审 M4 与 M5：

1. 插件替换了五个 Oh Story Skill 的正文（`story`、`story-setup`、`browser-cdp`、`story-long-scan`、`story-short-scan`），却照搬上游的 `description`。DSH 的 Skill 目录只给模型看描述，于是模型读到「启动本地 Dashboard」「检查更新」「为 Claude Code / OpenCode / … 部署」「提取 auth tokens」等 DSH 版正文已经删掉的承诺，按描述选中后再发现做不到。
2. 被替换的正文是按某个上游版本改写的。上游改了这些 `SKILL.md`，或改了桥接里转述的 `story-setup/references/templates/CLAUDE.md.tmpl`「与作者协作」一节，同步流程不会提醒复审，DSH 版会悄悄落后。
3. 四套 33 个 Skill 全部注册在全局层，所有 Agent 都收到同一份目录，包括 Role 子 Agent。
4. frontmatter 用正则解析，任何一个 `SKILL.md` 解析失败，`list()` 就整体抛错；DSH 对抛错的 provider 只记一条警告并跳过整个 provider，用户会一次失去整套 Skill。

## Decision

- **描述与正文成对**：`DSH_NATIVE_SKILLS` 的每项改为 `{ description, body }`。`list()` 与 `get()` 都经 `dshSkillDescription(name, upstream)` 发布 DSH 版描述，其余 Skill 仍用上游描述。新描述只写 DSH 版正文真正做的事，并保留原触发词。
- **上游复审锁**（`tests/support/reviewed-upstream.ts`）：`REVIEWED_NATIVE_SKILLS` 记下五个被替换 `SKILL.md` 评审时的 sha256，`tests/skill-provider.test.ts` 对 vendored 副本逐一比对，键必须与 `DSH_NATIVE_SKILLS` 完全一致。模板不随包发布（它是给其他宿主的配置胶水），所以 `REVIEWED_UPSTREAM_SECTIONS` 记录该模板「## 与作者协作」一节的 sha256（上游 `e0b7f2d7ec55` 计算，与上游 HEAD `305561ae` 一致）。`pnpm assets:sync:story` 在复制前调用 `reviewedUpstreamProblems`，一节缺失或变化就停下，提示先复审 `DSH_SKILL_BRIDGE` 的作者协作条目。
- **frontmatter 用 YAML 解析**（`yaml@2.9.0`，构建时打进 Host bundle，不是 peer）：要求映射、kebab-case `name` 与非空 `description`；`user-invocable` 只有 `false`/`"false"` 视为关闭。`list()` 逐文件捕获错误，坏文件交给 `onSkip`（`apply` 接到 `context.logger("oh-story").warn`），返回 `{ candidates, complete: false }`。三条线都支持 `SkillProviderObservation`，DSH 对不完整的结果不缓存，下次查找会重试。后来改为与 DSH 自带的 `skill-office` 一致：文件缺失或内容无效不会自行恢复，跳过该 Skill、每种失败只报一次，结果仍算完整；只有可能恢复的读取错误才返回 `complete: false`。
- **描述字节**（以 DSH 实际发布的描述计，`list()` 输出逐条 UTF-8 求和）：之前 33 个 Skill 共 14,224 字节；之后 13,730 字节（−494，−3.5%）。五个被替换 Skill 由 1,554 降到 1,060 字节：`story` 267→196、`story-setup` 362→229、`browser-cdp` 419→195、`story-long-scan` 245→218、`story-short-scan` 261→222。其余 28 个是上游原文，插件不改。
- **作用域：仍注册在全局层。** 事实核对：
  - DSH 目录逐条截断上限 500 字符（三条线 `tool-skill` 的 `DEFAULT_CATALOG_DESCRIPTION_MAX_LENGTH`），当时本插件描述都在上限内（NovelToGame 0.10.0 的五个后来超出，由 `DSH_GAME_DESCRIPTIONS` 换成更短的版本，测试检查全部 33 个），成本就是上面的字节数，每个会话首轮注入一次，变化时追加替换消息。
  - Role 子 Agent 的成本与宿主线有关：0.2.2-rc.5 上，`skill` 工具被隐藏或遮蔽的 Agent 不收目录（`tool-skill/README.md`「omitted entirely when … the skill tool is hidden or shadowed」），Role 的工具白名单不含 `skill`，所以 Role 不付这笔钱；0.2.3-alpha.4 与 0.3.0-rc.1 改为「a scope that restricts or shadows the tool still receives the catalog」，Role 子 Agent 也会收到约 13.7 KB 目录。评审 M5 关于 Role 子 Agent 的成本只在较新的两条线成立。
  - 为什么现在不按 preset 注册：外部插件只能在自己的 Cordis 上下文里 `registerProvider`，落到全局层；进入 preset 作用域要求插件作为 preset standing composition 的一部分挂载，这需要用户改 preset 配置或 DSH 提供插件声明作用域的机制，三条线都没有。按 Agent 过滤目录也不行：目录由 DSH 的 `tool-skill` 统一生成，provider 的契约 `SkillLookupOptions` 只有 `cwd` 与 `signal`（0.3.0-rc.1 加了 `host`）；`scope` 虽然随同一个选项对象传进来，但 `SkillViewOptions` 的注释写明它只供 registry 选层、provider 只能读 `SkillLookupOptions`，依赖它就是依赖未承诺的实现细节。
  - 上游请求（待向 DSH 提）：允许插件 manifest 声明 Skill provider 挂到哪些 preset，或让 `SkillLookupOptions` 带上查看者的 scope，供 provider 对 Role 这类窄用途 Agent 返回子集。

## Alternatives considered

- **缩短上游描述**：28 个上游 Skill 的描述是上游触发词设计的一部分，改它们等于改 vendored 资产，违背「不手工修改上游资产」。
- **把 33 个 Skill 合并为四个入口 Skill**：能大幅减少目录，但破坏 `/story-long-write` 等直接调用与上游文档。
- **只在 `get()` 换描述**：DSH 目录用的是 `list()` 的摘要，模型选择 Skill 只看目录，必须两处都换。

## Consequences

- 上游改了五个被替换 Skill 的任一个，`pnpm test` 失败；改了模板那一节，`pnpm assets:sync:story` 在复制前失败。两处都要先复审 DSH 版，再更新哈希。
- 一个坏的上游 `SKILL.md` 只让那一个 Skill 消失并留一条日志，其余照常。
- Role 子 Agent 在 0.2.3+ 线上的目录成本未减，等待上游机制。
- `yaml` 是 CommonJS 包，内部 `require("process")`/`require("buffer")`。打进 ESM Host bundle 后走 esbuild 的 `__require` 垫片，没有真 `require` 时抛 `Dynamic require of "process" is not supported`，DSH 报 `failed to import`，整个插件在三条线上都不激活，而跑 `src/` 的单测全部通过。构建因此给 Host bundle 加 `createRequire(import.meta.url)` 横幅，并在构建末尾像 DSH 一样 `import()` 产物、检查 `name`/`apply` 导出；以后任何打进来的 CommonJS 依赖出同类问题，`pnpm build` 直接失败。

## Verification

- `tests/skill-provider.test.ts`：YAML 引号、转义与 `---\n---` 正文；坏文件被跳过并返回 `complete:false`、`onSkip` 收到路径；五个 Skill 的 `list()`/`get()` 都发布 DSH 版描述、比上游短、不含「Dashboard」「检查更新」「auth tokens」等承诺；哈希锁与 `DSH_NATIVE_SKILLS` 键一致；复审锁在模板一节缺失与变化时报告问题。
- 全部 33 个 `SKILL.md` 用新解析器解析，无一被跳过。
- `scripts/build-dsh-plugin.ts` 的导入检查：去掉横幅时构建以 `Built Host entry fails to import as an ES module … Dynamic require of "process"` 失败，恢复后通过；随后 `pnpm test:dsh:next` 与 `pnpm test:dsh` 用打包产物跑通。
