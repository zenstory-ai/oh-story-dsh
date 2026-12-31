# Agent Note: 改稿后只重配改过的段落

Status: implemented

## Problem

创作者改一句解说后请 AI 重配，Skill 说明让 Agent 用原来的参数再跑一次 `tts.py`，并说没改的段落来自缓存。上游推荐的 `--whole-article` 在任何一段没有缓存时会把全文重新送出。实测 4 段只改第 4 段，4 段全部重新生成并计费。音色、语速等参数变了，缓存也会全部失效。

## Decision

- 重配时把改过的行单独写进 `--segments`，再用 `--measure-only --update-timeline` 把时长写回时间线。第二步不联网，不收费。没有 id 的行先补上 `n<位置>`，否则 `tts.py` 会盖掉别的段落的录音。
- 有 `recap` 的长片随后用 `plan.py build` 重排画面和字幕；`--sync-subtitles` 会把所有段落按小句拆开的字幕合成整句，只给没有 `recap`、每段一条字幕的片子用。
- 改稿同时改了 `recap.items`，所以 `plan.py` 看不出哪段还是旧录音：`build` 会把新文字的字幕配上旧声音，工作台的「配音还是旧的」也随之消失。Skill 要求每次 `plan.py build` 前先对照字幕找出这些段落，先重配，或告诉创作者哪几段念的还是旧文字。
- `oh_story_media_run` 在运行前检查 `tts.py --timeline`：已有录音的时间线一律拒绝，「完全访问」模式也一样。只有传 `rerecordAll: true` 才放行，Agent 要先告诉创作者一共几段、会重新收费，并得到同意。
- 确认提示写明这次最多为几段配音；整篇重配时写明最多几段会重新收费，文字和设置都没变的段落沿用缓存里的录音；带 `--whole-article` 时，只要有一段变了就可能整篇重录。

## Alternatives considered

- 只去掉 `--whole-article`：换了音色设置或缓存目录时仍会整篇重录，而且只靠说明文字约束。
- 在插件里重算缓存键，精确判断会送出哪几段：要复制上游的文字清理和哈希规则，上游一改就会算错。

## Consequences

已经配过音的时间线加一段新解说，也要走 `--segments`。`--segments` 里放了哪些段落，插件无法判断有没有改过，只在确认提示里写段数；「完全访问」模式没有这个提示。`rerecordAll` 由 Agent 传入，插件无法核对创作者是否真的同意。

## Verification

`media-run-tool.test.ts` 覆盖拒绝、放行、段数提示，并用内置脚本离线验证写回时间线，以及长片改稿后重排时保留新文字和其他段落的字幕。并固定 `plan.py` 不会发现旧录音这一事实。`skill-provider.test.ts` 固定 Skill 说明。另用本机假接口跑过内置 `tts.py`：旧流程一次送出 4 段，新流程只送出 1 段。
