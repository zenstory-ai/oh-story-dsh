# Agent Note: 用 DSH 的服务回答宿主问题，不再自己猜

Status: implemented

## Problem

对照 DSH 0.4.x 文档的审计发现，Host 侧有几处自己推断 DSH 已经给出答案的事实：

- 工作台路由用 `session.header.cwd` 当工作目录。会话移到 worktree 后，header 仍是启动时的目录，列出和保存的是另一份文件。
- 媒体是否能本机直读，靠「路径在本机存在、大小相同」判断。远程项目在本机同路径有镜像时，会播放本机的旧文件。
- 找命令时启动 `which`/`where`；没有子进程服务时退回 `execFile`，而唯一会用到结果的 `oh_story_media_run` 本身就需要该服务。
- 生成的适配器配置放在自建的 `~/.cache/oh-story-dsh-<uid>`；启动环境来源用手写类型转换读取，出现新的来源名会当作可信。
- macOS 的 `/usr/bin/python3` 在没装开发者工具时是占位程序，启动插件就会弹出安装对话框。
- 游戏预览的 CSP 按 Host 根路径写。代理在子路径下提供 DSH 时，预览自己的脚本被拦截。

## Decision

- `src/working-directory.ts` 的 `sessionWorkingDirectory` 是读取工作目录的唯一写法：先问 `workingDirectory.get(session)`，没有该服务时才用 header。`workingDirectory.host(session)` 有值时工作台路由回 409 `oh-story/session-remote-host`，因为项目文件不在本机。
- 直读媒体前要求 `processPathFromHostPath` 有映射，且映射解析回同一路径。真实路径的包含检查和大小检查保留。
- 命令查找用 `subprocess.resolveExecutable`。没有子进程服务时一律报「不可用」。
- 适配器配置写到 `dshPath("cache", "oh-story")`。DSH 不接受项目 `.env` 里的 `DSH_*`，bwrap 沙箱也能读到这个目录。所有者、符号链接和原子替换检查不变。新增设置 `dramaAdapterConfig`，优先于环境变量；设置来自 profile，不会来自项目，所以不走项目 `.env` 检查。
- 启动环境用 `@deepseek-ai/dsh-launch-environment` 的类型，只信任 `process` 与 `user-env`，其他来源都按项目处理。服务或条目不存在时仍按进程环境处理，与 DSH 的 `launchEnvironmentOf` 一致。
- macOS 上先运行 `/usr/bin/xcode-select -p`，失败就跳过 `/usr/bin/python3`。它在同样的条件下失败，且不弹窗。
- 浏览器在列目录请求里报告自己看到的路径前缀（`base`）。Host 只接受普通路径字符，把它签进预览令牌，再写进 CSP。

## 工作区文件上限

`workspaceFileLimit` 取代固定的 1000，`editorMaxBytes` 也改为即时生效。两者每个请求读一次。默认值按实测选定：Apple 芯片的 Mac，DSH 自带的本机文件系统，每章各有正文、细纲和追踪文件，取 5 次的中位数。

| 文件数 | 列一次（0.4.0-rc.2 / 0.4.1-alpha.1） | 响应大小 |
| --- | --- | --- |
| 900 | 59 / 67 ms | 114 KB |
| 3000 | 165 / 240 ms | 378 KB |
| 9000 | 446 / 498 ms | 1.1 MB |
| 30000 | 1987 / 1743 ms | 3.7 MB |

会话运行时客户端每 4 秒列一次，上一次没回来就跳过。默认 10000 够三千章的连载，每次约半秒。上限 30000 仍不到刷新间隔的一半。

## Alternatives considered

- **全部改用 `readByteRange` 传媒体**：只为修正判断没有必要，本机播放还会多一层缓冲。
- **由 Host 从 `X-Forwarded-Prefix` 取前缀**：DSH 只要求代理保留 Host 并去掉前缀，不保证有这个头。
- **在 DSH 自动生成的设置页显示新设置**：两条线都没有客户端渲染它，所以两个数字设置加在插件自己的表单里；`dramaAdapterConfig` 只供高级用户写进 profile。

## Consequences

- `@deepseek-ai/dsh-home-paths` 成为新的 peer，它是 `dsh` 的直接依赖。旧的 `~/.cache/oh-story-dsh-*` 目录不再使用，可以手动删除。
- 工作台不能打开运行在远程主机上的会话。
- 媒体工具、Hook 与 Skill 覆盖检查里剩下的 `header.cwd` 应改用同一个函数。

## Verification

- `tests/workspace-route.test.ts`：移动后的会话、远程会话、镜像文件、即时上限、路径前缀与非法前缀。
- `tests/host-python.test.ts`、`tests/drama-adapters.test.ts`、`tests/media-credentials.test.ts`、`tests/media-run-tool.test.ts`：占位程序、命令查找、缓存位置、设置优先级、未知来源。
- `tests/workbench-limits.test.tsx`：表单范围与 Host 一致，保存、拒绝和提示。
