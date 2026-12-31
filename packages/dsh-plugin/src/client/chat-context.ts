import type { IConversation } from "@deepseek-ai/dsh-client-ui-conversation/client";

type Binding = Parameters<IConversation["input"]["requestDraftInitialization"]>[0];

interface ChatInput extends Pick<IConversation["input"], "requestDraftInitialization"> {
  for(context: Binding["ctx"]): { focus(): void };
}

/** Offer `prompt` as the Composer draft and focus it; false asks the workbench to keep the context visible because the Composer already had a draft. */
export function focusChatContext(input: ChatInput, binding: Binding, prompt?: string): boolean {
  const result = prompt === undefined ? "applied" : input.requestDraftInitialization(binding, { prompt, whenDraftExists: "keep" });
  input.for(binding.ctx).focus();
  return result === "applied";
}
