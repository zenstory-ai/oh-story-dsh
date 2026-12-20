# Agent Note: 同步 Oh Story 0.13.4、NovelToGame 0.10.0、video-recap-skills 1.1.0 并收口宿主线至 DSH 0.3.0-rc.4

Status: implemented

## Problem

1. 上游 Oh Story 发布 `v0.13.4`（`4ba8602c904383d4208863d2b736745d7d54c201`，`agents_version` 48 → 49，#184）：长短篇检测器、Hook 策略与 Role 规则按篇幅物理拆离（`story_hook_core.js` 拆为 `LONG_HOOK_POLICY` / `SHORT_HOOK_POLICY`，短篇门禁的设定文件从 `设定.md` 扩到 `设定.md` 或 `题材与大纲.md`），`story` 与 `story-setup` 的 `SKILL.md` 随 `agents_version` 改动，触发 `reviewed-upstream.ts` 守卫。
2. 上游 NovelToGame 发布 `v0.10.0`（`214d8baa97a5a0ae16a054d56ada3d7834a5cb93`，#185）：新增微信/抖音小游戏与 TapTap 制造构建参考；中文 README 改为默认 `README.md`、英文迁到 `README_EN.md`，原同步脚本复制的 `README_ZH.md` 不复存在，`pnpm assets:sync:game` 直接报 ENOENT。
3. 上游 video-recap-skills 两天内连发 `v0.10.0`、`v1.0.0`、`v1.1.0`（`a6b49c207550b7831d13d25fb5aeac4f3c878431`，#186）：移除 `dashboard.py` 与 `library.py`；`editorial-craft.md`、`long-form.md`、`long-form-script.md` 被四套片型 playbook 与三篇 craft 取代；新增 `tighten.py`、`separate.py`、`beats.py`、`reframe.py` 等原子 CLI，依赖 numpy / opencv / onnxruntime / demucs 等可选包，并在首次使用时联网下载开源 ONNX 权重或 demucs 预训练模型。DSH 视频桥仍要求 Agent 用 `library.py`、读 `long-form.md`，并声称核心工具一律离线，与新上游矛盾。
4. DeepSeek Harness 在 npm 上把 `latest` 推进到 `0.3.0-rc.4`，与 `next` 相同；本仓库默认线仍是 `0.3.0-rc.3`。

## Decision

- 从干净的 tag clone 同步三套上游，Drama Skills `0.14.2` 保持不变。`novel-to-game-assets.ts` 改为复制 `README.md` 与 `README_EN.md`；`check-novel-to-game-parity.ts` 把两份新构建参考列为必需资产；`check-video-recap-parity.ts` 与打包冒烟改为要求 playbook、craft 与 1.x 原子 CLI，不再要求已删除的文件。`videoRecapPlatformGlue` 保留为防回归守卫，注释改写为上游已于 0.10.0 移除审片台。
- 按守卫复核 `story/SKILL.md` 与 `story-setup/SKILL.md` 的上游改动：只有 `agents_version` / `setup_skill_version` 数字变化，DSH 替换正文无需改写，更新哈希 pin；模板「与作者协作」一节未变。
- `native-hooks.ts` 同步上游 `SHORT_HOOK_POLICY`：新增 `hasShortProjectMeta`（`设定.md` 或 `题材与大纲.md`），短篇首写 `正文.md` 的 `小节大纲.md` 门禁与写后检查范围都按它判断；长篇门禁逻辑上游未变。
- 重写 `DSH_VIDEO_BRIDGE`：四套 playbook 路由与 1.x 工具清单；开工先跑 `probe.py --preflight`；审片请求指向视频标签，`out/qa/report.html` 只告诉用户位置，不起 Web 服务；可选 Python 包缺失时说明降级、安装前先问；模型权重下载、demucs 预训练模型与 Remotion 首次 `npm install` 只在 `BRIEF.md` 授权联网且用户同意时执行，否则带 `--no-download` 并记为限制；联网摸底只用 DSH preset 可见的搜索工具。
- `DSH_GAME_BRIDGE` 新增一句：游戏标签只预览 `build/app/index.html`，小游戏与 TapTap 制造工程由 Agent 说明改在平台开发者工具或简报批准的替代环境验证；`taptap-maker` CLI、Maker MCP 与微信开发者工具仅在 preset 可达时使用，云构建与消耗积分逐次确认。
- 宿主线收口为单线 `default = 0.3.0-rc.4`（npm `latest` 与 `next`），删除 `compat/hosts/next`。`dsh-hosts.json` 新增 `legacyPlugin`（`0.1.34`），README 兼容句里的旧版插件号由它生成，不再在 `dsh-hosts.ts` 里硬编码；兼容句在没有非默认线时省略「试用」分句。DOM 台账收口为 `rc4` 一列。逐包比对已在上一版确认 `rc.3 → rc.4` 的 `.d.ts` 字节一致，唯一 JS 差异是 `dsh-client-ui-tool` 的 Office 工具行渲染。

## Alternatives considered

- **保留 `0.3.0-rc.3` 作为第二条线**：老 `rc.3` 用户无需固定旧插件，且 `rc.3 → rc.4` 类型面完全一致，维护成本看似为零。但脚本要求非默认线有独立的 `compat/hosts/<id>` 类型检查工程与 CI 冒烟，等于为一个已被 npm `latest` 取代、两天前才发布的 rc 多背一条矩阵；README 还会出现「试用 rc.3」这种倒置说法。旧环境固定 `0.1.34` 已足够。
- **默认线仍留 `rc.3`、只把 `rc.4` 当 `next`**：与上一版拒绝过的理由相同，新用户会默认装到已非 `latest` 的宿主。
- **删除 `videoRecapPlatformGlue` 及其三处检查**：上游已删审片台，排除表成了死代码，删除更干净；但它同时守着构建与打包冒烟，上游若重新加回独立 Web 服务会被静默打进包里，保留几行守卫的代价更低。
- **把视频 1.x 的 Python 依赖写进宿主预检（`video-preflight`）**：能在工作台里直接显示缺哪个包；但这些包全部可选、按功能延迟导入，上游自己用 `probe.py --preflight` 报告，插件再做一份会与上游口径漂移，本次只在技能桥与 README 说明。

## Consequences

- 新用户按 README 安装即用 DSH `0.3.0-rc.4`；停留在 `0.3.0-rc.3` 的环境需固定 `@oh-story/dsh@0.1.34`。
- 视频解说 Agent 不再寻找已删除的审片台、素材库与旧长篇手册，联网下载模型前会先征得同意；旧工程续做时需按新片型重新确认，`timeline.json` v3 与 `check.json` v1 不变。
- 只有 `题材与大纲.md` 的旧短篇，首写 `正文.md` 前会被要求先补 `小节大纲.md`，与上游五端 Hook 一致。
- 只有一条宿主线时 `pnpm typecheck:hosts` 不编译任何额外工程；下次 DSH 发出新的 `next` 时需重新建 `compat/hosts/<id>`。

## Verification

- `pnpm verify`（带四个上游目录环境变量）：lint、typecheck、4/4 上游 parity、DSH 边界、`hosts:check`、release / upstream / hosts 脚本测试、全部单元与契约测试、构建全绿。
- 打包原生 Chrome 冒烟：`pnpm test:dsh`（`0.3.0-rc.4`）。

关联 issue：#184（Oh Story 0.13.4）、#185（NovelToGame 0.10.0）、#186（video-recap-skills 0.10.0，本次直接同步到 1.1.0）。

来源：zenstory-ai/oh-story-claudecode@4ba8602c904383d4208863d2b736745d7d54c201、zenstory-ai/novel-to-game@214d8baa97a5a0ae16a054d56ada3d7834a5cb93、zenstory-ai/video-recap-skills@a6b49c207550b7831d13d25fb5aeac4f3c878431、deepseek-harness `0.3.0-rc.4`
