# Agent Note: 同步 Oh Story 0.13.1 与 Drama Skills 0.14.0（v0.1.30）

Status: implemented

## Problem

1. 上游 Oh Story 发布 `v0.13.1`（`545d022adfe00484d98d415747db7210c8a787aa`），精修全 36 份长短篇题材包、新增 3 支零依赖 Node.js 校验与对标召回脚本（`validate_long_output.js`、`validate-short-output.js`、`recall_short_benchmark.js`），并升级 `build_architect_brief.js` / `build_writer_prompt.js` 与拆文管道。
2. 上游 Drama Skills 发布 `v0.14.0`（`028d8698c5ce18d66dba4d6e975fa82fb294869e`，对应 issue #162），新增 Kling 4.0 与 MAGI-2 视频提示词模型卡、统一全链路文档解析并收紧时长/交付规格/来源/语言标签等旧猜读规则、新增 `edit_tool.py check --plan-only` 剪辑单纸面预检与 MiniMax H3 `prompt_expansion_mode`。
3. 检查其余依赖与宿主线：NovelToGame `0.9.0`、video-recap-skills `0.9.0` 与 DeepSeek Harness（npm `latest`/`next` = `0.2.2-rc.5`，`alpha` = `0.2.3-alpha.3`）均无新版本发布。

## Decision

- 运行 `pnpm assets:sync:story` 与 `pnpm assets:sync:drama` 同步固定上游资产与 `manifest.json`：Oh Story 升至 `0.13.1`（`545d022adfe00484d98d415747db7210c8a787aa`，14 Skills、7 Roles、`agents_version` 47，226 个打包文件），Drama Skills 升至 `0.14.0`（`028d8698c5ce18d66dba4d6e975fa82fb294869e`，12 Skills、9 支 Python 脚本）。Oh Story `v0.13.1` 独立工作台文件（`story/assets/*`、`story/scripts/dashboard-server.mjs`）继续由现有 `ohStoryPlatformGlue` 排除，不引入独立 Web 服务。
- 更新 `scripts/demo-fixtures/sources.json` 与 README 中 Drama 样例来源提交至 `028d8698c5ce18d66dba4d6e975fa82fb294869e`（上游 `examples/creator-first/EP001` 五份文件内容与 0.13.0 字节一致）。
- 在 `packages/dsh-plugin/src/skill-provider.ts` 的 `short-drama-edit` 桥接中补充 `edit_tool.py check --plan-only` 纸面预检说明；在 `scripts/check-drama-parity.ts` 与 `packages/dsh-plugin/tests/skill-provider.test.ts` 中新增 Oh Story 0.13.1 三支新脚本与 Drama Skills 0.14.0 模型卡 / `--plan-only` 的随包契约校验。
- 保持 DSH 兼容范围（`>=0.2.2-rc.5 <0.2.3-0 || >=0.2.3-alpha.3 <0.2.4-0`）、NovelToGame `0.9.0`、video-recap-skills `0.9.0` 及 `native-hooks.ts` / `role-tool.ts` 不变（上游 7 个 Role 模板与 `story_hook_core.js` 运行时逻辑无破坏性变化）。

## Alternatives considered

- **仅同步 Oh Story 0.13.1、暂缓 Drama Skills 0.14.0**：减少一次改动面，但仓库已有待跟进 issue #162，且 Drama 0.14.0 样例无内容变化、与现有短剧工作台解析兼容，拆两次发版徒增发布成本。
- **在客户端短剧解析器 `drama-production.ts` 中同步收紧 `来源` 与 `时长` 为硬报错**：与 `creator_markdown_check.py` 一致，但会降低既有草稿在工作台画布里的导航宽容度；维持工作台导航宽容、由上游 `creator_markdown_check.py` 执行严格门禁是既有分层边界。

## Consequences

- 小说创作者在 DSH 中直接获得 36 份精修题材包与长短篇拆文校验/对标召回脚本；短剧创作者获得 Kling 4.0 / MAGI-2 模型卡与投产前 `check --plan-only` 纸面预检。
- 短剧既有草稿若使用 0.14.0 收紧的旧写法（如 `0:05` 时长、`Chinese` 语言名或剪辑单缺失交付规格），运行上游脚本时将按 0.14.0 契约直接报错提醒；已在 `CHANGELOG.md` 写明升级注意项。

## Verification

- `pnpm verify:release`（含 `pnpm verify`、`pnpm test:dsh` on DSH `0.2.2-rc.5`、`pnpm test:dsh:alpha` on DSH `0.2.3-alpha.3`）
- `node scripts/release.mjs check --tag v0.1.30` 与 `pnpm upstream:updates`

来源：zenstory-ai/oh-story-claudecode@545d022adfe00484d98d415747db7210c8a787aa、zenstory-ai/drama-skills@028d8698c5ce18d66dba4d6e975fa82fb294869e
