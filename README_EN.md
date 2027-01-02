<!-- Last synced with README.md: 2027-01-02 -->

<p align="center">
  <img src="https://raw.githubusercontent.com/zenstory-ai/zenstory/main/apps/web/public/brand/zenstory-ai-mark.svg" alt="ZenStory AI" width="76" height="76">
</p>

<h1 align="center">Oh Story DSH</h1>

<p align="center">
  <b>Novel, short-drama, interactive-game, and video-recap creation workbenches for DeepSeek Harness</b>
</p>

<p align="center">
  <a href="https://zenstory.ai/dsh"><b>Project page</b></a>
  &nbsp;·&nbsp;
  <a href="#installation"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="#the-four-workbenches"><b>Workbenches</b></a>
  &nbsp;·&nbsp;
  <a href="#see-what-it-produces"><b>See what it produces</b></a>
  &nbsp;·&nbsp;
  <a href="README.md"><b>中文</b></a>
</p>

<p align="center">
  <a href="https://github.com/zenstory-ai/oh-story-dsh/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/zenstory-ai/oh-story-dsh?style=flat-square&color=22D3EE&logo=github&logoColor=white&label=Stars"></a>
  <a href="https://github.com/zenstory-ai/oh-story-dsh/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/zenstory-ai/oh-story-dsh?style=flat-square&color=081431&label=Release"></a>
  <img alt="Workbenches 4" src="https://img.shields.io/badge/Workbenches-4-081431?style=flat-square">
  <a href="./LICENSE"><img alt="License MIT" src="https://img.shields.io/badge/License-MIT-1F6FEB?style=flat-square"></a>
</p>

## What it is

`oh-story-dsh` is an open-source community plugin for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) that adds four creation workbenches to DSH Web: **Novel, Short Drama, Interactive Game, and Video Recap**. Agents, sessions, model settings, and tool approvals remain native to DSH, and every project lives as plain files in your local workspace. The interface follows the language set in DSH under **Settings → General → Language**: Chinese when DSH is in Chinese, English in any other language. Project file and folder names and your own content are not translated.

| Workbench | Bundled skill suite (pinned per release) | Main entry points |
| --- | --- | --- |
| **Novel** | [Oh Story 0.14.1](https://github.com/zenstory-ai/oh-story/releases/tag/v0.14.1) · 14 Skills · 7 Roles | `/story`, `/story-long-write`, `/story-review`, `/story-publish` |
| **Short drama** | [Drama Skills 0.14.4](https://github.com/zenstory-ai/drama-skills/releases/tag/v0.14.4) · 12 Skills | `/short-drama`, `/short-drama-write`, `/short-drama-storyboard`, `/short-drama-edit` |
| **Interactive game** | [NovelToGame 0.10.1](https://github.com/zenstory-ai/novel-to-game/releases/tag/v0.10.1) · 5 Skills | `/novel-to-game quick`, `/game-build`, `/game-qa` |
| **Video recap** | [video-recap-skills 1.2.0](https://github.com/zenstory-ai/video-recap-skills/releases/tag/v1.2.0) · 2 Skills | `/video-recap`, `/video-reference` |

> Latest release: **v0.2.3**. See [CHANGELOG.md](CHANGELOG.md), [Releases](https://github.com/zenstory-ai/oh-story-dsh/releases), and [Upgrading](#what-do-i-do-after-upgrading) for release and migration notes.

## Installation

Paired by default with DSH `0.4.0-rc.2` on **Node.js 24.22.3+ or 26.13.1+** (the command brings a temporary `pnpm`, so nothing else needs to be installed globally):

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile web add @oh-story/dsh@0.2.3 &&
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

Keep the terminal open; if the browser does not launch automatically, open the full `http://127.0.0.1:3080/?token=...` URL printed in the terminal (first-time login uses the `token` query parameter). Add a provider and API key under **Settings → Models** or export `DEEPSEEK_API_KEY` before launching; to browse local projects without an API key, click **Configure later** in the first-run guide.

<!-- dsh-hosts:begin readme-en -->
Use the **same DSH version** for both `plugin add` and `web` (`>=0.4.0-rc.2 <0.4.1-0` and `>=0.4.1-alpha.1 <0.4.2-0` are supported; update both commands together if you run `0.4.1-alpha.1`. On DSH `>=0.3.0-rc.4 <0.4.0-rc.2`, pin `@oh-story/dsh@0.2.1` or upgrade DSH; anything older must upgrade).
<!-- dsh-hosts:end -->

> **Known issue in `0.4.1-alpha.1`**: installing DSH `0.4.1-alpha.1` on or after 2026-12-31 pulls in an incompatible DSH component, and startup reports `approval … did not activate`. This is a problem in DSH itself. Anything that needs your confirmation is then refused, including paid generation. Use `0.4.0-rc.2`, or wait for a DSH update.

<details>
<summary>Install the prebuilt tarball from GitHub Releases</summary>

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile web add https://github.com/zenstory-ai/oh-story-dsh/releases/download/v0.2.3/oh-story-dsh-0.2.3.tgz &&
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

</details>

<details>
<summary>Configure short-drama media APIs (images / video / speech / music)</summary>

DeepSeek writes the screenplay, storyboard, and prompts; `short-drama-produce` calls external vendor APIs for images, video, speech, and music (requires Python 3.9+ locally, plus `ffmpeg`/`ffprobe` for final-cut assembly). An image service alone is enough for keyframes, and all five documents can be written with no service at all.

Open **Production details** in the drama or video workbench, **Workbench settings**, or **Plugins → Oh Story creative workbenches**, press **Edit** beside a service, fill in its API key, model, voice, or API address, and save. **DSH stores these settings on the host and shares them across projects.** A key saved under the same name in **Settings → Models** (such as `OPENAI_API_KEY`) works automatically. Changes affect every workbench and model using that name. Saved settings override launch environment variables immediately. Removing a saved setting restores the environment fallback without restarting DSH. The workbench displays only status and source. Use trusted endpoints because provider requests may send your key there. Drama endpoints require HTTPS. To use a key from outside the project with an endpoint defined in the project’s `.env`, save a trusted endpoint in the workbench or explicitly export it before starting DSH; otherwise the script stops.

| Modality | Vendor | Required variables | Optional variables |
| --- | --- | --- | --- |
| Images | OpenAI Image (`openai-image`) | `OPENAI_API_KEY` | `OPENAI_IMAGE_MODEL` (or job `parameters.model`), `OPENAI_BASE_URL` |
| Video | Seedance (Volcengine Ark) | `ARK_API_KEY`, `SEEDANCE_MODEL` | `SEEDANCE_BASE_URL`, `SEEDANCE_POLL_INTERVAL`, `SEEDANCE_TIMEOUT_SECONDS`, `SEEDANCE_ALLOWED_RATIOS`, `SEEDANCE_MIN_DURATION` / `SEEDANCE_MAX_DURATION` |
| Video | MiniMax H3 | `MINIMAX_API_KEY`, `MINIMAX_VIDEO_MODEL` | `MINIMAX_VIDEO_BASE_URL`, `MINIMAX_VIDEO_POLL_INTERVAL`, `MINIMAX_VIDEO_TIMEOUT_SECONDS`, `MINIMAX_VIDEO_ALLOWED_RESOLUTIONS`, `MINIMAX_VIDEO_ALLOWED_RATIOS`, `MINIMAX_VIDEO_MIN_DURATION` / `MINIMAX_VIDEO_MAX_DURATION` |
| Speech | MiniMax Speech | `MINIMAX_API_KEY` | `MINIMAX_BASE_URL` |
| Music | MiniMax Music | `MINIMAX_API_KEY` | `MINIMAX_MUSIC_MODEL` (or job `parameters.model`), `MINIMAX_BASE_URL` |

You can also export variables before starting DSH. Use this option if the host has no credential service.

```bash
export OPENAI_API_KEY=...
export ARK_API_KEY=... SEEDANCE_MODEL=...
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web
```

DSH removes every environment variable whose name contains `KEY`, `TOKEN`, `SECRET` or `PASSWORD` from the Agent's shell, so the Agent cannot see these keys in a terminal. To generate media the Agent uses the plugin's `oh_story_media_run` tool instead: it runs only the bundled generation scripts and hands the matching keys to that one child process, so keys never enter the conversation or project files, and any key echoed in the output is masked; every run asks for your approval (except in **Full access** mode). It runs only on the machine running DSH, so DSH refuses it while the Session has selected a remote execution host. **Production details** shows vendor readiness and missing settings on the machine running DSH. The built-in `seedance` and `minimax-h3` profiles accept character voice references (`reference_audio`) by default; confirm that your configured model supports audio input. For custom adapters, timeouts, or external `reference_roles`, set the plugin's `dramaAdapterConfig` in `cordis.patch.yml` to the absolute path of your config file, or point `OH_STORY_DRAMA_ADAPTER_CONFIG` at it; the plugin setting wins. See the bundled `short-drama-produce/references/builtin-providers.md` for parameter limits.

Once you confirm, the run continues as a DSH background job. To stop it, press **Stop the job on this computer** under **Generation jobs** in the short-drama workbench, or end it in DSH's list of background jobs. Only the local process stops: an order the provider has accepted is neither cancelled nor refunded. If DSH closes before a run ends, reopen the session and continue the conversation. The plugin has the Agent check first whether the script is still running (it may ask you to look at your system's process list) and which files exist. Short-drama video results can be recovered with `collect`, and the Agent has to get your consent before it submits anything again.

</details>

<details>
<summary>Local dependencies for the video-recap workbench (Python / ffmpeg)</summary>

Video Recap 1.2.0 is local-first; the basic workflow only requires **Python 3.10+** and **ffmpeg / ffprobe** on `PATH` (for example `sudo apt install ffmpeg` on Debian/Ubuntu). Vocal separation, beat snapping, vertical reframing, and visual QC also need the Python packages listed in upstream's `pyproject.toml` (numpy, scipy, opencv-python-headless, onnxruntime, demucs, torchaudio, soundfile, Pillow); without them those features degrade with a notice. The first face/person detection or vocal separation downloads open-source model weights, and the Agent asks before it does. For optional cloud ASR or TTS, use the speech and transcription settings under **Production details** or export `ASR_API_URL` / `ASR_API_KEY`, `FISH_API_KEY` (or `FISH_AUDIO_API_KEY`), `OPENAI_API_KEY` (plus `TTS_API_URL` for auto-selection), or self-hosted `INDEX_TTS_ENDPOINT` (optional `INDEX_TTS_VOICE`) before starting DSH. The `oh_story_media_run` tool hands these keys to the TTS and transcription scripts in the same way. After you edit the script, only the edited lines are voiced again; recording the whole narration again is charged again, so the Agent has to tell you the number of lines and get your consent first. Optional model settings include `ASR_MODEL`, `TTS_MODEL`, and `FISH_MODEL` (with `FISH_TTS_MODEL` as a fallback). When `ffmpeg` includes `libass`, subtitles are burned into the video.

</details>

<details>
<summary>Install into a separate profile alongside stock DSH</summary>

In a profile with the plugin, sessions in **Standard mode** and **PTC mode** can use the bundled Skills (DSH `0.4.1` calls them **Legacy mode** and **Agent Mode**); **Minimal mode** and **Chat mode** load no Skills. To leave your default `web` profile untouched, install into a separate `story` profile:

```bash
npx -y --package pnpm@11.7.0 --package @deepseek-ai/dsh@0.4.0-rc.2 dsh plugin --profile story add @oh-story/dsh@0.2.3
```

Then edit `~/.dsh/profiles/story/package.json` so DSH's Web UI loads before the plugin:

```json
"bundles": [
  "@deepseek-ai/dsh-base",
  "@deepseek-ai/dsh-web-app",
  "@oh-story/dsh"
]
```

Run both profiles side by side on different ports while sharing models, workspaces, and session history:

```bash
npx -y @deepseek-ai/dsh@0.4.0-rc.2 web                          # stock DSH
npx -y @deepseek-ai/dsh@0.4.0-rc.2 --profile story --port 3081  # creation workbenches
```

</details>

## The four workbenches

All four workbenches run inside official DSH Web, keeping native DSH chat, model switching, token counts, and tool approvals on the right. Click the current workbench name at the top left to switch. Use **Workbench settings** beside it to hide unused entries per workspace, which keeps their files and Skills intact, or restore them with **Show all**. After a page reload, a session returns to the workbench and document it last had open (remembered in this browser).

### Novel workbench

![Novel workbench: files, manuscript, and chat side by side](docs/images/story-workbench.webp)

Files, manuscript, and native Chat sit side by side: the editor follows live as the Agent writes character sheets, outlines, or chapters, and clicking a file path in Chat opens the document. The Agent never overwrites your unsaved changes; when both of you changed a document, you can compare the versions and choose one.

Switch between **Preview** and **Edit** at any time. The toolbar shows the length of the chapter and of the whole book, counted from the saved chapters. **Copy all** gives you the text without `#` or `**`, ready to paste into a publishing platform. Select a passage and click **Discuss** to put it in the input box together with the section it comes from. Click **Archetypes** in the top bar to match your book's genre across 58 long- and short-form tracks, search plot archetypes and chain patterns, and bring them straight into Chat.

The Skills cover topic planning, chart scanning, book deconstruction, serialized long- and short-form drafting, review, de-AI-flavor polish, platform listing copy, and cover prompts. Before handing over new text, the Agent is told to go back to the settings and earlier chapters and check names and kinship terms, ages, times, and the rules of the world. That is one more check, not a guarantee, so reread the chapters that matter.

### Short-drama workbench

![Short-drama overview: latest cut, progress, and shot previews](docs/images/drama-workbench.webp)

![Short-drama storyboard: keyframes and video, shot by shot](docs/images/drama-shots.webp)

![Short-drama canvas: how scenes, plates, and shots connect](docs/images/drama-canvas.webp)

Each episode maintains up to five Markdown files as needed: `剧本.md` (screenplay), `视觉设定.md` (visual design), `分镜.md` (storyboard), `图片提示词.md` (image prompts), and `视频提示词.md` (video prompts). **Overview** shows how far the episode has come, **Storyboard** generates keyframes and video shot by shot, and **Final cut** lines up picture, dialogue, and audio on three tracks. The **Canvas** links scenes, character and location plates, and shots in one view, so you can take any shot into Chat to iterate. **Production details** flags duplicate IDs and broken cross-file references by line number.

When you press a generate button, the workbench first checks that a matching service is connected and that the documents it needs have no unsaved changes; if something is missing it asks you instead of sending the order. Paid image, video, speech, and music runs show their parameters in Chat and wait for your confirmation. `/short-drama-edit` renders the final cut from `剪辑单.md` into `剧集/<EP>/制作成果/成片/`. A short-drama project can sit in the workspace itself or one folder down; with several projects, the episode list also shows the project name.

### Interactive-game workbench

![Game workbench: play on the left, chat on the right](docs/images/game-workbench.webp)

Built around `game-adaptations/<project>/` with **Playtest / Documents** views. Play `build/app/index.html` inside an isolated iframe sandbox on the left, and press **Discuss playtest** to tell Chat what to change as you go; **Documents** holds the source evidence, gameplay, and character notes. Switching views or collapsing Chat keeps your playtest state intact, and once you have started playing, a new version waits until you load it.

### Video-recap workbench

![Video workbench: preview, narration timeline, and script](docs/images/video-workbench.webp)

Built around `video-recaps/<project>/` with **Preview / Documents** views. The timeline under the player marks every narration segment and preserved original line; click one to jump there, or, where the edit is mapped to the source video, back to the matching part of it.

Click **Edit** on a segment to change only that line of narration; picture and times stay. By comparing the script with the subtitles, the workbench marks the segments whose voice-over is still the old one. **Ask the AI to redo these** fills in a message for you to check and send, so the whole narration need not be recorded again. **Export subtitles** gives you the subtitles of the current final cut, not the transcript of the source video.

A project keeps its source videos in `sources/`, working files in `work/`, and finished cuts in `work/out/` (`outputs/` in older projects).

### Shared principles

- **Plain files first**: every view reads Markdown, JSON, and media files straight from your workspace with no hidden database — editing a file updates the project directly.
- **Confirmation before paid calls**: short-drama media jobs show preflight checks and parameters in Chat and wait for your approval before calling external APIs.
- **Long work runs in the background**: Roles the Agent sends out and media runs you confirmed continue in the background while you keep chatting, and their results come back to the conversation. Stopping the current reply does not stop them.
- **Out of the way for coding**: workbenches open only in folders with creative files and collapse to stock DSH in one click; see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for boundaries.

## Start creating

Click **Add workspace** beside **Workspaces** in the left sidebar, choose your project folder, and start a session:

- **Existing creative folder**: the matching workbench opens automatically. Click its name to switch between **Novel**, **Short drama**, **Game**, and **Video**. For a very long serial, raise the **Workspace file limit** (default 10,000, up to 30,000) or the **File size limit** under **Plugins → Oh Story creative workbenches**; changes apply at once. A session that uses a remote execution host cannot open the workbench yet.
- **Loose chapter files**: chapters lying directly in the folder (such as `第一章.txt`) do not open a workbench by themselves. The welcome card, or one line in its place once you have closed it, says how many it found; choose **Import with AI**, review the sentence it fills in, and send it. The Agent copies them to where the workbench lists them and keeps the originals.
- **Empty folder**: keep the default session mode (**Standard mode** in DSH `0.4.0`, **Agent Mode** in `0.4.1`), choose a direction on the welcome card of a blank session, finish the sentence it fills in, and send it; you can also send `/story`, `/short-drama`, `/novel-to-game quick`, or `/video-recap` directly. The workbench opens as soon as the first project file is written. Close the card with **Do not show the welcome guide again** (you can **Undo** it), or turn it on and off under **Plugins → Oh Story creative workbenches** (`welcomeGuide: false` in `cordis.patch.yml`).

Copy and adapt any starter prompt below:

**Start a new novel**

> I want to write an [urban high-concept / historical] serial novel where the protagonist starts in [one-line premise]. Map out the core conflict, POV limits, and situation shifts across the first three chapters, plus the open choices that need my call; let's lock the direction in Chat before drafting prose.

**Plan the next chapter of an existing manuscript**

> Read `追踪/上下文.md`, `[正文/第020章.md]`, and the relevant character sheets, then plan the next chapter. Propose two distinct conflict angles — what each character wants, what pushes back, and how the situation shifts by the end of the scene. Let's settle the chapter outline in Chat before editing files.

**Short drama, game adaptation, and video recap**

```text
Use /short-drama to initialize a vertical 9:16 revenge short drama; draft Episode 1's screenplay and visual settings first without generating media.
Use /novel-to-game quick to adapt the novel in this workspace into a playable interactive slice, keeping the first build around 15 minutes.
Use /video-recap to turn /path/to/video.mp4 into a 3-minute Chinese-narrated recap, preserving key original dialogue and burning in subtitles.
```

## See what it produces

Excerpts below come from the sample workspaces in this repository (synced from the [oh-story demo](https://github.com/zenstory-ai/oh-story/tree/abe96630d115afbd528f2329e2d8d604d5d5673c/demo/%E9%95%BF%E7%AF%87) and the [drama-skills sample](https://github.com/zenstory-ai/drama-skills/tree/11e51cd71b306b5c8243bdaa4247caee9d63fbd1/examples/creator-first/EP001)).

### 1. Novel: continuity tracking and outline gate

Before chapter 21 is drafted, [`追踪/上下文.md`](scripts/demo-fixtures/story/让你管账号，你高燃混剪炸全网/追踪/上下文.md) records the current story position, active foreshadowing threads, and continuity risks (translated):

```markdown
## Current position
- Current chapter: Chapter 20
- Scene: Rocket Force arts troupe, after Zhong Jiajia delivers the veterans' calligraphy gift
…
## Active foreshadowing
- F016 | Zhong Jiajia is not an ordinary military-press intern; her family's military background is still partly undisclosed | Planted: Ch. 7 | Payoff: TBD | High
…
## Continuity risks
- Chapter 21 has no chapter outline yet; do not draft prose directly.
```

If the agent tries to draft prose before the chapter outline exists, the plugin's pre-execute hook blocks the write on the spot (translated):

```text
Oh Story blocked writing Chapter 21: no matching 大纲/细纲_第021章*.md found. Build the chapter outline via the story-long-write single-chapter flow before drafting prose.
```

### 2. Short drama: one shot locked across five files

`视觉设定.md` locks recurring wardrobe details across shots, `分镜.md` defines framing and start-to-end beats, and `视频提示词.md` turns that action into model-ready English (translated; English prompt verbatim):

```markdown
- Continuity lock: LOCK-JIANGCHEN-DRESS "Jiang Chen's pine-green service uniform" (shots: SHOT-EP001-002, SHOT-EP001-003, SHOT-EP001-007…; image prompt: IMG-JIANGCHEN-SHEET) · Locked phrase: pine-green lapel service jacket
```

```markdown
## SHOT-EP001-002 · Four accounts, four followers
- Source: EP001-SC001
- Duration: 4s
- Start: Zhou Bosen sits bolt upright facing his laptop, right hand beside the tea tumbler; Jiang Chen leans on the glass desk edge with both palms flat, eyes unfocused.
- Action: As laughter rolls out of the speaker, Zhou Bosen's jaw tightens and his back straightens another notch; Jiang Chen blinks once and his eyes snap into focus.
- End: Holds on Zhou Bosen's tight face in the cold screen glow; Jiang Chen stays leaning at the right edge of the frame.
```

```markdown
## MOTION-EP001-002 · Four accounts, four followers
> … The seated officer's jaw tightens and his back straightens a little more.
> The young man blinks once and his eyes snap into focus. …
```

Full sample files: [`剧本.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/剧本.md) · [`视觉设定.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/视觉设定.md) · [`分镜.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/分镜.md) · [`图片提示词.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/图片提示词.md) · [`视频提示词.md`](scripts/demo-fixtures/drama/让你管账号/剧集/EP001/视频提示词.md).

### 3. Cross-file broken links pinpointed by line number

When a shot cites a missing scene, a video prompt points to a nonexistent shot, or an image ID is duplicated, **Production details** reports the exact file and line number:

```text
Source EP001-SC009 of SHOT-EP001-002 does not exist in the screenplay.                     分镜.md:36
MOTION-EP001-003 points to missing shot SHOT-EP001-030.                                    视频提示词.md:31
IMG-JIANGCHEN-SHEET is duplicated in this episode; the later entry shadows the earlier one. 图片提示词.md:3
```

## FAQ

### I already use Claude Code or Codex — do I need this plugin?

No — all four skill suites are standalone open-source repositories ([oh-story](https://github.com/zenstory-ai/oh-story), [drama-skills](https://github.com/zenstory-ai/drama-skills), [novel-to-game](https://github.com/zenstory-ai/novel-to-game), [video-recap-skills](https://github.com/zenstory-ai/video-recap-skills)) for general coding agents, and [ZenStory](https://app.zenstory.ai) offers a zero-setup browser workspace for novels and short dramas. This plugin packages them for DeepSeek Harness and adds the four graphical workbenches in DSH Web. If `~/.agents/skills` already contains same-named skills, set `DSH_AGENTS_HOME=~/.dsh-agents` before launch to use the bundled versions.

### Will installing this affect normal coding sessions in DSH?

No, apart from a welcome card in blank sessions, which you can turn off with **Do not show the welcome guide again**. The workbenches stay hidden unless the workspace contains creative project files. You can collapse a workbench at any time or isolate the plugin in a separate `story` profile as shown under [Installation](#installation).

### Does DeepSeek generate images and video itself? How is token usage billed?

The plugin makes no hidden model calls. DSH meters the tokens of your chat and of the Roles, and shows the usage of the chat below each reply. DeepSeek writes scripts, storyboards, and prompts, while `short-drama-produce` calls the external media APIs you configure for the images, video, speech, and music of a short drama; those providers charge you directly.

### Troubleshooting install, authentication, or a missing workbench

If `plugin add` reports `pnpm not found on PATH`, run the full command under [Installation](#installation) with `--package pnpm@11.7.0`. For authentication prompts or port `3080` conflicts, open the full `?token=...` URL printed in the terminal or restart with `web --port 3081`. If the workbench is missing, make sure `plugin add` and `web` use the same DSH version and profile (with `@deepseek-ai/dsh-web-app` in custom `bundles`), and run `/story` or another creation command in an empty folder to create the first project file.

### Does it run on Windows, macOS, and Linux?

Yes. Every pull request and every commit merged into `main` runs the bundled-Skill checks, unit tests, and build on all three systems; the full test inside a real DSH Web runs on Linux only. Local pipeline scripts use standard local tools when invoked: Python 3 and Node.js 18+ for novel analysis and tracking, Python 3.9+ and `ffmpeg`/`ffprobe` for short-drama production and assembly (plus Node.js for Remotion text overlays), and Python 3.10+ with `ffmpeg`/`ffprobe` for video recaps.

### What do I do after upgrading?

Rerun both commands under [Installation](#installation): the new `plugin add`, then start that same DSH version. Update the DSH and plugin versions together; bundled Skills and Roles update automatically.

Since `0.2.3` the interface follows the language of DSH, which follows your browser until you choose one: unless the browser is in Chinese, the workbenches are in English.

Migration notes for projects created with older versions are documented in [CHANGELOG.md](CHANGELOG.md).

## Acknowledgments

- <https://github.com/deepseek-ai/deepseek-harness>
- <https://linux.do>

## Part of ZenStory AI

Maintained by [ZenStory AI](https://zenstory.ai) (GitHub: [@zenstory-ai](https://github.com/zenstory-ai)). Sibling open-source projects:

| Project | What it does |
| --- | --- |
| [oh-story](https://github.com/zenstory-ai/oh-story) | Web-fiction skill pack: chart scanning, deconstruction, outlining, long/short drafting, continuity tracking, de-AI-flavor polish, and covers |
| [drama-skills](https://github.com/zenstory-ai/drama-skills) | AI short-drama & motion-comic skill suite: source/benchmark breakdown, scripts, visual settings, storyboards, image/video prompts, confirmed production, and final cuts |
| [novel-to-game](https://github.com/zenstory-ai/novel-to-game) | Novel-to-game skill pack: source analysis, gameplay & art design, builds, and blind-playtest QA for web games, interactive films, and WeChat/Douyin/TapTap mini-games |
| [video-recap-skills](https://github.com/zenstory-ai/video-recap-skills) | General-purpose AI video-editing & recap skill pack: four playbooks (montage, dialogue fast-cut, short commentary, long-form recap) with vocal separation, beat snapping, vertical reframing, motion text, HTML review report, and JianYing / CapCut multi-track draft export |
| [oh-story-dsh](https://github.com/zenstory-ai/oh-story-dsh) | Community DeepSeek Harness plugin bundling visual workbenches for novels, short dramas, games, and video recaps (this repo) |
| [zenstory](https://github.com/zenstory-ai/zenstory) | Chat-to-create AI web workbench for novels and short dramas ([app.zenstory.ai](https://app.zenstory.ai)) |

<sub>Independent open-source community plugin, unaffiliated with and not endorsed by DeepSeek; DeepSeek Harness names and brand assets belong to their respective owners.</sub>
