import { describe, expect, it } from "vitest";
import {
  creatorDocumentPaths,
  deduplicateEpisodeAssets,
  episodeDirectoryForPath,
  episodeDocumentToReveal,
  normalizeAssetTitle,
  parseCutList,
  parseEpisodeAspect,
  parseEpisodeProduction,
  parseEpisodeTitle,
  parseImagePrompts,
  parseMusicPrompts,
  parseScreenplayScenes,
  parseStoryboard,
  parseVideoGroups,
  parseVideoPrompts,
  productionCompleteness,
  productionDocumentContent,
  productionKnownTargets,
  resolveMediaTargetIds,
  targetDisplayName
} from "../src/client/drama-production.js";

import { reconcileSequence } from "../src/client/production-runtime.js";
import { zhI18n } from "./support/i18n.js";

const episode = "剧集/EP001";
const storyboard = `# EP001 分镜

## SHOT-EP001-001 · 门外停步
- 来源：EP001-SC001
- 时长：4s
- 目的：先停住，再揭示门内声音。
- 景别/机位：中近景，轻微低机位。
- 起点：右手悬在门把上方。
- 终点：手收回。
- 图片提示词项：IMG-JIANGCHEN-SHEET《江辰角色板》；IMG-OLD-DOOR《旧门场景板》。

### 冻结关键帧提示词
> 江辰站在旧门外，右手悬停。

## 说明
不是镜头。
`;

const imagePrompts = `# 图片提示词

## IMG-JIANGCHEN-SHEET · 江辰角色板
- 用途：锁定人物造型。
- 参考：无。

### 可复制提示词
> 窄长眼，左眉尾旧疤。

## IMG-OLD-DOOR · 旧门场景板
- 用途：锁定门外空间。

### 可复制提示词
> 旧木门，黄铜门把。
`;

const videoPrompts = `# 视频提示词

## MOTION-EP001-001 · 门外停步
- 分镜：SHOT-EP001-001
- 时长：4 秒
- 起始帧：冻结关键帧。
- 终点：右手收回。

### 可复制提示词
> 从悬停开始，人物缓慢收回右手。
`;

describe("short-drama production projection", () => {
  it("recognizes episode creator documents and keeps their canonical order", () => {
    expect(episodeDirectoryForPath("剧集/EP001/分镜.md")).toBe(episode);
    expect(episodeDirectoryForPath("交付/EP001/a.mp4")).toBeUndefined();
    expect(creatorDocumentPaths([
      { path: `${episode}/视频提示词.md` },
      { path: `${episode}/notes.txt` },
      { path: `${episode}/剧本.md` },
      { path: `${episode}/分镜.md` },
      { path: "剧集/EP002/剧本.md" },
      { path: "剧集/EP002/分镜.md" }
    ], episode)).toEqual([`${episode}/剧本.md`, `${episode}/分镜.md`, `${episode}/视频提示词.md`]);
  });

  it("parses stable shots, prompts and cross-document references", () => {
    const shot = parseStoryboard(`${episode}/分镜.md`, storyboard)[0];
    expect(shot).toMatchObject({
      id: "SHOT-EP001-001",
      title: "门外停步",
      source: "EP001-SC001",
      durationSeconds: 4,
      start: "右手悬在门把上方。",
      end: "手收回。",
      references: ["IMG-JIANGCHEN-SHEET", "IMG-OLD-DOOR"],
      keyframePrompt: "江辰站在旧门外，右手悬停。"
    });
    expect(parseImagePrompts(`${episode}/图片提示词.md`, imagePrompts)[0]).toMatchObject({
      id: "IMG-JIANGCHEN-SHEET",
      kind: "character",
      prompt: "窄长眼，左眉尾旧疤。"
    });
    expect(parseVideoPrompts(`${episode}/视频提示词.md`, videoPrompts)[0]).toMatchObject({
      id: "MOTION-EP001-001",
      shotId: "SHOT-EP001-001",
      durationSeconds: 4,
      prompt: "从悬停开始，人物缓慢收回右手。"
    });
  });

  it("projects all documents without turning the projection into a second source of truth", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: "## EP001-SC001 内 · 门外 · 夜\n江辰：我回来了。",
      [`${episode}/分镜.md`]: storyboard,
      [`${episode}/图片提示词.md`]: imagePrompts,
      [`${episode}/视频提示词.md`]: videoPrompts,
      [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：VISUAL-CHAR-JIANGCHEN\n- 识别锚点：左眉尾旧疤。"
    }, episode);
    expect(production.shots).toHaveLength(1);
    expect(production.shots[0]?.motion?.id).toBe("MOTION-EP001-001");
    expect(production.targets.get("EP001-SC001")?.path).toBe(`${episode}/剧本.md`);
    expect(production.targets.get("IMG-JIANGCHEN-SHEET")?.path).toBe(`${episode}/图片提示词.md`);
    expect(production.visualAssets[0]).toMatchObject({ title: "江辰", kind: "character" });
    expect(production.protocolVersion).toBe("short-drama/v1");
    expect(production.diagnostics).toEqual([]);
    expect(productionCompleteness(production.shots[0]!)).toEqual({ keyframe: true, motion: true, references: true, complete: true });
  });

  it("reports malformed, duplicate and unresolved protocol relationships instead of silently dropping them", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: "## EP001-SC001 内 · 门外 · 夜",
      [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：BAD_ID\n- 识别锚点：左眉尾旧疤。",
      [`${episode}/分镜.md`]: `## SHOT EP001 001 · 错误标题\n\n## SHOT-EP001-001 · A\n- 来源：EP001-SC404\n- 参考：IMG-MISSING\n\n## SHOT-EP001-001 · B`,
      [`${episode}/图片提示词.md`]: "",
      [`${episode}/视频提示词.md`]: `## MOTION-EP001-001 · A\n- 分镜：SHOT-EP001-404\n\n## MOTION-EP001-002 · B`
    }, episode);
    expect(new Set(production.diagnostics.map((item) => item.code))).toEqual(new Set([
      "duplicate_id",
      "invalid_visual_id",
      "malformed_heading",
      "motion_without_shot",
      "unknown_motion_shot",
      "unknown_reference",
      "unknown_source"
    ]));
    expect(production.diagnostics.every((item) => item.line > 0)).toBe(true);
  });

  it("aligns with upstream v0.13.0 输入参考图, bare category dividers, and zero false generated_visual_id warnings", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: "## EP001-SC001 内 · 门外 · 夜\n许棠停步。",
      [`${episode}/视觉设定.md`]: [
        "## 人物",
        "人物总览说明。",
        "",
        "## 人物 · 许棠",
        "- 外观特征：窄长眼、左眉尾旧疤。",
        "",
        "## 地点",
        "",
        "## 地点 · 旧走廊",
        "- 外观特征：冷青色日光灯。"
      ].join("\n"),
      [`${episode}/图片提示词.md`]: "## IMG-XUTANG · 许棠\n- 用途：外貌\n### 可复制提示词\n> 窄长眼。",
      [`${episode}/分镜.md`]: [
        "## SHOT-EP001-001 · 门外停步",
        "- 来源：EP001-SC001",
        "- 时长：4s",
        "- 输入参考图：PLAN-LOOK（顺序：1）· IMG-XUTANG《许棠》（用途：外貌；控制：面部）；REF-01（顺序：2）· 输入/door.png《旧门》（用途：空间布局）",
        "### 首帧提示词",
        "> 许棠站在旧门外。"
      ].join("\n")
    }, episode);

    expect(production.visualAssets.map((item) => item.title)).toEqual(["许棠", "旧走廊"]);
    expect(production.diagnostics).toEqual([]);
    expect(production.shots[0]?.references).toEqual(["IMG-XUTANG", "REF-01"]);
    expect(productionCompleteness(production.shots[0]!).references).toBe(true);
  });
});

describe("文稿 following the episode picker", () => {
  const files = [
    "剧集/EP001/分镜.md", "剧集/EP002/分镜.md", "剧集/EP002/剧本.md", "剧集/EP003/视觉设定.md", "设定/人物.md"
  ].map((path) => ({ path, kind: "text" }));

  it("keeps a document of this episode and any project-level document", () => {
    expect(episodeDocumentToReveal(files, "剧集/EP002", "剧集/EP002/分镜.md")).toBeUndefined();
    expect(episodeDocumentToReveal(files, "剧集/EP002", "设定/人物.md")).toBeUndefined();
    expect(episodeDocumentToReveal(files, undefined, "剧集/EP001/分镜.md")).toBeUndefined();
  });

  it("opens the same document of the picked episode, then its screenplay, then its first text", () => {
    expect(episodeDocumentToReveal(files, "剧集/EP002", "剧集/EP001/分镜.md")).toBe("剧集/EP002/分镜.md");
    expect(episodeDocumentToReveal(files, "剧集/EP002", "剧集/EP001/视频提示词.md")).toBe("剧集/EP002/剧本.md");
    expect(episodeDocumentToReveal(files, "剧集/EP003", undefined)).toBe("剧集/EP003/视觉设定.md");
    expect(episodeDocumentToReveal(files, "剧集/EP004", "剧集/EP001/分镜.md")).toBeUndefined();
  });

  it("never opens media as a document", () => {
    const media = [{ path: "剧集/EP005/制作成果/成片/成片.mp4", kind: "video" }];
    expect(episodeDocumentToReveal(media, "剧集/EP005", undefined)).toBeUndefined();
  });
});

describe("storyboard contract regressions", () => {
  it("reads shot references from the contract field 图片提示词项", () => {
    const shots = parseStoryboard(`${episode}/分镜.md`, storyboard);
    expect(shots[0]?.references).toEqual(["IMG-JIANGCHEN-SHEET", "IMG-OLD-DOOR"]);
    expect(productionCompleteness(shots[0]!).references).toBe(true);
  });

  it("still accepts the legacy 参考 spelling", () => {
    const shots = parseStoryboard(`${episode}/分镜.md`, "## SHOT-A-001 · x\n- 参考：IMG-ONE。\n");
    expect(shots[0]?.references).toEqual(["IMG-ONE"]);
  });

  it("does not raise malformed_heading for a separator the parser accepts", () => {
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001·门外停步\n- 时长：4s\n"
    }, episode);
    expect(production.shots.map((shot) => shot.id)).toEqual(["SHOT-EP001-001"]);
    expect(production.diagnostics.filter((item) => item.code === "malformed_heading")).toEqual([]);
  });

  it("still reports a heading that carries the prefix but no parsable ID", () => {
    const production = parseEpisodeProduction({ [`${episode}/分镜.md`]: "## SHOT 待补编号\n" }, episode);
    expect(production.diagnostics.map((item) => item.code)).toContain("malformed_heading");
  });

  it("says a declared VISUAL id was rejected instead of claiming it is missing", () => {
    const production = parseEpisodeProduction({
      [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：VISUAL_CHAR_JIANGCHEN\n- 识别锚点：左眉尾旧疤。\n"
    }, episode);
    const diagnostic = production.diagnostics.find((item) => item.code === "invalid_visual_id");
    expect(zhI18n.text(diagnostic!.message)).toBe("江辰 的 “- ID：VISUAL_CHAR_JIANGCHEN” 格式无效，已回退为按标题生成的 ID；请写成 VISUAL- 加大写字母、数字或连字符。");
    expect(production.diagnostics.map((item) => item.code)).not.toContain("generated_visual_id");
  });
});

describe("storyboard scene sources (Drama Skills 0.6.5, #100)", () => {
  const screenplay = "## EP001-SC001 内 · 门外 · 夜\n\n## EP001-SC002 内 · 走廊 · 夜";

  it("resolves every scene ID named by 来源, including quotes and 、-joined lists", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: screenplay,
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · A\n- 来源：EP001-SC001 「你先进去」、EP001-SC002\n"
    }, episode);
    expect(production.shots[0]?.sceneIds).toEqual(["EP001-SC001", "EP001-SC002"]);
    expect(production.targets.get("EP001-SC002")?.path).toBe(`${episode}/剧本.md`);
    expect(production.targets.get("EP001-SC001")?.id).toBe("EP001-SC001");
    expect(production.diagnostics.filter((item) => item.code === "unknown_source")).toEqual([]);
  });

  it("names the one scene ID the screenplay lacks instead of rejecting the whole field", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: screenplay,
      [`${episode}/分镜.md`]: "## SHOT-EP001-002 · B\n- 来源：EP001-SC002、EP001-SC404\n"
    }, episode);
    expect(production.diagnostics.filter((item) => item.code === "unknown_source").map((item) => zhI18n.text(item.message)))
      .toEqual(["SHOT-EP001-002 的来源 EP001-SC404 在剧本中不存在。"]);
    expect(production.targets.has("EP001-SC002")).toBe(true);
  });

  it("keeps matching a 来源 that names no scene ID against the whole heading", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: "## 序幕 · 夜",
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · A\n- 来源：序幕\n\n## SHOT-EP001-002 · B\n- 来源：尾声\n"
    }, episode);
    expect(production.shots.map((shot) => shot.sceneIds)).toEqual([[], []]);
    expect(production.targets.get("序幕")?.path).toBe(`${episode}/剧本.md`);
    expect(production.diagnostics.filter((item) => item.code === "unknown_source").map((item) => zhI18n.text(item.message)))
      .toEqual(["SHOT-EP001-002 的来源 尾声 在剧本中不存在。"]);
  });
});

describe("Drama Skills 0.12.0 creator field names and multi-shot groups", () => {
  it("parses 首帧提示词, 开场画面/动作过程, 0.12 asset purposes and valid GROUP-* sections", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: "## EP001-SC001 内 · 门外 · 夜\n江辰停步。",
      [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：VISUAL-CHAR-JIANGCHEN\n- 外观特征：左眉尾旧疤。\n- 提示词名称：Jiangchen\n",
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 来源：EP001-SC001\n- 时长：4s\n- 动作：右手收回。\n- 出场设定：《视觉设定.md》·人物「江辰」\n\n### 首帧提示词\n> 江辰站在旧门外。\n",
      [`${episode}/图片提示词.md`]: [
        "## IMG-CHAR-A · 江辰",
        "- 用途：外貌",
        "### 可复制提示词",
        "> 人物参考。",
        "## IMG-ROOM-A · 走廊",
        "- 用途：空间布局",
        "### 可复制提示词",
        "> 空间参考。",
        "## IMG-ITEM-A · 钥匙",
        "- 用途：主体",
        "### 可复制提示词",
        "> 物件参考。",
        "## IMG-WET-A · 雨衣湿透",
        "- 用途：造型状态",
        "### 可复制提示词",
        "> 状态参考。"
      ].join("\n"),
      [`${episode}/视频提示词.md`]: [
        "## MOTION-EP001-001 · 门外停步",
        "- 分镜：SHOT-EP001-001",
        "- 时长：4s",
        "- 开场画面：A lean man at an old door.",
        "- 动作过程：悬停 → 收回右手",
        "### 可复制提示词",
        "> He pulls his hand back.",
        "",
        "## GROUP-EP001-01 · 门外连镜",
        "- 成员：MOTION-EP001-001",
        "",
        "## 成片配乐与主题曲",
        "- 曲风：悬疑低频。"
      ].join("\n")
    }, episode);
    expect(production.shots[0]?.keyframePrompt).toBe("江辰站在旧门外。");
    expect(production.shots[0]?.motion).toMatchObject({
      startFrame: "A lean man at an old door.",
      end: "悬停 → 收回右手"
    });
    expect(production.assets.map((asset) => [asset.id, asset.kind])).toEqual([
      ["IMG-CHAR-A", "character"],
      ["IMG-ROOM-A", "scene"],
      ["IMG-ITEM-A", "prop"],
      ["IMG-WET-A", "state"]
    ]);
    expect(production.diagnostics).toEqual([]);
  });

  it("reports a malformed GROUP heading without rejecting valid GROUP-* IDs", () => {
    const production = parseEpisodeProduction({
      [`${episode}/视频提示词.md`]: "## GROUP 待补编号\n"
    }, episode);
    expect(production.diagnostics.map((item) => item.code)).toContain("malformed_heading");
  });
});

describe("Drama Skills 0.13.0 bold keys, GROUP-* linkage, and MUSIC-* entries", () => {
  it("strips surrounding ** / __ from bullet field keys and colon-wrapped bold keys", () => {
    const production = parseEpisodeProduction({
      [`${episode}/剧本.md`]: "## EP001-SC001 内 · 监控室 · 夜\n江辰盯住屏幕。",
      [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- **ID**：VISUAL-CHAR-JIANGCHEN\n- **外观特征：** 左眉尾旧疤。",
      [`${episode}/分镜.md`]: [
        "## SHOT-EP001-001 · 监控室停步",
        "- **来源**：EP001-SC001",
        "- **时长：** 4s",
        "- __景别/机位__：中近景",
        "- **图片提示词项**：IMG-CHAR-A",
        "### 首帧提示词",
        "> 江辰站在监控室。"
      ].join("\n"),
      [`${episode}/图片提示词.md`]: [
        "## IMG-CHAR-A · 江辰",
        "- **用途**：外貌",
        "- **核心提示词**：窄长眼，左眉尾旧疤。"
      ].join("\n"),
      [`${episode}/视频提示词.md`]: [
        "## MOTION-EP001-001 · 监控室停步",
        "- **分镜**：SHOT-EP001-001",
        "- **时长**：4s",
        "- **开场画面**：Man in control room.",
        "### 可复制提示词",
        "> Camera holds steady."
      ].join("\n")
    }, episode);

    expect(production.diagnostics).toEqual([]);
    expect(production.visualAssets[0]).toMatchObject({ id: "VISUAL-CHAR-JIANGCHEN", stableId: true });
    expect(production.shots[0]).toMatchObject({
      source: "EP001-SC001",
      durationSeconds: 4,
      shotSpec: "中近景",
      references: ["IMG-CHAR-A"]
    });
    expect(production.assets[0]?.prompt).toBe("窄长眼，左眉尾旧疤。");
    expect(production.shots[0]?.motion).toMatchObject({
      id: "MOTION-EP001-001",
      shotId: "SHOT-EP001-001",
      durationSeconds: 4,
      startFrame: "Man in control room."
    });
  });

  it("parses GROUP-* multi-shot entries and links them to member SHOT-* nodes", () => {
    const videoDoc = [
      "## MOTION-EP001-001 · 抬头",
      "- 分镜：SHOT-EP001-001",
      "- 时长：4s",
      "## MOTION-EP001-002 · 转身",
      "- 分镜：SHOT-EP001-002",
      "- 时长：4s",
      "",
      "## GROUP-EP001-01 · 抬头接转身",
      "- **成员**：MOTION-EP001-001、MOTION-EP001-002",
      "- **时长**：8s",
      "- **理由**：同场紧邻连续动作",
      "### 可复制提示词",
      "> Continuous shot from look-up into turn."
    ].join("\n");
    const rawGroups = parseVideoGroups(`${episode}/视频提示词.md`, videoDoc);
    expect(rawGroups[0]).toMatchObject({
      id: "GROUP-EP001-01",
      title: "抬头接转身",
      memberMotionIds: ["MOTION-EP001-001", "MOTION-EP001-002"],
      durationSeconds: 8,
      reason: "同场紧邻连续动作",
      prompt: "Continuous shot from look-up into turn."
    });

    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 抬头\n- 时长：4s\n\n## SHOT-EP001-002 · 转身\n- 时长：4s",
      [`${episode}/视频提示词.md`]: videoDoc
    }, episode);
    expect(production.groups[0]?.memberShotIds).toEqual(["SHOT-EP001-001", "SHOT-EP001-002"]);
    expect(production.shots[0]?.group?.id).toBe("GROUP-EP001-01");
    expect(production.shots[1]?.group?.id).toBe("GROUP-EP001-01");
    expect(production.targets.get("GROUP-EP001-01")?.path).toBe(`${episode}/视频提示词.md`);
    expect(targetDisplayName(production, "GROUP-EP001-01")).toBe("抬头接转身");
    expect(productionKnownTargets(production)).toContain("GROUP-EP001-01");
    expect(resolveMediaTargetIds(production, "GROUP-EP001-01")).toEqual([
      "GROUP-EP001-01",
      "SHOT-EP001-001",
      "SHOT-EP001-002"
    ]);
  });

  it("parses MUSIC-* entries and reports malformed MUSIC headings", () => {
    const musicDoc = [
      "## MUSIC-EP001-01 · 监控室悬疑铺底",
      "- **区间**：SHOT-EP001-001 至 SHOT-EP001-006（约 22s）",
      "- **剧情作用**：压低环境焦躁感",
      "- **情绪与乐器**：低频脉冲合成器、轻拨大提琴",
      "- **禁用**：人声哼唱",
      "### 可复制提示词",
      "> Dark minimalist suspense underscore."
    ].join("\n");
    const parsed = parseMusicPrompts(`${episode}/视频提示词.md`, musicDoc);
    expect(parsed[0]).toMatchObject({
      id: "MUSIC-EP001-01",
      title: "监控室悬疑铺底",
      range: "SHOT-EP001-001 至 SHOT-EP001-006（约 22s）",
      purpose: "压低环境焦躁感",
      mood: "低频脉冲合成器、轻拨大提琴",
      avoid: "人声哼唱",
      prompt: "Dark minimalist suspense underscore."
    });

    const production = parseEpisodeProduction({ [`${episode}/视频提示词.md`]: musicDoc }, episode);
    expect(production.music).toHaveLength(1);
    expect(production.targets.get("MUSIC-EP001-01")?.path).toBe(`${episode}/视频提示词.md`);
    expect(targetDisplayName(production, "MUSIC-EP001-01")).toBe("监控室悬疑铺底");
    expect(productionKnownTargets(production)).toContain("MUSIC-EP001-01");
    expect(production.diagnostics).toEqual([]);

    const malformed = parseEpisodeProduction({ [`${episode}/视频提示词.md`]: "## MUSIC 待补编号\n" }, episode);
    expect(malformed.diagnostics.map((item) => item.code)).toContain("malformed_heading");
  });

  it("deduplicates matching IMG-* and VISUAL-* assets and parses overview scenes and cut lists", () => {
    expect(normalizeAssetTitle("江晨角色板")).toBe("江晨");
    expect(normalizeAssetTitle("星澜酒店婚礼大礼堂空镜")).toBe("星澜酒店婚礼大礼堂");

    const docs = {
      [`${episode}/剧本.md`]: [
        "# EP001 司仪台上的新娘",
        "",
        "## EP001-SC001 内 · 星澜酒店婚礼大礼堂 · 日",
        "曲长歌（沉稳）：下面有请新娘！",
        "宋知夏：我愿意！",
        "",
        "## EP001-SC002 内 · 酒店礼堂后台侧廊 · 日",
        "曲长歌：台上怎么回事？"
      ].join("\n"),
      [`${episode}/视觉设定.md`]: [
        "- 制作形态：16:9 横屏现代都市真人实拍",
        "## 人物 · 江晨",
        "- 外观特征：左眉尾旧疤。",
        "## 造型 · 宋知夏洁白抹胸拖尾婚纱",
        "- 连戏锁：LOCK-SONG（图片提示词项：IMG-SONG-GOWN）",
        "## 人物 · 宋知夏",
        "- 外观特征：鹅蛋脸。",
        "## 地点 · 星澜酒店婚礼大礼堂",
        "- 外观特征：暖金吊灯。",
        "## 道具 · 满盛红酒的高脚杯",
        "- 外观特征：水晶杯。"
      ].join("\n"),
      [`${episode}/图片提示词.md`]: [
        "## IMG-JIANGCHEN-SHEET · 江晨角色板",
        "- 用途：人物外貌。",
        "### 可复制提示词",
        "> 江晨三视图",
        "## IMG-SONG-GOWN · 宋知夏白婚纱设定板",
        "- 用途：人物造型。",
        "### 可复制提示词",
        "> 宋知夏白婚纱",
        "## IMG-LOC-HALL · 星澜酒店婚礼大礼堂空镜",
        "- 用途：场景布局。",
        "### 可复制提示词",
        "> 婚礼大礼堂"
      ].join("\n"),
      [`${episode}/剪辑单.md`]: [
        "# EP001 剪辑单",
        "- 成片目标时长：42.30 秒",
        "- 画幅与帧率：16:9 · 1280×720 · 24fps",
        "- 交付响度：-16 LUFS",
        "",
        "## CUT-EP001-001 · 礼堂报幕",
        "- 来源：GROUP-EP001-01 · 制作成果/视频/GROUP-EP001-01.mp4",
        "- 入点：0.50",
        "- 出点：25.80",
        "- 时长：25.30",
        "- 声音：保留原声（婚礼掌声）",
        "- 字幕 1：1.15-5.20 下面有请新娘！",
        "- 画面文字 1：0.20-2.40 字卡 星澜酒店婚礼礼堂",
        "",
        "## CUT-EP001-002 · 后台质问",
        "- 来源：GROUP-EP001-02 · 制作成果/视频/GROUP-EP001-02.mp4",
        "- 入点：0.20",
        "- 出点：17.20",
        "- 时长：17.00",
        "- 声音：保留原声",
        "- 字幕 1：0.90-4.95 台上怎么回事？"
      ].join("\n")
    };
    const production = parseEpisodeProduction(docs, episode);
    const dedup = deduplicateEpisodeAssets(production);
    expect(dedup.map((entry) => entry.asset.title)).toEqual([
      "江晨角色板",
      "宋知夏白婚纱设定板",
      "星澜酒店婚礼大礼堂空镜",
      "满盛红酒的高脚杯"
    ]);
    expect(parseEpisodeTitle(docs, episode)).toBe("司仪台上的新娘");
    expect(parseEpisodeAspect(docs, episode)).toBe("wide");

    const scenes = parseScreenplayScenes(`${episode}/剧本.md`, docs[`${episode}/剧本.md`]!);
    expect(scenes).toHaveLength(2);
    expect(scenes[0]).toMatchObject({ id: "EP001-SC001", shortId: "SC001", space: "内", place: "星澜酒店婚礼大礼堂", time: "日", dialogueCount: 2 });

    const cutList = parseCutList(`${episode}/剪辑单.md`, docs[`${episode}/剪辑单.md`]!);
    expect(cutList).toBeDefined();
    expect(cutList?.totalSeconds).toBeCloseTo(42.3, 2);
    expect(cutList?.cuts).toHaveLength(2);
    expect(cutList?.cuts[1]).toMatchObject({ id: "CUT-EP001-002", label: "02", startSeconds: 25.3, durationSeconds: 17 });
    expect(cutList?.cuts[1]?.subtitles[0]).toMatchObject({ startSeconds: 26.2, endSeconds: 30.25, text: "台上怎么回事？" });
  });

  it("pairs a prompt with the longest matching name so 林夏宁 never takes 林夏's card", () => {
    for (const names of [["林夏", "林夏宁"], ["林夏宁", "林夏"]]) {
      const production = parseEpisodeProduction({
        [`${episode}/视觉设定.md`]: `# EP001 视觉设定\n\n${names.map((name) => `## 人物 · ${name}\n- 外观特征：略。\n`).join("\n")}`,
        [`${episode}/图片提示词.md`]: "# EP001 图片提示词\n\n## IMG-CHAR-NING · 林夏宁角色板\n- 用途：定妆。\n### 可复制提示词\n> 林夏宁\n"
      }, episode);
      const entries = deduplicateEpisodeAssets(production);
      expect(entries.map((entry) => entry.kind === "prompt" ? [entry.asset.title, entry.visual?.title] : [entry.asset.title])).toEqual([["林夏宁角色板", "林夏宁"], ["林夏"]]);
    }
    // A look's prompt also covers its character, but shows the look's own setting.
    const look = parseEpisodeProduction({
      [`${episode}/视觉设定.md`]: "# EP001 视觉设定\n\n## 人物 · 林夏\n- 外观特征：略。\n\n## 状态 · 林夏婚纱\n- 外观特征：略。\n",
      [`${episode}/图片提示词.md`]: "# EP001 图片提示词\n\n## IMG-LOOK-LX · 林夏婚纱\n- 用途：定妆。\n### 可复制提示词\n> 林夏婚纱\n"
    }, episode);
    expect(deduplicateEpisodeAssets(look).map((entry) => entry.kind === "prompt" ? [entry.asset.title, entry.visual?.title] : [entry.asset.title])).toEqual([["林夏婚纱", "林夏婚纱"]]);
    // An ID is matched whole, so a character's sheet does not take the setting that names a longer ID.
    for (const [sheet, look] of [["IMG-XUTANG", "IMG-XUTANG-02"], ["IMG-XUTANG-1", "IMG-XUTANG-10"]]) {
      const ids = parseEpisodeProduction({
        [`${episode}/视觉设定.md`]: `# EP001 视觉设定\n\n## 人物 · 许棠\n- 外观特征：略。\n\n## 造型 · 许棠—深灰旧西装\n- 连戏锁：LOCK-XU（图片提示词项：${look}）\n`,
        [`${episode}/图片提示词.md`]: `# EP001 图片提示词\n\n## ${sheet} · 许棠正面三视图\n- 用途：定妆。\n### 可复制提示词\n> 许棠\n\n## ${look} · 西装定妆\n- 用途：定妆。\n### 可复制提示词\n> 西装\n`
      }, episode);
      expect(deduplicateEpisodeAssets(ids).map((entry) => entry.kind === "prompt" ? [entry.asset.id, entry.visual?.title] : [entry.asset.title]))
        .toEqual([[sheet, "许棠"], [look, "许棠—深灰旧西装"]]);
    }
  });

  it("counts a character's only outfit with the sheet that shows it", () => {
    const entries = (settings: string, prompts: string) => deduplicateEpisodeAssets(parseEpisodeProduction({
      [`${episode}/视觉设定.md`]: `# EP001 视觉设定\n\n${settings}`,
      [`${episode}/图片提示词.md`]: `# EP001 图片提示词\n\n${prompts}`
    }, episode)).map((entry) => entry.kind === "prompt" ? [entry.asset.title, entry.visual?.title] : [entry.asset.title]);
    const person = "## 人物 · 顾仲衡\n- 外观特征：略。\n\n## 造型 · 顾仲衡—酒红立领外套\n- 外观特征：略。\n\n";
    const sheet = "## IMG-GUZHONGHENG · 顾仲衡角色板\n- 用途：定妆。\n### 可复制提示词\n> 顾仲衡\n\n";
    expect(entries(person, sheet)).toEqual([["顾仲衡角色板", "顾仲衡"]]);
    // Without a sheet, both still need a prompt.
    expect(entries(person, "## IMG-HALL · 正厅空镜\n### 可复制提示词\n> 正厅\n")).toEqual([["正厅空镜", undefined], ["顾仲衡"], ["顾仲衡—酒红立领外套"]]);
    // Of two outfits the sheet can show only one, and does not say which.
    const second = "## 造型 · 顾仲衡—灰色睡袍\n- 外观特征：略。\n\n";
    expect(entries(person + second, sheet)).toEqual([["顾仲衡角色板", "顾仲衡"], ["顾仲衡—酒红立领外套"], ["顾仲衡—灰色睡袍"]]);
    expect(entries(person + second, sheet.replace("定妆", "人物「顾仲衡」与造型「顾仲衡—灰色睡袍」的角色设定板"))).toEqual([["顾仲衡角色板", "顾仲衡"], ["顾仲衡—酒红立领外套"]]);
    // Its own picture is announced but not written yet.
    expect(entries(person.replace("酒红立领外套\n- 外观特征：略。", "酒红立领外套\n- 图片提示词项：IMG-GUZHONGHENG-RED"), sheet)).toEqual([["顾仲衡角色板", "顾仲衡"], ["顾仲衡—酒红立领外套"]]);
    // 林夏宁 is somebody else, whatever 林夏 wears.
    expect(entries("## 人物 · 林夏\n- 略\n\n## 人物 · 林夏宁\n- 略\n\n## 造型 · 林夏宁—校服\n- 略\n", "## IMG-LIN · 林夏角色板\n### 可复制提示词\n> 林夏\n"))
      .toEqual([["林夏角色板", "林夏"], ["林夏宁"], ["林夏宁—校服"]]);
  });

  it("keeps manual ordering and source choices while a storyboard rewrite is still streaming", () => {
    const saved = storyboard + storyboard.replaceAll("SHOT-EP001-001", "SHOT-EP001-002");
    const stream = { source: "agent" as const, content: storyboard, saved, version: "v1" };
    const selected = [{ shotId: "SHOT-EP001-002", sourceVersionId: "chosen" }, { shotId: "SHOT-EP001-001" }];
    const shots = parseStoryboard(`${episode}/分镜.md`, productionDocumentContent(stream)!);
    expect(reconcileSequence(shots.map((shot) => shot.id), selected, [], {})).toMatchObject(selected);
    expect(productionDocumentContent({ ...stream, version: "" })).toBeUndefined();
    expect(productionDocumentContent({ ...stream, source: "human" })).toBe(storyboard);
    expect(productionDocumentContent({ ...stream, source: "disk" })).toBe(storyboard);
  });

  it("keeps empty fields on their own line and preserves fractional cut durations", () => {
    const cuts = parseCutList(`${episode}/剪辑单.md`, [
      "## CUT-001", "- 时长：.5", "- 字幕：", "- 配乐：无",
      "## CUT-002", "- 入点：.5", "- 出点：1.5", "- 字幕时间：", "- 字幕：到了。", "- 配音：-.25 旁白"
    ].join("\r\n"))?.cuts;
    expect(cuts?.[0]).toMatchObject({ durationSeconds: 0.5, subtitles: [], audioCues: [{ kind: "bgm", label: "无" }] });
    expect(cuts?.[1]).toMatchObject({
      durationSeconds: 1, subtitles: [{ startSeconds: 0.5, endSeconds: 1.5, text: "到了。" }],
      audioCues: [{ kind: "voice", startSeconds: 0.25 }]
    });
  });

  it("uses the renderer's subtitle timings and field formatting in the cut timeline", () => {
    const cutList = parseCutList(`${episode}/剪辑单.md`, [
      "## CUT-EP001-001 · 下单",
      "- 入点：5.00",
      "- 时长：4.00",
      "- 字幕：3-5 天内交货（重点：交货）",
      "",
      "## CUT-EP001-002 · 接话",
      "- 时长：2.00",
      "- **字幕：** 先坐下。",
      "- **字幕时间：** .25～1.50",
      "",
      "## CUT-EP001-003 · 补充",
      "- 时长：2.00",
      "- **字幕**：.50－2.50 还有一件事。",
      "",
      "## CUT-EP001-004 · 对话",
      "- 时长：3.00",
      "- **字幕 1：** 1−2 嗯。",
      "- 字幕 2：2-3 那就明天见。",
      "",
      "## CUT-EP001-005 · 空镜",
      "- 时长：2.00",
      "- 字幕：无"
    ].join("\n"));
    expect(cutList?.cuts.map((cut) => cut.subtitles)).toEqual([
      [{ startSeconds: 0, endSeconds: 4, text: "3-5 天内交货" }],
      [{ startSeconds: 4.25, endSeconds: 5.5, text: "先坐下。" }],
      [{ startSeconds: 6.5, endSeconds: 8.5, text: "还有一件事。" }],
      [
        { startSeconds: 9, endSeconds: 10, text: "嗯。" },
        { startSeconds: 10, endSeconds: 11, text: "那就明天见。" }
      ],
      []
    ]);
  });

  it("uses the cut list delivery dimensions for episode orientation", () => {
    expect(parseEpisodeAspect({
      [`${episode}/剪辑单.md`]: "# 剪辑单\n## 交付规格\n- **画幅与帧率：** 1080×1920 · 24fps\n## CUT-001\n- 画幅：1920×1080",
      [`${episode}/视觉设定.md`]: "- 制作形态：横屏"
    }, episode)).toBe("tall");
    expect(parseEpisodeAspect({
      [`${episode}/剪辑单.md`]: "# 剪辑单\n- 画幅与帧率：1920x1080 · 24fps",
      [`${episode}/视觉设定.md`]: "- 制作形态：竖屏"
    }, episode)).toBe("wide");
  });

  it("places voiceover preroll in the preceding cut", () => {
    const cutList = parseCutList(`${episode}/剪辑单.md`, [
      "## CUT-EP001-001 · 等待",
      "- 时长：4.00",
      "",
      "## CUT-EP001-002 · 听见",
      "- 时长：2.00",
      "- 配音：-0.40 制作成果/配音/请进.wav"
    ].join("\n"));
    expect(cutList?.cuts[1]?.audioCues).toMatchObject([{ kind: "voice", startSeconds: 3.6 }]);
  });

  it("classifies empty-shot, lawn, banquet, hall, and layout plates as scene assets", () => {
    const parsed = parseImagePrompts(`${episode}/图片提示词.md`, [
      "## IMG-LAWN · 酒店阳光草坪宴会区空镜",
      "- 用途：固定 SC003 与 SC004 酒店户外阳光草坪仪式拱门与白桌布冷餐酒桌区布局。",
      "### 可复制提示词",
      "> Sunny hotel lawn banquet area.",
      "## IMG-HALL · 酒店大厅走廊外景",
      "- 用途：建立空间关系。",
      "### 可复制提示词",
      "> Hotel lobby corridor."
    ].join("\n"));
    expect(parsed.map((asset) => [asset.id, asset.kind])).toEqual([
      ["IMG-LAWN", "scene"],
      ["IMG-HALL", "scene"]
    ]);
  });
});
