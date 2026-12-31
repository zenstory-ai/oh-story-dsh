import { useLayoutEffect, useRef, type RefObject } from "react";
import { useI18n } from "./i18n.js";
import { saveKeys } from "./workbench-shortcuts.js";
import { WorkbenchTooltip } from "./workbench-tooltip.js";

/**
 * 保存 for the document of the surrounding header; render it while the document is unsaved or saving.
 * It stays in place through the request, and hands its focus on when the save finished and it leaves.
 */
export function SaveButton({ saving, editorRef, onSave }: {
  readonly saving: boolean;
  /** The document's text box; absent while the document is only being read. */
  readonly editorRef: RefObject<HTMLTextAreaElement | null>;
  readonly onSave: () => void;
}) {
  const { t } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const element = button.current;
    return () => {
      if (element === null || document.activeElement !== element) return;
      const next = editorRef.current
        ?? element.parentElement?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
        ?? element.parentElement?.querySelector<HTMLElement>("button:not(.oh-story-save)");
      next?.focus({ preventScroll: true });
    };
  }, [editorRef]);
  return <WorkbenchTooltip label={t("shared.save")} keys={saveKeys()}>
    <button ref={button} className="oh-story-save" type="button" aria-disabled={saving || undefined} onClick={() => { if (!saving) onSave(); }}>{t(saving ? "shared.saving" : "shared.save")}</button>
  </WorkbenchTooltip>;
}
