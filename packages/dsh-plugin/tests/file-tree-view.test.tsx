// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { buildFileTree } from "../src/client/file-tree.js";
import { FileTreeNodes, usePathSet } from "../src/client/file-tree-view.js";

const files = ["正文/第一卷/第001章.md", "正文/第二卷/第002章.md"].map((path) => ({ path, bytes: 1 }));
const tree = (expanded: Readonly<Record<string, boolean>>, selected?: string): string => renderToStaticMarkup(<FileTreeNodes
  nodes={buildFileTree(files, "正文")} depth={1} expanded={expanded} selected={selected} activityPath={undefined}
  dirtyPaths={new Set()} missingPaths={new Set()} rowMenu={undefined} onToggle={vi.fn()} onSelect={vi.fn()}
/>);

describe("workbench file tree", () => {
  it("renders the rows of open folders only, and always reveals the selected file", () => {
    const closed = tree({});
    expect(closed).toContain("第一卷");
    expect(closed).not.toContain("data-file-path");
    expect(tree({ "正文/第一卷": true })).toContain('data-file-path="正文/第一卷/第001章.md"');
    expect(tree({}, "正文/第二卷/第002章.md")).toContain('data-file-path="正文/第二卷/第002章.md"');
  });

  it("keeps one path set while its paths stay the same, so typing does not rebuild the tree", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const seen: ReadonlySet<string>[] = [];
    const Probe = ({ paths }: { readonly paths: readonly string[] }) => { seen.push(usePathSet(paths)); return null; };
    const root = createRoot(document.createElement("div"));
    for (const paths of [["a.md"], ["a.md"], ["a.md", "b.md"], []]) act(() => { root.render(<Probe paths={paths} />); });
    act(() => { root.unmount(); });
    vi.unstubAllGlobals();
    expect(seen[1]).toBe(seen[0]);
    expect([...seen[2]!]).toEqual(["a.md", "b.md"]);
    expect([...seen[3]!]).toEqual([]);
  });
});
