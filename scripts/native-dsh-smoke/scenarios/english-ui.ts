/** The workbench follows DSH's language: English in all four workbenches, and back to Chinese on the open page. */
import type { Page } from "@playwright/test";

import { rpc, sessionEvents } from "../../native-dsh-helpers.js";
import { en, zh } from "../../../packages/dsh-plugin/src/client/locales/index.js";
import { assertActiveWorkbench, selectSession, waitForValue } from "../browser.js";
import { dramaSessionTitle, storySessionTitle } from "../fixtures.js";
import { browserScenario } from "../harness.js";
import { creatorContent, leftoverChinese, projectTexts, type CreatorContent } from "../interface-language.js";
import type { SmokeWorld } from "../world.js";

type Key = keyof typeof zh;
type Language = "en" | "zh";
type Workbench = "story" | "drama" | "game" | "video";
type Control = readonly ["button" | "combobox" | "link" | "navigation" | "tablist", Key];

const TEXTS = { en, zh } as const;
/** What DSH writes on the page's `<html lang>`. */
const PAGE_LANGUAGE = { en: "en", zh: "zh-CN" } as const;

const TOOLBAR: readonly Control[] = [["button", "shell.settings"], ["button", "shared.chat"]];
/** The controls each workbench always shows for the fixture projects, and the tabs that lead to the rest of it. */
const WORKBENCHES: Readonly<Record<Workbench, { readonly controls: readonly Control[]; readonly tabs?: readonly [Key, readonly Key[]] }>> = {
  story: { controls: [...TOOLBAR, ["button", "shell.refresh"], ["button", "shell.tree"], ["navigation", "shell.tree.story"]] },
  drama: {
    controls: [...TOOLBAR, ["button", "shell.refresh"], ["button", "shell.tree"], ["combobox", "shell.toolbar.episode"], ["tablist", "shell.toolbar.views"]],
    tabs: ["drama.view", ["drama.design", "drama.storyboard", "drama.finalCut", "drama.canvas", "drama.overview"]]
  },
  game: { controls: [...TOOLBAR, ["combobox", "game.project.choose"]], tabs: ["shell.workbench.game", ["shared.documents", "game.tab.play"]] },
  video: {
    controls: [...TOOLBAR, ["combobox", "shared.file.videoProject"], ["button", "shared.productionDetails"], ["button", "video.preview.fullscreen"], ["button", "video.preview.discuss"]],
    tabs: ["shared.workbench.video", ["shared.documents", "shared.preview"]]
  }
};

async function selectWorkbench(page: Page, language: Language, workbench: Workbench): Promise<void> {
  const texts = TEXTS[language];
  const label = texts[`shell.mode.${workbench}`];
  const switcher = page.getByRole("button", { name: texts["shell.workbench.current"].replace("{name}", "") }).first();
  await switcher.waitFor({ state: "visible", timeout: 10_000 });
  if ((await switcher.textContent())?.trim() !== label) {
    await switcher.click();
    await page.getByRole("menu", { name: texts["shell.workbench"], exact: true }).getByRole("menuitemradio", { name: label, exact: true }).click();
  }
  await assertActiveWorkbench(page, workbench);
  // The creator may have left 短剧 on its documents, which hide the production view.
  if (workbench === "drama") {
    await page.getByRole("tablist", { name: texts["shell.toolbar.views"], exact: true })
      .getByRole("tab", { name: texts["shell.toolbar.production"], exact: true }).click();
  }
}

async function assertControls(page: Page, language: Language, workbench: Workbench): Promise<void> {
  const { controls, tabs } = WORKBENCHES[workbench];
  const surface = page.locator(".oh-story-split-surface");
  const expected = tabs === undefined ? controls : [...controls, ["tablist", tabs[0]] as const];
  for (const [role, key] of expected) {
    const name = TEXTS[language][key];
    try { await surface.getByRole(role, { name, exact: true }).first().waitFor({ state: "visible", timeout: 10_000 }); }
    catch (error) {
      throw new Error(`The ${workbench} workbench has no ${role} named ${name}: ${JSON.stringify((await surface.allInnerTexts()).join("\n").slice(0, 1_000))}`, { cause: error });
    }
  }
}

/** Every text and accessible name in the workbench. Chat beside it belongs to DSH. */
async function shownTexts(page: Page): Promise<string[]> {
  return page.locator(".oh-story-split-surface").evaluateAll((surfaces) => {
    const shown: string[] = [];
    for (const element of surfaces.flatMap((surface) => [surface, ...surface.querySelectorAll("*")])) {
      for (const name of ["aria-label", "aria-description", "title", "placeholder", "alt"]) shown.push(element.getAttribute(name) ?? "");
      for (const node of element.childNodes) if (node.nodeType === Node.TEXT_NODE) shown.push(node.textContent ?? "");
    }
    return shown;
  });
}

async function assertNoChinese(page: Page, creator: CreatorContent, place: string): Promise<void> {
  await waitForValue(async () => leftoverChinese(await shownTexts(page), creator), (texts) => texts.length === 0, `${place} still shows Chinese of its own`);
}

async function assertEnglish(page: Page, workbench: Workbench, creator: CreatorContent): Promise<void> {
  await assertControls(page, "en", workbench);
  await assertNoChinese(page, creator, `The English ${workbench} workbench`);
  const { tabs } = WORKBENCHES[workbench];
  if (tabs === undefined) return;
  const list = page.getByRole("tablist", { name: en[tabs[0]], exact: true });
  for (const key of tabs[1]) {
    const tab = list.getByRole("tab", { name: en[key], exact: true });
    await tab.click();
    await waitForValue(() => tab.getAttribute("aria-selected"), (selected) => selected === "true", `${en[key]} did not open in the ${workbench} workbench`);
    await assertNoChinese(page, creator, `${en[key]} in the English ${workbench} workbench`);
  }
}

interface LanguageSettings {
  readonly namespaces: readonly { readonly ns: string; readonly user?: { readonly preference?: string } | null }[];
}

/** The write DSH's own language setting makes; open pages take it over at once. Without a language DSH follows the browser again. */
async function writeLanguage(origin: string, language: string | undefined): Promise<void> {
  const path = ["preference"];
  await rpc(origin, "settings/mutate", { ns: "locale", ops: [language === undefined ? { op: "unset", path } : { op: "set", path, value: language }] });
}

async function switchLanguage(page: Page, origin: string, language: Language): Promise<void> {
  await writeLanguage(origin, language);
  await page.waitForFunction((expected) => document.documentElement.lang === expected, PAGE_LANGUAGE[language], { timeout: 10_000 });
}

export const englishUiScenario = browserScenario<SmokeWorld>("english-ui", async (world, scope) => {
  const { origin } = world;
  const s = await world.sessions();
  const locale = (await rpc<LanguageSettings>(origin, "settings/describe", {})).namespaces.find(({ ns }) => ns === "locale");
  if (locale === undefined) throw new Error("DSH has no language setting.");
  // Production results name their shots in the Session, so its log is content like the project's files.
  const events = await Promise.all([s.storySession, s.gameSession, s.dramaSession].map((session) => sessionEvents(origin, session)));
  const creator = creatorContent([...await projectTexts([world.storyRoot, world.dramaRoot]), JSON.stringify(events)]);
  const page = await scope.open();
  try {
    await selectSession(page, s.storyWorkspace.title, storySessionTitle);
    await selectWorkbench(page, "zh", "story");
    await assertControls(page, "zh", "story");
    // Gone after a reload, which neither switch may need.
    await page.evaluate(() => { document.documentElement.dataset.smokeSamePage = "true"; });

    await switchLanguage(page, origin, "en");
    await assertEnglish(page, "story", creator);
    for (const workbench of ["game", "video"] as const) {
      await selectWorkbench(page, "en", workbench);
      await assertEnglish(page, workbench, creator);
    }
    await selectSession(page, s.dramaWorkspace.title, dramaSessionTitle);
    await selectWorkbench(page, "en", "drama");
    await assertEnglish(page, "drama", creator);

    await switchLanguage(page, origin, "zh");
    await assertControls(page, "zh", "drama");
    await selectSession(page, s.storyWorkspace.title, storySessionTitle);
    for (const workbench of ["story", "game", "video"] as const) {
      await selectWorkbench(page, "zh", workbench);
      await assertControls(page, "zh", workbench);
    }
    if (await page.evaluate(() => document.documentElement.dataset.smokeSamePage) !== "true") throw new Error("Changing the language reloaded the page.");
  } finally {
    await writeLanguage(origin, locale.user?.preference);
  }
});
