# Agent Note: 在制作详情中配置 DSH 媒体凭据与模型名

Status: implemented

## Problem

[#112](https://github.com/zenstory-ai/oh-story-dsh/issues/112) 的[工作台显隐](2026-11-17-workbench-settings.md)已经实现。制作详情能列出缺失的 Key 和模型名，但只能通过启动环境补齐。用户在 DSH 模型设置保存的同名 Key 也没有进入媒体脚本。即使模型名和地址不受 shell 的密钥过滤，保存在 DSH 中的值也不会自动进入子进程。

## Decision

- 界面按服务商列出用途和状态，点「编辑」再填 API 密钥、模型、音色和 API 地址。同一份清单（`media-service-catalog.ts`）用于短剧和视频的「制作详情」、插件页与「工作台设置」；后两处点开才检查，因为检查会启动 Python。变量名只在悬停提示和折叠的说明、诊断里出现。一个字段有新旧两个变量名时只显示一项，保存写入脚本优先读取的那个，移除时清掉所有已保存的旧名。密码框输入 Key，文本框输入模型名、地址等选项，重新编辑时一律留空；填写的值只在输入框里，不进入 React 状态。界面说明同名配置跨项目共享，DeepSeek 对话模型本身不生成媒体。
- 通过 DSH `connection.fetch.register` 挂载 `POST /api/oh-story/media-settings`。宿主 `0.3.0-rc.4` 的 `ConnectionFetchMethod` 只允许 GET、HEAD、POST。请求用 JSON 的 `action` 区分保存和移除。Host 只接受内置短剧适配器和视频解说列出的名称，拒绝空值、控制字符和超过 4096 个字符的值。服务错误不带原始异常返回或写入路由日志。
- `media-credentials.ts` 通过 `ctx.get("credentials")` 调用 DSH 的凭据服务。按名称保存的引用优先于启动环境，移除后恢复下层来源。宿主缺少该服务时只读环境变量。读取失败时停止操作，避免切换到其他账号。界面和 Host 都遵守每个引用的写权限。预检只向浏览器报告配置状态、来源、是否为密钥及是否可写，不回传值或掩码预览。服务地址由 Host 校验，短剧要求 HTTPS，配音和转写允许 HTTP(S)，均拒绝含登录信息的地址。写入成功和 `credentials/reference-updated` 事件均使两类预检缓存失效。
- 沿用[媒体脚本工具与审批](2026-12-13-media-keys-through-plugin-tool.md)。`oh_story_media_run` 每次执行重新解析脚本所需的设置，通过 DSH 子进程的显式环境传入。配音和转写使用各自的名称清单，包括 `TTS_MODEL`、`FISH_MODEL`、`FISH_TTS_MODEL` 和 `ASR_MODEL`。输出遮蔽密钥值，保留非密钥模型名等诊断信息。
- DSH 子进程默认继承普通环境变量。工具在启动脚本前检查每项来源，拒绝将项目外的 Key 发往项目 `.env` 指定的地址，也拒绝由项目 `.env` 指定 `OH_STORY_DRAMA_ADAPTER_CONFIG`。工作台保存或启动前显式导出的可信地址可以覆盖项目地址。
- 给媒体子进程注入允许的配置前，清除来自项目的其他环境项，防止项目更改 Python 启动行为。媒体探测、脚本和内置适配器共用从宿主 `PATH` 绝对目录解析的 Python 路径，避免 Windows 优先从会话目录查找解释器。内置适配器配置在用户缓存目录里生成（现为 [DSH 的缓存目录](../architecture/2026-12-31-host-services-instead-of-guesses.md)），每次执行前按文件路径串行写入，通过独立暂存文件原子更新，避免项目临时目录覆盖命令或并发预检互相干扰。
- 视频脚本在隔离的 Python 中运行。先让 Python 读取配置，再用 `os.unsetenv` 从原生环境删除 Key，脚本仍可查自己的 `os.environ`，FFmpeg 等辅助程序不会继承这些 Key。Windows 下视频脚本从已安装的 Skill 目录启动，文件参数按会话目录转成绝对路径，避免从项目目录搜索辅助程序。
- 显式指定配音引擎时只传该引擎的配置。自动选择时保留上游优先级，选中地址不可用就停止。短剧批次可跨供应商，失效的基础地址显式置空，让对应适配器拒绝执行，避免改用默认地址或阻断其他供应商。

## Alternatives considered

- 仅在启动 DSH 前导出环境变量。旧路径仍能使用，但无法在工作台即时补齐或复用 DSH 中保存的同名配置。
- 在项目或浏览器偏好中再保存一份。项目文件会随作品流转，浏览器偏好也不属于执行脚本的宿主，均不适合保存供应商 Key。

## Consequences

同一 DSH 凭据存储中的同名引用共享变更。移除一个 Key 会影响使用它的其他工作台和模型。修改接口地址可能改变接收 Key 的服务，用户应只配置可信地址。工作台保存后通过同源 BroadcastChannel 只通知变更的名称，相关面板重新检查。没有该接口时保留页内通知和窗口重新聚焦刷新。保存配置不会实际调用供应商，也不代表该服务已通过认证。

## Verification

- `media-credentials.test.ts`、`workspace-route.test.ts` 覆盖白名单、值校验、来源优先级、缓存刷新、无服务回退和不泄露值。
- `drama-adapters.test.ts`、`media-run-tool.test.ts` 核对各脚本的设置范围、真实子进程接收的环境与密钥脱敏。
- `media-services.test.tsx` 核对清单与白名单一致，检查来源、输入类型、保存、移除、出错保留和跨面板刷新，并确认折叠时不出现变量名。打包冒烟 `media-settings` 在隔离的 DSH Web 中保存和移除假 Key，检查两类预检和页面均无明文。
