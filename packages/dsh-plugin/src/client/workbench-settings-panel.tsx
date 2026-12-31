import { useEffect, useId, useRef } from "react";
import { workbenchLabel, type WorkbenchMode } from "./file-activity.js";
import { useI18n } from "./i18n.js";
import { MediaServicesEntry } from "./media-services.js";
import { holdsUnsavedSetting } from "./media-setting-editor.js";
import { CloseIcon, SettingsIcon } from "./workbench-icons.js";
import { visibleWorkbenchModes, WORKBENCH_MODES } from "./workbench-settings.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

export function WorkbenchSettingsButton({ onClick }: { readonly onClick: () => void }) {
  const { t } = useI18n();
  return <WorkbenchTooltip label={t("shell.settings")}><button className="oh-workbench-settings-toggle" type="button" aria-label={t("shell.settings")} aria-haspopup="dialog" onClick={onClick}><SettingsIcon /></button></WorkbenchTooltip>;
}

interface SettingsProps {
  readonly modes: readonly WorkbenchMode[];
  readonly onChange: (modes: readonly WorkbenchMode[]) => void;
}

export function WorkbenchSettingsForm({ modes, onChange }: SettingsProps) {
  const i18n = useI18n();
  const { t } = i18n;
  return <>
    <fieldset>
      <legend>{t("shell.settings.modes")}</legend>
      <div className="oh-workbench-settings-options">{WORKBENCH_MODES.map((mode) => <label key={mode}>
        <input type="checkbox" checked={modes.includes(mode)} disabled={modes.length === 1 && modes.includes(mode)} onChange={(event) => {
          onChange(visibleWorkbenchModes(event.target.checked ? [...modes, mode] : modes.filter((item) => item !== mode)));
        }} />
        <span>{workbenchLabel(i18n, mode)}</span>
      </label>)}</div>
      <p>{t("shell.settings.modes.note")}</p>
      <button type="button" disabled={modes.length === WORKBENCH_MODES.length} onClick={() => { onChange(WORKBENCH_MODES); }}>{t("shared.showAll")}</button>
    </fieldset>
    <section aria-label={t("shell.settings.models.label")}>
      <h3>{t("shell.settings.models")}</h3>
      <p>{t("shell.settings.models.note")}</p>
      <MediaServicesEntry />
    </section>
  </>;
}

export interface DialogBackdropEvent {
  readonly target: unknown;
  readonly detail?: number;
  readonly clientX: number;
  readonly clientY: number;
}

export function isDialogBackdropClick(
  dialog: Pick<HTMLDialogElement, "getBoundingClientRect">,
  event: DialogBackdropEvent
): boolean {
  if (event.target !== dialog) return false;
  if (event.detail === 0 && event.clientX === 0 && event.clientY === 0) return false;
  const rect = dialog.getBoundingClientRect();
  const inside = rect.width > 0 && rect.height > 0
    && event.clientX >= rect.left
    && event.clientX <= rect.right
    && event.clientY >= rect.top
    && event.clientY <= rect.bottom;
  return !inside;
}

export interface DialogBackdropGuard {
  onPointerDown(dialog: Pick<HTMLDialogElement, "getBoundingClientRect"> | null, event: DialogBackdropEvent): void;
  shouldCloseOnClick(dialog: Pick<HTMLDialogElement, "getBoundingClientRect"> | null, event: DialogBackdropEvent): boolean;
}

/**
 * Require both `pointerdown` and `click` outside the dialog box before closing,
 * so dragging a text selection from inside the modal onto the backdrop never dismisses it.
 */
export function createDialogBackdropGuard(): DialogBackdropGuard {
  let pointerDownOnBackdrop = false;
  return {
    onPointerDown(dialog, event) {
      pointerDownOnBackdrop = dialog !== null && isDialogBackdropClick(dialog, event);
    },
    shouldCloseOnClick(dialog, event) {
      const startedOnBackdrop = pointerDownOnBackdrop;
      pointerDownOnBackdrop = false;
      return startedOnBackdrop && dialog !== null && isDialogBackdropClick(dialog, event);
    }
  };
}

export function WorkbenchSettingsPanel({ modes, onChange, onClose }: SettingsProps & { readonly onClose: () => void }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const backdropGuard = useRef(createDialogBackdropGuard());
  const titleId = useId();
  useEffect(() => {
    const element = dialog.current;
    if (element !== null && !element.open) element.showModal();
  }, []);
  return <dialog
    ref={dialog}
    className="oh-workbench-settings"
    // DSH recognises an open modal by these two attributes and then leaves Escape to it; a native
    // <dialog> carries neither, and without them Escape would stop the running Turn instead.
    role="dialog"
    aria-modal="true"
    aria-labelledby={titleId}
    onClose={onClose}
    onPointerDown={(event) => {
      backdropGuard.current.onPointerDown(dialog.current, event);
    }}
    onClick={(event) => {
      if (backdropGuard.current.shouldCloseOnClick(dialog.current, event) && !holdsUnsavedSetting(dialog.current)) dialog.current?.close();
    }}
  >
    <div className="oh-workbench-settings-body">
      <header><h2 id={titleId}>{t("shell.settings")}</h2><button type="button" aria-label={t("shell.settings.close")} onClick={() => { dialog.current?.close(); }}><CloseIcon /></button></header>
      <div className="oh-workbench-settings-scroll"><WorkbenchSettingsForm modes={modes} onChange={onChange} /></div>
    </div>
  </dialog>;
}
