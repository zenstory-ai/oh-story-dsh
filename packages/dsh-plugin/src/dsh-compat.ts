/** Host differences between the declared DSH lines (`dsh-hosts.json`). Browser side: `client/dsh-compat.ts`. */
import type { Context } from "@deepseek-ai/cordis";
import * as dshFs from "@deepseek-ai/dsh-fs";
import type { FileSystem, FsTarget, FsVersion, FsWriteIntent, FsWriteOutcome } from "@deepseek-ai/dsh-fs";

type VersionGuard = FsWriteIntent | { readonly createMode: number; readonly expected?: FsWriteIntent | undefined };

/** `FileSystem.writeText` as either line declares it. */
export interface VersionedTextWriter {
  writeText(target: FsTarget, content: string, guard?: VersionGuard, signal?: AbortSignal, sandboxPolicy?: Parameters<FileSystem["writeText"]>[4]): Promise<FsWriteOutcome>;
}

/**
 * DSH 0.4.1 takes `{ createMode, expected }` and rejects the bare guard. DSH 0.4.0 takes the bare
 * guard and ignores the new shape without an error, overwriting whatever is there, so the shape must
 * follow the host. An existing file keeps its mode. Remove when 0.4.0 is no longer supported.
 */
function guarded(expected: FsWriteIntent): VersionGuard {
  return "isFsCreateMode" in dshFs ? { createMode: 0o644, expected } : expected;
}

/** Replace a file only while it still has this version. */
export function replaceIfVersion(version: FsVersion): VersionGuard {
  return guarded({ kind: "replaceIfVersion", version });
}

/** Write a file, and its folders, only while nothing is there. */
export function createIfAbsent(): VersionGuard {
  return guarded({ kind: "createIfAbsent" });
}

/**
 * Whether a plugin is still loaded after an await in its `apply`.
 *
 * Cordis 4.3.1 (DSH 0.4.1) answers with `fiber.isLive` and deprecates `uid`. Cordis 4.3.0 (DSH 0.4.0)
 * has only `uid`, which it clears on unload. Read `isLive` alone when 0.4.0 is no longer supported.
 */
export function isFiberLive(fiber: Context["fiber"]): boolean {
  return (fiber as { readonly isLive?: boolean }).isLive ?? fiber.uid !== null;
}
