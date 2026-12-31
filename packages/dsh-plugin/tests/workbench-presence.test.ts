import { describe, expect, it } from "vitest";
import {
  creativeWorkbenchKey,
  hasCreativeProject,
  readCreativeWorkbench,
  readWelcomeGuidePreference,
  readWorkbenchPreference,
  resolveWelcomeGuideEnabled,
  resolveWorkbenchOpen,
  WELCOME_GUIDE_STORAGE_KEY,
  workbenchPreferenceKey,
  writeCreativeWorkbench,
  writeWelcomeGuidePreference,
  type WelcomeGuideResolutionInput,
  writeWorkbenchPreference,
  type WorkbenchPreferenceStorage
} from "../src/client/workbench-presence.js";

function storage(entries: Record<string, string> = {}): WorkbenchPreferenceStorage & { readonly entries: Record<string, string> } {
  return {
    entries,
    getItem: (key) => entries[key] ?? null,
    setItem: (key, value) => { entries[key] = value; }
  };
}

function workspace(overrides: Partial<Parameters<typeof hasCreativeProject>[0]> = {}) {
  return { files: [], games: [], videos: [], ...overrides } as NonNullable<Parameters<typeof hasCreativeProject>[0]>;
}

describe("creative project presence", () => {
  it("treats an unloaded workspace as having nothing to show", () => {
    expect(hasCreativeProject(undefined)).toBe(false);
  });

  it("recognizes creative files, workspace games and video projects", () => {
    expect(hasCreativeProject(workspace({ files: [{ path: "正文/第001章.md" }] }))).toBe(true);
    expect(hasCreativeProject(workspace({ games: [{ id: "letter" }] }))).toBe(true);
    expect(hasCreativeProject(workspace({ videos: [{ id: "recap" }] }))).toBe(true);
  });
});

describe("workbench open state", () => {
  it("follows the workspace when the creator has not chosen", () => {
    expect(resolveWorkbenchOpen(undefined, true)).toBe(true);
    expect(resolveWorkbenchOpen(undefined, false)).toBe(false);
  });

  it("keeps an explicit choice against what the workspace contains", () => {
    expect(resolveWorkbenchOpen("closed", true)).toBe(false);
    expect(resolveWorkbenchOpen("open", false)).toBe(true);
  });
});

describe("workbench preference storage", () => {
  it("keeps one choice per workspace", () => {
    const store = storage();
    writeWorkbenchPreference(store, "/work/novel", "closed");
    writeWorkbenchPreference(store, "/work/drama", "open");

    expect(store.entries[workbenchPreferenceKey("/work/novel")]).toBe("closed");
    expect(readWorkbenchPreference(store, "/work/novel")).toBe("closed");
    expect(readWorkbenchPreference(store, "/work/drama")).toBe("open");
    expect(readWorkbenchPreference(store, "/work/unknown")).toBeUndefined();
  });

  it("ignores an unusable storage, an unknown workspace and foreign values", () => {
    const refusing: WorkbenchPreferenceStorage = {
      getItem: () => { throw new Error("site data is blocked"); },
      setItem: () => { throw new Error("site data is blocked"); }
    };
    expect(readWorkbenchPreference(refusing, "/work/novel")).toBeUndefined();
    expect(() => { writeWorkbenchPreference(refusing, "/work/novel", "closed"); }).not.toThrow();
    expect(readWorkbenchPreference(undefined, "/work/novel")).toBeUndefined();
    expect(readWorkbenchPreference(storage(), undefined)).toBeUndefined();
    expect(readWorkbenchPreference(storage({ [workbenchPreferenceKey("/work/novel")]: "maybe" }), "/work/novel")).toBeUndefined();
  });
});

describe("creative workspaces seen before", () => {
  it("keeps the last workbench per workspace and writes nothing for the others", () => {
    const store = storage();
    writeCreativeWorkbench(store, "/work/code", undefined);
    expect(store.entries).toEqual({});
    writeCreativeWorkbench(store, "/work/drama", "drama");
    expect(readCreativeWorkbench(store, "/work/drama")).toBe("drama");
    expect(readCreativeWorkbench(store, "/work/code")).toBeUndefined();
    writeCreativeWorkbench(store, "/work/drama", undefined);
    expect(readCreativeWorkbench(store, "/work/drama")).toBeUndefined();
  });

  it("ignores an unusable storage and foreign values", () => {
    const refusing: WorkbenchPreferenceStorage = {
      getItem: () => null,
      setItem: () => { throw new Error("site data is blocked"); }
    };
    expect(() => { writeCreativeWorkbench(refusing, "/work/novel", "story"); }).not.toThrow();
    expect(readCreativeWorkbench(undefined, "/work/novel")).toBeUndefined();
    expect(readCreativeWorkbench(storage({ [creativeWorkbenchKey("/work/novel")]: "comic" }), "/work/novel")).toBeUndefined();
  });
});

describe("welcome guide preference and resolution", () => {
  const resolve = (input: Partial<WelcomeGuideResolutionInput>): boolean => resolveWelcomeGuideEnabled({
    hostValue: undefined, writable: false, optimisticValue: undefined, localPreference: undefined, ...input
  });

  it("stays hidden until DSH has delivered the Host value, so a disabled guide never flashes", () => {
    expect(resolve({})).toBe(false);
    expect(resolve({ writable: true, localPreference: "open" })).toBe(false);
    expect(resolve({ hostValue: true })).toBe(true);
  });

  it("treats a writable Host setting as authoritative over stale browser storage", () => {
    expect(resolve({ hostValue: false, writable: true, localPreference: "open" })).toBe(false);
    expect(resolve({ hostValue: true, writable: true, localPreference: "closed" })).toBe(true);
    expect(resolve({ hostValue: true, writable: true, optimisticValue: false })).toBe(false);
  });

  it("keeps the browser's own choice on read-only hosts, and never overrides a Host disable", () => {
    const store = storage();
    expect(readWelcomeGuidePreference(store)).toBeUndefined();
    writeWelcomeGuidePreference(store, false);
    expect(store.entries[WELCOME_GUIDE_STORAGE_KEY]).toBe("closed");
    expect(resolve({ hostValue: true, localPreference: readWelcomeGuidePreference(store) })).toBe(false);
    writeWelcomeGuidePreference(store, true);
    expect(resolve({ hostValue: true, localPreference: readWelcomeGuidePreference(store) })).toBe(true);
    expect(resolve({ hostValue: false, localPreference: "open" })).toBe(false);
  });

  it("never affects workbench presence for workspaces that already contain creative files", () => {
    const novelWorkspace = workspace({ files: [{ path: "正文/第001章.md" }] });
    expect(hasCreativeProject(novelWorkspace)).toBe(true);
    expect(resolveWorkbenchOpen(undefined, hasCreativeProject(novelWorkspace))).toBe(true);
  });
});
