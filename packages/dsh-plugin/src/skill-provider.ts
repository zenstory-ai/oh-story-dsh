import { readdir, readFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";
import { bundledKnowledgePath } from "./bundled-paths.js";
import { dramaAdapterConfigPath, dramaAdapterSummary, DRAMA_ADAPTER_CONFIG_ENV } from "./drama-adapters.js";
import { DRAMA_AUTHORITY_RULE, DRAMA_EDIT_RULES, DRAMA_PRODUCE_RULES, DRAMA_PROJECT_RULE } from "./drama-generation-rules.js";
import { en, zh } from "./client/locales/media.js";
import { DRAMA_MEDIA_SERVICES } from "./client/media-service-catalog.js";
import { OH_STORY_MEDIA_RUN_TOOL_NAME } from "./credential-env.js";
import {
  BUNDLED_SKILL_RANK,
  type SkillCandidate,
  type SkillDefinition,
  type SkillProvider,
  type SkillProviderObservation
} from "@deepseek-ai/dsh-skill";

const STORY_PROVIDER_NAME = "oh-story";
const DRAMA_PROVIDER_NAME = "short-drama";
const GAME_PROVIDER_NAME = "novel-to-game";
const VIDEO_PROVIDER_NAME = "video-recap";
/** Agent Mode: only these calls reach the plugin's guards, and only text written out in them can be shown while it streams. */
export const DSH_PROGRAM_WRITES = "When you reach tools through run_code programs, write and change the documents you compose yourself with tools.write and tools.edit, not with node:fs or a shell command, so that the guards and the workbench see each change; files that a bundled Skill script maintains are still changed only by running that script. Use one call per document, with file_path first and the text written out in the call itself as an array of lines joined with \"\\n\", not in a variable declared earlier: the workbench then shows the document to the author while you write it.";
/**
 * The rules from here to `ASK_FIRST` close gaps the pinned Skills leave open. They are sent with every
 * use of a Skill, so each one stays short and goes only to the Skills it concerns.
 */
const STAGED_WORK = "Before each long step, say in one plain line, in the user's language and without file or script names, what you do next. Hand over the quick parts of a request first; save long work part by part.";
const QUOTED_TEXT = "When you quote story text in chat, leave a blank line between paragraphs: chat joins single line breaks.";
/** Upstream's own checks stop at wording, structure and a list of topics; none makes the Agent reread the source. */
const CHECK_NEW_PROSE = "Before handing over new or rewritten prose, even one passage, open the settings and earlier lines it touches and compare world rules, kinship terms, ages and dates, places, objects, who knows what, and early spoilers. Fix what differs. Claim only checks you really made.";
/** Also part of the narrative-writer Role, which writes the prose when the Agent delegates it. */
export const FINISHED_PROSE_ONLY = "Settings and the author's constraints shape events: never recite them in the prose; explain a fact to the reader once. 正文 gets finished story text only, never notes, drafts or leftover tool text.";
const AUTHOR_CHAPTER_NAMES = "Keep the author's chapter titles and headings; ask before renaming existing chapter files.";
/** Names from `STORY_DIRECTORIES` and `SHORT_STORY_FILES` (creative-paths.ts). */
const STORY_VIEW_FILES = "The 小说 view lists only 大纲/, 设定/, 追踪/, 正文/, 拆文库/, 扫榜/, 封面/, 对标/ and 参考资料/ in the workspace root or a book folder, and a short story's 正文.md, 设定.md and 小节大纲.md, plus 发布资料-*.md. New chapters belong at 正文/第NNN章_标题.md. Tell the author when text kept elsewhere does not show there; never read plugin code to find this out.";
/** What a rule calls a control, with the name an English interface shows. The Agent does not know which one the user has. */
const interfaceNames = (names: string): string => `The user's DSH shows the workbench in Chinese or in English: ${names}. Name controls in the user's language, and give both names when unsure; files and folders are Chinese in both.`;
const CREDENTIAL_FILES = "Never open or search DSH's credential files (.credentials.yaml, .env), not even for variable names or to see whether a service is connected.";
const CONNECTED_SERVICES = "The user sees that in 制作详情.";
const ASK_FIRST = "Run test browsers headless. Ask before you start a program that opens a window, and before you download a model or another large file, giving its size.";
/** `oh_story_role` returns before the Role has worked, so nothing read right after the call is its result. */
const DSH_BACKGROUND_ROLES = [
  "oh_story_role usually returns as soon as the Role has started. Its result comes later as a message that begins \"Background subagent <name>\"; only a result with kind finished already contains it.",
  "Start independent Roles together in one step and note each name. While they run, do only work that does not touch the files they write. When only waiting is left, tell the author briefly what is running and end your turn: the next message starts a new turn.",
  "When one Role reports while others you need are still running, use its result and end your turn again. Do not finish the task or sum up findings before every Role you need has reported.",
  "A message that a Role was stopped, failed, declined the task or ran out of room is not a result. Never start the same Role work twice while it may still be running; after a DSH restart, call list_agents first and continue an unfinished Role with send_message."
].join(" ");
/** Which field of 制作详情 stands for which variable, by the names both languages of the interface show. */
function mediaServiceFields(): string {
  const shown = (key: keyof typeof zh): string => `「${zh[key]} / ${en[key]}」`;
  return DRAMA_MEDIA_SERVICES.map(({ name, fields }) => (
    `${shown(name)} with ${fields.filter(({ advanced }) => advanced !== true).map(({ label, names }) => `${shown(label)} (${names[0]})`).join(", ")}`
  )).join("; ");
}
const DSH_SKILL_BRIDGE = [
  "<oh-story-dsh-integration>",
  "This Skill is a native contribution to the current DeepSeek Harness session.",
  "DSH owns the workspace, model, preset, permissions, Session Log, tools, subagents, cancellation, resume, and Agent UI.",
  "Never start another Agent runtime, session transport, Dashboard, SSE stream, polling loop, or model configuration.",
  "All seven upstream Oh Story specialist Roles are bundled. Invoke one with oh_story_role and a self-contained prompt.",
  "Never inspect .claude/agents, .codex/agents, .opencode/agents, .agents/agents, .zcode, or .story-deployed to decide whether a Role is available.",
  "Oh Story Roles are reached only through oh_story_role. Never start one through a generic subagent or Task tool — not DSH's subagent or subagent_fork tools, not invoke_subagent, and not an Agent tool — and never pass a Role name as subagent_type, agent_type, agent, or TypeName, even where the upstream text below describes that for another host.",
  DSH_BACKGROUND_ROLES,
  "Use only DSH-visible tools. DSH sandbox and permission policy remain authoritative.",
  DSH_PROGRAM_WRITES,
  interfaceNames("小说 = Novel"),
  STORY_VIEW_FILES,
  "Give lengths as the workbench counts them, and say 含标点: every character except whitespace, front matter and the title line (in a .txt, a first line such as 第一章 雨夜).",
  // Upstream deploys these 「与作者协作」 rules only in its CLAUDE.md/AGENTS.md
  // templates, which DSH does not install.
  "Working with the author: reply in the language the author writes in, and keep progress updates in that language while oh_story_role or any other background helper is running; reply and report in the author's writing terms (book, chapter, outline, settings), never in script, field, or state names; attach a raw error only when something failed. A template block marked <!-- author-report --> is only a format reference: output its text directly, without that marker and without a code fence.",
  STAGED_WORK,
  QUOTED_TEXT,
  "Manage a writing habit or preference only through story-long-write or story-short-write and that writing Skill's references/author-memory.md and scripts/author_memory_commit.js; never keep it in a host or DSH memory. The story entry only routes memory requests. story-deslop and story-review consume only preferences already supplied by their caller and never query or record author memory themselves. Simply follow a one-off request without recording it.",
  "Never edit the bundled Skill files (SKILL.md, references/, scripts/). When a Skill script fails, stop and show the author the command you ran and its error instead of patching or working around it.",
  "</oh-story-dsh-integration>"
].join("\n");
/** Oh Story 0.11.0 long-form analysis Stage 2 (pipeline-ops.md §4), shared by story-long-analyze and story-import. */
const DSH_ANALYSIS_BATCHES = [
  "Stage 2 batches in DSH: dispatch each planned batch with oh_story_role, role chapter-extractor, and a self-contained prompt that copies this batch's plan fields verbatim, prefixing paths with {拆文目录}/: batch_id, input_kind, source_files (per-chapter source_locator for a raw batch), chapter_chars, min_plot_points, the output file {拆文目录}/_analysis_cache/输入-{批次ID}.md, and the plan's handoff_cache when it is not empty.",
  "The extractor reads the source itself, writes or edits only that batch input file (DSH denies any other write or edit by a chapter-extractor child), and replies with one receipt line; do not read the file yourself.",
  "When a batch's receipt arrives, commit that batch with manage_analysis_run.js commit, one commit at a time in this session. When a commit is rejected, dispatch only the same batch to a chapter-extractor again with every field above plus the error code, and have it fix only the broken spots with edit (rewriting the whole file only when its structure is broken), then commit again.",
  "Run manage_analysis_run.js and the other bundled Node.js scripts through the current DSH execution world with Node.js 18+ (Python 3 is only needed for the optional render_relation_chart.py). If node is unavailable, stop and tell the author in plain words that this step needs Node.js 18+ on the machine running DSH; never simulate a script's output or hand-write the files it owns.",
  "Keep concurrent oh_story_role calls modest. The default is upstream's 有限并行 tier: three batches per round, started together in one step, the next round only after all three are committed; an unasked, full, multi-book, or import run uses it. Note which Role name works on which batch_id. A rejected batch keeps its round open. After an interruption, the state manage_analysis_run.js keeps on disk says which batches are committed, not this conversation; check list_agents before you dispatch a missing batch again. Use 串行 (one Role at a time) or 不限批次顺序 only when the author chooses it, and under 不限批次顺序 halve the count on any rate limit, timeout, or child error."
].join(" ");
const DSH_AUTHOR_MEMORY_WORKSPACE = "For author memory in DSH's usual single-book layout, where 正文/ and 设定/ sit directly in the workspace root, pass that same root as both --workspace and --book-root; the book store lives at .story/作者记忆/书级/. For a book in a subdirectory, --book-root names that book's directory. Keep --workspace explicit, pass --book-root on every command for a book, and include --kind on queries. This writing Skill's references/author-memory.md also covers organizing memories and migrating old 本书： entries.";
const DSH_SKILL_OVERRIDES: Readonly<Partial<Record<string, string>>> = {
  story: `The 小说 workspace is an official DSH conversation view. Never start or open a second web application.`,
  "story-setup": `Initialize or validate novel project data only. DSH already supplies Skills, Roles, hooks, tools, permissions, sessions, and UI; never deploy Claude/OpenCode/Codex/Antigravity/ZCode/OpenClaw/Reasonix files or a .story-deployed marker.`,
  "story-long-analyze": `Use oh_story_role for chapter extraction or specialist analysis. Never inspect platform agent directories or require a deployed external Agent definition. ${DSH_ANALYSIS_BATCHES}`,
  "story-long-write": `Keep the upstream writing, Tracking, lint, outline, revision, and quality workflows. Create and assemble 正文/ chapter files only with the write and edit tools, never through shell redirection, cp, mv, tee, or a script, so that DSH's outline guard, its Tracking reminder, and the 小说 view observe the write; upstream's own in-place chapter fixes such as storyctl.js chapter check --fix-punctuation stay as upstream describes. While a Role that writes a chapter, outline or Tracking file is running, do not write that file yourself or start another Role on it. ${CHECK_NEW_PROSE} ${FINISHED_PROSE_ONLY} ${AUTHOR_CHAPTER_NAMES} ${DSH_AUTHOR_MEMORY_WORKSPACE}`,
  "story-review": "All named reviewer Roles are provided through oh_story_role. Do not check platform agent files; full/lean review may use the bundled Roles directly. Start all reviewers in one step and write the verdict only after every one has reported. When a message says a reviewer was stopped, failed, declined the task or ran out of room, start no more reviewers and use upstream's solo fallback; a reviewer that still reports may be read as extra material. When a review falls back to solo in DSH, the reason is that oh_story_role or DSH's spawn runtime is unavailable in this Session (Fallback agent tool unavailable -> solo) or a Role run failed (Fallback spawn failed -> solo); say that in one plain sentence. Never tell the author that the reviewers are not installed, missing, or outdated, and never tell them to run /story-setup.",
  "story-import": `All named Roles are provided through oh_story_role. Do not require story-setup to deploy them, never inspect platform agent directories or .story-deployed, and never offer the author Step 4's choice to install a writing environment with /story-setup: in DSH record 写作环境 in .story/work/导入记录.md as installed, with the analysis helper and story-architect both available. Separate chapter files (第一章 …) are a serial: whatever their length, import them as 长篇, one file per chapter, unless the author says otherwise; Step 3's word counts are for other manuscripts. Phase 2 runs the story-long-analyze pipeline the DSH way below; an import counts as automatic continuation, so it uses the limited-parallel tier without asking. ${DSH_ANALYSIS_BATCHES} Run the scripts this Skill needs (build_outline_brief.js, outline_view.js --check --strict, tracking_commit.js init and check, check-outline-contract.js with Node) the same way. Keep upstream's order: in the long-form structure migration (references/structure-mapping-long.md) Step 2 copies the manuscript into 正文/, Step 10 reverse-builds the 细纲 in batches, and Phase 4 initialises Tracking. After the import, tell the author to continue a long book with /story-long-write 写第N章 (N is the next chapter after the imported ones) and a short story with /story-short-write by asking it to 补完构思. DSH's prose guard mirrors the outline gate of upstream proseBlockReason for books with 大纲/ or 追踪/, so open an import window before Step 2 copies any chapter: create .story/work/导入中.md in the book directory (the workspace root in DSH's usual single-book layout) with one line naming the book being imported, and delete it right after Phase 4's tracking_commit.js init and check both succeed. The window only holds while 追踪/_tracking-state.json is absent. 导入中.md is DSH's own marker; keep upstream's 导入记录.md exactly as the Skill describes. ${AUTHOR_CHAPTER_NAMES} Leave the author's own files unchanged, and tell the author that the 小说 view shows the copies in 正文/ (正文.md for a short story), that a long book's copies are listed as 第001章, 第002章 … while titles and headings stay as written, and that the copies are the ones to edit from now on.`,
  "story-deslop": "Use the bundled narrative-writer Role through oh_story_role when specialist review is useful. Never inspect platform agent directories.",
  "story-short-analyze": "Use oh_story_role for specialist analysis. Never inspect platform agent directories or require external Agent deployment.",
  "story-short-write": `Preserve the upstream short-fiction workflow and quality gates. Every new story, also a second one in a Session, waits after Phase 2 for the author's go-ahead, unless they said to write straight through. In 小节大纲.md, explain each stage label (免费升级 …) in brackets. ${CHECK_NEW_PROSE} ${FINISHED_PROSE_ONLY} ${DSH_AUTHOR_MEMORY_WORKSPACE}`,
  "browser-cdp": "Use only browser or web capabilities visible in the current DSH preset. Do not start a parallel browser host; if no compatible capability is visible, explain the limitation.",
  "story-cover": `Use only image-generation or HTTP capabilities visible in the current DSH preset. Never assume a separate Codex or Claude runtime. When no such capability is visible, offer the upstream prompt-only mode instead of a paid API. ${CREDENTIAL_FILES}`,
  "story-publish": "Prepare the listing file only. Never sign in to, fill in, or submit anything on a platform's author backend, even when a browser tool is visible in the current DSH preset; hand the author the saved 发布资料 file instead."
};
const DSH_DRAMA_BRIDGE = [
  "<short-drama-dsh-integration>",
  "This Skill is a native contribution to the current DeepSeek Harness session.",
  "DSH owns the workspace, model, preset, permissions, Session Log, tools, approvals, cancellation, resume, and Agent UI.",
  interfaceNames("短剧 = Short drama, 制作 = Production, 画布 = Canvas, 制作详情 = Production details"),
  "The 短剧 tab is the creator workspace. Never start dashboard_server.py, another web server, Dashboard, Agent runtime, session transport, or model configuration.",
  "Drama Skills uses a creator-first contract: each episode keeps only the requested documents, up to five creator-facing sources at 剧集/<EP>/剧本.md, 视觉设定.md, 分镜.md, 图片提示词.md, and 视频提示词.md. Never precreate empty documents, backfill nominal stages, or start work the creator did not request. Persisted reviews use creator-readable Markdown under 审查/; an oral review writes nothing.",
  "剧集/<EP>/剪辑单.md is the v0.7 assembly record, not a sixth creative truth: the five creator documents stay the creative truth. It is written after readable media exists and records what reaches the cut — which footage or accepted static keyframes are kept or left unused and why, each cut's in/out timing, its subtitles, 画面文字 overlays, 音效 cues, 配音 and 环境声, post-processing such as shot-match correction or an external mix, and the delivery spec including optional 颗粒 grain and 接镜匹配. It never changes a line, a shot's job, or a declared duration; changing any of those means returning to the document that owns it.",
  "For a v0.6 project, never create a parallel JSON/JSONL lifecycle truth, indexes, fingerprints, coverage tables, or QA records; Drama 0.9.1 no longer bundles the legacy JSON checkers, and creator_markdown_check.py is the structural check.",
  "Never upgrade a v0.5 structured project in place or mix both contracts in one project root. Keep legacy production/audit artifacts read-only and pinned to v0.5; migrate only into a new creator-first root with manual per-episode creator confirmation.",
  "Use only tools visible in the current DSH preset and preserve the upstream project ownership, freshness, review, and explicit production-confirmation contracts.",
  "Use oh_story_production only for semantic production-view intents (open/focus, explicit shot order, or tracking a job that this Agent is actually executing). Cosmetic canvas layout remains creator-controlled. The tool changes only the Session projection: it does not edit creator documents, generate media, or authorize production.",
  DSH_PROGRAM_WRITES,
  STAGED_WORK,
  QUOTED_TEXT,
  "Before handing over new or changed text, open the documents it rests on and compare facts, ages, forms of address, times, props and clues that later scenes need. Claim only checks you really made; name professional facts you could not verify. After a plot or fact change, search the outline and other episodes for the old version and list the outdated files, exports included.",
  `${CREDENTIAL_FILES} ${CONNECTED_SERVICES}`,
  "Production credentials remain outside project files. Never treat a prior acceptance, preview, continuation request, or budget discussion as confirmation for a paid production run.",
  DRAMA_AUTHORITY_RULE,
  DRAMA_PROJECT_RULE,
  "When load_workspace_dependencies is visible, run the bundled Python scripts with the interpreter it returns instead of looking for a system python3.",
  "</short-drama-dsh-integration>"
].join("\n");
const DSH_DRAMA_OVERRIDES: Readonly<Partial<Record<string, string | ((skillRoot: string, adapterConfig?: string) => string)>>> = {
  "short-drama": "A dashboard request means focus or use the native 短剧 tab in this DSH Session: upstream's dashboard_server.py and its assets are not bundled, so never try to run them, even where the Skill says to. New projects follow only the v0.6 creator-first contract and create only documents required by the current request. In an empty workspace run project_tool.py init . so that the 短剧 tab shows the project.",
  "short-drama-produce": (skillRoot, adapterConfig) => `Use an upstream adapter only after the creator explicitly confirms the exact current job. Its source must be the current creator-first Markdown and its output belongs under 剧集/<EP>/制作成果/. DSH permissions and approval UI remain authoritative. When oh_story_production is visible, register a previewed image or video job with track_job after the confirmation is valid and before run — never at prepare time — passing the same job ID, target, modality and count the creator just approved. track_job's jobKind is image, video or composition (the assembled cut), so from this Skill it registers image and video jobs only: speech (tts) and music jobs pass through the same prepare → explicit creator confirmation → run gate but are never registered with track_job or relabelled as another kind, and their audio results stay under 剧集/<EP>/制作成果/. Optional voice references belong on the MOTION entry's separate 参考音频 line, never in 输入参考图 or the workbench image picker. Compile them as reference_audio bindings, preserve character exactly from 角色, and match the project-local audio path to that character's single 声音参考 in 视觉设定.md. 控制 and 不得控制 must both be non-empty and non-overlapping (keep sample emotion, line delivery, and room reverb in 不得控制). The bundled seedance and minimax-h3 profiles accept reference_audio by default when the configured model supports it; a custom external adapter in ${DRAMA_ADAPTER_CONFIG_ENV} must explicitly declare reference_audio in reference_roles, and any unsupported role must reject before paid submission, never drop or substitute the binding. DeepSeek generates no media: every image, video, speech, or music result comes from a provider adapter. The bundled adapters are ${dramaAdapterSummary()}; they are registered for this DSH host in ${dramaAdapterConfigPath(skillRoot, { configured: adapterConfig }).path} — pass that file as --adapter-config unless the creator names another config (${DRAMA_ADAPTER_CONFIG_ENV}). Media settings saved in DSH override the launch environment. DSH removes every *KEY*/*SECRET*/*TOKEN*/*PASSWORD* variable from shell commands, so production_tool.py run, run-batch and collect started in the shell never see the creator's key: run those three through ${OH_STORY_MEDIA_RUN_TOOL_NAME} (script short-drama-produce/production_tool.py, the same arguments), which passes the resolved settings and always uses the registered adapter config; prepare, confirm, status and audit stay in the shell. When ${OH_STORY_MEDIA_RUN_TOOL_NAME} is not visible, tell the creator that paid generation is unavailable in this DSH instead of running it in the shell. Before preparing a paid job, name the adapter that will run it; if it is not set up, tell the creator what to fill in instead of failing inside run: name the service and the fields as 制作详情 shows them, and give variable names only to a creator who sets them before starting DSH. 制作详情 lists ${mediaServiceFields()}. Never read, print, or write credential values. A submitted video job is already billed, so an interrupted run is recovered, not resubmitted: when audit reports orphaned_provider_job, recover it with collect, passing --job-id — the drama job the finding names, not its provider_job_id, which collect reads from the run handle itself. A run usually continues in the background after the call returns and after the creator presses Stop, so the order is track_job, then ${OH_STORY_MEDIA_RUN_TOOL_NAME}, then end your turn; run-batch and collect work the same way. When the notice "background job … finished" arrives, read the rest of the output with job_output if the notice does not include it, and check that the files exist. When the job was killed, failed or was cut off by a closed DSH, run audit before anything else, and never run it again without a new creator confirmation. collect spends nothing and does not need the confirmation gate — the gate exists to stop unintended spending — but re-running the same job does, and would charge the creator twice.\n${DRAMA_PRODUCE_RULES}`,
  "short-drama-edit": [
    "Assembly runs inside this DSH Session. Write 剧集/<EP>/剪辑单.md first, then run edit_tool.py check and render through the current DSH execution world; before media is generated, edit_tool.py check --plan-only can pre-check the cut list on paper; the rendered cut belongs under 剧集/<EP>/制作成果/成片/ and the 短剧 tab shows it there. ffmpeg and ffprobe come from the DSH host — when one is missing, say so instead of approximating or reporting an untested measurement as a pass.",
    // edit_tool.py 0.12.0 `_parse_excused_item`: `- 未采用镜头：` is read before the first `## CUT-`, split on `；`, and each item matches `(MOTION|GROUP|SHOT|IMG)-…（理由：<non-empty>）`.
    "Video cuts use existing MOTION or GROUP IDs; static-frame cuts use SHOT IDs from 分镜.md or IMG IDs from 图片提示词.md and accepted png/jpg/jpeg/webp files. On full-episode delivery (without --partial), every unused MOTION/GROUP and, when static cuts exist, every storyboard SHOT must be accounted for before the first `## CUT-` on one line: `- 未采用镜头：MOTION-…（理由：…）；GROUP-…（理由：…）；SHOT-…（理由：…）`. Join items with a full-width `；`; reasons name 文件缺失, 质量不可用 or 叙事取舍. A static CUT starts at 0.00, has a two-frame floor (0.08s at 24fps; shorter than 0.50s raises a check reminder), requires the delivery width/height/frame rate, and may use 运镜. Reusing overlapping source video ranges requires an explicit `- 重放：<叙事理由>` line in that CUT. The native production sequence accepts video and accepted keyframe images, keeps storyboard order and source identity, and dispatches /short-drama-edit in Chat; never relabel images as video or generate paid video unnecessarily.",
    "Same-aspect-ratio video clips whose resolution or frame rate differs from the delivery spec raise a check reminder and are automatically scaled and frame-rate-converted by render. Static cuts are rendered to the delivery specification with the declared crop/motion. When check blocks on a mismatched aspect ratio (such as landscape mixed into vertical), normalise the odd clips to the delivery spec with ffmpeg in the DSH execution world, under approval, preserving the composition. Write them under 剧集/<EP>/制作成果/成片/规格统一/, an edit-owned intermediate, never beside the produce-stage originals and never over produced footage, and name them without the original's job-id token (the MOTION or GROUP ID will do). Record the crop or pad in that CUT's block (not in its 画面 line, which accepts only 亮度/饱和/色温), point 来源 at the new file, update 入点/出点 if the conversion moved them, and rerun check.",
    "The default burned-subtitle route and the ffmpeg fallback for plain 字卡 overlays need an ffmpeg built with libass; when the host's ffmpeg lacks it, say so instead of silently dropping subtitles. Remotion renders every frame through a headless browser from a Node workspace outside the project, ~/.cache/short-drama-edit/remotion, which edit_tool.py rewrites on each run: the optional Remotion subtitle route and complex 画面文字 panels (卡片/系统面板/任务面板/角标) use it unless skipped with --screen-text-mode off or routed to --overlay-renderer; plain 字卡 falls back to ffmpeg ASS under --screen-text-mode auto when Node/Remotion is unavailable. Install Remotion (npm install in that workspace; an install from before Drama Skills 0.8 must run npm install again) only after the creator approves, through DSH approval. Without that approval, stick to plain 字卡 (with libass), use --screen-text-mode off, or leave complex panels unwritten and tell the creator. Never treat Remotion as a second Agent runtime, dashboard, or session transport.",
    "The 声音 line in 剪辑单.md is a record, not an instruction the built-in render executes. render trims, scales/converts same-aspect-ratio clips to the delivery spec, auto-matches adjacent cuts within one scene (a CUT's 画面 correction replaces it, `- 画面：不校` skips it, and `- 接镜匹配：无` in the delivery spec turns it off), hard-joins, mixes in the `音效` lines, cross-cut `配音` and looping `环境声`, burns subtitles and 画面文字, applies optional 颗粒, and normalises loudness. A mix beyond the declared 音效/配音/环境声 lines, crossfade, transition or format conversion is an external ffmpeg step, run under approval, that writes a temporary file, ends as render does with whole-film constant-gain loudness normalisation to the declared 交付响度 (measure LUFS/true peak, apply constant `volume` gain so silences stay quiet, chain `alimiter` only when peaks would cross the true-peak ceiling default -1.5 dBTP with a one-time make-up pass, and re-encode audio as AAC 192k at 48 kHz), and only then replaces 剧集/<EP>/制作成果/成片/成片.mp4; record its command in 剪辑单.md and repeat it after any re-render, which overwrites that file. Run edit_tool.py verify last, on that delivered file, and report every 未测 item as untested, never as passed.",
    "This stage never generates footage and never edits 剧本.md, 分镜.md, or 视频提示词.md — route those back to their owning Skill.",
    DRAMA_EDIT_RULES
  ].join(" "),
  "short-drama-breakdown": [
    "Measure only videos, subtitles or transcripts the creator placed in this project or named in this Session; never search for or download a benchmark through a browser or web tool unless the creator asks for it and confirms the source.",
    "Run breakdown_tool.py through the current DSH execution world. ffmpeg and ffprobe come from the DSH host — when one is missing, say so instead of estimating cuts or durations by eye.",
    "Register the permitted use and external model upload permission before measurement. Without recorded upload permission, use local measurement only. For reconstruction, use a tool visible in the current DSH preset that can read both video and audio. If no such tool is available, deliver only the local measurements you can verify.",
    "Keep reconstruction under 输入/对标/<REF-ID>/还原/. It can be copied out as a separate project only when registered as owned or licensed with a recorded basis. To use the 短剧 canvas or production view for an owned or licensed reconstruction, open its project root as a separate DSH workspace. Keep it separate from the active project's episodes."
  ].join(" "),
  "short-drama-assets": "Keep one stable `- ID：VISUAL-*` line on every 人物/造型/地点/道具/状态 entry in 视觉设定.md, and never change an existing ID when editing its heading or text. The 生产 (Production) view identifies canvas nodes by that ID; entries without one still render, but the workbench reports their node identity as unstable."
};
const DSH_GAME_BRIDGE = [
  "<novel-to-game-dsh-integration>",
  "This Skill is a native contribution to the current DeepSeek Harness session.",
  "DSH owns the workspace, model, preset, permissions, Session Log, tools, approvals, cancellation, resume, Todo, and Chat UI.",
  interfaceNames("游戏 = Game, 文稿 = Documents"),
  "The 游戏 tab is the playable Game Studio. Never start a second Agent runtime, dashboard, session transport, or model configuration.",
  DSH_PROGRAM_WRITES,
  "Keep the complete upstream five-Skill pipeline (novel-to-game, novel-game-analyze, game-design, game-build, game-qa) and write adaptation artifacts under game-adaptations/<project>/ exactly as the upstream contracts specify.",
  "For a web target, keep the authoritative playable entry at build/app/index.html so Game Studio can preview it. Do not silently replace a requested non-web runtime with a web build.",
  // NovelToGame 0.10.0 adds WeChat/Douyin mini-game (DOM-less game.js) and TapTap Maker (UrhoX + Lua) targets.
  "Game Studio previews only a web build at build/app/index.html. For a WeChat or Douyin mini-game or a TapTap Maker target, tell the user that the 游戏 tab cannot run that package and where it is verified instead (the platform's own developer tool, or the testedRuntime the brief approved). Use the taptap-maker CLI, a Maker MCP, or WeChat DevTools only when this DSH preset can reach them, and run a cloud build or spend platform credits only after the user confirms that exact step.",
  "Write index.html after the styles and scripts it loads, so that the first playable page is complete. The first time build/app/index.html becomes playable, and before any further check, tell the user in one sentence that they can already play it in the 游戏 tab, what work remains, and that they may stop you there; then continue. Keep the Todo list in step with the pipeline stage and tick off its last items before the closing reply.",
  STAGED_WORK,
  "The creator reads PRODUCT_BRIEF.md, design/GAME_DESIGN.md and the other notes in 文稿: write plain Chinese and explain a decision by what the player sees or does. Internal field names belong in JSON files only.",
  "In game-build, before handing over, follow each route to its ending and read its text in order: position, held objects, clock times and the price of each choice must match what the player did. Text shared by several routes may state only what is true on all of them.",
  ASK_FIRST,
  CREDENTIAL_FILES,
  "Use only DSH-visible tools and approvals. qa/verification.json remains the sole machine QA truth and must cover launch, render, input, coreLoop, outcome, and restart with real execution evidence.",
  // NovelToGame 0.9.0: game-build starts with a graybox playable slice and game-qa Round 1 runs a cold-start blind playtest in a fresh session.
  "When game-build's graybox playtest or game-qa's first-round blind playtest calls for a fresh agent or session that has not read the design documents or source, run it as a DSH subagent visible in this preset, giving it only the playable entry, the run instructions game-qa allows, and normal player input; in director mode, ask the user in this Session first whether a real target player can try it.",
  "</novel-to-game-dsh-integration>"
].join("\n");
const DSH_VIDEO_BRIDGE = [
  "<video-recap-dsh-integration>",
  "This Skill is a native contribution to the current DeepSeek Harness session.",
  "DSH owns the workspace, model, preset, permissions, Session Log, tools, approvals, cancellation, resume, Todo, Chat, and the 视频 preview Studio.",
  interfaceNames("视频 = Video, 制作详情 = Production details"),
  "Never start a second Agent runtime, dashboard, session transport, web server, polling loop, or model configuration.",
  "A dashboard or review-page request means the native 视频 tab in this DSH Session; video-recap 1.x ships no dashboard or resource library (dashboard.py and library.py were removed upstream in 0.10.0), so never look for them. check.py --inspect-dir writes out/qa/report.html as a static self-contained file: tell the user where it is, and never start a web server to serve it.",
  "Keep upstream's single self-contained video-recap Skill and the on-demand video-reference Skill (analyze_reference.py); video-reference extracts reusable production references only when requested and never enters the default production path. video-recap routes each request to exactly one of four playbooks under references/playbooks/ (montage-short, dialogue-fastcut, commentary-short, long-form-recap), reads the shared references/craft/ notes as needed, and drives six atomic CLIs (probe.py, transcribe.py, frames.py, tts.py, render.py, check.py) plus on-demand plan.py, tighten.py, separate.py, beats.py, reframe.py, packaging.py, and export_jianying.py. Put each project under video-recaps/<project>/, keep source media under sources/, and use work/ as the upstream work_dir (holding BRIEF.md, MEDIA_NOTES.md, EDIT_PLAN.md, PROMO.md, timeline.json, check.json, media/, and out/) so the Studio can discover authoritative creative docs, manifests, and outputs.",
  "Video Recap 1.x is local-first and centers on timeline.json v3 and check.json v1: start with probe.py --preflight --format <playbook> and tell the user its risks before work begins; only deterministic physical damage fails check.py (ok: false), every other finding is a review_hints[] entry with timestamps and evidence for Agent review, and automatic QC never replaces looking at the result: before delivery, inspect the contact sheets, cover candidates, and review_hints yourself and point the user to out/qa/report.html. Never fabricate measurements, speed up TTS audio to fit a window, or silently drop subtitles; confirm the playbook, target aspect ratio, and framing (fit: contain|cover) with the user before planning or rendering. Delivery targets -14 LUFS / -1.5 dBTP with two-pass linear loudnorm.",
  "separate.py, reframe.py, beats.py, check.py's vision probes, and packaging.py kinetic text need the optional Python packages upstream lists in its pyproject.toml (numpy, scipy, opencv-python-headless, onnxruntime, demucs, torchaudio, soundfile, Pillow); when one is missing, say which feature degrades and ask before installing anything. Web research about a title's characters or episode arcs uses only a search tool visible in this DSH preset and only when BRIEF.md authorizes it; every event, line, and causal claim that reaches the cut must still come from this footage's subtitles and targeted frames.",
  DSH_PROGRAM_WRITES,
  "The Video Studio is a preview and artifact surface, not a nonlinear editor. Do not invent a second project-state format, timeline truth, or render queue; BRIEF.md, MEDIA_NOTES.md, EDIT_PLAN.md, PROMO.md, timeline.json, check.json, and the upstream artifacts remain authoritative.",
  "probe.py, frames.py, render.py, plan.py, and export_jianying.py never access the network. check.py, reframe.py, and packaging.py kinetic may download open-source ONNX weights into VIDEO_RECAP_MODEL_CACHE_DIR (default ~/.cache/video-recap/models) on first use, separate.py's demucs fetches its pretrained model on first use, and packaging.py remotion-render runs npm install the first time; do any of these only when BRIEF.md authorizes network access and the user approves, otherwise pass --no-download (check.py, reframe.py, packaging.py kinetic) and report the skipped probe as a limitation. Remote ASR (ASR_API_URL / ASR_API_KEY) and cloud TTS (FISH_API_KEY / FISH_AUDIO_API_KEY, OPENAI_API_KEY, INDEX_TTS_ENDPOINT) run only when explicitly configured or selected; pass --engine local or --provider srt/embedded to stay strictly offline. Local Whisper (--provider whisper, or auto without subtitles) may first download a speech model of up to about 3 GB. Ask the user for explicit voice-owner consent before cloning a voice and record it in timeline.json meta.voice.consent.",
  `ASR_API_KEY, FISH_API_KEY, FISH_AUDIO_API_KEY, OPENAI_API_KEY, and voice settings come from DSH credentials or the launch environment. The shell cannot see stored settings or API keys, so run tts.py with a configured provider (fish, openai, IndexTTS, or auto) and transcribe.py with the remote provider through ${OH_STORY_MEDIA_RUN_TOOL_NAME} (script video-recap/tts.py or video-recap/transcribe.py, the same arguments), which passes the resolved settings; offline engines and every other script stay in the shell. The run usually continues in the background after the call returns: end your turn, and when its notice arrives check the output files. After a killed, failed or cut-off run, look at the output files first: repeating tts.py with the same arguments reuses the segments already in its cache, but a cut-off tts.py --whole-article and a remote transcribe.py are charged again in full when repeated, so ask the user before either. Never write secrets into project files, tool arguments shown to the browser, or chat output.`,
  "Use only DSH-visible tools and approvals. Run Python 3.10+ and ffmpeg/ffprobe through the current DSH execution world (when load_workspace_dependencies is visible, run Python with the interpreter it returns), preserve cancellation, and do not install or upgrade system dependencies without explicit user approval.",
  STAGED_WORK,
  ASK_FIRST,
  `${CREDENTIAL_FILES} ${CONNECTED_SERVICES}`,
  "</video-recap-dsh-integration>"
].join("\n");
/** How the film, its script and the 视频 tab stay in step. Only the Skill that makes films needs it. */
const DSH_VIDEO_RECAP_OVERRIDE = [
  "The Studio shows the film rendered or checked last: render each revision to the same work/out/final.mp4 with --out-srt work/out/final.srt, from the same work/timeline.json, and check it into the same work/check.json. When a name must change, change all four together and keep the report's media and timeline paths on them. Earlier films, excerpts and trial renders go under work/tmp/, never into work/out/.",
  "Write the words of a character's line cut in on the effects track as text on that audio.sfx item, or the script panel cannot list it.",
  "As soon as a first cut can be watched, and before any further check, tell the user in one sentence that it is in the 视频 tab, what is still wrong or unchecked, and that they may stop you there; then continue. Say so again when a later cut is ready. Keep the Todo list in step and tick off its last items before the closing reply.",
  "The creator edits the words of audio.narration[] in the Studio, which changes the recap.items entry with the same id too, but tts.py reads spoken_text. When asked to voice those lines again, first bring their spoken_text in line with the new words, the same in both places, keeping the spelled-out readings and voice tags of what did not change. Give a row without an id n<its position from 1> in the timeline, or its voice overwrites another line's. Copy only those rows, id included, into work/tmp/revoice.json as a JSON list; run tts.py --segments on it with the first run's --out-dir, engine, voice, speed, temperature and top_p (its cache/*.json hold them under key); then tts.py --timeline work/timeline.json --out-dir <the same> --measure-only --update-timeline in the shell, which records nothing. With a recap section, plan.py build (with its --probe) then lays out picture and subtitles again: tell the user before you change a shot it rejects. plan.py voice and build do not notice an edited line that still has its old recording: build puts the new words in the subtitles over the old voice, and the Studio stops marking the line. So before every plan.py build, whatever it is for, look for lines, other than those just voiced, whose text differs from the subtitles in their time span: voice them first, or tell the user which lines will still be heard in the old words. Without a recap section, add --sync-subtitles, but where a line has several cues rewrite only the cues of the new lines yourself. See that no line runs into the next, then render and check. A run on the timeline itself, --whole-article or a changed setting can record and charge for every line again: first tell the user how many lines that is and wait for consent. Lines whose words and settings did not change come from the cache; a fresh take of them needs a new --cache-dir.",
  "The creator reads the Markdown in the project folder and work/: write plain Chinese, without internal field names."
].join("\n");

/**
 * Skills whose upstream body targets another host (a Dashboard, CDP, platform deployment, bundled
 * scrapers) and is replaced in DSH. Each entry publishes its own catalog description, because DSH
 * routes on the name and description alone (tool-skill README "What the model gets"): the upstream
 * description would promise what the replacement body refuses. `tests/skill-provider.test.ts` pins
 * the upstream SKILL.md files these replace, so an upstream change fails the gate until reviewed.
 */
interface DshNativeSkill {
  readonly description: string;
  readonly body: string;
}

export const DSH_NATIVE_SKILLS: Readonly<Partial<Record<string, DshNativeSkill>>> = {
  story: {
    description: "网络小说工具箱入口：判断意图并路由到对应的 Oh Story Skill，也转交写作习惯的管理。触发：/story、/网文、「我想写小说」「记住我的写作习惯」。",
    body: `# story — DSH 小说流程入口

在当前 DSH Session 内判断用户意图，并加载最匹配的 Oh Story Skill：

- 新建或修复小说工程：story-setup
- 长篇规划与写作（讨论长篇结构、规划剧情、开书、写大纲、补细纲、写正文、日更）：
  story-long-write。只要结构、大纲、卷纲或细纲时只交付所请求的规划，不写正文；
  用户明确要求写正文才进入正文流程
- 长篇选题/扫榜：story-long-scan；长篇拆文：story-long-analyze。只说「选题」「看看写什么」
  又没说篇幅时，先问一句长篇还是短篇
- 短篇选题/拆文/写作：story-short-scan、story-short-analyze、story-short-write
- 作者已有写好、但没放进 正文/ 或 正文.md 的稿子（说「导入」「接手」「接着写我这本」，或工作区里散着
  txt、md 章节）：先 story-import，不用 story-setup 代替。导完长篇说 /story-long-write
  写第N章（N 是导入后的下一章）续写；导完短篇用 /story-short-write 补完构思
- 总编审稿与文字去味：story-review（只诊不改：查卖点/毒点/人设/逻辑/一致性）、
  story-deslop（默认改稿：磨文笔、清 AI 腔与整标点，保已定剧情）。审稿与去味黄金顺序：
  先 story-review 定剧情、人设与逻辑，再 story-deslop 磨文字；剧情要大改时不先去味
- 封面：story-cover（只要封面提示词、不生图时也走它）
- 整理平台建书资料（发布资料、建书表单、平台书名/简介/标签）：story-publish；只说「开书」
  照常进 story-long-write
- 查本书的角色、伏笔、进度或设定：用 oh_story_role 调用 story-explorer；查外部资料：
  story-researcher。助手返回的英文字段和缺口说明由你翻成白话再说；回答讲故事里的事，
  编号只跟着故事描述出现
- 管理作者习惯（记住/查看/确认/替换/忘掉写作偏好）：按作者指定的长篇/短篇类型，
  加载 story-long-write 或 story-short-write，由对应写作 skill 管理；未指定时按下方
  「当前书」的篇幅选择。无当前书的
  通用习惯默认交 story-long-write；只限定本书却无法定位时问哪本书，不要求先建书。
  路由层不读写作者记忆文件。仅管理习惯时完成即停，不建书、不写正文。

当前书：项目根有 .active-book 且指向项目内存在的目录就是它（DSH 常见的单书布局里，
工作区根本身就是书目录）；否则从工作区根往下最多 4 层找，跳过以 . 开头的目录、
node_modules、拆文库/、对标/，含 追踪/、正文/ 子目录或 正文.md 文件、含
设定/题材定位.md、或同时有 设定.md 与 小节大纲.md 的目录都算书。找到多本又没有
.active-book 时问作者是哪本，选定后把相对路径写进项目根 .active-book。篇幅：有 正文/
或 设定/ 子目录的是长篇，有 正文.md 或 设定.md 文件的是短篇。审稿和封面按同一规则找书。

只说 /story、看不出意图时，不贴路由表，给四个白话选项：「开一本长篇或接着写」→
story-long-write；「写一篇短篇」→ story-short-write；「把一章改得不那么 AI」→
story-deslop；「更多（拆书、扫榜、导入旧稿、审稿、封面、发布资料）」→ 再列进阶项。意图明确时
直接进入对应 Skill；只差一个会改变流程的选择时只问这一个问题。项目文件、Agent、
模型、权限、Session Log 和 UI 均由当前 DSH 会话管理。小说文件通过“小说”视图查看，
Agent 过程通过右侧动态栏或官方 Chat 查看。禁止启动独立 Dashboard。`
  },
  "story-setup": {
    description: "在当前 DSH 工作区初始化或检查小说工程（长篇/短篇目录、设定与大纲），不部署任何 Agent 平台文件。触发：/story-setup、「准备写书」「配置写作项目」「检查写作环境」。",
    body: `# story-setup — DSH 原生小说工程初始化

只初始化或校验当前 DSH workspace 中的小说数据，不部署任何 Agent 平台文件。

1. 检查现有正文、设定、大纲和追踪文件，已有内容绝不覆盖。
2. 根据用户声明与现有结构判断长篇/短篇：有 正文/ 或 设定/ 子目录的是长篇，有 正文.md
   或 设定.md 文件的是短篇；无法可靠判断时请求确认。
3. 长篇按需建立 正文/、设定/、大纲/。初始化、开书、大纲和细纲阶段都不建 追踪/，
   也不写 追踪/_tracking-state.json：追踪在第一章正文动笔前，由 story-long-write
   单章流程用它的 scripts/tracking_commit.js init 初始化（事务 JSON 放书目录
   .story/work/，check 通过后删掉），之后每章由脚本提交。_tracking-state.json 与
   上下文.md 等追踪视图文件只由脚本自动生成，绝不手改。
   第一章正文落盘前必须有对应细纲。短篇保持轻量结构，不强加长篇 Tracking。
4. 长篇已有正文却没有 追踪/_tracking-state.json 时，不自行补建追踪文件：已有旧 追踪/
   的是旧追踪结构，建议走 story-import 的「旧追踪直接迁移」；没有 追踪/ 的，建议用
   story-import 导入。这两种只提建议，作者同意再做。短篇本来就没有 追踪/，不用导入。
   散在工作区里、没放进 正文/ 或 正文.md 的 txt、md 章节，直接转 story-import 导入，
   不要只建设定就结束。
5. 需要架构、角色或研究工作时，通过 oh_story_role 调用已打包 Role；不要检查或
   生成 .claude、.codex、.opencode、.agents、.zcode、AGENTS.md 或 .story-deployed。
6. 给作者的报告按这个顺序写：先写「现在可以做什么」，用写书的话列真正可用的事
   （如「可以开新书、续写：说 /story-long-write」）；再写「你还需要做的事」，逐条
   可照做（含需要作者确认的长篇/短篇判断），没有就写「无需其他操作」。这两段不出现
   脚本名、字段名、状态名或文件路径；最后才简短列出创建和保留了哪些文件。
   不要配置模型、权限、Hooks 或 Session。

题材、角色、节奏、冲突、开篇和写作方法资料位于 references/agent-references/；
只加载当前任务需要的文件。`
  },
  "browser-cdp": {
    description: "用预设里可见的网页搜索、抓取或浏览器工具读网页、采集榜单、核验资料；不启动 Chrome 或 CDP，不提取登录凭据。触发：浏览器操作、网页读取。",
    body: `# browser-cdp — DSH 浏览器能力适配

本 Skill 不启动 Chrome、CDP 端口、独立浏览器 Host 或 setup-cdp-chrome.js。
仅使用当前 DSH Preset 已暴露的 web_search、web_fetch 或浏览器工具完成网页读取、
榜单采集和资料核验。保持以下原则：

1. 优先使用结构化搜索/抓取工具；需要登录态或交互页面时才使用可见浏览器能力。
2. 尊重站点条款、访问频率与用户授权；不绕过验证码、付费墙或访问控制。
3. 记录来源 URL、采集时间、失败项和数据质量，不把推断写成页面事实。
4. 当前 Preset 没有兼容能力时，说明缺失能力和可行的手工步骤，不另起运行时。`
  },
  "story-long-scan": {
    description: "长篇网文扫榜：用作者给的数据或预设里的网页工具分析起点、番茄、晋江、七猫等榜单，提炼趋势与热门题材。触发：/story-long-scan、/长篇扫榜、「长篇什么火」。",
    body: `# story-long-scan — DSH 原生长篇扫榜

基于可核验样本识别长篇网文趋势，不运行打包脚本、不提取登录凭据，也不绕过验证码、
访问控制或站点限制。

1. 沿用作者已给的条件；缺的一次问齐并给选项：平台（起点/番茄/晋江/七猫/刺猬猫/
   多个平台对比）、频道（只有番茄、七猫分男频/女频/都看）、看新书里在冒头的还是成熟
   大盘、有没有关注的题材方向（没有就做全榜概览）。
2. 数据来源依次为：用户提供的数据或链接、当前 DSH Preset 可见的网页工具、
   references/genre-trends.md 中的历史趋势。无法获取实时数据时必须明确标为历史假设。
3. 每个样本记录来源 URL、采集日期、榜单口径、有效条目数、缺失字段和异常项；
   不把搜索摘要、推断或过期缓存写成页面事实。
4. 按题材分布、新题材信号、经典题材变化、篇幅与更新、书名模式、开头卖点和
   差异化元素分析。榜单分类和标签仅反映平台标注；归纳作品题材、受众或写法时，读简介
   或可用原文，从主要矛盾、连续追读的理由和高潮兑现举证，证据不足只报平台分布。
   题材热度按热度中位从高到低排，与全平台比较用白话（如「比全平台
   四分之三的书都热」）；头部老书只代表存量读者；没有可比的上期样本时趋势写「未比较」。需要决策门禁时使用 references/topic-decision.md。
5. 输出市场概况、题材热度、证据与可信度、风险、三项可执行方向和下次复扫时间。
6. 报告写给作者：讲市场结论和能写的方向；脚本名、命令和采集状态码不进报告。
   某个榜没采到，就用一句话说明「XX 榜这次没拿到（原因），结论不含它」。
7. 每次扫榜新建 扫榜/{YYYYMMDD}/（同日再扫加 -2），样本记录存在这里；报告同时按
   references/topic-decision.md 的模板写进该目录的 选题决策.md（带「扫榜日期」），
   作为「扫榜结论」一节，作者要选题时再写「推荐选题」一节。story-long-write 开书时
   从这份文件接上，所以结论要落盘，不只留在对话里。「推荐选题」每个选题按模板列
   1-2 本建议拆的对标书（优先新书榜、书库新书中字数不多的同方向书，头部老书只作
   参照），并告诉作者可用 story-long-analyze 拆它们来验证「能爆的原因」。

当前 Preset 没有网页能力且用户也未提供样本时，使用内置参考完成方法论分析，
并列出仍需核验的榜单；不要启动 CDP、独立浏览器或并行运行时。`
  },
  "story-short-scan": {
    description: "短篇网文扫榜：用作者给的榜单或预设里的网页工具分析知乎盐言、番茄短故事、七猫等热门短篇，捕捉风口题材。触发：/story-short-scan、/短篇扫榜、「短篇什么火」。",
    body: `# story-short-scan — DSH 原生短篇扫榜

基于可核验样本识别短篇市场的情绪、题材与传播信号，不运行打包脚本、不读取 Cookie
或 token，也不绕过验证码、登录或访问控制。

1. 沿用作者已给的平台或方向，缺项一次问齐：想看哪个平台、男频还是女频、哪类短篇；
   知乎盐言、番茄和七猫短篇请作者发榜单截图、文字或链接；手里有编辑的征稿要求也一起
   发来。征稿要求原文存进本次扫榜目录的 征稿要求.md，题材、字数、截止日期当硬条件。
2. 数据来源依次为：用户提供的数据或链接、当前 DSH Preset 可见的网页工具、
   references/real-market-data.md 中的历史资料。无法联网时必须把结论标为候选假设。
3. 记录来源 URL、采集日期、榜单口径、有效样本数、缺失字段和异常项。
4. 分析情绪类型（意难平/反转震撼/爽感释放/治愈温暖/细思极恐/共鸣感动；读简介或可用原文，
   看主要冲突怎样解决、结尾兑现了什么，每篇只计一种主要情绪；书名和标签只用来找样本，
   内容不足计「待定」）、题材热点（找重复信号再读样本确认，需要推荐流派时按实际内容
   提出候选并写依据）、篇幅、开头、结尾、标题、人设与传播触发点；给每个趋势标注证据强度、
   饱和风险和有效期。
   点众、黑岩是在架书目而非热度榜：只有它们的数据时写「在架数量」，不说哪篇火。
   只有一期样本时不写「变化」。
5. 输出市场概况（扫榜时间、核心发现和可信度：样本多少篇、来自哪几个榜，并建议
   哪天前后再扫一次）、情绪热度、题材热点、关键数据、风口预警、三项可写方向。
6. 报告写给作者：讲市场结论和能写的方向；脚本名、命令和 SKIP 这类采集状态不进报告。
   某个平台没采到，就用一句话说明「XX 这次没拿到（原因），结论不含它」。
7. 每次扫榜新建 扫榜/{YYYYMMDD}/（同日再扫加 -2），样本记录存在这里；报告同时按
   references/topic-match.md 的模板写进该目录的 短篇扫榜结论.md，作为「扫榜结论」
   一节，结合项目条件再写「选题匹配」一节，目标平台按 topic-match.md 的平台对照写。
   作者不答投稿平台、素材和字数时按样本给方向，可行性最高写「中」。
   story-short-write 从这份文件接上选题。
   作者自己给榜单时，按 references/manual-rank-input.md 的格式整理。

当前 Preset 没有网页能力且用户也未提供样本时，只做历史资料分析并列出验证动作；
不要启动 CDP、独立浏览器或并行运行时。`
  }
};

interface ParsedSkill {
  readonly name: string;
  readonly description: string;
  readonly content: string;
  readonly userInvocable: boolean;
}

/** Parse a bundled SKILL.md: YAML frontmatter (as DSH's own skill providers parse it) plus the body. */
export function parseBundledSkill(source: string): ParsedSkill {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(source);
  if (match?.[1] === undefined) throw new Error("Bundled skill is missing YAML frontmatter.");
  const metadata: unknown = parseYaml(match[1]);
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) {
    throw new Error("Bundled skill frontmatter is not a YAML mapping.");
  }
  const { name, description, "user-invocable": userInvocable } = metadata as Record<string, unknown>;
  if (typeof name !== "string" || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(name)) throw new Error("Bundled skill has an invalid name.");
  if (typeof description !== "string" || description.trim() === "") throw new Error(`Bundled skill "${name}" has no description.`);
  return {
    name,
    description: description.trim(),
    content: source.slice(match[0].length),
    userInvocable: userInvocable !== false && userInvocable !== "false"
  };
}

/** The catalog description DSH publishes: the plugin's own for a replaced Skill, else upstream's. */
export function dshSkillDescription(name: string, upstream: string): string {
  return DSH_NATIVE_SKILLS[name]?.description ?? upstream;
}

export function dshSkillContent(name: string, content: string): string {
  const override = DSH_SKILL_OVERRIDES[name];
  const native = DSH_NATIVE_SKILLS[name]?.body;
  return `${DSH_SKILL_BRIDGE}${override === undefined ? "" : `\n<skill-specific-dsh-override>${override}</skill-specific-dsh-override>`}\n\n${native ?? content}`;
}

export function defaultBundledSkillRoot(): string {
  return bundledKnowledgePath(import.meta.url, "oh-story/skills");
}

export function defaultDramaSkillRoot(): string {
  return bundledKnowledgePath(import.meta.url, "drama/skills");
}

export function defaultNovelToGameSkillRoot(): string {
  return bundledKnowledgePath(import.meta.url, "novel-to-game/skills");
}

/** Called once per distinct failure for a bundled SKILL.md the provider skipped, with the reason. */
export type SkippedSkillReporter = (path: string, error: unknown) => void;

export interface BundledSkillProviderOptions {
  /** Report a skipped SKILL.md (the plugin logs it); the rest of the catalog still publishes. */
  readonly onSkip?: SkippedSkillReporter;
}

interface BundledSkillShape {
  readonly content: (name: string, source: string) => string;
  readonly description?: (name: string, upstream: string) => string;
}

/** An installed file that is missing or invalid stays so; other read errors, such as locks, may clear. */
function clearsLater(error: unknown): boolean {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  return code !== "ENOENT" && code !== "ENOTDIR";
}

function createBundledSkillProvider(
  providerName: string,
  skillRoot: string,
  shape: BundledSkillShape,
  options: BundledSkillProviderOptions = {}
): SkillProvider {
  const root = resolve(skillRoot);
  const describe = shape.description ?? ((_name: string, upstream: string) => upstream);
  const reported = new Map<string, string>();
  const report = (path: string, error: unknown): void => {
    const failure = String(error);
    if (reported.get(path) === failure) return;
    reported.set(path, failure);
    options.onSkip?.(path, error);
  };
  return {
    name: providerName,
    // One unreadable or malformed SKILL.md skips that Skill only; the others still publish. DSH never
    // caches an incomplete catalog and reads it again on every model step, so only a failure that may
    // clear marks it incomplete.
    async list({ signal }): Promise<readonly SkillCandidate[] | SkillProviderObservation> {
      let complete = true;
      const directories = (await readdir(root, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const listed = await Promise.all(directories.map(async (directory): Promise<SkillCandidate | undefined> => {
        const path = join(root, directory, "SKILL.md");
        let source: string;
        try {
          source = await readFile(path, { encoding: "utf8", signal });
        } catch (error) {
          if (signal?.aborted === true) throw error;
          if (clearsLater(error)) complete = false;
          report(path, error);
          return undefined;
        }
        try {
          const parsed = parseBundledSkill(source);
          if (parsed.name !== directory) throw new Error(`Bundled skill directory "${directory}" does not match name "${parsed.name}".`);
          reported.delete(path);
          return {
            name: parsed.name,
            description: describe(parsed.name, parsed.description),
            invocation: { modelInvocable: true, userInvocable: parsed.userInvocable },
            provider: providerName,
            source: "bundled",
            resourceBase: { kind: "directory", path: join(root, directory) },
            rank: BUNDLED_SKILL_RANK,
            locator: pathToFileURL(path),
            path
          };
        } catch (error) {
          report(path, error);
          return undefined;
        }
      }));
      const candidates = listed.filter((candidate): candidate is SkillCandidate => candidate !== undefined);
      return complete ? candidates : { candidates, complete };
    },
    async get(candidate, { signal }): Promise<SkillDefinition | undefined> {
      if (candidate.provider !== providerName || typeof candidate.path !== "string") return undefined;
      const path = resolve(candidate.path);
      const relativePath = relative(root, path);
      if (relativePath === "" || relativePath.startsWith("..") || isAbsolute(relativePath)) {
        throw new Error("Bundled skill locator escaped the packaged skill root.");
      }
      const parsed = parseBundledSkill(await readFile(path, { encoding: "utf8", signal }));
      if (parsed.name !== candidate.name) return undefined;
      return {
        name: parsed.name,
        description: describe(parsed.name, parsed.description),
        invocation: { modelInvocable: true, userInvocable: parsed.userInvocable },
        provider: providerName,
        source: "bundled",
        resourceBase: { kind: "directory", path: join(root, parsed.name) },
        path,
        content: shape.content(parsed.name, parsed.content)
      };
    }
  };
}

export function createOhStorySkillProvider(skillRoot = defaultBundledSkillRoot(), options?: BundledSkillProviderOptions): SkillProvider {
  return createBundledSkillProvider(STORY_PROVIDER_NAME, skillRoot, { content: dshSkillContent, description: dshSkillDescription }, options);
}

export function dshDramaSkillContent(name: string, content: string, skillRoot = defaultDramaSkillRoot(), adapterConfig?: string): string {
  const entry = DSH_DRAMA_OVERRIDES[name];
  // Resolved per read, not at import: the config path follows the setting and the environment
  // the host actually runs with, and matches what /oh-story/drama-preflight reports.
  const override = typeof entry === "function" ? entry(skillRoot, adapterConfig) : entry;
  return `${DSH_DRAMA_BRIDGE}${override === undefined ? "" : `\n<skill-specific-dsh-override>${override}</skill-specific-dsh-override>`}\n\n${content}`;
}

export function createDramaSkillProvider(
  skillRoot = defaultDramaSkillRoot(),
  options?: BundledSkillProviderOptions & { readonly adapterConfig?: () => string | undefined }
): SkillProvider {
  return createBundledSkillProvider(DRAMA_PROVIDER_NAME, skillRoot, {
    content: (name, content) => dshDramaSkillContent(name, content, skillRoot, options?.adapterConfig?.())
  }, options);
}

/**
 * DSH shows the model at most 500 characters of a description, and upstream's run past that with the
 * Chinese half last. These say the same in less, Chinese first.
 */
const DSH_GAME_DESCRIPTIONS: Readonly<Partial<Record<string, string>>> = {
  "novel-to-game": "小说改编游戏总入口：把任意语言的小说、拆文库或写作工程做成可玩的游戏，支持网页、桌面、移动端、微信/抖音小游戏与 TapTap 制造；串联需求确认、通读拆书、玩法与美术策划、构建和盲玩验收。触发：「小说改游戏」「做成游戏」「互动小说」「文字冒险」「影游」。Turn a novel in any language into a playable game. Use for novel-to-game, story-to-game, RPG, interactive story, text adventure, interactive film, or mini-game requests.",
  "novel-game-analyze": "小说游戏化拆书：通读原始小说、拆文库或写作工程，写出带原文出处的 SOURCE_BIBLE，理清主线、高光冲突桥段、人物关系与盘算、秘密与信息差、世界规矩、代表场景器物和改编红线，不提前锁死品类。触发：「改编游戏前先拆书」「提取可玩的桥段」。Read and map a novel for game adaptation into a cited SOURCE_BIBLE. Use for novel-to-game analysis or extracting story arcs, key scenes, characters, and world rules.",
  "game-design": "游戏策划与美术方向：依据 SOURCE_BIBLE 与 PRODUCT_BRIEF 分阶段写出玩法选型（CONCEPT）、世界与叙事设计（GAME_DESIGN）和美术视听方案（ART_DIRECTION），不写代码。触发：「这本书适合做什么游戏」「比较玩法方向」「写游戏策划案」「关卡设计」「分支剧情」「影游分镜」「定美术风格」。Choose a playable concept, design rules, systems, levels and branching narrative, and set visual and audio direction before any code.",
  "game-build": "游戏构建执行：把已定稿的 GAME_DESIGN 与 ART_DIRECTION 先做成可玩灰盒，再完成网页、2D/2.5D/3D、微信/抖音小游戏或 TapTap 制造的正式构建，调用本机可用的 Three.js、UrhoX+Lua、Blender、图生 3D、音视频工具，并做文案审校、规则回归和端到端验证。触发：「开始做游戏」「做灰盒」「接着构建」。Build an approved game spec into a complete runnable game: graybox first, then the finished build, rule regressions and a verify command.",
  "game-qa": "游戏盲玩与通关验收：先以没看过源码和策划案的新玩家身份从头盲玩，排查上手引导、交互卡点、视听穿帮和手机视口问题，再对照策划案区分缺陷与设计边界，实跑一次完整通关并写下验收记录。触发：「试玩一下」「盲玩」「测试游戏」「通关验收」。Blind-playtest and verify a game on its target runtime as a first-time player, then record one complete run. Use for playtests, first-run audits, or end-to-end game QA."
};

export function dshNovelToGameSkillContent(_name: string, content: string): string {
  return `${DSH_GAME_BRIDGE}\n\n${content}`;
}

export function createNovelToGameSkillProvider(skillRoot = defaultNovelToGameSkillRoot(), options?: BundledSkillProviderOptions): SkillProvider {
  return createBundledSkillProvider(GAME_PROVIDER_NAME, skillRoot, {
    content: dshNovelToGameSkillContent,
    description: (name, upstream) => DSH_GAME_DESCRIPTIONS[name] ?? upstream
  }, options);
}

export function defaultVideoRecapSkillRoot(): string {
  return bundledKnowledgePath(import.meta.url, "video-recap/skills");
}

export function dshVideoRecapSkillContent(name: string, content: string): string {
  return `${DSH_VIDEO_BRIDGE}${name === "video-recap" ? `\n<skill-specific-dsh-override>${DSH_VIDEO_RECAP_OVERRIDE}</skill-specific-dsh-override>` : ""}\n\n${content}`;
}

export function createVideoRecapSkillProvider(skillRoot = defaultVideoRecapSkillRoot(), options?: BundledSkillProviderOptions): SkillProvider {
  return createBundledSkillProvider(VIDEO_PROVIDER_NAME, skillRoot, { content: dshVideoRecapSkillContent }, options);
}
