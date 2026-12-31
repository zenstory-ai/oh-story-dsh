import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  nativeBatchPrompt,
  nativeCompositionPrompt,
  nativeMusicProductionPrompt,
  nativeProductionPrompt,
  nativeVisualImagePromptRequest
} from "../src/client/production-prompts.js";
import { parseEpisodeProduction } from "../src/client/drama-production.js";
import { createPendingJob, queuedItemForJob, referencesForTarget, type ProductionMediaVersion } from "../src/client/production-runtime.js";
import { dshDramaSkillContent } from "../src/skill-provider.js";

const dramaRoot = resolve(import.meta.dirname, "../../knowledge/drama/skills");
const episodeDirectory = "剧集/EP001";
const production = parseEpisodeProduction({
  [`${episodeDirectory}/分镜.md`]: `## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n### 冻结关键帧提示词\n> 江辰站在旧门外。`
}, episodeDirectory);
const videoSources = [
  { shotId: "SHOT-EP001-001", sourceId: "MOTION-EP001-001", kind: "video" as const, path: "one.mp4" },
  { shotId: "SHOT-EP001-002", sourceId: "MOTION-EP001-002", kind: "video" as const, path: "two.mp4" }
];

const produceSkill = dshDramaSkillContent("short-drama-produce", "", dramaRoot);
const editSkill = dshDramaSkillContent("short-drama-edit", "", dramaRoot);
const uuid = "3f2b8c1e-9a4d-4c7b-8e21-5d6f7a8b9c0d";
const groupedProduction = parseEpisodeProduction({
  [`${episodeDirectory}/分镜.md`]: [
    "## SHOT-EP001-001 · 抬头",
    "- 时长：4s",
    "## SHOT-EP001-002 · 转身",
    "- 时长：4s",
    "## SHOT-EP001-003 · 推门",
    "- 时长：3s"
  ].join("\n"),
  [`${episodeDirectory}/视频提示词.md`]: [
    "## MOTION-EP001-001 · 抬头",
    "- 分镜：SHOT-EP001-001",
    "### 可复制提示词",
    "> Look up.",
    "## MOTION-EP001-002 · 转身",
    "- 分镜：SHOT-EP001-002",
    "### 可复制提示词",
    "> Turn around.",
    "## MOTION-EP001-003 · 推门",
    "- 分镜：SHOT-EP001-003",
    "### 可复制提示词",
    "> Push the door.",
    "## GROUP-EP001-01 · 抬头接转身",
    "- 成员：MOTION-EP001-001、MOTION-EP001-002",
    "### 可复制提示词",
    "> Continuous look-up into turn."
  ].join("\n")
}, episodeDirectory);

/** Every fixed rule the workbench messages used to carry, in the words the model still reads. */
const PRODUCE_RULES = [
  "只使用当前 DSH Preset 可见的工具；所有文件、网络、生成和命令操作继续遵守 DSH 权限与审批",
  "消息只表达“准备预览”，不构成看到预览后的生产确认",
  "只准备消息里的这一项或这一批，不运行 Provider",
  "不得 confirm 或 run",
  "按硬闸门建立临时 job 并执行 prepare，在 Chat 中完整展示提示词原文、adapter、模型/profile、数量、参数、references、outputs 与 overwrite",
  "批量还要展示逐项的提示词、输出和成本边界",
  "用户在后续消息明确确认这份预览后，才可调用 oh_story_production track_job 登记同一个任务 ID，并运行 Provider",
  "批量时 targetId 填 BATCH-KEYFRAMES（关键帧）或 BATCH-VIDEOS（视频），expectedOutputs 填确认生成的数量",
  "换了参数、数量或对象，就重新展示并重新确认",
  "配乐同样先 prepare、展示、等确认，但不调用 oh_story_production track_job",
  "就调用 oh_story_production cancel_job，带上同一个任务 ID",
  "消息写明生成服务还没连接时，第一句就告诉创作者：现在还不能生成",
  "不要问是否确认、不要登记任务，也不要运行 Provider",
  "打开、搜索或用脚本读取 DSH 的 .credentials.yaml、.env",
  "每个输出文件名必须同时包含投产对象 ID 与任务 ID",
  "图片 openai-image，视频 seedance，配乐 minimax-music；实际配置与模型以当前 DSH 运行环境为准",
  "reference_bindings 必须与该条目逐槽一致",
  "只作核对，不是生产输入快照；条目里没有声明的不要直接加进 job，确需使用时先请拥有该条目的阶段修订文档",
  "起始帧与结束帧的角色只取自来源条目自己「输入参考图」各槽位记录的用途（起始帧／结束帧）：SHOT-* 看《分镜.md》，MOTION-* 看《视频提示词.md》",
  "目标方言用 first_frame／last_frame 位置承接这组输入时，结束帧只进 last_frame，绝不降级成普通参考图",
  "方言要求整组走多槽参考时（如 MiniMax H3 的 full-reference：首尾帧输入与参考输入互斥，起始帧、结束帧都随整组以 reference_image 送入）",
  "并在预览里写明结束帧将作为参考图送入，或先请分镜 owner 取舍",
  "MOTION-* 的「参考音频」不混入「输入参考图」",
  "role 固定为 reference_audio，character 逐字照抄该行「角色」，音频顺序仍独立从 1 编号",
  "内置 seedance 与 minimax-h3 在所选模型支持时默认承接 reference_audio",
  "自定义外部 adapter profile 未显式声明支持 reference_audio 时必须在提交前失败，不能直接丢弃或把音频当图片",
  "分镜.md 的 SHOT-* 只产出起始帧；要产出结束帧，先由图片提示词阶段建立独立的 IMG-* 条目再投产"
];
const EDIT_RULES = [
  "它不授权任何付费生成",
  "显式选源优先于自动结果），不得自行换序或替换",
  "先写剪辑单再渲染",
  "字幕逐字取自剧本.md",
  "静帧的来源逐字使用给出的 SHOT-* 或 IMG-*",
  "须先量出真实有声区间并据此排时长，不能截断台词",
  "剪辑单记录素材取舍、入出点、后期处理与交付规格，不改写剧本、分镜或视频提示词的语义；不要退回去生成新素材。",
  "静帧段来源写分镜里的 SHOT-* 或图片提示词里的 IMG-*",
  "不得因为省钱、失败或排队自行把视频改成静帧",
  "同一镜用了 SHOT-* 可同时覆盖对应 MOTION-*",
  "第一个「## CUT-」之前",
  "写明属于文件缺失、质量不可用还是叙事取舍",
  "在该 CUT 写明「- 重放：<叙事理由>」",
  "check 报出的问题先改文档再重跑",
  "同宽高比但分辨率或帧率不同的视频素材由 check 提醒、render 自动缩放并转换帧率至交付规格",
  "静帧则按交付规格等比铺满、居中裁切并按运镜出画",
  "静帧来源入点写 0.00、出点等于时长（硬下限为 2 帧即 24fps 下 0.08 秒，短于 0.50 秒会列入提醒）",
  "只用剪辑单支持的固定、推近、拉远或平移写法",
  "新文件写到 剧集/<EP>/制作成果/成片/规格统一/——这是剪辑阶段自己的中间文件，不放在生产阶段的原素材旁边、不覆盖已生产的素材",
  "文件名也不沿用原文件里的任务 ID",
  "把「来源」改指新文件",
  "默认的硬字幕路线以及普通「字卡」的 ffmpeg 降级路线需要带 libass 的 ffmpeg，缺 libass 时如实报出，不要悄悄去掉字幕",
  "--screen-text-mode auto", "--screen-text-mode ffmpeg", "--screen-text-mode off", "--overlay-renderer",
  "只有创作者明确同意这次安装",
  "不要擅自删除剪辑单里已有的普通「字卡」或「画面文字」行",
  "剪辑单的「声音」行只是记录，render 不执行它",
  "混入「音效」「配音」「环境声」行",
  "配音可用负起点做 J-cut，也可跨切点做 L-cut",
  "音频编码为 AAC 192k、48 kHz，然后才替换 剧集/<EP>/制作成果/成片/成片.mp4，并把命令记进剪辑单；重新 render 会覆盖成片，这些步骤要重做",
  "最后对交付的这份成片.mp4 运行 edit_tool.py verify",
  "「未测」项照实写未测",
  "不要把「没测」写成「通过」",
  "所有命令和写入继续遵守 DSH 权限与审批，不得伪造成功"
];

/** The message without the list of shots, which may be as long as the episode. */
const withoutShots = (prompt: string): string => prompt.split("\n镜头：\n")[0]!;

describe("DSH-native production prompts", () => {
  it.each(PRODUCE_RULES)("keeps in the short-drama-produce Skill text: %s", (rule) => {
    expect(produceSkill).toContain(rule);
  });

  it.each(EDIT_RULES)("keeps in the short-drama-edit Skill text: %s", (rule) => {
    expect(editSkill).toContain(rule);
  });

  it("asks for one keyframe in the creator's words, with the target, the place and the 任务 ID", () => {
    const job = createPendingJob({ id: uuid, targetId: "SHOT-EP001-001", kind: "image", prompt: "江辰站在旧门外。" });
    expect(nativeProductionPrompt(production, job, [])).toBe(`/short-drama-produce

准备生成：第 1 集 · 镜头 01「门外停步」的关键帧。先给我看参数和费用，我确认后再开始。
对象：SHOT-EP001-001
放到：剧集/EP001/制作成果/SHOT-EP001-001
任务 ID：${uuid}
文件名带上任务 ID；确认后先登记任务再生成。`);
  });

  it("sends every message short, free of system words, and every paid one with the confirmation first", () => {
    const longTitle = "他推开那扇二十年没有人碰过的旧木门然后停在原地不敢再往前走一步";
    const episode = parseEpisodeProduction({
      [`${episodeDirectory}/分镜.md`]: `## SHOT-EP001-008 · ${longTitle}\n- 时长：4s\n\n### 冻结关键帧提示词\n> 门。`,
      [`${episodeDirectory}/图片提示词.md`]: `## IMG-EP001-DOOR · ${longTitle}\n\n### 可复制提示词\n> 门。`
    }, episodeDirectory);
    const job = (targetId: string, kind: "image" | "video" | "composition") => createPendingJob({ id: uuid, targetId, kind, prompt: "门。" });
    const paid = [
      nativeProductionPrompt(episode, job("SHOT-EP001-008", "image"), []),
      nativeProductionPrompt(episode, job("SHOT-EP001-008", "video"), []),
      nativeProductionPrompt(episode, job("IMG-EP001-DOOR", "image"), []),
      nativeProductionPrompt(groupedProduction, job("GROUP-EP001-01", "video"), []),
      nativeBatchPrompt(episode, job("BATCH-KEYFRAMES", "image"), [{ id: "SHOT-EP001-008" }]),
      nativeBatchPrompt(groupedProduction, job("BATCH-VIDEOS", "video"), [{ id: "GROUP-EP001-01" }]),
      nativeMusicProductionPrompt(episode, { id: "MUSIC-EP001-01", title: longTitle })
    ];
    for (const prompt of paid) expect(prompt).toContain("先给我看参数和费用，我确认后再开始。");
    // Said in the message too, as the creator's own copy of the Skill may leave it out. Music has no 任务 ID.
    for (const prompt of paid) expect(prompt.includes("文件名带上任务 ID；确认后先登记任务再生成。")).toBe(!prompt.includes("MUSIC-"));
    const free = [
      nativeCompositionPrompt(episode, job(episodeDirectory, "composition"), videoSources),
      nativeVisualImagePromptRequest(episode, { id: "VISUAL-CHAR-JIANGCHEN", title: longTitle, path: `${episodeDirectory}/视觉设定.md` })
    ];
    for (const prompt of [...paid, ...free]) {
      expect([...withoutShots(prompt)].length, prompt).toBeLessThanOrEqual(200);
      expect(prompt).not.toMatch(/provider|adapter|source_entry|\bconfirm\b|\brun\b/iu);
    }
  });

  it("labels the 任务 ID so the DSH Queue row is matched to its job", () => {
    const image = createPendingJob({ id: uuid, targetId: "SHOT-EP001-001", kind: "image", prompt: "门。" });
    const composition = createPendingJob({ id: uuid, targetId: episodeDirectory, kind: "composition", prompt: "合成" });
    for (const preview of [
      nativeProductionPrompt(production, image, []),
      nativeBatchPrompt(production, image, [{ id: "SHOT-EP001-001" }]),
      nativeCompositionPrompt(production, composition, videoSources)
    ]) expect(queuedItemForJob(uuid, [{ id: "row", preview }])?.id).toBe("row");
  });

  it("lists only the reference pictures the creator chose", () => {
    const job = createPendingJob({ id: uuid, targetId: "SHOT-EP001-001", kind: "video", prompt: "收手。" });
    const picked: ProductionMediaVersion = { id: "r", targetId: "IMG-JIANGCHEN", kind: "image", url: "/media", path: "剧集/EP001/制作成果/IMG-JIANGCHEN/reference.png" };
    expect(nativeProductionPrompt(production, job, [picked])).toContain(`\n我选的参考图：\n${picked.path!}`);
    expect(nativeProductionPrompt(production, job, [])).not.toContain("参考图");
  });

  it("lists a batch by shot instead of repeating every prompt, each GROUP once", () => {
    const job = createPendingJob({ id: uuid, targetId: "BATCH-VIDEOS", kind: "video", prompt: "batch", expectedOutputs: 2 });
    const prompt = nativeBatchPrompt(groupedProduction, job, [{ id: "SHOT-EP001-001" }, { id: "SHOT-EP001-002" }, { id: "MOTION-EP001-003" }]);
    expect(prompt).toContain("准备生成：第 1 集 · 2 个视频。");
    expect(prompt.split("\n镜头：\n")[1]).toBe("GROUP-EP001-01 · 镜头 01、02「抬头接转身」\nMOTION-EP001-003 · 镜头 03「推门」");
    expect(prompt).not.toContain("Look up.");
  });

  it("resolves a shot's video to its GROUP-* or MOTION-* entry", () => {
    const video = (targetId: string) => nativeProductionPrompt(groupedProduction, createPendingJob({ id: uuid, targetId, kind: "video", prompt: "x" }), []);
    expect(video("SHOT-EP001-001")).toContain("镜头 01、02「抬头接转身」的视频");
    expect(video("SHOT-EP001-001")).toContain("放到：剧集/EP001/制作成果/GROUP-EP001-01");
    expect(video("SHOT-EP001-003")).toContain("对象：MOTION-EP001-003");
  });

  it("hands assembly the creator's order, sources and storyboard durations", () => {
    const composition = createPendingJob({ id: "compose-static", targetId: episodeDirectory, kind: "composition", prompt: "合成" });
    const prompt = nativeCompositionPrompt(production, composition, [
      { shotId: "SHOT-EP001-001", sourceId: "SHOT-EP001-001", kind: "image", path: "制作成果/SHOT-EP001-001/key.png", durationSeconds: 4 },
      { shotId: "SHOT-EP001-002", sourceId: "IMG-EP001-DOOR", kind: "image", path: "制作成果/IMG-EP001-DOOR/door.webp", durationSeconds: 2.5 },
      videoSources[1]!
    ]);
    expect(prompt).toMatch(/^\/short-drama-edit/u);
    expect(prompt).toContain("剪辑单：剧集/EP001/剪辑单.md\n放到：剧集/EP001/制作成果/成片");
    expect(prompt).toContain("1. SHOT-EP001-001 → SHOT-EP001-001 · 静帧 · 制作成果/SHOT-EP001-001/key.png · 分镜时长 4 秒");
    expect(prompt).toContain("2. SHOT-EP001-002 → IMG-EP001-DOOR · 静帧 · 制作成果/IMG-EP001-DOOR/door.webp · 分镜时长 2.5 秒");
    expect(prompt).toContain("3. SHOT-EP001-002 → MOTION-EP001-002 · 视频 · two.mp4");
  });

  it("ends an external mix with the constant-gain loudness pass the pinned render runs", async () => {
    // Pin render's own constant-gain + alimiter loudness pass and audio encode, then hold both languages of the overlay to them.
    const tool = await readFile(resolve(dramaRoot, "short-drama-edit/scripts/edit_tool.py"), "utf8");
    expect(tool).toContain("DEFAULT_TRUE_PEAK_DBTP = -1.5");
    expect(tool).toContain('return f"volume={gain:.2f}dB:precision=float", None');
    expect(tool).toContain("alimiter=limit=");
    expect(tool).toContain('"-c:a", "aac", "-b:a", "192k", "-ar", "48000"');

    expect(editSkill).toContain("施加恒定 volume 增益以保住停顿安静，仅当叠加增益后会超真峰上限默认 -1.5 dBTP 时才串接 alimiter 限峰");
    expect(editSkill).toContain("ends as render does with whole-film constant-gain loudness normalisation to the declared 交付响度 (measure LUFS/true peak, apply constant `volume` gain so silences stay quiet, chain `alimiter` only when peaks would cross the true-peak ceiling default -1.5 dBTP with a one-time make-up pass, and re-encode audio as AAC 192k at 48 kHz), and only then replaces 剧集/<EP>/制作成果/成片/成片.mp4");
  });

  it("writes 未采用镜头 in the exact form the pinned edit_tool.py accepts", async () => {
    // Pin the upstream parser, then hold both forms in the edit overlay to it.
    const tool = await readFile(resolve(dramaRoot, "short-drama-edit/scripts/edit_tool.py"), "utf8");
    expect(tool).toContain("UNUSED_LINE = re.compile(");
    expect(tool).toContain("unused.extend(_split_unused_items(unused_match.group(1)))");
    expect(tool).toContain(String.raw`r"^((?:MOTION|GROUP|SHOT|IMG)-[\w-]+)\s*([（(])(.*)$"`);
    const unusedLine = /^-\s*未采用镜头：\s*(.*)$/u;
    const unusedItem = /^((?:MOTION|GROUP|SHOT|IMG)-[\w-]+)\s*[（(]理由[：:]\s*(.+?)[）)]$/u;

    const templates = [...editSkill.matchAll(/- 未采用镜头：[^`」\n]+/gu)].map(([template]) => template);
    expect(templates).toHaveLength(2);
    for (const template of templates) {
      // Fill the placeholders the way a real cut list would.
      let counter = 0;
      const line = template
        .replaceAll("MOTION-…", () => `MOTION-EP001-00${String(++counter)}`)
        .replaceAll("GROUP-…", () => `GROUP-EP001-0${String(++counter)}`)
        .replaceAll("SHOT-…", () => `SHOT-EP001-00${String(++counter)}`)
        .replaceAll("…", "尚未生产");
      const items = unusedLine.exec(line)?.[1]?.split("；").map((item) => item.trim()).filter((item) => item !== "") ?? [];
      expect(items.length).toBeGreaterThanOrEqual(3);
      for (const item of items) expect(unusedItem.exec(item)?.[2]?.trim(), item).toBeTruthy();
    }
  });

  it("routes a setting without a picture prompt to /short-drama-image-prompts, and music without a 任务 ID", () => {
    const visualPrompt = nativeVisualImagePromptRequest(production, { id: "VISUAL-CHAR-JIANGCHEN", title: "江辰", path: `${episodeDirectory}/视觉设定.md` });
    expect(visualPrompt).toMatch(/^\/short-drama-image-prompts/u);
    expect(visualPrompt).toContain("对象：VISUAL-CHAR-JIANGCHEN");
    expect(visualPrompt).toContain(`写到：${episodeDirectory}/图片提示词.md`);
    const musicPrompt = nativeMusicProductionPrompt(production, { id: "MUSIC-EP001-01", title: "监控室悬疑铺底" });
    expect(musicPrompt).toMatch(/^\/short-drama-produce/u);
    expect(musicPrompt).toContain("对象：MUSIC-EP001-01");
    // Music is never on the task board, so it must not look like a tracked job.
    expect(musicPrompt).not.toContain("任务 ID");
  });

  it("adds explicit cross-episode image references without accepting videos as reference images", () => {
    const image: ProductionMediaVersion = {
      id: "workspace:ep2-image",
      targetId: "IMG-EP002-HERO",
      kind: "image",
      url: "/media/image",
      path: "剧集/EP002/制作成果/IMG-EP002-HERO/hero.png"
    };
    const video: ProductionMediaVersion = { ...image, id: "workspace:ep2-video", kind: "video", url: "/media/video", path: "剧集/EP002/制作成果/SHOT-EP002-001/shot.mp4" };
    expect(referencesForTarget("SHOT-EP001-001", production, [], {}, [image, video], {
      "SHOT-EP001-001": [image.id, video.id]
    })).toEqual([image]);
  });
});
