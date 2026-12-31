// @vitest-environment jsdom
import { PartialArguments } from "@deepseek-ai/dsh-util-values";
import type { DisclosureRowProps } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ProductionToolView, RoleToolView } from "../src/client/tool-cards.js";

// DSH's shell provides this module in the browser; its package root has no component in Node.
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  DisclosureRow: ({ title, open, expandable, running, collapsedContent, children }: DisclosureRowProps) => (
    <section data-open={open} data-expandable={expandable} data-running={running}><h1>{title}</h1>{collapsedContent}{open && children}</section>
  )
}));

function card(View: typeof RoleToolView, call: Partial<ToolCallViewProps> & { readonly phase: ToolCallViewProps["phase"] }, args: PartialArguments, expanded = false): HTMLElement {
  const props = {
    ...call,
    block: { args, ...call.block },
    useDisclosure: () => ({ expanded, toggle: vi.fn(), setExpanded: vi.fn() })
  } as unknown as ToolCallViewProps;
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<View {...props} />);
  return host.querySelector("section")!;
}
const summary = (element: HTMLElement): string => [...element.querySelectorAll("strong, em")].map((node) => node.textContent).join(" | ");
const result = (isError: boolean) => ({ phase: "result", block: { isError, content: [{ type: "text", text: "写好了第一章" }] } }) as unknown as { readonly phase: "result" };

describe("tool cards", () => {
  it("names the Role as soon as its argument has arrived, while the prompt is still streaming", () => {
    const args = new PartialArguments();
    args.append('{"role":"narrative-wr');
    expect(summary(card(RoleToolView, { phase: "preparing" }, args))).toBe("准备中");
    args.append('iter","prompt":"写第一章，');
    const preparing = card(RoleToolView, { phase: "preparing" }, args);
    expect(summary(preparing)).toBe("narrative-writer | 准备中");
    expect(preparing.dataset).toMatchObject({ running: "true", expandable: "false" });
    expect(summary(card(RoleToolView, { phase: "start" }, args.settle('{"role":"narrative-writer","prompt":"写第一章，"}')))).toBe("narrative-writer | 运行中");
  });

  it("shows the output of a settled call only once expanded", () => {
    const args = PartialArguments.fromObject({ role: "narrative-writer" });
    const settled = card(RoleToolView, result(false), args);
    expect(summary(settled)).toBe("narrative-writer | 完成");
    expect(settled.dataset).toMatchObject({ running: "false", expandable: "true" });
    expect(settled.textContent).not.toContain("写好了第一章");
    expect(card(RoleToolView, result(false), args, true).querySelector("pre")?.textContent).toBe("写好了第一章");
    expect(summary(card(RoleToolView, result(true), args))).toBe("narrative-writer | 失败");
  });

  it("says a call the user stopped, or a restart cut off, was stopped rather than failed", () => {
    const args = PartialArguments.fromObject({ role: "narrative-writer" });
    for (const [code, label] of [["ABORTED", "已停止"], ["ABORTED_BEFORE_DISPATCH", "已停止"], ["interrupted", "已停止"], ["OH_STORY_ROLE_INCOMPLETE", "失败"]] as const) {
      const ended = { phase: "result", block: { isError: true, content: [], error: { name: "Error", code } } } as unknown as { readonly phase: "result" };
      expect(summary(card(RoleToolView, ended, args))).toBe(`narrative-writer | ${label}`);
    }
  });

  it("describes every production action in Chinese, and a call whose arguments left the window", () => {
    const labels = Object.entries({ open_section: "切换生产视图", focus_target: "聚焦目标", set_sequence: "调整镜头顺序", track_job: "登记任务" });
    for (const [action, label] of labels) {
      expect(summary(card(ProductionToolView, { phase: "start" }, PartialArguments.fromObject({ action, episode: "剧集/EP001" })))).toBe(`剧集/EP001 · ${label} | 执行中`);
    }
    expect(summary(card(ProductionToolView, result(false), PartialArguments.EMPTY))).toBe("已应用");
  });
});
