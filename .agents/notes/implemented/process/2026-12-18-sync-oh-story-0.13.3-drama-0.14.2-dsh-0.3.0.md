# Agent Note: 同步 Oh Story 0.13.3、Drama Skills 0.14.2 并切默认宿主至 DSH 0.3.0-rc.3 / 0.3.0-rc.4

Status: implemented

## Problem

1. 上游 Oh Story 发布 `v0.13.3`（`0a4ad741645db4bbb3de5ca6a0c5696894d97501`，`agents_version` 47 → 48，#178）：题材包扩至 62 份（38 长篇 + 24 短篇）且 5 个旧包名改名；`story-review` 与 `story-deslop` 解耦分工（审稿只诊不改，去味默认改稿）；`story-long-scan`、`story-short-scan` 改为从简介或原文举证；`story_hook_core.js` 的收尾标记新增「全本完」。
2. 上游 Drama Skills 发布 `v0.14.2`（`9b25bffe7b40afc7b6f166fc6732cb63b7785ee1`，#180）：新增可灵 Kling 4.5 Preview 视频提示词模型卡 `kling-4.5-preview.md`，并在 `creator_markdown_check.py` 与 `production_tool.py` 中内联共享 `ref_slots` 逻辑，对设定图漏挂首帧 `输入参考图` 或未改绑实图给出非阻断提醒；上游 `examples/creator-first/EP001` 的 `分镜.md` 与 `视频提示词.md` 同步更新示范写法。
3. DeepSeek Harness 在 npm 上已将 `latest` 推进到 `0.3.0-rc.3`（#179），`next` 推进到 `0.3.0-rc.4`（`alpha` 为历史旧版 `0.3.0-alpha.1`），而本仓库默认线仍停在近一个月前的 `0.2.2-rc.5`，且 `0.2.3-alpha.4` 从未晋升稳定线、已被 `0.3.0` 取代。
4. `0.1.33` 已将插件级 `trustedHosts` 标为弃用且不再生效，并预告在下一版删除。

## Decision

- 从干净的 tag worktree 同步 Oh Story `v0.13.3` 与 Drama Skills `v0.14.2`；同步更新 `scripts/demo-fixtures/drama/让你管账号/剧集/EP001/` 与 `sources.json`；`check-drama-parity.ts` 与 `skill-provider.test.ts` 将 `kling-4.5-preview.md` 加入必需资产；按 `reviewed-upstream.ts` 守卫逐项复核 `story`、`story-long-scan`、`story-short-scan`、`story-setup` 的上游改动并同步更新 `DSH_NATIVE_SKILLS` 及哈希 pin；`native-hooks.ts` 同步「全本完」收尾识别。
- 宿主线在 `dsh-hosts.json` 切换为 `default = 0.3.0-rc.3`（npm `latest`）与 `next = 0.3.0-rc.4`（npm `next`），`dev` 同步到 Cordis `4.2.1`、Schemastery `3.20.1`，`@deepseek-ai/schemastery` peer 收紧到 `^3.20.1`；正式淘汰 `0.2.2-rc.5` 与 `0.2.3-alpha.4`（删除 `compat/hosts/alpha`，旧宿主 `<0.3.0-rc.3` 在 README 兼容说明中指向固定插件 `0.1.33`）。
- 逐包比对 31 个 `@deepseek-ai/*` 依赖产物确认：`0.3.0-rc.1 → rc.3` 全部 JS/CSS 字节一致（仅 2 处 `.d.ts` 文档链接更新）；`0.3.0-rc.3 → rc.4` 全部 `.d.ts` 字节一致（仅 `dsh-client-ui-tool/lib/client.js` 新增 Office 工具行渲染）。
- 按 `0.1.33` 写入的退出条件清理 `0.2.2` / `0.2.3` 兼容层：
  - 删除 `src/dsh-compat.ts` 与 `tests/dsh-compat.test.ts`：`production-tool.ts`、`reference-tool.ts`、`role-tool.ts` 直接传 `defineTool({ host: "independent" })`；`native-hooks.ts` 与 `skill-shadowing.ts` 直读 `exec.host` 与 `tool-arguments.ts` 中的强类型 `baseToolName`；`isChildSessionHeader` 独立放入零运行时依赖的 `src/session-origin.ts`（避免 `workspace-route.ts` 间接引入 `@deepseek-ai/dsh-subagent`）；`workspace-route.ts` 直接调用 `context.on("webserver/request", ...)` 与 `context.webServer.register({ ..., auth: "anonymous" })`。
  - 删除 0.2.2-rc.5 样式回退链：移除 `src/client/workbench-stylesheet.tsx`、`/api/oh-story/workbench.css` 路由、`webserver/index-inject` 注入与 `lib/workbench.css` 独立文件，全部样式统一由 DSH 渲染器从 `meta().stylesheets` 安装。
  - 删除 `dsh-dom-contract.ts` 中的 `[data-sidebar-chat]` 回退路径，并将台账收口为 `rc3` / `rc4` 两列；删除 `scripts/native-dsh-helpers.ts` 中的 `session/modelCatalog` 旧端点分支。
  - 测试辅助 `tests/support/session-store.ts` 迁移至 0.3.0 的 `@deepseek-ai/dsh-session-store` + `@deepseek-ai/dsh-session-data`（`ArraySessionData` + `SessionDataService`）。
- 按 `0.1.33` 预告删除已弃用的 `trustedHosts` 配置项、`checkDeprecatedTrustedHosts` 与 `assertTrustedWorkspaceAuthority`。

## Alternatives considered

- **保留 `0.2.2-rc.5` 作为非默认兼容线再过渡一版**：虽可让老 `0.2.2-rc.5` 用户升级 `0.1.34`，但需长期背负全套 `0.2.2` 兼容垫片、重复 CSS 路由与 3 条 CI 冒烟矩阵，且 `0.2.2-rc.5` 发布已近一月，旧环境继续固定 `@oh-story/dsh@0.1.33` 已足够稳定。
- **默认线暂留 `0.2.2-rc.5`、仅追加 `0.3.0-rc.3` / `0.3.0-rc.4`**：会让新用户默认安装已经过时的非 `latest` 宿主版本，与 npm 官方 `latest` 脱节。

## Consequences

- 新用户按 README 一键命令安装即用上官方最新 `latest`（`0.3.0-rc.3`），并同步覆盖 `next`（`0.3.0-rc.4`）；包体去掉重复的 `lib/workbench.css`，代码去掉全部跨线 `as` 强转垫片。
- 仍停留在 DSH `<0.3.0-rc.3` 或 Node.js `<24.22.3` 且暂不升级的环境需固定 `@oh-story/dsh@0.1.33`；配置里残留 `oh-story.trustedHosts` 的旧 profile 需移除该字段并改用 DSH 自身的 `client-connection.trustedHosts`。

## Verification

- `pnpm verify`：lint、typecheck、`typecheck:hosts`（`0.3.0-rc.4`）、4/4 上游 parity 校验、DSH 边界、`hosts:check`、release/upstream/hosts 脚本测试、全部单元/契约测试、构建与打包导入检查全绿。
- 打包原生 Chrome 冒烟：`pnpm test:dsh`（`0.3.0-rc.3`）与 `pnpm test:dsh:next`（`0.3.0-rc.4`）全场景通过。

关联 issue：#178（Oh Story 0.13.3）、#180（Drama Skills 0.14.2）、#179（DSH 0.3.0-rc.3）、#176（DSH 0.3.0-rc.2，已被 rc.3 取代）。

来源：zenstory-ai/oh-story-claudecode@0a4ad741645db4bbb3de5ca6a0c5696894d97501、zenstory-ai/drama-skills@9b25bffe7b40afc7b6f166fc6732cb63b7785ee1、deepseek-harness `0.3.0-rc.3` / `0.3.0-rc.4`
