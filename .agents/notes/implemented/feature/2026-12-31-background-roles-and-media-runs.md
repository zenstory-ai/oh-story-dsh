# Agent Note: Role 与媒体任务在后台运行

Status: implemented

## Problem

Role 和付费媒体脚本常常比一次工具调用、一段 Agent Mode 程序能等的时间更长。调用被停止或超时，脚本就被杀掉，而供应商可能已经接单计费。工作台又以「当前回复结束」判断工作结束：文件不再刷新，正在生成的任务被标成「状态待确认」，还引导创作者重新生成。

## Decision

- **Role**：顶层会话派出的 Role 用 `delivery: "parent"` 启动后立即返回，结果由 DSH 作为 `subagent-settled` 消息送回。子代理调用，或宿主不保存会话时，仍原地等结果。
- **媒体脚本**：在 DSH Web 的顶层会话里作为 `ctx.jobs` 任务运行，归会话所有。同一会话里命令相同的任务还在运行时，直接返回它。会话重新打开时，把模型没有得知结局的任务补告诉它一次。
- **结局从会话日志读**：Host 投影 `ohStoryBackground` 折叠任务的登记与结束、Role 的结束消息。DSH 的任务列表在宿主关闭后就没有旧任务，Chat 只加载最近一段，两者都不能单独回答「后来怎样了」。脚本以非零码退出时，DSH 的任务状态仍是 `completed`，所以要看退出码。
- **进行中的状态从 DSH 读**：客户端 `jobs` 服务给出运行中与正在停止，会话列表给出子代理是否在运行。`jobs` 是可选服务；没有它时只看投影，工作台不能停止任务。日志里没有结局、任务列表里也找不到的任务，三秒后算作「状态未知」。DSH 崩溃时不会写下结局，没有这条规则，卡片会一直显示运行中。
- **任务与镜头的对应看命令**：`production_tool.py` 命令里出现的任务 ID 就是它在生成的任务。Agent 给批次另起名字时对不上，这时只要还有对不上的任务在运行，就不降级任何进行中的任务。
- **停止说实话**：工作台的「停止本机任务」调用 DSH 的 `job/kill`，只停本机进程。停止后任务归入「状态待确认」并提示可能已计费，不显示「已取消」。

## Alternatives considered

- **浏览器自己读会话事件**：两条线都给得出，但那段窗口留给对话渲染，长会话里既不完整也昂贵。
- **只用客户端 `jobs` 列表**：重启 DSH 后旧任务全部消失，旧卡片无法说明结局。
- **靠消息正文识别**：正文是给模型看的英文，会随 DSH 改变。

## Consequences

- 投影随会话里的媒体任务和 Role 数量增长，每项只有标识、命令和结局。
- 对不上名字的批次在工作台里不能停止，只提示去 DSH 的后台任务列表。
- 生成中的画面或视频不能在工作台再次提交；想要另一个版本，要等它完成或先停止。

## Verification

- `background-work-projection.test.ts`、`background-work.test.tsx`、`production-media-runs.test.tsx`、`tool-cards.test.tsx`；`media-run-jobs.contract.test.ts` 与 `background-roles.contract.test.ts` 用 DSH 真实写下的日志核对投影。
- `pnpm typecheck:hosts` 对两条线编译同一份源码。
- 打包冒烟 `background-roles` 与 `background-media` 检查会话空闲时文件仍会刷新、卡片从运行中变成真实结局，以及刷新页面后结局不变。它们尚未运行。
