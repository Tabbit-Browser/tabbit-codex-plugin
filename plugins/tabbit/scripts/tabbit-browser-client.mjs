import fs from "node:fs";
import { cp, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  CODEX_EXTENSION_ID,
  CODEX_EXTENSION_INSTALL_URL,
} from "./constants.mjs";
import { checkExtensionInstalled } from "./check-extension-installed.js";
import { installManifest } from "./installManifest.mjs";
import { openTabbitWindow } from "./open-tabbit-window.js";
import { selectTabbitVariant, tabbitProfilePath } from "./settings.mjs";

const VERIFIED_TABBIT_BACKEND = Symbol("verifiedTabbitBackend");

export async function setupTabbitRuntime({
  globals = globalThis,
  chromePluginRoot,
  variantName,
  preparePreflight = prepareTabbitRuntimePreflight,
  connectBrowser = connectSelectedTabbitBrowser,
} = {}) {
  delete globals.tabbit;

  const preflight = await preparePreflight({ variantName });

  const root = chromePluginRoot ?? resolveChromePluginRoot();
  const browserClientPath = path.join(root, "scripts", "browser-client.mjs");
  if (!fs.existsSync(browserClientPath)) {
    throw new Error(`Missing official Chrome browser-client runtime: ${browserClientPath}`);
  }

  const { setupBrowserRuntime } = await import(browserClientPath);
  const browser = await connectBrowser({
    globals,
    setupBrowserRuntime,
    variantName: preflight.selected.name,
  });
  globals.tabbit = browser;
  return browser;
}

export async function prepareTabbitRuntimePreflight({
  variantName,
  checkPreflight = checkTabbitConnectionPreflight,
  installNativeHostManifest = installManifest,
  promptForExtensionSetup = promptForCodexExtensionSetup,
} = {}) {
  const preflight = await checkPreflight({ variantName });
  if (!preflight.extension.enabled) {
    const prompt = await promptForExtensionSetup({ preflight });
    throw new Error(prompt.message);
  }

  await installNativeHostManifest({ variantName: preflight.selected.name });
  return preflight;
}

export async function connectSelectedTabbitBrowser({
  globals = globalThis,
  setupBrowserRuntime,
  variantName,
  selectBrowser = selectTabbitBrowser,
  openApp = openTabbitWindow,
  retryDelayMs = 2000,
  maxSelectionAttempts = 5,
  wait = delay,
} = {}) {
  if (typeof setupBrowserRuntime !== "function") {
    throw new TypeError("A browser runtime setup function is required.");
  }
  if (!Number.isInteger(maxSelectionAttempts) || maxSelectionAttempts < 1) {
    throw new TypeError("maxSelectionAttempts must be a positive integer.");
  }

  for (let attempt = 1; attempt <= maxSelectionAttempts; attempt += 1) {
    await setupBrowserRuntime({ globals });
    try {
      return await selectBrowser(globals.agent, { variantName });
    } catch (error) {
      if (!isRetryableTabbitSelectionError(error) || attempt === maxSelectionAttempts) {
        throw error;
      }
    }

    if (attempt === 1) {
      await openApp({ variantName, url: null, bringToFront: true }).catch(() => {});
    }
    await wait(retryDelayMs);
  }

  throw new Error("Tabbit backend selection exhausted its retry attempts.");
}

export async function checkTabbitConnectionPreflight({
  variantName,
  checkExtension = checkExtensionInstalled,
  selectVariant = selectTabbitVariant,
} = {}) {
  const { selected, variants } = await selectVariant({ variantName });

  return {
    selected,
    variants,
    installUrl: CODEX_EXTENSION_INSTALL_URL,
    extensionsUrl: "tabbit://extensions",
    extension: await checkExtension({ variantName: selected.name }),
  };
}

export async function promptForCodexExtensionSetup({ preflight, openApp = openTabbitWindow } = {}) {
  const state = preflight ?? await checkTabbitConnectionPreflight();
  const url = state.extension.installed ? state.extensionsUrl : state.installUrl;
  await openApp({ url, variantName: state.selected.name });

  const action = state.extension.installed
    ? "Enable the official Codex Chrome Extension on the Tabbit extensions page"
    : "Install the official Codex Chrome Extension from the page opened in Tabbit";
  return {
    url,
    message:
      `${action} for ${state.selected.name}, then retry @tabbit. ` +
      "The Tabbit plugin cannot continue until the extension is installed and enabled.",
  };
}

export async function selectTabbitBrowser(
  agent,
  {
    variantName,
    selectVariant = selectTabbitVariant,
    enrichBackends = enrichTabbitBackends,
    enrichOptions = {},
  } = {},
) {
  const { selected, variants } = await selectVariant({ variantName });

  const browsers = await enrichBackends(await agent.browsers.list(), {
    ...enrichOptions,
    selected,
    variants,
  });
  const tabbitBrowsers = browsers.filter((browser) => isTabbitBackend(browser, selected));
  if (tabbitBrowsers.length === 0) {
    throw new NoMatchingTabbitBackendError({ selected, browsers });
  }
  if (tabbitBrowsers.length > 1) {
    throw new Error(`More than one Codex extension backend matched ${selected.name}; refusing to choose a browser.`);
  }

  const backendId = browserBackendId(tabbitBrowsers[0]);
  try {
    return await agent.browsers.get(backendId);
  } catch (error) {
    if (!isBackendDisconnectedError(error)) throw error;
    throw new TabbitBackendDisconnectedError({ backendId, cause: error });
  }
}

export async function diagnoseTabbitBackends(agent, { variantName } = {}) {
  const { selected, variants } = await selectTabbitVariant({ variantName });
  const browsers = await enrichTabbitBackends(await agent.browsers.list(), { selected, variants });
  return {
    selected,
    variants,
    extensionBackends: browsers.filter((browser) => browser?.type === "extension").map((browser) => ({
      id: browser.id ?? browser.browserId ?? null,
      name: browser.name ?? browser.clientInfo?.name ?? null,
      type: browser.type ?? browser.clientInfo?.type ?? null,
      metadata: browser.metadata ?? browser.clientInfo?.metadata ?? {},
      matchesSelectedTabbit: selected ? isTabbitBackend(browser, selected) : false,
    })),
    inAppBrowserBackends: browsers.filter((browser) => browser?.type === "iab").length,
  };
}

export async function enrichTabbitBackends(
  browsers,
  {
    selected,
    variants = [],
    candidateForVariant = tabbitExtensionInstanceCandidate,
    foreignExtensionInstanceIds = chromeExtensionInstanceIds,
  } = {},
) {
  if (!selected) return browsers;
  const candidateVariants = [selected, ...variants].filter(
    (variant, index, all) => variant && all.findIndex((candidate) => candidate.name === variant.name) === index,
  );
  const candidates = (await Promise.all(candidateVariants.map((variant) => candidateForVariant(variant)))).filter(Boolean);
  if (candidates.length === 0) return browsers;
  const foreignInstanceIds = new Set(await foreignExtensionInstanceIds());

  return browsers.map((browser) => {
    const metadata = browser?.metadata ?? browser?.clientInfo?.metadata ?? {};
    const extensionId = metadata.extensionId ?? metadata.extension_id;
    const instanceId = metadata.extensionInstanceId;
    if (extensionId !== CODEX_EXTENSION_ID || typeof instanceId !== "string") return browser;

    const matchingCandidates = candidates.filter((candidate) => instanceId === candidate.extensionInstanceId);
    if (matchingCandidates.length > 1 || (matchingCandidates.length === 1 && foreignInstanceIds.has(instanceId))) {
      throw new AmbiguousTabbitBackendIdentityError({
        extensionInstanceId: instanceId,
        variants: matchingCandidates.map((candidate) => candidate.variant.name),
      });
    }
    if (matchingCandidates.length === 0) return browser;
    const candidate = matchingCandidates[0];

    const enrichedMetadata = {
      ...metadata,
      appName: candidate.variant.name,
      browserName: candidate.variant.name,
      profilePath: candidate.profilePath,
      userDataRoot: candidate.variant.profileRoot,
    };
    return {
      ...browser,
      [VERIFIED_TABBIT_BACKEND]: {
        extensionInstanceId: instanceId,
        profilePath: candidate.profilePath,
        userDataRoot: candidate.variant.profileRoot,
        variantName: candidate.variant.name,
      },
      name: candidate.variant.name,
      metadata: enrichedMetadata,
      clientInfo: browser.clientInfo
        ? {
            ...browser.clientInfo,
            name: candidate.variant.name,
            metadata: enrichedMetadata,
          }
        : browser.clientInfo,
    };
  });
}

export class NoMatchingTabbitBackendError extends Error {
  constructor({ selected, browsers }) {
    super(noMatchingBackendMessage({ selected, browsers }));
    this.name = "NoMatchingTabbitBackendError";
    this.selected = selected;
  }
}

export class AmbiguousTabbitBackendIdentityError extends Error {
  constructor({ extensionInstanceId, variants = [] }) {
    const variantNames = variants.length > 0 ? ` (${variants.join(", ")})` : "";
    super(
      `The Codex extension instance identity is shared by Chrome or multiple Tabbit variants${variantNames}; ` +
      "refusing to choose a browser.",
    );
    this.name = "AmbiguousTabbitBackendIdentityError";
    this.extensionInstanceId = extensionInstanceId;
    this.variants = variants;
  }
}

export class TabbitBackendDisconnectedError extends Error {
  constructor({ backendId, cause }) {
    super("The selected Tabbit extension backend disconnected during selection.", { cause });
    this.name = "TabbitBackendDisconnectedError";
    this.backendId = backendId;
  }
}

async function tabbitExtensionInstanceCandidate(selected) {
  const profilePath = tabbitProfilePath(selected);
  const extensionInstanceId = await readExtensionInstanceId(profilePath).catch(() => null);
  if (!extensionInstanceId) return null;
  return { extensionInstanceId, profilePath, variant: selected };
}

async function chromeExtensionInstanceIds() {
  const userDataRoot = chromeUserDataRoot();
  if (!userDataRoot || !fs.existsSync(userDataRoot)) return [];

  const profilePaths = [userDataRoot];
  for (const entry of fs.readdirSync(userDataRoot, { withFileTypes: true })) {
    if (entry.isDirectory() || entry.isSymbolicLink()) {
      profilePaths.push(path.join(userDataRoot, entry.name));
    }
  }

  const instanceIds = await Promise.all(
    profilePaths
      .filter((profilePath) => fs.existsSync(path.join(profilePath, "Local Extension Settings", CODEX_EXTENSION_ID)))
      .map((profilePath) => readExtensionInstanceId(profilePath)),
  );
  return [...new Set(instanceIds.filter((instanceId) => typeof instanceId === "string" && instanceId.length > 0))];
}

function chromeUserDataRoot() {
  if (os.platform() === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", "Google", "Chrome");
  }
  if (os.platform() === "win32") {
    const localAppData = globalThis.process?.env?.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "Google", "Chrome", "User Data");
  }
  return null;
}

async function readExtensionInstanceId(profilePath) {
  const dbPath = path.join(profilePath, "Local Extension Settings", CODEX_EXTENSION_ID);
  if (!fs.existsSync(dbPath)) return null;

  const chromeRoot = resolveChromePluginRoot();
  const classicLevelPath = path.join(chromeRoot, "scripts", "node_modules", "classic-level.mjs");
  if (!fs.existsSync(classicLevelPath)) return null;

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "tabbit-codex-extension-"));
  try {
    await cp(dbPath, tempRoot, { recursive: true });
    await rm(path.join(tempRoot, "LOCK"), { force: true });
    const { ClassicLevel } = await import(classicLevelPath);
    const db = new ClassicLevel(tempRoot, {
      createIfMissing: false,
      keyEncoding: "utf8",
      valueEncoding: "utf8",
    });
    try {
      await db.open();
      const raw = await db.get("extensionInstanceId").catch(() => null);
      if (typeof raw !== "string") return null;
      const parsed = JSON.parse(raw);
      return typeof parsed === "string" && parsed.length > 0 ? parsed : null;
    } finally {
      await db.close().catch(() => {});
    }
  } finally {
    await rm(tempRoot, { force: true, recursive: true });
  }
}

export function isTabbitBackend(browser, selected) {
  const metadata = browser?.metadata ?? browser?.clientInfo?.metadata ?? {};
  const type = browser?.type ?? browser?.clientInfo?.type;
  const extensionId = metadata.extensionId ?? metadata.extension_id;
  const verified = browser?.[VERIFIED_TABBIT_BACKEND];
  return (
    type === "extension" &&
    extensionId === CODEX_EXTENSION_ID &&
    verified?.variantName === selected.name &&
    verified?.userDataRoot === selected.profileRoot &&
    verified?.profilePath === tabbitProfilePath(selected) &&
    metadata.userDataRoot === selected.profileRoot &&
    metadata.profilePath === tabbitProfilePath(selected)
  );
}

function noMatchingBackendMessage({ selected, browsers }) {
  const extensionBackends = browsers.filter((browser) => browser?.type === "extension");
  const visibleBackends = extensionBackends.map((browser) => {
    const metadata = browser?.metadata ?? browser?.clientInfo?.metadata ?? {};
    return {
      name: browser?.name ?? browser?.clientInfo?.name ?? null,
      type: browser?.type ?? browser?.clientInfo?.type ?? null,
      metadataKeys: Object.keys(metadata).sort(),
      profileName: metadata.profileName ?? null,
      appName: metadata.appName ?? null,
      browserName: metadata.browserName ?? null,
      host: metadata.host ?? null,
      profilePath: metadata.profilePath ?? null,
      userDataRoot: metadata.userDataRoot ?? null,
    };
  });
  const otherTabbitVariants = [
    ...new Set(
      visibleBackends
        .map((browser) => browser.appName ?? browser.browserName)
        .filter((name) => typeof name === "string" && name !== selected.name),
    ),
  ];
  const variantMismatch = otherTabbitVariants.length > 0
    ? ` Live Tabbit backends were identified for ${otherTabbitVariants.join(", ")}, but not ${selected.name}.`
    : "";
  return (
    `No identifiable Tabbit extension backend was found for ${selected.name}. ` +
    `The Codex extension may be installed and enabled, but the exposed extension backend metadata ` +
    `does not identify the detected Tabbit installation.${variantMismatch} ` +
    `Extension backends: ${JSON.stringify(visibleBackends)}. ` +
    "Do not use the in-app browser, Chrome, web search, or another browser surface as a substitute."
  );
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isRetryableTabbitSelectionError(error) {
  return error instanceof NoMatchingTabbitBackendError || error instanceof TabbitBackendDisconnectedError;
}

function isBackendDisconnectedError(error) {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return (
    /Browser is not available:/i.test(message) ||
    /browser[^\n]*(?:disconnected|not available)/i.test(message) ||
    /(?:transport|connection|pipe)[^\n]*(?:closed|disconnected)/i.test(message)
  );
}

function browserBackendId(browser) {
  const id = browser?.browserId ?? browser?.id;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error("Selected Tabbit extension backend did not include a browser id.");
  }
  return id;
}

function resolveChromePluginRoot() {
  const envRoot = globalThis.process?.env?.CODEX_CHROME_PLUGIN_ROOT;
  if (envRoot && isChromePluginRoot(envRoot)) return path.resolve(envRoot);

  const base = path.join(os.homedir(), ".codex", "plugins", "cache", "openai-bundled", "chrome");
  const latest = path.join(base, "latest");
  if (isChromePluginRoot(latest)) return latest;

  const versions = fs.existsSync(base)
    ? fs.readdirSync(base, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name)
    : [];
  versions.sort();
  const version = versions.reverse().find((candidate) => isChromePluginRoot(path.join(base, candidate)));
  if (version) return path.join(base, version);

  throw new Error("Could not find the official Chrome plugin runtime.");
}

function isChromePluginRoot(root) {
  return fs.existsSync(path.join(root, "scripts", "browser-client.mjs"));
}
