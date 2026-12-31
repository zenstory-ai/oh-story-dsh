// @vitest-environment jsdom
import { PartialArguments } from "@deepseek-ai/dsh-util-values";
import type { DisclosureRowProps } from "@deepseek-ai/dsh-client-ui-primitives";
import type { ToolCallViewProps } from "@deepseek-ai/dsh-client-ui-tool/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BackgroundWork } from "../src/background-work.js";
import { ClientRuntimeContext, createClientRuntime } from "../src/client/client-runtime.js";
import { MediaRunToolView, ProductionToolView, RoleToolView } from "../src/client/tool-cards.js";

// DSH's shell provides this module in the browser; its package root has no component in Node.
vi.mock("@deepseek-ai/dsh-client-ui-primitives", () => ({
  DisclosureRow: ({ title, open, expandable, running, collapsedContent, children }: DisclosureRowProps) => (
    <section data-open={open} data-expandable={expandable} data-running={running}><h1>{title}</h1>{collapsedContent}{open && children}</section>
  )
}));

/** What DSH's standard hooks answer. */
let work: BackgroundWork | undefined;
let sessions: object;
beforeEach(() => {
  work = { media: [], roles: {} };
  sessions = { ids: [], byId: {} };
});

function card(View: typeof RoleToolView, call: Partial<ToolCallViewProps> & { readonly phase: ToolCallViewProps["phase"] }, args: PartialArguments, expanded = false): HTMLElement {
  const props = {
    ...call,
    block: { args, ...call.block },
    sessionId: "s1",
    useProjection: (_key: string, select: (value: BackgroundWork | undefined) => unknown = (value) => value) => select(work),
    useSessions: (select: (state: object) => unknown) => select(sessions),
    useDisclosure: () => ({ expanded, toggle: vi.fn(), setExpanded: vi.fn() })
  } as unknown as ToolCallViewProps;
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<ClientRuntimeContext.Provider value={createClientRuntime()}><View {...props} /></ClientRuntimeContext.Provider>);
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
    const labels = Object.entries({ open_section: "切换生产视图", focus_target: "聚焦目标", set_sequence: "调整镜头顺序", track_job: "登记任务", cancel_job: "撤下任务" });
    for (const [action, label] of labels) {
      expect(summary(card(ProductionToolView, { phase: "start" }, PartialArguments.fromObject({ action, episode: "剧集/EP001" })))).toBe(`剧集/EP001 · ${label} | 执行中`);
    }
    expect(summary(card(ProductionToolView, result(false), PartialArguments.EMPTY))).toBe("已应用");
  });
});

/** A settled call as DSH stores it: `meta` is ours, `text` is what the model read. */
const settled = (text: string, meta?: object) => ({ phase: "result", block: { isError: false, content: [{ type: "text", text }], meta } }) as unknown as { readonly phase: "result" };

describe("cards of work that outlives its call", () => {
  it("follows a background Role to its real end", () => {
    const args = PartialArguments.fromObject({ role: "narrative-writer" });
    const started = settled("The Role is working", { kind: "started", runId: "child", name: "agent-1" });
    const shown = (): string => summary(card(RoleToolView, started, args));
    expect(shown()).toBe("narrative-writer | 已在后台启动");
    expect(card(RoleToolView, started, args).dataset.running).toBe("false");
    const row = { parentId: "s1", running: false };
    sessions = { ids: ["child"], byId: { child: { ...row, running: true } } };
    expect(shown()).toBe("narrative-writer | 运行中");
    expect(card(RoleToolView, started, args).dataset.running).toBe("true");
    const note = (): string | undefined => card(RoleToolView, started, args, true).querySelector("p")?.textContent;
    expect(note()).toContain("结果会作为新消息发到对话里");
    sessions = { ids: ["child"], byId: { child: row } };
    expect(note()).toContain("结果会作为新消息发到对话里");
    for (const [outcome, label] of [["finished", "完成"], ["failed", "失败"], ["stopped", "已停止"]] as const) {
      work = { media: [], roles: { child: outcome, other: "finished" } };
      expect(shown()).toBe(`narrative-writer | ${label}`);
      expect(note()).toBeUndefined();
    }
    // DSH closed first: no result will come.
    work = { media: [], roles: { child: "interrupted" } };
    expect(shown()).toBe("narrative-writer | 已中断");
    expect(note()).toContain("没来得及把结果送回对话就停了");
    work = { media: [], roles: {} };
    sessions = { ids: ["child"], byId: { child: { ...row, projectionValues: { subagentTiming: { settledMs: 0, active: { since: 1, through: 2 } } } } } };
    expect(shown()).toBe("narrative-writer | 已结束");
    expect(note()).toContain("没来得及把结果送回对话就停了");
    // A Role the call waited for ended with it, whatever the lists say.
    expect(summary(card(RoleToolView, settled("写好了", { kind: "finished", runId: "child" }), args))).toBe("narrative-writer | 完成");
  });

  it("promises a Role's result only in the Session that started it", () => {
    const args = PartialArguments.fromObject({ role: "narrative-writer" });
    const started = settled("The Role is working", { kind: "started", runId: "child", name: "agent-1" });
    const note = (): string | undefined => card(RoleToolView, started, args, true).querySelector("p")?.textContent;
    // Not known yet who started it.
    expect(note()).toBeUndefined();
    const row = { parentId: "original", running: false };
    for (const child of [row, { ...row, running: true }, { ...row, projectionValues: { subagentTiming: { settledMs: 1, lastTurnCompleted: true } } }]) {
      sessions = { ids: ["child"], byId: { child } };
      expect(note()).toMatch(/属于原来的对话，结果会发到那里/u);
    }
    // It had reported before the fork, so its result is in this conversation too, unless it works again.
    work = { media: [], roles: { child: "finished" } };
    sessions = { ids: ["child"], byId: { child: row } };
    expect(note()).toBeUndefined();
    sessions = { ids: ["child"], byId: { child: { ...row, running: true } } };
    expect(note()).toMatch(/属于原来的对话/u);
  });

  it("follows a background media run to its real end", () => {
    const args = PartialArguments.fromObject({ script: "short-drama-produce/production_tool.py", args: ["run"] });
    const started = settled("started background job j1.", { kind: "background", jobId: "j1", label: "production_tool.py run", alreadyRunning: false });
    const shown = (): string => summary(card(MediaRunToolView, started, args));
    expect(shown()).toBe("短剧画面与音乐 | 已在后台启动");
    const run = { jobId: "j1", label: "production_tool.py run" };
    work = { media: [run], roles: {} };
    expect(shown()).toBe("短剧画面与音乐 | 运行中");
    const note = (): string | undefined => card(MediaRunToolView, started, args, true).querySelector("p")?.textContent;
    expect(note()).toContain("停止对话不会停止它");
    for (const [outcome, label] of [["finished", "完成"], ["failed", "失败（可能已计费）"], ["stopped", "已停止（可能已计费）"], ["interrupted", "已中断（可能已计费）"], ["lost", "状态未知（可能已计费）"]] as const) {
      work = { media: [{ ...run, outcome }], roles: {} };
      expect(shown()).toBe(`短剧画面与音乐 | ${label}`);
      expect(note()?.includes("可能还在运行") ?? false).toBe(outcome === "lost");
    }
    work = { media: [{ ...run, elsewhere: true }], roles: {} };
    expect(shown()).toBe("短剧画面与音乐 | 在原来的对话里生成");
    expect(note()).toMatch(/回到那个对话核对；在这里重新生成，可能会重复扣费/u);
  });

  it("reads how a run the call waited for ended, also from calls recorded before there was any meta", () => {
    const args = PartialArguments.fromObject({ script: "video-recap/tts.py" });
    for (const [text, meta, label] of [
      ["", { kind: "foreground", exitCode: 0, signal: null }, "完成"],
      ["", { kind: "foreground", exitCode: 2, signal: null }, "失败（可能已计费）"],
      ["", { kind: "foreground", exitCode: null, signal: "SIGTERM" }, "已停止（可能已计费）"],
      ["video-recap/tts.py exited with 0.\nstdout:", undefined, "完成"],
      ["video-recap/tts.py exited with 1.\nstderr:", undefined, "失败（可能已计费）"],
      ["video-recap/tts.py exited with signal SIGKILL.", undefined, "已停止（可能已计费）"],
      ["", undefined, "完成"]
    ] as const) expect(summary(card(MediaRunToolView, settled(text, meta), args))).toBe(`配音 | ${label}`);
    const refused = { phase: "result", block: { isError: true, content: [], error: { name: "Error", code: "OH_STORY_MEDIA_NOT_STARTED" } } } as unknown as { readonly phase: "result" };
    expect(summary(card(MediaRunToolView, refused, args))).toBe("配音 | 失败");
    expect(summary(card(MediaRunToolView, { phase: "start" }, args))).toBe("配音 | 运行中");
  });
});
