# Changelog

本文件记录 `@oh-story/dsh` 的用户可见变更。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。

小节名使用 Keep a Changelog 的六个英文类别（`Added` / `Changed` / `Deprecated` /
`Removed` / `Fixed` / `Security`），正文为中文。收紧到会拒绝旧输入的改动记入 `Changed`。
同步上游时写清上游版本号与提交，便于定位。

## [Unreleased]

### Added

- 新增支持 DSH `0.4.1-alpha.1`（npm `alpha`），支持范围扩展为 `>=0.4.0-rc.2 <0.4.1-0 || >=0.4.1-alpha.1 <0.4.2-0`。默认配套仍是 `0.4.0-rc.2`。
- DSH 的 Agent Mode 会话里，Agent 正在写的文稿也会实时显示在编辑器中。文稿内容若由程序拼接或计算得出，仍要等写完才显示。
- 插件页可以调整「工作区文件上限」和「单个文件大小上限」，保存后立即生效。文件上限以前固定为 1000 个，长篇连载会列不全；现在默认 10000 个，最多 30000 个，到达上限时工作台会提示去哪里调高。
- 插件页的「概述」换成中英文使用说明，介绍从哪里开始、怎样和 Agent 一起改稿，以及哪些操作会产生费用。
- 新增设置 `dramaAdapterConfig`，用来指定自己的短剧适配器配置文件。在 `cordis.patch.yml` 里填绝对路径，它优先于环境变量 `OH_STORY_DRAMA_ADAPTER_CONFIG`。
- **布局**：目录和对话的宽度可以自己调。拖动分隔线，或选中分隔线后按方向键；双击恢复默认宽度。调好的宽度保存在当前浏览器里。
- **文稿**：小说和短剧的文稿右上角新增「讨论」。点一下就会转到对话，并把当前文件放进输入框，已经写好的内容不会丢。
- **文稿**：DSH 的「快捷键」列表里能找到「保存文稿」（⌘S / Ctrl+S）。另有五个命令可以自己设置按键：展开或收起创作工作台、显示或隐藏目录、切换阅读与编辑、上一章、下一章。
- **目录**：可以搜索了。点目录右上角的放大镜，输入标题、路径或章节号，例如输入 137 就能找到第137章；按 Esc 清空并返回目录。
- **目录**：在文件或文件夹上点右键（或按 Shift+F10），会打开 DSH 自己的菜单，可以直接「添加到对话」。上下方向键、Home 和 End 可以在目录里移动。

### Changed

- **布局**：打开或收起创作工作台的按钮移到了会话顶部的标题栏，不再浮在消息和环境卡片上。还没开始的新会话没有标题栏，按钮仍在右上角。
- **布局**：对话和正文不会再被压得过窄。放不下时，目录改为从左侧滑出；再窄就一次只显示一栏，四个工作台都用右上角的开关切换，短剧也有了「制作 / 对话」。
- **布局**：打开 DSH 右侧边栏后如果放不下，工作台会先切到对话，方便你继续交流；关掉侧边栏，作品会自动回来。正在工作台里输入时不会切换。
- **布局**：工具栏变窄时，「目录」「对话」「制作详情」会先收成图标，鼠标停上去能看到名称，不再挤成好几行。
- **打开作品**：打开以前用过的作品文件夹时，工作台会先摆好上次的布局，并显示「正在打开作品…」，内容出来后各栏不再跳动。普通代码项目不受影响。
- **跟随写作**：AI 写作时，画面会一直停在最新写出的文字上。你可以放心打开别的文稿、切换工作台或往上翻看，画面不会再被拉回去；想回去时，点「回到正在写的文稿」。
- **文稿**：文稿在你改动期间又被改过时，四个工作台用同一个提示询问用哪一版。可以先「对比两版」再选；选错了，在继续编辑之前都能「撤销」，草稿原样恢复。
- **文稿**：游戏和视频文稿的「讨论」在输入框已有内容时，也会直接放入当前文件，不用再手动复制。
- **文稿**：保存时按钮不再消失，保存完光标回到文稿里。视频文稿不再重复显示已保存状态，窄屏下的文稿选择框换成与其他工作台一致的样式。
- **媒体服务**：图片、视频、配乐、配音和转文字的服务改为按名称列出，例如「Fish Audio 配音」「Seedance 视频」，直接写明有没有配置密钥、还缺什么，不再列一长串变量名。同一份清单可以在短剧和视频的「制作详情」、插件页和「工作台设置」里打开，在一处保存，其他打开的页面会自动更新。
- **媒体服务**：一个服务的密钥、模型、音色和地址放在同一张表单里，一次保存。没保存成功的那一项会保留你填的内容，并说明怎么改。
- **短剧**：点「生成关键帧」「生成视频」「生成素材」或批量生成时，会先看对应的生成服务有没有连接。没连接就先不发消息，按钮旁会提示「还没连接图片生成服务」，你可以选「去连接」或「仍然继续」。
- **短剧**：发到对话里的生成消息变短了，只写要生成什么、放到哪里和任务 ID，并说明先看参数和费用、你确认后再开始。批量生成只列镜头，不再重复全部提示词。确认前不生成、不扣费的规则没有变。
- **短剧**：「生成记录」改名为「生成任务」，状态统一为：正在准备参数、排队中、等你确认、生成中、已完成、失败、已取消。参数准备好之后才会显示「等你确认」。可能已经扣费但还没找到结果的任务，仍单独显示「结果待核对」，并提醒你先刷新看看，避免重复扣费。
- **短剧**：画布默认显示更大，卡片文字更清楚；还没生成的画面统一写作「还没有画面」。「批量生成关键帧」和「批量生成视频」改为同样的普通按钮样式。
- **欢迎引导**：卡片更短，四个入口排成一行。点一下会填入一句没写完的话，例如「我想写小说，故事是：」，接着写完再发送就行，不用记命令。四个工作台的空白页也用同样的开头。
- **欢迎引导**：关闭后可以马上点「撤销」找回来，也可以之后在「插件 → Oh Story 创作工作台」重新打开。
- **外观**：主按钮、弹窗、下拉菜单、开关、复选框、图标和选中的文件行改用 DSH 自己的样式，浅色与深色主题下都与 DSH 一致。「放弃本地草稿」这类二次确认不再几秒后自动取消，焦点先落在「取消」，连按回车不会误确认。
- **Role 改为后台运行**：派出 Role 后对话马上可以继续用，多个 Role 可以同时工作，每个做完后各自把结果送回对话，也不再受 Agent Mode 里 10 分钟的时限影响。按「停止」只停当前回复，不会停掉已经派出的 Role；要停某个 Role，请在 DSH 的子智能体列表里停止它。DSH 同时最多运行 8 个子智能体，超出时会提示稍后再派。
- **媒体生成改为后台任务**：确认后，图片、视频、语音、配乐和转写在 DSH 后台继续运行，按「停止」或结束当前回复都不会中断，完成后会通知 Agent。要停止短剧生成，在工作台「生成任务」里点「停止本机任务」；所有媒体任务也都能在 DSH 的后台任务列表里结束。停止的只是本机任务，供应商已接的单不能撤回，仍可能计费。
- 对话空闲、后台还有 Role 或媒体任务时，工作台会继续刷新文件，全部结束后再刷新一次，新文件不用等到下一轮对话才出现。
- 同一条媒体命令在同一会话里还在运行时，再次调用不会重复提交，只会返回正在运行的任务。短剧工作台里正在生成的画面或视频，也不能再点一次重新生成；批量生成会跳过正在生成的镜头，并说明跳过了几个。如果认不出正在运行的任务里有哪些镜头，会先拦下同类的新任务，等它结束。
- 有些生成的结局在当前对话里看不到：它是在分叉前的原对话里开始的，或者 DSH 异常退出、没有留下结束记录。重新生成这些镜头时，工作台会先问你，说明以前的任务可能还在运行、可能重复扣费，由你选择「仍要重新生成」或「取消」；批量生成只问一次，并说明涉及几个镜头。已经有成果的镜头不会问。如果同时还没连接生成服务，两件事会分开问，答应一件不算答应另一件。你确认后，Agent 会先核对并取回以前的成果，再准备新任务。
- 从正在生成的会话分叉出新会话时，新会话会说明原来的对话里可能还在生成，不会把它当成已经结束，也不会让新会话里的任务一直停在「生成中」。
- Role 和媒体生成的工具卡片显示后台工作的真实进展：运行中、完成、失败或已停止。媒体任务没有正常完成时，会注明可能已经计费。Role 没来得及把结果送回对话就停了时，卡片会直接说明，不再让你继续等。在分叉出的新会话里，卡片会说明 Role 的结果发到原来的对话。
- 在 Agent Mode 里，会要求 Agent 用 DSH 的写入工具改文稿。程序若绕开这些工具直接写文件，大纲检查和写后提醒不会触发。
- 派出 Role 时，改为遵循 DSH「插件 → 子智能体」里的「最大递归深度」和「子智能体默认模型」。把深度设为 0 会同时停用 Role。
- 更新追踪文件的说明不再每写一次正文就重复一遍：同一会话里每本书只发一次，追踪状态变化或对话被压缩后才再发，节省上下文。疑似硬伤仍然每次提醒。
- 会话选用远程执行主机时，创作工作台会说明暂不支持，不再把本机同名目录当成项目打开。
- 内置短剧适配器的配置改存到 DSH 的缓存目录。旧的 `~/.cache/oh-story-dsh*` 目录不再使用，可以删除。

### Fixed

- 作品暂时读不到时，四个工作台都会说明「暂时读不到作品，文件还在你的文件夹里」，可以直接重试，不再误显示成「开始一部新作品」。刷新失败时，已经打开的内容会继续显示。工作台收起时，打开按钮上会写明「作品没读到，点此重试」。
- AI 写完后会恢复你原来的阅读方式：原来在看预览，写完仍是排好版的预览，不再停在带 `#` 号的源码里。
- 「Skill 被本地副本覆盖」的提示改为文稿上方的一行说明，不再挡住项目目录。文件位置和处理办法收在「详情」里。
- 使用读屏软件时，目录和文稿按标题朗读，不再读出文件路径，并会读出「未保存」「AI 正在写」「已删除」。
- 工作台打开时，对话文字中间不再有一条看不见、点不动的竖带。那是 DSH 调整对话宽度的把手，工作台打开后落在了错误的位置，现在会先收起，关闭工作台后恢复。
- 当前回复结束后，还在后台生成的短剧任务不再被标成「状态待确认」（现在叫「结果待核对」）。任务被停止、失败或因 DSH 关闭而中断时，会说明供应商可能已经计费，并提示先取回成果，不要直接重新生成。DSH 异常退出、没有留下结束记录时，会说明任务可能还在运行；Agent 给批次另起了名字时也一样。
- DSH 或会话关闭、会话被归档时，如果媒体任务或 Role 还没把结果送回对话，你下次发消息时 Agent 会收到说明：哪些任务和 Role 中断了、哪些可能已经计费、应先核对文件并找回结果，而不是一直等待或直接重跑。
- 如果 DSH 关闭时没来得及记下媒体任务的结局，它的脚本可能还在本机运行并继续计费。Agent 会先检查，再征求你的意见。Agent 的命令受沙箱限制、看不到系统里的其他进程时，会请你在系统的进程列表里确认，不会说脚本已经停了。
- 你在消息里写出任务编号来询问进展时，Agent 同样会先收到任务中断或结局不明的说明，不会因此漏掉。
- 从一个对话分出新对话时，原对话里还在进行的媒体任务和 Role 仍归原对话。新对话的 Agent 会知道这一点，不会空等结果，也不会自己重新提交。
- 媒体任务正在停止时，再次运行同一条命令不会启动新任务，而是提示先等它停下并核对结果。
- Agent 正在写作时，用 Esc 关闭工作台的对话框或面板，不再被 DSH 算作「连按两次 Esc 停止」的第一下，避免误停。
- 会话移到其他目录（例如 worktree）后，工作台、大纲检查和媒体脚本都改用新目录，不再读写原来目录里的文件。
- 在长会话里刷新页面或重新打开短剧工作台，Agent 调整的镜头顺序和登记的任务不再丢失。
- 资料调研 Role（`story-researcher`）现在可以联网搜索和读取网页。
- 更新、重新启用或停用插件时，正在运行的 Role 一直受原来的工具限制，插件重新加载后恢复角色设定。加不上限制的 Role 不会启动。
- 没装开发者工具的 macOS 上，启动 DSH 不再弹出安装开发者工具的对话框。
- Role 和短剧生产的工具卡片在准备阶段就显示角色名、集数和动作，动作都有中文名称。手动停止的调用显示「已停止」，不再显示「失败」。
- 停止 Role 或媒体任务后，Agent 会知道任务已取消，不再当成失败处理。媒体脚本无法启动时，提示会给出系统错误名（如 `EACCES`）。
- 通过带路径前缀的地址访问 DSH 时，互动游戏试玩不再是空白。
- 五个游戏 Skill 的说明改短，末尾的中文不再被 DSH 截掉，用中文提出「小说改游戏」等要求时，Agent 能看到对应的触发语。
- 早期 DSH 分叉出来的会话可以打开创作工作台，不再被当成子代理会话。
- 别人查看你分享的会话时，不再出现打不开文件的工作台；对话里的创作工具卡片照常显示。
- 在一处开关空白会话的欢迎引导后，其他已打开的页面会立即更新，不用刷新。

## [0.2.2] - 2026-12-30

升级时请把 DSH 换成 `0.4.0-rc.2`，再安装本版插件。这一版同步四套上游的新版本，并修复 DSH 的 Agent Mode 下派不出 Role 的问题。既有项目无需迁移。

### Changed

- **默认配套 DSH `0.4.0-rc.2`（npm `latest`），支持范围收窄为 `>=0.4.0-rc.2 <0.4.1-0`**。更早的 DSH 不再能安装新版插件，请升级 DSH；`0.3.0-rc.4` 至 `0.4.0-rc.1` 也可以固定 `@oh-story/dsh@0.2.1`。Node.js 要求不变。DSH `0.4.1-alpha.1` 尚未支持，安装时会被 DSH 拒绝。
- **同步 Oh Story 0.14.1**（`31cd89101807`）：重写全部长篇题材包和其余 15 份短篇题材包。
- **同步 Drama Skills 0.14.4**（`11e51cd71b30`）：补充外部提交参考视频前的脱敏处理、复杂长镜头拆镜或 3D 预演的选择、同阵营造型，以及双参考换装。
- **同步 NovelToGame 0.10.1**（`d87cec34e1a0`）：新增 2D 角色序列帧与发光特效的生产参考；灰盒试玩过关后锁定手感参数，再换正式美术。
- **同步 video-recap-skills 1.2.0**（`9f0a3c659149`）：竖屏取景可以缓移，成片切点逐帧复核，外挂字幕可用本机 Whisper 对齐，剪映导出补齐裁切、混音与透明素材。*升级*：已预乘 Alpha 的 `.mov` 叠层，导出剪映前需写 `alpha_mode: "premultiplied"`；`recap.narration_gain` 已移除，旧工程里的该字段会被忽略。

### Fixed

- DSH 的 Agent Mode 会话里，Oh Story 的 Role 可以正常派出，内置参考资料也能读取；此前会提示缺少 `read` 工具。这种会话里，Agent 正在写的章节仍要等写完才会出现在编辑器中。
- 编辑使用 Windows 换行的文稿时，保存后保留原来的换行格式，撤回改动会清除未保存标记。带 BOM 的文稿保存后仍保留 BOM。
- 短剧设定里名字互相包含的人物（如「林夏」和「林夏宁」）不再配错设定图，两人各有自己的卡片；造型图（如「林夏婚纱」）显示造型自己的设定，不再显示人物的。
- 视频质检新增的片头重播、正文缺少冷开场片段、长时间没有字幕、末句字幕疑似截断四项提示显示中文名称。
- AI 更新文稿时，流式预览只读，保存快捷键和按钮不会再把未写完的内容覆盖到原文件。重写分镜期间保留手排镜头和选材。
- 切换会话后，其他会话的未保存草稿仍会触发浏览器离页提示。打开更多会话时优先保留有草稿的会话。
- 阅读预览并滚动后，切回源码打字不会再替换旧选区。短剧概况连续打开同一剧本的不同场次时，光标跟到对应场次。
- 剪辑单读取失败时仍可查看短剧分镜和画布，修复文件后可重试。时间轴补齐整段字幕、单独定时的字幕和提前配音，竖屏预览按交付尺寸显示。
- 视频「改稿」按段落定位解说，避免误选同名字段或配音文件路径。第 201 段起也可编辑，超过 1,000 段时打开完整原文。体检标记跟随对应的成片或粗剪。

## [0.2.1] - 2026-12-25

在 0.2.0 改版的基础上，把四个工作台用真实项目逐屏走查了一遍，修掉挡内容、丢位置和窄屏错位的问题，并精简界面文字。DSH 与 Node.js 要求和 0.2.0 相同，既有项目无需迁移。

### Changed

- **讨论内容不再挡住工作台**：输入框里已有草稿时，带过去的讨论内容显示在对话列、输入框正上方，可以直接复制；以前它浮在左下角，会盖住工作台并拦住点击。
- **短剧概况如实显示进度**：五个阶段分为完成、进行中、未开始，只有清点的内容全部存在才打勾，并始终显示数量；「成片」用镜头名列出还缺哪些画面，缺画面的镜头可一键去分镜生成。
- **短剧画面完整显示**：设定、分镜和画布里的横屏、竖屏静帧都不再被裁切；分镜卡的「提示词与原文」直接显示提示词；画布的连线和版本标记看得清了。
- **小说编辑栏固定为一行**：文件名、字数和上一章 / 下一章各只出现一次；目录显示「第012章 标题」；人物卡开头的配置信息只在源码里显示；宽表格的列宽按内容分配。
- **游戏文稿分开笔记与工程文件**：「更多项目文件」只列可读笔记，代码和构建产物收进「游戏工程文件」；报错与新版本提示改为安静的一行。
- **界面用词统一**：可见的 `Chat` 改为「对话」或「讨论」，保存、读取、冲突提示改成平实的句子；欢迎引导不再显示斜杠命令；字符图标和浏览器默认三角换成统一的线性图标。

### Fixed

- 修复游戏和视频工作台的对话无法用滚轮滚动、看不到较早消息的问题。
- 修复小说在预览 / 源码、文件或工作台之间切换时丢失阅读位置的问题；收起或展开对话后也停在原处附近。
- 修复短剧在「文稿」里切换剧集后仍显示上一集剧本的问题。
- 修复游戏全屏时点「讨论试玩」没有反应的问题；现在会先退出全屏，再把内容填进输入框。
- 修复视频「讨论当前画面」把文件路径和版本指纹填进输入框、「改稿」没有定位到所选段落（包括只有 `timeline.json` 的项目），以及播放离开后段落仍高亮的问题。
- 修复手机宽度下的多处错位：小说编辑区和目录抽屉偏移、短剧展开对话后页签点击无效、游戏文稿挤成两栏、「制作 / 对话」切换盖住第一条消息。
- 修复深色模式下选中页签看起来凹陷，以及游戏预览和短剧画面的黑色描边。

## [0.2.0] - 2026-12-25

四工作台界面与交互架构全面改版并对齐 DeepSeek Harness 原生视觉系统。默认配套 DeepSeek Harness `0.3.0-rc.4`（npm `latest`），同时支持 `0.3.0-rc.5`（`next`）与 `0.4.0-alpha.1`（`alpha`），需 Node.js `24.22.3+` 或 `26.13.1+`。仍使用 DSH `<0.3.0-rc.4` 的用户请固定插件 `@oh-story/dsh@0.1.34`。既有小说、短剧、游戏和视频项目无需迁移。

### Added

- **短剧工作台新增「概况」默认首页与三轨互动时间轴**：短剧默认落点由关系画布改为创作者优先的「概况」页（首屏成片播放器、五步制作进度、关键镜头缩略图、场景列表与去重后的视觉设定卡）；「成片」页升级为画面 / 台词 / 音频三轨时间轴，支持点击定位与播放头实时跟随。
- **视频工作台新增互动解说时间轴**：预览播放器下方增加按时长比例排布的解说 / 保留原声分段轨道，支持点击跳转并与右侧解说稿实时双向高亮联动。
- **新增 DSH 原生组件库与设计规范**：新增 1.5px 线性 SVG 图标库（`workbench-icons.tsx`）、支持分组与键盘导航的 DSH 风格弹层选择器（`workbench-select.tsx`），并在根目录沉淀 [DESIGN.md](DESIGN.md) 统一四个工作台的视觉、对比度与交互约定；重连事件 `connection/reset` 时自动刷新工作区并展示轻量骨架闪烁态。

### Changed

- **统一四个工作台的顶栏壳层与极简空状态**：小说工作台采用与其他工作台一致的 `46px` 横向顶栏，去掉重复品牌头并支持一键收起右侧原生对话；全站面板开关统一为对称的「目录」与「对话」图标按钮；四个工作台的空状态统一精简为「线性图标 + 一句标题 + 一行简介 + 唯一主按钮」，小说空项目自动隐藏空目录栏与空编辑器顶栏，不再暴露 `/story` 等开发命令。
- **精简高频标签与「制作详情」弹窗**：短剧标签收口为「概况 | 设定 | 分镜 | 成片 | 画布」，「生成记录」移至右侧胶囊，卡片内次级区更名为「提示词与原文」，动作文案统一为「生成 / 重新生成」；视频与游戏工作台移除低频「创作画布」标签，分别聚焦「预览 | 文稿」与「试玩 | 文稿」。视频与短剧「制作详情」弹窗改为固定吸顶关闭栏、首屏自然语言摘要，并将 Python / FFmpeg / 适配器与原始 JSON 诊断默认折叠至高级区。
- **同步 Drama Skills 0.14.3 后续提交（`fd7aaa78515c`）**：同步剧集概况与仪表盘改进清单。

### Fixed

- 修复浅色模式下原生层级背景发白导致控件不可见、语义状态色与暗色主按钮对比度不足的问题，全站文字与状态色满足 WCAG AA 对比度。
- 修复游戏工作台窄屏顶栏按钮与悬浮「制作 / 对话」胶囊重叠、短剧成片与媒体库原生下拉框双箭头、同组共享视频镜头缩略图重复，以及窄屏（390px）短剧时间轴刻度挤压与视频解说稿抽屉缺少遮罩的问题。
- 修复游戏试玩切回「试玩」标签后跨源 iframe 首帧未提交导致偶发首击丢失的冒烟竞态。

## [0.1.36] - 2026-12-24

默认配套 DeepSeek Harness `0.3.0-rc.4`（npm `latest`），同时新增适配 `0.3.0-rc.5`（`next`）与 `0.4.0-alpha.1`（`alpha`），需 Node.js `24.22.3+` 或 `26.13.1+`。仍使用 DSH `<0.3.0-rc.4` 的用户请固定插件 `@oh-story/dsh@0.1.34`。既有小说、短剧、游戏和视频项目无需迁移。

### Added

- 新增 DeepSeek Harness `0.3.0-rc.5`（npm `next`）与 `0.4.0-alpha.1`（npm `alpha`）宿主兼容线与类型/契约验证工程（`compat/hosts/{next,alpha}`），兼容范围扩展为 `>=0.3.0-rc.4 <0.3.1-0 || >=0.3.0-rc.5 <0.3.1-0 || >=0.4.0-alpha.1 <0.4.1-0`，`@deepseek-ai/schemastery` peer 范围扩展至 `^3.20.1 || ^3.20.2-alpha.3`。

### Changed

- 小说工作台同步 [Oh Story 0.14.0](https://github.com/zenstory-ai/oh-story/releases/tag/v0.14.0) 后的 `main` 快照（`7806f35843c1`，14 Skills、7 Roles，`agents_version` 51）。上游仓库已改名为 `zenstory-ai/oh-story`，完成 22 个短篇赛道 v2.1 原型与高频连环组合升级，移除 62 份题材包的“常见毒点 / 劝退点”小节。
- 短剧工作台同步 [Drama Skills 0.14.3](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.3)（`745075395ed1`，12 Skills）：新增 Seedance 2.6 模型卡（`seedance-2.6.md`）、16:9 字幕与节奏改进及更可靠的付费任务取回；`short-drama-edit` 改用恒定增益加峰值限制器（`volume` + `alimiter`）统一成片响度以保住停顿安静，外部混音指引与提示词同步更新。
- 视频解说工作台同步 [video-recap-skills 1.1.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v1.1.0) 后的 `main` 快照（`61439888f88b`，2 Skills）：合入成片切点闪帧与偏移检测（`rendered_flash` / `rendered_cut_offset` / `residual_cut_bleed`）、`transitions_preview.jpg` 与 `audio_qa_16k.wav` 听审导出、剪映导出修复、`probe.py --faces` 与 `reference_metrics v2` 桥接，移除废弃 `narration_gain`；视频标签补齐新增 `check.json` 复核提示中文标签。
- 游戏工作台同步 [NovelToGame 0.10.0](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.10.0) 后的 `main` 快照（`6f0898a07418`，5 Skills）：同步最新 `README.md` / `README_EN.md` 与 `game-qa` 验收指引。

## [0.1.35] - 2026-12-20

升级前请将 DeepSeek Harness 更新至 `0.3.0-rc.4`。仍使用 `0.3.0-rc.3` 的用户请固定插件 `@oh-story/dsh@0.1.34`。

本版支持在短剧和视频工作台直接配置媒体服务。小说、短剧和游戏项目无需迁移。续做旧视频项目时，请按新片型重新确认制作方案。`timeline.json` v3 与 `check.json` v1 保持兼容。

### Added

- 短剧和视频解说的「制作详情」现在可以直接保存、替换或移除媒体 Key、模型名和接口地址，并查看配置来源。DSH「设置 → 模型」保存的同名 Key 会自动生效。保存项由本机各项目共享，立即覆盖同名启动环境变量，移除后恢复环境变量（[#112](https://github.com/zenstory-ai/oh-story-dsh/issues/112)）。

### Changed

- **宿主线切到 DeepSeek Harness `0.3.0-rc.4`（npm `latest` 与 `next`）**：兼容范围收窄为 `>=0.3.0-rc.4 <0.3.1-0`（需 Node.js `24.22.3+` 或 `26.13.1+`），不再声明 `0.3.0-rc.3`（旧宿主请固定插件 `0.1.34`）。
- 点击左上角的当前工作台名称即可切换小说、短剧、游戏或视频。选择起步卡片或在输入框键入 `/` 后，欢迎引导会自动收起，可随时重新展开。
- 使用项目外的 Key 时，若自定义地址来自项目 `.env`，请在工作台保存可信地址或在启动 DSH 前导出。短剧基础地址须使用 HTTPS，且不能包含查询参数或片段。自定义适配器路径 `OH_STORY_DRAMA_ADAPTER_CONFIG` 也须在启动前显式设置。请确保 Python 位于宿主 `PATH` 的绝对目录中。
- 同步 [Oh Story 0.13.4](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.13.4)（`4ba8602c904383d4208863d2b736745d7d54c201`，`agents_version` 48 → 49，14 Skills、7 Roles，[#184](https://github.com/zenstory-ai/oh-story-dsh/issues/184)）：长短篇检测器、写作规则与 7 个 Role 按篇幅拆离（长篇规则迁入 `long-writer-rules.md`、`long-architect-rules.md`、`long-consistency-rules.md`，短篇写作的立项与交付迁入 `short-plan.md`、`short-delivery.md`）；62 份题材包打通立项、建角、起草、审稿与扫榜；拆文补齐「目标 × 认同 × 上位补偿」三层诊断，长篇排纲建立四档详略；收紧章尾预告腔、破折号与省略号等去 AI 味复核门槛。DSH 正文门禁同步上游短篇策略：只有 `题材与大纲.md`（没有 `设定.md`）的短篇，首写 `正文.md` 前同样需要 `小节大纲.md`。
- 同步 [NovelToGame 0.10.0](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.10.0)（`214d8baa97a5a0ae16a054d56ada3d7834a5cb93`，5 Skills，[#185](https://github.com/zenstory-ai/oh-story-dsh/issues/185)）：新增微信/抖音小游戏与 TapTap 制造全流程适配，收紧视觉优先、控字密度与双视口盲玩验收（文字墙、遮挡主舞台或桌面操作不可发现会判 `P1`，旧作品复验可能不再通过）。游戏标签只预览 `build/app/index.html` 网页版本，小游戏或 TapTap 制造工程由 Agent 说明改在对应平台开发者工具或简报批准的替代环境中验证；云构建与消耗平台积分前都要你逐次确认。
- 同步 [video-recap-skills 1.1.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v1.1.0)（`a6b49c207550b7831d13d25fb5aeac4f3c878431`，2 Skills，[#186](https://github.com/zenstory-ai/oh-story-dsh/issues/186)；跨越 `0.10.0`、`1.0.0` 两个版本）：按混剪、原声对白快剪、营销号解说与长篇跨集解说四套片型手册编排，新增 `tighten.py`（去空隙精剪）、`separate.py`（人声分离）、`beats.py`（BGM 卡点）、`reframe.py`（横转竖）与动态花字，开工先跑 `probe.py --preflight` 风险自检，`check.py --inspect-dir` 生成单文件看片页 `out/qa/report.html`。这些新功能需要上游 `pyproject.toml` 列出的 Python 包（缺包时降级并提示）；首次用到人脸/人体检测或人声分离会下载开源模型权重、首次 Remotion 渲染会运行 `npm install`，Agent 只在 `BRIEF.md` 允许联网且你同意后执行，否则带 `--no-download` 跳过并如实记为限制。

### Removed

- 视频解说不再提及上游已移除的审片台（`dashboard.py`）与跨项目素材库（`library.py`）；审片请用视频标签与 `out/qa/report.html`。

### Fixed

- 视频解说稿更新后，右侧文稿会同步刷新，播放器保留当前播放位置。修复窄窗口下短剧制作详情被截断的问题。

### Security

- 媒体脚本隔离项目环境对解释器和内置适配器的影响。视频脚本调用 FFmpeg 等辅助程序时不再传递供应商 Key。

## [0.1.34] - 2026-12-18

本版本同步上游 Oh Story `0.13.3` 与 Drama Skills `0.14.2`（NovelToGame `0.9.0`、video-recap-skills `0.9.0` 仍是最新发布版本），并将默认宿主线切到 DeepSeek Harness `0.3.0-rc.3`（npm `latest`）、同时适配 `0.3.0-rc.4`（npm `next`），正式淘汰 `0.2.2-rc.5` 与 `0.2.3-alpha.4` 兼容层，并按上版预告删除已弃用的插件 `trustedHosts` 配置项。仍停留在 DSH `<0.3.0-rc.3` 的环境请固定插件 `@oh-story/dsh@0.1.33` 或升级 DSH（Node.js 需 `24.22.3+` 或 `26.13.1+`）。既有短剧、游戏与视频项目无需迁移；旧小说若使用了 5 个已改名的题材包（长篇「年代种田经商」「西幻游戏同人」「青春甜宠文娱」「现言脑洞快穿」→「古代种田经商」「西方奇幻领主」「青春校园甜宠」「现言脑洞吃瓜」；短篇「仙侠奇幻末世」→「仙侠奇幻」），写下一章前在 `设定/题材定位.md` 或 `设定.md` 补选新包名即可，书稿、大纲与追踪无需迁移。

### Changed

- **默认宿主升级至 DeepSeek Harness `0.3.0-rc.3`（npm `latest`），并适配 `0.3.0-rc.4`（npm `next`，[#179](https://github.com/zenstory-ai/oh-story-dsh/issues/179)）**：兼容范围收窄为 `>=0.3.0-rc.3 <0.3.1-0 || >=0.3.0-rc.4 <0.3.1-0`（需 Node.js `24.22.3+` 或 `26.13.1+`），不再支持 DSH `0.2.2-rc.5` 与 `0.2.3-alpha.4`（旧宿主请固定插件 `0.1.33`）。`@deepseek-ai/schemastery` peer 范围升级至 `^3.20.1`。
- 同步 [Oh Story 0.13.3](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.13.3)（`0a4ad741645db4bbb3de5ca6a0c5696894d97501`，`agents_version` 47 → 48，14 Skills、7 Roles，[#178](https://github.com/zenstory-ai/oh-story-dsh/issues/178)）：主流题材包扩至 62 份（38 长篇 + 24 短篇）并改由助手读故事选包（5 个旧包名改名，不再识别）；`story-review`（只诊不改：查卖点/毒点/人设/逻辑/一致性）与 `story-deslop`（默认改稿：清 AI 腔与水分、整标点）解耦分工，DSH 路由桥同步写明先审稿再去味的黄金顺序；补齐平静比喻腔与辩证腔检测、校准长短篇检测门槛，并同步 `story-long-scan`、`story-short-scan` 的举证口径与正文门禁的「全本完」收尾识别。
- 同步 [Drama Skills 0.14.2](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.2)（`9b25bffe7b40afc7b6f166fc6732cb63b7785ee1`，12 Skills，[#180](https://github.com/zenstory-ai/oh-story-dsh/issues/180)）：`short-drama-video-prompts` 新增可灵 Kling 4.5 Preview 模型卡（`kling-4.5-preview.md`，含首尾帧控制、多镜合生与续拍指引）与外置接口首尾帧配置示例；修复设定图写在分镜之后或出图落盘后未挂进首帧 `输入参考图` 的问题，`creator_markdown_check.py` 与 `production_tool.py` 对漏挂或未改绑实图给出非阻断提醒。

### Removed

- **删除已弃用的插件配置项 `trustedHosts`**（自 `0.1.33` 起已不再生效）：游戏试玩链接与工作台接口统一遵循 DSH 自身 `client-connection` 的 `trustedHosts` 配置。
- **移除 DSH `0.2.2-rc.5` 与 `0.2.3-alpha.4` 历史兼容层**：删除 `/api/oh-story/workbench.css` 静态路由、HTML `<link id="oh-story-workbench-css">` 注入与 `lib/workbench.css` 重复产物（工作台样式现统一随客户端模块注册的 `meta().stylesheets` 安装）；删除 `dsh-compat.ts` 跨线垫片与 `[data-sidebar-chat]` 回退路径，插件工具直接通过 `defineTool({ host: "independent" })` 声明执行主机无关性并直读 `exec.host`。

## [0.1.33] - 2026-12-13

本版本同步上游 Drama Skills `0.14.1`，并适配 DeepSeek Harness `0.3.0-rc.1`（npm `next`；默认线仍为 `0.2.2-rc.5`，`0.2.3-alpha.4` 继续支持；Oh Story `0.13.2`、NovelToGame `0.9.0`、video-recap-skills `0.9.0` 仍是最新发布版本）。另按插件架构审查做了一轮加固：短剧与视频解说的付费生成改由新工具 `oh_story_media_run` 传入 Key（此前 DSH 会把 Key 从 Agent 的 shell 中清掉）、同名 Skill 遮蔽插件版时给出提示、修复用 `apply_patch` 改写正文时长篇写作门禁不生效的问题，并收紧游戏试玩的源隔离。DSH `0.2.3` 线的下限升到 `alpha.4`，插件接口的错误格式改为 `{ code, message }`（直接调用 `/api/oh-story/*` 的脚本需调整）。既有小说、短剧、游戏与视频项目无需迁移。

### Added

- **适配 DeepSeek Harness `0.3.0-rc.1`（npm `next`，[#172](https://github.com/zenstory-ai/oh-story-dsh/issues/172)）**：宿主兼容范围新增 `>=0.3.0-rc.1 <0.3.1-0`，默认线仍为 `0.2.2-rc.5`，`0.2.3-alpha.4` 继续支持。DSH 0.3.0 把工具的执行环境字段由 `environment` 改名为 `host`；插件的 `oh_story_role`、`oh_story_bundled_reference` 与短剧生产工具同时声明两种写法，会话选择了远程执行主机时不会再被 DSH 以 `HOST_UNSUPPORTED` 拒绝，写作门禁也能继续识别绑定到远程主机的写入、不拿本机文件去判断。与 DSH 自带的子代理一样，`oh_story_role` 派出的 Role 仍从本机开始运行，不继承父会话选择的远程主机。
- 模型加载的 Skill 若被项目或用户目录里的同名副本遮蔽（例如上游 `story-setup` 为其他宿主放进 `.agents/skills/story` 的那份），DSH 会先弹出审批，写明实际将加载的副本路径，以及想用 DSH 改造版时应重命名或删除的目录；批准即照常加载该副本。插件同时提供 `GET /api/oh-story/skill-shadows?sessionId=<id>`，列出当前会话里被遮蔽的插件 Skill；打开的创作工作台左下角会据此提示哪个 Skill 将加载哪份副本、该重命名或删除哪个目录（DSH 本次 Skill 发现不完整时注明结果可能不全），可关闭。
- DSH「插件」页现在显示 Oh Story 的中英文名称、简介与图标（`locale/en.json`、`locale/zh.json`、`icon.svg`），不再只显示 npm 包名；插件的三个配置项（`editorMaxBytes`、`trustedHosts`、`welcomeGuide`）补上中英文说明。使用引导里「重新开启引导」的位置也随之改写为「插件 → Oh Story 创作工作台」。
- **新增 `oh_story_media_run` 工具，短剧与视频解说的付费生成终于拿得到 Key**：DSH 会把名字含 `KEY`、`TOKEN`、`SECRET`、`PASSWORD` 的环境变量从 Agent 的 shell 中清掉，所以此前在启动 DSH 前导出的 `ARK_API_KEY`、`MINIMAX_API_KEY`、`OPENAI_API_KEY`、`FISH_API_KEY`、`ASR_API_KEY` 等，Agent 在终端里运行生成脚本时一个也读不到。现在短剧 `run` / `run-batch` / `collect` 与视频解说的云端配音（`tts.py`）、远程转写（`transcribe.py`）改由这个工具运行：它只运行内置脚本，把该脚本用到的 Key 直接传给这一个子进程，Key 不进对话、不写文件，输出里出现的 Key 会被遮去；每次运行都需你确认（「完全访问」模式除外）。Key 只在运行 DSH 的本机，所以会话选择了远程执行主机时，DSH 会拒绝这个工具，需切回本机再生成。

### Changed

- **DSH `0.2.3` 线的兼容下限由 `0.2.3-alpha.3` 收窄为 `0.2.3-alpha.4`**：alpha.3 从未经过打包冒烟验证（两者的模型目录接口不同），npm `alpha` 也早已更新。`engines.dsh` 现为 `>=0.2.2-rc.5 <0.2.3-0 || >=0.2.3-alpha.4 <0.2.4-0 || >=0.3.0-rc.1 <0.3.1-0`；仍在用 DSH `0.2.3-alpha.3` 的用户请升级到 `0.2.3-alpha.4`，否则安装与启动时 DSH 会拒绝加载本插件。
- npm 包的 `peerDependencies` 从 25 个减为 10 个，只保留 Host 运行时真正导入、必须与 DSH 共享实例的包（`dsh-fs`、`dsh-llm`、`dsh-scope`、`dsh-session`、`dsh-skill`、`dsh-subagent`、`dsh-subprocess`、`dsh-system-prompt`、`dsh-tools` 与 Schemastery）；Cordis、浏览器端 DSH 包与 React 不再列为 peer。DSH 是否接纳插件仍只看 `engines.dsh`，安装方式不变。
- `story`、`story-setup`、`browser-cdp`、`story-long-scan`、`story-short-scan` 五个 Skill 在 DSH 里的简介改为与 DSH 版内容一致，不再提启动 Dashboard、检查更新、为 Claude Code 等宿主部署或提取登录 token 等 DSH 版不做的事；触发词不变。
- 短剧「制作详情」与视频解说的环境检查不再把 Agent 用不到的 Key 标成「已配置」：DSH 进程里有、但 Agent 的 shell 看不到的 Key 显示为「DSH 进程已设置 · Agent 的 shell 看不到」，并说明生成时由 `oh_story_media_run` 传入；检查改经 DSH 的子进程服务运行，并注明只反映运行 DSH 的本机（会话选了远程执行主机时不代表远程机器）。
- 插件接口出错时统一返回 `{ "code": "oh-story/<原因>", "message": "<中文说明>" }`，不再是 `{ "error": "..." }`；会话不存在、被子 Agent 占用、正被另一个 DSH 进程写入时分别返回 404、409、409，不再一律 404。直接调用 `/api/oh-story/*` 的脚本请改读 `code` 与 `message`。
- 游戏试玩预览只在本机回环别名（`127.0.0.1` ↔ `localhost`）上保留独立源与 `localStorage`；在 DSH 页面同源或远程部署上，试玩页一律运行在不透明源沙箱里，游戏脚本无法以 DSH 页面的身份行事。响应不再对所有来源返回 `Access-Control-Allow-Origin: *`，只对不透明源请求返回 `null`。
- 打开游戏试玩不再唤醒未打开的会话：会话的 Agent 未在运行时，试玩地址返回 409 并提示先在 DSH 中打开该会话。
- 发布包不再附带上游 video-recap-skills 的 `CHANGELOG.md` 以及 NovelToGame、video-recap-skills 仓库根目录的 README（运行时从不读取）；Skill 内的参考文档与脚本不受影响。
- 在 DSH `0.2.3-alpha.4` 与 `0.3.0-rc.1` 上，工作台样式随插件脚本一起由 DSH 安装，首次打开不会先出现无样式的工作台；插件也不再往这两条线的页面里注入样式表链接，页面不会再额外下载一遍约 150 KB 的 `/api/oh-story/workbench.css`。DSH `0.2.2-rc.5` 仍沿用原来的样式表链接。
- 窄屏下游戏、视频与小说工作台的「制作 / 对话」（小说为「文稿 / 对话」）切换改为一组按下状态按钮：当前按下的一项以底色与加粗标出（高对比度模式下加系统色描边），读屏软件读出当前按下的一项，用 Tab 与 Enter/空格切换（不再用左右方向键）；插件也不再给 DSH 自己的对话区加 `tabpanel` 角色与 id。
- 同步 [Drama Skills 0.14.1](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.1)（`fae8c424cfce276224f8368ae8c311e2225d3546`，12 Skills，[#170](https://github.com/zenstory-ai/oh-story-dsh/issues/170)）：`short-drama-video-prompts` 新增 HappyWan / happywan-prime 视频提示词模型卡（`happywan.md`，首尾帧与参考素材互斥、内置投产单任务最多 16 份参考）；`short-drama-produce` 新增生成服务内容审核拒绝的分流处理（拆分、改写或换参考都算新的付费任务，需重新确认）；`short-drama-develop` 按原著篇幅决定取材范围并在分集表记录 `source_chapters`；`short-drama-write` 明确一场戏只写一个时间、一个地点。

### Deprecated

- 插件配置项 `trustedHosts` 弃用且不再生效，下一版删除。游戏试玩链接现在总是绑定生成它时 DSH 已放行的 Host，远程访问只需在 DSH 自身连接配置（`client-connection`）的 `trustedHosts` 中列出地址；配置里仍有该项时插件照常加载，只在日志中提示。不带绑定 Host 的旧试玩链接（0.1.33 之前生成）会被拒绝，刷新工作台即可得到新链接。

### Removed

- `@oh-story/dsh` 根入口只导出 Cordis 插件所需的 `name`、`inject`、`Config`、`apply` 与默认对象，不再导出 Skill provider、Role 工具、工作区路由、Drama 适配器等内部辅助函数与类型；这些从来不是公开接口，DSH 加载插件不受影响。

### Fixed

- 修复升级到 DSH `0.3.0-rc.1` 后，早先用 `0.3.0-alpha.1` 回退功能产生的会话（`origin: rewind`，DSH 已移除回退入口但保留这些会话）打不开创作编辑器、被当成子 Agent 会话拒绝的问题。
- 旁路会话（side）在未记录父会话时也不再能打开创作编辑器，与子 Agent 会话一致。
- 修复模型用 `apply_patch` 改写正文时，长篇写作门禁（缺细纲、追踪文件损坏时阻止落章）与写后提醒完全不生效，拆文助手用 `apply_patch` 写批次输入文件也总被误拒的问题。插件此前读错了 DSH `apply_patch` 的参数名（DSH 用 `input`），自 0.1.29 起一直存在。
- 启用 DSH 实验性执行主机插件的 `prefix` 模式时，带主机前缀的写入工具（如 `build_write`）不再绕过拆文助手的写入围栏。
- 单个 Skill 的 `SKILL.md` 头部格式有误时，只跳过这一个 Skill 并在日志中记录，不再让同一套的全部 Skill 一起从 DSH 消失；头部改用 YAML 解析，引号与转义写法都能识别。
- 标记为 Oh Story Role、却无法确认是哪个 Role 的子 Agent（Role 名未知或子 Agent 记录损坏），不再被当作普通子 Agent 放行，而是禁止改动文件。
- 插件停用或更新时，已运行的 Role 子 Agent 的人设与工具限制会一并撤除。
- 修复 Linux 上 DSH 用 bubblewrap 沙箱运行命令时，短剧生成脚本读不到插件写在系统临时目录的内置适配器配置（沙箱里的 `/tmp` 是独立的空目录）。配置在 Linux 上改写到 `$XDG_CACHE_HOME`（未设置时为 `~/.cache`）下；macOS 与 Windows 不变。
- 修复同时打开多个会话（或一个会话已有创作文件、工作台已打开）时，另一个空白会话里的使用引导被一起隐藏的问题：每个会话的引导现在只看本会话的状态。
- 拆文助手的写入围栏不再受其他插件监听器顺序的影响：即使排在前面的插件直接放行写入，文件名与目录不符的写入仍会被拒绝。
- 修复在 DSH `0.2.3-alpha.4` 与 `0.3.0-rc.1` 上，会话面板保持停靠（DSH 默认）时，1440px 宽的窗口里工作台右侧空出约 280px 的空白、对话栏被挤到 300px 左右（问答卡片的提交按钮被截断，模型与权限选择器缩成图标）的问题：DSH 为停靠的会话面板在对话区右侧预留的空间，在工作台打开时不再保留。
- 修复游戏试玩出现带长链接的运行期错误时，预览区被撑宽到窗口之外，「载入新版本」「刷新」、设备切换与「全屏试玩」都移出屏幕的问题；提示条现在依次排在状态栏上方，长报错折行后最多显示两行，展开错误列表可看全文。试玩时出现运行期错误、而新版本已经准备好时（例如在 Agent 写到一半时载入了试玩），「载入新版本」直接出现在错误栏里；窄面板里错误栏的按钮放不下时换到下一行，不会挤掉报错文字。
- 修复竖屏（9:16）成片在视频「成片」预览中只露出上方三分之一、播放控件与烧录字幕被遮住的问题；任意画幅的视频都完整显示在播放区内。
- 修复游戏与视频「文稿」中，文末的来源信息压在正文上的问题。
- 修复窄屏视频工作台在「对话」里滚动时，「制作 / 对话」切换跟着滚出屏幕的问题；小说与视频的「对话」中，对话首行也不再被这组切换按钮遮住。
- 修复小说编辑器在出现「保存」或「✓ 已保存」时，文件名被挤得只剩一个字的问题：空间不足时操作按钮换到第二行。
- 视频项目里两个同名字幕文件（如不同目录下的 `xx.srt`）不再显示成两条一模一样的「SRT 字幕（xx.srt）」，同名时会带上所在目录，目录也同名时继续往上带，直到能区分。
- 短剧「制作详情」的运行环境说明去掉了过时的「Drama 0.13.0」版本号，改为不带版本号的说明。

## [0.1.32] - 2026-12-07

本版本修复 DSH Web / Desktop 上 Oh Story Roles 读不到项目文件的问题。上游 Skills 与宿主兼容范围不变（默认 `0.2.2-rc.5`，并适配 `0.2.3-alpha.4`），既有作品无需迁移，更新插件后新开会话即可生效。

### Fixed

- 修复在 DSH Web / Desktop 上通过 `oh_story_role` 派出的 Role（story-architect、character-designer、narrative-writer、consistency-checker、story-explorer、chapter-extractor 等）只拿到打包参考、读写文件与命令行工具全部缺失的问题（[#167](https://github.com/zenstory-ai/oh-story-dsh/issues/167)）。DSH 把这些工具注册在会话所选的 Agent 预设里，插件 0.1.28 起却只放行全局注册的工具；现在 Role 按自己所在的会话继承预设里的工具，story-review 的 full/lean 审稿、长篇拆文分批提取等流程不再被迫退回主会话单独执行。
- narrative-writer 与 story-researcher 在 Windows 上改用 DSH 预设提供的 `pwsh`，不再因为只认 `bash` 而没有命令行可用。

### Changed

- 会话所选模式不提供读文件工具时（例如不带文件工具的预设），派需要读项目的 Role 会直接报错并提示换用带文件工具的模式（如 `Standard`），不再派出一个读不了书稿的子代理。

## [0.1.31] - 2026-12-07

本版本同步上游 Oh Story `0.13.2`，并适配 DeepSeek Harness `0.2.3-alpha.4`（默认线仍为 `0.2.2-rc.5`；Drama Skills `0.14.0`、NovelToGame `0.9.0`、video-recap-skills `0.9.0` 仍是最新发布版本，无需变动）。宿主兼容范围不变，既有小说、短剧、游戏与视频项目无需迁移。

### Changed

- 同步 [Oh Story 0.13.2](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.13.2)（`e0b7f2d7ec55802f31f2c1a7597eac22cece936c`，`agents_version` 47，14 Skills、7 Roles）：36 份长短篇题材包按真实爆款语料重新校准；长短篇写作补齐核心场面逐拍展开与章节/单元末尾的期待交接；新增 `recall_long_benchmark.js` 按世界观、开篇、分卷、大纲、正文、修改各阶段召回拆文库对标要点，写作提示词瘦身并加入跨章连续性与常识逻辑自检；`storyctl` 与交付检查新增不拦截的段落节奏提示；修复短篇修改阶段对标召回跨题材串文风，以及拆文索引、拆文批次管理与长短篇输出校验的若干问题。上游新增的 Codex / OpenCode 部署生成脚本不随包发布（DSH 不需要部署步骤）。
- **适配 DeepSeek Harness `0.2.3-alpha.4`**：插件的 `oh_story_role`、`oh_story_bundled_reference` 与短剧生产工具声明与执行环境无关，在会话选择了远程执行环境时不会再被 DSH 拒绝；写作门禁遇到绑定到远程执行环境的写入时，不再拿本机文件去判断。拆文助手无法从本机确认拆文目录，在远程执行环境中的写入一律拒绝，因此长篇拆书暂时只能在本机环境进行。宿主兼容范围保持 `>=0.2.2-rc.5 <0.2.3-0 || >=0.2.3-alpha.3 <0.2.4-0`。

### Fixed

- 修复在 DSH `0.2.3-alpha.4` 上，工作台右侧 Chat 的输入框没有贴住底部、最后一条回复被输入框遮住的问题（DSH 改为在输入框与对话内容内部重置输入框高度变量，工作台改用自己测量的高度）。
- 修复从欢迎页「编短剧」「做互动游戏」起步卡或空白工作区开始创作时，工作台一直停在「小说」并显示「当前工作区还没有小说文件」、要刷新页面才切到短剧或游戏的问题：空白工作区不再提前定下工作台，Agent 写出第一份作品后自动切到对应工作台。
- 去掉游戏试玩预览 CSP 中浏览器不支持的 `[::1]` 来源，打开试玩时不再在浏览器控制台报两条 `frame-ancestors` 错误（实际允许的嵌入来源不变）。

## [0.1.30] - 2026-12-04

本版本同步上游 Oh Story `0.13.1` 与 Drama Skills `0.14.0`（NovelToGame `0.9.0`、video-recap-skills `0.9.0` 与 DeepSeek Harness `0.2.2-rc.5` / `0.2.3-alpha.3` 均为当前最新稳定/测试线，无需变动）。既有小说、游戏与视频项目无需迁移；短剧既有草稿若含被猜读的旧格式（如 `0:05` / `1分05秒` 时长、非短码语言标签或剪辑单缺交付规格），升级后校验将直接报错提醒，按下方说明补齐即可。

### Changed

- 同步 [Oh Story 0.13.1](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.13.1)（`545d022adfe00484d98d415747db7210c8a787aa`，`agents_version` 47，14 Skills、7 Roles）：全 36 份长短篇题材包（22 长篇 + 14 短篇）按真实网文语料精修并去工程词白话化；长短篇拆文与写作新增 3 支零依赖 Node.js 校验与召回脚本（`validate_long_output.js`、`validate-short-output.js`、`recall_short_benchmark.js`），升级 `build_architect_brief.js` / `build_writer_prompt.js` 的自动召回与文风基线注入，修复 GB18030/CR-only 原文解码、非 1 节号切分与高密人物关系图双环布局。
- 同步 [Drama Skills 0.14.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.0)（`028d8698c5ce18d66dba4d6e975fa82fb294869e`，12 Skills，[#162](https://github.com/zenstory-ai/oh-story-dsh/issues/162)）：`short-drama-video-prompts` 新增 Kling 4.0（`kling-4.0.md`）与 MAGI-2（`magi-2.md`）视频提示词模型卡，内置 MiniMax H3 投产支持 `prompt_expansion_mode`；全链路检查器、投产、剪辑与估时统一共享 Markdown 读法并收紧旧猜读边界（时长须写秒数或「待定」，剪辑单交付规格不可解析时直接报错，分镜 `来源` 以场景 ID 开头，`short-drama.json` 语言用短码如 `zh-CN`/`en`，合生分组 `输入参考图` 仅接受真实参考图或「无」/「无（文生视频）」，成片字幕统一白色）；新增 `edit_tool.py check --plan-only` 投产前纸面预检剪辑单（DSH `short-drama-edit` 技能桥同步说明）、`episode_intake.py check-map` 与 `novel_index.py --ignore-preamble`。

## [0.1.29] - 2026-11-28

本版本收窄 DeepSeek Harness 宿主兼容范围至 `0.2.2-rc.5` 与 `0.2.3-alpha.x`（移除 `<0.2.2-rc.5` 兼容层）；仍停留在 DSH `0.2.0-rc.2` 或 `0.2.1` 的环境请固定插件 `0.1.28` 或升级 DSH。既有小说、短剧、游戏与视频项目无需迁移。

### Added

- **适配 DeepSeek Harness `0.2.3-alpha.3`**：支持 React 19、Cordis `4.2-alpha`、Schemastery `3.20-alpha`、`apply_patch` 文本补丁工具（接入写作门禁、`oh_story_role` 角色工具集与编辑器实时跟随），以及 DSH `0.2.3` `webserver/request` 下的隔离源游戏预览。
- **创作防误触与撤销保护**：所有工作台的「载入磁盘版本」与「放弃本地草稿」升级为内联两步确认，避免误点丢失未保存草稿；游戏与视频文稿的已删除草稿恢复面板补齐「复制草稿」；短剧、游戏与视频无限画布「复位」旁新增「撤销复位」与分组分隔线，支持一键恢复误复位前的排布与视野。
- **全屏与快捷操作完善**：游戏试玩与视频预览全屏按钮改为可切换（进入全屏后显示「退出全屏」，再次点击直接退出并监听 `fullscreenchange`）；扩大 `⌘S / Ctrl+S` 覆盖范围（只要焦点不在右侧 Chat 输入框内即可保存当前已修改文稿）；无限画布支持 `Esc` 或点击选中条 `×` 取消选中，空筛选时提供「显示全部」快捷恢复。

### Changed

- 同步 [Oh Story 0.13.0](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.13.0)（`848d48f36baeb45a9e919529723ad25949c1a36b`，`agents_version` 45 → 47，14 Skills、7 Roles）：升级写作流程参考（`flow-drafting.md`、`flow-opening-plan.md`、`deslop-guide.md` 等）与区间细纲（`细纲_第001-010章.md`）支持，写作门禁同步上游标点、括号省略与英文词自检规则并兼容 `apply_patch`。
- 同步 [video-recap-skills 0.9.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.9.0)（`94994e217078d112d84f86d60e026074cf680338`，2 Skills）：新增 `plan.py` 镜头规划与配镜报告（`plan.json`）、`frames.py --shots` 按镜抽帧及 `references/long-form.md` 长篇连续解说模式；视频工作台识别并展示 `plan.json` 制作产物。
- **精简宿主兼容范围**：`engines.dsh` 与 `@deepseek-ai/dsh-*` peer 范围收窄为 `>=0.2.2-rc.5 <0.2.3-0 || >=0.2.3-alpha.3 <0.2.4-0`，移除 `0.2.0-rc.2` / `0.2.1` 遗留回退路径（旧 `/oh-story/*` 非游戏路由、`subagents.start` 旧分支与 DOM 注入欢迎页回退），全部非游戏接口统一运行在 `/api/oh-story/*` 与官方 `conversation.hero.frame` 插槽。
- **创作体验精简与去术语**：空项目状态下隐藏不可用的「试玩/预览 · 创作画布 · 文稿」页卡；短剧生产操作新增防连点提交态，失败或状态待确认任务卡补齐「刷新核对 / 去 Chat 查看」恢复入口，工作台设置「显示全部」在已全选时自动置灰；「Adapter 配置」改为「媒体接口配置」、「无法隔离来源」改为「当前预览环境暂不支持本地存档」，生产工具卡片动作名改为中文直白表述。

### Fixed

- 修复短剧画布、镜头清单、素材页在缺失文档时点击「去 Chat 整理」错误填入「本集成片」提示词的问题，现按缺失内容生成明确的自然语言引导。
- 修复视频工作台提示条（如字幕导出失败、缺少视频）藏在隐藏预览页卡内导致在「文稿」或「画布」页卡看不到反馈的问题。
- 修复短剧「成片」页仅有 1 个镜头时状态误显示「已可合成」但「合成成片」按钮置灰无说明的问题，现明确提示「至少需要 2 个镜头才可合成成片」。
- 修复小说工作台收起左侧目录后无法切换工作台、打开设置、刷新或收起工作台的问题，收起后在编辑器顶栏保留紧凑控制入口。
- 修复短剧无限画布在 DSH `0.2.3-alpha.3` 右侧会话状态栏开启、视口变窄时首屏左侧卡片被裁切的问题。
- 修复欢迎引导页关闭失败时报错未透出、关闭过程无「关闭中…」反馈，以及输入框已有草稿时点起步卡误覆写剪贴板的问题。

## [0.1.28] - 2026-11-22

### Added

- **小说工作台阅读与导航体验升级**：正文预览与源码顶栏新增「← 上一章 / 下一章 →」快捷切章与底部章节导航条（支持根目录 `正文/` 与多书 `{书名}/正文/`）；桌面端新增可折叠左侧文件目录按钮；正文阅读与编辑采用 `42rem` 舒适版心并实时显示中英文字数与保存成功提示（`✓ 已保存`）。
- **短剧工作台生产进度与画布过滤**：制作详情旁新增可点击的一行式进度条（剧本 · 设定 · 关键帧 · 视频 · 成片）；无限画布新增「全部 / 待准备 / 已生成」分段筛选器（未命中节点与连线自动柔和淡化）与多版本缩略图 `V1/V2` 角标；新增 `MUSIC-*` 配乐卡片与音频播放预览。
- **互动游戏试玩错误日志与讨论入口**：预览沙箱新增运行期错误捕获桥接，支持累计最多 10 条去重错误、展开查看全部报错并一键「全部带去 Chat 修复」；预览状态栏新增「讨论试玩」入口。
- **视频解说质检时间轴与新建引导**：成片与剪后片播放器下方新增质检标记轨（按时间戳定位 `fail`/`warn` 提示，点击直接跳转对应时间点）；项目选择器新增「+ 新建视频项目」入口，支持 `timeline.json` v3、`check.json` v1（`review_hints`）与 0.8.0 本地优先环境检查。
- **欢迎引导 2×2 快速起步卡**：空白会话引导卡新增「写小说 / 编短剧 / 做互动游戏 / 剪视频解说」四方向一键填入对话入口，同时保留清晰的 `Standard` / `PTC` / `Minimal` 会话模式边界提示。

### Changed

- 同步 [Oh Story 0.11.0](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.11.0)（`e5a8b98657c05ddb3d53b77d5afe696a63d79985`，`agents_version` 44 → 45，14 Skills、7 Roles）：核心写作、拆文、导入、审稿、发布准备与作者记忆脚本全面迁至零依赖 Node.js 18+（Python 3 仅用于长篇拆文可选关系图渲染 `render_relation_chart.py`）；写作门禁重构为「确定性硬底线 + 可确认放行的软提醒」，角色快照扩容至 64 KiB，退役三层灵感库。现有书稿、设定、追踪和作者记忆无需迁移。
- 同步 [Drama Skills 0.13.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.13.0)（`7fed9dfcd33c5a3134ff1b51709dd826488b5aab`，12 Skills）：确立软门禁架构与跨宿主可移植性，技能目录移除内置 `selftest.py` 与硬编码模型默认名（生图主入口改名 `openai-image`，保留 `gpt-image-2` 兼容别名，生图与配乐须显式传入 `parameters.model` 或 `OPENAI_IMAGE_MODEL` / `MINIMAX_MUSIC_MODEL`）；`/short-drama-edit` 新增 `--screen-text-mode auto|remotion|ffmpeg|off`（无 Node/Remotion 时普通 `字卡` 自动回退 `ffmpeg` ASS 烧录）与 `--overlay-renderer` 外置叠层协议，并打通 `MUSIC-*` 成片配乐条目全链路。
- 同步 [video-recap-skills 0.8.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.8.0)（`4ae6380a6a5a24199f2ecaf203ac4e38a3471eb5`，2 Skills）：架构瘦身为 6 支无状态原子 CLI（`probe.py` / `frames.py` / `transcribe.py` / `tts.py` / `render.py` / `check.py`）+ 3 支随包叶工具（`packaging.py` / `export_jianying.py` / `library.py`）与单支 `video-reference`（`analyze_reference.py`），全面转向本地优先的纯 Markdown 创作工作区（`BRIEF.md` / `MEDIA_NOTES.md` / `EDIT_PLAN.md` / `PROMO.md`）+ `timeline.json` v3 + `check.json` v1（`review_hints` 软门禁）；视频工作台同步支持 0.8.0 新工作区文稿与 `out/preview.mp4`、`out/final.mp4` 预览，同时保留既有 0.7.x 工程的只读兼容。若旧项目仍依赖 0.7.1 单体流水线脚本（`recap.py` 等），请固定使用插件 `0.1.27`。
- 默认宿主更新到 npm `latest` / `next` 的 [DeepSeek Harness 0.2.2-rc.5](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.2-rc.5)（需要 Node.js 24.9+），配套 Cordis `4.1.0` / Schemastery `3.19.0`；兼容范围 `>=0.2.0-rc.2 <0.2.1-0 || >=0.2.1-alpha.1 <0.2.2-0 || >=0.2.2-alpha.2 <0.2.3-0` 不变（`0.2.3-alpha.1` 暂未纳入默认线）。
- **DSH 0.2.2-rc.5 原生架构升级与双线兼容**：工作台 API 迁至 DSH `connection.fetch.register`（`/api/oh-story/*`，自动兼容 `0.2.0-rc.2` 的 `/oh-story/*`）；欢迎引导卡迁至官方 `conversation.hero.frame` 插槽（保留 `<0.2.2-rc.2` 兼容回退）；工作台样式独立打包为静态 `lib/workbench.css` 并通过 `webserver/index-inject` 注入与按需重试，客户端 JS 体积由 379 KB 降至 275 KB；会话工作台桥接改为轻量祖先卸载监听，避免在会话流式输出期间常驻 `document.body` 全树观察。

### Fixed

- 修复窄屏（`<620px` / `<720px`）下小说、短剧、游戏与视频工作台的网格列/行优先级冲突、短剧顶部工具栏滚动脱离、视频画布在 DSH `0.2.0-rc.2` 下被列宽拖动热区拦截点击、弹窗内边距区域误触发背景关闭、视频亮色主题对比度不足及长草稿删除后无法复制挽救等问题。
- 修复 `oh_story_role` 在子会话释放时的并发竞态、`native-hooks` 对短篇 `正文.md` 与中文括号正常措辞的误判、`video-narrative` 丢弃 `duration: null` 预配音草稿条目，以及 Markdown 相对路径图片与反向代理挂载前缀的 URL 解析问题。

### Security

- 加固游戏试玩预览路由与工作区文件/媒体接口：预览令牌改为 12 小时分桶 HMAC 并绑定规范化 `Host`（12–24 小时过期、常量时间校验）；严格校验 `Host` authority 与 `previewContentSecurityPolicy`（覆盖 IPv6 `[::1]`，拒绝非裸 authority 注入）；回退 `/oh-story/*` 路由统一委托 `connection.admit` 并校验 `owner` 主体；拦截符号链接逃逸与点文件越界访问，为工作区遍历加入 `node_modules` 跳过与深度/数量上限，媒体 Range 响应改用定点分段读取并在客户端断开时主动取消流。

## [0.1.27] - 2026-11-17

从 0.1.26 升级无需迁移项目。更早版本的短剧字段迁移要求仍见升级说明。

### Added

- 新增「工作台设置」：可隐藏不常用的小说、短剧、游戏或视频页卡，按浏览器工作区记住选择，也可一键显示全部。隐藏不删除项目、不关闭 Skills 或制作任务；至少保留一个页卡，自动定位与文件跟随不再打开隐藏项。

### Changed

- 同步 [Drama Skills 0.12.1](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.12.1)（`37232f6d22e174c36e321d2e3a1a3ae871e7d602`，12 Skills）：短剧拆解新增从真实成片反推《剧本.md》的路线，烧录字幕拼版带编号和时间轴映射，补齐台词与画面校对并修复字幕测量细节。既有项目无需新增迁移。

### Fixed

- 修复插件启用时在每个空白会话无条件注入欢迎引导屏并误称「Oh Story 已加载」的问题（[#128](https://github.com/zenstory-ai/oh-story-dsh/issues/128)）：欢迎卡可直接点击「关闭欢迎引导」持久关闭，也可在左侧「插件 → `@oh-story/dsh`」开关或 profile 配置 `welcomeGuide: false` 中随时控制；关闭后空白会话不再弹出欢迎屏，含已有作品文件的工作区仍照常打开创作工作台。欢迎文案与文档同步说明真实边界：查看与编辑已有作品不依赖会话模式，新建作品触发 `/story`、`/short-drama`、`/novel-to-game quick`、`/video-recap` 等技能需当前会话所选模式已启用技能工具（如 `Standard`、`PTC`；`Minimal` 等未启用技能工具的模式不会加载本插件技能）。

## [0.1.26] - 2026-11-15

0.12.0 之前的短剧项目若要续写下游文档或运行 `creator_markdown_check.py`，需先把现有五份 Markdown 文档中的旧字段改成现行直白名称；只浏览已有项目无需改动，短剧工作台仍兼容已有《分镜.md》里的 `### 冻结关键帧提示词`。小说、游戏与视频项目无需迁移。

### Changed

- 同步 [Drama Skills 0.12.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.12.0)（`047ae8625021f038ee7581d6222064f0c169ce59`，12 Skills）：五份创作者文档统一改用直白字段名（`时代背景` / `室内照明` / `外观特征` / `提示词名称` / `连戏锁` / `锁定词`、`### 首帧提示词` / `动作` / `出场设定`、`开场画面` / `动作过程`），0.12.0 之前的项目续写或跑检查前需把旧字段改名，短剧工作台仍兼容已有《分镜.md》里的 `### 冻结关键帧提示词`。`MiniMax H3` 只要求 `MINIMAX_API_KEY` 与 `MINIMAX_VIDEO_MODEL`，分辨率和时长范围改为可选覆盖，供应商说明合并为 `short-drama-produce/references/builtin-providers.md`；内置 `seedance` 与 `minimax-h3` 默认放行角色参考音频（`reference_audio`），自定义外部接口仍需在 `reference_roles` 中显式声明。`/short-drama-edit` 支持 `GROUP-*` 多镜容器计入剪辑单，同画幅不同分辨率或帧率的片段在渲染时自动统一，画幅不一致仍会拦下。
- 同步 [NovelToGame 0.9.0](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.9.0)（`48328cd756cd400e617e97dc3bd5c4b42cda3f72`，5 Skills）：`game-build` 改为先做灰盒可玩切片并通过试玩再做正式美术，`targetFinish: graybox` 的项目跳过 `design/ART_DIRECTION.md`；在 DSH 里，灰盒试玩和 `game-qa` 首轮盲玩都用当前 Preset 可见、没读过设计与源码的子代理完成。
- 同步 [Oh Story 0.10.5](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.10.5)（`41a9b6c855d7d29a2bf214b4eefda2b10a0e8afb`，`agents_version` 42 → 44，14 Skills、7 Roles）：精简长短篇规划、审稿与去 AI 味参考说明，短篇选题按故事处境与转折找读后感受；现有书稿、设定、追踪和作者记忆无需迁移，重装后新开会话即可加载新 Roles。
- 同步 [video-recap-skills 0.7.1](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.7.1)（`36df69fe9e702dc2f15ccd05fac878ad623cf346`，2 Skills）：默认多模态理解模型改为 `mimo-v2.6-flash`；宣发文案从 `packaging_plan.json` 拆成独立的 `promo_copy.json`，「视频」标签的文稿同步展示「宣发文案」以及音效方案、原片字幕、解说稿检查记录。
- DSH 0.2.2 试用线更新到 npm `next` 的 [DeepSeek Harness 0.2.2-rc.3](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.2-rc.3)，默认宿主仍为 `0.2.2-rc.1`，兼容范围不变。

### Fixed

- 修复短剧无限画布中素材参考卡片第二行说明文字被底部裁切，以及小说文件树顶栏标题窄列截断的问题。

## [0.1.25] - 2026-11-12

### Changed

- 同步 [video-recap-skills 0.7.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.7.0)（`fc40ffd3f2356d7738c1b4d7111f6e781f17e811`）：六个视频生产技能（理解、写稿、剪辑、配音、合成与编排）合并为一个自包含的 `/video-recap`，`/video-reference` 仍是按需拆片的独立技能，`/video-script` 等入口不再单独出现。新增声明式包装（`packaging_plan.json`）与自动封面、音效轨和录音室级混音，成片默认必须通过最终质检，残帧、半句被切、冷场等五道底线问题会直接拦下。「视频」标签的文稿里新增「包装方案」与「镜头复核」。
- 同步 [NovelToGame 0.8.0](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.8.0)（`270a603c903536fdccb6049237d138314e1209ac`）：概念、世界设计、美术方向三个技能合并为 `game-design`（7 → 5 个技能），`concepts/CONCEPT.md`、`design/GAME_DESIGN.md`、`design/ART_DIRECTION.md` 位置不变；`game-qa` 改为两轮新玩家盲玩，另写 `qa/playtest-report.md`；`game-build` 新增游戏内文字精修，并先探测宿主可用的渲染与 3D 工具再选构建路线。在 DSH 里，首轮盲玩用当前 Preset 可见、没读过设计和源码的子代理进行。
- 默认宿主更新到 npm `latest` 的 [DeepSeek Harness 0.2.2-rc.1](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.2-rc.1)（需要 Node.js 24.9+），配套 Cordis `4.1.0` / Schemastery `3.19.0`；`0.2.1-rc.5` 与 `0.2.0-rc.2` 继续支持，试用线换成 npm `next` 的 `0.2.2-rc.2`。插件声明的兼容范围不变。

### Removed

- 视频不再提供 dub（英译中、克隆原声替换人声）、「声音已定稿只改画面」路线、MiMo 解说评审与视频分片概览（随 video-recap 0.7.0）。旧版 `work/` 打印的续跑命令若带 `--edit-mode dub`、`--review-narration`、`--mimo-video-overview` 等已删除参数会报错，去掉这些参数再跑；`EDIT_MODE`、`TARGET_DURATION` 环境变量设了就会被拒绝，改用对应命令参数。仍需要 dub 请单独使用 video-recap-skills 0.6.2。

### Fixed

- 写作 Role（`oh_story_role`）在 DSH `0.2.2-rc.2` 上照常可用：新宿主把子代理任务的字段从 `request` 挪到了启动参数本身，插件现在两种写法都带上，新旧宿主各读各的。
- 在 DSH `0.2.2-rc.2` 上欢迎卡和创作工作台照常出现：新宿主在对话滚动区外多包了一层，插件原来找不到挂载位置。
- 「视频」标签的运行环境检查不再把 `MIMO_VIDEO_API_KEY` 算作已配置的 MiMo Key（0.7.0 已不读取它），Agent 侧的环境检查改指 `scripts/doctor.py`。

## [0.1.24] - 2026-11-08

### Added

- `/short-drama-breakdown` 新增字幕时间扫描、音轨测量、逐镜切片和整集还原。还原需要当前 DSH 会话有能同时读取视频画面和音轨的工具。还原文档保存在 `输入/对标/<REF-ID>/还原/`，自有或已获授权的还原项目可单独打开，在「短剧」工作台继续制作。

### Changed

- 同步 [Oh Story 0.10.3](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.10.3)（`78011b2077410207a7bd6490942618d83fb282c8`，`agents_version` 39 → 42，14 Skills、7 Roles）。精简写作和拆文说明，发布资料可边填边存，番茄短故事省略简介。更新插件并开启新会话即可加载新 Roles，现有书稿、设定和追踪照常可用。
- 同步 [Drama Skills 0.11.2](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.11.2)（`3d813c30871b4db5f2387d83bdc3a49db8ce7b2b`，12 Skills）。精简短剧创作说明，补充跨镜空间、角色音色和剪辑衔接的做法。已登记的对标素材要补记允许用途和外部模型上传许可。未允许上传时只在本机测量。
- 同步 [NovelToGame 0.7.1](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.7.1)（`f342e23d46c08a8b659e738ef4453f1e40a08042`，7 Skills），合并重复的改编、制作与试玩说明，现有游戏项目可继续制作和试玩。
- 调整短剧生产提示、视频环境提示和安装文档的中文表述。相关改动见 [#110](https://github.com/zenstory-ai/oh-story-dsh/pull/110)。

### Fixed

- 小说排纲助手可读取跨书对标资料，短篇检查可从其他目录运行并单独报告导语字数，长短篇扫榜采集日期与文件名一致。

## [0.1.23] - 2026-11-05

### Changed

- 同步 [NovelToGame 0.7.0](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.7.0)（`b06f4b3b4f33fba9446454203251cade6a154f27`，7 Skills）：互动影游成为支持的形态——每个影响后续的选择之后接一段演出后果的短过场，故事接在过场最后一帧上继续；新增过场的设计、预算、美术与制作做法，QA 检查每个选项都播放自己的过场、没有视频时游戏照常可玩；读文字时的配乐改用延音乐器。
- DSH 0.2.2 试用线换成 [0.2.2-rc.1](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.2-rc.1)（npm `next`），发布前的打包浏览器验证改名 `pnpm test:dsh:next`。默认宿主仍是 npm `latest` 的 `0.2.1-rc.5`，兼容范围不变；试用 0.2.2 需要 Node.js 24.9+。

- 视频区改为「预览 / 创作画布 / 文稿」：边看画面边核对解说，有可靠剪辑对应关系时可回看原片。默认页面以播放器为主，不再重复项目标题和信息栏，段落定位与讨论都在解说稿内。解说可逐段改稿与保存，已有配音和视频保持原样；切换视图保留播放位置，新版由创作者明确载入。原生 Chat 按需展开，制作记录、环境与质检原文收进「制作详情」。
- 将选中内容带到 Chat 时保留原有草稿、引用和附件；旧版 DSH 没有安全的草稿初始化接口时，展开同一段 Chat 并保留可查看、复制的讨论内容，不替换现有输入。
- 游戏区改为「试玩 / 创作画布 / 文稿」：已有故事、玩法、美术与真实可玩版本在同一空间组织；原生 Chat 可收起，切换视图保留试玩进度，制作中保留当前画面，新版由创作者明确载入。文稿可直接编辑与保存，并保留草稿和并发冲突处理。

- 短剧默认进入集级无限画布：故事场次、人物与场景参考、镜头和已有图片/视频在同一空间查看；卡片可移动、缩放、打开原文并切换真实成果版本。剧集选择独立于当前打开的文稿，布局与视野按集保留。从卡片准备生成时仍留在画布，卡片显示真实任务状态，原生 Chat 展开供核对确认。
- 短剧沿用 DSH 的主题和原生 Chat，文稿目录与 Chat 可分别收起，为画面留出空间；在画布继续创作会展开同一会话，已有输入草稿和附件不会被覆盖。
- 素材、生成记录和成片保留在画布旁的入口，制作环境与文档诊断收到「制作详情」；已写好提示词与真正生成的媒体分开显示，生产仍先预检、再在 Chat 确认。

### Removed

- 插件不再附带《金瓶梅 · 风月总账》示例游戏。NovelToGame 0.7.0 把它做成了约 100 MB 的互动影游，随包分发会让每次安装都多下载这么多。欢迎卡上的「先玩内置示例」和「游戏项目」里的「内置示例」一并去掉；你自己的游戏项目照常显示和试玩。安装包随之小了约 18 MB。

## [0.1.22] - 2026-11-03

### Added

- 短剧新增 `/short-drama-breakdown`（对标拆解，随 [Drama Skills 0.10.2](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.10.2)）：用 ffmpeg 量你放进项目或在会话里指定的标杆剧——每集多长、平均几秒一个镜头、多少时间有人说话、开场与集尾怎么接——再用同样的口径量自己的剧本、分镜或成片，列出差距交给对应技能。在 DSH 里它只量你提供的材料，不会自己上网搜或下载对标视频；宿主缺 ffmpeg/ffprobe 时直接说明，不凭眼估。

### Changed

- 同步 [Oh Story 0.10.0](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.10.0)（`95c698a73a71874ec9e1cb9b0af99b36926d5160`，`agents_version` 38 → 39，14 Skills、7 Roles）：卷纲、细纲、题材定位、短篇设定和小节大纲改用大白话，老书的卷纲细纲照样能读能写；开书多一份 `设定/全书梗概.md`；每章检查用白话给出能不能交，并报碎度供参考；前三章安排一次赌注够大的正面冲突；汇报只说故事；写作技法不再鼓励碎句，引号里的省略号保留。书稿、设定和追踪不用迁移，DSH 里也不用重跑 `/story-setup`。
- 作者记忆只用你确认过的条目（随 Oh Story 0.10.0）：不再生成「待确认」清单，之前记下却没确认过的习惯不再生效，想保留的再说一次。文风裁决、灵感库召回、正文分两批写和每章契约四问已移除。
- 同步 Drama Skills 0.10.1 与 0.10.2（`c8f90a79032da8dd3deeec2da3abd2b063939fe5`，12 Skills）：审生成素材时小瑕疵默认交给剪辑，只有补不回来的段落才要求重生成；续接段在内置生产工具里提交不了时会问一次改用逐段起始帧还是交给你的工具；剪辑 `verify` 提示前后音量差超过 10 dB 的切点；成片响度落在容差内就算完成；漫剧默认平均镜长按 9 部连播漫剧实测改为 2.6 秒起；没说画幅时先问一次。
- 同一张参考图在文档里只占一个槽位（随 Drama Skills 0.10.1）。检查报「同一张图只能占一个槽位」时，把两个槽位合并成一个，再重新准备生产任务。
- 试用线换成 [DeepSeek Harness 0.2.2-alpha.3](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.2-alpha.3)（npm `alpha`），`pnpm test:dsh:alpha` 改在 alpha.3 上跑。默认宿主仍是 `0.2.1-rc.5`，兼容范围不变。

### Fixed

- 小说视图的 Markdown 预览不再把 `<!-- -->` 注释原样显示出来。Oh Story 0.10.0 的卷纲在每段剧情标题末尾写 `<!-- L1-01 -->` 这样的编号注释，模板里也有说明注释；现在和常见的 Markdown 渲染一样隐藏，行内代码和代码块里的照常显示。
- 短剧 `project_tool.py` 直接输出中文，不再打印 `\u5267\u96c6` 这样的转义（随 Drama Skills 0.10.2）。

## [0.1.21] - 2026-10-30

### Added

- 小说新增 `/story-publish`（随 [Oh Story 0.9.2](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.9.2)）：从已有的设定和大纲整理番茄小说长篇或短故事的书名、简介、签约模式、主角、标签或分类，按平台规则核对后存成书目录下的 `发布资料-番茄小说.md`。只有你确认过的内容才写进字段，候选放在「待作者确认」；在 DSH 里也不会替你登录作者后台、填表或发布，即使当前 Preset 有浏览器工具。说「整理发布资料」「填建书表单」即可进入，只说「开书」照常进长篇写作。
- `/story-cover` 可以只出封面提示词，不需要生图工具；当前 Preset 没有生图能力时，会先提出只给提示词，而不是改用付费 API。

### Changed

- 默认宿主更新到 [DeepSeek Harness 0.2.1-rc.5](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.1-rc.5)，它现在同时是 npm `latest` 与 `next`；安装命令改用 `0.2.1-rc.5`。`0.2.0-rc.2` 与试用的 `0.2.2-alpha.2` 继续支持，插件声明的兼容范围不变。
- 同步 Oh Story 0.9.2（`f08a66ddd5995e4c02e1c9f9c04dca25d957cb37`，`agents_version` 37 → 38，14 Skills、7 Roles）。书稿、设定、追踪和作者记忆不用迁移，DSH 里也不用重跑 `/story-setup`。
- 同步 [Drama Skills 0.10.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.10.0)（`d22979578d3508d24fe44483969dfb5e8abb09b7`，11 Skills）：分镜按回合拆打戏，打到人的一下用同侧机位遮住接触点；剪辑把反应压在台词上，多人场景不再一人一句轮流；项目里还没有参考图时，分镜写 `PLAN-...` 挂图计划、视频提示词照常交付，投产前仍要放入真实图片并改绑 `REF-...`；写作新增非中文台词的写法。

### Fixed

- 短剧剧本时长估算按词计英文台词，不再把每个字母当成一个字、估出约 3 倍的秒数（随 Drama Skills 0.10.0）。

## [0.1.20] - 2026-10-29

### Changed

- 插件可以装进 [DeepSeek Harness 0.2.2-alpha.2](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.2-alpha.2)（npm `alpha`）。`engines.dsh` 与 DSH peer 范围加上 `>=0.2.2-alpha.2 <0.2.3-0`，Cordis / Schemastery peer 接受 0.2.2 宿主带的 `4.0.6` / `3.18.6` alpha；以前 0.2.2 宿主会以版本不兼容拒绝加载插件。试用 0.2.2 需要 Node.js 24.9+。默认安装仍是 `0.2.1-rc.4`，`0.2.1-rc.2` 与 `0.2.0-rc.2` 继续支持；上游 Skills 不变。

## [0.1.19] - 2026-10-27

### Changed

- 默认宿主更新到 npm `next` 的 [DeepSeek Harness 0.2.1-rc.4](https://www.npmjs.com/package/@deepseek-ai/dsh/v/0.2.1-rc.4)，安装命令改用 `0.2.1-rc.4`。npm `latest` 的 `0.2.1-rc.2` 与更早的 `0.2.0-rc.2` 继续支持，发布前都做了打包浏览器验证；插件声明的兼容范围与 Cordis / Schemastery 版本不变。
- 同步 [Oh Story 0.9.1](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.9.1)（`70d1cf426f8cbe3d374e2b06e4c2cbdbd986da06`，`agents_version` 36 → 37，13 Skills、7 Roles）：续写状态卡的活跃角色上限从 6 人提高到 20 人，追踪数据格式不变；其余改动是 ZCode 插件助手调度与 Windows 写作守卫的 Git 窗口，DSH 里照旧通过 `oh_story_role` 调用 Roles。书稿、设定、追踪和作者记忆不用迁移。
- 同步 [Drama Skills 0.9.2](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.9.2)（`fdb7b7c58017e3eae64eca382c2a85ede368dab0`，含 0.9.1，11 Skills）：分镜可为多镜场次先写「场景站位」；跨文档检查加 `--partial`，每写完一份文档就能只核对已有文档；视频提示词可为多镜容器写 `GROUP-...` 条目；连续性锁的镜头范围可写 `入画`；时长相关约束在定档时提示；Seedance 2.0 补充一镜容量、参考图取舍与首尾帧转场。旧 JSON/JSONL 检查器、自测与示例不再随包，结构检查统一用 `creator_markdown_check.py`。
- 同步 [NovelToGame 0.6.1](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.6.1)（`c3075f35cc14d4bc94e2829df2bfcc0d9971229e`，7 Skills）：写明 `director` 模式在哪几处停下；各 Skill 内重复的规则只保留一处；《金瓶梅》示例去掉不会触发的防御代码与重复说明。
- DSH 技能桥：Oh Story Roles 也不能经由其他宿主的 `Agent` 工具启动；短剧桥不再提「旧维护脚本仍随包」，改为说明结构检查只用 `creator_markdown_check.py`。

### Fixed

- 短剧剪辑渲染的成片在每个切点不再有约 30 毫秒的掉音（随 Drama Skills 0.9.2）。
- 短剧剧本索引接受带括号提示的 `[OS]`、`[VO]` 台词；时长估算按去掉标点的发声字数换算（随 Drama Skills 0.9.2）。

## [0.1.18] - 2026-10-19

0.1.17 新用户审计里插件侧 P2/P3 问题的收尾。上游 Skills 与默认宿主不变。

### Added

- 还没有作品时，欢迎卡上多了「先玩内置示例《金瓶梅 · 风月总账》」，不用 API Key 就能直接在「游戏」标签试玩；以前要先有自己的游戏项目，才能在下拉里找到它。示例含成人内容（18+），README 已标注，进入前会确认年龄。
- 「视频」标签在还没有视频项目时就会检查运行环境，逐项显示 Python 3.10+、ffmpeg/ffprobe 与 `MIMO_API_KEY` 是否就绪，并说明 Key 要在启动 DSH 的终端里设置、重启后生效；有项目时「产物」页也会自动检查，不用再点「检查环境」。

### Fixed

- 游戏预览不再一边正常运行、一边显示红色「预览载入失败」：在 `127.0.0.1` 打开 DSH 时，预览检查原来跨站请求被拒，结果取决于哪个请求先返回。现在检查与画面看的是同一个构建；Agent 正在改写或已有新版本等你载入时，显示「正在更新」或「新版本已就绪」。
- 短剧「生产」视图不再把 Python 3.9 标红：随包短剧脚本最低要求 3.9，视图与 README 改为「需要 Python 3.9+」；视频仍需要 3.10+。
- 角色子代理、脚本或后台任务写出的新文件，会话运行期间几秒内就出现在文件树里，不用等整轮结束或手动点刷新。
- 游戏项目名去掉产品简报标题里的「PRODUCT_BRIEF —」和外层书名号：原来显示为「我的项目 · — 《雪夜渡》」，现在是「我的项目 · 雪夜渡」。
- 「点击画面进入试玩」提示移到预览上方的状态栏，不再盖住游戏右下角的按钮（如《金瓶梅》示例快捷栏的菜单键）。

## [0.1.17] - 2026-10-19

### Changed

- 默认宿主更新到 npm `latest` 的 [DeepSeek Harness 0.2.1-rc.2](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.1-rc.2)，配套 Cordis / Schemastery 回到稳定版 `4.0.5` / `3.18.5`；安装命令改用 `0.2.1-rc.2`，更早的 `0.2.0-rc.2` 继续支持并在发布前做同样的打包浏览器验证。插件声明的兼容范围不变，不再单独提供 alpha 试用线。
- 同步 [Oh Story 0.9.0](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.9.0)（`74080143dd1ac9a39a930fafd99a0dbbe61b946a`，`agents_version` 35 → 36，13 Skills、7 Roles）：参考资料按写书的步骤重新整理；作者只说「这章没劲」「节奏拖」时先诊断再回炉；导入的长篇卷纲改用单元卡，导完用 `/story-long-write 写第N章` 续写；短篇平台统一叫「知乎盐言」。书稿、设定、追踪和作者记忆不用迁移；之前导入的长篇，续写前先让 `/story-long-write` 把旧剧情单元改写成单元卡。
- DSH 技能桥跟随 Oh Story 0.9.0：助手回复与等后台角色时的进度说明都用作者的语言；小说入口、审稿和封面按同一套规则找当前书、分长短篇（多本书时问作者并写入 `.active-book`）；长篇扫榜一次问齐平台、频道、新书还是大盘和题材，推荐选题附上建议拆的对标书；短篇扫榜接收编辑的征稿要求并当作硬条件；导入流程按新的结构迁移步骤运行并带上卷纲格式检查。上游新增的宿主项目说明合并脚本不打包进 DSH。
- 同步 [NovelToGame 0.6.0](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.6.0)（`7758caa8d9578f19780349e7b4e4115ef831fd7a`，7 Skills）：需求里记录制作预算，白盒试玩后与生产过半时按剩余预算复盘范围；每个视觉目标给约三个候选，`director` 模式停下请你挑选；构建阶段用实际运行截图对照目标图修正；2.5D 角色可选烘焙序列帧路线。白盒试玩需要「没读过设计的新玩家」时，在 DSH 里先问你能否找真实玩家，否则用当前 Preset 可见的子代理试玩。

### Fixed

- 随包的 Node 检查脚本在 DSH 里能运行了：插件包声明为 ES 模块，导致短篇设计检查、长篇与导入的卷纲格式检查、去 AI 味检测等 CommonJS 脚本一启动就报 `require is not defined`，作者看到原始报错、检查改为手动核对。现在每套随包 Skills 带自己的模块声明，构建时实跑一个检查脚本确认能加载。
- 短篇写完后「小说」工作台会出现：短篇放在工作区根目录的 `正文.md`、`设定.md`、`小节大纲.md` 原来不被工作台识别，写完找不到地方读；现在归入「短篇」分组，可直接预览和编辑。
- 只有短剧、游戏或视频项目的工作区，新会话和刷新后不再停在空的「小说」标签，而是打开有作品的工作台；手动切换的标签照常保留。
- 首次打开时的 Oh Story 引导先告诉你直接在输入框说想写什么，默认工作区就能开始；添加自己的作品文件夹改为可选步骤，并说明系统会弹出文件夹窗口、怎样看出模型已经配置好。
- 游戏改编第一次能试玩时，Agent 会先告诉你已经可以在「游戏」标签里玩、还剩哪些工作，再继续打磨，并让 To-dos 跟上阶段。

## [0.1.16] - 2026-10-16

### Changed

- 显式 alpha 宿主更新到 [DeepSeek Harness 0.2.1-alpha.4](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.1-alpha.4)，配套 Cordis / Schemastery 更新到 `4.0.5-alpha.2` / `3.18.5-alpha.2`；默认安装仍使用 npm `latest` 的 `0.2.0-rc.2`。新增 `engines.dsh`，与 DSH peer 的双线兼容范围一致，供新版宿主优先检查。
- 同步 [Oh Story 0.8.6](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.8.6)（`86a8000cc89048e441b906b3389f1f847aeb20cd`，`agents_version` 34 → 35，13 Skills、7 Roles）：去 AI 味流程分开检查合规、机械表达与场面写法，按作者授权范围修改；作者记忆由长篇、短篇写作 Skill 管理，独立审稿和去味不再自行查询或写入记忆。DSH 技能桥同步新的脚本归属，已有 `.story/作者记忆/` 数据继续使用。
- 包含已审阅的 [Drama Skills 0.9.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.9.0)（`dafe80ee390ec8be5a7ec8dd156a84d511f8e7dd`，11 Skills）、NovelToGame **0.5.0**（`bf0ffbc0cedf20b3f40ba9b60212af27f6713221`，7 Skills）及 video-recap-skills **0.6.2**（`5785c33d8b5172cfa2837a8a0d57eb4b87837475`，7 Skills）文档更新。Drama 的旧作者模板随上游退役，创作按所需 Markdown 文档交接；NovelToGame 世界设计入口明确交付完整切片设计，原型由后续 build 阶段构建。

### Fixed

- 适配新版 DSH 的子角色启动接口，修复 `oh_story_role` 在新 alpha 上无法运行的问题；角色提示词与工具权限在首轮模型请求前生效，取消会停止并释放对应子角色，默认 rc 宿主继续使用原接口。
- 双语 README、安装与升级说明按当前宿主线整理，区分技能目录发现与按需正文读取、短剧核心五文档与剪辑记录、付费媒体任务确认与普通模型调用；安全说明按实际 Session 文件系统、预览和并发写入边界校正。badcase、配对与真实样本保留。短剧 demo 字节与新固定来源完全一致，只更新来源提交登记，不重写历史输出。

## [0.1.15] - 2026-10-10

### Changed

- 同步 [Oh Story 0.8.5](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.8.5)（`2cf7be61b139f3852c82f981a7ff4eed2aaf5926`，`agents_version` 仍是 34，13 Skills、7 Roles 不变）：写正文时作者记忆的篇幅（单次查询 2048 字节）改按写手实际读到的「- 习惯原文（编号）」计算，编号、分类等格式不再占篇幅，同样篇幅能带上约一倍的习惯（每条 40 字左右时从 8 条到 15 条，20 字左右时从 11 条到 27 条）。篇幅不做成可调，装不下也不暂停写作（[#61](https://github.com/zenstory-ai/oh-story-dsh/issues/61)）。
- 上游扫榜给起点、七猫加了「书库新书」采集，「扫七猫新书」这类说法也会进长篇扫榜。DSH 原生扫榜不运行随包采集与汇总脚本，只用当前 Preset 的网页工具，所以这份新书采集和汇总口径的修复在 DSH 里不会自动生效。

### Fixed

- 有作者习惯这章没带上时，写完一章（日更是一批）的汇报里会用原话点名是哪几条，并建议说「整理作者记忆」；原来只在内部核对报告里记一笔，作者看不到，没带上的超过 20 条时数目还会少报（[#61](https://github.com/zenstory-ai/oh-story-dsh/issues/61)）。
- 书放在工作区的 `长篇/`、`短篇/` 文件夹下时，写章的组装脚本能认出工作区并自动带上全局与本书的作者习惯，不再查询失败、退回对话里手查；工作区认不出、书目录下又只有本书记忆时不再代查，避免把本书记忆挪位后再也读不出来。DSH 默认的单书布局（工作区就是书根）照常识别。

## [0.1.14] - 2026-10-08

### Added

- 短剧「生产」视图的「画布」改为无限画布：拖动空白处（左键或中键）平移，滚轮以光标为中心缩放（10%–300%），节点坐标不受限制；新增「适应」框选全部节点，「复位」清空布局后重新框选。画布获得焦点时方向键平移、`+`/`-` 缩放、`0` 适应；单击节点选中、Enter 打开原文，选中素材时它的连线一起高亮。每集的视野随布局一起按集保留在当前页面。
- 新增每日运行的 `Upstream Updates` 工作流：四套上游 Skills 的最新 release 领先 manifest 固定提交，或 `@deepseek-ai/dsh` 的 npm dist-tag 指向插件未声明的版本时，自动开一个带同步清单的 `upstream-update` issue；关闭即表示不跟该版本，不再提醒。本地可用 `pnpm upstream:updates` 预览。

### Changed

- 同步 [video-recap-skills 0.6.2](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.6.2)（`539168622918e058bd250c793b82f043eced31e0`）：dub（英译中原声复刻）必须显式带 `--confirm-voice-rights`，缺少时在建 `work_dir`、抽音频和任何外发请求之前报错，其他模式传入也报错；技能桥要求 Agent 先向用户确认视频音频使用权与说话人同意克隆，确认后才加该参数。**旧 `work/` 打印的 dub 续跑命令需要补上这个参数。** video-script 与 video-voiceover 写明每条远程调用发送的内容与关闭方式；没有 `MIMO_API_KEY` 时旁白评审直接退出，不再把稿件发出去。
- 「生产」视图统一视觉：生成环境与格式提醒收进顶部状态胶囊，默认收起，点开后逐行列出各供应商缺失的环境变量与 Adapter 配置文件（可复制完整路径）；未配置供应商显示为空心灰点，只有 Python 低于 3.10 或 Adapter 写入失败才标红。镜头、素材、任务、成片与项目媒体库统一卡片圆角、间距、mono ID 与状态色，素材类型标签浮在媒体上，提示词收为 3 行；「任务」空状态给出下一步。

### Fixed

- 画布缩放后滚动范围不再停留在旧尺寸，最后几个镜头也能到达；拖到画布左上方之外的节点不再找不回来；画布外框按剩余高度填满，不再出现双层滚动；别处选中或 Agent 聚焦的镜头会被带进画布视野，键盘把节点移出视野时视野跟随。拖动与缩放期间只在画布本地渲染，结束后才写入工作台状态。
- 「成片」行的镜头 ID 不再在窄列里逐段换行；500px 紧凑布局下素材选择独占一行、上下移按钮竖排，不横向溢出。
- 修复 npm 发布把相对 tgz 路径误识别为 GitHub 仓库地址的问题；增加严格绑定原始制品的一次性恢复流程，补齐 0.1.13 的 npm 渠道，不移动标签或覆盖已发布资产。
- 修复公开渠道验收把 npm 传播期间的 404 当成可用元数据的问题，使其进入现有有界等待，而不在空值上读取完整性。

## [0.1.13] - 2026-10-03

### Added

- 同步 [video-recap-skills 0.6.1](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.6.1)（`88af4d4f37b09510a1169e945d43d0532770a8e4`）：新增第七个 Skill `video-reference`，用户可调用入口增为 `/video-recap`、`/video-script`、`/video-reference` 三个；视频参考、镜头抽样与契约校验随包交付。
- 短剧生产视图支持原生静态图与混合素材合成：镜序默认优先视频，也接受关键帧兜底；每个镜头可显式选择同集 SHOT/IMG 静帧（含 `交付/EPxxx/`）或视频，显式选择优先于自动视频，源丢失时阻塞而不静默替换。预览实际选中的源，并把 SHOT/IMG 静态素材与 MOTION 视频的时长身份准确交给装配流程。角色 `reference_audio` 绑定具体人物，严格核对 `reference_roles`、身份与禁控条件；音频仍不进入图片参考选择器。自动生成的通用 profile 默认不声明 `reference_audio`；必须通过 `OH_STORY_DRAMA_ADAPTER_CONFIG` 为已核实支持声音参考的具体模型显式声明，缺失声明时付费提交前拒绝。

### Changed

- 默认宿主升到 npm `latest` 的 DeepSeek Harness `0.2.0-rc.2`，并单独接受显式试用线 `0.2.1-alpha.1`；peer 范围为 `>=0.2.0-rc.2 <0.2.1-0 || >=0.2.1-alpha.1 <0.2.2-0`。alpha 删除旧 invariant 导出并拆分 Composer stats，插件不再依赖旧导出或注册旧 Slot；工具调用跟随支持参数尚未就绪的 `args-preparing` 阶段。安装与启动必须使用同一条版本线。
- 同步 [Drama Skills 0.8.1](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.8.1)（`4e48ccbf0f77da757d7cacc6937b1cc59c124845`）。除角色绑定参考音频外，静态与混合素材装配保留 creator-first 文档为权威，生产 UI 只投影选择和实际成果。
- 同步 [NovelToGame 0.5.0](https://github.com/zenstory-ai/novel-to-game)（`e2695b720591335321738039b869f418593b1985`）：《金瓶梅 · 风月总账》标题不变，示例实现由旧 ledger 换成 ADV；默认截图与演示也改走 ADV。**旧存档不会迁移，升级后请清除该示例的旧站点存储并重新开始。**
- video-recap 最终质检升到 schema 2，`over_budget` 只由 lint 判定，旧标志和 QC 路径已删除；ffmpeg 没有 libass 时交付外部 SRT。**升级既有视频 `work/` 可能重新生成 ASR、剪辑、TTS 与索引；不得沿用旧 PASS，也不得伪造通过记录。**
- Oh Story 保持 0.8.4，不改 13 Skills、7 Roles 与既有小说项目协议。
- 发布流水线改为先验证稳定 Tag、版本、变更记录、受保护 `main` 祖先关系与同一提交的完整 CI，再只打包一次并按 run/attempt、源码提交与 SHA-256/SHA-512 清单提升同一份产物。生产 Job 另把 manifest、promotion proof 与 CI proof 的 SHA-256 交给每个消费 Job，发布前还会重新读取远端 Tag 与 CI 最新 attempt，协同替换 artifact 内文件或移动 Tag 都会失败。GitHub Release 和 npm 分到最小权限 Job；重跑只接受完全相同的既有公开字节，不再覆盖资产或把鉴权、限流、网络错误误当成「尚未发布」。正式发布后还会匿名核对 GitHub 下载、npm `dist.integrity` 与隔离安装。手动触发只允许 `main`，仍是不会发布的演练。

### Fixed

- 原生 DSH 工具参数跟随不再把 `args-preparing` 当成可解析的完整参数，避免 alpha 宿主在参数真正到达前产生错误预览或丢失后续文件跟随。
- 500px 紧凑布局中成片来源选择器独占一行，保持可操作且不横向溢出；付费测试失败输出不再附带可能含密钥的原始异常 cause。
- 发布验证补齐静态 FFmpeg 合成、角色音频引用、ADV 全路径与视频参考/QC 契约；完整上游视频测试用带 freetype、harfbuzz、libass 的 FFmpeg 运行，不把缺少 `drawtext` 的环境失败冒充通过。
- 打包器只按知识资产根目录内的相对路径排除 `.omx` / `.omc` 本地状态；仓库本身放在 `.omx/worktrees/` 等父目录时，不再误删全部随包 Skills。

## [0.1.12] - 2026-09-28

### Changed

- 适配 [DeepSeek Harness 0.2.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.0-rc.1)（自 `0.1.7-rc.2`）。插件声明的 DSH 兼容范围从 `>=0.1.7-rc.2 <0.1.8-0` 改为 `>=0.2.0-rc.1 <0.2.1-0`，只兼容 DSH 0.2.0 这一条补丁线：**安装与启动命令都要换成 `@deepseek-ai/dsh@0.2.0-rc.1`**，还在 DSH 0.1.7 上的请继续用插件 0.1.11。0.2.0-rc.1 在 npm 上是 `next` 标签，不带版本号的 `npx @deepseek-ai/dsh` 仍解析到 `latest`（`0.1.7-rc.2`），两条命令都要写明版本。插件用到的 DSH 接口在这一版没有破坏性变化，工作台代码不变；四套随包 Skills 的版本也不变（Oh Story 0.8.4、Drama Skills 0.8.0、NovelToGame 0.4.0、video-recap-skills 0.6.0）。

## [0.1.11] - 2026-09-27

### Added

- 同步 [video-recap-skills 0.6.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v0.6.0)（`e7eb0a8`，自 0.5.0 `ec369e7`）：新增资源库与模板（`library.py check|list|show` 只读校验，`--project recap_project.json` 把字幕样式、音色、BGM 或包装模板绑定到一次运行，每次运行写 `resource_lock.json`）、静态包装图层、`--audio-mode narration|source-mix|adopted-packet-copy`（不写解说、保留原声的剪辑）、自建 TTS `--tts-provider index-tts`（`INDEX_TTS_ENDPOINT` + `INDEX_TTS_VOICE`）与 `--require-final-qc`；ffmpeg 9 上的长剪辑渲染重新可用，dub 模式不再要求 libass。「视频」工作台列出剪后片质检、项目绑定与资源锁定三份新产物，技能桥写明项目绑定放在 `video-recaps/<project>/recap_project.json`。
- 同步 [Drama Skills 0.8.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.8.0)（`0afa4ea`）：改编爽点先行，新增节奏档案（`short-drama.json` 可选的 `rhythm_profile`）、系统流 / 逆袭 / 重生穿越题材卡与年代锚点；分镜每镜新增「运镜」行；剪辑单新增「画面文字」与「音效」行，`render` 在同一场景内自动接镜、混入音效、叠加画面文字，`verify` 额外报告切点亮度变化、疑似坏帧与画面文字 / 音效落点；新增 Wan 3.0 视频提示词方言（没有随包 adapter，只作提示词写法）。内置 adapter 与所需环境变量不变。
- 写正文守卫对齐 Oh Story 0.8.1：长篇新章的细纲如果只是空壳（去掉 BOM、行首 `#` 与空白后不到 30 字，全角空格也算空白），写正文会被拦下，提示先把细纲写完整；同一章有多份细纲时任一份有内容即放行，读不出或不是 UTF-8 的细纲按已写处理，与上游一致。

### Changed

- 同步 [Oh Story 0.8.4](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.8.4)（`4a50d55`，`agents_version` 32 → 34，跨过 0.8.1–0.8.3）：每一步只加载用得上的规矩（单次加载压到 35K 字以内），开书按「定方向 → 定设定 → 卷纲 → 细纲」分段、每段落盘后可以新开对话接着做；导入改为按确认点分时刻，全程保留 `.story/work/导入记录.md`，细纲按 10–20 章一批反推；拆文每个 Stage 独立成文件，长篇拆文批次多了按字数折算的情节点下限；扫榜结论落盘到 `扫榜/{日期}/`；细纲可以写 `字数范围：A-B`；章节检查缺 Node.js 时报「工具不可用」而不再当作通过。在 DSH 里所有 Role 都用会话模型，上游把写手改用 Opus 的调整不适用。
- `story-explorer` Role 可以读随包的 agent 参考资料：上游 0.8.2 把写前对标文风召回的流程挪进 `agent-references/benchmark-style-load.md`，Role 需要 `oh_story_bundled_reference` 才能读到。
- 长篇拆文与导入的批次派发按上游照抄计划字段，多了 `min_plot_points` 与计划给出的 `handoff_cache`；提交被拒时带上全部字段和错误码重新派发同一批，让 chapter-extractor 只改出错处。
- 导入覆盖层跟随上游新顺序：Phase 3-L 的 Step 2 复制正文、Step 10 分批反推细纲、Phase 4 初始化追踪，`.story/work/导入中.md` 在 Phase 4 的 `tracking_commit.py init` 与 `check` 都通过后删除；需要的脚本改为 `build_outline_brief.py`、`tracking_commit.py`（Python 3）与 `check-outline-contract.js`（Node）。上游新增的「先装写作环境」选项在 DSH 里不出现，导入记录直接记为已装。
- 写后提醒指向上游新的位置：新书第一章的追踪初始化现在在 `workflow-chapter.md` 开头，旧的「首次初始化」一节已不存在。
- 原生扫榜 Skill 把结论写进 `扫榜/{YYYYMMDD}/`：长篇写 `选题决策.md`（带「扫榜日期」），短篇写 `短篇扫榜结论.md`，与上游 story-long-write 开书、story-short-write 构思的接续一致；原生 `story` 路由在整理作者记忆或迁移「本书：」条目时加载新的 `author-memory-maintenance.md`。
- 短剧剪辑覆盖层与「成片」页指令按 Drama Skills 0.8.0 重写 `render` 的职责：切段、同场景自动接镜（CUT 写「画面」校正即替代，`- 画面：不校` 跳过，交付规格 `- 接镜匹配：无` 整集关闭）、拼接、混入「音效」行、烧字幕与画面文字、可选颗粒、统一响度；「音效」行之外的混音仍是经审批的外部 ffmpeg 步骤。**剪辑单里只要有「画面文字」就必须用 Remotion**，它装在项目外的 `~/.cache/short-drama-edit/remotion`，只有创作者同意安装时才走，未同意就不写「画面文字」行。**0.8 之前装过 Remotion 的，要在该目录重新 `npm install`**（新增两套字体包）；叠层文件从 `字幕叠层.webm` 改名为 `叠层.webm`。**重新渲染已有剧集时画面会变**：同场景自动接镜默认开启，字幕样式也换了；想保持旧画面，在交付规格写 `- 接镜匹配：无`。重新审查可能对已有项目新报 STY-07、STY-29、AST-14。
- **video-recap-skills 0.5.0 时停在中途的视频项目不能续跑**：运行清单的 `source_video_fingerprint` 换成了 `source_video_identity`，还新增了 `audio` 一段，续跑旧 `work/` 会报 `source_video_identity: expected …`。新开一个 `work/` 目录，或从第一阶段重跑。`recap.py --allow-sparse-cut` 与 `cut.py --narration`、`--no-narration-map`、`--allow-sparse-cut` 已删除，剪辑一律先剪片、再对着剪后片写解说；`recap.py` 不再接受缩写参数；字幕渲染版本升到 9，已有字幕会重新渲染。
- 「视频」工作台对 `--audio-mode source-mix` 与 `adopted-packet-copy` 的运行不再显示「等待解说词」：剪完直接进入合成，整段模式没有暂停点。
- 「视频」工作台的配音环境检查改用上游认的供应商名（`auto`、`mimo-tts`、`fish-audio`、`index-tts`，默认 `auto`）。此前按 `fish` 判断，设了合法的 `TTS_PROVIDER=fish-audio` 反而不显示 Fish Key 状态；现在 `fish-audio`、或 `auto` 且没有 MiMo Key 时显示 Fish Key，`index-tts` 时显示 `INDEX_TTS_ENDPOINT` / `INDEX_TTS_VOICE` 是否都已设置。
- 短剧演示 fixture 换成上游 0.8.0 的示例：同一集从 8 镜扩到 22 镜、11 项素材，README 的示例片段与报错行号随之更新。NovelToGame 在 0.4.0 之后没有新发布，保持 `d76cdca`。

### Removed

- 随包资产不再包含上游新增的独立 dashboard：video-recap-skills 的 `dashboard_server.py`、`dashboard_*.py` 与 `assets/dashboard/`，Drama Skills 创作台 v2 只被 dashboard 引用的 `creator_views.py`，以及 Oh Story `story-setup/references/` 下 8 份按宿主拆分的 `deploy-*.md`。DSH 的「视频」「短剧」工作台与原生 `story-setup` 取代它们；技能桥写明 dashboard 请求指向「视频」工作台，查看资源库改用只读的 `library.py`。视频流水线实际引用的 `library.py`、`project_binding.py` 与 `resource_lock.py` 照常随包。

## [0.1.10] - 2026-09-25

### Added

- 同步 [Drama Skills 0.7.1](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.7.1)（`795cb80`），新增第五个内置 adapter MiniMax Speech（`minimax-speech`，语音）：必需 `MINIMAX_API_KEY`，可选 `MINIMAX_BASE_URL`，超时 600 秒。它自动登记进不含凭据的 adapter 配置，`short-drama-produce` 的 DSH 覆盖层会列出它，「生产」视图的「生成环境」条多出「语音 · MiniMax Speech」一项，同样只报告变量是否存在。模型与 `voice_id` 要由账号与文档显式给出，上游不内置音色清单。**自己用 `OH_STORY_DRAMA_ADAPTER_CONFIG` 维护 adapter 配置的，要补上 `minimax-speech` 一项，否则语音任务在 run 时报「adapter profile is missing」。**

### Fixed

- 修复工作台在 DeepSeek Harness 0.1.7 上整体空白（[#50](https://github.com/zenstory-ai/oh-story-dsh/issues/50)）。DSH 0.1.7 删除了 `SessionSnapshot.queue`，插件读它时抛出 `TypeError`，`oh-story.workspace` 整个 Slot 被错误边界收走，面板和「创作工作台」按钮都不出现；升级到 `0.1.7-rc.2` 也一样。DSH Queue 现在改读宿主的 `inbox` 投影（`next-turn` 列），按不可信的线上数据逐项校验，并与 DSH 自己的 QueueDock 一样，跳过已被 Transcript 认领、只是尚未退场的行。任务 ID 改在整条排队文本里匹配，不再受旧版 200 字预览截断影响。
- 切换会话不再丢失工作台状态。DSH 0.1.7 会在会话切走时释放该会话的 Store 实例，未保存的手写草稿、短剧生产任务、镜序与画布布局都会跟着消失；它的 `SessionProvider` 也不再按会话重新挂载子树，切回时聊天记录要重新加载，历史里最后一次 Agent 写入又会被当成新写入，把编辑器拉走并改回预览。插件现在按会话保留一份页面生命周期内的工作台记忆，任何新的 Store 实例在渲染前先还原，已跟随过的 Agent 写入也记在其中，并自行按会话重新挂载。
- Agent 写新文件时，工作台在 DSH 0.1.7 上重新跟到那个文件。0.1.7 在模型写完参数到工具真正派发之间（pre-execute hooks、需要批准时的等待）会把这次调用从所有实时视图里隐去，编辑器里的实时预览随之消失，文件落盘前选中也被退回第一章。现在从该步骤已完成的消息里取回参数，并在 Turn 结束前保留 Agent 的预览。
- 首次启动的使用引导在 DSH 0.1.7 上重新出现。0.1.7 的新主目录会直接进入「默认工作区」里的一个空白会话，不再有「尚无会话」的状态，0.1.8 加的引导因此永远不显示；现在只要当前会话仍是空白、所在工作区也没有创作项目，就在会话首页显示引导，发出第一句话后自动收起。
- MiniMax H3 的「生成环境」状态不再在缺少时长上下限时显示就绪。上游要求每个 H3 任务都带整数时长，没有 `MINIMAX_VIDEO_MIN_DURATION` / `MINIMAX_VIDEO_MAX_DURATION` 时 adapter 直接拒绝，这两个变量此前被错标为可选；新增测试按各供应商参考文档的「Required environment」逐项核对必需变量。
- 工作台只挂到当前会话的主对话列。DSH 0.1.7 会在右侧栏的子 Agent 对话里复用同一套对话内容，此前的选择器可能把工作台挂进子 Agent 对话；Chat 底部留白也只加在顶层对话流上，不再加到每个折叠的步骤分组里。
- 成片任务的 DSH Turn 结束却没有成片时，不再提示「避免重复计费」——装配是本地 ffmpeg，不产生费用；改为提示去 Chat 查看 `edit_tool check` 的阻断项（未采用镜头理由、画幅/帧率不一致等）。较新的成片任务真正开始执行时，同一集上一条悬而未决的成片任务才标为失败并保留原因，不会被新成片一起标成「已完成」；新任务派发失败或被移出 DSH Queue 时，旧任务仍可在 Chat 里完成。

### Changed

- 固定的 DeepSeek Harness 从 `0.1.5-rc.1` 升到 `0.1.7-rc.2`（npm `next`）。除上面几处修复外，插件跟进了三处接口变化：运行中的工具调用新增没有参数的 `preparing` 阶段，只在 `start` 阶段读取 `argsRaw`；消息来源取消了共用的 `plugin` 类型，写后提醒改为插件自己声明的 `oh-story-post-write`（`notice` 形式）；`@deepseek-ai/cordis` 升到 `4.0.4`、`schemastery` 升到 `3.18.4`。0.1.7 会把会话记录升级到新格式，升级后不能再用同一个 DSH 目录退回 0.1.5。**0.1.9 及更早的插件不要装在 DSH 0.1.7 上。**
- 对 DSH 的 `peerDependencies` 收紧为 `>=0.1.7-rc.2 <0.1.8-0`。此前写的是 `^0.1.5-rc.1`，在 0.x 下等于声明兼容整个 0.1 系列，DSH 在补丁版本之间删掉 `queue` 时插件仍被当作兼容而加载。DSH 0.1.7 会在加载插件时按 peer 范围检查运行时版本，不在范围内时给出明确的不兼容提示（可用 `dsh plugin allow-version` 自担风险放行），而不是渲染出一个空白工作台。
- 同步 [Oh Story 0.8.0](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.8.0)（`2bb1da1`，`agents_version` 30 → 32，跨过 0.7.11）：长篇单章流程瘦身，追踪先用 `tracking_commit.py draft` 生成草稿再由 `storyctl.py chapter commit` 提交；规划与正文分开授权，写大纲、卷纲、细纲不再顺带写正文；追踪只在第一章正文前初始化，开书与规划阶段不再生成 `追踪/`；长篇拆文改为 Python 3 驱动的单状态运行时，并新增可选灵感库。0.1.9 记录的细纲情节点表「分辨率」一列在 0.8.0 改为可选。
- `chapter-extractor` 按上游改为可写（`write` / `edit`，仍无 `bash`），自己把整批结果写进 `{拆文目录}/_analysis_cache/输入-{批次ID}.md`。DSH 侧新增写入围栏，只放行上游 `analysis-input-guard` 认可的这一类文件；子 Agent 身份取自 DSH 写进子会话 `subagent/descriptor` 的 Role 标签，其他 Role 与主 Agent 不受影响。长篇拆文与导入的覆盖层写明批次派发、逐个提交与 Python 3 缺失时的提示。
- 写正文守卫对齐上游的细纲门禁：长篇书（有 `大纲/` 或 `追踪/`）新建章节前必须有对应细纲，不再因为 `追踪/_tracking-state.json` 缺失而放行；书放在工作区子目录时同样受保护，改写已有章节不再要求细纲，拦截提示给出补零的细纲文件名。DSH 单书布局下上游的导入放行条件几乎对不上，`/story-import` 复制既有书稿时会被拦下，所以导入覆盖层改为先建 `.story/work/导入中.md` 导入标记、追踪初始化并检查通过后删除，守卫只在尚无追踪状态、且存在导入标记（或上游的 `拆文库/{书目录名}`）时放行。长篇写作覆盖层要求正文只用 write/edit 工具写入，不经 shell 重定向或脚本，好让守卫、写后提醒与小说视图都看得到。
- 写后提醒只在长篇书的主会话里出现，`oh_story_role` 子 Agent 不再收到；它说明一章写到一半也会出现，新书尚未初始化追踪时先按「首次初始化」运行 `tracking_commit.py init` 与 `check`，本章收尾时用 `tracking_commit.py draft` 与 `storyctl.py chapter commit` 提交，绝不手改追踪状态或派生视图。
- `story` 原生路由新增灵感库入口；只说 `/story` 时给四个白话选项；作者记忆改为工作区与书两级，单书布局下书级条目在 `.story/作者记忆/书级/`。**升级前写在工作区的「本书：」条目要对每本书运行一次 `author_memory_commit.py migrate --workspace {工作区} --book-root {书目录}`（DSH 单书布局下两个参数都是工作区本身）才会重新参与查询，也可以对 Agent 说「整理作者记忆」。**已在写的长篇不用迁移；已有正文却没有追踪状态的旧项目，写下一章前先走 `story-import` 的「旧追踪项目迁移」。
- 技能桥禁止经任何通用子代理工具（DSH 的 `subagent`、`subagent_fork`，或按 `subagent_type` / `agent_type` / `agent` / `TypeName` 传 Role 名）启动 Oh Story Role，只能用 `oh_story_role`。上游 0.7.11 起只写在部署模板里的「与作者协作」约定（用写书的话说、作者报告不带代码块围栏、写作习惯只经 `author_memory_commit.py` 记录、不改随包 Skill 文件、脚本出错时停下并给出命令与报错）补进技能桥，`story-setup` 的收尾报告改为「现在可以做什么 → 你还需要做的事」。审稿降级为单人时，只说明是本会话的 `oh_story_role` 或子 Agent 运行时不可用，不再照上游模板让作者去跑 `/story-setup`。扫榜报告按上游只讲结论与可写方向，短篇扫榜「市场概况」新增可信度。
- Drama Skills 0.7.1 的剪辑检查双向核对镜头覆盖：《视频提示词.md》里的每个 `## MOTION-*` 要么成为某个 CUT 的「来源」，要么写进《剪辑单.md》第一个 `## CUT-` 之前的一行 `- 未采用镜头：MOTION-…（理由：…）；MOTION-…（理由：…）`，否则 `edit_tool.py check` 阻断。**0.7.0 写的剪辑单漏写未采用镜头的，需要补上这一行。**`check` / `render` 还会拒绝画幅或帧率不一致的素材；DSH 覆盖层与「成片」页的指令写明：经审批用 ffmpeg 统一到交付规格，输出放在剪辑阶段自己的 `制作成果/成片/规格统一/` 下，「来源」改指新文件后重跑 `check`。
- 字幕说明不再称「零依赖」：默认硬字幕路线需要带 libass 的 ffmpeg。「声音」行只是记录，内置 render 不执行它；混音、配乐或格式转换是另一步经审批的外部 ffmpeg 处理，先写临时文件，按交付响度重新做整片响度标准化，再替换 `成片/成片.mp4`，最后对交付文件运行 `verify`。《剪辑单.md》的定位随上游更新为记录素材取舍、入出点、后期处理与交付规格。
- `short-drama-produce` 覆盖层写明 `oh_story_production track_job` 只登记图片与视频任务，语音和音乐任务照样走预检与确认，但不进任务板，在本插件里也不会成为视频任务的参考。单项与批量生产提示词把工作台列出的参考标为补充，起始帧、结束帧的角色只取自来源条目「输入参考图」记录的用途；目标方言要求整组以参考图送入（如 MiniMax H3）时按方言翻译并在预览中说明。媒体库里的按钮改为「设为补充参考」。
- 同步 [NovelToGame 0.4.0](https://github.com/zenstory-ai/novel-to-game)（`d76cdca`）：Skill 目录与产物协议不变；新增可选的 Blender 资产路线，《金瓶梅》示例重做了标题、开场与夜访呈现并重新录制验证。随包示例不再附带只供上游部署测试用的 `build/app/test/`，同步也不再把本地检出里被忽略的 `.omc/` 状态带进包。video-recap-skills 在 0.5.0 之后没有新发布，保持 `ec369e7`。

## [0.1.9] - 2026-09-10

### Added

- 同步 [Drama Skills 0.7.0](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.7.0)（`bc96c5e`），新增第 11 个 Skill `short-drama-edit`：把已生产的逐镜素材装配成成片。它把每一刀的入出点、镜序、字幕、声音与接镜校正写进《剪辑单.md》，再由 `edit_tool.py` 的 `check` / `render` / `verify` 核对文档、渲染成片、测量交付数字，输出落在 `剧集/<EP>/制作成果/成片/`。《剪辑单.md》不是第六份创作文档——五文档仍是创作真相，剪辑只记录「已有的这些素材，哪些帧进成片」，改台词、镜头职责或时长仍回到拥有它们的文档。
- `short-drama-produce` 的 DSH 覆盖层写明中断任务的取回路径：视频任务在提交那一刻就已计费，`audit` 报出 `orphaned_provider_job` 时用 `collect` 取回结果——传的是 `--job-id`，即报告里那个 drama 任务 ID，供应商任务 ID 由 `collect` 自己从 run handle 读出。`collect` 不花钱，因而不走确认闸门；直接重投同一个任务会让创作者付两次。

### Changed

- 短剧「成片」页改为把排定的镜序交给 `/short-drama-edit`，而不再让 `/short-drama-produce` 用临时的媒体/命令工具自行拼接。上游 0.7.0 之前套件没有装配阶段，成片只能由插件即兴合成到 `制作成果/成片-<任务 ID>.mp4`；现在装配由上游拥有，插件只负责把镜序、剪辑单路径和 DSH 权限边界交代清楚。成片任务因此改按交付物路径（`制作成果/成片/成片.mp4`）关联——上游用固定文件名，文件名里不会带工作台的任务 ID——并记下派发时已存在的版本，避免上一版成片把新任务直接标成已完成。固定文件名不带任务 ID，一条成片就能对上同一集的每个成片任务，所以已取消或已失败的成片任务不再被后来的成片改写成「已完成」（失败任务的报错也不会被抹掉），已完成的任务继续指向它自己渲出的那条；「合成成片」在上一个成片任务落定前不可点，避免第二个任务被第一条成片直接判完、连带失去从 DSH Queue 移除它的入口。
- 固定的 DeepSeek Harness 从 `0.1.2-rc.1` 升到 `0.1.5-rc.1`（npm `next`）。插件源码不需要改动：Queue、`updateQueue` / `QueueAction` 与工作台依赖的 Slot、锚点和快照字段都保持不变。`pnpm-workspace.yaml` 的 `overrides` / `minimumReleaseAgeExclude`、npm 包 peer/dev 依赖、README 与发布文档的安装命令，以及两条原生测试脚本里的 `dshVersion` 同步更新——最后一项才决定 `pnpm test:dsh` 真正装进来的 DSH 版本。
- 同步 [Oh Story 0.7.10](https://github.com/zenstory-ai/oh-story-claudecode/releases/tag/v0.7.10)（`abe9663`，`agents_version` 29 → 30）：长篇新增排纲供给自查、A/B/C 创作授权与写手自由区，新增物按后续义务分三档（细纲情节点表因此多出「分辨率」一列），写手 prompt 改由脚本组装并按当前单元读取卷纲；短篇新增写前交付参数预检；长短篇按需分阶段加载参考，去味仅执行指定 Gate。
- 同步 [NovelToGame 0.3.1](https://github.com/zenstory-ai/novel-to-game)（`e13a6fb`）与 [video-recap-skills 0.5.0](https://github.com/zenstory-ai/video-recap-skills)（`ec369e7`）：两者均为上游的边界校验收敛与冗余代码清理，Skill 目录与产物协议不变。

### Fixed

- 打包与 lint 的两条护栏此前把上游资产误当成本仓库的代码。`short-drama-edit` 随包附带一条可选的 Remotion 字幕排版路线，它带自己的 `src/` 与 TSX 文件：发布包的「不得包含源码」检查改为只拒绝本插件自己的 `package/src/` 与 `package/tests/`，ESLint 与 `tsconfig.lint.json` 则整体排除 `packages/knowledge/**`——上游资产逐字随包交付并由 parity 校验哈希，本仓库不该改它的写法。
- 原生集成测试定位插件 Browser 模块的方式改为容忍压缩与未压缩两种注册写法。合并后的 Browser bundle 两种形式都有，此前只按压缩写法找下一个模块边界，切片会一路越过插件、把紧随其后的 DSH 模块也算成插件代码（`MutableSessionEventSource` 因此被当成遗留的 `EventSource` 接口）。

## [0.1.8] - 2026-09-06

### Fixed

- 首次首页尚无会话时显示「Oh Story 已加载」与添加作品目录、生成首个创作文件的使用引导，避免安装成功却看不到工作台入口；进入会话后自动收起。
- README 安装命令显式提供 pnpm，修复仅安装 Node.js 时 `plugin add` 报 `pnpm not found on PATH`；补充带 token 的浏览器入口、工作区与会话步骤及无界面排查说明。
- 原生集成测试增加没有 workspace / Session 的首次启动检查，覆盖引导的窄屏布局及进入会话后的移除。
- 修复点击编辑器预览等按钮后，缩小窗口可能使长答复尾部被输入框遮挡的问题：按钮点击不再被误判为拖动 Chat 滚动条。

## [0.1.7] - 2026-09-04

### Changed

- 工作台不再接管每一次会话（[#29](https://github.com/zenstory-ai/oh-story-dsh/issues/29)）。DSH 是通用 Harness，而此前只要装上插件，任何 Session 都会被改成三栏（游戏/视频为两栏）布局，官方 Chat 被压到右侧且无法关闭，写代码或普通对话时同样如此。现在只有当前 workspace 真的存在小说、短剧、游戏或视频项目时才接管布局；随包的《金瓶梅》示例不算作 workspace 创作项目。没有创作项目时插件在界面上完全不出现，会话由 DSH 原样渲染，`Ctrl/Cmd+S` 与 Chat 里的文件名点击也不再被工作台接管。Agent 写出第一个创作文件（例如 `/story-setup`）后，工作台会在同一次会话里自动出现。
- 固定的 DeepSeek Harness 从 `0.1.2-alpha.3` 升到 `0.1.2-rc.1`（上游 `a66e470204`，npm `next`）。插件源码不需要改动：上游这四个版本把 Session 序号改成品牌类型（`SessionSeq` / `SessionLogOffset`），fork 元数据 `seedLength` 改为 `isSeeded` 加 `inheritedEventCount`，Chat 改为按节点键订阅（`useChatNode` / `useChatNodeProcess`），Composer 的 `overlay` / `leftItems` / `rightItems` / `footer` 改由 InputBar 自己渲染 Slot，Chat 滚动几何改为每 500 ms 采样一次并以 `scrollend` 收尾；工作台依赖的 `conversation.session` Slot、`data-conversation-scroll` / `data-composer-seat` / `data-chat-flow` 锚点与 `useChat` 快照里的 `timeline` / `legacy.runningCalls` 都保持不变。`pnpm verify` 与 `pnpm test:dsh` 在 rc.1 上全部通过；README、npm 包 README、发布文档、两条原生测试脚本以及 `pnpm-workspace.yaml` 的 `overrides` / `minimumReleaseAgeExclude` 的 `@deepseek-ai/dsh` 版本同步更新——后者才决定真正装进来的版本，只改 `package.json` 时 typecheck 与单测仍在旧版本上跑。
- 同步 [Drama Skills 0.6.5](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.6.5)（`4cd5846`，上游 #100 / #101）。两处收紧既有项目要补字段，目录不变：《分镜.md》每镜「来源」必须以《剧本.md》真实存在的场景 ID（形如 `EP001-SC001`）开头，跨场次用 `、` 连写，剧本每一场都要被某镜认领或写进正文开头的 `- 未拍场次：<场景 ID>（理由：……）`；《剧本.md》场景标题收紧为 `## <场景 ID> 内|外|内外 · 地点 · 时间/天气`。可复制正文里四字以上的中文引文必须逐字来自《剧本.md》《视觉设定.md》或《分镜.md》（VID-25）。新增 `PLAN-...` 槽位：语法与 `REF-...` 相同，但定位符写 `IMG-...` 或 `SHOT-...`，表示图片由创作者在生成时自行挂载；这类镜头照常产出图生视频提示词，但不能交给 `short-drama-produce` 投产。没有参考图时技能会一次给出三条路（放进项目绑 `REF-...`、自己出图写 `PLAN-...`、明确改文生视频）。
- 「生产」视图按新契约解析「来源」：从字段里提取全部场景 ID 逐个对照《剧本.md》，带短引文或 `、` 连写多场的来源不再整条报「在剧本中不存在」，导航按场景 ID 定位；未写场景 ID 的旧写法仍按整段标题匹配。

### Added

- 短剧「生产」视图顶部新增「生成环境」条，说明 DeepSeek 只写提示词、图片/视频/音乐由供应商 API 生成，并逐个显示 GPT Image 2、Seedance、MiniMax H3、MiniMax Music 是否已在宿主机环境里配置、缺哪个变量；只报告变量是否存在，从不读取或展示 Key 的值。此前这些 API 有哪些、Key 配在哪里既没写进文档也没出现在界面上，生产任务会在 adapter 之前莫名停下。
- 插件启动时把四个内置 adapter 登记到一份不含凭据的 adapter 配置（默认在系统临时目录下仅当前用户可读写的 `oh-story-dsh-<uid>/` 里，按插件安装位置区分，原子写入，「生成环境」条会显示完整路径），并把该路径与每个 adapter 的必需环境变量写进 `short-drama-produce` 的 DSH 覆盖层：Agent 运行 `production_tool.py run` 时直接引用它，缺变量时先告诉创作者要导出什么，而不是在 run 里失败。自定义 adapter 时用 `OH_STORY_DRAMA_ADAPTER_CONFIG` 指向自己的文件。README 新增「配置媒体生成 API」一节。
- 工作台可随时收起。四个工作台的标题栏都有「收起创作工作台」；收起后会话立即回到 DSH 原生布局，只在会话区角落留一个「创作工作台」按钮用于恢复。DSH 的 Session Store 不持久化，因此该选择按 workspace 记在浏览器本地存储里：同一 workspace 的新会话和重启后的会话都保持上次的选择，显式选择始终优先于自动判断。

## [0.1.6] - 2026-09-02

### Fixed

- 长答复不再在窗口尺寸变化后躲到 Composer 后面（[#26](https://github.com/zenstory-ai/oh-story-dsh/issues/26)）。工作台把 Composer 座位叠在 Chat 列上，所以「读者被挤出尾部」不只是滚动位置不对，最后几行会直接落在输入框后面。此前贴底判定在 ResizeObserver 回调里现算，而那时 Chat 已经重排完，判定必然是「没贴底」；现在贴底状态只由用户自己的滚动（滚轮、触摸、拖动、非输入框按键）释放，布局引起的滚动不改它，滚到底则重新取回。同时把 Chat 正文纳入尺寸观察：窗口变化后正文还要重排几帧，每次回落都重新贴底，不再停在第一帧的瞬时高度上。

## [0.1.5] - 2026-09-02

### Added

- 完整嵌入 video-recap-skills 0.4.0（`106175e`）的 6 个 Skills、固定上游资产清单与 `video-recaps/<project>` 项目约定。
- 新增第四个「视频」工作台：桌面端左侧预览、右侧 DSH 原生 Chat；支持原片/剪后片/最终成片切换、阶段提示、关键产物检查、全屏、刷新和显式载入新版本，不引入多轨编辑器。
- 新增视频运行环境检查，只向浏览器返回 Python、ffmpeg/libass、ffprobe 与凭据是否就绪，不返回任何 Key 内容。
- 本地视频预览改用 HTTP Range 文件流，可预览超过 256 MiB 的长视频而不在 Host 内整文件缓冲；远程文件系统保留有界回退读取。
- 同步 Oh Story 0.7.9（`5de060f`）：新增工作区级作者记忆 `.story/作者记忆/` 与随包脚本 `author_memory_commit.py`；新增细纲结构验收 `check-outline-contract.js`、短篇 Phase 2 与交付验收 `check-phase2-contract.js` 与 `check-delivery-contract.js`；长篇字数改用 `storyctl.py` 的 `visible_chars_v1` 口径；短篇改按场景功能分配篇幅与节奏，移除逐节最低字数、子事件数量、对白占比与固定钩子位置等机械配额，细纲的 `目标情绪` 与 `主角目标/关键选择` 不再接受 `[待补充]`。上游 `agents_version` 升到 29，DSH 的七个 Role 随插件打包，用户无需重新部署。
- 同步 Drama Skills 0.6.4（`ebcb02e`）：新增 `creator_markdown_check.py`，按剧集校验 creator-first 五份 Markdown 的跨文档结构；`project_tool.py` 新增 `export`，把每集现有文档与 `剧集/<EP>/制作成果/` 导出为带 `manifest.json` 与 `checksums.sha256` 的当前状态快照；《视觉设定.md》可写「连续性锁」，把跨镜不变的颜色、材质与形制固定到指定镜头；新增 Seedance 2.0、Seedance 2.5 与 MiniMax H3 版本化视频提示词方言、目标模型能力档案与可选的 `minimax-h3` 生产 adapter。
- 短剧每集 creator-first 文档新增「生产」视图：镜头卡、人物/场景/道具素材板、跨文档定位、批量生产、任务状态、版本选择、成片顺序与缺镜检查，以及可缩放拖拽的关系画布。
- 图片、视频与音频成果可由当前 DSH Session 的 Agent FileSystem 列出和预览；图片/视频会按稳定对象 ID 与任务 ID 自动回填到镜头和素材版本。
- 单项、批量与成片合成动作通过当前 DSH Conversation 发送 `/short-drama-produce` 精确任务，继续使用当前 Preset 可见工具、权限审批、Trajectory 和停止能力。
- 新增 `oh_story_production` 原生工具：Agent 可显式打开/聚焦生产语义目标、设置镜头顺序并登记自己实际执行的任务；装饰性的画布布局仍由创作者控制。工具不读写项目、不生成媒体，也不构成付费生产确认。
- 新增项目媒体库；已有真实成果可跨集搜索、预览、打开，并可显式挂为镜头额外图片参考。
- 图片与视频生产改为「完整预检 → 创作者明确确认 → Agent 登记同一任务 → Provider 执行」；任务板在确认前显示「等待确认」，并标明内置 adapter 契约与 DSH 运行环境边界。
- creator-first Markdown 投影采用轻量 `short-drama/v1` 协议：视觉素材支持显式稳定 ID，重复 ID、悬空引用、畸形标题和冲突运动块会定位到源文档。
- 稳定视觉资产 ID 与 `track_job` 登记说明通过 DSH short-drama 覆盖层下发，不改写固定的上游 Skill 文本，下次同步上游时不会被覆盖。
- 完整嵌入 NovelToGame 0.3.0 的 7 个 Skills、固定上游资产清单、`game-adaptations/<project>` 产物协议与《金瓶梅 · 风月总账》可试玩示例。
- 新增游戏制作面板：桌面端左侧实时试玩、右侧 DSH 原生 Chat；支持项目切换、刷新、全屏、构建版本提示与只读项目文件检查。
- 原生 DSH E2E 现在会操作生成的 workspace 游戏、进入《金瓶梅》首日场景、验证制作面板状态保活，并输出截图证据。

### Changed

- 固定的 DeepSeek Harness 从 `0.1.1-rc.1` 升到 `0.1.2-alpha.3`。上游把 `@deepseek-ai/dsh-client-runtime` 拆成 `dsh-client-store`、`dsh-api-session-controller`、`dsh-client-ui-chat`、`dsh-client-ui-session` 与 `dsh-client-ui-renderer`；`JsonValue` 移到 `dsh-util-values`；Chat 快照改由 `useChat` 提供，会话快照不再带 `chat` / `runningCalls`；会话记录去掉了主机预算的 `callView` / `resultView` 渲染意图，文件改动改由工具参数推导。DSH Web 现在需要启动令牌换取会话 Cookie，Remote 端点改为 `<namespace>/<method>` 且载荷统一包在 `args` 里，`session.history` 由 `session/follow` 流的开窗快照取代。
- 同步后的短剧文档契约有两处收紧（既有项目需要补字段，目录不变）：《分镜.md》每镜必写「视觉依据」并机械核对冻结关键帧点名的条目，`REF-...` 槽位必须声明 `用途`；未手工指定参考图时不再静默降级为文生视频，缺图会停在最终视频提示词之前，除非创作者明确选择文生视频。
- 游戏试玩运行时在切换项目文件与 500px 窄屏对话时保持挂载；窄屏改为可触控的“制作 / 对话”单区切换。
- 新构建不再因用户转去 Chat 导致 iframe 失焦而静默替换；状态文案区分文件更新、预览载入与载入失败。
- QA 保留为 Skill、项目产物和自动化质量门，不在游戏制作面板展示独立 Tab、卡片、徽标或营销截图。
- Oh Story 参考资料按消费者拆分改名为 `long-*`、`short-*`、`analysis-*` 三套，story-architect 按 `agent-reference-profiles.md` 选 profile。`oh_story_bundled_reference` 只接受精确路径，自定义流程中引用 `genre-catalog.md`、`reversal-toolkit.md`、`hooks-suspense.md`、`quality-checklist.md` 等旧文件名的地方需要改成新名字。
- 长篇写正文与短篇构思前新增会阻断的 Reference Gate：当前阶段要求的 reference 必须读到 EOF，缺失或不可读时停止并报出路径，不允许先写正文再补读。
- 长篇章节缺少合法「字数目标」时停止，不再静默回退到 3000；欠字不自动补写，超字最多一次净删压缩。短篇总字数以用户给定范围为准，未给范围时才用 8000-20000 默认值。
- 细纲情节点改为四列表格（`#` / 情节点 / 功能标签 / 执行边界），不再要求逐点字数预算与「目标字数合计」行。
- 短剧已确认的生产 job 必须用 `source_entry` 点名 canonical 创作文档中的条目——`图片提示词.md` 的 `IMG-*`、`视频提示词.md` 的 `MOTION-*`、`分镜.md` 的 `SHOT-*` 冻结关键帧——并逐张填写 `reference_bindings`；与 canonical 文档漂移即 fail closed。
- DSH bridge 补齐 Google Antigravity：`.agents/agents` 与 `invoke_subagent` 进入平台探测禁令，story-setup 的禁止部署清单加入 Antigravity。上游 0.7.8 给每个 Skill 增加了第四条 canonical agent 路径，未补齐时 Skill 会误判 Role 不可用并降级 solo。
- 上游资产同步排除 Antigravity 平台部署产物（`story-setup/references/antigravity/` 与三个 `*antigravity*` 脚本），与 Claude/Codex/OpenCode/ZCode/OpenClaw/Reasonix 的口径一致。

### Fixed

- 工作台不再被 DSH 0.1.2 新增的列拖拽条吞掉点击。上游在对话区上方铺了两条 40px 宽、整列高的隐形拖拽条，左侧那条压住创作文件树右缘约 40px，刷新按钮和文件行右半部分都点不动；工作台各栏现在盖在拖拽条之上。
- 流式 Todo 面板不再遮住 Chat 尾部。DSH 0.1.2 把 Todo 面板并进 Composer 座位，而 `--dsh-composer-height` 仍只报输入框高度；改为实测座位高度撑开 Chat 留白，并在读者已停在尾部时保持贴底。
- 退出全屏后焦点返回“全屏试玩”，游戏 Tab 补齐 `aria-controls` / `tabpanel` 关系，并移除未提供退出提示的 pointer-lock 权限。
- `story` Skill 现在随包携带 `scripts/author_memory_commit.py`。此前 `story/scripts/` 被整目录排除，只有 `references/author-memory.md` 进包，作者记忆流程指向一个不存在的脚本；排除范围已收窄到 `dashboard-server.mjs`。
- `story` 的 DSH 原生路由补上作者记忆入口。上游描述已宣告「记住我的写作习惯」，而替换后的路由正文没有对应分支。
- 短剧分镜开篇不再默认补空镜建立镜头；图片提示词校验不再用固定质量词表阻断交付。
- 章节大纲以 UTF-8 BOM 开头时不再漏识别「字数目标」。
- Windows 上短剧校验脚本把 stdout 重定向到文件或管道时不再抛 `UnicodeEncodeError` 把已完成的工作报成失败；生产环节按二进制读取参考图，`references` 与 `reference_bindings` 在该平台恢复可用。
- Agent 自动选中新 Markdown 时不再被默认预览模式覆盖流式源码视图；生产卡片跨文档定位也会保留源码位置。
- 多集项目的任务、版本选择、成片顺序和画布布局按集隔离，EP001 与 EP002 往返时不再串状态。
- 生产任务按 DSH 当前 Turn 与 Queue 分别停止/移除；失败后的迟到成果可重新关联，批量部分成果不会触发重复 Store 更新或空白生产视图。
- 媒体成果按完整路径 token 关联对象和任务，避免相似镜头或任务 ID 发生串联。
- 分镜引用改按上游契约字段「图片提示词项」解析。此前只认无人书写的「参考」，导致合规分镜的镜头引用恒为空：关系画布没有任何连线、「参考」就绪标记永远不亮、已声明的关键帧也不会随视频任务下发。
- 标题分隔符不带空格（如 `## SHOT-EP001-001·门外停步`）不再被误报为协议错误——解析器本就接受这种写法，校验器却按另一套正则判定，一处写法就把整份文档翻成红色错误态。
- `track_job` 不再把批次任务的 `expectedOutputs` 重置为 1、`prompt` 清空。此前 Agent 按提示只回传任务 ID 时，5 镜批次会在第一份成果落地时就报「已完成」。
- 任务进入新 Turn 并开始产出后会清除上一轮的「Turn 已结束，尚未发现关联成果」告警，不再同时显示执行中与重复计费警告。
- DSH Queue 匹配改为锚定提示词里的「任务 ID：」标签，成片任务的输出路径不会再把无关视频任务标成排队中。
- 成片顺序按行号而非镜头 ID 重排，重复 SHOT ID 时不再移动错行。
- 声明了非法 `- ID：VISUAL-*` 时给出「已回退」诊断并说明可用形式，不再谎报该行缺失。
- 镜头卡可键盘聚焦与选中，素材卡显示选中态，Agent `focus_target` 会把目标滚入视口；就绪标记与版本选择不再只靠颜色区分。
- 镜头、素材与画布在本集缺少对应文档时给出明确空状态与下一步，不再是一片空白。
- 生成游戏预览的 CSP 改为对每一种响应下发，而不只是 HTML，并加上 `sandbox` 指令。此前 `.svg` 按 `image/svg+xml` 提供、属可执行文档类型，游戏自身可把 iframe 导航到带脚本的 SVG：sandbox 标志会延续、CSP 不会，该文档即可用 URL 中的 sessionId 读写工作区文件。
- 单个游戏项目的元数据读取失败不再中断整份 `/oh-story/workspace` 响应。此前非 UTF-8、超限或读取竞态的 `qa/verification.json`，以及重建中被移除的 `build/app`，都会连同小说与短剧文件树一起 500。
- 游戏项目目录名不再要求 slug 形态。`金瓶梅 · 风月总账`、含空格或以 `_` 开头的目录此前被静默丢弃；现在只拒绝真正危险的名字，容器边界仍由 `fs.contains` 把关。
- 预览载入状态改为带外探测真实响应。iframe 对 4xx/5xx 只触发 `load` 不触发 `error`，此前 403/404 会一边显示路由返回的 JSON 错误体、一边报「预览已载入」。
- 「载入新版本」不再在 Agent 构建中途提供，「刷新」与「载入新版本」拆分为不同处理：刷新只重跑创作者已接受的构建，不再静默换成未接受的新版本。
- 游戏工作台改为首次进入后才挂载。此前每个会话（包括纯小说会话）都会在隐藏 iframe 里下载并运行内置示例，并把工作台固定在示例项目上。
- Agent 写文件不再把创作者从正在运行的游戏上拽走。Game Studio 不渲染编辑器 textarea，原有的草稿保护条件永远不成立。
- 预览地址中的非法百分号转义返回 400，不再是 500 加一条错误日志。
- 无法隔离来源的部署会在状态栏说明存档功能不可用，不再静默启动一个必然崩溃的帧。
- 窄屏状态文案改为可省略号截断并带完整 tooltip；flex 容器上的 `text-overflow` 本就不生效。
- 跟随 Agent 选中文件不再在工作区尚未载入时丢失。落盘信号带的是绝对路径，`cwd` 未知时无法解析；此前信号在解析前就被标记为已消费，等 `cwd` 到达、effect 重跑时又被去重守卫短路，Agent 写入的文件因此永远不会被选中。

### Security

- 生成游戏通过独立 loopback origin 与 iframe sandbox 隔离；预览路由执行路径收敛、大小限制、CSP 与浏览器来源检查。

## [0.1.4] - 2026-08-23

### Changed

- 同步 Oh Story `9d0bd5f`，区分对标书目录缺失与文风缺失，并采用五列表格的细纲字数合计契约。
- 同步 Drama Skills 0.6.0（`7811065`），短剧新项目按请求维护每集最多五份 creator-first Markdown；持久化审查输出为可读 Markdown，口头审查不落盘，生产源指向当前文档并继续经过精确任务确认。
- Oh Story 专业 Role 通过插件专属、只读且防 shadow 的 `oh_story_bundled_reference` 读取固定版本共享参考，不再依赖可被项目覆盖的同名 Skill 或 `.claude` 等平台部署路径。

### Fixed

- `oh_story_role` 现在稳定使用插件持有的 DSH subagent runtime；即使调用 Agent 的 Cordis Fiber 未注入该服务，也能正常启动并回收专业子 Agent。
- 明确禁止把 v0.5 结构化短剧项目原地迁移或与 v0.6 五文档混放，避免遗留脚本重新生成并行 JSON/JSONL 创作真相。
- 上游资产同步会排除 `__pycache__`、Python bytecode、`.DS_Store` 与仅用于平台部署的脚本，避免本地 checkout 污染发布包。

## [0.1.3] - 2026-08-23

### Fixed

- 展开的 Todo、流式状态与消息流末尾现在会为官方 Composer 的动态高度预留空间，不再被底部输入区遮挡。
- Chat 锚点恢复、`scrollIntoView` 与浏览器焦点滚动会停在 Composer 上方，并保持目标消息可见。

## [0.1.2] - 2026-08-21

### Changed

- 文件生成预览改用 DSH Session 的 Step location data、`runningCalls` 与已落地 Tool diff，移除重复的 Host Projection。
- 小说工作台状态改由 DSH 的 Session-scoped Slot Store 管理。
- 专业 Role 保留上游声明的结构化 `write`、`edit` 工具，并继续受当前 Agent 可见工具约束。
- 单一类型 workspace 以静态标签标识小说或短剧；仅在空项目或混合项目中显示类型切换。
- 三栏比例改由 DSH 会话容器的实际宽度驱动，并继续复用官方界面 token。

### Fixed

- 长篇写作 Guard 现在读取调用 Agent 的 DSH FileSystem，可正确支持 sandbox、remote 与自定义文件系统。
- Agent 修改其他文件时不再打断正在输入的本地草稿。
- 极快完成的 Agent 文件调用也会在落地后定位并刷新编辑器。
- 源码与预览切换会恢复长文的滚动位置、光标和选区。
- 改善紧凑三栏中的深层文件名、编辑器路径和 JSONL 记录可读性，并补全工作台 Tab 的键盘导航。

## [0.1.1] - 2026-08-21

### Added

- 空白 DSH Session 可直接打开小说与短剧三栏工作台。
- 未保存草稿、当前文件和编辑模式可在 Session 切换后恢复。
- 文件冲突支持载入磁盘版本或保留本地草稿。

### Changed

- 文件读取、保存和版本检查统一使用当前 Agent 的 DSH FileSystem 与 sandbox policy；并发保存采用原子版本前置条件。
- Agent 文件工具的生成中内容通过 DSH Session Projection 同步到编辑器，官方 Chat、Composer、Todo、审批与执行记录保持原生实现。
- 窄窗口下继续保留三栏结构，并优先保证 Chat 输入与发送控件可用。

### Fixed

- Agent 修改文件时，已折叠的目录现在会自动展开并定位目标文件。
- 修正连续编辑、嵌套工具调用、`replace_all` 与删除操作的文件预览。
- 修正并发保存、文件级冲突状态串扰，以及无效项目 JSON 阻断整个工作台的问题。

## [0.1.0] - 2026-08-21

- 首个公开版本。
- 提供 13 个 Oh Story 小说 Skills、7 个专业 Roles 与 10 个 Drama Skills。
- 提供文件树、Markdown/JSONL 编辑预览与官方 DSH Chat 同屏的三栏工作台。

[Unreleased]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.36...v0.2.0
[0.1.36]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.35...v0.1.36
[0.1.35]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.34...v0.1.35
[0.1.34]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.33...v0.1.34
[0.1.33]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.32...v0.1.33
[0.1.32]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.31...v0.1.32
[0.1.31]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.30...v0.1.31
[0.1.30]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.29...v0.1.30
[0.1.29]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.28...v0.1.29
[0.1.28]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.27...v0.1.28
[0.1.27]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.26...v0.1.27
[0.1.26]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.25...v0.1.26
[0.1.25]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.24...v0.1.25
[0.1.24]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.23...v0.1.24
[0.1.23]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.22...v0.1.23
[0.1.22]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.21...v0.1.22
[0.1.21]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.20...v0.1.21
[0.1.20]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.19...v0.1.20
[0.1.19]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.18...v0.1.19
[0.1.18]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.17...v0.1.18
[0.1.17]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.16...v0.1.17
[0.1.16]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.15...v0.1.16
[0.1.15]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.14...v0.1.15
[0.1.14]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.13...v0.1.14
[0.1.13]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.12...v0.1.13
[0.1.12]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.11...v0.1.12
[0.1.11]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.10...v0.1.11
[0.1.10]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.9...v0.1.10
[0.1.9]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.6...v0.1.7
[0.1.6]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.5...v0.1.6
[0.1.5]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.4...v0.1.5
[0.1.4]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.3...v0.1.4
[0.1.3]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/zenstory-ai/oh-story-dsh/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/zenstory-ai/oh-story-dsh/releases/tag/v0.1.0
