import type { IConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";

type Input = IConversation["input"];
type Binding = Parameters<Input["requestDraftInitialization"]>[0];
type Composer = ReturnType<Input["for"]>;

interface ChatInput extends Pick<Input, "requestDraftInitialization"> {
  for(context: Binding["ctx"]): Pick<Composer, "focus"> & Partial<Pick<Composer, "addReferences" | "state">>;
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

/**
 * Bring a topic to the Composer and focus it: the file as DSH's own reference when it can take one,
 * else `prompt` as the draft. False asks the workbench to keep the prompt visible because the
 * Composer already had a draft.
 */
export function focusChatContext(input: ChatInput, binding: Binding, prompt?: string, mention?: string): boolean {
  const composer = input.for(binding.ctx);
  const taken = (mention !== undefined && addFileReference(composer, mention))
    || prompt === undefined
    || input.requestDraftInitialization(binding, { prompt, whenDraftExists: "keep" }) === "applied";
  composer.focus();
  return taken;
}
