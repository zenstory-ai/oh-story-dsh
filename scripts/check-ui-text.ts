/**
 * The interface follows DSH's language only where its text comes from the dictionaries, so this fails on
 * text written into the source (`ui-text.ts` says what counts), on a stylesheet that depends on it, on a
 * dictionary key nothing shows and on a text that is not the same thing in both languages.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { en, zh } from "../packages/dsh-plugin/src/client/locales/index.js";
import { dictionaryProblems, stylesheetProblems, uiTextProblems, unusedKeys, type UiTextProblem } from "./ui-text.js";

const source = resolve(import.meta.dirname, "../packages/dsh-plugin/src");
const failures: string[] = [];
const exceptions = new Map<string, number>();
const code: string[] = [];

for (const path of (readdirSync(source, { recursive: true }) as string[]).map((file) => file.replaceAll("\\", "/")).sort()) {
  if (!/\.(?:tsx?|css)$/u.test(path)) continue;
  const text = readFileSync(join(source, path), "utf8");
  let problems: readonly UiTextProblem[];
  if (path.endsWith(".css")) problems = stylesheetProblems(text);
  else {
    if (!path.startsWith("client/locales/")) code.push(text);
    const report = uiTextProblems(path, text);
    problems = report.problems;
    for (const reason of report.exceptions) exceptions.set(`${path}: ${reason}`, (exceptions.get(`${path}: ${reason}`) ?? 0) + 1);
  }
  failures.push(...problems.map((problem) => `${path}:${String(problem.line)} ${JSON.stringify(problem.text)}`));
}
if (code.length === 0) throw new Error(`No source file found in ${source}.`);
failures.push(...dictionaryProblems(zh, en));
failures.push(...unusedKeys(Object.keys(zh), code).map((key) => `No source uses the key ${key}`));

if (failures.length > 0) {
  throw new Error(`Text that does not follow DSH's language (use a key of src/client/locales/, or { en, zh } in Host code):\n${failures.join("\n")}`);
}

console.log(`${String(code.length)} source files, ${String(Object.keys(zh).length)} dictionary keys.`);
if (exceptions.size > 0) console.log(`Marked not-ui:\n${[...exceptions].map(([reason, count]) => `  ${reason} (${String(count)})`).join("\n")}`);
