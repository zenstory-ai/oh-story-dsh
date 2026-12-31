import { describe, expect, it } from "vitest";
import { buildFileTree, displayFileName } from "../src/client/file-tree.js";

describe("file tree", () => {
  it("preserves arbitrarily deep project directories", () => {
    const tree = buildFileTree([
      { path: "剧集/EP001/screenplay.md", bytes: 120 },
      { path: "剧集/EP001/分镜/shots.jsonl", bytes: 240 },
      { path: "剧集/EP002/screenplay.md", bytes: 100 }
    ], "剧集");

    expect(tree).toEqual([
      {
        kind: "directory",
        name: "EP001",
        path: "剧集/EP001",
        fileCount: 2,
        children: [
          {
            kind: "directory",
            name: "分镜",
            path: "剧集/EP001/分镜",
            fileCount: 1,
            children: [{ kind: "file", name: "shots.jsonl", path: "剧集/EP001/分镜/shots.jsonl", bytes: 240 }]
          },
          { kind: "file", name: "screenplay.md", path: "剧集/EP001/screenplay.md", bytes: 120 }
        ]
      },
      {
        kind: "directory",
        name: "EP002",
        path: "剧集/EP002",
        fileCount: 1,
        children: [{ kind: "file", name: "screenplay.md", path: "剧集/EP002/screenplay.md", bytes: 100 }]
      }
    ]);
  });

  it("shows chapter and document names the way a creator says them", () => {
    expect([
      "第012章_他们才是真正的偶像啊.md", "细纲_第001章.md", "第3回_旧_信.md", "大纲.md", "README.MD", "shots.jsonl", "_tracking-state.json", ".md"
    ].map(displayFileName)).toEqual([
      "第012章 他们才是真正的偶像啊", "细纲 第001章", "第3回 旧_信", "大纲", "README", "shots.jsonl", "_tracking-state.json", ".md"
    ]);
  });

  it("lists a book's folders and an episode's documents in the order they are worked on", () => {
    const names = (paths: readonly string[], group: string): string[] => buildFileTree(paths.map((path) => ({ path, bytes: 1 })), group).map(({ name }) => name);
    expect(names(["青云志/正文/第1章.md", "青云志/追踪/伏笔.md", "青云志/设定/人物.md", "青云志/对标/a.md", "青云志/大纲/大纲.md", "青云志/发布资料.md"], "青云志"))
      .toEqual(["大纲", "设定", "追踪", "正文", "对标", "发布资料.md"]);
    const episode = ["剧本.md", "视觉设定.md", "分镜.md", "图片提示词.md", "视频提示词.md", "剪辑单.md", "备注.md"].map((name) => `剧集/EP001/${name}`);
    const [folder] = buildFileTree([...episode].sort().map((path) => ({ path, bytes: 1 })), "剧集");
    expect(folder?.kind === "directory" ? folder.children.map(({ path }) => path) : []).toEqual(episode);
  });

  it("lists 第一章 to 第十二章 in that order", () => {
    const chapters = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"].map((numeral) => `第${numeral}章.md`);
    expect(buildFileTree([...chapters].sort().map((name) => ({ path: `正文/${name}`, bytes: 1 })), "正文").map(({ name }) => name)).toEqual(chapters);
  });

  it("keeps group-level files such as short-drama.json", () => {
    expect(buildFileTree([{ path: "short-drama.json", bytes: 42 }], "项目")).toEqual([
      { kind: "file", name: "short-drama.json", path: "short-drama.json", bytes: 42 }
    ]);
  });
});
