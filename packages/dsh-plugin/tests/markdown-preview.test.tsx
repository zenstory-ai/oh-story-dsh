import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { isSafeImageSrc, MarkdownPreview, parseMarkdownBlocks } from "../src/client/markdown-preview.js";

describe("MarkdownPreview", () => {
  it("shows a heading written without the space, and leaves tags and rows of marks alone", () => {
    const kinds = (text: string) => parseMarkdownBlocks(text).map((block) => block.kind === "heading" ? `${String(block.level)}:${block.text}` : block.kind);
    expect(kinds("###1.\n正文\n##第三章 归途\n#第十二章 雪\n# 尾声\n#　番外")).toEqual(["3:1.", "paragraph", "2:第三章 归途", "1:第十二章 雪", "1:尾声", "1:番外"]);
    expect(kinds("#悬疑 #短篇\n\n####\n\n#######七")).toEqual(["paragraph", "paragraph", "paragraph"]);
  });
  it("hides YAML front matter, and only front matter", () => {
    const frontMatter = "---\nname: 江晨\n别名:\n  - 小江\n\n# 备注\ntags: [主角]\n---\n\n# 江晨\n";
    expect(parseMarkdownBlocks(frontMatter)).toEqual([{ kind: "heading", level: 1, text: "江晨" }]);
    expect(parseMarkdownBlocks(frontMatter.replaceAll("\n", "\r\n"))).toHaveLength(1);
    expect(renderToStaticMarkup(<MarkdownPreview content={"---\nname: 江晨\n---\n"} label="人物" />)).toContain("切到编辑就能看到内容");
    expect(renderToStaticMarkup(<MarkdownPreview content="" label="人物" />)).toContain("还是空的");
    // Still streaming, or never closed: nothing may disappear.
    expect(parseMarkdownBlocks("---\nname: 江晨\n\n正文").map(({ kind }) => kind)).toEqual(["rule", "paragraph", "paragraph"]);
    // Prose between two rules is not front matter, and neither is a block further down.
    expect(parseMarkdownBlocks("---\n三天后。\n\n---\n").map(({ kind }) => kind)).toEqual(["rule", "paragraph", "rule"]);
    expect(parseMarkdownBlocks("# 标题\n\n---\nname: 江晨\n\n---\n").map(({ kind }) => kind)).toEqual(["heading", "rule", "paragraph", "rule"]);
  });

  it("renders tables, task lists, fenced code, and inline formatting", () => {
    const content = [
      "# 场景计划",
      "",
      "| 场次 | 状态 |",
      "| :--- | ---: |",
      "| SC001 | **完成** |",
      "",
      "- [x] 人物确认",
      "- [ ] 分镜待审",
      "",
      "~~~json",
      '{"scene":"SC001"}',
      "~~~",
      "",
      "保留 ~~旧稿~~ `版本 A`。"
    ].join("\n");

    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="计划.md" />);
    expect(html).toContain("<table>");
    expect(html).toContain('text-align:left');
    expect(html).toContain('text-align:right');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked=\"\"");
    expect(html).toContain('data-language="json"');
    expect(html).toContain("<del>旧稿</del>");
    expect(parseMarkdownBlocks(content).map((block) => block.kind)).toEqual([
      "heading", "table", "ul", "code", "paragraph"
    ]);
  });

  it("hides paired HTML comments outside code while preserving unclosed streaming comments", () => {
    // Oh Story 0.10.0 outlines anchor each plot segment with a heading comment and carry template comments.
    const content = [
      "# 第一卷",
      "",
      "<!-- 脚本按名读取的字段，改名会读不到 -->",
      "",
      "### 第一段剧情：主角入局 <!-- L1-01 -->",
      "",
      "开场<!-- 待补 -->一段。",
      "<!-- 跨行",
      "注释 -->",
      "收尾 `<!-- 保留 -->`。",
      "",
      "```markdown",
      "### 示例 <!-- L1-02 -->",
      "```"
    ].join("\n");
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="卷纲.md" />);
    expect(html).toContain("<h3>第一段剧情：主角入局</h3>");
    expect(html).not.toContain("L1-01");
    expect(html).not.toContain("脚本按名读取");
    expect(html).not.toContain("待补");
    expect(html).not.toContain("跨行");
    expect(html).toContain("开场一段。");
    expect(html).toContain("<code>&lt;!-- 保留 --&gt;</code>");
    expect(html).toContain("### 示例 &lt;!-- L1-02 --&gt;");
    expect(parseMarkdownBlocks(content).map((block) => block.kind)).toEqual(["heading", "heading", "paragraph", "paragraph", "code"]);

    const streaming = "# 正在流式输出\n\n第一段正文。\n\n<!-- 未闭合注释\n\n后续正文不能被吞掉。";
    const streamingHtml = renderToStaticMarkup(<MarkdownPreview content={streaming} label="流式.md" />);
    expect(streamingHtml).toContain("第一段正文。");
    expect(streamingHtml).toContain("后续正文不能被吞掉。");
  });

  it("renders nested bullet and ordered lists by indentation level", () => {
    const content = [
      "- 一级条目 A",
      "  - 二级子项 A1",
      "    1. 三级有序 1",
      "    2. 三级有序 2",
      "  - 二级子项 A2",
      "- 一级条目 B"
    ].join("\n");
    const blocks = parseMarkdownBlocks(content);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.kind).toBe("ul");
    if (blocks[0]?.kind === "ul") {
      expect(blocks[0].items).toHaveLength(2);
      expect(blocks[0].items[0]?.children?.[0]?.kind).toBe("ul");
      expect(blocks[0].items[0]?.children?.[0]?.items[0]?.children?.[0]?.kind).toBe("ol");
    }
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="大纲.md" />);
    expect(html).toContain("<ul><li>一级条目 A<ul><li>二级子项 A1<ol start=\"1\"><li>三级有序 1</li><li>三级有序 2</li></ol></li><li>二级子项 A2</li></ul></li><li>一级条目 B</li></ul>");
  });

  it("protects inline code spans and supports nested emphasis, links, and safe images", () => {
    const content = [
      "**文件名 `细纲_第*章.md` 格式** 与 **外层 *斜体* 内层** 和 ~~**旧设定**~~。",
      "",
      "[**加粗链接**](https://example.com) ![封面](https://example.com/cover.png) ![相对](./cover.webp)",
      "",
      "![恶意脚本](javascript:alert(1)) ![恶意数据](data:text/html,<script>alert(1)</script>)"
    ].join("\n");
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="格式.md" />);
    expect(html).toContain("<strong>文件名 <code>细纲_第*章.md</code> 格式</strong>");
    expect(html).toContain("<strong>外层 <em>斜体</em> 内层</strong>");
    expect(html).toContain("<del><strong>旧设定</strong></del>");
    expect(html).toContain('<a href="https://example.com" target="_blank" rel="noreferrer"><strong>加粗链接</strong></a>');
    expect(html).toContain('<img class="oh-story-markdown-image" src="https://example.com/cover.png" alt="封面" loading="lazy"/>');
    expect(html).toContain('<img class="oh-story-markdown-image" src="./cover.webp" alt="相对" loading="lazy"/>');
    expect(html).not.toContain('src="javascript:');
    expect(html).not.toContain('src="data:text/html');
  });

  it("does not split table columns on pipes inside inline code spans", () => {
    const content = [
      "| 写法 | 说明 |",
      "| --- | --- |",
      "| `auto|ffmpeg|off` | 模式选项 |"
    ].join("\n");
    const blocks = parseMarkdownBlocks(content);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.kind).toBe("table");
    if (blocks[0]?.kind === "table") {
      expect(blocks[0].rows).toEqual([["`auto|ffmpeg|off`", "模式选项"]]);
    }
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="表格.md" />);
    expect(html).toContain('<td data-long="true" data-narrow="true"><code>auto|ffmpeg|off</code></td><td>模式选项</td>');
  });

  it("marks table cells by length, so a narrow pane wraps them before columns go out of sight", () => {
    const html = renderToStaticMarkup(<MarkdownPreview label="小节大纲.md" content={[
      "| 段 | 情绪 | 节尾停在哪 |",
      "| --- | --- | --- |",
      "| 免费升级 | 烦躁、羞辱、心虚 | 我点开第二条语音，听见菜市场的叫卖声 |"
    ].join("\n")} />);
    expect(html).toContain('<td>免费升级</td><td data-narrow="true">烦躁、羞辱、心虚</td><td data-long="true" data-narrow="true">');
  });

  it("does not narrow table cells that hold a date, range, time code or file ID, which would break after a dash", () => {
    const values = ["2026-12-31", "9500-12000", "约9500-12000字", "00:12–00:18", "2026/12/31", "SHOT-EP01-03"];
    const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`;
    const html = renderToStaticMarkup(<MarkdownPreview label="分镜.md" content={[
      row(values), row(values.map(() => "---")), row(values), row(["00:00:12-00:00:15", "第3-5节里她一直没有回家"])
    ].join("\n")} />);
    for (const value of values) expect(html).toContain(`<td>${value}</td>`);
    expect(html).toContain('<td data-long="true">00:00:12-00:00:15</td><td data-long="true" data-narrow="true">第3-5节');
  });

  it("keeps raw HTML inert and only activates safe web links", () => {
    const content = '<script>alert(1)</script> [官网](https://example.com) [脚本](javascript:alert(1))';
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="安全.md" />);
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('href="javascript:');
  });

  it("does not misparse pipe text followed by --- as a table and requires matching column counts", () => {
    const content = "选项A | 选项B\n---\n下一段";
    expect(parseMarkdownBlocks(content).map((block) => block.kind)).toEqual(["paragraph", "rule", "paragraph"]);
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="分隔线.md" />);
    expect(html).not.toContain("<table>");
    expect(html).toContain("<hr/>");

    const mismatched = "| 列1 | 列2 |\n| --- | --- | --- |\n| a | b |";
    expect(parseMarkdownBlocks(mismatched).every((block) => block.kind !== "table")).toBe(true);
  });

  it("parses fenced code info strings with symbols like c++ and c# without swallowing subsequent text", () => {
    const content = [
      "```c++",
      "int x = 1;",
      "```",
      "",
      "```c#",
      "var y = 2;",
      "```",
      "",
      "后续正文。"
    ].join("\n");
    const blocks = parseMarkdownBlocks(content);
    expect(blocks.map((block) => block.kind)).toEqual(["code", "code", "paragraph"]);
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="代码.md" />);
    expect(html).toContain('data-language="c++"');
    expect(html).toContain('data-language="c#"');
    expect(html).toContain("后续正文。");
  });

  it("rejects ASCII control characters in URLs, supports optional titles, and resolves workspace-relative images", () => {
    expect(isSafeImageSrc("\u0001javascript:alert(1)")).toBe(false);
    expect(isSafeImageSrc("\u0001data:image/svg+xml,<svg/>")).toBe(false);
    expect(isSafeImageSrc("java\tscript:alert(1)")).toBe(false);
    expect(isSafeImageSrc("封面/封面_v1.png")).toBe(true);

    const resolveImageSrc = vi.fn((src: string) => (
      /^https?:\/\//iu.test(src) ? undefined : `/oh-story/media?sessionId=s1&path=${encodeURIComponent(src)}`
    ));
    const content = [
      '[示例](https://example.com "示例标题") [控制符](\u0001https://example.com)',
      "",
      '![封面](封面/封面_v1.png "封面图") ![外链](https://example.com/a.png) ![恶意](\u0001javascript:alert(1))'
    ].join("\n");
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label="图片.md" resolveImageSrc={resolveImageSrc} />);
    expect(html).toContain('<a href="https://example.com" title="示例标题" target="_blank" rel="noreferrer">示例</a>');
    expect(html).not.toContain('href="\u0001');
    expect(html).toContain('src="/oh-story/media?sessionId=s1&amp;path=%E5%B0%81%E9%9D%A2%2F%E5%B0%81%E9%9D%A2_v1.png" alt="封面" title="封面图"');
    expect(html).toContain('src="https://example.com/a.png" alt="外链"');
    expect(html).not.toContain("javascript:alert(1)\"");
    expect(resolveImageSrc).toHaveBeenCalledTimes(2);
    expect(resolveImageSrc).toHaveBeenNthCalledWith(1, "封面/封面_v1.png", "图片.md");
    expect(resolveImageSrc).toHaveBeenNthCalledWith(2, "https://example.com/a.png", "图片.md");
  });

  it("passes the rendered document path as basePath to resolveImageSrc across inline contexts", () => {
    const resolveImageSrc = vi.fn((src: string, basePath?: string) => `/media?base=${encodeURIComponent(basePath ?? "")}&src=${encodeURIComponent(src)}`);
    const content = [
      "# ![图1](./h.png)",
      "",
      "- ![图2](./li.png)",
      "",
      "> ![图3](./q.png)"
    ].join("\n");
    const docPath = "game-adaptations/snow-ferry/design/GAME_DESIGN.md";
    const html = renderToStaticMarkup(<MarkdownPreview content={content} label={docPath} resolveImageSrc={resolveImageSrc} />);
    expect(resolveImageSrc).toHaveBeenCalledWith("./h.png", docPath);
    expect(resolveImageSrc).toHaveBeenCalledWith("./li.png", docPath);
    expect(resolveImageSrc).toHaveBeenCalledWith("./q.png", docPath);
    expect(html).toContain(`base=${encodeURIComponent(docPath)}`);
  });
});
