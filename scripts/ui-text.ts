/**
 * Finds text a person reads that is written into the source instead of coming from the dictionaries in
 * `src/client/locales/` (browser) or as an `{ en, zh }` pair (Host). `check-ui-text.ts` runs it.
 */
import ts from "typescript";
import { DRAMA_DIRECTORIES, STORY_DIRECTORIES } from "../packages/dsh-plugin/src/creative-paths.js";

export interface UiTextProblem {
  readonly line: number;
  /** The literal, with `{}` for what a template inserts. */
  readonly text: string;
}

export interface UiTextReport {
  readonly problems: readonly UiTextProblem[];
  /** For every literal a `not-ui:` comment lets through, the reason it gives. */
  readonly exceptions: readonly string[];
}

/** Files under `src/` whose Chinese is never shown by the interface, or not chosen by it, and why. */
export const NOT_UI_FILES: Readonly<Record<string, string>> = {
  "client/production-prompts.ts": "messages to the model, which the queue is matched against",
  "config.ts": "described() gives DSH both languages",
  "drama-generation-rules.ts": "quotes of the Skill's rules, for the model",
  "lost-work.ts": "the one line DSH stores for a notice to the model",
  "media-run-tool.ts": "tool results; its approval text is an { en, zh } pair",
  "native-hooks.ts": "denials and reminders to the model",
  "production-intent.ts": "tool arguments and errors, for the model",
  "production-projection.ts": "project documents read back from the Session log",
  "production-tool.ts": "tool results, for the model",
  "skill-provider.ts": "Skill catalog and instructions, for the model"
};

/** The names the Skills give files and folders in a project. They are data: no language changes them. */
const PROJECT_NAMES: ReadonlySet<string> = new Set([
  ...STORY_DIRECTORIES, ...DRAMA_DIRECTORIES,
  "剧本", "视觉设定", "分镜", "图片提示词", "视频提示词", "剪辑单", "配乐", "角色", "场景", "道具", "制作成果", "成片", "候选", "原始素材",
  "小节大纲", "发布资料", "分镜故事板", "资产库", "交付清单"
]);

/** Product and format names, the same in every language. */
const BRANDS = /\b(?:AI|API|ASS|Chat|Codex|DSH|DeepSeek|Esc|Gemini|HTTPS?|ID|JSONL?|MiniMax|Oh Story|OpenAI|Python|SRT|Seedance|TTS|URL|ffmpeg|ffprobe|macOS|px)\b/gu;

const CHINESE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u;
const LETTERS = /\p{L}{2,}/u;

/** Attributes and properties whose value is shown or read aloud. */
const DISPLAY_NAMES: ReadonlySet<string> = new Set([
  "alt", "aria-description", "aria-label", "aria-roledescription", "aria-valuetext", "ariaLabel", "confirmLabel", "description",
  "helpText", "hint", "label", "message", "placeholder", "title"
]);
/** Code, keys and preformatted text show the same characters in every language. */
const VERBATIM_ELEMENTS: ReadonlySet<string> = new Set(["code", "kbd", "pre", "samp", "style"]);
const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken
]);
/** Calls that look a word up in a document or a path. */
const PARSING_METHODS: ReadonlySet<string> = new Set(["endsWith", "get", "has", "includes", "indexOf", "lastIndexOf", "split", "startsWith"]);
const PARSING_FUNCTIONS: ReadonlySet<string> = new Set(["RegExp", "firstField", "quoteUnderHeading"]);

type TextNode = ts.StringLiteralLike | ts.TemplateExpression | ts.JsxText;

function textOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isJsxText(node)) return node.text.trim().replace(/\s+/gu, " ");
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("{}");
  return undefined;
}

/** The node that decides what the literal is for, past the wrappers that only pick or cast it. */
function user(node: ts.Node): { readonly parent: ts.Node; readonly child: ts.Node } {
  let child = node;
  while (ts.isParenthesizedExpression(child.parent) || ts.isAsExpression(child.parent) || ts.isSatisfiesExpression(child.parent)
    || (ts.isConditionalExpression(child.parent) && child.parent.condition !== child)
    || (ts.isBinaryExpression(child.parent) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(child.parent.operatorToken.kind))) child = child.parent;
  return { parent: child.parent, child };
}

function isParsed(node: TextNode): boolean {
  const { parent, child } = user(node);
  if (ts.isCaseClause(parent) || ts.isLiteralTypeNode(parent)) return true;
  if (ts.isBinaryExpression(parent)) return COMPARISONS.has(parent.operatorToken.kind);
  if (!(ts.isCallExpression(parent) || ts.isNewExpression(parent)) || parent.arguments?.some((argument) => argument === child) !== true) return false;
  return ts.isPropertyAccessExpression(parent.expression)
    ? PARSING_METHODS.has(parent.expression.name.text)
    : ts.isIdentifier(parent.expression) && PARSING_FUNCTIONS.has(parent.expression.text);
}

/** The attribute or property the literal is the value of, or undefined. JSX children count as shown. */
function displayed(node: TextNode): boolean {
  if (ts.isJsxText(node)) return true;
  const { parent, child } = user(node);
  const name = ts.isJsxExpression(parent)
    ? ts.isJsxAttribute(parent.parent) ? parent.parent.name.getText() : undefined
    : ts.isJsxAttribute(parent) ? parent.name.getText()
      : ts.isPropertyAssignment(parent) && parent.initializer === child ? parent.name.getText().replace(/^["']|["']$/gu, "")
        : "";
  return name === undefined || DISPLAY_NAMES.has(name);
}

/**
 * A path, or one name in it, made only of project names, placeholders and ASCII. A bare folder name can
 * also be a label (设定 is both), so it counts as a name only in a list or as a key.
 */
function isProjectPath(node: TextNode, text: string): boolean {
  if (!text.split("/").every((segment) => !CHINESE.test(segment) || PROJECT_NAMES.has(segment.replace(/\.[a-z0-9{}]+$/u, "")))) return false;
  if (/[/.]/u.test(text)) return true;
  const { parent, child } = user(node);
  return ts.isArrayLiteralExpression(parent) || ts.isElementAccessExpression(parent) || (ts.isPropertyAssignment(parent) && parent.name === child);
}

/** Whether an enclosing object gives this text in both languages: the literal is in its `zh`. */
function isHostText(node: ts.Node): boolean {
  for (let current: ts.Node = node; !ts.isSourceFile(current.parent); current = current.parent) {
    const { parent } = current;
    if (!ts.isPropertyAssignment(parent) || parent.initializer !== current || parent.name.getText() !== "zh") continue;
    return ts.isObjectLiteralExpression(parent.parent) && parent.parent.properties.some((property) => property.name?.getText() === "en");
  }
  return false;
}

/** The reason of a `not-ui:` comment before the literal, or before the part of its statement it is in. */
function exception(source: ts.SourceFile, node: ts.Node): string | undefined {
  for (let current = node; !ts.isSourceFile(current); current = current.parent) {
    // TypeScript calls a comment that follows other code on its line trailing; it is this node's when the node follows on that line.
    const inline = (ts.getTrailingCommentRanges(source.text, current.getFullStart()) ?? [])
      .filter((range) => !source.text.slice(range.end, current.getStart(source)).includes("\n"));
    for (const range of [...ts.getLeadingCommentRanges(source.text, current.getFullStart()) ?? [], ...inline]) {
      const reason = /not-ui:\s*([^\n]*?)\s*(?:\*\/)?$/u.exec(source.text.slice(range.pos, range.end))?.[1];
      if (reason !== undefined && reason !== "") return reason;
    }
    if (ts.isStatement(current) || ts.isClassElement(current)) return undefined;
  }
  return undefined;
}

function verbatim(node: ts.Node): boolean {
  for (let current = node.parent; !ts.isSourceFile(current); current = current.parent) {
    if (ts.isJsxAttribute(current)) return false;
    if (ts.isJsxElement(current) && VERBATIM_ELEMENTS.has(current.openingElement.tagName.getText())) return true;
  }
  return false;
}

/** Text in one TypeScript file, `path` relative to the plugin's `src/`, that does not follow the reader's language. */
export function uiTextProblems(path: string, code: string): UiTextReport {
  const problems: UiTextProblem[] = [];
  const exceptions: string[] = [];
  if (path.startsWith("client/locales/") || path in NOT_UI_FILES) return { problems, exceptions };
  const client = path.startsWith("client/");
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const wrong = (node: TextNode, text: string): boolean => {
    if (CHINESE.test(text)) {
      if (!client && isHostText(node)) return false;
      if (isParsed(node)) return false;
      return displayed(node) || !isProjectPath(node, text);
    }
    // New text in any other language: only what JSX shows can be told from code.
    if (!client || !path.endsWith(".tsx") || !LETTERS.test(text.replaceAll("{}", "").replace(BRANDS, ""))) return false;
    if (ts.isJsxText(node)) return !verbatim(node);
    const { parent } = user(node);
    const attribute = ts.isJsxExpression(parent) ? parent.parent : parent;
    return ts.isJsxAttribute(attribute) ? DISPLAY_NAMES.has(attribute.name.getText()) : ts.isJsxExpression(parent) && !verbatim(node);
  };
  const visit = (node: ts.Node): void => {
    const text = textOf(node);
    if (text !== undefined && wrong(node as TextNode, text)) {
      const reason = exception(source, node);
      if (reason === undefined) problems.push({ line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1, text });
      else exceptions.push(reason);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { problems, exceptions };
}

/** Rules of a stylesheet that show text, or that find an element by text another language replaces. */
export function stylesheetProblems(css: string): readonly UiTextProblem[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, " "));
  const pattern = /\[(?:aria-(?:label|description|roledescription)|title|alt|placeholder)\s*[*^$~|]?=[^\]]*\]|content\s*:[^;}]*[\u3400-\u9fff][^;}]*/gu;
  return [...code.matchAll(pattern)].map((match) => ({ line: code.slice(0, match.index).split("\n").length, text: match[0].trim() }));
}

/** Dictionary keys that no source names. `<key>.one` belongs to `<key>`. */
export function unusedKeys(keys: readonly string[], sources: readonly string[]): readonly string[] {
  const known = new Set(keys);
  const named = new Set(sources.flatMap((code) => [...code.matchAll(/["'`]([a-z][A-Za-z]*(?:\.[A-Za-z0-9]+)+)["'`]/gu)].map((match) => match[1]!)));
  return keys.filter((key) => {
    const base = key.endsWith(".one") && known.has(key.slice(0, -".one".length)) ? key.slice(0, -".one".length) : key;
    return !named.has(base) && !named.has(key);
  });
}

/** The files one conversion still has to do, by the name of its list. */
export type PendingLists = Readonly<Record<string, readonly string[]>>;

/**
 * What the lists of unconverted files get wrong: a file with problems that is on no list or on two, and a
 * listed file that has none left. `counts` holds the number of problems of every scanned file.
 */
export function pendingProblems(lists: PendingLists, counts: ReadonlyMap<string, number>): readonly string[] {
  const owners = new Map<string, string[]>();
  for (const [list, files] of Object.entries(lists)) for (const file of files) owners.set(file, [...owners.get(file) ?? [], list]);
  return [...owners].flatMap(([file, names]) => [
    ...names.length > 1 ? [`${file} is listed more than once: ${names.join(", ")}`] : [],
    ...(counts.get(file) ?? 0) === 0 ? [`${file} has no text left to convert; remove it from ${names.join(", ")}`] : []
  ]);
}
