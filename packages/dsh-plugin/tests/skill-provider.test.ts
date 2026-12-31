import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { renderSkillContent } from "@deepseek-ai/dsh-skill";
import { describe, expect, it } from "vitest";
import { en, zh } from "../src/client/locales/index.js";
import { SHORT_STORY_FILES, STORY_DIRECTORIES } from "../src/creative-paths.js";
import { DRAMA_EDIT_RULES, DRAMA_PRODUCE_RULES } from "../src/drama-generation-rules.js";
import {
  createDramaSkillProvider,
  createNovelToGameSkillProvider,
  createOhStorySkillProvider,
  createVideoRecapSkillProvider,
  DSH_NATIVE_SKILLS,
  parseBundledSkill
} from "../src/skill-provider.js";
import { markdownSection, REVIEWED_GAME_DESCRIPTIONS, REVIEWED_NATIVE_SKILLS, REVIEWED_UPSTREAM_SECTIONS, reviewedUpstreamProblems, sha256 } from "./support/reviewed-upstream.js";

const skillRoot = resolve(import.meta.dirname, "../../knowledge/oh-story/skills");
const dramaRoot = resolve(import.meta.dirname, "../../knowledge/drama/skills");
const gameRoot = resolve(import.meta.dirname, "../../knowledge/novel-to-game/skills");
const videoRoot = resolve(import.meta.dirname, "../../knowledge/video-recap/skills");

type BundledProvider = ReturnType<typeof createOhStorySkillProvider>;

async function publishedSkills(provider: BundledProvider): Promise<ReadonlyMap<string, string>> {
  const listed = await provider.list({});
  if (!Array.isArray(listed)) throw new Error("Expected a complete bundled catalog.");
  return new Map(await Promise.all(listed.map(async (candidate) =>
    [candidate.name, (await provider.get(candidate, {}))?.content ?? ""] as const)));
}

describe("rules the plugin adds where the pinned Skills leave a gap", () => {
  it("names a control as both languages of the interface show it", async () => {
    const shown = new Set((Object.keys(zh) as (keyof typeof zh)[]).map((key) => `${zh[key]} = ${en[key]}`));
    for (const [provider, expected] of [
      [createOhStorySkillProvider(skillRoot), ["小说 = Novel"]],
      [createDramaSkillProvider(dramaRoot), ["短剧 = Short drama", "制作 = Production", "画布 = Canvas", "制作详情 = Production details"]],
      [createNovelToGameSkillProvider(gameRoot), ["游戏 = Game", "文稿 = Documents"]],
      [createVideoRecapSkillProvider(videoRoot), ["视频 = Video", "制作详情 = Production details"]]
    ] as const) {
      expect(expected.filter((pair) => !shown.has(pair))).toEqual([]);
      const rule = `The user's DSH shows the workbench in Chinese or in English: ${expected.join(", ")}. Name controls in the user's language, and give both names when unsure`;
      for (const [name, content] of await publishedSkills(provider)) expect(content, name).toContain(rule);
    }
    const inPlace = [...`${DRAMA_PRODUCE_RULES}${DRAMA_EDIT_RULES}`.matchAll(/「([^「」/]+) \/ ([^「」]+)」/gu)].map((match) => `${match[1]!} = ${match[2]!}`);
    expect(inPlace).toEqual(["短剧 = Short drama", "等你回复 = Waiting for your reply", "制作详情 = Production details", "成片 = Final cut", "合成成片 = Assemble final cut"]);
    expect(inPlace.filter((pair) => !shown.has(pair))).toEqual([]);
  });

  it("asks every Skill for a plain line before a long step, and for work in parts", async () => {
    for (const provider of [createOhStorySkillProvider(skillRoot), createDramaSkillProvider(dramaRoot), createNovelToGameSkillProvider(gameRoot), createVideoRecapSkillProvider(videoRoot)]) {
      for (const [name, content] of await publishedSkills(provider)) {
        expect(content, name).toContain("Before each long step, say in one plain line, in the user's language and without file or script names, what you do next.");
        expect(content, name).toContain("Hand over the quick parts of a request first; save long work part by part");
      }
    }
  });

  it("keeps quoted story text readable in chat", async () => {
    for (const provider of [createOhStorySkillProvider(skillRoot), createDramaSkillProvider(dramaRoot)]) {
      for (const [name, content] of await publishedSkills(provider)) {
        expect(content, name).toContain("When you quote story text in chat, leave a blank line between paragraphs");
      }
    }
  });

  it("has new prose compared with its sources before it is handed over, and only finished prose saved", async () => {
    const skills = await publishedSkills(createOhStorySkillProvider(skillRoot));
    for (const name of ["story-long-write", "story-short-write"]) {
      for (const rule of [
        "even one passage, open the settings and earlier lines it touches and compare world rules, kinship terms, ages and dates, places, objects, who knows what, and early spoilers",
        "Claim only checks you really made.",
        "never recite them in the prose; explain a fact to the reader once",
        "正文 gets finished story text only, never notes, drafts or leftover tool text"
      ]) expect(skills.get(name), name).toContain(rule);
    }
    const short = skills.get("story-short-write");
    expect(short).toContain("Every new story, also a second one in a Session, waits after Phase 2 for the author's go-ahead, unless they said to write straight through.");
    expect(short).toContain("In 小节大纲.md, explain each stage label (免费升级 …) in brackets.");
    // The label is upstream's own.
    await expect(readFile(resolve(skillRoot, "story-short-write/references/short-plan.md"), "utf8")).resolves.toContain("`免费升级`");
  });

  it("takes over a manuscript through story-import, keeps the author's names, and says what the 小说 view lists", async () => {
    const skills = await publishedSkills(createOhStorySkillProvider(skillRoot));
    expect(skills.get("story")).toMatch(/作者已有写好、但没放进 正文\/ 或 正文\.md 的稿子[^；]*先 story-import，不用 story-setup 代替/u);
    // Only loose chapters go straight to an import, which builds a second project; a book in place is asked about.
    const setup = skills.get("story-setup")!.replace(/\n +/gu, "");
    expect(setup).toContain("没有 追踪/ 的，建议用story-import 导入。这两种只提建议，作者同意再做。短篇本来就没有 追踪/，不用导入。");
    expect(setup.match(/[^。]*直接转 story-import[^。]*。/gu)).toEqual(["散在工作区里、没放进 正文/ 或 正文.md 的 txt、md 章节，直接转 story-import 导入，不要只建设定就结束。"]);
    for (const name of ["story-import", "story-long-write"]) {
      expect(skills.get(name), name).toContain("Keep the author's chapter titles and headings; ask before renaming existing chapter files.");
    }
    expect(skills.get("story-import")).toContain("Separate chapter files (第一章 …) are a serial: whatever their length, import them as 长篇, one file per chapter, unless the author says otherwise");
    // Upstream takes anything under 20000 characters for a short story, chapters or not.
    await expect(readFile(resolve(skillRoot, "story-import/SKILL.md"), "utf8")).resolves.toContain("`<20000` 字无论是否分章");
    expect(skills.get("story-import")).toContain("Leave the author's own files unchanged, and tell the author that the 小说 view shows the copies in 正文/ (正文.md for a short story), that a long book's copies are listed as 第001章, 第002章 … while titles and headings stay as written");
    await expect(readFile(resolve(skillRoot, "story-import/references/structure-mapping-long.md"), "utf8")).resolves.toContain("`正文/第{三位补零}章_{章名}.md`");
    for (const [name, content] of skills) {
      const listed = /The 小说 view lists only (.+?) in the workspace root or a book folder, and a short story's ([^ ]+), ([^ ]+) and ([^ ]+\.md), plus 发布资料-\*\.md\. New chapters belong at 正文\/第NNN章_标题\.md\. .*never read plugin code to find this out\./u.exec(content);
      expect(listed, name).not.toBeNull();
      expect(listed![1]!.split(/, | and /u).map((folder) => folder.replace("/", "")).sort()).toEqual([...STORY_DIRECTORIES].sort());
      expect(listed!.slice(2)).toEqual([...SHORT_STORY_FILES]);
    }
  });

  it("compares short-drama documents, follows a changed fact through them, and starts where the 短剧 tab looks", async () => {
    const skills = await publishedSkills(createDramaSkillProvider(dramaRoot));
    for (const [name, content] of skills) {
      for (const rule of [
        "compare facts, ages, forms of address, times, props and clues that later scenes need. Claim only checks you really made; name professional facts you could not verify.",
        "After a plot or fact change, search the outline and other episodes for the old version and list the outdated files, exports included."
      ]) expect(content, name).toContain(rule);
    }
    expect(skills.get("short-drama")).toContain("In an empty workspace run project_tool.py init . so that the 短剧 tab shows the project.");
  });

  it("keeps DSH's credential files closed", async () => {
    const rule = "Never open or search DSH's credential files (.credentials.yaml, .env), not even for variable names or to see whether a service is connected.";
    expect((await publishedSkills(createOhStorySkillProvider(skillRoot))).get("story-cover")).toContain(rule);
    for (const [name, content] of await publishedSkills(createNovelToGameSkillProvider(gameRoot))) expect(content, name).toContain(rule);
    for (const provider of [createDramaSkillProvider(dramaRoot), createVideoRecapSkillProvider(videoRoot)]) {
      for (const [name, content] of await publishedSkills(provider)) expect(content, name).toContain(`${rule} The user sees that in 制作详情.`);
    }
  });

  it("announces a playable game or a watchable cut first, reads every route, and asks before downloads and windows", async () => {
    const games = await publishedSkills(createNovelToGameSkillProvider(gameRoot));
    const videos = await publishedSkills(createVideoRecapSkillProvider(videoRoot));
    for (const [name, content] of [...games, ...videos]) {
      expect(content, name).toContain("Run test browsers headless. Ask before you start a program that opens a window, and before you download a model or another large file, giving its size.");
    }
    for (const [name, content] of games) {
      expect(content, name).toContain("becomes playable, and before any further check, tell the user in one sentence that they can already play it in the 游戏 tab, what work remains, and that they may stop you there");
      expect(content, name).toContain("follow each route to its ending and read its text in order: position, held objects, clock times and the price of each choice must match what the player did.");
      expect(content, name).toContain("Text shared by several routes may state only what is true on all of them.");
    }
    const recap = videos.get("video-recap");
    expect(recap).toContain("As soon as a first cut can be watched, and before any further check, tell the user in one sentence that it is in the 视频 tab, what is still wrong or unchecked, and that they may stop you there");
    expect(recap).toContain("render each revision to the same work/out/final.mp4");
    for (const [name, content] of videos) {
      expect(content, name).toContain("Local Whisper (--provider whisper, or auto without subtitles) may first download a speech model");
      expect(content, name).not.toContain("srt/embedded/whisper to stay strictly offline");
    }
    // These command-line programs fetch their model themselves, so "local" is not "offline".
    await expect(readFile(resolve(videoRoot, "video-recap/scripts/transcribe.py"), "utf8")).resolves.toContain('("whisper", "faster-whisper", "mlx_whisper")');
  });
});

describe("Oh Story bundled skill provider", () => {
  it("publishes the complete upstream capability catalog with a DSH bridge", async () => {
    const provider = createOhStorySkillProvider(skillRoot);
    const listed = await provider.list({});
    if (!Array.isArray(listed)) throw new Error("Expected a complete bundled catalog.");
    const candidates = listed;
    expect(candidates).toHaveLength(14);
    expect(candidates.map((candidate) => candidate.name)).toContain("story-long-write");
    expect(candidates.every((candidate) => candidate.source === "bundled" && candidate.invocation.modelInvocable)).toBe(true);
    const selected = candidates.find((candidate) => candidate.name === "story-long-write");
    expect(selected).toBeDefined();
    const skill = await provider.get(selected!, {});
    expect(skill?.content).toContain("# story-long-write");
    expect(skill?.content).toContain("oh_story_role");
    expect(skill?.content).toContain("DSH owns the workspace, model, preset, permissions, Session Log");
    for (const platformPath of [".claude/agents", ".codex/agents", ".opencode/agents", ".agents/agents", "invoke_subagent"]) {
      expect(skill?.content).toContain(platformPath);
    }
    expect(skill?.content).toContain("Oh Story Roles are reached only through oh_story_role");
    for (const generic of ["DSH's subagent or subagent_fork tools", "not an Agent tool", "subagent_type, agent_type, agent, or TypeName"]) {
      expect(skill?.content).toContain(generic);
    }
    expect(skill?.content).toContain("While a Role that writes a chapter, outline or Tracking file is running, do not write that file yourself or start another Role on it.");
    expect(skill?.content).toContain("Keep the upstream writing, Tracking, lint, outline, revision, and quality workflows");
    for (const shellRule of [
      "Create and assemble 正文/ chapter files only with the write and edit tools",
      "never through shell redirection, cp, mv, tee, or a script",
      "so that DSH's outline guard, its Tracking reminder, and the 小说 view observe the write",
      "storyctl.js chapter check --fix-punctuation"
    ]) expect(skill?.content).toContain(shellRule);
    await expect(readFile(resolve(skillRoot, "story-long-write/scripts/storyctl.js"), "utf8")).resolves.toContain("'--fix-punctuation'");
    for (const candidate of candidates) {
      const bridged = await provider.get(candidate, {});
      for (const authorRule of [
        "reply in the language the author writes in, and keep progress updates in that language while oh_story_role or any other background helper is running",
        "reply and report in the author's writing terms (book, chapter, outline, settings), never in script, field, or state names",
        "attach a raw error only when something failed",
        "A template block marked <!-- author-report --> is only a format reference: output its text directly, without that marker and without a code fence.",
        "only through story-long-write or story-short-write and that writing Skill's references/author-memory.md and scripts/author_memory_commit.js; never keep it in a host or DSH memory",
        "story-deslop and story-review consume only preferences already supplied by their caller and never query or record author memory themselves",
        "Never edit the bundled Skill files (SKILL.md, references/, scripts/).",
        "When a Skill script fails, stop and show the author the command you ran and its error"
      ]) expect(bridged?.content, candidate.name).toContain(authorRule);
      for (const backgroundRule of [
        "Its result comes later as a message that begins \"Background subagent <name>\"; only a result with kind finished already contains it.",
        "Start independent Roles together in one step and note each name.",
        "tell the author briefly what is running and end your turn",
        "Do not finish the task or sum up findings before every Role you need has reported.",
        "is not a result. Never start the same Role work twice while it may still be running; after a DSH restart, call list_agents first"
      ]) expect(bridged?.content, candidate.name).toContain(backgroundRule);
      // A Role no longer returns its result from the call.
      expect(bridged?.content, candidate.name).not.toMatch(/wait for oh_story_role|one after another/u);
    }
    // Oh Story 0.12.0 folded the 细纲 plot-point table into flow-outline.md.
    const outlineTemplate = await readFile(resolve(skillRoot, "story-long-write/references/flow-outline.md"), "utf8");
    expect(outlineTemplate).toContain("| # | 情节点（谁做了什么） | 作用 |");
    expect(skill?.content.startsWith("---")).toBe(false);
    const setupCandidate = candidates.find((candidate) => candidate.name === "story-setup");
    const setup = await provider.get(setupCandidate!, {});
    expect(setup?.content).toContain("never deploy Claude/OpenCode/Codex/Antigravity/ZCode/OpenClaw/Reasonix files");
    expect(setup?.content).not.toContain("merge-codex-hooks.py");
    expect(setup?.content).toContain("第一章正文落盘前必须有对应细纲");
    expect(setup?.content).toContain("都不建 追踪/");
    expect(setup?.content).toContain("scripts/tracking_commit.js init");
    expect(setup?.content).not.toContain("并准备追踪/_tracking-state.json");
    // Upstream story-setup's install report order: 现在可以做什么 → 你还需要做的事 → 明细.
    const reportOrder = ["「现在可以做什么」", "「你还需要做的事」", "「无需其他操作」", "最后才简短列出创建和保留了哪些文件"]
      .map((phrase) => setup?.content.indexOf(phrase) ?? -1);
    expect(reportOrder.every((index, position) => index >= 0 && (position === 0 || index > reportOrder[position - 1]!))).toBe(true);
    expect(setup?.content).not.toContain("复述创建、保留和待用户确认的文件");
    await expect(readFile(resolve(skillRoot, "story-long-write/scripts/tracking_commit.js"), "utf8")).resolves.toContain("'init'");
    expect(setup?.resourceBase).toEqual({ kind: "directory", path: resolve(skillRoot, "story-setup") });
    for (const reference of ["flow-opening-plan.md", "flow-outline.md", "flow-drafting.md", "long-quality.md", "short-quality.md", "deslop-guide.md"]) {
      await expect(readFile(resolve(skillRoot, "story-setup/references/agent-references", reference), "utf8"))
        .resolves.toMatch(/\S/u);
    }
    const renderedSetup = renderSkillContent(setup!);
    expect(renderedSetup).toContain("<skill_resources>");
    expect(renderedSetup).toContain(`Base directory for this skill: ${resolve(skillRoot, "story-setup")}`);
    const routeCandidate = candidates.find((candidate) => candidate.name === "story");
    const route = await provider.get(routeCandidate!, {});
    expect(route?.content).toContain("The 小说 workspace is an official DSH conversation view");
    expect(routeCandidate?.description).toContain("记住我的写作习惯");
    expect(route?.content).toContain("无当前书的\n  通用习惯默认交 story-long-write");
    expect(route?.content).toContain("路由层不读写作者记忆文件");
    // Oh Story 0.9.0 story/SKILL.md 「书目录判定」: one rule for routing, review and cover.
    for (const phrase of [".active-book", "最多 4 层", "有 正文/\n或 设定/ 子目录的是长篇，有 正文.md 或 设定.md 文件的是短篇"]) {
      expect(route?.content).toContain(phrase);
    }
    expect(route?.content).not.toContain("加载本 skill 的");
    for (const phrase of ["不写正文", "「开一本长篇或接着写」", "「更多（拆书、扫榜、导入旧稿、审稿、封面、发布资料）」"]) {
      expect(route?.content).toContain(phrase);
    }
    expect(route?.content).toContain("审稿与去味黄金顺序");
    expect(route?.content).toContain("say 含标点: every character except whitespace, front matter and the title line (in a .txt, a first line such as 第一章 雨夜)");
    expect(route?.content).toContain("只诊不改");
    expect(route?.content).toContain("默认改稿");
    expect(route?.content).not.toContain("灵感库");
    // Oh Story 0.9.2: listing material has its own Skill; 开书 still routes to long-form writing.
    expect(route?.content).toContain("story-publish；只说「开书」");
    const publish = await provider.get(candidates.find((candidate) => candidate.name === "story-publish")!, {});
    expect(publish?.content).toContain("# story-publish");
    expect(publish?.content).toContain("Never sign in to, fill in, or submit anything on a platform's author backend");
    const cover = await provider.get(candidates.find((candidate) => candidate.name === "story-cover")!, {});
    expect(cover?.content).toContain("offer the upstream prompt-only mode instead of a paid API");
    expect(route?.content).not.toContain("还没部署过");
    expect(route?.content).not.toContain("dashboard-server.mjs");
    const browserCandidate = candidates.find((candidate) => candidate.name === "browser-cdp");
    const browser = await provider.get(browserCandidate!, {});
    expect(browser?.content).not.toContain("setup-cdp-chrome.js 9222");
    for (const name of ["story-long-scan", "story-short-scan"]) {
      const candidate = candidates.find((value) => value.name === name);
      const scan = await provider.get(candidate!, {});
      expect(scan?.content).toContain("当前 DSH Preset 可见的网页工具");
      expect(scan?.content).not.toContain("rank-scraper.js");
      expect(scan?.content).not.toContain("WebFetch");
      expect(scan?.content).not.toContain("Bearer token");
      expect(scan?.content).toContain("报告写给作者");
      expect(scan?.content).toContain("结论不含它");
      expect(scan?.content).toContain("扫榜/{YYYYMMDD}/");
    }
    // Oh Story 0.8.2: scan conclusions hand off to the writing Skills through files.
    const longScan = await provider.get(candidates.find((value) => value.name === "story-long-scan")!, {});
    expect(longScan?.content).toContain("选题决策.md");
    // Oh Story 0.9.0: Phase 1 asks every missing condition at once; 推荐选题 names benchmark books to analyze.
    for (const phrase of ["缺的一次问齐", "看新书里在冒头的还是成熟\n   大盘", "建议拆的对标书", "趋势写「未比较」", "榜单分类和标签仅反映平台标注"]) {
      expect(longScan?.content).toContain(phrase);
    }
    expect((await provider.get(candidates.find((value) => value.name === "story-short-scan")!, {}))?.content).toContain("短篇扫榜结论.md");
    const shortScan = await provider.get(candidates.find((value) => value.name === "story-short-scan")!, {});
    expect(shortScan?.content).toContain("可信度：样本多少篇、来自哪几个榜");
    for (const phrase of ["知乎盐言", "征稿要求.md", "在架数量", "可行性最高写「中」", "读简介或可用原文", "书名和标签只用来找样本"]) {
      expect(shortScan?.content).toContain(phrase);
    }
    for (const name of ["story-long-analyze", "story-import"]) {
      const analysis = await provider.get(candidates.find((value) => value.name === name)!, {});
      for (const rule of [
        "role chapter-extractor",
        "{拆文目录}/_analysis_cache/输入-{批次ID}.md",
        "DSH denies any other write or edit by a chapter-extractor child",
        "manage_analysis_run.js commit",
        "needs Node.js 18+",
        "有限并行 tier: three batches per round, started together in one step, the next round only after all three are committed",
        "When a batch's receipt arrives, commit that batch",
        "A rejected batch keeps its round open.",
        "the state manage_analysis_run.js keeps on disk says which batches are committed, not this conversation; check list_agents before you dispatch a missing batch again",
        "copies this batch's plan fields verbatim",
        "chapter_chars, min_plot_points",
        "the plan's handoff_cache when it is not empty",
        "dispatch only the same batch to a chapter-extractor again with every field above plus the error code"
      ]) expect(analysis?.content).toContain(rule);
    }
    const analyzeScripts = resolve(skillRoot, "story-long-analyze/scripts");
    await expect(readFile(resolve(analyzeScripts, "manage_analysis_run.js"), "utf8")).resolves.toContain("commit");
    // Oh Story 0.13.1+ ships portable Node.js validation and benchmark-recall scripts.
    await expect(readFile(resolve(analyzeScripts, "validate_long_output.js"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(skillRoot, "story-short-analyze/scripts/validate-short-output.js"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(skillRoot, "story-short-write/scripts/recall_short_benchmark.js"), "utf8")).resolves.toMatch(/\S/u);
    // Oh Story 0.13.2: build_writer_prompt.js and build_architect_brief.js require these siblings.
    await expect(readFile(resolve(skillRoot, "story-long-write/scripts/long_write_utils.js"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(skillRoot, "story-long-write/scripts/recall_long_benchmark.js"), "utf8")).resolves.toMatch(/\S/u);
    const importSkill = await provider.get(candidates.find((value) => value.name === "story-import")!, {});
    for (const importRule of [
      "Keep upstream's order: in the long-form structure migration (references/structure-mapping-long.md) Step 2 copies the manuscript into 正文/, Step 10 reverse-builds the 细纲 in batches, and Phase 4 initialises Tracking.",
      "/story-long-write 写第N章",
      "never offer the author Step 4's choice to install a writing environment with /story-setup",
      "build_outline_brief.js, outline_view.js --check --strict, tracking_commit.js init and check, check-outline-contract.js with Node",
      "mirrors the outline gate of upstream proseBlockReason for books with 大纲/ or 追踪/",
      "open an import window before Step 2 copies any chapter: create .story/work/导入中.md in the book directory",
      "delete it right after Phase 4's tracking_commit.js init and check both succeed",
      "only holds while 追踪/_tracking-state.json is absent"
    ]) expect(importSkill?.content).toContain(importRule);
    expect(importSkill?.content).not.toContain("before copying that chapter");
    // The order the override names must still be upstream's (Oh Story 0.8.2 split import into references).
    expect(importSkill?.content).toContain("## Phase 4：追踪初始化（仅长篇）");
    expect(importSkill?.content).toContain("写作环境：");
    const importReferences = resolve(skillRoot, "story-import/references");
    const longMapping = await readFile(resolve(importReferences, "structure-mapping-long.md"), "utf8");
    for (const step of ["2. **正文标准化**", "10. **交接细纲**"]) expect(longMapping).toContain(step);
    const importTracking = await readFile(resolve(importReferences, "import-tracking.md"), "utf8");
    for (const command of ["tracking_commit.js", "init --project", "check --project"]) expect(importTracking).toContain(command);
    const review = await provider.get(candidates.find((value) => value.name === "story-review")!, {});
    for (const reviewRule of [
      "When a review falls back to solo in DSH, the reason is that oh_story_role or DSH's spawn runtime is unavailable in this Session",
      "Start all reviewers in one step and write the verdict only after every one has reported.",
      "stopped, failed, declined the task or ran out of room, start no more reviewers and use upstream's solo fallback",
      "agent tool unavailable -> solo",
      "spawn failed -> solo",
      "Never tell the author that the reviewers are not installed, missing, or outdated, and never tell them to run /story-setup."
    ]) expect(review?.content).toContain(reviewRule);
    // Upstream's solo template (references/solo.md) mentions installing reviewers, which the override above corrects.
    await expect(readFile(resolve(skillRoot, "story-review/references/solo.md"), "utf8")).resolves.toContain("提示装好审稿助手后跑 `/story-review`");
  });

  it("routes author memory to the writing Skills and packages their current resources", async () => {
    const provider = createOhStorySkillProvider(skillRoot);
    const candidates = await provider.list({});
    if (!Array.isArray(candidates)) throw new Error("Expected a complete bundled catalog.");
    for (const name of ["story-long-write", "story-short-write"]) {
      const writing = await provider.get(candidates.find((candidate) => candidate.name === name)!, {});
      for (const rule of [
        "pass that same root as both --workspace and --book-root",
        ".story/作者记忆/书级/",
        "--kind on queries",
        "also covers organizing memories and migrating old 本书： entries"
      ]) expect(writing?.content, name).toContain(rule);
      const protocol = await readFile(resolve(skillRoot, name, "references/author-memory.md"), "utf8");
      expect(writing?.content).toContain("references/author-memory.md");
      expect(protocol).toContain("Author Memory Receipt");
      // Oh Story 0.11.0 migrated author_memory_commit to Node.js (.js).
      expect(protocol).toContain("author_memory_commit.js");
      await expect(stat(resolve(skillRoot, name, "references/author-memory-maintenance.md"))).rejects.toMatchObject({ code: "ENOENT" });
      // Oh Story 0.13.2 shortened story-short-write's wording to 「完即停」.
      expect(writing?.content).toMatch(/完(?:成)?即停/u);
      const memoryScript = await readFile(resolve(skillRoot, name, "scripts/author_memory_commit.js"), "utf8");
      for (const flag of ["--book-root", "--kind", "migrate"]) expect(memoryScript).toContain(flag);
    }
    for (const name of ["story", "story-deslop", "story-review"]) {
      await expect(stat(resolve(skillRoot, name, "scripts/author_memory_commit.js"))).rejects.toMatchObject({ code: "ENOENT" });
      await expect(stat(resolve(skillRoot, name, "references/author-memory.md"))).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("makes the three-layer deslop guide available to Skills and the native writer Role", async () => {
    // Oh Story 0.12.0 consolidated expression.md, narrative-focus.md, and story-logic.md into deslop-guide.md.
    await expect(stat(resolve(skillRoot, "story-long-write/references/deslop-guide.md"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(resolve(skillRoot, "story-short-write/references/deslop-guide.md"))).rejects.toMatchObject({ code: "ENOENT" });
    // Oh Story 0.13.3 decouples story-review from surface deslop; deslop-guide.md and banned-words.md
    // live under story-deslop and agent-references only, while story-review keeps plot/character/consistency rubrics.
    for (const name of ["story-deslop", "story-setup/references/agent-references"]) {
      const referenceRoot = name.endsWith("agent-references") ? resolve(skillRoot, name) : resolve(skillRoot, name, "references");
      for (const method of ["deslop-guide.md", "banned-words.md", "short-deslop.md"]) {
        await expect(readFile(resolve(referenceRoot, method), "utf8")).resolves.toMatch(/\S/u);
      }
      await expect(stat(resolve(referenceRoot, "anti-ai-writing.md"))).rejects.toMatchObject({ code: "ENOENT" });
    }
    await expect(stat(resolve(skillRoot, "story-review/references/deslop-guide.md"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(resolve(skillRoot, "story-review/references/banned-words.md"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(readFile(resolve(skillRoot, "story-review/references/quality-rubric.md"), "utf8")).resolves.toMatch(/\S/u);
    const deslop = await readFile(resolve(skillRoot, "story-deslop/SKILL.md"), "utf8");
    expect(deslop).toContain("只要求检测时只出诊断不改稿");
    expect(deslop).toContain("按改稿处理");
    for (const name of ["story-deslop", "story-review"]) {
      const source = await readFile(resolve(skillRoot, name, "SKILL.md"), "utf8");
      expect(source).toMatch(/独立调用不查不记作者记忆/u);
      expect(source).toMatch(/(?:复用|接收)调用方.*(?:作者)?偏好/u);
    }
  });

  it("rejects missing frontmatter", () => {
    expect(() => parseBundledSkill("# no metadata")).toThrow(/frontmatter/u);
  });

  it("parses folded YAML descriptions and user invocation metadata", () => {
    const parsed = parseBundledSkill("---\nname: folded-skill\nuser-invocable: false\ndescription: >\n first line\n second line\n---\n# Body\n");
    expect(parsed.description).toBe("first line second line");
    expect(parsed.userInvocable).toBe(false);
  });

  it("parses frontmatter as YAML, as DSH's own providers do", () => {
    // A line-based reader kept the doubled quote and dropped nothing; YAML unescapes it.
    const parsed = parseBundledSkill("---\nname: quoted-skill\ndescription: 'It''s: a \"quoted\" line'\nmetadata: {\"openclaw\": {\"source\": \"x\"}}\n---\n---\n# Body\n");
    expect(parsed.description).toBe("It's: a \"quoted\" line");
    expect(parsed.content).toBe("---\n# Body\n");
    expect(() => parseBundledSkill("---\nname: [unclosed\ndescription: x\n---\n")).toThrow();
    expect(() => parseBundledSkill("---\n- a list\n---\n")).toThrow(/mapping/u);
  });

  it("leaves a broken installed SKILL.md out of a complete catalog and reports each failure once", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-skills-"));
    try {
      await mkdir(join(root, "good-skill"));
      await writeFile(join(root, "good-skill/SKILL.md"), "---\nname: good-skill\ndescription: works\n---\n# Good\n");
      await mkdir(join(root, "bad-skill"));
      await writeFile(join(root, "bad-skill/SKILL.md"), "---\nname: bad-skill\ndescription: [unclosed\n---\n# Bad\n");
      const skipped: string[] = [];
      const provider = createVideoRecapSkillProvider(root, { onSkip: (path) => { skipped.push(path); } });
      await mkdir(join(root, "empty-skill"));
      for (let step = 0; step < 2; step += 1) expect(await provider.list({})).toMatchObject([{ name: "good-skill" }]);
      expect([...skipped].sort()).toEqual(["bad-skill", "empty-skill"].map((name) => join(root, name, "SKILL.md")));
      await writeFile(join(root, "bad-skill/SKILL.md"), "---\nname: another-name\ndescription: works\n---\n");
      await provider.list({});
      expect(skipped).toHaveLength(3);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("marks the catalog incomplete only while a read may still succeed, and stops when DSH cancels", async () => {
    const root = await mkdtemp(join(tmpdir(), "oh-story-skills-"));
    try {
      await mkdir(join(root, "good-skill"));
      await writeFile(join(root, "good-skill/SKILL.md"), "---\nname: good-skill\ndescription: works\n---\n");
      const provider = createVideoRecapSkillProvider(root);
      const listed = await provider.list({});
      if (!Array.isArray(listed)) throw new Error("Expected a complete catalog.");
      const cancelled = { signal: AbortSignal.abort() };
      await expect(provider.list(cancelled)).rejects.toThrow(/abort/iu);
      await expect(provider.get(listed[0], cancelled)).rejects.toThrow(/abort/iu);
      // A directory in the file's place answers EISDIR, which is neither missing nor invalid.
      await mkdir(join(root, "busy-skill/SKILL.md"), { recursive: true });
      expect(await provider.list({})).toMatchObject({ complete: false, candidates: [{ name: "good-skill" }] });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("publishes no description DSH would cut, and reviews the ones that replace a longer upstream text", async () => {
    const providers = [createOhStorySkillProvider(skillRoot), createDramaSkillProvider(dramaRoot), createNovelToGameSkillProvider(gameRoot), createVideoRecapSkillProvider(videoRoot)];
    const published = (await Promise.all(providers.map(async (provider) => {
      const listed = await provider.list({});
      if (!Array.isArray(listed)) throw new Error("Expected a complete catalog.");
      return listed;
    }))).flat();
    expect(published).toHaveLength(33);
    // DSH's `catalogDescriptionMaxLength` default, applied after whitespace is collapsed.
    for (const { name, description } of published) expect(description.replaceAll(/\s+/gu, " ").length, name).toBeLessThanOrEqual(500);
    for (const [name, reviewed] of Object.entries(REVIEWED_GAME_DESCRIPTIONS)) {
      const upstream = parseBundledSkill(await readFile(resolve(gameRoot, name, "SKILL.md"), "utf8")).description;
      expect(sha256(upstream), `${name}: upstream changed; review DSH_GAME_DESCRIPTIONS`).toBe(reviewed);
      expect(published.find((candidate) => candidate.name === name)?.description).not.toBe(upstream);
    }
  });

  it("publishes the plugin's own description for every Skill whose body DSH replaces", async () => {
    const provider = createOhStorySkillProvider(skillRoot);
    const listed = await provider.list({});
    if (!Array.isArray(listed)) throw new Error("Expected a complete bundled catalog.");
    const replaced = Object.keys(DSH_NATIVE_SKILLS).sort();
    expect(replaced).toEqual(["browser-cdp", "story", "story-long-scan", "story-setup", "story-short-scan"]);
    for (const name of replaced) {
      const native = DSH_NATIVE_SKILLS[name]!;
      const candidate = listed.find((value) => value.name === name)!;
      const upstream = parseBundledSkill(await readFile(resolve(skillRoot, name, "SKILL.md"), "utf8")).description;
      expect(candidate.description, name).toBe(native.description);
      expect(native.description, name).not.toBe(upstream);
      expect(Buffer.byteLength(native.description), name).toBeLessThan(Buffer.byteLength(upstream));
      const loaded = await provider.get(candidate, {});
      expect(loaded?.description, name).toBe(native.description);
      expect(loaded?.content.endsWith(native.body), name).toBe(true);
      // The replaced bodies refuse these; the catalog must not promise them.
      for (const promise of ["Dashboard", "检查更新", "auth tokens", "CDP (Chrome", "Claude Code", "Antigravity"]) {
        expect(native.description, `${name}: ${promise}`).not.toContain(promise);
      }
    }
    expect(listed.find((value) => value.name === "story-long-write")?.description)
      .toBe(parseBundledSkill(await readFile(resolve(skillRoot, "story-long-write/SKILL.md"), "utf8")).description);
  });

  it("pins the upstream SKILL.md files that DSH_NATIVE_SKILLS replaces, so a sync forces a re-review", async () => {
    expect(Object.keys(REVIEWED_NATIVE_SKILLS).sort()).toEqual(Object.keys(DSH_NATIVE_SKILLS).map((name) => `${name}/SKILL.md`).sort());
    for (const [path, pinned] of Object.entries(REVIEWED_NATIVE_SKILLS)) {
      expect(sha256(await readFile(resolve(skillRoot, path))), `${path} changed upstream: re-review its DSH_NATIVE_SKILLS replacement (body and description), then update REVIEWED_NATIVE_SKILLS`).toBe(pinned);
    }
  });

  it("stops an Oh Story sync when upstream text a bridge restates has changed", async () => {
    const [section] = REVIEWED_UPSTREAM_SECTIONS;
    const root = await mkdtemp(join(tmpdir(), "oh-story-upstream-"));
    try {
      const file = join(root, section!.path);
      await mkdir(resolve(file, ".."), { recursive: true });
      expect(await reviewedUpstreamProblems(root)).toEqual([expect.stringContaining("no longer has")]);
      // The pin covers the section only: edits elsewhere in the template do not need a review.
      const reviewed = "# 模板\n\n" + "## 与作者协作\n\n- 规则一\n\n## 其他\n\n正文\n";
      expect(markdownSection(reviewed, section!.heading)).toBe("## 与作者协作\n\n- 规则一");
      await writeFile(file, reviewed);
      expect(await reviewedUpstreamProblems(root)).toEqual([expect.stringContaining("changed upstream")]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("rejects candidate paths outside the packaged skill root", async () => {
    const provider = createOhStorySkillProvider(skillRoot);
    await expect(provider.get({
      name: "story-long-write",
      description: "invalid external candidate",
      invocation: { modelInvocable: true, userInvocable: true },
      provider: "oh-story",
      source: "bundled",
      resourceBase: { kind: "directory", path: resolve(skillRoot, "..") },
      rank: 0,
      locator: new URL("file:///tmp/SKILL.md"),
      path: resolve(skillRoot, "../SKILL.md")
    }, {})).rejects.toThrow(/escaped/u);
  });
});

describe("Drama Skills bundled provider", () => {
  it("publishes the complete upstream short-drama workflow through DSH", async () => {
    const provider = createDramaSkillProvider(dramaRoot);
    const listed = await provider.list({});
    if (!Array.isArray(listed)) throw new Error("Expected a complete Drama Skills catalog.");
    expect(listed).toHaveLength(12);
    expect(listed.map((candidate) => candidate.name)).toEqual(expect.arrayContaining([
      "short-drama", "short-drama-write", "short-drama-storyboard", "short-drama-produce", "short-drama-edit", "short-drama-breakdown"
    ]));
    const breakdown = await provider.get(listed.find((candidate) => candidate.name === "short-drama-breakdown")!, {});
    expect(breakdown?.content).toContain("never search for or download a benchmark through a browser or web tool");
    expect(breakdown?.content).toContain("instead of estimating cuts or durations by eye");
    expect(breakdown?.content).toContain("Without recorded upload permission, use local measurement only");
    expect(breakdown?.content).toContain("use a tool visible in the current DSH preset that can read both video and audio");
    expect(breakdown?.content).toContain("copied out as a separate project only when registered as owned or licensed with a recorded basis");
    for (const candidate of listed) {
      const skill = await provider.get(candidate, {});
      expect(skill?.content).toContain("each episode keeps only the requested documents, up to five creator-facing sources");
      expect(skill?.content).toContain("Never precreate empty documents, backfill nominal stages, or start work the creator did not request");
      expect(skill?.content).toContain("an oral review writes nothing");
      expect(skill?.content).toContain("never create a parallel JSON/JSONL lifecycle truth");
      expect(skill?.content).toContain("Never upgrade a v0.5 structured project in place");
      expect(skill?.content).toContain("剧集/<EP>/剪辑单.md is the v0.7 assembly record, not a sixth creative truth");
      // Drama 0.7.1 widened what the cut list records; the creative-truth boundary did not move.
      expect(skill?.content).toContain("records what reaches the cut");
      expect(skill?.content).toContain("the delivery spec including optional 颗粒 grain");
      expect(skill?.content).toContain("It never changes a line, a shot's job, or a declared duration");
      expect(skill?.content).not.toContain("records only which frames");
    }
    const routeCandidate = listed.find((candidate) => candidate.name === "short-drama");
    const route = await provider.get(routeCandidate!, {});
    expect(route?.content).toContain("native 短剧 tab");
    expect(route?.content).toContain("each episode keeps only the requested documents, up to five creator-facing sources");
    expect(route?.content).toContain("剧集/<EP>/剧本.md, 视觉设定.md, 分镜.md, 图片提示词.md, and 视频提示词.md");
    expect(route?.content).toContain("never create a parallel JSON/JSONL lifecycle truth");
    expect(route?.content).toContain("Never upgrade a v0.5 structured project in place");
    expect(route?.content).toContain("New projects follow only the v0.6 creator-first contract and create only documents required by the current request");
    expect(route?.content).toContain("upstream's dashboard_server.py and its assets are not bundled");
    expect(route?.content).toContain("不另存重复的结构化副本");
    const reviewCandidate = listed.find((candidate) => candidate.name === "short-drama-review");
    const review = await provider.get(reviewCandidate!, {});
    expect(review?.content).toContain("审查/EP001-审查.md");
    const productionCandidate = listed.find((candidate) => candidate.name === "short-drama-produce");
    const production = await provider.get(productionCandidate!, {});
    expect(production?.content).toContain("explicitly confirms the exact current job");
    expect(production?.content).toContain("DSH permissions and approval UI");
    expect(production?.content).toContain("source must be the current creator-first Markdown");
    expect(production?.content).toContain("剧集/<EP>/制作成果/");
    expect(production?.content).toContain("orphaned_provider_job");
    for (const backgroundRule of [
      "the order is track_job, then oh_story_media_run, then end your turn; run-batch and collect work the same way",
      "read the rest of the output with job_output",
      "was killed, failed or was cut off by a closed DSH, run audit before anything else, and never run it again without a new creator confirmation"
    ]) expect(production?.content).toContain(backgroundRule);
    // 制作详情 shows services and fields by these names; the variable names are folded away there.
    expect(production?.content).toContain("name the service and the fields as 制作详情 shows them, and give variable names only to a creator who sets them before starting DSH");
    // Written out here: compared with the catalog, the dictionary's keys would pass for names.
    expect(production?.content).toContain([
      "「OpenAI 图片 / OpenAI images」 with 「API 密钥 / API key」 (OPENAI_API_KEY), 「模型 / Model」 (OPENAI_IMAGE_MODEL), 「API 地址 / API address」 (OPENAI_BASE_URL)",
      "「Seedance 视频 / Seedance video」 with 「API 密钥 / API key」 (ARK_API_KEY), 「模型 / Model」 (SEEDANCE_MODEL), 「API 地址 / API address」 (SEEDANCE_BASE_URL)",
      "「MiniMax H3 视频 / MiniMax H3 video」 with 「API 密钥 / API key」 (MINIMAX_API_KEY), 「模型 / Model」 (MINIMAX_VIDEO_MODEL), 「API 地址 / API address」 (MINIMAX_VIDEO_BASE_URL)",
      "「MiniMax 音乐 / MiniMax music」 with 「API 密钥 / API key」 (MINIMAX_API_KEY), 「模型 / Model」 (MINIMAX_MUSIC_MODEL), 「API 地址 / API address」 (MINIMAX_BASE_URL)",
      "「MiniMax 配音 / MiniMax voice-over」 with 「API 密钥 / API key」 (MINIMAX_API_KEY), 「API 地址 / API address」 (MINIMAX_BASE_URL). Never"
    ].join("; "));
    expect(production?.content).toContain("完整展示提示词原文、adapter");
    expect(production?.content).toContain("collect spends nothing and does not need the confirmation gate");
    // oh_story_production's jobKind is image | video | composition: speech and music keep the gate but never reach the task board.
    expect(production?.content).toContain("from this Skill it registers image and video jobs only");
    expect(production?.content).toContain("speech (tts) and music jobs pass through the same prepare → explicit creator confirmation → run gate but are never registered with track_job");
    expect(production?.content).toContain("Compile them as reference_audio bindings, preserve character exactly from 角色");
    expect(production?.content).toContain("separate 参考音频 line, never in 输入参考图 or the workbench image picker");
    expect(production?.content).toContain("The bundled seedance and minimax-h3 profiles accept reference_audio by default");
    expect(production?.content).toContain("custom external adapter in OH_STORY_DRAMA_ADAPTER_CONFIG must explicitly declare reference_audio in reference_roles");
    expect(production?.content).toContain("reject before paid submission, never drop or substitute the binding");
    expect(production?.content).not.toContain("audio is never bound");
    // The claim above rests on prepare's creator-first declaration grammar.
    const productionTool = await readFile(resolve(dramaRoot, "short-drama-produce/scripts/production_tool.py"), "utf8");
    expect(productionTool).toContain('REFERENCE_SUFFIX_RE = r"(?:png|jpe?g|webp)"');
    expect(production?.content).toContain("every image, video, speech, or music result comes from a provider adapter");
    const editCandidate = listed.find((candidate) => candidate.name === "short-drama-edit");
    const edit = await provider.get(editCandidate!, {});
    expect(edit?.content).toContain("剧集/<EP>/制作成果/成片/");
    expect(edit?.content).toContain("The default burned-subtitle route and the ffmpeg fallback for plain 字卡 overlays need an ffmpeg built with libass");
    expect(edit?.content).not.toContain("zero-dependency");
    expect(edit?.content).toContain("`- 未采用镜头：MOTION-…（理由：…）；GROUP-…（理由：…）；SHOT-…（理由：…）`");
    expect(edit?.content).toContain("reasons name 文件缺失, 质量不可用 or 叙事取舍");
    expect(edit?.content).toContain("Same-aspect-ratio video clips whose resolution or frame rate differs from the delivery spec raise a check reminder and are automatically scaled and frame-rate-converted by render");
    expect(edit?.content).toContain("Write them under 剧集/<EP>/制作成果/成片/规格统一/, an edit-owned intermediate, never beside the produce-stage originals and never over produced footage, and name them without the original's job-id token");
    expect(edit?.content).not.toContain("beside the originals");
    expect(edit?.content).toContain("point 来源 at the new file");
    expect(edit?.content).toContain("The 声音 line in 剪辑单.md is a record, not an instruction the built-in render executes");
    // Drama Skills 0.13.0: plain 字卡 falls back to ffmpeg ASS under --screen-text-mode auto; complex panels still use Remotion or --overlay-renderer.
    expect(edit?.content).toContain("plain 字卡 falls back to ffmpeg ASS under --screen-text-mode auto");
    expect(edit?.content).toContain("complex 画面文字 panels (卡片/系统面板/任务面板/角标)");
    expect(edit?.content).toContain("mixes in the `音效` lines");
    expect(edit?.content).toContain("`- 接镜匹配：无` in the delivery spec turns it off");
    expect(edit?.content).toContain("ends as render does with whole-film constant-gain loudness normalisation to the declared 交付响度");
    expect(edit?.content).toContain("and only then replaces 剧集/<EP>/制作成果/成片/成片.mp4");
    expect(edit?.content).toContain("Run edit_tool.py verify last, on that delivered file, and report every 未测 item as untested");
    expect(edit?.content).toContain("Static cuts are rendered to the delivery specification");
    expect(edit?.content).toContain("cross-cut `配音` and looping `环境声`");
    expect(edit?.content).toContain("The native production sequence accepts video and accepted keyframe images");
    expect(edit?.content).toContain("edit_tool.py check --plan-only can pre-check the cut list on paper");
    expect(edit?.content).toContain("This stage never generates footage");
    // Drama Skills 0.14.0 adds Kling 4.0 and MAGI-2; 0.14.1 adds HappyWan; 0.14.2 adds Kling 4.5 Preview; 0.14.3 adds Seedance 2.6.
    await expect(readFile(resolve(dramaRoot, "short-drama-video-prompts/references/kling-4.0.md"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(dramaRoot, "short-drama-video-prompts/references/kling-4.5-preview.md"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(dramaRoot, "short-drama-video-prompts/references/magi-2.md"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(dramaRoot, "short-drama-video-prompts/references/happywan.md"), "utf8")).resolves.toMatch(/\S/u);
    await expect(readFile(resolve(dramaRoot, "short-drama-video-prompts/references/seedance-2.6.md"), "utf8")).resolves.toMatch(/\S/u);
  });
});

describe("NovelToGame bundled provider", () => {
  it("publishes the complete five-Skill playable adaptation pipeline through DSH", async () => {
    const provider = createNovelToGameSkillProvider(gameRoot);
    const listed = await provider.list({});
    if (!Array.isArray(listed)) throw new Error("Expected a complete NovelToGame catalog.");
    // NovelToGame 0.8.0 folds game-concept, game-world-design and game-art-direction into game-design.
    expect(listed.map((candidate) => candidate.name)).toEqual([
      "game-build",
      "game-design",
      "game-qa",
      "novel-game-analyze",
      "novel-to-game"
    ]);
    for (const candidate of listed) {
      const skill = await provider.get(candidate, {});
      expect(skill?.content).toContain("The 游戏 tab is the playable Game Studio");
      expect(skill?.content).toContain("game-adaptations/<project>/");
      expect(skill?.content).toContain("qa/verification.json remains the sole machine QA truth");
      expect(skill?.content).toContain("run it as a DSH subagent visible in this preset, giving it only the playable entry, the run instructions game-qa allows, and normal player input");
      expect(skill?.content).toContain("game-build's graybox playtest or game-qa's first-round blind playtest");
      expect(skill?.content).toContain("tell the user in one sentence that they can already play it in the 游戏 tab");
      expect(skill?.content).toContain("Write index.html after the styles and scripts it loads");
      expect(skill?.content).toContain("Internal field names belong in JSON files only");
      expect(skill?.content).toContain("tell the user that the 游戏 tab cannot run that package");
      expect(skill?.resourceBase).toEqual({ kind: "directory", path: resolve(gameRoot, candidate.name) });
    }
    const route = await provider.get(listed.find((candidate) => candidate.name === "novel-to-game")!, {});
    expect(route?.content).toContain("# NovelToGame 总入口");
    expect(route?.content).toContain("quick");
    expect(route?.content).toContain("director");
    expect(route?.content).toContain("resume");
    const qa = await provider.get(listed.find((candidate) => candidate.name === "game-qa")!, {});
    for (const check of ["launch", "render", "input", "coreLoop", "outcome", "restart"]) {
      expect(qa?.content).toContain(check);
    }
  });
});

describe("video-recap bundled provider", () => {
  it("publishes the self-contained video-recap and on-demand video-reference with native DSH boundaries", async () => {
    const provider = createVideoRecapSkillProvider(videoRoot);
    const listed = await provider.list({});
    if (!Array.isArray(listed)) throw new Error("Expected a complete video-recap catalog.");
    // video-recap 0.7.0 merges the six production Skills into one self-contained Skill.
    expect(listed.map((candidate) => candidate.name)).toEqual(["video-recap", "video-reference"]);
    expect(listed.every((candidate) => candidate.invocation.userInvocable)).toBe(true);
    // video-recap 0.10.0 removed the dashboard and resource library; 1.0.0 replaced long-form.md and
    // editorial-craft.md with four playbooks and shared craft notes, and added the 1.x atomic CLIs.
    await expect(stat(resolve(videoRoot, "video-recap/scripts/dashboard.py"))).rejects.toThrow();
    await expect(stat(resolve(videoRoot, "video-recap/scripts/library.py"))).rejects.toThrow();
    for (const script of ["plan.py", "tighten.py", "separate.py", "beats.py", "reframe.py"]) {
      await expect(stat(resolve(videoRoot, `video-recap/scripts/${script}`))).resolves.toBeDefined();
    }
    for (const playbook of ["montage-short", "dialogue-fastcut", "commentary-short", "long-form-recap"]) {
      await expect(stat(resolve(videoRoot, `video-recap/references/playbooks/${playbook}.md`))).resolves.toBeDefined();
    }
    // The bridge tells the Agent which of the two is safe to repeat.
    const videoScript = (script: string) => readFile(resolve(videoRoot, "video-recap/scripts", script), "utf8");
    expect(await videoScript("tts.py")).toContain("cached_hit");
    for (const flag of ["--update-timeline", "--sync-subtitles", "--segments", "--measure-only", "--whole-article"]) expect(await videoScript("tts.py")).toContain(`"${flag}"`);
    expect(await videoScript("render.py")).toContain('"--out-srt"');
    expect(await videoScript("transcribe.py")).not.toMatch(/cache/iu);
    for (const candidate of listed) {
      const skill = await provider.get(candidate, {});
      expect(skill?.content).toContain("The Video Studio is a preview and artifact surface");
      expect(skill?.content).toContain("video-recaps/<project>/");
      expect(skill?.content).toContain("on-demand video-reference Skill (analyze_reference.py)");
      expect(skill?.content).toContain("four playbooks under references/playbooks/");
      expect(skill?.content).toContain("plan.py, tighten.py, separate.py, beats.py, reframe.py");
      expect(skill?.content).toContain("timeline.json v3 and check.json v1");
      expect(skill?.content).toContain("probe.py --preflight --format <playbook>");
      expect(skill?.content).toContain("never start a web server to serve it");
      expect(skill?.content).toContain("only when BRIEF.md authorizes network access and the user approves");
      expect(skill?.content).toContain("review_hints[]");
      expect(skill?.content).toContain("BRIEF.md, MEDIA_NOTES.md, EDIT_PLAN.md, PROMO.md");
      expect(skill?.content).toContain("video-recap 1.x ships no dashboard or resource library");
      expect(skill?.content).toContain("ASR_API_KEY, FISH_API_KEY, FISH_AUDIO_API_KEY, OPENAI_API_KEY");
      expect(skill?.content).toContain("meta.voice.consent");
      expect(skill?.content).toContain("repeating tts.py with the same arguments reuses the segments already in its cache, but a cut-off tts.py --whole-article and a remote transcribe.py are charged again in full");
      expect(skill?.resourceBase).toEqual({ kind: "directory", path: resolve(videoRoot, candidate.name) });
      if (candidate.name === "video-reference") {
        expect(skill?.content).not.toContain("work/out/final.mp4");
        continue;
      }
      // What the Studio goes by: one film with its own subtitles, timeline and report (src/video-project.ts).
      expect(skill?.content).toContain("--out-srt work/out/final.srt");
      expect(skill?.content).toContain("trial renders go under work/tmp/");
      expect(skill?.content).toContain("on the effects track as text on that audio.sfx item");
      // Redoing edited lines must not record, and charge for, the lines that did not change.
      expect(skill?.content).not.toContain("tts.py again with its earlier arguments");
      expect(skill?.content).toContain("Copy only those rows, id included, into work/tmp/revoice.json");
      expect(skill?.content).toContain("--measure-only --update-timeline in the shell, which records nothing");
      // --sync-subtitles would join the clause cues plan.py cut, on every line of the film.
      expect(skill?.content).toContain("With a recap section, plan.py build (with its --probe) then lays out picture and subtitles again");
      expect(skill?.content).toContain("plan.py voice and build do not notice an edited line that still has its old recording");
      expect(skill?.content).toContain("So before every plan.py build, whatever it is for, look for lines, other than those just voiced, whose text differs from the subtitles in their time span");
      expect(skill?.content).toContain("the same in both places");
      expect(skill?.content).toContain("Give a row without an id n<its position from 1> in the timeline");
      expect(skill?.content).toContain("a fresh take of them needs a new --cache-dir");
      expect(skill?.content).toContain("first tell the user how many lines that is and wait for consent");
    }
  });
});
