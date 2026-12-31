/**
 * Finds text a person reads that is written into the source instead of coming from the dictionaries in
 * `src/client/locales/` (browser) or as an `{ en, zh }` pair (Host). `check-ui-text.ts` runs it.
 */
import ts from "typescript";
import { zh } from "../packages/dsh-plugin/src/client/locales/index.js";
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
  "manuscript.ts": "names and numerals of novel files, which it reads",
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

/** Names of products, formats and keys, the same in every language. */
const NAMES = /\b(?:AI|API|ASS|CLI|CUT|Chat|Codex|Ctrl|DSH|DeepSeek|Esc|Gemini|HTTPS?|ID|IndexTTS|JSONL?|Key[A-Z]|MiniMax(?: (?:H3|Music|Speech))?|Oh Story|OpenAI(?: Image)?|Python|Role|SRT|Seedance|TTS|URL|ffmpeg|ffprobe|macOS|px)\b/gu;

const CHINESE = /[\u3000-\u303f\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/u;
const LETTERS = /\p{L}{2,}/u;
/** A label or a sentence rather than an identifier: it starts with a capitalised word or has two plain words in a row. */
const PROSE = /^\P{L}*\p{Lu}(?:\p{Ll}|\s+\p{Ll}{2})|(?<![\p{L}\p{N}_-])\p{L}{2,}\s+\p{L}{2,}(?![\p{L}\p{N}_-])/u;

/** Attributes and properties whose value is shown or read aloud. */
const DISPLAY_NAMES: ReadonlySet<string> = new Set([
  "actionLabel", "alt", "aria-description", "aria-label", "aria-roledescription", "aria-valuetext", "ariaLabel", "confirmLabel", "description",
  "eyebrow", "failureLabel", "groupLabel", "helpText", "hint", "innerText", "label", "message", "note", "notice", "placeholder", "purpose",
  "subtitle", "text", "textContent", "title", "tooltip"
]);
/** The properties of a Host answer that hold nothing but text for the interface. */
const HOST_DISPLAY_NAMES: ReadonlySet<string> = new Set(["label", "note"]);
/** Functions whose argument is shown: the setters of a notice, and DSH's notifications. */
const DISPLAY_FUNCTIONS = /^(?:set\w*Notice|flash|notify)$/u;
/** Code, keys and preformatted text show the same characters in every language. */
const VERBATIM_ELEMENTS: ReadonlySet<string> = new Set(["code", "kbd", "pre", "samp", "style"]);
const COMPARISONS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken
]);
/** Calls that look a word up in a document or a path. */
const PARSING_METHODS: ReadonlySet<string> = new Set(["endsWith", "get", "has", "includes", "indexOf", "lastIndexOf", "split", "startsWith"]);
const PARSING_FUNCTIONS: ReadonlySet<string> = new Set(["RegExp", "firstField", "quoteUnderHeading"]);
/** Calls on a list that leave its items to be shown. */
const LIST_METHODS: ReadonlySet<string> = new Set(["concat", "filter", "join"]);

type TextNode = ts.StringLiteralLike | ts.TemplateExpression | ts.JsxText | ts.Identifier;

/** JSX shows `&#20445;` as 保; an entity with a name stands for a sign. */
function decoded(text: string): string {
  return text.replace(/&(?:#(\d+)|#x([\da-f]+)|[a-z]\w*);/giu, (_, decimal?: string, hex?: string) => {
    const code = decimal === undefined ? Number.parseInt(hex ?? "", 16) : Number(decimal);
    return code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
}

function textOf(node: ts.Node): string | undefined {
  if (ts.isStringLiteralLike(node)) return ts.isJsxAttribute(node.parent) ? decoded(node.text) : node.text;
  if (ts.isJsxText(node)) return decoded(node.text).trim().replace(/\s+/gu, " ");
  // A Chinese name in code is a word somebody may show, such as a key of an object that is listed.
  if (ts.isIdentifier(node)) return CHINESE.test(node.text) && (ts.isPropertyAssignment(node.parent) || ts.isShorthandPropertyAssignment(node.parent)) ? node.text : undefined;
  if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join("{}");
  return undefined;
}

interface Use { readonly parent: ts.Node; readonly child: ts.Node }

/** Whether `child` can be, or be part of, the value of the operation it stands in. */
function passesOn({ left, operatorToken: { kind } }: ts.BinaryExpression, child: ts.Node): boolean {
  if (kind === ts.SyntaxKind.AmpersandAmpersandToken) return left !== child;
  return [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken].includes(kind);
}

/** The node that decides what the literal is for, past the wrappers that only pick, cast or lengthen it. */
function user(node: ts.Node): Use {
  let child = node;
  while (ts.isParenthesizedExpression(child.parent) || ts.isAsExpression(child.parent) || ts.isSatisfiesExpression(child.parent)
    || (ts.isConditionalExpression(child.parent) && child.parent.condition !== child)
    || (ts.isBinaryExpression(child.parent) && passesOn(child.parent, child))) child = child.parent;
  return { parent: child.parent, child };
}

/** The call of one of `methods` on `list`. */
function callOn(list: ts.Node, methods: ReadonlySet<string>): ts.CallExpression | undefined {
  const access = list.parent;
  return ts.isPropertyAccessExpression(access) && access.expression === list && methods.has(access.name.text)
    && ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent : undefined;
}

/** Like {@link user}, also past the lists and templates the literal is shown as a part of. */
function shownThrough(node: ts.Node): Use {
  const use = user(node);
  const whole = ts.isArrayLiteralExpression(use.parent) ? use.parent
    : ts.isTemplateSpan(use.parent) ? use.parent.parent : callOn(use.child, LIST_METHODS);
  return whole === undefined ? use : shownThrough(whole);
}

function isParsed(node: TextNode): boolean {
  const { parent, child } = user(node);
  if (ts.isCaseClause(parent) || ts.isLiteralTypeNode(parent)) return true;
  if (ts.isBinaryExpression(parent)) return COMPARISONS.has(parent.operatorToken.kind);
  if (ts.isArrayLiteralExpression(parent)) return callOn(parent, PARSING_METHODS) !== undefined;
  if (!(ts.isCallExpression(parent) || ts.isNewExpression(parent)) || parent.arguments?.some((argument) => argument === child) !== true) return false;
  return ts.isPropertyAccessExpression(parent.expression)
    ? PARSING_METHODS.has(parent.expression.name.text)
    : ts.isIdentifier(parent.expression) && PARSING_FUNCTIONS.has(parent.expression.text);
}

/** The name of a property as it is written, without quotes. */
const nameOf = (name: ts.Node): string => name.getText().replace(/^["']|["']$/gu, "");

/** Whether the literal is shown where it stands: as a JSX child, or as the value or argument of a name that says so. */
function displayed(node: ts.Node): boolean {
  if (ts.isJsxText(node)) return true;
  const { parent, child } = shownThrough(node);
  if (ts.isJsxExpression(parent)) return !ts.isJsxAttribute(parent.parent) || DISPLAY_NAMES.has(parent.parent.name.getText());
  if (ts.isJsxAttribute(parent)) return DISPLAY_NAMES.has(parent.name.getText());
  if (ts.isPropertyAssignment(parent)) return parent.initializer === child && DISPLAY_NAMES.has(nameOf(parent.name));
  if (ts.isBinaryExpression(parent)) {
    return parent.operatorToken.kind === ts.SyntaxKind.EqualsToken && parent.right === child
      && ts.isPropertyAccessExpression(parent.left) && DISPLAY_NAMES.has(parent.left.name.text);
  }
  if (!ts.isCallExpression(parent) || parent.expression === child) return false;
  if (ts.isPropertyAccessExpression(parent.expression) && parent.expression.name.text === "setAttribute") {
    const [name] = parent.arguments;
    return name !== child && name !== undefined && ts.isStringLiteralLike(name) && DISPLAY_NAMES.has(name.text);
  }
  return DISPLAY_FUNCTIONS.test(ts.isPropertyAccessExpression(parent.expression) ? parent.expression.name.text : parent.expression.getText());
}

/** Whether the literal is in a list, or is a key of an object, whose items this file shows through `.map`. */
function listed(node: TextNode): boolean {
  const { parent, child } = user(node);
  const isKey = (ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)) && parent.name === child;
  if (!isKey && !ts.isArrayLiteralExpression(parent)) return false;
  const holder = user(isKey ? parent.parent : parent);
  const variable = ts.isVariableDeclaration(holder.parent) && ts.isIdentifier(holder.parent.name) ? holder.parent.name.text : undefined;
  const isHolder = (list: ts.Node): boolean => list === holder.child || (variable !== undefined && ts.isIdentifier(list) && list.text === variable);
  const isItems = (list: ts.Node): boolean => !isKey ? isHolder(list)
    : ts.isCallExpression(list) && /^Object\.(?:keys|entries)$/u.test(list.expression.getText()) && list.arguments.some(isHolder);
  const shows = (part: ts.Node, item: string): boolean => (ts.isIdentifier(part) && part.text === item && displayed(part))
    || (ts.forEachChild(part, (inner) => shows(inner, item)) ?? false);
  const search = (part: ts.Node): boolean => {
    if (ts.isCallExpression(part) && ts.isPropertyAccessExpression(part.expression) && part.expression.name.text === "map" && isItems(part.expression.expression)) {
      const [callback] = part.arguments;
      let name: ts.BindingName | undefined = callback !== undefined && ts.isArrowFunction(callback) ? callback.parameters[0]?.name : undefined;
      // `Object.entries` gives pairs.
      if (name !== undefined && ts.isArrayBindingPattern(name)) name = name.elements.find(ts.isBindingElement)?.name;
      if (callback !== undefined && name !== undefined && ts.isIdentifier(name) && shows(callback, name.text)) return true;
    }
    return ts.forEachChild(part, search) ?? false;
  };
  return search(node.getSourceFile());
}

/** Prose that no reader gets: a name, a module, CSS classes, or a message to developers. */
function isInternal(node: ts.Node): boolean {
  const { parent, child } = shownThrough(node);
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isElementAccessExpression(parent)) return true;
  if (ts.isPropertyAssignment(parent)) return parent.name === child;
  if (ts.isNewExpression(parent)) return /^(?:Range|Type)?Error$/u.test(parent.expression.getText());
  if (ts.isCallExpression(parent)) return parent.expression.getText().startsWith("console.");
  const attribute = ts.isJsxExpression(parent) ? parent.parent : parent;
  return ts.isJsxAttribute(attribute) && attribute.name.getText() === "className";
}

/**
 * A path, or one name in it, made only of project names, placeholders and ASCII. A bare folder name can
 * also be a label (设定 is both), so it counts as a name only in a list or as a key.
 */
function isProjectPath(node: TextNode, text: string): boolean {
  if (!text.split("/").every((segment) => !CHINESE.test(segment) || PROJECT_NAMES.has(segment.replace(/\.[a-z0-9{}]+$/u, "")))) return false;
  if (/[/.]/u.test(text)) return true;
  const { parent, child } = user(node);
  return ts.isArrayLiteralExpression(parent) || ts.isElementAccessExpression(parent)
    || ((ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)) && parent.name === child);
}

/** Which language of an enclosing `{ en, zh }` the literal is in. */
function hostLanguage(node: ts.Node): "en" | "zh" | undefined {
  for (let current: ts.Node = node; !ts.isSourceFile(current.parent); current = current.parent) {
    const { parent } = current;
    if (!ts.isPropertyAssignment(parent) || parent.initializer !== current) continue;
    const language = nameOf(parent.name);
    if (language !== "en" && language !== "zh") continue;
    return ["en", "zh"].every((name) => parent.parent.properties.some((property) => property.name?.getText() === name)) ? language : undefined;
  }
  return undefined;
}

/** English in Host code that the interface shows as it is: the whole value of a label, or the Chinese of a pair. */
function isOneLanguage(node: TextNode, words: string): boolean {
  const { parent, child } = user(node);
  if (!ts.isPropertyAssignment(parent) || parent.initializer !== child || !LETTERS.test(words)) return false;
  return hostLanguage(node) === "zh" || HOST_DISPLAY_NAMES.has(nameOf(parent.name));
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
      if (!client && hostLanguage(node) === "zh") return false;
      if (isParsed(node)) return false;
      return displayed(node) || !isProjectPath(node, text) || listed(node);
    }
    // In any other language, text has to be told from code: by where it stands or by how it reads.
    const words = text.replaceAll("{}", "").replace(NAMES, "");
    if (!client) return isOneLanguage(node, words);
    if (text in zh || verbatim(node) || isParsed(node)) return false;
    return displayed(node) ? LETTERS.test(words) : PROSE.test(words) && !isInternal(node);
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

/** Whether a `content` declaration has words in its strings; `attr()` and the names of counters are none. */
function showsWords(declaration: string): boolean {
  return [...declaration.matchAll(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/gu)].some(([string]) => {
    const text = string.replace(/\\(?:[0-9a-f]{1,6}\s?|.)/giu, " ").replace(NAMES, "");
    return CHINESE.test(text) || LETTERS.test(text);
  });
}

/** Rules of a stylesheet that show text, or that find an element by text another language replaces. */
export function stylesheetProblems(css: string): readonly UiTextProblem[] {
  const code = css.replace(/\/\*[\s\S]*?\*\//gu, (comment) => comment.replace(/[^\n]/gu, " "));
  const pattern = /\[(?:aria-(?:label|description|roledescription)|title|alt|placeholder)\s*[*^$~|]?=[^\]]*\]|(?<![\w-])content\s*:(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^;}"'])*/gu;
  return [...code.matchAll(pattern)].filter(([rule]) => rule.startsWith("[") || showsWords(rule))
    .map((match) => ({ line: code.slice(0, match.index).split("\n").length, text: match[0].trim() }));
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

/**
 * What two dictionaries disagree on: a key that only one of them has, a text without words, and a
 * placeholder that is missing or unknown in English. Chinese decides the keys and the placeholders.
 * A Chinese text made of English words is one that was never translated.
 */
export function dictionaryProblems(chinese: Readonly<Record<string, string>>, english: Readonly<Record<string, string>>): readonly string[] {
  const placeholders = (text: string): string => [...new Set([...text.matchAll(/\{\w+\}/gu)].map(([slot]) => slot))].sort().join(" ");
  return [...new Set([...Object.keys(chinese), ...Object.keys(english)])].flatMap((key) => {
    const [zhText, enText] = [chinese[key], english[key]];
    if (zhText === undefined || zhText.trim() === "") return [`${key} has no Chinese text`];
    if (enText === undefined || enText.trim() === "") return [`${key} has no English text`];
    if (!CHINESE.test(zhText) && LETTERS.test(zhText.replace(/\{\w+\}/gu, "").replace(NAMES, ""))) return [`${key} has English words as its Chinese text`];
    return placeholders(zhText) === placeholders(enText) ? []
      : [`${key} has the placeholders "${placeholders(zhText)}" in Chinese and "${placeholders(enText)}" in English`];
  });
}
