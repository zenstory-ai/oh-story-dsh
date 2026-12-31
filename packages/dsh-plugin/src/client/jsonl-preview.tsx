import { message, useI18n, type UiText } from "./i18n.js";

const TITLE_KEYS = [
  "display_name", "title", "name", "shot_id", "scene_id", "episode_id", "character_id",
  "location_id", "view_id", "prop_id", "state_id", "decision_id", "occurrence_id", "record_id", "id"
] as const;

export interface JsonlRecord {
  readonly line: number;
  readonly raw: string;
  readonly value?: unknown;
  readonly title: UiText;
  readonly type?: string;
  readonly status?: string;
  readonly error?: string;
}

function objectRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function stringField(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return undefined;
}

function metadata(value: unknown, line: number): Pick<JsonlRecord, "title" | "type" | "status"> {
  const record = objectRecord(value);
  if (record === undefined) return { title: typeof value === "string" ? value : JSON.stringify(value) ?? message("shell.jsonl.line", { line }) };
  const type = stringField(record, ["record_type", "type", "kind"]);
  const acceptance = objectRecord(record.creator_acceptance);
  const status = stringField(record, ["status"]) ?? (acceptance === undefined ? undefined : stringField(acceptance, ["status"]));
  return {
    title: stringField(record, TITLE_KEYS) ?? message("shell.jsonl.record", { line }),
    ...(type === undefined ? {} : { type }),
    ...(status === undefined ? {} : { status })
  };
}

export function parseJsonl(content: string): JsonlRecord[] {
  const records: JsonlRecord[] = [];
  const lines = content.replaceAll("\r\n", "\n").split("\n");
  for (const [index, raw] of lines.entries()) {
    if (raw.trim() === "") continue;
    try {
      const value = JSON.parse(raw) as unknown;
      records.push({ line: index + 1, raw, value, ...metadata(value, index + 1) });
    } catch (error) {
      records.push({
        line: index + 1,
        raw,
        title: message("shell.jsonl.invalidLine", { line: index + 1 }),
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }
  return records;
}

const PREVIEW_LIMIT = 200;

export function JsonlPreview({ content, label }: { readonly content: string; readonly label: string }) {
  const { t, plural, text } = useI18n();
  const records = parseJsonl(content);
  if (records.length === 0) return <div className="oh-story-markdown-empty">{t("shell.jsonl.empty")}</div>;
  const valid = records.filter((record) => record.error === undefined).length;
  const errors = records.length - valid;
  const visible = records.slice(0, PREVIEW_LIMIT);
  return <section className="oh-story-jsonl" aria-label={t("shell.jsonl.label", { label })}>
    <header className="oh-story-jsonl-summary">
      <strong>{plural(errors === 0 ? "shell.jsonl.records" : "shell.jsonl.validRecords", valid)}</strong>
      {errors > 0 && <span>{plural("shell.jsonl.invalidRecords", errors)}</span>}
      {records.length > PREVIEW_LIMIT && <span>{t("shell.jsonl.limited", { limit: PREVIEW_LIMIT })}</span>}
    </header>
    <div className="oh-story-jsonl-records">
      {visible.map((record) => record.error === undefined
        ? <details key={record.line} open={records.length <= 2}>
          <summary>
            <span>{t("shell.jsonl.line", { line: record.line })}</span>
            <strong>{text(record.title)}</strong>
            {record.type !== undefined && <code>{record.type}</code>}
            {record.status !== undefined && <em>{record.status}</em>}
          </summary>
          <pre><code>{JSON.stringify(record.value, null, 2)}</code></pre>
        </details>
        : <div className="oh-story-jsonl-error" key={record.line} role="alert">
          <strong>{text(record.title)}</strong>
          <span>{record.error}</span>
          <pre>{record.raw}</pre>
        </div>)}
    </div>
  </section>;
}
