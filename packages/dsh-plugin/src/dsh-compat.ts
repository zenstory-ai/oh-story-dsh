/** Host differences between the declared DSH lines (`dsh-hosts.json`). Browser side: `client/dsh-compat.ts`. */
import * as dshFs from "@deepseek-ai/dsh-fs";
import type { FileSystem, FsTarget, FsVersion, FsWriteIntent, FsWriteOutcome } from "@deepseek-ai/dsh-fs";

type VersionGuard = FsWriteIntent | { readonly createMode: number; readonly expected?: FsWriteIntent | undefined };

/** `FileSystem.writeText` as either line declares it. */
export interface VersionedTextWriter {
  writeText(target: FsTarget, content: string, guard?: VersionGuard, signal?: AbortSignal, sandboxPolicy?: Parameters<FileSystem["writeText"]>[4]): Promise<FsWriteOutcome>;
}

/**
 * Replace a file only while it still has this version.
 *
 * DSH 0.4.1 takes `{ createMode, expected }` and rejects the bare guard. DSH 0.4.0 takes the bare
 * guard and ignores the new shape without an error, overwriting whatever is there, so the shape must
 * follow the host. An existing file keeps its mode. Remove when 0.4.0 is no longer supported.
 */
export function replaceIfVersion(version: FsVersion): VersionGuard {
  const expected: FsWriteIntent = { kind: "replaceIfVersion", version };
  return "isFsCreateMode" in dshFs ? { createMode: 0o644, expected } : expected;
}
