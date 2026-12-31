import assert from "node:assert/strict";
import test from "node:test";
import { DOM_LEDGER_PATH, domLiteralViolations, ledgerProblems } from "./dsh-dom-literals.js";

test("a DSH selector or variable outside the ledger is a violation", () => {
  assert.deepEqual(domLiteralViolations("packages/dsh-plugin/src/client/x.tsx", 'document.querySelector("[data-conversation-scroll]");'), [
    "packages/dsh-plugin/src/client/x.tsx:1 data-conversation-scroll"
  ]);
  assert.deepEqual(domLiteralViolations("scripts/native-dsh-smoke.ts", "a\npage.locator('[data-slot=\"conversation.session\"]')\n[class*=\"x\"]"), [
    "scripts/native-dsh-smoke.ts:2 data-slot=",
    "scripts/native-dsh-smoke.ts:3 class*="
  ]);
  assert.deepEqual(domLiteralViolations("packages/dsh-plugin/src/client/plugin.css", "x { height: var(--dsh-chat-content-width); }"), [
    "packages/dsh-plugin/src/client/plugin.css:1 --dsh-chat-content-width"
  ]);
});

test("ledger variables in stylesheets, plugin-owned attributes and the ledger itself pass", () => {
  assert.deepEqual(domLiteralViolations("packages/dsh-plugin/src/client/plugin.css", "x { top: var(--dsh-composer-height, 152px); }"), []);
  // The workbench cancels DSH's end reserve inset on its scrollport; the ledger lists it.
  assert.deepEqual(domLiteralViolations("packages/dsh-plugin/src/client/plugin.css", "x { --dsh-chat-end-inset: 0px; }"), []);
  assert.deepEqual(domLiteralViolations("packages/dsh-plugin/src/client/x.tsx", '<main data-oh-chat-open="true" data-oh-story-composer="" />'), []);
  assert.deepEqual(domLiteralViolations(DOM_LEDGER_PATH, 'export const X = "[data-composer-seat]";'), []);
  // A TypeScript file must import the constant even for a ledger variable.
  assert.equal(domLiteralViolations("packages/dsh-plugin/src/client/x.ts", '"--dsh-composer-height"').length, 1);
});

test("the ledger covers exactly the supported lines and names a file that still has the hook", () => {
  const hook = (literal: string, source: Record<string, string | null>) => [{ literal, kind: "selector", source, documented: false }] as const;
  const files: Record<string, string> = { "default ui/A.tsx": '<div data-chat-flow-key="" />', "alpha ui/A.tsx": '<div data-chat-flow="" className={css.overlay} />' };
  const read = (line: string, path: string) => path.startsWith("absent/") ? undefined : files[`${line} ${path}`] ?? null;
  const problems = (literal: string, source: Record<string, string | null>) => ledgerProblems(hook(literal, source), ["default", "alpha"], read);

  assert.deepEqual(problems("[data-chat-flow]", { default: null, alpha: "ui/A.tsx" }), []);
  assert.deepEqual(problems('[class*="overlay"]', { default: "absent/B.tsx", alpha: "ui/A.tsx" }), []);
  assert.deepEqual(problems("[data-chat-flow]", { default: "ui/A.tsx", alpha: "ui/Moved.tsx" }), [
    "[data-chat-flow]: ui/A.tsx does not name data-chat-flow on default",
    "[data-chat-flow]: ui/Moved.tsx does not exist on alpha"
  ]);
  assert.deepEqual(problems("[data-chat-flow]", { rc4: null, alpha: null }), [
    "[data-chat-flow]: no source recorded for host line default",
    "[data-chat-flow]: records rc4, which is not a line in dsh-hosts.json"
  ]);
});
