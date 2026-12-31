# Agent Note: Agent Mode 的实时预览与 DSH 0.4.1-alpha.1

Status: implemented

## Problem

DSH `0.4.1-alpha.1` 与插件有两处契约不同，且新会话默认进入 Agent Mode（预设 `ptc`）。

- `FileSystem.writeText` 的版本保护从直接传条件改为 `{ createMode, expected }`。`0.4.1` 拒绝旧写法；`0.4.0` 不认识新写法却不报错，直接覆盖文件。
- 会话快照的 `pendingSubmissions` 换成 `inbox`，读旧字段会让整个工作台崩溃。
- Agent Mode 里文稿内容在 `run_code` 的程序文本中，编辑器看不到正在写的章节。

## Decision

- 新增 `alpha` 宿主线，默认线不变。两处契约差异各放进一个 shim，写入保护按宿主 `dsh-fs` 是否导出 `isFsCreateMode` 选写法。
- `program-calls.ts` 从流式的程序文本里读出写文件调用，只读字面量，只认必定执行的位置，读不懂就停在那里。结果只用于预览，不用于保存或判断。
- 程序做了读文件以外的第一个调用后，工作台只跟随 DSH 已派发的调用。否则先跑 Role 再写文件的程序，会让编辑器在 Role 运行的几分钟里一直停在还没写的文件上。
- 每个读出的调用用 `<run_code id>:program:<序号>` 作标识；DSH 派发对应的嵌套调用后沿用同一标识，编辑预览因此始终以原文为底，不会把替换做两遍。
- 桥接说明与 Role 前言要求 Agent Mode 用 `tools.write` / `tools.edit` 写文稿，并把内容按行写在调用里。Role 与媒体工具的说明提醒设置 `timeoutMs`。
- 自动试跑新版 DSH 时按补丁版本比较。原来按小版本比较，声明 `0.4.1-alpha.1` 后会漏掉 `0.4.0-rc.3`，而它在支持范围内。

## Alternatives considered

- 用现成的 JavaScript 解析器。它们不接受写到一半的程序，还会明显增大浏览器包。
- 读不懂时撤回已显示的文字。需要额外恢复编辑器的旧内容；程序写完即执行，停在原处的时间很短，执行后会显示真实内容。
- 两条线都传新写法。`0.4.0` 会静默覆盖他人的改动，不可接受。

## Consequences

- 先声明变量再写入时，文件名出现前没有可显示的内容；`apply_patch` 和循环里的写入也不预览。
- 程序可以用 `node:fs` 直接写文件，绕过大纲检查与拆文批次限制。插件的工具守卫拦不住，只有 DSH 沙箱能限制。
- 顶层会话派出的 Role 和媒体脚本在后台运行，不受 Agent Mode 的 10 分钟上限影响，见 [Role 与媒体任务在后台运行](../feature/2026-12-31-background-roles-and-media-runs.md)。只有必须原地等结果时（例如 Role 自己调用媒体脚本）才受限。
- 真实模型实际会写出什么形式的程序尚未验证，`pnpm test:dsh:real` 没有运行。

## Verification

`program-calls.test.ts`（含逐字符截断）、`file-activity.test.ts`；`pnpm typecheck:hosts`；`pnpm test:dsh` 与 `pnpm test:dsh:alpha`，其中 `agent-mode-writing` 在两条线上检查 Agent Mode 的实时预览与大纲检查。
