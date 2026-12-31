# Agent Note: 媒体生成的 Key 经插件工具传给脚本

Status: implemented

## Problem

架构评审 H2（原标注「源码推导」，本次先核实）：README 让创作者在启动 DSH 前导出 `ARK_API_KEY`、`MINIMAX_API_KEY`、`OPENAI_API_KEY`、`FISH_API_KEY`、`ASR_API_KEY` 等，短剧 `production_tool.py run` 与视频解说 `tts.py`、`transcribe.py` 读这些变量。可 Agent 是在 DSH 的 shell 里跑这些脚本的。

核实结果（三条线逐一 `git show`，结论一致，评审成立）：

- `packages/subprocess/subprocess/src/env.ts`（dsh-v0.2.2-rc.5、dsh-v0.2.3-alpha.4、dsh-v0.3.0-rc.1）导出 `SENSITIVE_ENV_PATTERN = /KEY|PASSWORD|SECRET|TOKEN/i`、`DSH_ENV_PREFIX` 与 `scrubbedParentEnv()`；后者从 `process.env` 去掉匹配名字的变量。
- `packages/subprocess/subprocess-local/src/spawn.ts`：`childEnv(extra) = { ...scrubbedParentEnv(), ...extra }`，三条线相同。显式传入的 `SubprocessSpawnSpec.env` 叠在清洗后的环境之上，不再被清洗。
- `packages/shell/bash-local`：bash 子进程的 `env` 只有 `ENV_OVERRIDES`、`spec.env`、`spec.dshEnv`；`dsh-shell-env` 只允许 `DSH_*` 名字。
- 于是 `ARK_API_KEY` 等在 Agent 的 shell 里全部不可见，短剧付费生成与云端配音、转写从来拿不到 Key；而「制作详情」检查的是 DSH 进程本身的 `process.env`，照样显示「已配置」。
- 另一处相关事实：Linux 的 bubblewrap 沙箱给沙箱命令一个私有的空 `/tmp`（三条线 `sandbox-local` README），插件写在 `os.tmpdir()` 的内置适配器配置在沙箱里读不到。Seatbelt（macOS）与 Windows ACL 不限制读取。

## Decision

- **插件自己的工具 `oh_story_media_run` 运行需要 Key 的脚本**（`src/media-run-tool.ts`）：经 `context.inject(["subprocess"])` 注册，用 `ctx.subprocess.spawn` 起子进程，`env` 只放该脚本读取的 Key（`pickHostEnv`）。spawn 契约（`argv`、`cwd`、`stdio`、`env`、`signal`、`done`、`collected.*.readFrom`）三条线相同。
  - 只允许三项脚本：`short-drama-produce/scripts/production_tool.py`（仅 `run`、`run-batch`、`collect`，并强制 `--adapter-config` 为插件的配置路径，两种写法的其他路径一律拒绝）、video-recap `tts.py`、`transcribe.py`；参数里有 NUL 也拒绝。
  - 输出里出现的 Key 值（长度 ≥4）替换成 `[NAME redacted]`；结果只回报转交了哪些变量名。
  - 审批：`tools/pre-execute` 监听在其余监听放行之后返回 `ask`，Session 处于 `danger-full-access` 时不问（三条线的 sandbox 模式都是 `read-only`、`workspace-write`、`danger-full-access`，`user-approval` 在 `never` 策略下会拒绝 `ask`）。
  - 工具不声明执行主机模式（不同于插件的其他工具，它们声明 `independent`）。三条线里省略模式就是「只在本机运行」：0.2.3-alpha.4 `core/tools/src/contracts.ts` 的 `environment` 与 0.3.0-rc.1 的 `host` 注释写明，选择了其他主机的调用在策略之前以 `ENVIRONMENT_UNSUPPORTED` / `HOST_UNSUPPORTED` 失败（`pipeline.ts` 的 `resolveCallEnvironment` / `resolveCallHost`）；`switch` 样式给这类工具绑上 Session 选的主机从而触发该错误，`prefix` 样式只为 `bound` 工具派生带前缀的副本。Key 只在本机 DSH 进程里，而项目文件此时在远程主机上，所以远程选择下必须由 DSH 拒绝，而不是在本机对着过期或不存在的项目副本花钱。0.2.2-rc.5 没有执行主机，调用都在本机。最初实现曾声明 `independent` 并在 `execute` 里检查 `exec.host`；`independent` 工具的 `exec.host` 永远不会被设置，那个检查是死代码，复审发现后改为省略模式。
  - Skill 桥接改写：短剧 `prepare`/`confirm`/`status`/`audit` 仍在 shell 里跑，`run`/`run-batch`/`collect` 走工具；视频解说的云端配音与远程转写走工具；工具不可见时告诉创作者原因。两个桥接都提到 `load_workspace_dependencies`（三条线的 web-app bundle 都挂载了 `tool-workspace-dependencies`）。
- **预检按 DSH 自己的规则判断可见性**（`src/credential-env.ts`）：值导入 `@deepseek-ai/dsh-subprocess` 的 `SENSITIVE_ENV_PATTERN` 与 `DSH_ENV_PREFIX`（三条线都导出，故加为 peer），`visibleToAgentShell(name)` 与 `presentOnHost`。`DramaAdapterStatus.hostOnly` 与 `VideoPreflightStatus.hostOnlyKeys` 列出「DSH 进程已设置、Agent 的 shell 看不到」的变量，界面不再写「已配置」，并说明由 `oh_story_media_run` 传入。
- **探测经 `ctx.subprocess`**（`hostCommandProbe`）：预检、媒体工具与插件启动时的适配器预热都用 DSH 的子进程服务，看到的就是 DSH 子进程看到的环境；没有该服务的宿主最初退回 `execFile`，现已[改为一律报不可用](../architecture/2026-12-31-host-services-instead-of-guesses.md)。
- **适配器配置位置**：Linux 改到 `$XDG_CACHE_HOME`（须是绝对路径）或 `~/.cache` 下，macOS 与 Windows 最初仍在 `os.tmpdir()`，后续[工作台凭据配置](2026-12-20-media-credentials-in-workbench.md)将这两端也迁至用户缓存目录，现在[统一放在 DSH 的缓存目录](../architecture/2026-12-31-host-services-instead-of-guesses.md)。

## Alternatives considered

- **`spec.dshEnv` / shell env 注入**：`dsh-shell-env` 只接受 `DSH_*` 名字，脚本读的是供应商的标准变量名；即使改名，Key 也会出现在 Agent 可执行 `env` 的 shell 里，进入模型上下文。
- **把 Key 写进临时文件让脚本读**：模型可以 `cat` 该文件，Key 落盘，违背「不进模型上下文、不落盘」。
- **DSH credentials API**：三条线都没有供插件给子进程注入凭据的公开接口。
- **让创作者把变量改名为不含 KEY 的名字**：要改上游脚本（vendored，不可改），并让 Key 对模型可见。

## Consequences

- 付费生成多一次审批（完全访问模式除外），这是有意的：工具能花钱。
- 工具用 Host 的 Python（`hostPython`），不是 `load_workspace_dependencies` 装出的解释器；短剧与视频脚本只用标准库加 `ffmpeg`，目前没有差别。
- 预检只反映运行 DSH 的本机。当时的三条线没有稳定、非实验性的接口告诉插件某个 Session 选了哪个执行主机（0.4.0 起有 `workingDirectory.host`，[工作台路由已使用](../architecture/2026-12-31-host-services-instead-of-guesses.md)），所以界面一律注明「只检查运行 DSH 的本机」，而不是按会话判断。
- `@deepseek-ai/dsh-subprocess` 成为第 10 个 peer。

## Verification

- `tests/media-run-tool.test.ts`：按 DSH 本地 provider 的 `childEnv` 规则（用 DSH 导出的真 `scrubbedParentEnv`）起子进程；bash 式子进程只看到 `SEEDANCE_MODEL`，工具起的子进程看到所转交的 Key、看不到 `UNRELATED_SECRET`，输出中的值被遮去；每个脚本只拿到自己的 Key；适配器配置固定；定义不声明 `environment` / `host` 模式（加上 `independent` 即失败）；`ask` 与完全访问模式。
- `tests/drama-adapters.test.ts`：`hostOnly` 与真 `scrubbedParentEnv` 的结果一致；Linux 与 macOS 的配置目录。
- `tests/host-python.test.ts`：探测经子进程服务、在清洗后的环境中运行、失败返回 `undefined`。
- `tests/production-view.test.tsx`、`tests/video-environment.test.tsx`、`tests/workspace-route.test.ts`：界面文案与预检字段，不回传 Key 值。
- 打包冒烟 `pnpm test:dsh`、`pnpm test:dsh:alpha`、`pnpm test:dsh:next` 加载带 `dsh-subprocess` 值导入的产物。
