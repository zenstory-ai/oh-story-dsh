# Agent Note: 成片按最后制作或体检的一版选取，字幕、体检和时间线跟随它

Status: implemented

## Problem

视频工作台按固定文件名找成片、时间线和体检报告。Agent 改稿后写出 `片名_v2.mp4`、`timeline_v2.json` 和 `check_v2.json`，工作台仍播放并导出旧片。临时留的 `prev_*.mp4` 备份又可能被当成最终成片。导出字幕取的是 `work/media/` 里对原片的识别稿。新版项目的解说在 `timeline.json`，点「改稿」会打开整份 JSON。

## Decision

- 成片取最后制作或体检的一版。体检报告按 `media` 字段认领文件，字节数与报告一致才算数；旧项目的 `assembly_manifest.json` 按它自己的修改时间参与比较。备份名、时间线里的叠加素材、剪映草稿 `Resources/local/` 里的素材都不参选。同字节的文件算同一部成片，体检了交付副本也算体检过它。取不到修改时间时，依次看清单、报告、`final.mp4` 和文件名里的序号。
- 体检报告、时间线和字幕由选出的成片决定，完整规则写在 `docs/ARCHITECTURE.md`「Which files make up the film」。时间线先看当前报告的 `timeline` 字段，再看相同的序号，最后才看修改时间，因为改稿保存后时间线会比成片新。字幕先找与成片同名的 `.srt`（比成片所用时间线还旧的，是上一次渲染留下的，不用），再用时间线的字幕，最后才用旧项目唯一的 `subtitles.srt`。`media/` 和 `sources/` 里的识别稿不参与。
- 逐段编辑器支持 `timeline.json` 的 `audio.narration[]`，只替换 `text` 的字符串，其余字节不变；`spoken_text` 原本与 `text` 相同时一起替换，另写了数字念法或语气标记时保留，由 AI 按新文字调整。清空一段时两处都清空，重新写字时读法会回来。长片的 `recap.items` 里同 id 的段落一起改，否则 `plan.py voice` 会换回旧文字。段落文字与同一时间段的字幕（可以拆成几条）不同，就标为配音还是旧的。请 AI 重配只填输入框。
- 体检结论由检查名生成中文，原文放进技术详情。
- 改稿期间 `timeline.json` 又被改过时，只把创作者改过的段落放进新版本，配音、时间和其他段落用新的。同一段两边都改了才询问，「留我的版本」也只换这几段文字。段落按 id 对应，没有 id 时按位置，文稿里的光标也跟着段落走。段落对不上、重新编过号（原来的文字换到了别的 id 下），或草稿还改了别的内容，仍按整份文件询问。
- Skill 说明要求改稿后仍渲染到 `work/out/final.mp4`，配套文件一起更新，试渲染和备份放进 `work/tmp/`，成片里念出的台词在 `audio.sfx[]` 里写 `text`。

## Alternatives considered

- 只在 Skill 里规定文件名：已有项目和没有照做的 Agent 仍会显示旧片。
- 只用修改时间配对时间线：改稿一保存，新时间线就晚于成片，工作台会退回上一版的稿子。
- 保存改稿时同步改字幕：成片里的字幕和配音都没变，导出的字幕会和画面对不上，也无法再看出哪几段需要重配。

## Consequences

体检报告里的无声片段只有时长，没有位置，工作台不能跳到那一秒。配音是否过期靠字幕比对，没有字幕的项目不标。两条时间线都没有报告、名字里也没有序号时，改稿后仍可能配错。Agent 直接覆盖同一个成片文件时，渲染途中的文件也可能被提示为新版本。

## Verification

`video-project.test.ts`、`workspace-route.test.ts`、`video-script-editing.test.tsx`、`video-narrative.test.ts` 与 `skill-provider.test.ts` 覆盖选片、配套文件、逐段改稿和 Skill 说明。
