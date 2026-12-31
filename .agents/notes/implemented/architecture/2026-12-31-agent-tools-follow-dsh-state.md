# Agent Note: Role、写作检查与媒体工具跟随 DSH 的实时状态

Status: implemented

## Problem

对照 DSH `0.4.0-rc.2` 与 `0.4.1-alpha.1` 的文档和源码逐项核对后，插件的 Agent 侧有几处仍按旧假设工作：

- 插件重载（更新、重新启用、改 `editorMaxBytes`）会撤销运行中 Role 的角色设定与工具限制，新实例不再补上。只读 Role 因此能写文件、跑命令，直到任务结束。
- story-researcher 拿不到 `web_search` 与 `web_fetch`。DSH 用 `AgentToolRegistry` 按 Agent 逐个发放这两个工具，从外层作用域查不到；`restrict()` 却接受它们。
- 参考资料工具带着 57 个路径注册在全局，每个会话都要背着它的参数说明。
- 写作检查、媒体工具与 Skill 覆盖检查读 `session.header.cwd`，那是会话创建时的目录。会话换到别的检出后，检查的是旧目录。
- 停止一次 Role 或媒体任务，记录里是普通失败。工具失败没有稳定的错误码。
- 追踪提交说明约 600 字，每写一次正文就完整发送一次，全部留在历史里。

## Decision

- **Role 接线**：`attach(agent)` 读出 Role 并接上角色设定、工具限制与参考工具。`agent/created` 监听器和加载时对 `agents.list()` 的一次遍历共用它，单个 Agent 失败只记日志。
- **继承哪些工具由 `restrict()` 回答**：在子代理上逐个名字试一次 `restrict({ allow: [name] })` 并立即撤销，留下没有抛错的。调用方 Agent 上只查 `read`，不试限制，否则会短暂限制正在运行的主会话。
- **参考工具注册在子代理自己的作用域**：只有读参考资料的 Role 带着它。自有作用域优先于外层，同名工具无法顶替它，原来的防冒名检查随之删除。
- **Role 身份在创建时读一次**：DSH 在 `agent/created` 之前写好描述符，所以 `resolveOhStoryRole` 用 `session.readEvents()` 读一次并记住结果，不再监听 `session/event`，也不再用已弃用的 `ownEvents()`。同步的写入保护读记住的结果。
- **当前目录统一从 `working-directory.ts` 取**：要动文件的检查与工具用 `ensure()`，与 DSH 的文件工具一致；只读的用 `get()`。会话选了别的执行主机时，Skill 覆盖检查到那台主机上查。
- **派发跟随用户设置**：深度取 `resolveMaxDepth()`，模型取 `subagentModelSelection.defaultRoute()`。
- **错误**：取消时先 `exec.signal.throwIfAborted()`；其余可预期的失败用 `OhStoryToolError` 带错误码，缺 Agent、服务或目录时用 DSH 的 `ToolContextUnavailableError`。媒体脚本启动失败只露出系统错误名（如 `EACCES`），异常原文可能含 API Key，不输出。
- **追踪说明每本书发一次**：消息来源里记下书与追踪状态，发送前查模型当前可见的历史。状态变化或说明已被压缩掉时再发。同一步里的多次写入由 `sentThisStep` 去重，因为那时说明还没进历史。硬伤提醒每次都发。
- **子会话只看 `origin`**：普通会话也可能记着 `parentSession`。

## Alternatives considered

- **用自有投影保存 Role 身份**：DSH 推荐这种做法，但要为一个字段新增 `sessionProjections` 与 zod 依赖。身份在创建后不变，读一次就够。
- **读不到日志时判为无法识别的 Role**：会让普通子代理也不能写文件，不采用。
- **用 `@deepseek-ai/dsh-fs-patch` 解析补丁**：要新增 peer。目前只放宽了补丁头前的空白；多匹配只会多查一次。

## Consequences

- 重载期间 Role 的工具限制和 chapter-extractor 的写入限制一直有效，只有角色设定和内置参考工具要等重载完成后恢复。chapter-extractor 需要读取工作区的检查在这段时间不生效，文件名和目录检查仍然生效。
- 压缩后第一次写正文会再收到一次完整说明。

## Verification

- `role-tool-context.contract.test.ts` 改用 DSH 真实的 `ToolsService` 与 `AgentToolRegistry`，覆盖重载恢复、网络工具、参考工具只给 Role、深度与模型、取消和错误码。同一套测试在两条宿主线的依赖上都通过。
- `native-hooks.test.ts`、`media-run-tool.test.ts`、`skill-shadowing.test.ts` 覆盖换目录、取消、缩进的补丁头与提醒次数。
- 打包冒烟的 `agent-tools` 与 `agent-mode-tools` 增加 story-researcher 一轮，检查它拿到网络工具，并检查主会话没有参考工具。
