import { Component, type ReactNode } from "react";

export class WorkbenchErrorBoundary extends Component<
  { readonly children: ReactNode; readonly label?: string; readonly onCollapse?: () => void },
  { readonly error?: Error | undefined }
> {
  override state: { readonly error?: Error | undefined } = {};
  static getDerivedStateFromError(error: Error): { readonly error: Error } { return { error }; }
  override render(): ReactNode {
    if (this.state.error === undefined) return this.props.children;
    return <div className="oh-story-error-boundary" role="alert">
      <strong>{this.props.label ?? "创作工作台"}渲染遇到问题</strong>
      <p>{this.state.error.message || "发生了意外的界面错误。"}</p>
      <div>
        <button type="button" onClick={() => { this.setState({ error: undefined }); }}>重新加载视图</button>
        {this.props.onCollapse !== undefined && <button type="button" onClick={() => { this.setState({ error: undefined }); this.props.onCollapse?.(); }}>收起工作台</button>}
      </div>
    </div>;
  }
}
