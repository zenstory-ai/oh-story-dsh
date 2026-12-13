import assert from "node:assert/strict";
import test from "node:test";
import { DOM_LEDGER_PATH, domLiteralViolations } from "./dsh-dom-literals.js";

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
