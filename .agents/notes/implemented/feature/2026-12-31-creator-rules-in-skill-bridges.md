# Agent Note: 桥接里补创作者规则

Status: implemented

## Problem

四组创作者各用真实会话写长篇、短篇、短剧、游戏和视频后，问题集中在 Agent 的做法，而不是工作台：

- 交稿时说「检查过没问题」，正文里却有叫错的亲戚、改掉的世界规矩、提前泄底。追问后它自己能全部查出来，说明缺的是交稿前回到原文对照这一步。上游的自检只列了要看的方面，没有要求重读原句，也没有说没查就不能说查过。
- 设定原话和作者约束被当成正文写出来；写作过程中的英文草稿进过 `正文.md`。
- 几分钟没有动静，容易的事排在难的后面；游戏和视频早已能玩能看，却没有说。
- 接手散稿时走了 `story-setup`，正文没进目录；为解释目录规则去读插件的打包代码，一次多用两百多万 token。
- 找图片服务设置时打开了 DSH 的 `.credentials.yaml`；没问就下载语音模型。

上游 Skill 是逐字节固定的副本，不能在本仓库改。

## Decision

- 规则写成 `src/skill-provider.ts` 顶部的常量，拼进四套桥接或单个 Skill 的 override。每条只给用得上的一套或一个 Skill；`narrative-writer` Role 另带「正文只放成稿」一条，因为委派时正文由它写。
- 四组改动合并后，同一件事只留一句：目录列什么、字数怎么算、不开密钥文件、先说「能玩了、能看了」。每个 Skill 比改动前多约 1000 个字符，写正文与投产的约 1200 至 1500；`video-recap` 约 2400，因为改稿重配写错一步就会整篇重新收费，这一段只给它，不给 `video-reference`。`story-long-write` 与 `story-short-write` 里和桥接重复的两句「Role 走 oh_story_role、不查平台目录」删掉，换出空间。
- `story` 和 `story-setup` 的 DSH 版正文把「已有稿子但没进 `正文/`」直接转给 `story-import`。已在 `正文/` 里但没有 `追踪/` 的长篇只建议导入，因为导入会另建一份工程；短篇本来就没有 `追踪/`，不导入。
- 分开的章节文件按长篇导入，不看字数。上游把 2 万字以内的稿子一律初判为短篇，刚写三章的连载会被并成一个 `正文.md`。`story-import` 的 override 说明这一点，工作台填好的那句话也直接写明，创作者发送前可以改；作者另有说法时以作者为准。
- 导入的长篇仍存成 `第001章_标题.md`，上游脚本按这个名字找章；`story-import` 要求 Agent 告诉作者目录里会这样编号，标题照旧。
- 桥接原来把 `--provider whisper` 说成离线，这是错的：`whisper`、`faster-whisper`、`mlx_whisper` 命令首次使用会自己下载模型。改成只有 `srt`、`embedded` 离线。
- 短剧规则里与付费生成有关的仍在 `drama-generation-rules.ts`，其余放在桥接。

## Alternatives considered

- **写后钩子每次提醒对照原文**：每写一章都付一次上下文，而且钩子不知道本章碰了哪些设定。
- **直接改上游副本**：违反固定资产约定，下次同步即丢失。
- **让桥接列出逐项核对表**：上游已有清单，重复只会变长；缺的只是「打开原文对照」和「没做就不说做过」。

## Consequences

- 这些是对模型的要求，不是硬性保证；是否照做只能在真实会话里观察。
- 适合上游的规则已列给上游。上游收录后，从桥接删掉对应常量和测试。

## Verification

- `tests/skill-provider.test.ts`「rules the plugin adds where the pinned Skills leave a gap」逐条检查规则出现在该出现的 Skill 里，目录名与 `creative-paths.ts` 一致，`transcribe.py` 确实会调用自带下载的 Whisper 命令；`tests/role-provider.test.ts` 检查只有 `narrative-writer` 带正文规则。去掉源码改动后这八项全部失败。
- 小节大纲阶段名后加括号说明，`check-phase2-contract.js` 的结果不变；`project_tool.py init .` 能在空目录建项目。
- 没有调用真实模型。
