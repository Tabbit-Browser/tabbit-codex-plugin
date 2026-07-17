import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { checkExtensionInstalled } from "./check-extension-installed.js";
import { CODEX_EXTENSION_ID } from "./constants.mjs";

async function createProfile(t) {
  const userDataRoot = await mkdtemp(path.join(os.tmpdir(), "tabbit-extension-status-"));
  const profilePath = path.join(userDataRoot, "Default");
  await mkdir(profilePath, { recursive: true });
  t.after(() => rm(userDataRoot, { recursive: true, force: true }));

  return {
    userDataRoot,
    profilePath,
    async writePreferences(fileName, settings) {
      await writeFile(
        path.join(profilePath, fileName),
        `${JSON.stringify({ extensions: { settings } }, null, 2)}\n`,
        "utf8",
      );
    },
    async createPackedRoot() {
      await mkdir(path.join(profilePath, "Extensions", CODEX_EXTENSION_ID), { recursive: true });
    },
    async createPackedVersion(version = "1.0.0_0") {
      await mkdir(path.join(profilePath, "Extensions", CODEX_EXTENSION_ID, version), { recursive: true });
    },
    async createUnpackedExtension() {
      const unpackedPath = path.join(userDataRoot, "unpacked-codex-extension");
      await mkdir(unpackedPath, { recursive: true });
      return unpackedPath;
    },
    async inspect() {
      const previousRoot = process.env.CODEX_TABBIT_USER_DATA_DIR;
      process.env.CODEX_TABBIT_USER_DATA_DIR = userDataRoot;
      try {
        return await checkExtensionInstalled();
      } finally {
        if (previousRoot === undefined) delete process.env.CODEX_TABBIT_USER_DATA_DIR;
        else process.env.CODEX_TABBIT_USER_DATA_DIR = previousRoot;
      }
    },
  };
}

test("Secure Preferences is authoritative over stale Preferences state", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedVersion();
  await profile.writePreferences("Preferences", {
    [CODEX_EXTENSION_ID]: { state: 1, disable_reasons: [] },
  });
  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { state: 0, disable_reasons: [1] },
  });

  const result = await profile.inspect();

  assert.equal(result.installed, true);
  assert.equal(result.enabled, false);
  assert.equal(result.profiles[0].state, 0);
  assert.deepEqual(result.profiles[0].disableReasons, [1]);
});

test("a legacy state value disables a registered extension from Secure Preferences", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedVersion();
  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { state: 0 },
  });

  const result = await profile.inspect();

  assert.equal(result.installed, true);
  assert.equal(result.enabled, false);
});

test("an empty packed directory is not an installed extension", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedRoot();
  await profile.writePreferences("Preferences", {});

  const result = await profile.inspect();

  assert.equal(result.installed, false);
  assert.equal(result.enabled, false);
});

test("a stale packed version directory without registration is not installed", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedVersion("0.9.0_0");
  await profile.writePreferences("Preferences", {});
  await profile.writePreferences("Secure Preferences", {});

  const result = await profile.inspect();

  assert.equal(result.installed, false);
  assert.equal(result.enabled, false);
});

test("a registered packed extension requires a version directory", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedRoot();
  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { disable_reasons: [] },
  });

  const emptyResult = await profile.inspect();
  assert.equal(emptyResult.installed, false);
  assert.equal(emptyResult.enabled, false);

  await profile.createPackedVersion("2.1.0_0");
  const installedResult = await profile.inspect();
  assert.equal(installedResult.installed, true);
  assert.equal(installedResult.enabled, true);
});

test("a registered unpacked extension is installed when its path is a directory", async (t) => {
  const profile = await createProfile(t);
  const unpackedPath = await profile.createUnpackedExtension();
  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { path: unpackedPath, location: 4, disable_reasons: [] },
  });

  const result = await profile.inspect();

  assert.equal(result.installed, true);
  assert.equal(result.enabled, true);
});

test("array and numeric disable reasons are normalized by value", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedVersion();

  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { disable_reasons: [1, 16] },
  });
  const arrayResult = await profile.inspect();
  assert.equal(arrayResult.enabled, false);
  assert.deepEqual(arrayResult.profiles[0].disableReasons, [1, 16]);

  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { disable_reasons: 4 },
  });
  const numericResult = await profile.inspect();
  assert.equal(numericResult.enabled, false);
  assert.deepEqual(numericResult.profiles[0].disableReasons, [4]);

  await profile.writePreferences("Secure Preferences", {
    [CODEX_EXTENSION_ID]: { disable_reasons: 0 },
  });
  const enabledResult = await profile.inspect();
  assert.equal(enabledResult.enabled, true);
  assert.deepEqual(enabledResult.profiles[0].disableReasons, []);
});

test("Preferences is used when Secure Preferences does not exist", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedVersion();
  await profile.writePreferences("Preferences", {
    [CODEX_EXTENSION_ID]: { state: 1, disable_reasons: [] },
  });

  const result = await profile.inspect();

  assert.equal(result.installed, true);
  assert.equal(result.enabled, true);
});

test("Preferences registration is used when Secure Preferences lacks the extension", async (t) => {
  const profile = await createProfile(t);
  await profile.createPackedVersion();
  await profile.writePreferences("Preferences", {
    [CODEX_EXTENSION_ID]: { state: 1, disable_reasons: [] },
  });
  await profile.writePreferences("Secure Preferences", {});

  const result = await profile.inspect();

  assert.equal(result.installed, true);
  assert.equal(result.enabled, true);
});
