<p align="center">
  <img src="https://raw.githubusercontent.com/zenstory-ai/zenstory/main/apps/web/public/brand/zenstory-ai-mark.svg" alt="ZenStory AI" width="76" height="76">
</p>

<h1 align="center">Oh Story DSH</h1>

<p align="center">
  <b>为 DeepSeek Harness 打造的小说、短剧、互动游戏与视频解说创作工作台</b>
</p>

<p align="center">
  <a href="https://zenstory.ai/zh/dsh"><b>项目主页</b></a>
  &nbsp;·&nbsp;
  <a href="#安装"><b>快速安装</b></a>
  &nbsp;·&nbsp;
  <a href="#四个工作台"><b>四个工作台</b></a>
  &nbsp;·&nbsp;
  <a href="#看看它的输出"><b>看看它的输出</b></a>
  &nbsp;·&nbsp;
  <a href="README_EN.md"><b>English</b></a>
</p>

<p align="center">
  <a href="https://github.com/zenstory-ai/oh-story-dsh/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/zenstory-ai/oh-story-dsh?style=flat-square&color=22D3EE&logo=github&logoColor=white&label=Stars"></a>
  <a href="https://github.com/zenstory-ai/oh-story-dsh/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/zenstory-ai/oh-story-dsh?style=flat-square&color=081431&label=Release"></a>
  <img alt="Workbenches 4" src="https://img.shields.io/badge/Workbenches-4-081431?style=flat-square">
  <a href="./LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-1F6FEB?style=flat-square"></a>
</p>

## 这是什么

`oh-story-dsh` 是 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的开源社区插件，为 DSH Web 加上**小说、短剧、互动游戏、视频解说**四个创作工作台。Agent、会话、模型配置与权限审批继续走原生 DSH，作品直接以普通文件保存在本地工作区里。界面跟随 DSH「设置 → 通用设置 → 语言」：DSH 用中文时显示中文，用其他语言时显示英文；作品内容、文件名和文件夹名保持原样。

| 工作台 | 内置技能包（随插件固定版本打包） | 常用入口 |
| --- | --- | --- |
| **小说** | [Oh Story 0.14.1](https://github.com/zenstory-ai/oh-story/releases/tag/v0.14.1) · 14 Skills · 7 Roles | `/story`、`/story-long-write`、`/story-review`、`/story-publish` |
| **短剧** | [Drama Skills 0.14.4](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.4) · 12 Skills | `/short-drama`、`/short-drama-write`、`/short-drama-storyboard`、`/short-drama-edit` |
| **互动游戏** | [NovelToGame 0.10.1](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.10.1) · 5 Skills | `/novel-to-game quick`、`/game-build`、`/game-qa` |
| **视频解说** | [video-recap-skills 1.2.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v1.2.0) · 2 Skills | `/video-recap`、`/video-reference` |

> 当前版本 **v0.2.3**。版本记录与迁移说明见 [CHANGELOG.md](CHANGELOG.md)、[Releases](https://github.com/zenstory-ai/oh-story-dsh/releases) 与[升级问答](#升级到新版本后要做什么)。

## 安装

默认配套 DSH `0.4.0-rc.2`，需要 **Node.js 24.22.3+ 或 26.13.1+**（命令已自带临时 `pnpm`，无需提前安装）：

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile web add @oh-story/dsh@0.2.3 &&
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

保持终端开启；浏览器若未自动弹出，复制终端打印的完整 `http://127.0.0.1:3080/?token=...` 链接打开（首次登录靠链接里的 `token` 认证）。进入后在「设置 → 模型」填入 Provider 与 API Key，或在启动前设置环境变量 `DEEPSEEK_API_KEY`；只看本地已有工程可在首次引导点「稍后配置」。

<!-- dsh-hosts:begin readme-zh -->
安装和启动请保持同一个 DSH 版本（支持 `>=0.4.0-rc.2 <0.4.1-0` 与 `>=0.4.1-alpha.1 <0.4.2-0`；试用 `0.4.1-alpha.1` 时把两条命令里的版本号一起替换；DSH `>=0.3.0-rc.4 <0.4.0-rc.2` 请使用插件 `0.2.1` 或升级 DSH，更早的 DSH 需要升级）。
<!-- dsh-hosts:end -->

> **`0.4.1-alpha.1` 的已知问题**：2026-12-31 起新安装的 DSH `0.4.1-alpha.1` 会装到不兼容的底层组件，启动时提示 `approval … did not activate`。这是 DSH 自身的问题。此时需要你确认的操作会直接被拒绝，包括付费生成。请改用 `0.4.0-rc.2`，或等 DSH 更新。

<details>
<summary>从 GitHub Release 安装预构建包</summary>

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile web add https://github.com/zenstory-ai/oh-story-dsh/releases/download/v0.2.3/oh-story-dsh-0.2.3.tgz &&
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

</details>

<details>
<summary>配置短剧媒体生成 API（生图 / 生视频 / 配音 / 配乐）</summary>

DeepSeek 负责写剧本、分镜和提示词；生成图片、视频、配音与配乐时，`short-drama-produce` 调用对应供应商接口（本机需安装 Python 3.9+，合成成片另需 `ffmpeg`/`ffprobe`）。只配图片服务就能出关键帧；都不配也能写完五份文档。

打开短剧或视频的「制作详情」、「工作台设置」或「插件 → Oh Story 创作工作台」，在服务右侧点「编辑」，填写 API 密钥、模型、音色或 API 地址后保存。**配置保存在本机 DSH 凭据存储，所有项目共享。** DSH「设置 → 模型」里保存的同名 Key（如 `OPENAI_API_KEY`）会自动生效。修改或移除会影响所有使用同名配置的工作台和模型。保存后立即覆盖同名启动环境变量，移除后恢复环境变量，无需重启。工作台只显示配置状态和来源。请只填写可信的供应商地址，生成请求可能会向该地址发送 Key。短剧地址须用 HTTPS。若地址来自项目 `.env` 而 Key 来自项目外，请在工作台保存可信地址或在启动 DSH 前显式导出地址，否则脚本会停止。

| 能力 | 供应商 | 必需配置 | 可选配置 |
| --- | --- | --- | --- |
| 图片 | OpenAI Image（`openai-image`） | `OPENAI_API_KEY` | `OPENAI_IMAGE_MODEL`（或任务 `parameters.model`）、`OPENAI_BASE_URL` |
| 视频 | Seedance（火山方舟） | `ARK_API_KEY`、`SEEDANCE_MODEL` | `SEEDANCE_BASE_URL`、`SEEDANCE_POLL_INTERVAL`、`SEEDANCE_TIMEOUT_SECONDS`、`SEEDANCE_ALLOWED_RATIOS`、`SEEDANCE_MIN_DURATION` / `SEEDANCE_MAX_DURATION` |
| 视频 | MiniMax H3 | `MINIMAX_API_KEY`、`MINIMAX_VIDEO_MODEL` | `MINIMAX_VIDEO_BASE_URL`、`MINIMAX_VIDEO_POLL_INTERVAL`、`MINIMAX_VIDEO_TIMEOUT_SECONDS`、`MINIMAX_VIDEO_ALLOWED_RESOLUTIONS`、`MINIMAX_VIDEO_ALLOWED_RATIOS`、`MINIMAX_VIDEO_MIN_DURATION` / `MINIMAX_VIDEO_MAX_DURATION` |
| 语音 | MiniMax Speech | `MINIMAX_API_KEY` | `MINIMAX_BASE_URL` |
| 音乐 | MiniMax Music | `MINIMAX_API_KEY` | `MINIMAX_MUSIC_MODEL`（或任务 `parameters.model`）、`MINIMAX_BASE_URL` |

也可以在启动 DSH 前导出环境变量。宿主未加载凭据服务时，请用这种方式配置。

```bash
export OPENAI_API_KEY=...
export ARK_API_KEY=... SEEDANCE_MODEL=...
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

DSH 会把名字含 `KEY`、`TOKEN`、`SECRET`、`PASSWORD` 的环境变量从 Agent 的 shell 里清掉，所以 Agent 在终端里看不到这些 Key。生成媒体时，Agent 改用插件的 `oh_story_media_run` 工具：它只运行内置的生成脚本，把对应 Key 直接传给这一个子进程，Key 不进对话或项目文件，输出里出现的 Key 也会被遮去；每次运行都要你确认（「完全权限」模式除外）；它只在运行 DSH 的本机运行，会话选了远程执行主机时 DSH 会拒绝它。短剧「制作详情」会列出本机各供应商是否就绪和缺少的配置。内置 `seedance` 与 `minimax-h3` 默认支持角色参考音频 `reference_audio`（仍请确认所选模型本身支持音频输入）；要自定义适配器、超时或外部 `reference_roles`，在 `cordis.patch.yml` 里把插件设置 `dramaAdapterConfig` 填成配置文件的绝对路径，或用环境变量 `OH_STORY_DRAMA_ADAPTER_CONFIG` 指向它；两者都有时以插件设置为准。参数范围见内置的 `short-drama-produce/references/builtin-providers.md`。

确认后，生成任务在 DSH 后台运行，完成后 Agent 会收到通知并核对文件。要停止任务，短剧可以在工作台「生成任务」里点「停止本机任务」，也可以在 DSH 的后台任务列表里结束它。结束任务只停本机进程，不会取消供应商已接收的任务，也不会退款。如果 DSH 在任务完成前关闭，重新打开会话并继续对话即可：插件会要求 Agent 先确认脚本是否还在运行并核对已有文件（Agent 的命令可能受沙箱限制，看不到系统里的其他进程，这时会请你在系统的进程列表里查看），短剧视频任务可以用 `collect` 找回结果；重新提交前要先征得你同意。

</details>

<details>
<summary>配置视频解说本地依赖（Python / ffmpeg）</summary>

视频解说 1.2.0 默认本地优先运行，基础流程只需本机安装 **Python 3.10+** 与可在 `PATH` 中调用的 **ffmpeg / ffprobe**（Ubuntu 可执行 `sudo apt install ffmpeg`）。人声分离、BGM 卡点、横转竖与画面质检另需上游 `pyproject.toml` 列出的 Python 包（numpy、scipy、opencv-python-headless、onnxruntime、demucs、torchaudio、soundfile、Pillow），缺包时对应功能降级并提示；首次用到人脸/人体检测或人声分离时会下载开源模型权重，Agent 会先征得同意。如需云端转写或配音，在「制作详情」的语音与转写设置中保存，或在启动 DSH 前设置 `ASR_API_URL` / `ASR_API_KEY`、`FISH_API_KEY`（或 `FISH_AUDIO_API_KEY`）、`OPENAI_API_KEY`（自动选择还需 `TTS_API_URL`）或自托管 `INDEX_TTS_ENDPOINT`（可设默认音色 `INDEX_TTS_VOICE`）；这些 Key 同样由 `oh_story_media_run` 传给配音与转写脚本。改稿后只重配改过的段落；整篇重配会重新收费，Agent 要先告诉你段数并得到同意。可选模型名包括 `ASR_MODEL`、`TTS_MODEL` 和 `FISH_MODEL`（回退到 `FISH_TTS_MODEL`）。`ffmpeg` 带 `libass` 滤镜时默认烧录硬字幕。

</details>

<details>
<summary>装进独立 profile，与日常编程环境分开</summary>

在装有本插件的 profile 里，「标准模式」「PTC 模式」的会话都能调用内置创作技能（在 DSH `0.4.1` 里叫「传统模式」「智能体模式」），「极简模式」和「聊天模式」不加载技能。想让默认 `web` 环境保持原样，可装进独立的 `story` profile：

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile story add @oh-story/dsh@0.2.3
```

再编辑 `~/.dsh/profiles/story/package.json`，把 Web 界面包排在插件前面：

```json
"bundles": [
  "@deepseek-ai/dsh-base",
  "@deepseek-ai/dsh-web-app",
  "@oh-story/dsh"
]
```

之后两个环境可用不同端口同时运行，模型配置、工作区与会话记录由 DSH 共享：

```bash
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web                          # 原版 DSH
npx -y @deepseek-ai/dsh@0.4.0-rc.2 --profile story --port 3081  # 创作工作台
```

</details>

## 四个工作台

四个工作台都跑在官方 DSH Web 会话里，右侧对话、模型切换、Token 统计与权限审批均为原生 DSH 界面。点击左上角的工作台名称即可切换；旁边的「工作台设置」可以按工作区隐藏不用的入口，不会删文件或停用技能，点「显示全部」即可恢复。刷新页面后，会回到这个会话上次打开的工作台和文稿（记在当前浏览器里）。

### 小说工作台

![小说工作台：目录、正文与对话同屏](docs/images/story-workbench.webp)

目录、文稿与右侧对话同屏：Agent 写设定、大纲或正文时编辑器实时跟进，点对话里的文件路径就能打开对应文稿。你没保存的改动不会被 Agent 覆盖；同一份文稿两边都改了，可以先对比再选用哪一版。

「预览」和「编辑」随时切换，工具栏显示本章字数和按已保存章节合计的全书字数。「复制全文」得到不带 `#`、`**` 的文字，可以直接贴到发布平台。选中一段再点「讨论」，这段话会和所在小节一起放进输入框。点顶栏「原型灵感」，可按当前书稿题材匹配 58 个长短篇赛道，检索桥段原型与连环套路并一键带入对话讨论。

技能覆盖选题、扫榜、拆文、长短篇连载、审稿、去 AI 味、番茄建书资料与封面提示词。交稿前，插件会要求 Agent 翻回设定和前文，核对称呼、年龄、时间和世界规矩；这只是多一道检查，仍可能有漏掉的矛盾，重要章节请自己再看一遍。

### 短剧工作台

![短剧工作台概况：成片、制作进度与分镜预览](docs/images/drama-workbench.webp)

![短剧工作台分镜：逐镜生成关键帧与视频](docs/images/drama-shots.webp)

![短剧工作台画布：场次、设定与镜头的关系](docs/images/drama-canvas.webp)

每集按需维护最多五份文档：`剧本.md`、`视觉设定.md`、`分镜.md`、`图片提示词.md`、`视频提示词.md`。「概况」一屏看清这一集做到哪一步，「分镜」逐镜生成关键帧和视频，「成片」按画面、台词、音频三轨排好。「画布」把场次、角色与场景参考板、镜头串在同一视图里，选中镜头就能带到对话里接着改。「制作详情」会标出重复 ID 与跨文件断链的具体行号。

点生成时，工作台先检查有没有连接对应的生成服务、要用到的文稿有没有没保存的改动，有问题就先问你，不会直接提交。生图、生视频、配音与配乐一律先在对话里预览参数，经你确认才调付费接口。成片由 `/short-drama-edit` 按 `剪辑单.md` 渲染到 `剧集/<EP>/制作成果/成片/`。短剧项目可以直接放在工作区里，也可以放在下一层文件夹里；有几个项目时，选集处会带上项目名。

### 互动游戏工作台

![游戏工作台：左侧试玩，右侧对话](docs/images/game-workbench.webp)

围绕 `game-adaptations/<project>/` 提供「试玩 / 文稿」两种视图。左侧独立沙箱直接运行 `build/app/index.html` 可玩版本，边玩边点「讨论试玩」，把感受说给右侧对话；「文稿」收着原著依据、玩法与人物设定。切视图或收起对话不会打断试玩进度，开始玩以后，新版本由你决定何时载入。

### 视频解说工作台

![视频工作台：成片预览、解说时间轴与解说稿](docs/images/video-workbench.webp)

围绕 `video-recaps/<project>/` 提供「预览 / 文稿」两种视图。播放器下方的时间轴标出每段解说和保留的原声，点哪段就跳到哪段；有剪辑映射时可一键跳回原片对应区间。

点某一段的「改稿」，只改这句解说，画面和时间不动。工作台会对照字幕，标出哪几段「配音还是旧的」；点「请 AI 重配这几段」，看过填好的话再发送，不用整篇重配。「导出成片字幕」导出的是当前成片的字幕，不是原片的识别稿。

项目里的原片放在 `sources/`，中间文件在 `work/`，成片输出到 `work/out/`（旧项目为 `outputs/`）。

### 共同原则

- **作品全在本地文件里**：界面内容直接读取工作区里的 Markdown、JSON 与媒体文件，不另建封闭数据库，改文件就是改作品。
- **付费生成先确认**：短剧媒体任务先在对话里列出预检结果与参数，你确认后才调用外部付费接口。
- **耗时的工作在后台做**：派出的 Role 和确认后的媒体生成在后台运行，对话可以接着用，做完会把结果送回来。停止当前回复不会中断它们。
- **不打扰代码仓库**：只有目录里存在创作文件时才展开工作台，随时可一键收起回原版 DSH；职责边界见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 开始创作

点击左侧「工作区」旁的「添加工作区」，选定作品目录并新建会话：

- **已有工程目录**：自动打开对应工作台，点击当前名称可切换小说、短剧、游戏或视频。连载文件很多时，可在「插件 → Oh Story 创作工作台」调高「工作区文件上限」（默认 10000，最多 30000）和「单个文件大小上限」，保存后立即生效。选用远程执行主机的会话暂时不能打开工作台。
- **只有散放的稿子**：章节文件（如 `第一章.txt`）直接放在文件夹里时，工作台不会自动展开；欢迎卡片会写明找到几个（关掉欢迎引导后也留有一行提示），点「让 AI 接管」，看过填好的话再发送，稿子会收进工作台的目录，原文件保留。
- **全新空目录**：会话模式用默认的就行（DSH `0.4.0` 是「标准模式」，`0.4.1` 是「智能体模式」），在空白会话的欢迎卡片里选一个方向，把填好的那句话写完再发送；也可以直接发 `/story`、`/short-drama`、`/novel-to-game quick` 或 `/video-recap`。写出第一份项目文件后工作台自动展开。欢迎卡片可点「不再显示欢迎引导」关闭（随后可「撤销」），也可在「插件 → Oh Story 创作工作台」随时开关（或通过 `cordis.patch.yml` 的 `welcomeGuide: false` 控制）。

可直接复制下面的开局提示词（替换方括号内容）：

**开一本新书**

> 我想写一部 [都市脑洞 / 历史古代] 长篇，主角开局处境是 [一句话核心设定]。先帮我梳理核心冲突、叙事视角限制和前三章的局面变化，列出还需要我拍板的问题；这一轮先定方向，暂不写正文。

**已有稿件讨论续写**

> 先读《追踪/上下文.md》、[正文/第020章.md] 和相关角色设定，帮我规划下一章的剧情推进。给两个不同的冲突切入方案，分别说明人物动机、阻力以及这场戏打完后的局面变化；先在对话里敲定细纲方向，暂不改文件。

**短剧、游戏改编与视频解说**

```text
用 /short-drama 初始化一部复仇打脸题材短剧，竖屏 9:16，先写第 1 集剧本和视觉设定，暂不生成媒体。
用 /novel-to-game quick 把当前工作区的小说改编成可玩的互动试玩版，首个版本控制在 15 分钟流程内。
用 /video-recap 给 /path/to/video.mp4 制作一条 3 分钟中文解说成片，关键台词保留原声，烧录硬字幕。
```

## 看看它的输出

以下片段节选自仓库内置的演示工程（同步自 [oh-story 示例](https://github.com/zenstory-ai/oh-story/tree/abe96630d115afbd528f2329e2d8d604d5d5673c/demo/%E9%95%BF%E7%AF%87) 与 [drama-skills 样例](https://github.com/zenstory-ai/drama-skills/tree/11e51cd71b306b5c8243bdaa4247caee9d63fbd1/examples/creator-first/EP001)）。

### 1. 小说：剧情追踪与细纲拦截

动笔写第 21 章前，[`追踪/上下文.md`](scripts/demo-fixtures/story/让你管账号，你高燃混剪炸全网/追踪/上下文.md) 记录了当前剧情位置、未回收伏笔与连贯性风险：

```markdown
## 当前位置
- 当前章：第20章
- 场景：火箭军文工团，钟嘉嘉送来老兵书法礼后
……
## 活跃伏笔
- F016｜钟嘉嘉并非普通军报实习生，她的军方家庭背景仍未完全公开｜埋第7章｜回收章未定｜高
……
## 连贯性风险
- 第21章尚无细纲，不能直接写正文。
```

若 Agent 跳过细纲直接写正文，插件会在写入前当场拦截：

```text
Oh Story 阻止写入第 21 章：未找到对应的 大纲/细纲_第021章*.md。先按 story-long-write 单章流程补建细纲再写正文。
```

### 2. 短剧：五份文档锁定同一镜头

`视觉设定.md` 用连戏锁固定跨镜服装细节，`分镜.md` 规定画面起止与调度，`视频提示词.md` 把动作转写成视频模型可执行的英文提示词：

```markdown
- 连戏锁：LOCK-JIANGCHEN-DRESS《江晨松枝绿常服》（镜头：SHOT-EP001-002、SHOT-EP001-003、SHOT-EP001-007……；图片提示词项：IMG-JIANGCHEN-SHEET）· 锁定词：pine-green lapel service jacket
```

```markdown
## SHOT-EP001-002 · 四个号，四个粉
- 来源：EP001-SC001
- 时长：4s
- 起点：周薄森面对笔记本坐得笔直，右手搭在茶杯旁；江晨双手掌心朝下撑在玻璃桌沿，眼神涣散。
- 动作：哄笑声滚过来，周薄森下颌收紧、腰背又挺直一分；江晨眨了一下眼，眼神猛地聚拢。
- 终点：画面停在周薄森绷紧的脸与屏幕冷光；江晨仍撑着桌沿，留在画右边缘。
```

```markdown
## MOTION-EP001-002 · 四个号，四个粉
> …… The seated officer's jaw tightens and his back straightens a little more.
> The young man blinks once and his eyes snap into focus. ……
```

完整样例：[`剧本.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/剧本.md) · [`视觉设定.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/视觉设定.md) · [`分镜.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/分镜.md) · [`图片提示词.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/图片提示词.md) · [`视频提示词.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/视频提示词.md)。

### 3. 跨文件断链定位到行号

分镜引用了不存在的剧本场次、视频提示词绑错镜头号或图片 ID 重复时，短剧「制作详情」会直接报出文件名与行号：

```text
SHOT-EP001-002 的来源 EP001-SC009 在剧本中不存在。            分镜.md:36
MOTION-EP001-003 指向不存在的 SHOT-EP001-030。                 视频提示词.md:31
IMG-JIANGCHEN-SHEET 在当前集内重复，后出现的条目会遮蔽前一条。   图片提示词.md:3
```

## 常见问题

### 我已经在用 Claude Code 或 Codex，还需要装这个插件吗？

不需要，四套技能本身都是独立的开源仓库（[oh-story](https://github.com/zenstory-ai/oh-story)、[drama-skills](https://github.com/zenstory-ai/drama-skills)、[novel-to-game](https://github.com/zenstory-ai/novel-to-game)、[video-recap-skills](https://github.com/zenstory-ai/video-recap-skills)），可直接装进常用编程 Agent；偏好免配置的在线小说与短剧工作台也可用 [ZenStory](https://app.zenstory.ai)。本插件把这四套技能打包进 DeepSeek Harness，并加上 DSH Web 的四个图形工作台。若本机 `~/.agents/skills` 装过同名 Skill，启动前设 `DSH_AGENTS_HOME=~/.dsh-agents` 即可强制使用插件内置版本。

### 装上插件后，平时用 DSH 写代码会被影响吗？

基本不会。工作台只在包含创作文件的目录里出现；普通代码仓库只在空白会话里多一张欢迎卡片，点「不再显示欢迎引导」就能关掉。你也可以随时在顶栏收起工作台，或按[安装](#安装)中的折叠说明装进独立的 `story` profile。

### DeepSeek 会直接生成图片和视频吗？Token 怎么计费？

插件自身不发起隐藏的模型请求，对话与子角色（Role）消耗的 Token 由 DSH 统计，对话用量显示在每条回复下方。DeepSeek 只负责写文稿和提示词，短剧的图片、视频、配音与配乐由 `short-drama-produce` 调用你配置的第三方媒体 API，费用由供应商收取。

### 安装报错、要求认证，或进入后找不到工作台？

报 `pnpm not found on PATH` 时，使用[安装](#安装)中带 `--package pnpm@11.7.0` 的完整命令即可。提示需要认证或 `3080` 端口被占用时，打开终端打印的完整 `?token=...` 链接，或改用 `web --port 3081` 重新启动。如果看不到工作台，确认 `plugin add` 与 `web` 用了同一 DSH 版本和同一 profile（自定义 profile 的 `bundles` 需含 `@deepseek-ai/dsh-web-app`），空目录先在对话里运行 `/story` 等命令写出首个文件后工作台就会展开。

### 支持 Windows、macOS 和 Linux 吗？

支持。每个 PR 和合入 `main` 的提交都会在三个系统上跑内置技能校验、单测与构建；装进真实 DSH Web 的整套测试只在 Linux 上跑。本地脚本按不同工作流依赖对应的本地工具：小说拆文与追踪需 Python 3 和 Node.js 18+，短剧生产与成片合成需 Python 3.9+ 和 `ffmpeg`/`ffprobe`（渲染画面文字另需 Node.js），视频解说需 Python 3.10+ 和 `ffmpeg`/`ffprobe`。

### 升级到新版本后要做什么？

重新运行[安装](#安装)里的两条命令即可：先用新版 `plugin add`，再用同一个 DSH 版本启动。DSH 与插件的版本号要一起更新，内置 Skills 与 Roles 会随插件自动更新。

从 `0.2.2` 升级后界面变成英文，是因为界面现在跟随 DSH 的语言：没在 DSH 里选过语言时，DSH 跟随浏览器，浏览器不是中文就会看到英文。到 DSH「设置 → 通用设置 → 语言」选中文即可。

旧版工程的字段与参数迁移说明见 [CHANGELOG.md](CHANGELOG.md)。

## 致谢

- <https://github.com/deepseek-ai/deepseek-harness>
- <https://linux.do>

## ZenStory AI 项目

本仓库由 [ZenStory AI](https://zenstory.ai/zh)（GitHub：[@zenstory-ai](https://github.com/zenstory-ai)）维护，同系列开源项目：

| 项目 | 用途 |
| --- | --- |
| [oh-story](https://github.com/zenstory-ai/oh-story) | 网文写作技能包：扫榜、拆文、大纲细纲、长短篇写作、伏笔追踪、去 AI 味与封面生成 |
| [drama-skills](https://github.com/zenstory-ai/drama-skills) | AI 短剧与漫剧制作技能包：原著与对标拆解、剧本、视觉设定、分镜、生图/生视频提示词、确认后生产与剪辑成片 |
| [novel-to-game](https://github.com/zenstory-ai/novel-to-game) | 小说改游戏技能包：通读拆书、玩法与美术设计、代码构建与盲玩验收，支持网页、互动影游与微信/抖音/TapTap 小游戏 |
| [video-recap-skills](https://github.com/zenstory-ai/video-recap-skills) | AI 视频剪辑与解说技能包：覆盖混剪、对白快剪、短解说与跨集长解说四套片型，支持人声分离、BGM 卡点、竖屏取景、动态花字、HTML 看片质检与剪映 / CapCut 多轨草稿导出 |
| [oh-story-dsh](https://github.com/zenstory-ai/oh-story-dsh) | DeepSeek Harness 社区插件：集成网文写作、短剧漫剧、小说改游戏与视频解说四个可视化工作台（本仓库） |
| [zenstory](https://github.com/zenstory-ai/zenstory) | 对话即创作的 AI 小说与短剧网页工作台（[app.zenstory.ai](https://app.zenstory.ai)） |

<sub>本项目为独立开源社区插件，与 DeepSeek 官方无隶属、合作或背书关系；DeepSeek Harness 名称与相关品牌标识归其权利人所有。</sub>
