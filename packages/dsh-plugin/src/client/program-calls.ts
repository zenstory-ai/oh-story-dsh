/**
 * Reads file-tool calls out of an Agent Mode program while the model is still writing it.
 *
 * In Agent Mode the model streams one `run_code` program and calls `tools.write({ … })` from it, so
 * the chapter being written exists only as source text until the program runs. This reads literal
 * text and nothing else: at the first expression it cannot read it stops, and the text so far stays
 * on screen until DSH dispatches the real call. The result is a preview; never save or gate on it.
 */

export interface ProgramCall {
  readonly name: string;
  /** Arguments under the tool's own names. Only the streamed text may be incomplete. */
  readonly args: Readonly<Record<string, unknown>>;
}

const FILE_TOOLS: ReadonlySet<string> = new Set(["write", "edit", "str_replace_editor"]);
/** The fields worth showing before they are finished; any other value must be complete. */
const STREAMED_FIELDS: ReadonlySet<string> = new Set(["content", "file_text", "new_string", "new_str"]);
/** Code after these may never run, so its calls are left to the real dispatch. */
const CONDITIONAL: ReadonlySet<string> = new Set(["if", "else", "for", "while", "do", "switch", "catch", "finally", "function", "class", "=>", "?", "??", "??=", "&&", "&&=", "||", "||="]);
/** Conditions whose parentheses come before the code they decide on. */
const HEADS: ReadonlySet<string> = new Set(["if", "for", "while", "switch", "catch"]);
/** Words after which `/` starts a regular expression instead of a division. */
const BEFORE_EXPRESSION: ReadonlySet<string> = new Set(["return", "typeof", "case", "in", "of", "do", "else", "void", "await", "new", "delete", "throw", "instanceof", "yield"]);
const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", 0: "\0", "\n": "" };
/** Words that begin a statement on a new line, in programs without semicolons. */
const STATEMENT: ReadonlySet<string> = new Set(["await", "const", "let", "var", "try", "inspect", "tools"]);
const TRIVIA = /(?:\s|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))*/uy;
const WORD = /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy;

interface Text {
  /** Undefined until the first character of a readable literal. */
  readonly text: string | undefined;
  /** Every part was read to its end. */
  readonly closed: boolean;
}

class Reader {
  at = 0;
  /** The last significant token: tells a regular expression from a division. */
  previous = "";

  readonly source: string;

  constructor(source: string) { this.source = source; }

  get done(): boolean { return this.at >= this.source.length; }
  get next(): string { return this.source[this.at] ?? ""; }

  match(pattern: RegExp): string | undefined {
    pattern.lastIndex = this.at;
    const found = pattern.exec(this.source)?.[0];
    if (found !== undefined) this.at += found.length;
    return found;
  }

  /** Step over `token` (after blanks and comments) when it is next. */
  take(token: string): boolean {
    this.match(TRIVIA);
    if (!this.source.startsWith(token, this.at)) return false;
    this.at += token.length;
    this.previous = token;
    return true;
  }

  /** A quoted string or template from its opening quote. A `${` other than a known constant ends the readable part. */
  string(raw = false, constants?: ReadonlyMap<string, string>): { readonly value: string; readonly closed: boolean } {
    const quote = this.next;
    let value = "";
    this.at += 1;
    this.previous = "string";
    while (!this.done) {
      const character = this.next;
      if (character === quote) { this.at += 1; return { value, closed: true }; }
      if (quote === "`" && character === "$") {
        const following = this.source[this.at + 1];
        if (following === undefined) break;
        if (following === "{") {
          const start = this.at;
          const name = this.match(/\$\{\s*[\p{ID_Start}$_][\p{ID_Continue}$]*\s*\}/uy);
          const constant = name === undefined ? undefined : constants?.get(name.slice(2, -1).trim());
          if (constant !== undefined) { value += constant; continue; }
          this.at = start;
          this.restOfTemplate();
          return { value, closed: false };
        }
      }
      // A bare line break cannot occur here, so the rest is not a program this can follow.
      if (quote !== "`" && character === "\n") break;
      if (character !== "\\") { value += character; this.at += 1; continue; }
      const escape = raw ? /\\([\s\S])/uy : /\\(?:u\{([\da-fA-F]+)\}|u([\da-fA-F]{4})|x([\da-fA-F]{2})|([^ux]))/uy;
      const start = this.at;
      escape.lastIndex = start;
      const found = escape.exec(this.source);
      if (found === null) break;
      this.at += found[0].length;
      if (raw) { value += found[0]; continue; }
      const code = found[1] ?? found[2] ?? found[3];
      if (code !== undefined) value += Number.parseInt(code, 16) <= 0x10FFFF ? String.fromCodePoint(Number.parseInt(code, 16)) : "";
      else value += ESCAPES[found[4]!] ?? found[4]!;
    }
    this.at = this.source.length;
    // Half of an escaped emoji: wait for the other half.
    return { value: value.replace(/[\uD800-\uDBFF]$/u, ""), closed: false };
  }

  private restOfTemplate(): void {
    while (!this.done) {
      if (this.next === "\\") this.at += 2;
      else if (this.next === "`") { this.at += 1; return; }
      else if (this.source.startsWith("${", this.at)) { this.at += 1; this.previous = ""; this.group(); }
      else this.at += 1;
    }
  }

  /** Step over a bracketed group from its opening bracket. */
  group(): void {
    let depth = 0;
    do {
      const token = this.token();
      if (token === "(" || token === "[" || token === "{") depth += 1;
      else if (token === ")" || token === "]" || token === "}") depth -= 1;
    } while (depth > 0 && !this.done);
  }

  /** Step over the rest of one argument, up to the `,` or bracket that ends it. */
  expression(): void {
    for (this.match(TRIVIA); !this.done && !/[,)\]}]/u.test(this.next); this.match(TRIVIA)) {
      if (/[([{]/u.test(this.next)) this.group();
      else this.token();
    }
  }

  /** Step over one token and name it: the word, the punctuation, or its kind. */
  token(): string {
    this.match(TRIVIA);
    if (this.done) return "";
    const character = this.next;
    if (character === "\"" || character === "'" || character === "`") { this.string(this.previous === "raw"); return "string"; }
    const word = this.match(WORD);
    if (word !== undefined) return this.previous = word;
    const number = this.match(/\d[\w.]*/uy);
    if (number !== undefined) return this.previous = "number";
    const operand = /^[\p{ID_Start}$_]/u.test(this.previous) && !BEFORE_EXPRESSION.has(this.previous) || this.previous === ")" || this.previous === "]" || this.previous === "}";
    if (character === "/" && !operand) {
      if (this.match(/\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/\w*/uy) === undefined) this.at = this.source.length;
      return this.previous = "string";
    }
    return this.previous = this.match(/=>|\?\.|(?:\?\?|&&|\|\|)=?|[\s\S]/uy) ?? "";
  }
}

/** Literal text: strings, `+`, `[…].join(…)`, and constants already read from this program. */
function readText(reader: Reader, constants: ReadonlyMap<string, string>): Text {
  let text: string | undefined;
  do {
    reader.match(TRIVIA);
    const start = reader.at;
    let part: Text;
    if (/["'`]/u.test(reader.next)) {
      const literal = reader.string(false, constants);
      part = { text: literal.value, closed: literal.closed };
    } else if (reader.next === "[") part = readLines(reader, constants);
    else if (reader.match(/String\s*\.\s*raw\s*(?=`)/uy) !== undefined) {
      const literal = reader.string(true, constants);
      part = { text: literal.value, closed: literal.closed };
    } else {
      const word = reader.match(WORD);
      const constant = word === undefined || reader.done ? undefined : constants.get(word);
      if (constant === undefined) reader.at = start;
      else reader.previous = word!;
      part = { text: constant, closed: constant !== undefined };
    }
    if (part.text !== undefined) text = (text ?? "") + part.text;
    if (!part.closed) return { text, closed: false };
  } while (reader.take("+"));
  return { text, closed: true };
}

/** DSH asks for file contents as an array of lines joined with newlines; assume that until the separator is read. */
function readLines(reader: Reader, constants: ReadonlyMap<string, string>): Text {
  const lines: string[] = [];
  const soFar = (): Text => ({ text: lines.length === 0 ? undefined : lines.join("\n"), closed: false });
  reader.take("[");
  while (!reader.take("]")) {
    const line = readText(reader, constants);
    if (line.text === undefined) return soFar();
    lines.push(line.text);
    if (!line.closed || (!reader.take(",") && (reader.match(TRIVIA), reader.next !== "]"))) return soFar();
  }
  if (!reader.take(".") || !reader.take("join") || !reader.take("(")) return soFar();
  if (reader.take(")")) return { text: lines.join(","), closed: true };
  const separator = readText(reader, constants);
  return separator.closed && reader.take(")") ? { text: lines.join(separator.text), closed: true } : soFar();
}

/** The call after `tools`, or undefined when it is not a file tool with an inline argument object. */
function readCall(reader: Reader, constants: ReadonlyMap<string, string>): ProgramCall | undefined {
  let name: string | undefined;
  if (reader.take(".")) { reader.match(TRIVIA); name = reader.match(WORD); }
  else if (reader.take("[") && /["']/u.test((reader.match(TRIVIA), reader.next))) {
    const literal = reader.string();
    if (literal.closed && reader.take("]")) name = literal.value;
  }
  if (name === undefined || !FILE_TOOLS.has(name) || !reader.take("(") || !reader.take("{")) return undefined;
  const args: Record<string, unknown> = {};
  while (!reader.done && !reader.take("}")) {
    reader.match(TRIVIA);
    const key = /["']/u.test(reader.next) ? reader.string().value : reader.match(WORD);
    const shorthand = key !== undefined && !reader.take(":");
    reader.match(TRIVIA);
    let value: unknown;
    if (key !== undefined) {
      const { at, previous } = reader;
      const literal = shorthand ? undefined : reader.match(/(?:true|false|0|[1-9]\d*)(?=\s*[,}])/uy);
      const read = shorthand ? { text: constants.get(key), closed: true } : readText(reader, constants);
      reader.match(TRIVIA);
      const whole = read.closed && (reader.next === "," || reader.next === "}");
      value = literal !== undefined ? JSON.parse(literal) : whole || STREAMED_FIELDS.has(key) ? read.text : undefined;
      // Read or not, step over the value as code, so the brackets stay balanced.
      reader.at = at;
      reader.previous = previous;
    }
    if (value !== undefined) args[key!] = value;
    reader.expression();
    // Anything but the next property here means the brackets do not match.
    if (!reader.take(",") && !reader.done && reader.next !== "}") return { name, args };
  }
  return { name, args };
}

interface Scope {
  readonly hidden: boolean;
  readonly constants: ReadonlyMap<string, string>;
  /** Where the enclosing statement stood at the opening brace. */
  readonly statement: { readonly hidden: boolean; readonly brackets: number; readonly continues: boolean };
}

/** The file-tool calls a program makes unconditionally, in source order; the last may be unfinished. */
export function programFileCalls(source: string): ProgramCall[] {
  const reader = new Reader(source);
  const calls: ProgramCall[] = [];
  const scopes: Scope[] = [];
  let constants = new Map<string, string>();
  let hidden = false;
  let brackets = 0;
  /** Inside the parentheses of an `if` or a loop, then directly after them. */
  let head: "open" | "closed" | undefined;
  while (!reader.done) {
    const before = reader.previous;
    const start = reader.at;
    const token = reader.token();
    const afterHead = head === "closed";
    if (afterHead) head = undefined;
    if (hidden && brackets === 0 && STATEMENT.has(token) && !afterHead && endsStatement(before) && source.slice(start, reader.at).includes("\n")) {
      hidden = scopes.at(-1)?.hidden ?? false;
    }
    if (HEADS.has(token) && brackets === 0) head = "open";
    if (CONDITIONAL.has(token)) hidden = true;
    else if (token === "(" || token === "[") brackets += 1;
    else if (token === ")" || token === "]") {
      brackets -= 1;
      if (brackets === 0 && head === "open") head = "closed";
    } else if (token === ";" && brackets === 0) hidden = scopes.at(-1)?.hidden ?? false;
    else if (token === "{") {
      // An object or a callback inside a statement, rather than a block that ends it.
      const continues = brackets > 0 || /^(?:[=:,?+]|\?\?|&&|\|\||return)$/u.test(before);
      const runs: boolean = !hidden && !continues && ["", ";", "}", "try"].includes(before);
      scopes.push({ hidden: !runs, constants, statement: { hidden, brackets, continues } });
      constants = new Map(constants);
      hidden = !runs;
      brackets = 0;
    } else if (token === "}") {
      const scope = scopes.pop();
      if (scope === undefined) return calls;
      constants = scope.constants as Map<string, string>;
      brackets = scope.statement.brackets;
      hidden = scope.statement.continues ? scope.statement.hidden : scopes.at(-1)?.hidden ?? false;
    } else if (token === "tools" && before !== "." && !hidden) {
      const { at, previous } = reader;
      const call = readCall(reader, constants);
      // The call's closing parenthesis is left for this loop to count.
      if (call !== undefined) { calls.push(call); brackets += 1; }
      else { reader.at = at; reader.previous = previous; }
    } else if ((token === "const" || token === "let" || token === "var") && !hidden) {
      reader.match(TRIVIA);
      const name = reader.match(WORD);
      if (name === undefined) continue;
      // A program with its own `tools` does not call DSH's.
      if (name === "tools") return [];
      reader.previous = name;
      constants.delete(name);
      if (token !== "const") continue;
      if (reader.take(":")) reader.match(/[^=;\n]*/uy);
      if (!reader.take("=")) continue;
      const { at } = reader;
      const value = readText(reader, constants);
      const end = reader.at;
      reader.match(TRIVIA);
      if (value.closed && value.text !== undefined && (reader.next === ";" || source.slice(end, reader.at).includes("\n") && !/[.(+[`]/u.test(reader.next))) constants.set(name, value.text);
      // Read it again as code: `const result = await tools.write(…)` is a call.
      reader.at = at;
      reader.previous = "=";
    }
  }
  return calls;
}

/** Whether a line break after this token can end the statement. */
function endsStatement(token: string): boolean {
  return /^[\p{ID_Start}$_)\]}]/u.test(token) && !BEFORE_EXPRESSION.has(token);
}
