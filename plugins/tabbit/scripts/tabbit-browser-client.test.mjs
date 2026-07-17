import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CODEX_EXTENSION_ID } from "./constants.mjs";
import { commandForApp } from "./open-tabbit-window.js";
import { MultipleTabbitVariantsError } from "./settings.mjs";
import {
  AmbiguousTabbitBackendIdentityError,
  checkTabbitConnectionPreflight,
  connectSelectedTabbitBrowser,
  enrichTabbitBackends,
  isTabbitBackend,
  NoMatchingTabbitBackendError,
  prepareTabbitRuntimePreflight,
  promptForCodexExtensionSetup,
  selectTabbitBrowser,
  setupTabbitRuntime,
  TabbitBackendDisconnectedError,
} from "./tabbit-browser-client.mjs";

test("setupTabbitRuntime clears a stale binding when preflight fails", async () => {
  const staleBrowser = { name: "Tabbit Browser" };
  const globals = { tabbit: staleBrowser };
  const expectedError = new Error("preflight failed");

  await assert.rejects(
    setupTabbitRuntime({
      globals,
      variantName: "TabbitDev",
      preparePreflight: async () => {
        throw expectedError;
      },
    }),
    (error) => error === expectedError,
  );

  assert.equal(Object.hasOwn(globals, "tabbit"), false);
});

test("setupTabbitRuntime clears a stale binding when connection fails", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tabbit-browser-runtime-"));
  const scriptsDirectory = path.join(directory, "scripts");
  await mkdir(scriptsDirectory);
  await writeFile(
    path.join(scriptsDirectory, "browser-client.mjs"),
    "export async function setupBrowserRuntime() {}\n",
    "utf8",
  );

  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const staleBrowser = { name: "Tabbit Browser" };
  const globals = { tabbit: staleBrowser };
  const expectedError = new Error("connection failed");

  try {
    await assert.rejects(
      setupTabbitRuntime({
        globals,
        chromePluginRoot: directory,
        variantName: selected.name,
        preparePreflight: async () => ({ selected, variants: [selected] }),
        connectBrowser: async () => {
          throw expectedError;
        },
      }),
      (error) => error === expectedError,
    );

    assert.equal(Object.hasOwn(globals, "tabbit"), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("commandForApp can launch an app without opening a URL", () => {
  const app = { path: "/Applications/TabbitDev.app" };

  assert.deepEqual(commandForApp(app, null, { platform: "darwin" }), [
    "open",
    "-a",
    app.path,
  ]);
  assert.deepEqual(commandForApp(app, null, { platform: "win32" }), [app.path]);
  assert.deepEqual(commandForApp(app, "https://wen-ware.com", { platform: "linux" }), [
    app.path,
    "https://wen-ware.com",
  ]);
});

test("enrichTabbitBackends identifies a backend for another known Tabbit variant", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const production = { name: "Tabbit Browser", profileRoot: "/profiles/production" };
  const browsers = [{
    id: "production-backend",
    name: "Chrome",
    type: "extension",
    metadata: {
      extensionId: CODEX_EXTENSION_ID,
      extensionInstanceId: "production-instance",
    },
  }];

  const [enriched] = await enrichTabbitBackends(browsers, {
    selected,
    variants: [production, selected],
    candidateForVariant: async (variant) => ({
      extensionInstanceId: variant === production ? "production-instance" : "dev-instance",
      profilePath: `${variant.profileRoot}/Default`,
      variant,
    }),
    foreignExtensionInstanceIds: async () => [],
  });

  assert.equal(enriched.name, production.name);
  assert.equal(enriched.metadata.appName, production.name);
  assert.equal(enriched.metadata.userDataRoot, production.profileRoot);
  assert.equal(enriched.metadata.profilePath, `${production.profileRoot}/Default`);
});

test("backend paths without verified instance ownership are not eligible", () => {
  const selected = { name: "TabbitDev", profileRoot: path.join(path.parse(process.cwd()).root, "profiles", "dev") };

  assert.equal(isTabbitBackend({
    type: "extension",
    metadata: {
      extensionId: CODEX_EXTENSION_ID,
      profilePath: path.join(selected.profileRoot, "Default"),
      userDataRoot: selected.profileRoot,
    },
  }, selected), false);
});

test("enrichTabbitBackends rejects an instance id shared by Chrome and Tabbit", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const chromeBackend = {
    id: "chrome-backend",
    name: "Chrome",
    type: "extension",
    metadata: {
      extensionId: CODEX_EXTENSION_ID,
      extensionInstanceId: "shared-instance",
    },
  };

  await assert.rejects(
    enrichTabbitBackends([chromeBackend], {
      selected,
      variants: [selected],
      candidateForVariant: async (variant) => ({
        extensionInstanceId: "shared-instance",
        profilePath: `${variant.profileRoot}/Default`,
        variant,
      }),
      foreignExtensionInstanceIds: async () => ["shared-instance"],
    }),
    (error) =>
      error instanceof AmbiguousTabbitBackendIdentityError &&
      error.extensionInstanceId === "shared-instance",
  );
});

test("selectTabbitBrowser chooses the requested Tabbit backend while Chrome is active", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const backends = [
    {
      id: "chrome-backend",
      name: "Chrome",
      type: "extension",
      metadata: {
        extensionId: CODEX_EXTENSION_ID,
        extensionInstanceId: "chrome-instance",
      },
    },
    {
      id: "tabbit-backend",
      name: "Chrome",
      type: "extension",
      metadata: {
        extensionId: CODEX_EXTENSION_ID,
        extensionInstanceId: "tabbit-instance",
      },
    },
  ];
  const getCalls = [];
  const expectedBrowser = { name: selected.name };

  const browser = await selectTabbitBrowser({
    browsers: {
      list: async () => backends,
      get: async (backendId) => {
        getCalls.push(backendId);
        return expectedBrowser;
      },
    },
  }, {
    variantName: selected.name,
    selectVariant: async () => ({ selected, variants: [selected] }),
    enrichOptions: {
      candidateForVariant: async (variant) => ({
        extensionInstanceId: "tabbit-instance",
        profilePath: `${variant.profileRoot}/Default`,
        variant,
      }),
      foreignExtensionInstanceIds: async () => ["chrome-instance"],
    },
  });

  assert.equal(browser, expectedBrowser);
  assert.deepEqual(getCalls, ["tabbit-backend"]);
});

test("selectTabbitBrowser converts a list-to-get disconnection into a retryable error", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const backend = {
    id: "tabbit-backend",
    name: selected.name,
    type: "extension",
    metadata: {
      extensionId: CODEX_EXTENSION_ID,
      extensionInstanceId: "tabbit-instance",
    },
  };

  await assert.rejects(
    selectTabbitBrowser({
      browsers: {
        list: async () => [backend],
        get: async () => {
          throw new Error("Browser is not available: tabbit-backend");
        },
      },
    }, {
      variantName: selected.name,
      selectVariant: async () => ({ selected, variants: [selected] }),
      enrichOptions: {
        candidateForVariant: async (variant) => ({
          extensionInstanceId: "tabbit-instance",
          profilePath: `${variant.profileRoot}/Default`,
          variant,
        }),
        foreignExtensionInstanceIds: async () => [],
      },
    }),
    (error) =>
      error instanceof TabbitBackendDisconnectedError &&
      error.backendId === backend.id,
  );
});

test("preflight asks for a Tabbit variant before checking the extension", async () => {
  const variants = [
    { name: "Tabbit Browser", profileRoot: "/profiles/stable" },
    { name: "TabbitDev Browser", profileRoot: "/profiles/dev" },
  ];
  let extensionChecked = false;

  await assert.rejects(
    checkTabbitConnectionPreflight({
      selectVariant: async () => {
        throw new MultipleTabbitVariantsError(variants);
      },
      checkExtension: async () => {
        extensionChecked = true;
        return { installed: true, enabled: true, profiles: [] };
      },
    }),
    (error) => error instanceof MultipleTabbitVariantsError,
  );

  assert.equal(extensionChecked, false);
});

test("preflight checks the Codex extension for the selected Tabbit variant", async () => {
  const selected = { name: "TabbitDev Browser", profileRoot: "/profiles/dev" };
  const calls = [];

  const preflight = await checkTabbitConnectionPreflight({
    variantName: selected.name,
    selectVariant: async (options) => {
      calls.push(["select", options.variantName]);
      return { selected, variants: [{ name: "Tabbit Browser" }, selected] };
    },
    checkExtension: async (options) => {
      calls.push(["extension", options.variantName]);
      return { installed: false, enabled: false, profiles: [] };
    },
  });

  assert.equal(preflight.selected, selected);
  assert.equal(preflight.extension.installed, false);
  assert.deepEqual(calls, [
    ["select", selected.name],
    ["extension", selected.name],
  ]);
});

test("prepare preflight guides extension installation before syncing the manifest", async () => {
  const selected = { name: "TabbitDev Browser", profileRoot: "/profiles/dev" };
  const calls = [];

  await assert.rejects(
    prepareTabbitRuntimePreflight({
      variantName: selected.name,
      checkPreflight: async (options) => {
        calls.push(["preflight", options.variantName]);
        return {
          selected,
          variants: [selected],
          installUrl: "https://example.test/install",
          extensionsUrl: "tabbit://extensions",
          extension: { installed: false, enabled: false, profiles: [] },
        };
      },
      promptForExtensionSetup: async ({ preflight }) => {
        calls.push(["prompt", preflight.selected.name]);
        return { message: "Install the Codex extension, then retry @tabbit." };
      },
      installNativeHostManifest: async () => {
        calls.push(["install"]);
      },
    }),
    /Install the Codex extension/,
  );

  assert.deepEqual(calls, [
    ["preflight", selected.name],
    ["prompt", selected.name],
  ]);
});

test("prepare preflight syncs the manifest after the selected extension is enabled", async () => {
  const selected = { name: "TabbitDev Browser", profileRoot: "/profiles/dev" };
  const expectedPreflight = {
    selected,
    variants: [selected],
    installUrl: "https://example.test/install",
    extensionsUrl: "tabbit://extensions",
    extension: { installed: true, enabled: true, profiles: [] },
  };
  const calls = [];

  const preflight = await prepareTabbitRuntimePreflight({
    variantName: selected.name,
    checkPreflight: async (options) => {
      calls.push(["preflight", options.variantName]);
      return expectedPreflight;
    },
    promptForExtensionSetup: async () => {
      calls.push(["prompt"]);
    },
    installNativeHostManifest: async (options) => {
      calls.push(["install", options.variantName]);
    },
  });

  assert.equal(preflight, expectedPreflight);
  assert.deepEqual(calls, [
    ["preflight", selected.name],
    ["install", selected.name],
  ]);
});

test("extension setup prompt opens install or enable guidance in the selected Tabbit app", async () => {
  const selected = { name: "TabbitDev Browser", profileRoot: "/profiles/dev" };
  const calls = [];

  const installPrompt = await promptForCodexExtensionSetup({
    preflight: {
      selected,
      installUrl: "https://example.test/install",
      extensionsUrl: "tabbit://extensions",
      extension: { installed: false, enabled: false, profiles: [] },
    },
    openApp: async (options) => calls.push(options),
  });
  const enablePrompt = await promptForCodexExtensionSetup({
    preflight: {
      selected,
      installUrl: "https://example.test/install",
      extensionsUrl: "tabbit://extensions",
      extension: { installed: true, enabled: false, profiles: [] },
    },
    openApp: async (options) => calls.push(options),
  });

  assert.match(installPrompt.message, /Install the official Codex Chrome Extension/);
  assert.match(enablePrompt.message, /Enable the official Codex Chrome Extension/);
  assert.deepEqual(calls, [
    { url: "https://example.test/install", variantName: selected.name },
    { url: "tabbit://extensions", variantName: selected.name },
  ]);
});

test("connectSelectedTabbitBrowser opens the selected app and retries one mismatch", async () => {
  const globals = {};
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const setupCalls = [];
  const selectCalls = [];
  const openCalls = [];
  const waits = [];
  const expectedBrowser = { name: "TabbitDev" };

  const result = await connectSelectedTabbitBrowser({
    globals,
    variantName: selected.name,
    setupBrowserRuntime: async ({ globals: runtimeGlobals }) => {
      setupCalls.push(runtimeGlobals);
      runtimeGlobals.agent = { generation: setupCalls.length };
    },
    selectBrowser: async (agent, options) => {
      selectCalls.push({ agent, options });
      if (selectCalls.length === 1) {
        throw new NoMatchingTabbitBackendError({ selected, browsers: [] });
      }
      return expectedBrowser;
    },
    openApp: async (options) => openCalls.push(options),
    retryDelayMs: 17,
    wait: async (milliseconds) => waits.push(milliseconds),
  });

  assert.equal(result, expectedBrowser);
  assert.equal(setupCalls.length, 2);
  assert.equal(selectCalls.length, 2);
  assert.deepEqual(openCalls, [{ variantName: selected.name, url: null, bringToFront: true }]);
  assert.deepEqual(waits, [17]);
  assert.equal(selectCalls[1].agent.generation, 2);
});

test("connectSelectedTabbitBrowser polls until a cold backend becomes available", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const waits = [];
  let setupCount = 0;
  let selectCount = 0;

  const result = await connectSelectedTabbitBrowser({
    globals: {},
    variantName: selected.name,
    setupBrowserRuntime: async ({ globals }) => {
      setupCount += 1;
      globals.agent = { generation: setupCount };
    },
    selectBrowser: async () => {
      selectCount += 1;
      if (selectCount < 3) {
        throw new NoMatchingTabbitBackendError({ selected, browsers: [] });
      }
      return { name: selected.name };
    },
    openApp: async () => {},
    retryDelayMs: 17,
    maxSelectionAttempts: 4,
    wait: async (milliseconds) => waits.push(milliseconds),
  });

  assert.equal(result.name, selected.name);
  assert.equal(setupCount, 3);
  assert.deepEqual(waits, [17, 17]);
});

test("connectSelectedTabbitBrowser stops at the configured retry budget", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  const waits = [];
  let setupCount = 0;
  let openCount = 0;

  await assert.rejects(
    connectSelectedTabbitBrowser({
      globals: {},
      variantName: selected.name,
      setupBrowserRuntime: async ({ globals }) => {
        setupCount += 1;
        globals.agent = {};
      },
      selectBrowser: async () => {
        throw new NoMatchingTabbitBackendError({ selected, browsers: [] });
      },
      openApp: async () => {
        openCount += 1;
      },
      retryDelayMs: 17,
      maxSelectionAttempts: 3,
      wait: async (milliseconds) => waits.push(milliseconds),
    }),
    (error) => error instanceof NoMatchingTabbitBackendError,
  );

  assert.equal(setupCount, 3);
  assert.equal(openCount, 1);
  assert.deepEqual(waits, [17, 17]);
});

test("connectSelectedTabbitBrowser retries a list-to-get backend disconnection", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  let setupCount = 0;
  let selectCount = 0;

  const result = await connectSelectedTabbitBrowser({
    globals: {},
    variantName: selected.name,
    setupBrowserRuntime: async ({ globals }) => {
      setupCount += 1;
      globals.agent = { generation: setupCount };
    },
    selectBrowser: async () => {
      selectCount += 1;
      if (selectCount === 1) {
        throw new TabbitBackendDisconnectedError({
          backendId: "stale-backend",
          cause: new Error("Browser is not available: stale-backend"),
        });
      }
      return { name: selected.name };
    },
    openApp: async () => {},
    wait: async () => {},
  });

  assert.equal(result.name, selected.name);
  assert.equal(setupCount, 2);
  assert.equal(selectCount, 2);
});

test("connectSelectedTabbitBrowser does not retry unrelated errors", async () => {
  let opened = false;

  await assert.rejects(
    connectSelectedTabbitBrowser({
      globals: {},
      variantName: "TabbitDev",
      setupBrowserRuntime: async ({ globals }) => {
        globals.agent = {};
      },
      selectBrowser: async () => {
        throw new Error("browser runtime failed");
      },
      openApp: async () => {
        opened = true;
      },
    }),
    /browser runtime failed/,
  );

  assert.equal(opened, false);
});

test("connectSelectedTabbitBrowser still retries when app activation is denied", async () => {
  const selected = { name: "TabbitDev", profileRoot: "/profiles/dev" };
  let setupCount = 0;
  let selectCount = 0;

  const result = await connectSelectedTabbitBrowser({
    globals: {},
    variantName: selected.name,
    setupBrowserRuntime: async ({ globals }) => {
      setupCount += 1;
      globals.agent = {};
    },
    selectBrowser: async () => {
      selectCount += 1;
      if (selectCount === 1) throw new NoMatchingTabbitBackendError({ selected, browsers: [] });
      return { name: selected.name };
    },
    openApp: async () => {
      throw new Error("activation denied");
    },
    wait: async () => {},
  });

  assert.equal(result.name, selected.name);
  assert.equal(setupCount, 2);
});
