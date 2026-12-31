import { Component, type ReactNode } from "react";
import { useI18n } from "./i18n.js";

/** A component of its own: a class cannot follow a language switch, a hook does. */
function RenderFailure({ error, label, onReload, onCollapse }: {
  readonly error: Error;
  readonly label: string | undefined;
  readonly onReload: () => void;
  readonly onCollapse: (() => void) | undefined;
}) {
  const { t } = useI18n();
  return <div className="oh-story-error-boundary" role="alert">
    <strong>{t("shell.boundary.title", { label: label ?? t("shell.boundary.workbench") })}</strong>
    <p>{error.message || t("shell.boundary.unknown")}</p>
    <div>
      <button type="button" onClick={onReload}>{t("shell.boundary.reload")}</button>
      {onCollapse !== undefined && <button type="button" onClick={() => { onReload(); onCollapse(); }}>{t("shell.boundary.collapse")}</button>}
    </div>
  </div>;
}

export class WorkbenchErrorBoundary extends Component<
  { readonly children: ReactNode; readonly label?: string; readonly onCollapse?: () => void },
  { readonly error?: Error | undefined }
> {
  override state: { readonly error?: Error | undefined } = {};
  static getDerivedStateFromError(error: Error): { readonly error: Error } { return { error }; }
  override render(): ReactNode {
    if (this.state.error === undefined) return this.props.children;
    return <RenderFailure error={this.state.error} label={this.props.label} onReload={() => { this.setState({ error: undefined }); }} onCollapse={this.props.onCollapse} />;
  }
}
