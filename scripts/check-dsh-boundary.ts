import { readdir, readFile } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { domLiteralViolations } from './dsh-dom-literals.js';

const root = resolve(import.meta.dirname, '..');
const violations: string[] = [];
let scannedOutsidePlugin = 0;

async function walk(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['dist', 'lib', 'node_modules', 'vendor'].includes(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) { await walk(path); continue; }
    if (!entry.isFile() || !/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/u.test(entry.name)) continue;
    const projectPath = relative(root, path).replaceAll('\\', '/');
    if (projectPath.startsWith('packages/dsh-plugin/')) continue;
    scannedOutsidePlugin += 1;
    const source = await readFile(path, 'utf8');
    if (/\b(?:from\s+|import\s*\()['"]@deepseek-ai\//u.test(source)) violations.push(projectPath);
  }
}

await walk(resolve(root, 'packages'));
await walk(resolve(root, 'scripts'));
if (scannedOutsidePlugin === 0) throw new Error('DSH boundary check scanned zero files outside packages/dsh-plugin/.');
if (violations.length > 0) throw new Error(`DeepSeek Harness imports escaped the native plugin boundary: ${violations.join(', ')}`);

// DSH DOM hooks: the plugin source, its stylesheets and every packaged DSH smoke name them only
// through the ledger (see scripts/dsh-dom-literals.ts).
const domViolations: string[] = [];
let scannedDom = 0;
async function walkDom(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) { await walkDom(path); continue; }
    if (!entry.isFile() || !/\.(?:ts|tsx|css)$/u.test(entry.name)) continue;
    scannedDom += 1;
    domViolations.push(...domLiteralViolations(relative(root, path).replaceAll('\\', '/'), await readFile(path, 'utf8')));
  }
}
await walkDom(resolve(root, 'packages/dsh-plugin/src'));
// The packaged smoke's scenarios live under scripts/native-dsh-smoke/; they drive the same DSH DOM.
await walkDom(resolve(root, 'scripts/native-dsh-smoke'));
for (const entry of await readdir(resolve(root, 'scripts'), { withFileTypes: true })) {
  if (!entry.isFile() || !/^native-dsh-.*\.ts$/u.test(entry.name)) continue;
  scannedDom += 1;
  domViolations.push(...domLiteralViolations(`scripts/${entry.name}`, await readFile(resolve(root, 'scripts', entry.name), 'utf8')));
}
if (domViolations.length > 0) {
  throw new Error(`DSH DOM literals outside packages/dsh-plugin/src/client/dsh-dom-contract.ts:\n${domViolations.join('\n')}`);
}
process.stdout.write(`DSH boundary OK: scanned ${String(scannedOutsidePlugin)} non-plugin files; all @deepseek-ai imports stay in @oh-story/dsh; ${String(scannedDom)} files name DSH DOM hooks only through the ledger.\n`);
