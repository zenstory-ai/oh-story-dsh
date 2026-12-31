/**
 * The packaged smoke's scenarios in run order. Each browser scenario opens its own context; the
 * order matters only where a scenario names a dependency, and for `first-run`, which must see DSH
 * before the fixture workspaces exist.
 */
import type { Scenario } from "../harness.js";
import type { SmokeWorld } from "../world.js";
import { agentModeToolsScenario, agentToolsScenario } from "./agent-tools.js";
import { agentModeWritingScenario } from "./agent-mode-writing.js";
import { backgroundMediaScenario, backgroundRolesScenario } from "./background-work.js";
import { looseManuscriptScenario, narrowNewSessionScenario, nestedDramaScenario, revisedRecapScenario } from "./creator-folders.js";
import { dramaDocumentsScenario } from "./drama-documents.js";
import { dramaLayoutScenario } from "./drama-layout.js";
import { dramaScenario } from "./drama.js";
import { englishUiScenario } from "./english-ui.js";
import { firstRunScenario } from "./first-run.js";
import { gameScenario } from "./game.js";
import { longWriteGateScenario } from "./long-write-gate.js";
import { mediaSettingsScenario } from "./media-settings.js";
import { packageScenario } from "./package.js";
import { routesScenario } from "./routes.js";
import { shadowedSkillScenario } from "./shadowed-skill.js";
import { skillCatalogScenario } from "./skill-catalog.js";
import { storyScenario } from "./story.js";
import { videoScenario } from "./video.js";
import { workbenchGateScenario } from "./workbench-gate.js";
import { workbenchSettingsScenario } from "./workbench-settings.js";

export const SCENARIOS: readonly Scenario<SmokeWorld>[] = [
  packageScenario,
  firstRunScenario,
  skillCatalogScenario,
  agentToolsScenario,
  routesScenario,
  workbenchGateScenario,
  mediaSettingsScenario,
  storyScenario,
  longWriteGateScenario,
  gameScenario,
  videoScenario,
  dramaScenario,
  dramaLayoutScenario,
  dramaDocumentsScenario,
  workbenchSettingsScenario,
  englishUiScenario,
  // Late: their extra workspaces and Sessions would otherwise appear in the browser scenarios' lists.
  looseManuscriptScenario,
  nestedDramaScenario,
  revisedRecapScenario,
  narrowNewSessionScenario,
  agentModeToolsScenario,
  agentModeWritingScenario,
  backgroundRolesScenario,
  backgroundMediaScenario,
  // Last: it adds a user-level Skill that every later Session would also see.
  shadowedSkillScenario
];

/** External capture hands DSH to another tool once the Host-side contracts have run. */
export const EXTERNAL_CAPTURE_AFTER = routesScenario.name;
