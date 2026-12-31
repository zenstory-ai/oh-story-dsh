import { useEffect, useId, useRef, useState } from "react";
import { ConfirmButton } from "./confirm-button.js";
import { message, useI18n, type UiText } from "./i18n.js";
import type { MediaPreflightSettings, MediaService, MediaServiceField } from "./media-service-catalog.js";
import { isConfigured } from "./media-service-catalog.js";
import { ohStoryEndpointUrl } from "./workbench-ui.js";

const MEDIA_SETTINGS_CHANGED = "oh-story:media-settings-changed";

function notifyMediaSettingsChanged(names: readonly string[]): void {
  if (names.length === 0) return;
  if (typeof window.BroadcastChannel === "undefined") {
    for (const name of names) window.dispatchEvent(new CustomEvent(MEDIA_SETTINGS_CHANGED, { detail: name }));
    return;
  }
  // The sender is separate from the panel listeners, so this reaches the current tab as well.
  const sender = new window.BroadcastChannel(MEDIA_SETTINGS_CHANGED);
  for (const name of names) sender.postMessage(name);
  sender.close();
}

export function useMediaSettingsRefresh(refresh: () => void, settings: MediaPreflightSettings["settings"] | undefined): void {
  useEffect(() => {
    const changed = (name: unknown) => {
      if (typeof name === "string" && (settings === undefined || Object.hasOwn(settings, name))) refresh();
    };
    const channel = typeof window.BroadcastChannel === "undefined" ? undefined : new window.BroadcastChannel(MEDIA_SETTINGS_CHANGED);
    if (channel) channel.onmessage = (event) => { changed(event.data); };
    const onChange = (event: Event) => { changed((event as CustomEvent<string>).detail); };
    window.addEventListener(MEDIA_SETTINGS_CHANGED, onChange);
    window.addEventListener("focus", refresh);
    return () => {
      channel?.close();
      window.removeEventListener(MEDIA_SETTINGS_CHANGED, onChange);
      window.removeEventListener("focus", refresh);
    };
  }, [refresh, settings]);
}

async function changeMediaSetting(change: { readonly action: "save"; readonly name: string; readonly value: string } | { readonly action: "remove"; readonly name: string }): Promise<void> {
  const response = await fetch(ohStoryEndpointUrl("media-settings"), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(change)
  });
  if (!response.ok) throw new Error("Media setting update failed");
  const result = await response.json() as MediaPreflightSettings;
  if (result.settings[change.name] === undefined) throw new Error("Media setting status missing");
}

const UNSAVED_SETTING_KEPT = "oh-story:unsaved-setting-kept";

const unsavedSetting = (panel: Element | null): HTMLInputElement | undefined =>
  [...panel?.querySelectorAll<HTMLInputElement>(".oh-media-editor input") ?? []].find((input) => input.value.trim() !== "");

/** Whether a form in this panel holds typed text that is not saved: a click beside the panel must not throw it away. */
export const holdsUnsavedSetting = (panel: Element | null): boolean => unsavedSetting(panel) !== undefined;

/** For a step that takes the form off the page: true when it holds text that is not saved. The form then says so, and the step must not go ahead. */
export function keepUnsavedSetting(panel: Element | null): boolean {
  const input = unsavedSetting(panel);
  input?.form?.dispatchEvent(new Event(UNSAVED_SETTING_KEPT));
  input?.focus();
  return input !== undefined;
}

/**
 * One service's fields. A value goes from its input straight to the Host: it is never React state,
 * a saved one is never read back, and the inputs start empty.
 */
export function MediaServiceEditor({ service, preflight: { settings, writable, readOnly }, onClose }: {
  readonly service: MediaService;
  readonly preflight: MediaPreflightSettings;
  readonly onClose: () => void;
}) {
  const { t, text } = useI18n();
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<UiText>();
  const problem = useRef<HTMLParagraphElement>(null);
  // It stands at the end of a form that may be taller than its panel.
  useEffect(() => { problem.current?.scrollIntoView({ block: "nearest" }); }, [error]);
  const canWrite = (name: string): boolean => writable && readOnly?.includes(name) !== true;
  const inputOf = (field: MediaServiceField): HTMLInputElement | null => form.current?.querySelector(`[data-media-setting="${field.names[0]}"] input`) ?? null;
  useEffect(() => {
    const element = form.current;
    element?.querySelector("input")?.focus();
    const kept = (): void => { setError(message("media.edit.unsaved")); };
    element?.addEventListener(UNSAVED_SETTING_KEPT, kept);
    return () => { element?.removeEventListener(UNSAVED_SETTING_KEPT, kept); };
  }, []);

  const save = async (): Promise<void> => {
    if (pending) return;
    const filled = service.fields.filter((field) => (inputOf(field)?.value.trim() ?? "") !== "");
    if (filled.length === 0) {
      setError(message("media.edit.empty"));
      return;
    }
    setError(undefined);
    setPending(true);
    const saved: string[] = [];
    let failed: MediaServiceField | undefined;
    for (const field of filled) {
      const input = inputOf(field);
      if (input === null) break;
      try {
        await changeMediaSetting({ action: "save", name: field.names[0], value: input.value });
        input.value = "";
        saved.push(field.names[0]);
      } catch {
        failed = field;
        break;
      }
    }
    setPending(false);
    notifyMediaSettingsChanged(saved);
    if (failed === undefined) {
      onClose();
      return;
    }
    const [name] = failed.names;
    // The Host's own rules (`validEndpoint` in media-credentials.ts).
    const reason = name.endsWith("_BASE_URL") ? "media.edit.notSaved.https"
      : /_(?:URL|ENDPOINT)$/u.test(name) ? "media.edit.notSaved.http" : "media.edit.notSaved";
    setError(message(reason, { field: message(failed.label) }));
    inputOf(failed)?.focus();
  };

  const remove = async (field: MediaServiceField, names: readonly string[]): Promise<void> => {
    if (pending) return;
    setError(undefined);
    setPending(true);
    const removed: string[] = [];
    try {
      for (const name of names) {
        await changeMediaSetting({ action: "remove", name });
        removed.push(name);
      }
    } catch {
      setError(message("media.edit.notRemoved", { field: message(field.label) }));
    } finally {
      setPending(false);
      notifyMediaSettingsChanged(removed);
      // The button that was pressed goes away with the saved value.
      inputOf(field)?.focus();
    }
  };

  const row = (field: MediaServiceField) => {
    const [name] = field.names;
    const state = settings[name];
    if (state === undefined) return null;
    const configured = isConfigured(field, settings);
    const stored = field.names.filter((item) => settings[item]?.source === "stored");
    const source = stored.length > 0 ? t("shared.saved") : configured ? t("media.edit.fromEnvironment") : undefined;
    const noteId = `${id}-${name}`;
    return <div key={name} className="oh-media-field" data-media-setting={name} role="group" aria-label={t(field.label)}>
      <div className="oh-media-field-head">
        <label htmlFor={`${id}-${name}-input`} title={field.names.join(" / ")}>{t(field.label)}</label>
        {source !== undefined && <output>{source}</output>}
        {stored.length > 0 && stored.every(canWrite) && <ConfirmButton label={t("media.edit.remove")} confirmLabel={t("media.edit.remove.confirm")} disabled={pending} onConfirm={() => { void remove(field, stored); }} />}
      </div>
      {canWrite(name)
        ? <input
          id={`${id}-${name}-input`} type={state.secret ? "password" : "text"}
          autoComplete={state.secret ? "new-password" : "off"} spellCheck={false} maxLength={4096} readOnly={pending}
          placeholder={configured ? t("media.edit.replace") : field.example === undefined ? undefined : t("media.edit.example", { example: field.example })}
          aria-describedby={field.note === undefined ? undefined : noteId}
        />
        : <small>{t("media.edit.managed")}</small>}
      {field.note !== undefined && <small id={noteId}>{t(field.note)}</small>}
      {field.pages !== undefined && <small className="oh-media-field-pages">{field.pages.map(({ label, url }) => <a key={url} href={url} target="_blank" rel="noreferrer">{t(label)}</a>)}</small>}
    </div>;
  };

  const advanced = service.fields.filter((field) => field.advanced === true && settings[field.names[0]] !== undefined);
  return <form ref={form} className="oh-media-editor" aria-label={t("media.edit.form", { name: t(service.name) })} noValidate onSubmit={(event) => {
    event.preventDefault();
    void save();
  }}>
    {service.fields.filter((field) => field.advanced !== true).map(row)}
    {advanced.length > 0 && <details className="oh-media-settings"><summary>{t("media.edit.more")}</summary><div className="oh-media-editor-more">{advanced.map(row)}</div></details>}
    {error !== undefined && <p ref={problem} className="oh-media-error" role="alert">{text(error)}</p>}
    <footer>
      <button type="button" className="oh-media-button" disabled={pending} onClick={onClose}>{t("shared.cancel")}</button>
      <button type="submit" className="oh-media-button" data-primary="" disabled={pending}>{t(pending ? "shared.saving" : "shared.save")}</button>
    </footer>
  </form>;
}
