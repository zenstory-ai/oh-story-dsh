import { useEffect, useState } from "react";
import type { SkillShadow, SkillShadowReport } from "../skill-shadowing.js";
import { useI18n } from "./i18n.js";
import { WorkbenchNotice } from "./workbench-notice.js";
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

export interface SkillShadowAdvice extends SkillShadowReport {
  readonly dismiss: () => void;
}

/**
 * The Session's shadowed plugin Skills that the creator has not dismissed, read again whenever the
 * Session stops running (an Agent turn is what usually installs a local copy). A failed read shows
 * nothing: this is advice, and the pre-execute check still asks before a shadowed Skill loads.
 */
export function useSkillShadows(sessionId: string, sessionRunning: boolean): SkillShadowAdvice | undefined {
  const [report, setReport] = useState<SkillShadowReport>();
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(() => new Set());
  useEffect(() => {
    if (sessionRunning) return;
    const controller = new AbortController();
    void fetch(endpoint("skill-shadows", sessionId), { signal: controller.signal })
      .then(async (response) => response.ok ? parseSkillShadowReport(await response.json()) : undefined)
      .then((next) => { if (!controller.signal.aborted) setReport(next); })
      .catch(() => { if (!controller.signal.aborted) setReport(undefined); });
    return () => { controller.abort(); };
  }, [sessionId, sessionRunning]);
  const shadows = report?.shadows.filter((shadow) => !dismissed.has(shadowKey(shadow))) ?? [];
  if (report === undefined || shadows.length === 0) return undefined;
  return { shadows, complete: report.complete, dismiss: () => { setDismissed((current) => new Set([...current, ...shadows.map(shadowKey)])); } };
}

function shadowKey(shadow: SkillShadow): string {
  return `${shadow.name}\0${shadow.path ?? ""}`;
}

/** Says in one line that local copies win over the DSH versions; where they are and what to rename is under 详情. */
export function SkillShadowNotice({ advice: { shadows, complete, dismiss } }: { readonly advice: SkillShadowAdvice }) {
  const { t, rich } = useI18n();
  const names = [...new Set(shadows.map((shadow) => shadow.name))];
  const name = String(names[0]);
  return <WorkbenchNotice
    role="status"
    message={names.length === 1 ? t("shell.shadow.single", { name }) : t("shell.shadow.several", { name, count: names.length })}
    action={{ label: t("shell.shadow.dismiss"), onAction: dismiss }}
    details={<>
      <ul>{shadows.map((shadow) => <li key={shadowKey(shadow)}>
        {rich("shell.shadow.loads", { name: <code>{shadow.name}</code>, path: <code>{shadow.path ?? shadow.source}</code> })}
        {shadow.target !== undefined && rich("shell.shadow.rename", { target: <code>{shadow.target}</code> })}
      </li>)}</ul>
      {!complete && <p>{t("shell.shadow.incomplete")}</p>}
    </>}
  />;
}
