import type { IConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";
import type { I18n } from "./i18n.js";
import { passageText, type Passage } from "./passage.js";

type Input = IConversation["input"];
type Binding = Parameters<Input["requestDraftInitialization"]>[0];
type Composer = ReturnType<Input["for"]>;

interface ChatInput extends Pick<Input, "requestDraftInitialization"> {
  for(context: Binding["ctx"]): Pick<Composer, "focus"> & Partial<Pick<Composer, "addReferences" | "insertQuote" | "state">>;
}

/** The spelling DSH's file reference uses for a workspace file (`resolveWorkspacePath` and `formatFileMention`); undefined for a name it cannot carry. */
export function fileMention(cwd: string, path: string): string | undefined {
  const separator = /^(?:[A-Za-z]:|\\\\)/u.test(cwd) && cwd.includes("\\") ? "\\" : "/";
  const absolute = `${cwd.replace(/[/\\]+$/u, "")}${separator}${path}`;
  if (/[\p{Cc}"]/u.test(absolute)) return undefined;
  return /\s/u.test(absolute) ? `@"${absolute}"` : `@${absolute}`;
}

/** Calls `added` once the Composer holds more references than now; the returned function stops waiting for it. */
export function onNextReference(input: ChatInput, binding: Binding, added: () => void): () => void {
  const state = input.for(binding.ctx).state;
  if (state === undefined) return () => undefined;
  const before = state.getSnapshot().occurrences.length;
  const stop = state.subscribe(() => {
    if (state.getSnapshot().occurrences.length <= before) return;
    stop();
    added();
  });
  return stop;
}

/** Put the file in the Composer beside whatever is already written there; false when the Composer takes no reference now. */
function addFileReference(composer: ReturnType<ChatInput["for"]>, mention: string): boolean {
  if (composer.state?.getSnapshot().occurrences.some((item) => item.source === "reference" && item.ref === mention) === true) return true;
  const label = mention.replace(/^@"?|"$/gu, "").split(/[/\\]/u).at(-1) ?? mention;
  return composer.addReferences?.([{ source: "reference", ref: mention, label, appearance: "file", clipboardText: mention }]) === true;
}

/** The spelling a quote has in the message DSH sends. */
const quoted = (text: string): string => text.split("\n").map((line) => `> ${line}`).join("\n");

/** Quote the passage in the Composer, once however often it is asked for; false when the Composer takes no quote now. */
function addQuote(i18n: I18n, composer: ReturnType<ChatInput["for"]>, passage: Passage): boolean {
  const text = passageText(i18n, passage);
  if (composer.state?.getSnapshot().draft.includes(quoted(text)) === true) return true;
  return composer.insertQuote?.(text, { label: i18n.t("shell.passage"), title: passage.section ?? i18n.t("shell.passage.untitled"), body: passage.text }) === true;
}

/**
 * Bring a topic to the Composer and focus it: the file as DSH's own reference when it can take one,
 * else `prompt` as the draft. The passage selected in the file follows it. False asks the workbench
 * to keep the topic visible because the Composer already had a draft.
 */
export function focusChatContext(i18n: I18n, input: ChatInput, binding: Binding, prompt?: string, mention?: string, passage?: Passage): boolean {
  const composer = input.for(binding.ctx);
  const taken = (mention !== undefined && addFileReference(composer, mention) && (passage === undefined || addQuote(i18n, composer, passage)))
    || prompt === undefined
    || input.requestDraftInitialization(binding, { prompt: discussionText(i18n, prompt, passage), whenDraftExists: "keep" }) === "applied";
  composer.focus();
  return taken;
}

/** The topic with its passage as text, for where DSH takes neither a reference nor a quote. */
export function discussionText(i18n: I18n, prompt: string, passage: Passage | undefined): string {
  return passage === undefined ? prompt : `${prompt}\n\n${quoted(passageText(i18n, passage))}`;
}

/** Put a topic after the draft that is already in the Composer; false while DSH takes no text. */
export function appendToChat(input: ChatInput, binding: Binding, prompt: string): boolean {
  const applied = input.requestDraftInitialization(binding, { prompt, whenDraftExists: "append" }) === "applied";
  input.for(binding.ctx).focus();
  return applied;
}

/** Whether a clause of the sentence a button filled in still stands in the draft; edits leave some, another text typed over it none. */
const keepsRequest = (draft: string, filled: string): boolean => filled.split(/[，。：,.:]/u).some((clause) => clause.trim() !== "" && draft.includes(clause.trim()));

/**
 * Calls `cleared` with the new draft each time the creator empties the Composer, and with `filled` also when they
 * replace that sentence by their own; sending its message is not that. The returned function stops it.
 */
export function onDraftCleared(input: ChatInput, binding: Binding, cleared: (draft: string) => void, filled?: string): () => void {
  const state = input.for(binding.ctx).state;
  if (state === undefined) return () => undefined;
  let before = state.getSnapshot();
  return state.subscribe(() => {
    const { draft, phase } = before;
    before = state.getSnapshot();
    if ((phase === "plain" || phase === "claimed") && draft.trim() !== ""
      && (filled === undefined ? before.draft.trim() === "" : !keepsRequest(before.draft, filled))) cleared(before.draft);
  });
}

/** Calls `sent` each time DSH accepts the message in the Composer; the returned function stops it. */
export function onChatSent(input: ChatInput, binding: Binding, sent: () => void): () => void {
  const state = input.for(binding.ctx).state;
  if (state === undefined) return () => undefined;
  /** What the message under way says. DSH clears it once accepted and gives it back when it is not. */
  let underWay: string | undefined;
  return state.subscribe(() => {
    const { draft, phase } = state.getSnapshot();
    if (phase !== "plain" && phase !== "claimed") { underWay = draft; return; }
    const accepted = underWay !== undefined && draft !== underWay;
    underWay = undefined;
    if (accepted) sent();
  });
}
