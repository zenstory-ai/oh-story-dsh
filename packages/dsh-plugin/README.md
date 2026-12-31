# @oh-story/dsh

[GitHub](https://github.com/zenstory-ai/oh-story-dsh) · [项目主页](https://zenstory.ai/zh/dsh) · [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) · [CHANGELOG](https://github.com/zenstory-ai/oh-story-dsh/blob/main/CHANGELOG.md) · [MIT](LICENSE)

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）打造的开源小说、短剧、互动游戏与视频解说创作工作台插件。Agent、会话、模型配置与权限审批继续走原生 DSH，作品直接以普通文件保存在本地工作区里。界面跟随 DSH「设置 → 通用设置 → 语言」：中文显示中文，其他语言显示英文。

| 工作台 | 内置技能包（随插件固定版本打包） | 常用入口 |
| --- | --- | --- |
| **小说** | [Oh Story 0.14.1](https://github.com/zenstory-ai/oh-story/releases/tag/v0.14.1) · 14 Skills · 7 Roles | `/story`、`/story-long-write`、`/story-review`、`/story-publish` |
| **短剧** | [Drama Skills 0.14.4](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.4) · 12 Skills | `/short-drama`、`/short-drama-write`、`/short-drama-storyboard`、`/short-drama-edit` |
| **互动游戏** | [NovelToGame 0.10.1](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.10.1) · 5 Skills | `/novel-to-game quick`、`/game-build`、`/game-qa` |
| **视频解说** | [video-recap-skills 1.2.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v1.2.0) · 2 Skills | `/video-recap`、`/video-reference` |

## 安装与启动

默认配套 DSH `0.4.0-rc.2`，需要 **Node.js 24.22.3+ 或 26.13.1+**（命令已自带临时 `pnpm`，无需提前全局安装）：

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile web add @oh-story/dsh@0.2.3 &&
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

也可直接安装 GitHub Release 预构建包：

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile web add https://github.com/zenstory-ai/oh-story-dsh/releases/download/v0.2.3/oh-story-dsh-0.2.3.tgz &&
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

保持终端开启；浏览器若未自动弹出，复制终端打印的完整 `http://127.0.0.1:3080/?token=...` 链接打开（首次登录靠链接里的 `token` 认证）。进入后在「设置 → 模型」填入 Provider 与 API Key，或在启动前设置环境变量 `DEEPSEEK_API_KEY`；只看本地已有工程可在首次引导点「稍后配置」。

<!-- dsh-hosts:begin plugin-zh -->
安装和启动请保持同一个 DSH 版本。默认配套 `0.4.0-rc.2`，并支持 `0.4.1-alpha.1`（兼容范围 `>=0.4.0-rc.2 <0.4.1-0 || >=0.4.1-alpha.1 <0.4.2-0`；DSH `>=0.3.0-rc.4 <0.4.0-rc.2` 请固定插件 `0.2.1`，更早的 DSH 需要升级）。
<!-- dsh-hosts:end -->

> **`0.4.1-alpha.1` 的已知问题**：2026-12-31 起新安装的 DSH `0.4.1-alpha.1` 会装到不兼容的底层组件，启动时提示 `approval … did not activate`。这是 DSH 自身的问题。此时需要你确认的操作会直接被拒绝，包括付费生成。请改用 `0.4.0-rc.2`，或等 DSH 更新。

## 四个创作工作台

四个工作台都跑在官方 DSH Web 会话里，右侧对话、模型切换、Token 统计与权限审批均为原生 DSH 界面。点击左上角的工作台名称即可切换；旁边的「工作台设置」可以按工作区隐藏不用的入口，不会删文件或停用技能，点「显示全部」即可恢复。刷新页面后，会回到这个会话上次打开的工作台和文稿（记在当前浏览器里）。

### 小说工作台

![小说工作台](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/main/docs/images/story-workbench.webp)

目录、文稿与右侧对话同屏：Agent 写设定、大纲或正文时编辑器实时跟进，点对话里的文件路径就能打开对应文稿。你没保存的改动不会被 Agent 覆盖；同一份文稿两边都改了，可以先对比再选用哪一版。

「预览」和「编辑」随时切换，工具栏显示本章字数和按已保存章节合计的全书字数。「复制全文」得到不带 `#`、`**` 的文字，可以直接贴到发布平台。选中一段再点「讨论」，这段话会和所在小节一起放进输入框。

技能覆盖选题、扫榜、拆文、长短篇连载、审稿、去 AI 味、番茄建书资料与封面提示词。交稿前，插件会要求 Agent 翻回设定和前文，核对称呼、年龄、时间和世界规矩；这只是多一道检查，仍可能有漏掉的矛盾，重要章节请自己再看一遍。

### 短剧工作台

![短剧工作台](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/main/docs/images/drama-workbench.webp)

每集按需维护最多五份文档：`剧本.md`、`视觉设定.md`、`分镜.md`、`图片提示词.md`、`视频提示词.md`。「概况」一屏看清这一集做到哪一步，「分镜」逐镜生成关键帧和视频，「成片」按画面、台词、音频三轨排好。「画布」把场次、角色与场景参考板、镜头串在同一视图里，选中镜头就能带到对话里接着改。「制作详情」会标出重复 ID 与跨文件断链的具体行号。

点生成时，工作台先检查有没有连接对应的生成服务、要用到的文稿有没有没保存的改动，有问题就先问你，不会直接提交。生图、生视频、配音与配乐一律先在对话里预览参数，经你确认才调付费接口。成片由 `/short-drama-edit` 按 `剪辑单.md` 渲染到 `剧集/<EP>/制作成果/成片/`。短剧项目可以直接放在工作区里，也可以放在下一层文件夹里；有几个项目时，选集处会带上项目名。

### 互动游戏工作台

![游戏工作台](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/main/docs/images/game-workbench.webp)

围绕 `game-adaptations/<project>/` 提供「试玩 / 文稿」两种视图。左侧独立沙箱直接运行 `build/app/index.html` 可玩版本，边玩边点「讨论试玩」，把感受说给右侧对话；「文稿」收着原著依据、玩法与人物设定。切视图或收起对话不会打断试玩进度，开始玩以后，新版本由你决定何时载入。

### 视频解说工作台

![视频工作台](https://raw.githubusercontent.com/zenstory-ai/oh-story-dsh/main/docs/images/video-workbench.webp)

围绕 `video-recaps/<project>/` 提供「预览 / 文稿」两种视图。播放器下方的时间轴标出每段解说和保留的原声，点哪段就跳到哪段；有剪辑映射时可一键跳回原片对应区间。

点某一段的「改稿」，只改这句解说，画面和时间不动。工作台会对照字幕，标出哪几段「配音还是旧的」；点「请 AI 重配这几段」，看过填好的话再发送，不用整篇重配。「导出成片字幕」导出的是当前成片的字幕，不是原片的识别稿。

## 媒体 API 与本地依赖

DeepSeek 对话模型负责文字创作。打开短剧或视频的「制作详情」、「工作台设置」或「插件 → Oh Story 创作工作台」，在服务右侧点「编辑」，填写 API 密钥、模型、音色或 API 地址后保存。配置由本机 DSH 凭据存储管理，所有项目共享。DSH「设置 → 模型」里保存的同名 Key（如 `OPENAI_API_KEY`）自动生效，修改和移除会影响使用同名配置的模型与工作台。保存项立即覆盖同名启动环境变量，移除后恢复环境变量。工作台只显示状态与来源。短剧地址须用 HTTPS。视频解说可选填 `TTS_MODEL`、`FISH_MODEL` 和 `ASR_MODEL`。若服务地址来自项目 `.env` 而 Key 来自项目外，请先在工作台保存可信地址，或在启动前显式导出地址。宿主未加载凭据服务时，请在启动 DSH 前设置环境变量。

- **短剧媒体生成（可选）**：需本机安装 Python 3.9+，合成成片另需 `ffmpeg`/`ffprobe`。按需配置以下项目。图片 `OPENAI_API_KEY` + `OPENAI_IMAGE_MODEL`（或任务 `parameters.model`，`openai-image`）；视频 `ARK_API_KEY` + `SEEDANCE_MODEL`（Seedance）或 `MINIMAX_API_KEY` + `MINIMAX_VIDEO_MODEL`（MiniMax H3）；语音 `MINIMAX_API_KEY`；音乐 `MINIMAX_API_KEY` + `MINIMAX_MUSIC_MODEL`（或任务 `parameters.model`）。DSH 会把名字含 `KEY`/`TOKEN`/`SECRET`/`PASSWORD` 的变量从 Agent 的 shell 中清掉，生成时由插件工具 `oh_story_media_run` 把 Key 只传给内置生成脚本的子进程（每次运行需确认，「完全权限」模式除外）。内置 `seedance` 与 `minimax-h3` 默认支持角色参考音频 `reference_audio`（仍请确认所选模型本身支持音频输入）；要自定义外部适配器或声明 `reference_roles`，在 `cordis.patch.yml` 里把插件设置 `dramaAdapterConfig` 填成配置文件的绝对路径，或用环境变量 `OH_STORY_DRAMA_ADAPTER_CONFIG` 指向它；两者都有时以插件设置为准。
- **视频解说依赖（按需）**：1.2.0 默认本地优先，基础流程只需本机安装 Python 3.10+ 与可在 `PATH` 中调用的 `ffmpeg`/`ffprobe`；人声分离、BGM 卡点、横转竖与画面质检另需上游 `pyproject.toml` 列出的 Python 包，首次下载开源模型权重前 Agent 会先征得同意；如需云端转写或配音，按需设置 `ASR_API_URL`/`ASR_API_KEY`、`FISH_API_KEY`（或 `FISH_AUDIO_API_KEY`）、`OPENAI_API_KEY` 或 `INDEX_TTS_ENDPOINT`，这些 Key 同样经 `oh_story_media_run` 传给配音与转写脚本。`ffmpeg` 带 `libass` 滤镜时默认烧录硬字幕。
- **耗时的工作在后台做**：派出的 Role 和确认后的媒体生成在后台运行，对话可以接着用，做完后 Agent 会收到通知。停止当前回复不会中断它们。要停止媒体任务，短剧可以在工作台「生成任务」里点「停止本机任务」，也可以在 DSH 的后台任务列表里结束它。结束任务只停本机进程，不会取消供应商已接收的任务，也不会退款。如果 DSH 在任务完成前关闭，重新打开会话并继续对话即可：插件会要求 Agent 先确认脚本是否还在运行并核对已有文件（Agent 的命令可能受沙箱限制，看不到系统里的其他进程，这时会请你在系统的进程列表里查看），短剧视频任务可以用 `collect` 找回结果；重新提交前要先征得你同意。

## 独立 Profile 按需加载

想让默认 `web` 环境保持原样，可把插件装进独立的 `story` profile：

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile story add @oh-story/dsh@0.2.3
```

将 `~/.dsh/profiles/story/package.json` 中的 `dsh.profile.bundles` 设为 `["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "@oh-story/dsh"]`，之后即可用 `npx -y @deepseek-ai/dsh@0.4.0-rc.2 --profile story --port 3081` 单独启动创作工作台。

## 常见问题与升级说明

- **安装报 `pnpm not found on PATH`，或要求认证 / 端口冲突**：执行上方带 `--package pnpm@11.7.0` 的完整安装命令；提示需要认证时打开终端打印的完整 `?token=...` 链接，端口 `3080` 被占用可改用 `web --port 3081`。
- **看不到工作台或技能未生效**：打开已有作品目录会自动展开工作台。章节文件散放在文件夹里时，在欢迎卡片上点「让 AI 接管」，看过填好的话再发送，稿子会收进工作台的目录，原文件保留。从空目录新建作品时，会话模式用默认的就行（DSH `0.4.0` 是「标准模式」，`0.4.1` 是「智能体模式」；「极简模式」和「聊天模式」不加载技能），在空白会话的欢迎卡片里选一个方向，把填好的那句话写完再发送，也可以直接发 `/story`、`/short-drama`、`/novel-to-game quick` 或 `/video-recap`；写出首个项目文件后工作台就会展开。已收起的工作台可点会话标题栏里的「创作工作台」恢复；欢迎卡片可点「不再显示欢迎引导」关闭（随后可「撤销」），或在「插件 → Oh Story 创作工作台」随时开关。若本机 `~/.agents/skills` 装过同名 Skill，启动前设 `DSH_AGENTS_HOME=~/.dsh-agents` 即可使用插件内置版本。
- **升级后界面变成英文**：没在 DSH 里选过语言时，DSH 跟随浏览器，浏览器不是中文就会看到英文。到「设置 → 通用设置 → 语言」选中文即可。
- **文件没有列全，或文件太大打不开**：在「插件 → Oh Story 创作工作台」调高「工作区文件上限」（默认 10000，最多 30000）或「单个文件大小上限」，保存后立即生效。
- **选用远程执行主机的会话打不开工作台**：工作台只能打开本机上的项目，请把会话切回本机。
- **旧版工程升级提示**：Drama Skills `0.12.0` 之前的短剧文稿只浏览无需改动，续写或运行 `creator_markdown_check.py` 前需把旧字段名改为现行字段名；video-recap `0.7+` 续跑旧 `work/` 时需去掉 `--edit-mode dub`、`--review-narration` 等已移除参数。video-recap `1.x` 以四套片型手册取代 `long-form.md` 并移除审片台与素材库，续做旧工程时先按新片型重新确认（`timeline.json` v3 不变）。完整说明见仓库 [README](https://github.com/zenstory-ai/oh-story-dsh#升级到新版本后要做什么) 与 [CHANGELOG](https://github.com/zenstory-ai/oh-story-dsh/blob/main/CHANGELOG.md)。

---

本项目为独立开源社区插件，与 DeepSeek 官方无隶属、合作或背书关系；DeepSeek Harness 名称与相关品牌标识归其权利人所有。 · [MIT License](LICENSE)
