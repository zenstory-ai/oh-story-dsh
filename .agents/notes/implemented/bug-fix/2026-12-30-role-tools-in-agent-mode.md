# Agent Note: Agent Mode 里按注册表查工具

Status: implemented

筛选方式与参考工具的防冒名检查已被 [跟随 DSH 的实时状态](../architecture/2026-12-31-agent-tools-follow-dsh-state.md) 取代。

改正 [Role 子代理按自身作用域继承工具](2026-12-07-role-tools-from-preset-scope.md) 里的查找方式，外层作用域的判断不变。

## Problem

在 DSH 的 Agent Mode（预设 `ptc`）里，模型只直接调用 `run_code`，其余工具从程序里调用。`tools.get(name, scope)` 按「模型能直接调用什么」回答，于是除 `run_code` 外都查不到：

- `oh_story_role` 认为会话没有 `read`，拒绝派出任何要读项目的 Role。
- `oh_story_bundled_reference` 的防冒名检查查不到自己，把正版当成被顶替而拒绝。

已发布的 0.2.1 在 `0.3.0-rc.4` 与 `0.4.0-rc.2` 上都能复现。`0.4.0` 默认仍是 Standard，`0.4.1-alpha.1` 起 Agent Mode 成为默认。打包测试的模拟模型只会直接调用工具，所以一直没有发现。

## Decision

- 两处都改用 `tools.getRegistration(name, scope)`，它按注册情况回答，与会话模式无关。
- 打包测试新增 `agent-mode-tools`：用 `ptc` 预设建会话，跑一遍 Role 与生产意图两个工具。模拟模型看到请求只声明 `run_code` 时，把调用写进程序。

- 打包测试在 Linux 上改装到 `~/.cache` 下的临时目录。DSH 的 Linux 沙箱给 `run_code` 换上空的 `/tmp`，装在 `/tmp` 里的 DSH 会找不到自己的程序入口。通过 `npx` 正常安装不在 `/tmp`，不受影响。

## Alternatives considered

- 保留 `get` 作后备。`getRegistration` 在 `0.3.0-rc.*` 里不存在，后备能兼容旧宿主；但这一版的宿主范围从 `0.4.0-rc.2` 起，后备分支永远走不到。
- 让全部打包场景在两种模式各跑一遍。覆盖最全，但「写作时实时显示」在 Agent Mode 下本来就没有，会一直失败。

## Consequences

- 两种会话模式都能派出 Role、读取内置参考资料。
- Agent Mode 里正在写的章节仍不会实时显示：文件内容在 `run_code` 的程序文本里，`file-activity.ts` 不解析它，要等写入完成。后由 [Agent Mode 的实时预览与 DSH 0.4.1-alpha.1](../process/2026-12-30-agent-mode-preview-and-dsh-0.4.1-alpha.1.md) 解决。

## Verification

`pnpm test:dsh` 的 `agent-tools` 与 `agent-mode-tools`；`role-tool.test.ts`、`role-tool-context.contract.test.ts`。
