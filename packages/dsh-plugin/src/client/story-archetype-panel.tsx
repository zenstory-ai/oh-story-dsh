import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArchetypeCard, ArchetypeQueryPayload, ArchetypeTrackMeta } from "../archetype-atlas.js";
import type { HostText } from "../host-text.js";
import { message, useI18n, type I18n, type PlainKey, type UiText } from "./i18n.js";
import { CloseIcon, RefreshIcon, SearchIcon, SparkIcon } from "./workbench-icons.js";
import { WorkbenchSelect, type WorkbenchSelectOption } from "./workbench-select.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";
import { ohStoryEndpointUrl, onEscape } from "./workbench-ui.js";

export interface StoryArchetypePanelProps {
  readonly sessionId: string;
  readonly selectedPath: string | undefined;
  readonly onClose: () => void;
  readonly onDiscussInChat: (prompt: string) => void;
  /** Optional initial snapshot used by SSR/static contract tests. */
  readonly initialPayload?: ArchetypeQueryPayload | undefined;
}

const CHAPTER_BAND_OPTIONS: ReadonlyArray<{ readonly value: string; readonly labelKey: PlainKey }> = [
  { value: "", labelKey: "archetypes.band.all" },
  { value: "1-3", labelKey: "archetypes.band.golden" },
  { value: "4-15", labelKey: "archetypes.band.4to15" },
  { value: "16-50", labelKey: "archetypes.band.16to50" },
  { value: "51-100", labelKey: "archetypes.band.51to100" }
];

export function formatArchetypeCardDiscussionPrompt(i18n: I18n, trackLabel: string, card: ArchetypeCard): string {
  if (card.variants.length > 0) {
    return i18n.t("archetypes.prompt.cardWithVariants", {
      track: trackLabel,
      title: card.title,
      story: card.story,
      variants: card.variants.slice(0, 2).join("; ")
    });
  }
  return i18n.t("archetypes.prompt.card", {
    track: trackLabel,
    title: card.title,
    story: card.story
  });
}

export function formatArchetypeChainDiscussionPrompt(i18n: I18n, trackLabel: string, chain: string): string {
  return i18n.t("archetypes.prompt.chain", {
    track: trackLabel,
    chain
  });
}

function buildArchetypeUrl(params: {
  readonly sessionId: string;
  readonly selectedPath?: string | undefined;
  readonly track?: string | undefined;
  readonly world?: string | undefined;
  readonly stage?: string | undefined;
  readonly band?: string | undefined;
  readonly query?: string | undefined;
  readonly refresh?: boolean | undefined;
}): string {
  const base = ohStoryEndpointUrl("archetypes");
  const search = new URLSearchParams();
  search.set("sessionId", params.sessionId);
  if (params.selectedPath !== undefined && params.selectedPath !== "") search.set("selectedPath", params.selectedPath);
  if (params.track !== undefined && params.track !== "") search.set("track", params.track);
  if (params.world !== undefined && params.world !== "") search.set("world", params.world);
  if (params.stage !== undefined && params.stage !== "") search.set("stage", params.stage);
  if (params.band !== undefined && params.band !== "") search.set("band", params.band);
  if (params.query !== undefined && params.query.trim() !== "") search.set("query", params.query.trim());
  if (params.refresh === true) search.set("refresh", "1");
  const qs = search.toString();
  return `${base}${base.includes("?") ? "&" : "?"}${qs}`;
}

function isHostText(value: unknown): value is HostText {
  return typeof value === "object" && value !== null
    && typeof (value as { readonly en?: unknown }).en === "string"
    && typeof (value as { readonly zh?: unknown }).zh === "string";
}

export function StoryArchetypePanel({
  sessionId,
  selectedPath,
  onClose,
  onDiscussInChat,
  initialPayload
}: StoryArchetypePanelProps) {
  const i18n = useI18n();
  const { t, plural, text } = i18n;
  const panelRef = useRef<HTMLElement>(null);

  const [payload, setPayload] = useState<ArchetypeQueryPayload | undefined>(initialPayload);
  const [loading, setLoading] = useState<boolean>(initialPayload === undefined);
  const [error, setError] = useState<UiText | undefined>(undefined);

  const [selectedTrack, setSelectedTrack] = useState<string>(initialPayload?.track?.trackId ?? "");
  const [world, setWorld] = useState<string>("");
  const [stage, setStage] = useState<string>("");
  const [band, setBand] = useState<string>("");
  const [searchInput, setSearchInput] = useState<string>("");
  const [debouncedQuery, setDebouncedQuery] = useState<string>("");
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const manualRefreshRef = useRef<boolean>(false);

  useEffect(() => onEscape(() => panelRef.current, onClose), [onClose]);

  useEffect(() => {
    const timer = globalThis.setTimeout(() => {
      setDebouncedQuery(searchInput);
    }, 180);
    return () => { globalThis.clearTimeout(timer); };
  }, [searchInput]);

  useEffect(() => {
    if (initialPayload !== undefined && refreshNonce === 0 && selectedTrack === (initialPayload.track?.trackId ?? "") && world === "" && stage === "" && band === "" && debouncedQuery === "") {
      return;
    }
    const controller = new AbortController();
    const forceRefresh = manualRefreshRef.current;
    manualRefreshRef.current = false;
    setLoading(true);
    setError(undefined);

    const url = buildArchetypeUrl({
      sessionId,
      selectedPath,
      track: selectedTrack !== "" ? selectedTrack : undefined,
      world: world !== "" ? world : undefined,
      stage: stage !== "" ? stage : undefined,
      band: band !== "" ? band : undefined,
      query: debouncedQuery !== "" ? debouncedQuery : undefined,
      refresh: forceRefresh
    });

    void globalThis.fetch(url, { method: "GET", credentials: "same-origin", signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => undefined) as { readonly message?: unknown } | undefined;
          if (isHostText(body?.message)) {
            setError(body.message);
            return undefined;
          }
          if (typeof body?.message === "string" && body.message !== "") {
            setError(body.message);
            return undefined;
          }
          setError(message("archetypes.error.http", { status: res.status }));
          return undefined;
        }
        return await res.json() as ArchetypeQueryPayload;
      })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data !== undefined) {
          setPayload(data);
          if (selectedTrack === "" && data.track !== undefined) {
            setSelectedTrack(data.track.trackId);
          }
        }
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setError(message("archetypes.error.generic"));
        setLoading(false);
      });

    return () => { controller.abort(); };
  }, [sessionId, selectedPath, selectedTrack, world, stage, band, debouncedQuery, refreshNonce, initialPayload]);

  const handleSelectTrack = useCallback((nextTrackId: string) => {
    setSelectedTrack(nextTrackId);
    setWorld("");
    setStage("");
    setBand("");
  }, []);

  const handleManualRefresh = useCallback(() => {
    manualRefreshRef.current = true;
    setRefreshNonce((n) => n + 1);
  }, []);

  const trackOptions = useMemo((): readonly WorkbenchSelectOption[] => {
    const catalog: readonly ArchetypeTrackMeta[] = payload?.catalog ?? [];
    const longGroup = i18n.t("archetypes.track.longGroup");
    const shortGroup = i18n.t("archetypes.track.shortGroup");
    return catalog.map((item) => ({
      value: item.trackId,
      label: i18n.text(item.title),
      group: item.mode === "long" ? longGroup : shortGroup
    }));
  }, [i18n, payload?.catalog]);

  const activeTrack = payload?.track;
  const activeTrackLabel = activeTrack !== undefined ? text(activeTrack.title) : t("archetypes.title");
  const isLongTrack = activeTrack?.mode !== "short";
  const activeWorlds = payload?.worlds ?? [];
  const effectiveWorld = world !== "" && activeWorlds.includes(world) ? world : (activeWorlds[0] ?? "");
  const availableStages = useMemo((): readonly string[] => {
    if (payload === undefined) return [];
    if (world !== "") return payload.stagesByWorld[world] ?? [];
    if (effectiveWorld !== "") return payload.stagesByWorld[effectiveWorld] ?? [];
    return [];
  }, [payload, world, effectiveWorld]);

  const activeCombos = useMemo((): readonly string[] => {
    if (payload === undefined) return [];
    if (world !== "") return payload.combosByWorld[world] ?? [];
    const merged: string[] = [];
    for (const w of payload.worlds) {
      for (const combo of payload.combosByWorld[w] ?? []) {
        merged.push(payload.worlds.length > 1 ? `[${w}] ${combo}` : combo);
      }
    }
    return merged;
  }, [payload, world]);

  const autoMatched = payload?.detectedGenre !== undefined
    && activeTrack !== undefined
    && activeTrack.name === payload.detectedGenre;

  return <section ref={panelRef} className="oh-story-archetype-panel" aria-label={t("archetypes.title")}>
    <div className="oh-story-archetype-head">
      <div className="oh-story-archetype-title-group">
        <span className="oh-story-archetype-badge-icon" aria-hidden="true"><SparkIcon size={15} /></span>
        <h3>{t("archetypes.title")}</h3>
        {trackOptions.length > 0 && <div className="oh-story-archetype-track-picker">
          <WorkbenchSelect
            ariaLabel={t("archetypes.track.aria")}
            value={activeTrack?.trackId ?? selectedTrack}
            options={trackOptions}
            onChange={handleSelectTrack}
          />
        </div>}
        {autoMatched && <span className="oh-story-archetype-match-pill">{t("archetypes.matched")}</span>}
        {payload?.offline === true && !payload.degraded && <span className="oh-story-archetype-offline-pill">{t("archetypes.offlineCache")}</span>}
      </div>

      <div className="oh-story-archetype-controls">
        <div className="oh-story-archetype-search">
          <SearchIcon size={14} />
          <input
            type="search"
            value={searchInput}
            placeholder={t("archetypes.search.placeholder")}
            aria-label={t("archetypes.search.aria")}
            onChange={(event) => { setSearchInput(event.target.value); }}
          />
          {searchInput !== "" && <WorkbenchTooltip label={t("archetypes.search.clear")}><button
            type="button"
            className="oh-workbench-icon-btn"
            aria-label={t("archetypes.search.clear")}
            onClick={() => { setSearchInput(""); setDebouncedQuery(""); }}
          ><CloseIcon size={13} /></button></WorkbenchTooltip>}
        </div>
        <WorkbenchTooltip label={t("archetypes.refresh")}><button
          type="button"
          className="oh-workbench-icon-btn"
          aria-label={t("archetypes.refresh")}
          onClick={handleManualRefresh}
        ><RefreshIcon size={14} /></button></WorkbenchTooltip>
        <WorkbenchTooltip label={t("archetypes.close")}><button
          type="button"
          className="oh-workbench-icon-btn"
          aria-label={t("archetypes.close")}
          onClick={onClose}
        ><CloseIcon size={14} /></button></WorkbenchTooltip>
      </div>
    </div>

    {(activeWorlds.length > 1 || availableStages.length > 0 || isLongTrack) && <div className="oh-story-archetype-filters">
      {activeWorlds.length > 1 && <div className="oh-story-archetype-chip-row" role="group" aria-label={t("archetypes.filter.worldAria")}>
        <button type="button" aria-pressed={world === ""} onClick={() => { setWorld(""); setStage(""); }}>{t("archetypes.filter.allWorlds")}</button>
        {activeWorlds.map((w) => <button type="button" key={w} aria-pressed={world === w} onClick={() => { setWorld(w); setStage(""); }}>{w}</button>)}
      </div>}

      {availableStages.length > 0 && <div className="oh-story-archetype-chip-row" role="group" aria-label={t("archetypes.filter.stageAria")}>
        <button type="button" aria-pressed={stage === ""} onClick={() => { setStage(""); }}>{t("archetypes.filter.allStages")}</button>
        {availableStages.map((st, idx) => {
          const val = String(idx + 1);
          return <button type="button" key={st} aria-pressed={stage === val} onClick={() => { setStage(stage === val ? "" : val); }}>{idx + 1}. {st}</button>;
        })}
      </div>}

      {isLongTrack && <div className="oh-story-archetype-chip-row" role="group" aria-label={t("archetypes.filter.bandAria")}>
        {CHAPTER_BAND_OPTIONS.map((opt) => <button
          type="button"
          key={opt.value || "all"}
          aria-pressed={band === opt.value}
          onClick={() => { setBand(band === opt.value ? "" : opt.value); }}
        >{t(opt.labelKey)}</button>)}
      </div>}
    </div>}

    {activeCombos.length > 0 && <details className="oh-story-archetype-chains">
      <summary>{plural("archetypes.chains.summary", activeCombos.length)}</summary>
      <ul>
        {activeCombos.map((chain) => <li key={chain}>
          <span>{chain}</span>
          <button
            type="button"
            onClick={() => { onDiscussInChat(formatArchetypeChainDiscussionPrompt(i18n, activeTrackLabel, chain)); }}
          >{t("archetypes.discuss")}</button>
        </li>)}
      </ul>
    </details>}

    {error !== undefined
      ? <div className="oh-story-archetype-status" role="alert">
          <span>{text(error)}</span>
          <button type="button" onClick={handleManualRefresh}>{t("archetypes.retry")}</button>
        </div>
      : loading && payload === undefined
        ? <div className="oh-story-archetype-status oh-loading-state" role="status">{t("archetypes.loading")}</div>
        : payload?.degraded === true
          ? <div className="oh-story-archetype-status" role="status">
              <span>{payload.message !== undefined ? text(payload.message) : t("archetypes.offline.fallback")}</span>
              <button type="button" onClick={handleManualRefresh}>{t("archetypes.retry")}</button>
            </div>
          : (payload?.cards.length ?? 0) === 0
            ? <div className="oh-story-archetype-status" role="status">
                <span>{t("archetypes.empty")}</span>
                {(world !== "" || stage !== "" || band !== "" || searchInput !== "") && <button
                  type="button"
                  onClick={() => { setWorld(""); setStage(""); setBand(""); setSearchInput(""); setDebouncedQuery(""); }}
                >{t("archetypes.resetFilters")}</button>}
              </div>
            : <div className="oh-story-archetype-body">
                <div className="oh-story-archetype-count" aria-live="polite">
                  {t("archetypes.count", { total: payload?.totalMatched ?? 0, shown: payload?.cards.length ?? 0 })}
                </div>
                <div className="oh-story-archetype-grid">
                  {(payload?.cards ?? []).map((card) => {
                    const stageLabel = card.leaf !== "" && card.leaf !== card.stage
                      ? `${card.stage} · ${card.leaf}`
                      : (card.stage || card.leaf);
                    return <article key={card.id} className="oh-story-archetype-card">
                      <div className="oh-story-archetype-card-meta">
                        <span>{card.world}{stageLabel !== "" ? ` · ${stageLabel}` : ""}</span>
                        {card.chapterBandLabel !== "" && <em>{card.chapterBandLabel}</em>}
                      </div>
                      <h4>{card.title}</h4>
                      <p className="oh-story-archetype-story">{card.story}</p>
                      {card.variants.length > 0 && <div className="oh-story-archetype-variants">
                        <strong>{t("archetypes.card.variants")}</strong>
                        <span>{i18n.list(card.variants)}</span>
                      </div>}
                      {card.coOccursWith.length > 0 && <div className="oh-story-archetype-paired">
                        <strong>{t("archetypes.card.paired")}</strong>
                        <div>
                          {card.coOccursWith.map((pairedTitle) => <WorkbenchTooltip key={pairedTitle} label={t("archetypes.card.searchPaired")}><button
                            type="button"
                            onClick={() => { setWorld(""); setStage(""); setBand(""); setSearchInput(pairedTitle); setDebouncedQuery(pairedTitle); }}
                          >{pairedTitle}</button></WorkbenchTooltip>)}
                        </div>
                      </div>}
                      <footer>
                        <button
                          type="button"
                          className="oh-story-archetype-discuss"
                          onClick={() => { onDiscussInChat(formatArchetypeCardDiscussionPrompt(i18n, activeTrackLabel, card)); }}
                        >{t("archetypes.discuss")}</button>
                      </footer>
                    </article>;
                  })}
                </div>
              </div>}
  </section>;
}
