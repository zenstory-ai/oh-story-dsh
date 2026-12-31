/**
 * The interface follows DSH's language only where its text comes from the dictionaries, so this fails on
 * text written into the source (`ui-text.ts` says what counts), on a stylesheet that depends on it and on a
 * dictionary key nothing shows. `ui-text-pending/*.json` lists the files that are not converted yet.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { zh } from "../packages/dsh-plugin/src/client/locales/index.js";
import { pendingProblems, stylesheetProblems, uiTextProblems, unusedKeys, type UiTextProblem } from "./ui-text.js";

const source = resolve(import.meta.dirname, "../packages/dsh-plugin/src");
const pendingDirectory = resolve(import.meta.dirname, "ui-text-pending");

const pending = Object.fromEntries((existsSync(pendingDirectory) ? readdirSync(pendingDirectory) : []).sort()
  .map((name) => [name, JSON.parse(readFileSync(join(pendingDirectory, name), "utf8")) as readonly string[]]));
const waiting = new Set(Object.values(pending).flat());

const failures: string[] = [];
const counts = new Map<string, number>();
const exceptions = new Map<string, number>();
const code: string[] = [];
/** What the unconverted files still say themselves. */
let unconverted = "";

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
  counts.set(path, problems.length);
  if (waiting.has(path)) unconverted += text;
  else failures.push(...problems.map((problem) => `${path}:${String(problem.line)} ${JSON.stringify(problem.text)}`));
}
if (code.length === 0) throw new Error(`No source file found in ${source}.`);
failures.push(...pendingProblems(pending, counts));
// A text settled for a file that is still to be converted has no user yet.
failures.push(...unusedKeys(Object.keys(zh), code)
  .filter((key) => !zh[key as keyof typeof zh].split(/\{\w+\}/u).every((part) => unconverted.includes(part.trim())))
  .map((key) => `No source uses the key ${key}`));

if (failures.length > 0) {
  throw new Error(`Text that does not follow DSH's language (use a key of src/client/locales/, or { en, zh } in Host code):\n${failures.join("\n")}`);
}

console.log(`${String(code.length)} source files, ${String(Object.keys(zh).length)} dictionary keys.`);
if (exceptions.size > 0) console.log(`Marked not-ui:\n${[...exceptions].map(([reason, count]) => `  ${reason} (${String(count)})`).join("\n")}`);
for (const [name, files] of Object.entries(pending)) {
  if (files.length === 0) continue;
  console.log(`Not converted, ${name}: ${String(files.reduce((sum, file) => sum + (counts.get(file) ?? 0), 0))} texts`);
  for (const file of files) console.log(`${String(counts.get(file) ?? 0).padStart(6)}  ${file}`);
}
