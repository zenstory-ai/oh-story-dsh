# Agent Note: 打包冒烟拆成场景、接入 DSH 控制台绊线、状态同步与 DSH 金丝雀

Status: implemented

## Problem

架构评审 M12、M13 与冒烟/CI 低优先级条目（G6）：

- `scripts/native-dsh-smoke.ts` 是一个 3,362 行的 `main()`。任何一步失败都会终止整轮，只报一行栈，后面的工作台不再验证；没有 trace、截图或控制台日志，CI 失败只能靠重跑猜原因。
- 冒烟没有 DSH 自身 e2e 的控制台绊线。DSH 的 boot audit 在客户端条目未激活时打印 `web boot: warning: N entries did not activate`（三条线 `apps/web/src/boot-client.ts`），对插件而言就是工作台没挂上；断线、补洞提示也意味着连接在测试背后自愈了。
- 记忆中的四个已知抖动点都是「先检查再动作」的采样：跟随 Agent 选中（已在产品侧修复）、流式编辑器 `inputValue` 采样、Game Studio iframe 「输入已验证」、取消后 `production` 请求计数，以及 alpha 线上 500px 首次启动引导的一次性 `boundingBox()`。另有 14 处 `waitForTimeout` 固定等待，多数紧跟 `setViewportSize`。
- 模拟 DeepSeek 用 750 ms 定时器把短剧生产 Turn 维持在「运行中」，取消/排队断言靠这个时间窗碰运气。
- 端口先扫描后绑定（`freePort()` 关掉监听后交给 `dsh web --port`），中间可被抢占。
- 临时安装写死 `minimumReleaseAge: 0`，与仓库的冷却期策略（`testing/2026-11-21-dependabot-cooldown-and-ci-concurrency.md`）相悖。
- H3（插件 Skill 被 `~/.agents/skills` 同名副本遮蔽）只有单测，没有在真实 DSH 里验证横幅。
- 新的 DSH dist-tag 出来后，只有等用户报 issue 才知道是否兼容。

## Decision

**场景化（M13 第 2 步）。** `scripts/native-dsh-smoke.ts` 只剩入口；共享部分拆到 `scripts/native-dsh-smoke/`：`fixtures.ts`（数据与夹具写入）、`mock-deepseek.ts`、`world.ts`（打包、安装、`dsh web`、浏览器、按需创建一次的夹具 Session）、`browser.ts`、`api.ts`、`harness.ts`；场景在 `scenarios/`：`package`、`first-run`、`skill-catalog`、`agent-tools`、`routes`、`workbench-gate`、`story`、`game`、`video`、`drama`、`drama-layout`、`workbench-settings`、`shadowed-skill`。`runScenarios` 逐个运行，失败只记录不终止，最后 `assertScenariosPassed` 汇总抛出（每条带场景名与构件目录）；`dependsOn` 失败的场景记为 `blocked`，`appliesTo` 不适用的记为 `not-applicable`（真实模型下的 `agent-tools`）。每个浏览器场景新开一个浏览器上下文（工作台偏好存在 localStorage，按上下文隔离），从 DSH 状态重新导航到自己的起点，不依赖前一个场景留下的页面状态。`check-dsh-boundary.ts` 的 DOM 字面量扫描随之递归到 `scripts/native-dsh-smoke/`。

**Trace 与构件。** 每个浏览器场景开启 Playwright tracing（截图与快照）；失败时把 `error.txt`、`trace.zip`、每个页面的截图与带时间戳的控制台日志写到 `test-results/native-dsh-smoke/<版本>/<场景>/`（`OH_STORY_SMOKE_ARTIFACTS` 可改），成功时丢弃 trace。`ci.yml` 冒烟矩阵在 `if: failure()` 时用 `actions/upload-artifact`（与 `release.yml` 同一个 SHA `043fb46d…`，v7）上传；四个受保护检查名不变。每个场景结束后调用 `mock.releaseAll()`，失败场景遗留的挂起 Turn 不会让后续 Session 一直处于运行中。绊线赢得竞速时，被放弃的场景仍在后台运行：关闭上下文后它的浏览器调用会立刻失败，但 API 与模拟模型调用（如 `mock.hold`）不会；所以 `runScenarios` 在关闭上下文后、`afterEach` 前最多再等它 30 秒（`abandonGraceMs`）结束，避免它在重置之后挂起下一个场景的 Turn。

**控制台绊线（M12）。** `harness.ts` 的 `DSH_CONSOLE_TRIPWIRE` 逐字复制 DSH 的 `/connection lost|gap repair|discontinuous|web boot: warning/i`（`apps/web/tests/scaffold.ts` 的 `watchConsole`：`dsh-v0.2.2-rc.5:1794`、`dsh-v0.2.3-alpha.4:1813`、`dsh-v0.3.0-rc.1:1865`，三条线一致）。命中即让 `tripped` 拒绝，`runScenarios` 用它与场景竞速，场景立刻以警告原文失败；结束时 `assertClean()` 要求零命中且无 `pageerror`。与 DSH 的 `acknowledgeReloadConnectionLoss` 一致，只有 `scope.reload()` 这种主动刷新期间的 `connection lost` 被豁免。rc.1 的 scaffold 另外忽略 WebKit 的 `ResizeObserver loop` pageerror；冒烟只跑 Chromium 内核，不需要这条豁免。

**状态同步（M13 第 1 步）。**
- `setViewportSize` 后的固定等待改为 `resizeTo()` → `settleLayout()`：等窗口尺寸生效、每个打开的工作台滚动容器上插件写的 `--oh-story-scroll-height` 等于其 `clientHeight`（说明 ResizeObserver 已处理这次尺寸），且滚动容器几何与 `data-oh-story-layout` 连续 3 帧不变。滚动后的等待同样换成它。
- 其余采样循环改为 `waitForValue()`（基于 `expect.poll`，超时报最后一次读到的值）：Todo 尾部布局、参考素材 `aria-pressed`、生产画布聚焦、回复计数、`welcomeGuide: false` 落盘。
- 首次启动 500px 引导：先 `settleLayout` 再轮询边界，不再对出现那一帧做一次性判断。
- Game Studio「输入已验证」：点击 iframe 内按钮前先 `settleLayout`。收起/展开原生 Chat 刚移动过 iframe，按上一帧坐标的点击会落空，这是该抖动点唯一能解释「按钮可见、点击后没反应」的路径。
- 审批「允许一次」不再用 `try { waitFor 8s } catch {}` 吞掉：`approveUntilDone()` 让审批按钮与 Turn 完成竞速，Turn 卡住就以 Turn 超时报错。
- 模拟 DeepSeek 的 750 ms（生产）与 Agent 写入挂起改为测试控制的 deferred：`hold(kind)`/`release(kind)`/`waitForHeld(kind)`/`waitForRequests(kind, n)`。生产阶段在第一个文本增量后挂起，Agent `write` 在参数流一半处挂起；DSH 取消时连接关闭，挂起自动解除。短剧场景在每个需要「运行中」的断言前 `hold`，断言完 `release` 并等 `turn/end`；取消用例先 `waitForRequests("production", before + 1)` 与 `waitForHeld`，确认镜头 4 的请求已到达再取消，于是计数只反映排队任务是否被执行，并在移除排队任务后再核对一次。小说场景第一次 Agent 写入在参数流一半时挂起，断言编辑器显示的是最终文件的严格前缀，再放行并断言收敛到完整内容。视频、Todo 与流式写入保留原来的逐段节奏（它们需要的是可见的流式过程，不是运行窗口）。

**端口。** 三条线的 webserver 配置都是 `port: z.natural().max(65535)`，监听后用实际端口拼出入口 URL（`packages/host/webserver/src/index.ts` 的 `getOrigin()`），rc.5 由 `packages/bundle/web-app` 打印 `dsh web: <url>`，alpha.4 与 rc.1 经 `webserver/entry-url` 以 `dsh web` 标签打印同一格式；DSH 桌面宿主本身就用 `--port 0`。所以 `startDshWeb()` 改为 `dsh web --no-open --port 0`，从日志解析 `dsh web: <origin>/?token=…`，进程提前退出时立即带日志失败。`freePort()` 删除，`native-dsh-real.ts` 共用同一实现。

**发布冷却期。** 临时安装的 `pnpm-workspace.yaml` 不再写 `minimumReleaseAge: 0`，保留 pnpm 11 默认的 24 小时，仅 `minimumReleaseAgeExclude: ['@deepseek-ai/*']`（被测宿主线当天发布就要测）。不显式写 `minimumReleaseAge`，pnpm 的 `minimumReleaseAgeStrict` 保持默认 false，过新的传递依赖回退到满足年龄的旧版本而不是失败。打包后的插件由 `dsh plugin add <tarball>` 以本地文件安装，不经过注册表，无需豁免。离线安装失败时不再静默，打印原因后再联网安装。

**H3 场景。** `shadowed-skill` 在冒烟隔离的 `DSH_AGENTS_HOME` 下写 `skills/story/SKILL.md`（`world.ts` 启动前就建好 `skills/`，DSH 的 `skill-filesystem` 在三条线上默认 `watch: true` 并监视该根目录），轮询 `GET /api/oh-story/skill-shadows` 直到报告 `story`，核对 `source: user-agents`、`path` 指向副本文件、`target` 指向其目录；然后打开小说 Session，断言 `role="status"` 的「Skill 被本地副本覆盖」横幅写出名字、副本路径、要改名的目录，关闭后消失；最后删除副本并等报告清空。它放在最后，避免副本影响其他场景。

**版本判断。** `first-run` 原来用 `!dshVersion.startsWith("0.2.2-")` 判断 meta 样式表，0.2.2 正式版会被误判；改为 `dshAtLeast(version, "0.2.3-alpha.4")`，`modelCatalog` 同样改用版本边界。`compareVersions` 按 SemVer 比较预发布号（数字段按数值）。

**金丝雀。** `scripts/dsh-canary.ts plan` 读 `@deepseek-ai/dsh` 的 npm dist-tags，挑出未声明、比最老声明线新、且比同一小版本的已声明线新的版本（所以 `alpha` 停在已被 `0.3.0-rc.1` 取代的 `0.3.0-alpha.1` 时不触发）；`widen <版本>` 把它作为临时线交给 `applyPluginManifest`，只在 CI 检出里放宽 `engines.dsh` 与 peer 范围。`.github/workflows/dsh-canary.yml` 每天 03:17 UTC 与手动触发运行，非受保护检查，不改仓库，失败时同样上传构件。截至本笔记 dist-tags 为 `latest 0.2.2-rc.5`、`next 0.3.0-rc.1`、`alpha 0.3.0-alpha.1`，计划为空。

## Alternatives considered

- **改用 `@playwright/test` 运行器**：能直接得到 trace、重试与报告，但冒烟的「一次安装 DSH、多场景共享一个 Host」需要 worker 级 fixture 与固定顺序，还要放弃现有的 `pnpm test:dsh` 入口与演示录制（`render-workbench-demo.ts` 读同一脚本的帧目录）。库模式加小型 harness 改动更小，`expect`/`expect.poll` 在库模式下可用（已验证）。
- **端口扫描加 EADDRINUSE 重试**：三条线都支持 `--port 0`，没有必要保留竞态再补重试。
- **为每个场景单独起 DSH**：隔离最好，但每次安装与启动要几十秒，三条线各跑一遍会让冒烟时长翻数倍；按场景开新浏览器上下文、共享 Host 已足够定位失败。
- **把生产 Turn 的挂起做成固定更长的定时器**：只是把竞态窗口挪大，仍不是同步点。

## Consequences

- 一次失败不再遮住后面的工作台；CI 失败附带 trace，可本地 `pnpm exec playwright show-trace` 回放。
- 场景从 DSH 状态重新导航，单个场景耗时略增（每个浏览器场景多一次页面加载，约 1–2 秒）。
- 金丝雀需要访问 npm 注册表；它只提示，不阻断，也不会自动声明新线。
- 远程执行主机场景（评审低优先级条目）不加入冒烟：三条线发行的 DSH 都不带执行主机实现，见下一节。

### 远程执行主机场景的评估

核实结果（`git show <tag>:<path>`）：`@deepseek-ai/dsh`（`apps/cli/package.json`）在 alpha.4 只依赖 `dsh-client-ui-environment` 与 `dsh-launch-environment`，在 rc.1 只依赖 `dsh-client-ui-exec-host` 与 `dsh-launch-environment`，不带任何执行主机实现或工具切换插件。实现本身在 `packages/experimental/` 下：rc.1 是 `exec-host`、`exec-host-local`、`exec-host-ssh`、`exec-host-ssh-config`、`tool-exec-host`，alpha.4 是对应的 `environment*`，跨一个预发布就整体改名、配置与绑定 Remote 也随之变化。DSH 自己的 e2e（rc.1 `apps/web/tests/exec-host-directory-browser.e2e.ts`）是用 install anchors 额外安装这些包、再用 overlay 插入 `exec-host`/`exec-host-local`（`handle`/`displayName`/`cwd`）/`tool-exec-host` 等行才得到远程主机。0.2.2-rc.5 没有这套机制。

**阻塞判断：不实现，理由不是时间。** 冒烟验证的是「用户按 README 用 `@deepseek-ai/dsh` 安装插件后看到的产品」。三条声明线上，用户安装的 DSH 都无法产生远程执行主机；要在冒烟里出现，只能由测试自行组装一套 DSH 不发行的实验性 profile，而这套 profile 的包名、overlay 行与 Session 绑定 RPC 在 alpha.4→rc.1 之间已经整体改过一次。这样的场景验证的是 DSH 实验包内部的拼装方式，而不是插件契约；它会在每次 DSH 预发布时先坏掉，却不能说明任何用户路径。插件在远程主机下的行为（`independentTool()` 让插件工具声明 `environment`/`host: "independent"`，`boundToEnvironment()` 让文稿守卫跳过主机文件）由 `packages/dsh-plugin/tests/dsh-compat.test.ts` 按 alpha.4（`environment`）与 rc.1（`host`）两种字段名覆盖。

**退出条件：** 当某条声明线的 `@deepseek-ai/dsh` 本身依赖一个执行主机实现（包不再位于 `packages/experimental/`），在 `world.ts` 按该线追加 profile 行，新增场景 `appliesTo: dshAtLeast(version, "<该线>")`，验证插件工具在远程 Session 中仍本地执行、文稿守卫不拦截主机文件。金丝雀会在这样的版本出 dist-tag 时第一时间跑现有场景。

## Verification

- `scripts/native-dsh-smoke.test.ts`（`pnpm test:hosts`，属于 `pnpm verify`）：`parseDshWebEntry` 从日志取 `--port 0` 的实际端口；`compareVersions`/`dshAtLeast`（0.2.2 正式版不被当成 alpha.4 及以后）；临时安装工作区不含 `minimumReleaseAge:` 且只豁免 `@deepseek-ai/*`；绊线正则与 DSH 一致、主动刷新只豁免断线；失败场景按名报告、写 `error.txt`、后续场景继续、依赖失败为 `blocked`、不适用为 `not-applicable`；挂死的浏览器场景遇到 `web boot: warning` 立即失败并带原文；模拟 DeepSeek 的生产 Turn 在 `release` 前停在第一个增量之后、之后才发出 `message_stop`。这个测试在实现过程中就抓到了 `record()` 自递归的回归。
- `scripts/dsh-canary.test.ts`：今天的 dist-tags 不产生候选；同小版本更新与下一个小版本会被选中，非法版本与过旧版本被忽略；临时线生成的 `engines.dsh` 与 peer 范围与正式声明线同形。
- `runScenarios` 的 `afterEach` 在每个场景后执行（入口里是 `mock.releaseAll()`）：测试让一个场景挂起 `write` 后失败，下一个场景的写入请求仍能完成；去掉 `afterEach` 时该测试超时失败。首次三线冒烟正是这样连锁失败的：`story` 失败时第二次写入仍挂起，小说 Session 一直运行，`useSkillShadows` 只在 Session 空闲时查询，`shadowed-skill` 等不到横幅。
- 同一测试文件里，绊线场景在被放弃 200 ms 后才调用 `mock.hold("write")`，下一个场景的写入请求仍能完成；去掉对被放弃场景的等待时该测试 5 秒超时失败。
- 打包冒烟：0.2.2-rc.5 第一次运行 13 个场景 3 个失败——`story`（第二次并发写入挂起后 `data-agent-target` 不出现：0.2.2 的流式工具参数在挂起点尚未渲染为运行中调用，改为按正常节奏流式写入）、`workbench-settings`（先缩到 500px 再选 Session，DSH 侧栏变成抽屉，点击被遮挡；改为先选 Session 再缩窗）、`shadowed-skill`（上一条的连锁）；修复后 `pnpm test:dsh`、`pnpm test:dsh:alpha`、`pnpm test:dsh:next` 各一次 13/13 通过。
- `pnpm test:dsh:real`（真实 DeepSeek，共用 `--port 0` 启动与冷却期安装）在三条线各跑一次均通过：0.2.2-rc.5、`pnpm test:dsh:real 0.2.3-alpha.4`、`pnpm test:dsh:real 0.3.0-rc.1`，每条线两个 Role 调用成功、示例项目未改动，日志中无凭据。
