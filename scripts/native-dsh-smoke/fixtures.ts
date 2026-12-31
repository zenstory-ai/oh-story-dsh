/**
 * The projects, prompts and replies the packaged smoke runs against. Everything here is data: the
 * scenario modules assert on it and the mock DeepSeek answers from it.
 */
import { cp, mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { roleToolFilter } from "../../packages/dsh-plugin/src/role-tool.js";

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURES = join(repositoryRoot, "scripts", "demo-fixtures");

export const storyProjectName = "让你管账号，你高燃混剪炸全网";
export const dramaProjectName = "让你管账号";
export const storyFixture = join(FIXTURES, "story", storyProjectName);
export const dramaFixture = join(FIXTURES, "drama", dramaProjectName);
export const generatedGameId = "smoke-game";
/** A second workspace game: project switching, save/restore and layout run against it. */
export const altGameId = "smoke-game-alt";
export const altGameTitle = "另一个试玩";
export const keyframeMediaFixture = join(FIXTURES, "media", "shot-ep001-001-keyframe.png");
export const keyframeV2MediaFixture = join(FIXTURES, "media", "shot-ep001-001-keyframe-v2.png");
export const videoMediaFixture = join(FIXTURES, "media", "shot-ep001-002-video.mp4");
export const storyPrompt = `请只读检查《${storyProjectName}》当前工程，简要概览正文、大纲、设定与追踪状态，不修改任何文件。`;
export const dramaPrompt = `请只读检查短剧《${dramaProjectName}》EP001 的 creator-first 五份创作文档，简要概览剧本、视觉设定、分镜、图片提示词与视频提示词，不修改任何文件。`;
export const gamePrompt = "请打开 Game Studio，检查当前可试玩版本与设计产物；保留左侧试玩、右侧对话的工作方式。";
export const storyReply = `已读取《${storyProjectName}》工程。正文、大纲、设定与追踪文件已就绪。`;
export const dramaReply = `已读取《${dramaProjectName}》EP001。creator-first 五份 Markdown 创作文档已就绪，未发现并行 JSON/JSONL 创作真相。`;
export const gameReply = "Game Studio 已就绪。左侧可以直接试玩、检查设计并切换游戏项目；右侧继续使用原生对话。";
export const videoPrompt = "请打开 Video Studio，确认 smoke-recap 的原片、剪后片与最终成片，并检查运行清单与解说环境。";
export const videoReply = "Video Studio 已就绪。左侧可以切换原片、剪后片与最终成片，查看运行清单与环境检查；右侧继续使用原生对话。";
export const dramaCreatorFiles = ["剧本.md", "视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md"] as const;
export const agentMutationPrompt = "AGENT_WRITE_SMOKE：请使用 write 工具创建指定测试文件。";
export const agentMutationPath = "设定/角色/_agent-write-smoke.md";
export const agentMutationContent = "# Agent 写入验证\n\n这段正文由真实 DSH Agent 工具调用流式写入。\n\n- 文件树自动定位\n- 编辑器同步更新\n";
export const agentMutationReply = "测试文件已通过 write 工具创建。";
export const plainProjectName = "plain-workspace";
export const plainPrompt = "PLAIN_WORKSPACE_SMOKE：确认这是一个没有创作项目的普通 DSH workspace。";
export const plainReply = "这是一个普通 workspace，没有创作项目。";
export const applyPatchGatePrompt = "APPLY_PATCH_GATE_SMOKE：请使用 apply_patch 新建第 99 章正文。";
export const applyPatchGatePath = "正文/第099章_补丁越界.md";
/** DSH's `apply_patch` takes the whole patch as `input` (0.2.3-alpha.4+; 0.2.2-rc.5's Standard preset does not offer it). */
export const applyPatchGateInput = `*** Begin Patch\n*** Add File: ${applyPatchGatePath}\n+# 第99章 补丁越界\n+\n+没有细纲的正文不应落盘。\n*** End Patch`;
export const applyPatchGateDenial = "Oh Story 阻止写入第 99 章";
export const applyPatchGateReply = "APPLY_PATCH_GATE_RESULT：第 99 章正文被细纲门禁拦下。";
export const plainWritePrompt = "PLAIN_WRITE_SMOKE：请使用 write 工具在这个 workspace 中创建小说正文文件。";
export const plainWritePath = "正文/第001章_通用会话.md";
export const plainWriteContent = "# 通用会话中的第一章\n\n创作文件出现后，工作台才接管这次对话的布局。\n";
export const plainWriteReply = "正文文件已创建。";
export const gameUpdatePrompt = "GAME_BUILD_UPDATE_SMOKE：请使用 write 工具写入游戏构建版本标记。";
export const gameUpdatePath = `game-adaptations/${generatedGameId}/build/app/version.txt`;
export const gameUpdateContent = "game-build-update-smoke\n";
export const gameUpdateReply = "游戏构建版本标记已更新。";
export const videoUpdatePrompt = "VIDEO_BUILD_UPDATE_SMOKE：请保持当前视频并等待本地构建完成。";
export const videoUpdatePath = "video-recaps/smoke-recap/work/assembly_manifest.json";
export const videoUpdateReply = Array.from({ length: 80 }, (_, index) => `本地视频构建检查 ${String(index + 1)} / 80。`).join("\n");
export const todoLayoutPrompt = "TODO_LAYOUT_SMOKE：写入十一条已完成任务。";
export const todoLayoutItems = Array.from({ length: 11 }, (_, index) => ({ content: `布局任务 ${String(index + 1)}`, status: "completed" }));
export const longReplyPrompt = "LONG_REPLY_SMOKE：请返回一篇很长的答复。";
export const longReplyTail = "LONG_REPLY_TAIL_MARKER";
export const longReplyContent = [
  "## 下一步最值得做的",
  "",
  ...Array.from({ length: 36 }, (_, index) => `${String(index + 1)}. 长答复行 ${String(index + 1)}：这一行用来把 Chat 尾部推到 Composer 座位下面，验证工作台的留白是否真的把最后一行让了出来。`),
  "",
  longReplyTail
].join("\n");
export const existingPlaytestNotes = "# 试玩笔记\n\n第一次结算后，按钮反馈太弱。\n";
export const roleReference = "story-setup/references/agent-references/flow-drafting.md";
export const roleReferenceExcerpt = "日更批次控制（串行逐章，单轮最多 3 章）";
export const roleSmokePrompt = "ROLE_RUNTIME_SMOKE：必须调用 oh_story_role 的 narrative-writer，并返回子角色结果。";
export const roleProjectFile = "正文/第001章_军宣新星.md";
export const roleProjectExcerpt = "江晨同志，欢迎你加入我们文工团。";
// Every tool a Role lists must resolve on the real Standard preset, so a DSH rename cannot shrink
// the Role unnoticed; only the other platform's shell is absent by design.
const requiredTools = (role: Parameters<typeof roleToolFilter>[0]): readonly string[] => roleToolFilter(role).allow
  .filter((name) => name !== (process.platform === "win32" ? "bash" : "pwsh"));
export const roleChildRequiredTools = requiredTools("narrative-writer");
/** Includes DSH's web tools, which reach an Agent another way than the preset's file and shell tools. */
export const researchChildRequiredTools = requiredTools("story-researcher");
export const roleChildPrompt = `ROLE_CHILD_SMOKE：必须先调用 oh_story_bundled_reference 读取 ${roleReference}，再用 read 读取项目里的 ${roleProjectFile}，再回复指定验证文本。`;
export const roleChildReply = "ROLE_CHILD_RESULT：narrative-writer 子 Agent 已读取打包参考与项目正文并完成。";
export const roleParentReply = "ROLE_PARENT_RESULT：已收到 narrative-writer 子 Agent 结果。";
/** The main Agent's answer to a call that only started its Role: it ends the turn. */
export const roleWaitingReply = "ROLE_PARENT_WAITING：角色已在后台启动，等它的消息。";
export const researchSmokePrompt = "RESEARCH_RUNTIME_SMOKE：必须调用 oh_story_role 的 story-researcher，并返回子角色结果。";
export const researchChildPrompt = "RESEARCH_CHILD_SMOKE：不用联网，直接回复指定验证文本。";
export const researchChildReply = "RESEARCH_CHILD_RESULT：story-researcher 子 Agent 已就绪。";
export const researchParentReply = "RESEARCH_PARENT_RESULT：已收到 story-researcher 子 Agent 结果。";
export const backgroundRolesPrompt = "BACKGROUND_ROLES_SMOKE：必须在同一步内用 oh_story_role 同时启动三个角色。";
export const backgroundRoles = [
  { role: "story-architect", prompt: "BACKGROUND_ROLE_CHILD_A：直接回复指定验证文本。", reply: "BACKGROUND_ROLE_RESULT_A" },
  { role: "character-designer", prompt: "BACKGROUND_ROLE_CHILD_B：直接回复指定验证文本。", reply: "BACKGROUND_ROLE_RESULT_B" },
  { role: "consistency-checker", prompt: "BACKGROUND_ROLE_CHILD_C：直接回复指定验证文本。", reply: "BACKGROUND_ROLE_RESULT_C" }
] as const;
/** Two runs of the bundled `tts.py` against a voice provider on this machine; the names keep them apart. */
export const mediaJobs = ["finish", "kill"].map((name) => ({
  name,
  prompt: `MEDIA_JOB_SMOKE_${name.toUpperCase()}：必须用 oh_story_media_run 生成配音。`,
  outDir: `voice-smoke/${name}`,
  args: ["--segments", "voice-smoke/segments.json", "--out-dir", `voice-smoke/${name}`, "--engine", "indextts", "--voice", "smoke"]
}));
export const mediaJobSegments = [{ id: "n1", text: "后台任务烟测" }];
export const mediaJobWaitingReply = "MEDIA_JOB_WAITING：配音已在后台运行，等它的通知。";
export const mediaJobNoticeReply = "MEDIA_JOB_NOTICE：已收到配音任务的结束通知。";
export const productionIntentSmokePrompt = "PRODUCTION_INTENT_SMOKE：必须调用 oh_story_production，聚焦 EP001 的 SHOT-EP001-008 生产目标。";
export const productionIntentReply = "PRODUCTION_INTENT_RESULT：生产目标聚焦意图已发送。";
export const productionIntentArgs = { action: "focus_target", episode: "剧集/EP001", targetId: "SHOT-EP001-008", section: "shots" } as const;

export interface ProjectRoots {
  readonly storyRoot: string;
  readonly dramaRoot: string;
  readonly plainRoot: string;
}

/** Copy the demo projects and write the game, video and plain workspaces the scenarios open. */
export async function writeProjectFixtures({ storyRoot, dramaRoot, plainRoot }: ProjectRoots): Promise<void> {
  await Promise.all([
    cp(storyFixture, storyRoot, { recursive: true }),
    cp(dramaFixture, dramaRoot, { recursive: true }),
    mkdir(join(plainRoot, "src"), { recursive: true })
  ]);
  // DSH is a general Harness. This workspace holds ordinary work plus an empty
  // creative directory, so the plugin has a place to write into later but nothing
  // to show yet.
  await Promise.all([
    mkdir(join(plainRoot, "正文"), { recursive: true }),
    writeFile(join(plainRoot, "README.md"), "# Plain DSH workspace\n\n没有小说、短剧、游戏或视频项目。\n"),
    writeFile(join(plainRoot, "src", "main.ts"), "export const main = (): string => \"plain\";\n")
  ]);
  const generatedGameRoot = join(storyRoot, "game-adaptations", generatedGameId);
  await Promise.all([
    mkdir(join(generatedGameRoot, "build", "app"), { recursive: true }),
    mkdir(join(generatedGameRoot, "analysis"), { recursive: true }),
    mkdir(join(generatedGameRoot, "concepts"), { recursive: true }),
    mkdir(join(generatedGameRoot, "design"), { recursive: true }),
    mkdir(join(generatedGameRoot, "qa"), { recursive: true })
  ]);
  await Promise.all([
    writeFile(join(generatedGameRoot, "PRODUCT_BRIEF.md"), "# PRODUCT_BRIEF · DSH Game Studio Smoke\n\ntargetFinish: playable-prototype\n\n## 核心体验\n\n让玩家通过一笔真实交易理解选择的代价。\n"),
    writeFile(join(generatedGameRoot, "analysis", "SOURCE_BIBLE.md"), "# 原著依据\n\n- 主角必须在春日清晨进入清河县。\n- 账簿是所有分支共同出现的关键物件。\n"),
    writeFile(join(generatedGameRoot, "concepts", "CONCEPT.md"), "# 游戏概念\n\n玩家在一次交易中选择信誉、金钱或人情，并立即看到后果。\n"),
    writeFile(join(generatedGameRoot, "design", "GAME_DESIGN.md"), "# 玩法设计\n\n## 核心循环\n\n观察线索 → 做出选择 → 记录得失 → 回到街市。\n"),
    writeFile(join(generatedGameRoot, "design", "ART_DIRECTION.md"), "# 美术方向\n\n纸本账簿、春日街市与克制的水墨色彩。\n"),
    writeFile(join(generatedGameRoot, "build", "BUILD_BRIEF.md"), "# 试玩构建说明\n\n本轮验证一次交易、即时反馈与返回街市的完整循环。\n"),
    writeFile(join(generatedGameRoot, "_progress.md"), "# Progress\n\n- playable: complete\n"),
    writeFile(join(generatedGameRoot, "PLAYTEST_NOTES.md"), existingPlaytestNotes),
    // Expose an actionable button only after its input listener is attached;
    // a streamed HTML response can make it visible before the script arrives.
    writeFile(join(generatedGameRoot, "build", "app", "index.html"), "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>DSH Game Smoke</title><button id=play disabled>试玩成功</button><script>document.body.dataset.fixtureInstance=String(Math.random());document.body.dataset.clicks='0';const play=document.querySelector('#play');play.addEventListener('click',event=>{document.body.dataset.clicks=String(Number(document.body.dataset.clicks)+1);event.currentTarget.textContent='输入已验证'});play.disabled=false</script></html>"),
    writeFile(join(generatedGameRoot, "qa", "verification.json"), `${JSON.stringify({
      schemaVersion: 3,
      status: "PASS",
      completeRun: { id: "dsh-game-studio-smoke" },
      checks: { launch: "PASS", render: "PASS", input: "PASS", coreLoop: "PASS", outcome: "PASS", restart: "PASS" },
      limitations: []
    }, null, 2)}\n`)
  ]);
  // Saves through the sandboxed preview's localStorage, as a real game's quick-save does.
  const altGameRoot = join(storyRoot, "game-adaptations", altGameId);
  await mkdir(join(altGameRoot, "build", "app"), { recursive: true });
  await Promise.all([
    writeFile(join(altGameRoot, "PRODUCT_BRIEF.md"), `# PRODUCT_BRIEF · ${altGameTitle}\n\n用于切换项目与存读档的第二个试玩构建。\n`),
    writeFile(join(altGameRoot, "build", "app", "index.html"), "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>Alt Game Smoke</title><button id=start disabled>开始游戏</button><p id=text hidden></p><button id=save>快存</button><button id=load>快读</button><script>const scenes=['第一幕','第二幕','第三幕','第四幕'];const text=document.querySelector('#text');let scene=0;const show=()=>{text.textContent=scenes[Math.min(scene,scenes.length-1)]};const start=document.querySelector('#start');start.addEventListener('click',()=>{start.hidden=true;text.hidden=false;show()});text.addEventListener('click',()=>{scene+=1;show()});document.querySelector('#save').addEventListener('click',()=>{localStorage.setItem('smoke-alt-save',String(scene))});document.querySelector('#load').addEventListener('click',()=>{scene=Number(localStorage.getItem('smoke-alt-save')??'0');show()});start.disabled=false</script></html>")
  ]);
  const videoProjectRoot = join(storyRoot, "video-recaps", "smoke-recap");
  const alternateVideoProjectRoot = join(storyRoot, "video-recaps", "smoke-recap-alt");
  await Promise.all([
    mkdir(join(videoProjectRoot, "sources"), { recursive: true }),
    mkdir(join(videoProjectRoot, "work"), { recursive: true }),
    mkdir(join(videoProjectRoot, "outputs"), { recursive: true }),
    mkdir(join(alternateVideoProjectRoot, "sources"), { recursive: true }),
    mkdir(join(alternateVideoProjectRoot, "work"), { recursive: true })
  ]);
  await Promise.all([
    cp(videoMediaFixture, join(videoProjectRoot, "sources", "source.mp4")),
    cp(videoMediaFixture, join(videoProjectRoot, "work", "edited_source.mp4")),
    cp(videoMediaFixture, join(videoProjectRoot, "outputs", "recap_smoke.mp4")),
    cp(videoMediaFixture, join(videoProjectRoot, "outputs", "recap_smoke_v2.mp4")),
    writeFile(join(videoProjectRoot, "project.json"), `${JSON.stringify({ title: "DSH Video Recap Smoke" }, null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "recap_run_manifest.json"), `${JSON.stringify({
      source_video: "video-recaps/smoke-recap/sources/source.mp4",
      settings: { edit_mode: "cut" }
    }, null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "clip_plan.json"), `${JSON.stringify({ clips: [{ source_start: 0, source_end: 5 }] }, null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "clip_plan_validated.json"), `${JSON.stringify({ clips: [{
      clip_id: "clip-001", source_start: 2, source_end: 4, output_start: 0, output_end: 2, duration: 2, frame_count: 50
    }] }, null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "narration.json"), `${JSON.stringify([{
      start: 0, end: 2, narration: "视频工作台烟测", pause_after_ms: 250, overlaps_speech: false, emotion: "平静"
    }], null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "recap_story_plan.json"), `${JSON.stringify({
      schema_version: 1,
      director_intent: {
        viewer_promise: "两秒看懂一次选择为什么改变结局",
        pov: "跟随做出选择的人",
        dramatic_question: "他会为这个决定付出什么？",
        emotional_start: "犹豫",
        emotional_end: "确认",
        ending_aftertaste: "选择留下回响"
      },
      hypotheses: [{ id: "h1", spine: "从犹豫到承担选择的后果", hook: "一个决定改写了结局", payoff: "回看决定时理解代价" }],
      chosen_hypothesis: "h1"
    }, null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "subtitles.srt"), "1\n00:00:00,000 --> 00:00:02,000\n视频工作台烟测\n"),
    writeFile(join(videoProjectRoot, "work", "production_reference.json"), `${JSON.stringify({ profile: { provenance: "measured" }, methods: [] }, null, 2)}\n`),
    writeFile(join(videoProjectRoot, "work", "assembly_manifest.json"), `${JSON.stringify({ final_output: "video-recaps/smoke-recap/outputs/recap_smoke.mp4" }, null, 2)}\n`),
    cp(videoMediaFixture, join(alternateVideoProjectRoot, "sources", "source.mp4")),
    writeFile(join(alternateVideoProjectRoot, "project.json"), `${JSON.stringify({ title: "DSH Video Alternate Smoke" }, null, 2)}\n`),
    writeFile(join(alternateVideoProjectRoot, "work", "recap_run_manifest.json"), `${JSON.stringify({
      source_video: "video-recaps/smoke-recap-alt/sources/source.mp4", settings: { edit_mode: "full" }
    }, null, 2)}\n`),
    writeFile(join(alternateVideoProjectRoot, "work", "narration.json"), `${JSON.stringify([{
      start: 0, end: 1, narration: "另一个项目的解说。", pause_after_ms: 120, emotion: "克制"
    }], null, 2)}\n`),
    writeFile(join(alternateVideoProjectRoot, "work", "recap_story_plan.json"), `${JSON.stringify({
      director_intent: { viewer_promise: "看懂另一种选择", dramatic_question: "如果不回头呢？", ending_aftertaste: "答案留给观众" }
    }, null, 2)}\n`)
  ]);

  const secondEpisode = join(dramaRoot, "剧集", "EP002");
  await cp(join(dramaRoot, "剧集", "EP001"), secondEpisode, { recursive: true });
  await Promise.all(dramaCreatorFiles.map(async (name) => {
    const path = join(secondEpisode, name);
    const source = await readFile(path, "utf8");
    await writeFile(path, source.replaceAll("EP001", "EP002").replaceAll("四个号，四个粉", "百万倒计时"));
  }));
}

export const productionMediaPath = "剧集/EP001/制作成果/SHOT-EP001-001/SHOT-EP001-001-job-smoke.png";
export const productionMediaV2Path = "剧集/EP001/制作成果/SHOT-EP001-001/SHOT-EP001-001-job-smoke-v2.png";
export const productionVideoPath = "剧集/EP001/制作成果/SHOT-EP001-002/SHOT-EP001-002-job-video-smoke.mp4";

/**
 * Production results for EP001. The route scenario writes them after asserting the creator
 * documents alone; the drama scenario writes them again so it does not depend on that scenario.
 */
export async function ensureProductionMedia(dramaRoot: string): Promise<void> {
  await Promise.all([
    mkdir(join(dramaRoot, "剧集", "EP001", "制作成果", "SHOT-EP001-001"), { recursive: true }),
    mkdir(join(dramaRoot, "剧集", "EP001", "制作成果", "SHOT-EP001-002"), { recursive: true })
  ]);
  await Promise.all([
    cp(keyframeMediaFixture, join(dramaRoot, productionMediaPath)),
    cp(keyframeV2MediaFixture, join(dramaRoot, productionMediaV2Path)),
    cp(videoMediaFixture, join(dramaRoot, productionVideoPath))
  ]);
}

export const chapterPath = "正文/第001章_军宣新星.md";
export const storySessionTitle = `小说 · ${storyProjectName}`;
export const gameSessionTitle = "游戏 · Live Game Lab";
export const videoSessionTitle = "视频 · Recap Lab";
export const dramaSessionTitle = `短剧 · ${dramaProjectName}`;
export const plainSessionTitle = "通用 · Plain Workspace";
export const generatedGameProject = `game-adaptations/${generatedGameId}`;

export const looseChapterNames = ["楔子.txt", "第一章 雨夜.txt", "第二章 旧照片.txt"] as const;

/** A manuscript as creators keep it before any workbench: chapter files side by side in the folder. */
export async function writeLooseManuscript(root: string): Promise<void> {
  await mkdir(root, { recursive: true });
  await Promise.all(looseChapterNames.map((name) => writeFile(join(root, name), `${name.replace(".txt", "")}\n\n雨下了一整夜，巷口的灯还亮着。\n`)));
}

/** A short drama in a folder of its own, one level below the workspace DSH has open. */
export const nestedDramaFolder = "我的短剧";
export async function writeNestedDrama(root: string): Promise<void> {
  await cp(dramaFixture, join(root, nestedDramaFolder), { recursive: true });
}

export const revisedRecapRoot = "video-recaps/雨夜回响";
export const revisedRecapLines = ["第二版第一句，雨夜里有人敲门。", "第二版第二句，他把照片翻了过来。"] as const;

/**
 * A film the Agent has already redone once, by the names Video Recap 1.x gives a second pass. The
 * first film, its timeline and a copy the Agent set aside later still lie beside the current ones.
 */
export async function writeRevisedRecap(root: string): Promise<void> {
  const project = join(root, revisedRecapRoot);
  const out = join(project, "work", "out");
  await Promise.all([mkdir(join(project, "sources"), { recursive: true }), mkdir(out, { recursive: true })]);
  const film = await readFile(videoMediaFixture);
  // Two films of one size would be copies of each other. An empty `free` box is valid MP4 padding.
  const revised = Buffer.concat([film, Buffer.from([0, 0, 0, 8]), Buffer.from("free")]);
  const timeline = (lines: readonly string[]): string => `${JSON.stringify({
    schema_version: 3,
    meta: { title: "雨夜回响" },
    sources: { film: "../sources/source.mp4" },
    video: [{ id: "v1", source: "film", in: 0, out: 4 }],
    audio: { narration: lines.map((text, index) => ({ id: `n${String(index + 1)}`, at: index * 2, file: `tts/n${String(index + 1)}.wav`, duration: 1.8, text })) },
    subtitles: lines.map((text, index) => ({ id: `s${String(index + 1)}`, start: index * 2, end: index * 2 + 1.8, text }))
  }, null, 2)}\n`;
  const check = (media: string, timelineName: string, bytes: number): string => `${JSON.stringify({
    schema_version: 1,
    ok: true,
    media,
    timeline: timelineName,
    checks: {
      container_valid: { status: "pass", detail: "container is readable", evidence: { size_bytes: bytes } },
      subtitle_and_timing: { status: "pass", detail: "no overlaps", evidence: {} }
    },
    review_hints: []
  }, null, 2)}\n`;
  // In the order the Agent made them, a minute apart.
  const files: readonly (readonly [string, string | Buffer])[] = [
    ["sources/source.mp4", film],
    ["work/timeline.json", timeline(["第一版第一句，雨夜里很安静。", "第一版第二句，他什么也没有说。"])],
    ["work/out/final.mp4", film],
    ["work/check.json", check("out/final.mp4", "timeline.json", film.length)],
    ["work/timeline_v2.json", timeline(revisedRecapLines)],
    ["work/out/final_v2.mp4", revised],
    ["work/check_v2.json", check("out/final_v2.mp4", "timeline_v2.json", revised.length)],
    ["work/out/prev_final.mp4", film]
  ];
  const start = Date.now() / 1_000 - files.length * 60;
  for (const [index, [name, content]] of files.entries()) {
    const path = join(project, name);
    await writeFile(path, content);
    await utimes(path, start + index * 60, start + index * 60);
  }
}
