import fs from "node:fs";
import path from "node:path";
import { CODEX_EXTENSION_ID } from "./constants.mjs";
import { selectTabbitVariant, tabbitProfilePath } from "./settings.mjs";

const EXIT_INSTALLED_AND_ENABLED = 0;
const EXIT_INSTALLED_NOT_ENABLED = 1;
const EXIT_NOT_INSTALLED = 2;
const EXIT_RUNTIME_ERROR = 3;

export async function tabbitUserDataRoots({ variantName } = {}) {
  if (globalThis.process?.env?.CODEX_TABBIT_USER_DATA_DIR) {
    const userDataRoot = path.resolve(globalThis.process.env.CODEX_TABBIT_USER_DATA_DIR);
    return [{ variant: "env", userDataRoot, profilePath: tabbitProfilePath({ profileRoot: userDataRoot }) }];
  }

  const { selected } = await selectTabbitVariant({ variantName });
  return [{ variant: selected.name, userDataRoot: selected.profileRoot, profilePath: tabbitProfilePath(selected) }];
}

export async function checkExtensionInstalled({ extensionId = CODEX_EXTENSION_ID, variantName } = {}) {
  const profiles = [];
  for (const { variant, userDataRoot, profilePath } of await tabbitUserDataRoots({ variantName })) {
    if (!fs.existsSync(userDataRoot)) continue;
    profiles.push(checkProfile({ variant, userDataRoot, profilePath, extensionId }));
  }

  const installed = profiles.some((profile) => profile.installed);
  const enabled = profiles.some((profile) => profile.enabled);
  return { extensionId, installed, enabled, profiles };
}

function checkProfile({ variant, userDataRoot, profilePath, extensionId }) {
  const preferencesPath = path.join(profilePath, "Preferences");
  const securePreferencesPath = path.join(profilePath, "Secure Preferences");
  let settingsPath = null;
  let settings = null;
  for (const candidatePath of [securePreferencesPath, preferencesPath]) {
    if (!fs.existsSync(candidatePath)) continue;
    const preferences = JSON.parse(fs.readFileSync(candidatePath, "utf8"));
    const candidateSettings = preferences.extensions?.settings?.[extensionId];
    if (!candidateSettings || typeof candidateSettings !== "object" || Array.isArray(candidateSettings)) continue;
    settingsPath = candidatePath;
    settings = candidateSettings;
    break;
  }
  const result = {
    variant,
    userDataRoot,
    profilePath,
    preferencesPath,
    securePreferencesPath,
    settingsPath,
    installed: false,
    enabled: false,
    state: null,
    disableReasons: [],
  };
  if (!settings) return result;

  const extensionPath = path.join(profilePath, "Extensions", extensionId);
  const packedInstalled = hasPackedVersion(extensionPath);
  const unpackedInstalled =
    typeof settings.path === "string" && path.isAbsolute(settings.path) && isDirectory(settings.path);
  const installed = packedInstalled || unpackedInstalled;
  const disableReasons = normalizeDisableReasons(settings.disable_reasons);
  const enabled = installed && settings.state !== 0 && disableReasons.length === 0;

  return {
    ...result,
    installed,
    enabled,
    state: settings.state ?? null,
    disableReasons,
  };
}

function hasPackedVersion(extensionPath) {
  try {
    return fs.readdirSync(extensionPath, { withFileTypes: true }).some((entry) => entry.isDirectory());
  } catch {
    return false;
  }
}

function isDirectory(candidatePath) {
  try {
    return fs.statSync(candidatePath).isDirectory();
  } catch {
    return false;
  }
}

function normalizeDisableReasons(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "number") return value === 0 ? [] : [value];
  if (value && typeof value === "object") return Object.keys(value);
  return [];
}

if (globalThis.process?.argv?.[1] && import.meta.url === `file://${globalThis.process.argv[1]}`) {
  checkExtensionInstalled()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      globalThis.process.exitCode = result.enabled
        ? EXIT_INSTALLED_AND_ENABLED
        : result.installed
          ? EXIT_INSTALLED_NOT_ENABLED
          : EXIT_NOT_INSTALLED;
    })
    .catch((error) => {
      console.error(error.message);
      globalThis.process.exitCode = EXIT_RUNTIME_ERROR;
    });
}
