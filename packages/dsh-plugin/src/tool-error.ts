import { HarnessError } from "@deepseek-ai/dsh-llm";

export type OhStoryToolErrorCode =
  | "OH_STORY_ROLE_TOOLS_UNAVAILABLE"
  | "OH_STORY_ROLE_START_FAILED"
  | "OH_STORY_ROLE_LIMIT"
  | "OH_STORY_ROLE_INCOMPLETE"
  | "OH_STORY_PYTHON_UNAVAILABLE"
  | "OH_STORY_ADAPTER_CONFIG"
  | "OH_STORY_MEDIA_SPAWN_FAILED"
  | "OH_STORY_MEDIA_NOT_STARTED";

/**
 * A failure of a plugin tool that the model cannot fix by changing its arguments. DSH keeps the
 * `code` of a `HarnessError` on the tool result and in the Session log; a plain Error loses it.
 */
export class OhStoryToolError extends HarnessError {
  constructor(message: string, code: OhStoryToolErrorCode) {
    super(message, code);
  }
}
