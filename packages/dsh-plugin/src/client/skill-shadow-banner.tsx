import { useEffect, useState } from "react";
import type { SkillShadow, SkillShadowReport } from "../skill-shadowing.js";
import { CloseIcon } from "./workbench-icons.js";
import { endpoint } from "./workbench-ui.js";

function isShadow(value: unknown): value is SkillShadow {
  if (typeof value !== "object" || value === null) return false;
  const shadow = value as Record<string, unknown>;
  return typeof shadow.name === "string" && typeof shadow.provider === "string" && typeof shadow.source === "string"
    && (shadow.path === undefined || typeof shadow.path === "string")
    && (shadow.target === undefined || typeof shadow.target === "string");
}

/** Read the route body defensively: a malformed or older body shows no banner rather than a broken one. */
export function parseSkillShadowReport(value: unknown): SkillShadowReport | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const body = value as Record<string, unknown>;
  if (!Array.isArray(body.shadows) || typeof body.complete !== "boolean") return undefined;
  return { shadows: body.shadows.filter(isShadow), complete: body.complete };
}

/**
 * The Session's shadowed plugin Skills, read again whenever the Session stops running (an Agent
 * turn is what usually installs a local copy). A failed read shows nothing: the banner is advice,
 * and the pre-execute check still asks before a shadowed Skill loads.
 */
export function useSkillShadows(sessionId: string, sessionRunning: boolean): SkillShadowReport | undefined {
  const [report, setReport] = useState<SkillShadowReport>();
  useEffect(() => {
    if (sessionRunning) return;
    const controller = new AbortController();
    void fetch(endpoint("skill-shadows", sessionId), { signal: controller.signal })
      .then(async (response) => response.ok ? parseSkillShadowReport(await response.json()) : undefined)
      .then((next) => { if (!controller.signal.aborted) setReport(next); })
      .catch(() => { if (!controller.signal.aborted) setReport(undefined); });
    return () => { controller.abort(); };
  }, [sessionId, sessionRunning]);
  return report;
}

function shadowKey(shadow: SkillShadow): string {
  return `${shadow.name}\0${shadow.path ?? ""}`;
}

/** One line per shadowed Skill, worded as the pre-execute check's `displayReason`. */
export function SkillShadowBanner({ report }: { readonly report: SkillShadowReport | undefined }) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  const visible = report?.shadows.filter((shadow) => !dismissed.has(shadowKey(shadow))) ?? [];
  if (report === undefined || visible.length === 0) return null;
  return <aside className="oh-story-skill-shadows" role="status" aria-label="Skill 被本地副本覆盖">
    <header>
      <strong>Skill 被本地副本覆盖</strong>
      <button type="button" className="oh-workbench-icon-btn" aria-label="关闭 Skill 覆盖提示" onClick={() => {
        setDismissed((current) => new Set([...current, ...visible.map(shadowKey)]));
      }}><CloseIcon size={14} /></button>
    </header>
    <ul>
      {visible.map((shadow) => <li key={shadowKey(shadow)}>
        <code>{shadow.name}</code> 将加载 <code>{shadow.path ?? shadow.source}</code> 处的副本，而不是 oh-story-dsh 为 DSH 改造的版本。
        {shadow.target !== undefined && <>要用改造版，请重命名或删除 <code>{shadow.target}</code>。</>}
      </li>)}
    </ul>
    {!report.complete && <p>DSH 本次的 Skill 发现不完整，结果可能不全。</p>}
  </aside>;
}
