import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  findWindowsApp,
  MultipleTabbitVariantsError,
  readPreferredTabbitVariantName,
  selectTabbitVariant,
  tabbitPreferencePath,
  writePreferredTabbitVariantName,
} from "./settings.mjs";
import { TABBIT_PRODUCTS } from "./constants.mjs";

const TABBIT = { name: "Tabbit Browser", available: true, appPath: "/Applications/Tabbit Browser.app", profileRoot: "/tmp/tabbit" };
const TABBIT_DEV = { name: "TabbitDev Browser", available: true, appPath: "/Applications/TabbitDev Browser.app", profileRoot: "/tmp/tabbit-dev" };

test("selectTabbitVariant picks the only installed variant automatically", async () => {
  const { selected } = await selectTabbitVariant({
    variants: [TABBIT],
    readPreference: () => null,
  });
  assert.equal(selected.name, "Tabbit Browser");
});

test("selectTabbitVariant requires a user choice when several variants are installed", async () => {
  await assert.rejects(
    selectTabbitVariant({
      variants: [TABBIT, TABBIT_DEV],
      readPreference: () => null,
    }),
    (error) =>
      error instanceof MultipleTabbitVariantsError &&
      error.variants.length === 2 &&
      /Tabbit Browser, TabbitDev Browser/.test(error.message) &&
      /ask the user which app to use/i.test(error.message),
  );
});

test("selectTabbitVariant honors an explicit variant name without asking", async () => {
  const writes = [];
  const { selected, variants } = await selectTabbitVariant({
    variants: [TABBIT, TABBIT_DEV],
    variantName: "TabbitDev Browser",
    writePreference: (variantName) => writes.push(variantName),
  });
  assert.equal(selected.name, "TabbitDev Browser");
  assert.equal(variants.length, 2);
  assert.deepEqual(writes, ["TabbitDev Browser"]);
});

test("selectTabbitVariant reuses a remembered variant when several are installed", async () => {
  const { selected } = await selectTabbitVariant({
    variants: [TABBIT, TABBIT_DEV],
    readPreference: () => "TabbitDev Browser",
  });
  assert.equal(selected.name, "TabbitDev Browser");
});

test("selectTabbitVariant asks again when the remembered variant is no longer installed", async () => {
  await assert.rejects(
    selectTabbitVariant({
      variants: [TABBIT, TABBIT_DEV],
      readPreference: () => "Tabbit",
    }),
    (error) =>
      error instanceof MultipleTabbitVariantsError &&
      error.variants.length === 2 &&
      /Ask the user which app to use/.test(error.message),
  );
});

test("preferred Tabbit variant persists under Codex home", async () => {
  const codexHome = await mkdtemp(path.join(os.tmpdir(), "tabbit-preference-"));
  try {
    const preferencePath = tabbitPreferencePath({ codexHome });
    assert.equal(readPreferredTabbitVariantName({ preferencePath }), null);
    assert.equal(writePreferredTabbitVariantName("TabbitDev Browser", { preferencePath }), true);
    assert.equal(readPreferredTabbitVariantName({ preferencePath }), "TabbitDev Browser");
  } finally {
    await rm(codexHome, { recursive: true, force: true });
  }
});

test("selectTabbitVariant rejects missing installations", async () => {
  await assert.rejects(selectTabbitVariant({ variants: [] }), /No Tabbit variant was found/);
  await assert.rejects(
    selectTabbitVariant({ variants: [TABBIT], variantName: "TabbitDev Browser" }),
    /Tabbit installation is not available: TabbitDev Browser/,
  );
});

test("findWindowsApp detects every current variant using the shared executable name", () => {
  const programFiles = String.raw`C:\Program Files`;

  for (const product of TABBIT_PRODUCTS) {
    const expectedPath = path.win32.join(
      programFiles,
      product.windowsProductDir,
      "Application",
      "Tabbit Browser.exe",
    );
    const app = findWindowsApp(product, {
      roots: [programFiles],
      existsSync: (candidate) => candidate === expectedPath,
      runCommand: () => null,
    });

    assert.deepEqual(app, { name: product.name, path: expectedPath });
  }
});

test("findWindowsApp falls back to a legacy mode-specific executable", () => {
  const product = TABBIT_PRODUCTS.find((candidate) => candidate.name === "Tabbit");
  const programFiles = String.raw`C:\Program Files`;
  const expectedPath = path.win32.join(
    programFiles,
    product.windowsProductDir,
    "Application",
    "Tabbit.exe",
  );

  const app = findWindowsApp(product, {
    roots: [programFiles],
    existsSync: (candidate) => candidate === expectedPath,
    runCommand: () => null,
  });

  assert.deepEqual(app, { name: product.name, path: expectedPath });
});

test("findWindowsApp preserves a Unicode custom location from one UTF-8 registry query", () => {
  const product = TABBIT_PRODUCTS.find((candidate) => candidate.name === "TabbitDev");
  const installLocation = String.raw`D:\用户数据\塔比特\Application`;
  const expectedPath = path.win32.join(installLocation, "Tabbit Browser.exe");
  const commands = [];

  const app = findWindowsApp(product, {
    roots: [],
    existsSync: (candidate) => candidate === expectedPath,
    runCommand: (args) => {
      commands.push(args);
      return JSON.stringify([installLocation]);
    },
  });

  assert.deepEqual(app, { name: product.name, path: expectedPath });
  assert.equal(commands.length, 1);
  const [command, ...args] = commands[0];
  assert.equal(command, "powershell.exe");
  assert.deepEqual(args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-Command"]);

  const script = args[3];
  assert.match(script, /OutputEncoding.*UTF8/);
  assert.match(
    script,
    /OpenSubKey\('Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TabbitDev'\)/,
  );
  assert.match(script, /'CurrentUser', 'LocalMachine'/);
  assert.match(script, /'Registry32', 'Registry64'/);
  assert.ok(script.indexOf("$hive in") < script.indexOf("$view in"));
  assert.match(script, /GetValue\('InstallLocation'\)/);
  assert.match(script, /ConvertTo-Json -Compress/);
});
