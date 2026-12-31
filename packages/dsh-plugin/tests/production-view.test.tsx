import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  batchProductionCandidates,
  buildSequenceTimeline,
  cleanAssetDescription,
  compositionSources,
  dramaPipelineProgress,
  DramaProductionView,
  findAssembledCut,
  formatAudioTrackLabel,
  productionCanvasAvailable,
  ProductionStatus,
  SequenceBoard,
  targetDisplayName,
  versionsForShot
} from "../src/client/drama-production-view.js";
import { parseEpisodeProduction } from "../src/client/drama-production.js";
import type { ProductionMediaVersion } from "../src/client/production-runtime.js";
import { renderInLanguage } from "./support/i18n.js";

const versions: ProductionMediaVersion[] = [
  { id: "still", targetId: "SHOT-EP001-001", kind: "image", url: "/media/still", path: "剧集/EP001/制作成果/SHOT-EP001-001/still.png" },
  { id: "video", targetId: "SHOT-EP001-002", kind: "video", url: "/media/video", path: "剧集/EP001/制作成果/SHOT-EP001-002/video.mp4" },
  { id: "img-card", targetId: "IMG-EP001-CARD", kind: "image", url: "/media/card", path: "剧集/EP001/制作成果/IMG-EP001-CARD/card.webp" }
];

describe("production sequence view", () => {
  it("keeps the infinite canvas available when the screenplay exists before storyboard cards", () => {
    const episode = "剧集/EP001";
    const documents = { [`${episode}/剧本.md`]: "## SCENE-EP001-001 · 门外\n江辰停在门前。" };
    const production = parseEpisodeProduction(documents, episode);
    expect(production.shots).toHaveLength(0);
    expect(productionCanvasAvailable(production, documents)).toBe(true);
    expect(productionCanvasAvailable(production, { [`${episode}/剧本.md`]: "  " })).toBe(false);
  });

  it("presents the streamlined overview-first tabs, tasks pill with active badge, and compact inline status", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s"
    }, episode);
    const html = renderToStaticMarkup(<DramaProductionView
      sessionId="session-1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="overview"
      selectedId={undefined}
      jobs={[{ id: "job-1", targetId: "SHOT-EP001-001", kind: "image", status: "running", progress: 40, prompt: "p", expectedOutputs: 1, completedOutputs: 0 }]}
      versions={[]}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(html.match(/role="tab"/gu)).toHaveLength(5);
    expect(html).toContain('aria-selected="true">概况</button>');
    expect(html).toContain(">设定</button>");
    expect(html).toContain(">分镜</button>");
    expect(html).toContain(">成片</button>");
    expect(html).toContain('data-secondary="true"');
    expect(html).toContain(">画布</button>");
    expect(html).toContain('class="oh-story-tasks-trigger"');
    expect(html).toContain('class="oh-story-tasks-badge"');
    expect(html).not.toContain("镜头清单");
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("制作详情");
    expect(html).not.toContain(">刷新</button>");
    expect(html).not.toContain("供应商已配置");
    expect(html).not.toContain("Adapter 配置");
  });

  it("uses creator-facing names while keeping production identifiers available to the data model", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s\n\n## SHOT-EP001-002 · 推门入室\n- 时长：2.5s",
      [`${episode}/图片提示词.md`]: "## IMG-EP001-CARD · 泛黄卡片\n\n### 可复制提示词\n> 一张泛黄卡片"
    }, episode);

    expect(targetDisplayName(production, "SHOT-EP001-001")).toBe("门外停步");
    expect(targetDisplayName(production, "IMG-EP001-CARD")).toBe("泛黄卡片");
    expect(targetDisplayName(production, "BATCH-VIDEOS")).toBe("批量镜头视频");

    const html = renderToStaticMarkup(<SequenceBoard
      production={production}
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-001", versionId: "still" }, { shotId: "SHOT-EP001-002", versionId: "video" }]}
      versions={versions}
      episodeDirectory={episode}
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(html).toContain(">门外停步</strong>");
    expect(html).toContain("选择 门外停步 成片素材");
    expect(html).toMatch(/<option value="img-card" title="[^"]*card\.webp">泛黄卡片 · 静帧<\/option>/u);
    expect(html).toMatch(/>静帧 V1<\/option>/u);
  });

  it("maps selected media to exact MOTION, SHOT and IMG composition sources", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 一\n- 时长：4s\n\n## SHOT-EP001-002 · 二\n- 时长：2.5s",
      [`${episode}/视频提示词.md`]: "## MOTION-EP001-001 · 一\n- 分镜：SHOT-EP001-001\n- 时长：4 秒\n\n### 可复制提示词\n> 动作"
    }, episode);
    const selected: ProductionMediaVersion[] = [
      { id: "motion", targetId: "SHOT-EP001-001", kind: "video", url: "/motion", path: `${episode}/制作成果/SHOT-EP001-001/motion.mp4` },
      { id: "img", targetId: "IMG-EP001-CARD", kind: "image", url: "/img", path: `${episode}/制作成果/IMG-EP001-CARD/card.webp` }
    ];
    expect(compositionSources(production, [
      { shotId: "SHOT-EP001-001", versionId: "motion" },
      { shotId: "SHOT-EP001-002", versionId: "img" }
    ], selected)).toEqual([
      { shotId: "SHOT-EP001-001", sourceId: "MOTION-EP001-001", kind: "video", path: `${episode}/制作成果/SHOT-EP001-001/motion.mp4`, durationSeconds: 4 },
      { shotId: "SHOT-EP001-002", sourceId: "IMG-EP001-CARD", kind: "image", path: `${episode}/制作成果/IMG-EP001-CARD/card.webp`, durationSeconds: 2.5 }
    ]);
  });

  it("previews a mixed image/video sequence and enables composition", () => {
    const html = renderToStaticMarkup(<SequenceBoard
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-001", versionId: "still" }, { shotId: "SHOT-EP001-002", versionId: "video" }]}
      versions={versions}
      episodeDirectory="剧集/EP001"
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(html).toContain('<img class="oh-story-media-preview" src="/media/still" alt="SHOT-EP001-001"');
    expect(html).toContain('<video class="oh-story-media-preview" src="/media/video"');
    expect(html).toContain("已可合成");
    expect(html).toContain(">合成成片</button>");
    expect(html).not.toContain("还没有画面");
    expect(html).not.toContain('<button type="button" disabled="">合成成片</button>');
    expect(html).toContain('aria-label="选择 SHOT-EP001-001 成片素材"');
    expect(html).toContain(">IMG-EP001-CARD · 静帧</option>");
  });

  it("renders an explicitly selected IMG source even when video is available", () => {
    const html = renderToStaticMarkup(<SequenceBoard
      jobs={[]}
      sequence={[
        { shotId: "SHOT-EP001-001", sourceVersionId: "img-card", versionId: "img-card" },
        { shotId: "SHOT-EP001-002", versionId: "video" }
      ]}
      versions={versions}
      episodeDirectory="剧集/EP001"
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(html).toContain('<img class="oh-story-media-preview" src="/media/card" alt="IMG-EP001-CARD"');
    expect(html).toMatch(/<option value="img-card" title="[^"]*card\.webp" selected="">IMG-EP001-CARD · 静帧<\/option>/u);
    expect(html).toContain("已可合成");
  });

  it("shows an honest missing-material blocker and ignores another episode's preview", () => {
    const other = { ...versions[0]!, id: "other", url: "/media/other", path: "剧集/EP002/制作成果/SHOT-EP001-001/still.png" };
    const html = renderToStaticMarkup(<SequenceBoard
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-001", versionId: "other" }, { shotId: "SHOT-EP001-002" }]}
      versions={[other]}
      episodeDirectory="剧集/EP001"
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(html).toContain("还差 2 个镜头的画面");
    expect(html.match(/"oh-story-sequence-missing">还没有画面</gu)).toHaveLength(2);
    expect(html).toContain("<li>镜 02 SHOT-EP001-002：还没有画面</li>");
    // A shot nothing can fill leads back to 分镜 instead of offering an empty picker.
    expect(html).toContain('aria-label="去分镜生成 SHOT-EP001-002"');
    expect(html).not.toContain("<select");
    expect(html).not.toContain("/media/other");

    // A 设定 still can stand in for the shot, but the way to 分镜 stays.
    const borrowableHtml = renderToStaticMarkup(<SequenceBoard
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-002" }]}
      versions={[versions[2]!]}
      episodeDirectory="剧集/EP001"
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(borrowableHtml).toContain('aria-label="去分镜生成 SHOT-EP001-002"');
    expect(borrowableHtml).toContain('aria-label="选择 SHOT-EP001-002 成片素材"');
    expect(html).toMatch(/<button type="button" disabled="" title="[^"]*">合成成片<\/button>/u);

    const singleShotHtml = renderToStaticMarkup(<SequenceBoard
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-001", versionId: "still" }]}
      versions={versions}
      episodeDirectory="剧集/EP001"
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(singleShotHtml).toContain("至少需要 2 个镜头才可合成成片");
    expect(singleShotHtml).not.toContain("已可合成");
    expect(singleShotHtml).toContain('disabled="" title="至少需要 2 个镜头才可合成成片"');
  });

  it("renders an inline final MP4 preview player in SequenceBoard when 制作成果/成片/成片.mp4 exists", () => {
    const finalCut = {
      id: "final-cut",
      targetId: "剧集/EP001",
      kind: "video" as const,
      url: "/media/final.mp4",
      path: "剧集/EP001/制作成果/成片/成片.mp4"
    };
    const html = renderToStaticMarkup(<SequenceBoard
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-001", versionId: "still" }, { shotId: "SHOT-EP001-002", versionId: "video" }]}
      versions={versions}
      libraryVersions={[...versions, finalCut]}
      episodeDirectory="剧集/EP001"
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(html).toContain('class="oh-story-sequence-cut"');
    expect(html).toContain('<video class="oh-story-sequence-cut-player" src="/media/final.mp4" controls="" preload="metadata">');
    expect(html).toContain(">最新成片</strong>");
    expect(html).toContain(">打开文件</button>");
  });

  it("shows 去写图片提示词 for unresolved VISUAL-*, audio preview for MUSIC-*/audio library, and group role on shot cards", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/视觉设定.md`]: "## 人物 · 江辰\n- ID：VISUAL-CHAR-JIANGCHEN\n- 外观特征：旧疤",
      [`${episode}/图片提示词.md`]: "## IMG-DOOR · 旧门\n### 可复制提示词\n> 旧木门",
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s",
      [`${episode}/视频提示词.md`]: "## MUSIC-EP001-01 · 悬疑铺底\n- 剧情作用：烘托紧张\n### 可复制提示词\n> Dark synth"
    }, episode);
    const audioVersion = {
      id: "music-1",
      targetId: "MUSIC-EP001-01",
      kind: "audio" as const,
      url: "/media/bgm.mp3",
      path: `${episode}/制作成果/MUSIC-EP001-01/bgm.mp3`
    };
    const assetsHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="assets"
      selectedId={undefined}
      jobs={[]}
      versions={[audioVersion]}
      libraryVersions={[audioVersion]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(assetsHtml).toContain(">去写图片提示词</button>");
    expect(assetsHtml).toContain(">生成素材</button>");
    expect(assetsHtml).toContain("<summary>提示词与原文</summary>");
    expect(assetsHtml).not.toContain("的参考。</p>");
    expect(assetsHtml).not.toContain("写进来源条目的「输入参考图」后才会送进生产");
    expect(assetsHtml).toContain('<option value="audio">音频</option>');
    expect(assetsHtml).toContain('<audio class="oh-story-media-preview oh-story-audio-preview" src="/media/bgm.mp3" controls="" preload="metadata">');

    const shotsHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="shots"
      selectedId={undefined}
      jobs={[]}
      versions={[]}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(shotsHtml).toContain('class="oh-story-shot-card" role="group"');
    expect(shotsHtml).not.toContain('class="oh-story-shot-card" role="button"');
  });

  it("surfaces optional/model env vars inside .oh-story-production-details wrapper alongside diagnostics", () => {
    const html = renderToStaticMarkup(<ProductionStatus
      sessionId="s1"
      initialOpen
      initialPreflight={{
        python: { ok: true, version: "3.12.0", minimum: "3.10" },
        adapterConfig: { path: "/tmp/drama-adapters.json", generated: true, ok: true },
        writable: true,
        settings: {
          OPENAI_API_KEY: { configured: true, source: "stored", secret: true },
          OPENAI_IMAGE_MODEL: { configured: false, secret: false },
          ARK_API_KEY: { configured: true, source: "environment", secret: true }
        },
        adapters: [
          {
            name: "openai-image",
            label: "OpenAI Image",
            modality: "image",
            requiredEnv: ["OPENAI_API_KEY"],
            configured: true,
            missing: [],
            hostOnly: ["OPENAI_API_KEY"],
            optionalEnv: [
              { name: "OPENAI_IMAGE_MODEL", label: "默认图片模型", configured: false, note: "未设置时需在任务参数显式指定模型" }
            ]
          },
          {
            name: "seedance",
            label: "Seedance",
            modality: "video",
            requiredEnv: ["ARK_API_KEY", "SEEDANCE_MODEL"],
            configured: true,
            missing: [],
            hostOnly: ["ARK_API_KEY"]
          }
        ]
      }}
      diagnostics={[{
        severity: "warning",
        code: "generated_visual_id",
        path: "剧集/EP001/视觉设定.md",
        offset: 0,
        line: 1,
        message: "缺少稳定的 VISUAL-* ID"
      }]}
      onNavigate={() => undefined}
    />);
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('id="oh-story-production-details" class="oh-story-production-details" role="region"');
    expect(html).toContain('class="oh-story-details-head"');
    expect(html).toContain('class="oh-story-details-body"');
    expect(html).toContain("OpenAI 图片");
    expect(html).toContain("API 密钥已配置 · 还缺模型");
    // Raw developer internals are tucked inside collapsed-by-default developer diagnostics.
    expect(html).toContain('<details class="oh-story-dev-diagnostics"><summary>环境与开发诊断</summary>');
    expect(html).not.toContain('<details class="oh-story-dev-diagnostics" open');
    expect(html).toContain("需指定模型或设置 OPENAI_IMAGE_MODEL");
    expect(html).toContain("Agent 的 shell 看不到 ARK_API_KEY");
    expect(html).toContain("oh_story_media_run");
    expect(html).toContain('aria-label="编辑 OpenAI 图片"');
    expect(html).toContain('id="oh-story-production-environment"');
    expect(html).toContain('id="oh-story-production-diagnostics"');
  });

  it("shows how each model variable is used, in either language and whatever its note says", () => {
    const status = <ProductionStatus sessionId="s1" initialOpen diagnostics={[]} onNavigate={() => undefined} initialPreflight={{
      python: { ok: true, version: "3.12.0", minimum: "3.10" },
      adapterConfig: { path: "/tmp/drama-adapters.json", generated: true, ok: true },
      writable: true,
      settings: {},
      adapters: [{
        name: "openai-image", label: "OpenAI Image", modality: "image", requiredEnv: ["OPENAI_API_KEY"], configured: true, missing: [], hostOnly: [],
        optionalEnv: [
          { name: "OPENAI_IMAGE_MODEL", label: "默认图片模型", configured: true, note: { en: "Name a model for each job.", zh: "每个任务都要写明模型。" } },
          { name: "OPENAI_BASE_URL", label: "接口地址覆盖", configured: true, note: { en: "Not a model, parameters.model or not.", zh: "这里不是 parameters.model。" } }
        ]
      }]
    }} />;
    const hints = (language: "zh" | "en"): readonly string[] => [...renderInLanguage(language, status).matchAll(/<li>([^<]*OPENAI_[^<]*)<\/li>/gu)].map((match) => match[1]!);
    expect(hints("zh")).toEqual([expect.stringMatching(/OPENAI_IMAGE_MODEL.*每个任务都要写明模型。$/u)]);
    expect(hints("en")).toEqual([expect.stringMatching(/OPENAI_IMAGE_MODEL.*Name a model for each job\.$/u)]);
  });

  it("excludes intermediate cut segments, normalized clips, and overlays in findAssembledCut", () => {
    const ep = "剧集/EP001";
    const segment = { id: "seg", targetId: ep, kind: "video" as const, url: "/seg", path: `${ep}/制作成果/成片/分段/CUT-EP001-001.mp4` };
    const normalized = { id: "norm", targetId: ep, kind: "video" as const, url: "/norm", path: `${ep}/制作成果/成片/规格统一/MOTION-EP001-001.mp4` };
    const overlay = { id: "ovr", targetId: ep, kind: "video" as const, url: "/ovr", path: `${ep}/制作成果/成片/叠层.webm` };
    const finalCut = { id: "final", targetId: ep, kind: "video" as const, url: "/final", path: `${ep}/制作成果/成片/成片.mp4` };
    const legacyCut = { id: "legacy", targetId: ep, kind: "video" as const, url: "/legacy", path: `${ep}/制作成果/成片-v1.mp4` };

    expect(findAssembledCut([], [segment, normalized, overlay], ep)).toBeUndefined();
    expect(findAssembledCut([], [segment, overlay, legacyCut], ep)?.id).toBe("legacy");
    expect(findAssembledCut([], [segment, finalCut, overlay], ep)?.id).toBe("final");
  });

  it("deduplicates GROUP-* versions on shots, queues each group once in batch video, and supports AssetBoard keyboard selection", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 抬头\n- 时长：4s\n## SHOT-EP001-002 · 转身\n- 时长：4s\n## SHOT-EP001-003 · 推门\n- 时长：3s",
      [`${episode}/图片提示词.md`]: "## IMG-DOOR · 旧门\n### 可复制提示词\n> 旧木门",
      [`${episode}/视频提示词.md`]: [
        "## MOTION-EP001-001 · 抬头\n- 分镜：SHOT-EP001-001\n### 可复制提示词\n> Look up",
        "## MOTION-EP001-002 · 转身\n- 分镜：SHOT-EP001-002\n### 可复制提示词\n> Turn",
        "## MOTION-EP001-003 · 推门\n- 分镜：SHOT-EP001-003\n### 可复制提示词\n> Push",
        "## GROUP-EP001-01 · 抬头接转身\n- 成员：MOTION-EP001-001、MOTION-EP001-002\n### 可复制提示词\n> Combined group prompt",
        "## MUSIC-EP001-01 · 悬疑铺底\n### 可复制提示词\n> Dark synth"
      ].join("\n")
    }, episode);

    const duplicated = [
      { id: "grp-v1", targetId: "GROUP-EP001-01", kind: "video" as const, url: "/g.mp4" },
      { id: "grp-v1", targetId: "SHOT-EP001-001", kind: "video" as const, url: "/g.mp4" }
    ];
    expect(versionsForShot(production.shots[0]!, duplicated)).toHaveLength(1);
    expect(batchProductionCandidates(production, "video")).toEqual([
      { id: "GROUP-EP001-01", prompt: "Combined group prompt" },
      { id: "MOTION-EP001-003", prompt: "Push" }
    ]);

    const assetsHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="assets"
      selectedId={undefined}
      jobs={[]}
      versions={[]}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(assetsHtml).toContain('class="oh-story-asset-card" role="group" tabindex="0" aria-label="素材 旧门"');
    expect(assetsHtml).toContain('class="oh-story-asset-card oh-story-music-card" role="group" tabindex="0" aria-label="配乐 悬疑铺底"');
  });

  it("shows 未连接生成服务 when zero adapters are configured", () => {
    const html = renderToStaticMarkup(<ProductionStatus
      sessionId="s1"
      initialPreflight={{
        python: { ok: true, version: "3.12.0", minimum: "3.9" },
        adapterConfig: { path: "/tmp/drama-adapters.json", generated: true, ok: true },
        writable: false,
        settings: {},
        adapters: [
          { name: "openai-image", label: "OpenAI Image", modality: "image", requiredEnv: ["OPENAI_API_KEY"], configured: false, missing: ["OPENAI_API_KEY"], hostOnly: [] },
          { name: "seedance", label: "Seedance", modality: "video", requiredEnv: ["ARK_API_KEY", "SEEDANCE_MODEL"], configured: false, missing: ["ARK_API_KEY"], hostOnly: [] }
        ]
      }}
      diagnostics={[]}
      onNavigate={() => undefined}
    />);
    expect(html).toContain("<em>未连接生成服务</em>");
    expect(html).not.toContain("部分能力可用");

    // When the episode already has generated media, avoid "未连接生成服务" noise.
    const calmHtml = renderToStaticMarkup(<ProductionStatus
      sessionId="s1"
      hasGeneratedMedia
      initialPreflight={{
        python: { ok: true, version: "3.12.0", minimum: "3.9" },
        adapterConfig: { path: "/tmp/drama-adapters.json", generated: true, ok: true },
        writable: false,
        settings: {},
        adapters: [
          { name: "openai-image", label: "OpenAI Image", modality: "image", requiredEnv: ["OPENAI_API_KEY"], configured: false, missing: ["OPENAI_API_KEY"], hostOnly: [] }
        ]
      }}
      diagnostics={[]}
      onNavigate={() => undefined}
    />);
    expect(calmHtml).toContain("制作详情<b");
    expect(calmHtml).not.toContain("未连接生成服务");
  });

  it("renders rich Overview landing with hero player, 5-stage progress, sampled shots, scenes, deduplicated assets, and zero nag cards", () => {
    const episode = "剧集/EP001";
    const docs = {
      [`${episode}/剧本.md`]: "# EP001 司仪台上的新娘\n\n## EP001-SC001 内 · 星澜酒店婚礼大礼堂 · 日\n曲长歌：有请新娘。\n\n## EP001-SC002 内 · 后台侧廊 · 日\n宋知夏：演场戏而已。",
      [`${episode}/视觉设定.md`]: "- 制作形态：16:9 横屏\n## 人物 · 江辰\n- 外观：旧疤。\n## 地点 · 星澜酒店婚礼大礼堂\n- 外观：红毯。",
      [`${episode}/分镜.md`]: [
        "## SHOT-EP001-001 · 门外停步\n- 来源：EP001-SC001\n- 时长：4s",
        "## SHOT-EP001-002 · 推门入室\n- 来源：EP001-SC002\n- 时长：3s"
      ].join("\n"),
      [`${episode}/图片提示词.md`]: "## IMG-JIANGCHEN-SHEET · 江辰角色板\n### 可复制提示词\n> 江晨三视图",
      [`${episode}/剪辑单.md`]: "# EP001 剪辑单\n- 成片目标时长：7.00 秒\n\n## CUT-EP001-001 · 开场\n- 来源：SHOT-EP001-001\n- 入点：0.00\n- 出点：4.00\n- 时长：4.00\n- 声音：保留原声\n- 字幕 1：0.50-3.20 有请新娘。"
    };
    const production = parseEpisodeProduction(docs, episode);
    const steps = dramaPipelineProgress(production, docs, [
      ...versions,
      { id: "jc-img", targetId: "IMG-JIANGCHEN-SHEET", kind: "image", url: "/media/jc.png", path: `${episode}/制作成果/IMG-JIANGCHEN-SHEET/jc.png` }
    ], []);
    expect(steps.map((step) => ({ id: step.id, label: step.label, done: step.done }))).toEqual([
      { id: "screenplay", label: "剧本", done: true },
      { id: "assets", label: "设定 1/2", done: false },
      { id: "keyframes", label: "关键帧 1/2", done: false },
      { id: "videos", label: "视频 1/2", done: false },
      { id: "cut", label: "成片", done: false }
    ]);

    const finalCut = { id: "final-cut", targetId: episode, kind: "video" as const, url: "/media/final.mp4", path: `${episode}/制作成果/成片/成片.mp4` };
    const overviewHtml = renderToStaticMarkup(<DramaProductionView
      updatingPaths={[`${episode}/剧本.md`]}
      sessionId="s1"
      production={production}
      documents={docs}
      sessionRunning={false}
      queue={[]}
      section="overview"
      selectedId={undefined}
      jobs={[]}
      versions={[
        ...versions,
        { id: "jc-img", targetId: "IMG-JIANGCHEN-SHEET", kind: "image", url: "/media/jc.png", path: `${episode}/制作成果/IMG-JIANGCHEN-SHEET/jc.png` }
      ]}
      libraryVersions={[finalCut]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(overviewHtml).toContain('class="oh-drama-overview"');
    expect(overviewHtml).toContain("司仪台上的新娘");
    expect(overviewHtml).toContain('class="oh-drama-overview-player" src="/media/final.mp4"');
    expect(overviewHtml.match(/class="oh-drama-stage-row"/gu)).toHaveLength(5);
    // Every shot has a picture, yet 首帧 1/2 · 视频 1/2 is not finished.
    expect(overviewHtml).toContain('data-stage="shots" data-state="partial"');
    expect(overviewHtml).toContain("分镜预览");
    expect(overviewHtml).toContain("场次脉络");
    expect(overviewHtml).toContain('class="oh-drama-scene-row" disabled=""');
    expect(overviewHtml).toContain("更新完成后再跳转");
    expect(overviewHtml).toContain('class="oh-drama-section-link" disabled="">看剧本');
    expect(overviewHtml).toContain('data-stage="script" data-state="done" disabled=""');
    expect(overviewHtml).toContain("星澜酒店婚礼大礼堂");
    expect(overviewHtml).toContain("视觉设定");
    expect(overviewHtml).toContain("江辰角色板");
    expect(overviewHtml).not.toContain("下一步");
    expect(overviewHtml).not.toContain("复制给助手");

    // Verify AssetBoard deduplicates 江辰角色板 + 江辰 into a single card
    const assetsHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      documents={docs}
      sessionRunning={false}
      queue={[]}
      section="assets"
      selectedId={undefined}
      jobs={[]}
      versions={[]}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(assetsHtml.match(/class="oh-story-asset-card"/gu)).toHaveLength(2);
    expect(assetsHtml).toContain("江辰角色板");
    expect(assetsHtml).not.toContain('aria-label="素材 江辰"');
  });

  it("renders a proportional multi-track timeline in SequenceBoard from 剪辑单.md or synthesized from sequence", () => {
    const episode = "剧集/EP001";
    const docs = {
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 门外停步\n- 时长：4s\n## SHOT-EP001-002 · 推门入室\n- 时长：6s",
      [`${episode}/视频提示词.md`]: "## MUSIC-EP001-01 · 悬疑铺底\n- 区间：SHOT-EP001-001 至 SHOT-EP001-002\n### 可复制提示词\n> Dark pulse",
      [`${episode}/剪辑单.md`]: [
        "# EP001 剪辑单",
        "- 成片目标时长：10.00 秒",
        "## CUT-EP001-001 · 门外停步",
        "- 来源：SHOT-EP001-001",
        "- 入点：0.00",
        "- 出点：4.00",
        "- 时长：4.00",
        "- 声音：保留原声",
        "- 字幕 1：0.50-3.20 门里有人。",
        "## CUT-EP001-002 · 推门入室",
        "- 来源：SHOT-EP001-002",
        "- 入点：0.00",
        "- 出点：6.00",
        "- 时长：6.00",
        "- 声音：保留原声",
        "- 字幕 1：1.00-4.50 你终于来了。"
      ].join("\n")
    };
    const production = parseEpisodeProduction(docs, episode);
    const seq = [{ shotId: "SHOT-EP001-001", versionId: "still" }, { shotId: "SHOT-EP001-002", versionId: "video" }];
    const cutListModel = buildSequenceTimeline(production, seq, docs, episode);
    expect(cutListModel.source).toBe("cutlist");
    expect(cutListModel.cuts).toHaveLength(2);
    expect(cutListModel.subtitles).toHaveLength(2);
    expect(cutListModel.audioCues.length).toBeGreaterThanOrEqual(2);

    const synthesizedModel = buildSequenceTimeline(production, seq, {}, episode);
    expect(synthesizedModel.source).toBe("sequence");
    expect(synthesizedModel.totalSeconds).toBe(10);
    expect(synthesizedModel.cuts.map((cut) => cut.startSeconds)).toEqual([0, 4]);
    expect(synthesizedModel.audioCues).toHaveLength(1);

    const finalCut = { id: "final-cut", targetId: episode, kind: "video" as const, url: "/media/final.mp4", path: `${episode}/制作成果/成片/成片.mp4` };
    const html = renderToStaticMarkup(<SequenceBoard
      production={production}
      documents={docs}
      jobs={[]}
      sequence={seq}
      versions={versions}
      libraryVersions={[...versions, finalCut]}
      episodeDirectory={episode}
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(html).toContain('aria-label="成片多轨时间轴"');
    expect(html).toContain('data-cut-id="CUT-EP001-001"');
    expect(html).toContain('data-cut-id="CUT-EP001-002"');
    expect(html).toContain("门里有人。");
    expect(html).toContain("悬疑铺底");
    expect(html).toContain('class="oh-story-tl-playhead"');
  });

  it("cleans asset markdown descriptions, hides single-version V1 strip, uses 重新生成 when ready, and uses readable media library names without video controls", () => {
    expect(cleanAssetDescription("- ID：VISUAL-GUEST-A\n- **外观特征**：二十五岁都市女宾客。")).toBe("二十五岁都市女宾客。");
    expect(formatAudioTrackLabel("保留原声（婚礼礼堂掌声与原生对白）")).toBe("婚礼礼堂掌声与原生对白");
    expect(formatAudioTrackLabel("保留原声")).toBe("保留原声");

    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/视觉设定.md`]: "## 人物 · 宾客甲\n- 外观特征：二十五岁左右都市年轻女宾客。",
      [`${episode}/图片提示词.md`]: "## IMG-DOOR · 旧门\n- 用途：旧木门参考\n### 可复制提示词\n> 旧木门"
    }, episode);
    const doorV1 = { id: "door-v1", targetId: "IMG-DOOR", kind: "image" as const, url: "/media/door.png", path: `${episode}/制作成果/IMG-DOOR/door.png` };
    const cutClip = { id: "seg-1", targetId: "分段", kind: "video" as const, url: "/media/CUT-EP001-001.mp4", path: `${episode}/制作成果/成片/分段/CUT-EP001-001.mp4` };
    const html = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="assets"
      selectedId={undefined}
      jobs={[]}
      versions={[doorV1]}
      libraryVersions={[doorV1, cutClip]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(html).not.toContain("- 外观特征：");
    expect(html).toContain("二十五岁左右都市年轻女宾客。");
    expect(html).not.toContain('class="oh-story-version-strip"');
    expect(html).toContain('data-quiet="true">重新生成</button>');
    expect(html).toContain(">CUT-EP001-001.mp4</strong>");
    expect(html).toContain('<video class="oh-story-media-preview" src="/media/CUT-EP001-001.mp4" muted="" preload="metadata">');
  });

  it("defaults shared GROUP-* shots to their own keyframe and keeps VersionStrip highlight in sync with the main preview", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 司仪报幕\n- 时长：6s\n## SHOT-EP001-002 · 笑容骤僵\n- 时长：4s",
      [`${episode}/视频提示词.md`]: [
        "## MOTION-EP001-001 · 司仪报幕\n- 分镜：SHOT-EP001-001",
        "## MOTION-EP001-002 · 笑容骤僵\n- 分镜：SHOT-EP001-002",
        "## GROUP-EP001-01 · 礼堂开场\n- 成员：MOTION-EP001-001、MOTION-EP001-002\n### 可复制提示词\n> Group video"
      ].join("\n")
    }, episode);
    const sharedVersions = [
      { id: "grp-video", targetId: "GROUP-EP001-01", kind: "video" as const, url: "/media/group1.mp4", path: `${episode}/制作成果/视频/GROUP-EP001-01.mp4` },
      { id: "shot1-kf", targetId: "SHOT-EP001-001", kind: "image" as const, url: "/media/shot1.png", path: `${episode}/制作成果/关键帧/SHOT-EP001-001.png` },
      { id: "shot2-kf", targetId: "SHOT-EP001-002", kind: "image" as const, url: "/media/shot2.png", path: `${episode}/制作成果/关键帧/SHOT-EP001-002.png` }
    ];
    const defaultHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="shots"
      selectedId={undefined}
      jobs={[]}
      versions={sharedVersions}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    // Main previews show distinct keyframes, and V2 (keyframe) is highlighted in VersionStrip.
    expect(defaultHtml).toContain('<img class="oh-story-media-preview" src="/media/shot1.png"');
    expect(defaultHtml).toContain('<img class="oh-story-media-preview" src="/media/shot2.png"');
    expect(defaultHtml).toContain('aria-label="选择 SHOT-EP001-001 版本 2" data-selected="true"');
    expect(defaultHtml).not.toContain('aria-label="选择 SHOT-EP001-001 版本 1" data-selected="true"');

    // Explicit selection of the group video switches BOTH main preview and VersionStrip highlight to V1.
    const explicitHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="shots"
      selectedId={undefined}
      jobs={[]}
      versions={sharedVersions}
      libraryVersions={[]}
      selections={{ "SHOT-EP001-001": "grp-video" }}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(explicitHtml).toContain('<video class="oh-story-media-preview" src="/media/group1.mp4" controls=""');
    expect(explicitHtml).toContain('aria-label="选择 SHOT-EP001-001 版本 1" data-selected="true"');
  });

  it("keeps short dialogue subtitle blocks legible, strips redundant audio wrappers, and displays shot duration and CUT badges", () => {
    const episode = "剧集/EP001";
    const docs = {
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 礼堂开场\n- 时长：6s",
      [`${episode}/视频提示词.md`]: "## MOTION-EP001-001 · 礼堂开场\n- 分镜：SHOT-EP001-001\n## GROUP-EP001-01 · 开场组\n- 成员：MOTION-EP001-001",
      [`${episode}/剪辑单.md`]: [
        "# EP001 剪辑单",
        "- 成片目标时长：100.00 秒",
        "## CUT-EP001-001 · 礼堂开场",
        "- 来源：GROUP-EP001-01",
        "- 入点：0.00",
        "- 出点：100.00",
        "- 时长：100.00",
        "- 声音：保留原声（婚礼礼堂掌声与原生对白）",
        "- 字幕 1：1.00-3.50 下面有请新娘！"
      ].join("\n")
    };
    const production = parseEpisodeProduction(docs, episode);
    const html = renderToStaticMarkup(<SequenceBoard
      production={production}
      documents={docs}
      jobs={[]}
      sequence={[{ shotId: "SHOT-EP001-001", versionId: "still" }]}
      versions={versions}
      episodeDirectory={episode}
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    // 2.5s out of 100s = 2.5% share — must NOT be hidden with data-tight="true"
    expect(html).toContain('class="oh-story-tl-sub" style="left:1%;width:max(4px, calc(2.5% - 2px))"');
    expect(html).not.toContain('class="oh-story-tl-sub" data-tight="true"');
    expect(html).toContain(">婚礼礼堂掌声与原生对白</button>");
    expect(html).not.toContain("保留原声（婚礼礼堂掌声");
    expect(html).toContain('class="oh-story-sequence-badge">6s</span>');
    expect(html).toContain('class="oh-story-sequence-badge oh-story-sequence-cut-badge">CUT 01</span>');
    // Sequence move controls use crisp 14px SVG chevrons instead of raw ↑/↓ Unicode arrows
    expect(html).toContain('aria-label="上移 礼堂开场" disabled=""><svg width="14" height="14"');
    expect(html).toContain('aria-label="下移 礼堂开场" disabled=""><svg width="14" height="14"');
    expect(html).not.toContain(">↑</button>");
    expect(html).not.toContain(">↓</button>");
    // Timeline ruler and tracks are wrapped in a horizontal-scroll container for narrow/mobile viewports
    expect(html).toContain('class="oh-story-tl-scroll"');
    expect(html).toContain('class="oh-story-timeline-tracks oh-story-tl-canvas"');
  });

  it("uses shot-specific keyframe thumbnails in SequenceBoard for shared GROUP-* videos and clear novice copy across ShotBoard & TaskBoard", () => {
    const episode = "剧集/EP001";
    const production = parseEpisodeProduction({
      [`${episode}/分镜.md`]: "## SHOT-EP001-001 · 司仪报幕\n- 时长：6s\n\n### 首帧提示词\n> shot 1\n\n## SHOT-EP001-002 · 笑容骤僵\n- 时长：4s\n\n### 首帧提示词\n> shot 2",
      [`${episode}/视频提示词.md`]: [
        "## MOTION-EP001-001 · 司仪报幕\n- 分镜：SHOT-EP001-001",
        "## MOTION-EP001-002 · 笑容骤僵\n- 分镜：SHOT-EP001-002",
        "## GROUP-EP001-01 · 礼堂开场\n- 成员：MOTION-EP001-001、MOTION-EP001-002\n### 可复制提示词\n> Group video"
      ].join("\n")
    }, episode);
    const sharedVersions = [
      { id: "grp-video", targetId: "GROUP-EP001-01", kind: "video" as const, url: "/media/group1.mp4", path: `${episode}/制作成果/视频/GROUP-EP001-01.mp4` },
      { id: "shot1-kf", targetId: "SHOT-EP001-001", kind: "image" as const, url: "/media/shot1.png", path: `${episode}/制作成果/关键帧/SHOT-EP001-001.png` },
      { id: "shot2-kf", targetId: "SHOT-EP001-002", kind: "image" as const, url: "/media/shot2.png", path: `${episode}/制作成果/关键帧/SHOT-EP001-002.png` }
    ];
    const seqHtml = renderToStaticMarkup(<SequenceBoard
      production={production}
      jobs={[]}
      sequence={[
        { shotId: "SHOT-EP001-001", versionId: "grp-video" },
        { shotId: "SHOT-EP001-002", versionId: "grp-video" }
      ]}
      versions={sharedVersions}
      episodeDirectory={episode}
      onSequenceChange={() => undefined}
      onCompose={() => undefined}
    />);
    expect(seqHtml).toContain('<img class="oh-story-media-preview" src="/media/shot1.png"');
    expect(seqHtml).toContain('<img class="oh-story-media-preview" src="/media/shot2.png"');
    expect(seqHtml).not.toContain('<video class="oh-story-media-preview" src="/media/group1.mp4"');

    // ShotBoard copy: 重新生成关键帧 / 重新生成视频 when ready, 生成关键帧 when not ready, batch labels, and 提示词与原文
    const shotsHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="shots"
      selectedId={undefined}
      jobs={[]}
      versions={[sharedVersions[0]!, sharedVersions[1]!]}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(shotsHtml).toContain(">批量生成关键帧</button>");
    expect(shotsHtml).toContain(">批量生成视频</button>");
    expect(shotsHtml).toContain(">重新生成关键帧</button>");
    expect(shotsHtml).toContain(">生成关键帧</button>");
    expect(shotsHtml).toContain(">重新生成视频</button>");
    expect(shotsHtml).toContain("<summary>提示词与原文</summary>");
    expect(shotsHtml).not.toContain("<summary>制作详情</summary>");

    // TaskBoard empty state copy
    const tasksHtml = renderToStaticMarkup(<DramaProductionView
      sessionId="s1"
      production={production}
      sessionRunning={false}
      queue={[]}
      section="tasks"
      selectedId={undefined}
      jobs={[]}
      versions={[]}
      libraryVersions={[]}
      selections={{}}
      manualReferences={{}}
      sequence={[]}
      canvas={{}}
      viewport={undefined}
      onSectionChange={() => undefined}
      onSelect={() => undefined}
      onNavigate={() => undefined}
      onJobsChange={() => undefined}
      onSelectionsChange={() => undefined}
      onManualReferencesChange={() => undefined}
      onOpenMedia={() => undefined}
      onSequenceChange={() => undefined}
      onCanvasChange={() => undefined}
      onViewportChange={() => undefined}
      onDispatchPrompt={async () => undefined}
      onCancelTurn={async () => undefined}
      onRemoveQueued={async () => undefined}
      onRefresh={() => undefined}
    />);
    expect(tasksHtml).toContain("<h2>本次会话暂无进行中的生成任务</h2>");
    expect(tasksHtml).toContain("已生成的画面在分镜和设定里");
    expect(tasksHtml).toContain(">去分镜生成</button>");
    expect(tasksHtml).toContain(">生成任务</button>");
    expect(tasksHtml).not.toContain("生成记录");
  });
});
