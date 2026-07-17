import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  BROWSER_SELECTION_WARNING,
  CODEX_ALLOWED_ORIGIN,
  CODEX_NATIVE_HOST_NAME,
} from "./constants.mjs";
import {
  CodexChromeSetupError,
  inspectCodexChromeSetup,
  inspectManifestSync,
  installManifest,
  nativeManifestPath,
  requireCodexChromeSetup,
  windowsChromeNativeMessagingManifestPath,
} from "./installManifest.mjs";

const REINSTALL_GUIDANCE = /reinstall the official Chrome plugin from the ChatGPT\/Codex plugin UI, then retry @tabbit/i;

test("browser selection warning explains the unresolved Chrome and Tabbit ambiguity", () => {
  assert.match(BROWSER_SELECTION_WARNING, /@chrome/);
  assert.match(BROWSER_SELECTION_WARNING, /Tabbit/);
  assert.match(BROWSER_SELECTION_WARNING, /may select/i);
  assert.match(BROWSER_SELECTION_WARNING, /Known limitation:/);
  assert.doesNotMatch(BROWSER_SELECTION_WARNING, /已知限制：/);
});

test("missing official Chrome manifest stops with supported reinstall guidance", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tabbit-codex-host-"));
  const sourcePath = path.join(directory, `${CODEX_NATIVE_HOST_NAME}.json`);

  try {
    const status = await inspectCodexChromeSetup({ sourcePath });
    assert.equal(status.ready, false);
    assert.match(status.problem, /Missing Codex Chrome native-host manifest/);

    await assert.rejects(
      requireCodexChromeSetup({ sourcePath }),
      (error) => error instanceof CodexChromeSetupError && REINSTALL_GUIDANCE.test(error.message),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("missing official native host executable stops with supported reinstall guidance", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tabbit-codex-host-"));
  const sourcePath = path.join(directory, `${CODEX_NATIVE_HOST_NAME}.json`);
  await writeFile(sourcePath, JSON.stringify({
    name: CODEX_NATIVE_HOST_NAME,
    type: "stdio",
    allowed_origins: [CODEX_ALLOWED_ORIGIN],
    path: path.join(directory, "missing-host"),
  }), "utf8");

  try {
    const status = await inspectCodexChromeSetup({ sourcePath });
    assert.equal(status.ready, false);
    assert.match(status.problem, /native-host executable does not exist/);

    await assert.rejects(
      requireCodexChromeSetup({ sourcePath }),
      (error) => error instanceof CodexChromeSetupError && REINSTALL_GUIDANCE.test(error.message),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("valid official Chrome manifest and host pass the setup check", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tabbit-codex-host-"));
  const sourcePath = path.join(directory, `${CODEX_NATIVE_HOST_NAME}.json`);
  const hostPath = path.join(directory, "host");
  await writeFile(hostPath, "host", "utf8");
  await writeFile(sourcePath, JSON.stringify({
    name: CODEX_NATIVE_HOST_NAME,
    type: "stdio",
    allowed_origins: [CODEX_ALLOWED_ORIGIN],
    path: hostPath,
  }), "utf8");

  try {
    const status = await inspectCodexChromeSetup({ sourcePath });
    assert.deepEqual(status, {
      ready: true,
      sourcePath,
      hostPath,
      problem: null,
    });

    const verified = await requireCodexChromeSetup({ sourcePath });
    assert.equal(verified.manifest.path, hostPath);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("windowsChromeNativeMessagingManifestPath queries the registry once via PowerShell in Chromium's fallback order", () => {
  const calls = [];
  const run = (args) => {
    calls.push(args);
    return "C:\\Users\\小明\\AppData\\Local\\Codex\\manifest.json";
  };

  const result = windowsChromeNativeMessagingManifestPath("com.openai.codexextension", { run });
  assert.equal(result, "C:\\Users\\小明\\AppData\\Local\\Codex\\manifest.json");
  assert.equal(calls.length, 1);

  const [command, ...args] = calls[0];
  assert.equal(command, "powershell.exe");
  assert.deepEqual(args.slice(0, 3), ["-NoProfile", "-NonInteractive", "-Command"]);

  const script = args[3];
  // The .NET registry APIs avoid reg.exe's localized "(Default)" label and
  // OEM-code-page output; the script must emit UTF-8 for non-ASCII paths.
  assert.match(script, /OutputEncoding.*UTF8/);
  assert.match(script, /OpenSubKey\('SOFTWARE\\Google\\Chrome\\NativeMessagingHosts\\com\.openai\.codexextension'\)/);
  // Chromium's order: HKCU before HKLM, and per hive 32-bit view before 64-bit.
  assert.match(script, /'CurrentUser', 'LocalMachine'/);
  assert.match(script, /'Registry32', 'Registry64'/);
  assert.ok(script.indexOf("$hive in") < script.indexOf("$view in"));
});

test("windowsChromeNativeMessagingManifestPath returns a placeholder path when no registry entry exists", () => {
  const result = windowsChromeNativeMessagingManifestPath("com.openai.codexextension", { run: () => null });
  assert.equal(
    result,
    "registry:HKCU|HKLM\\SOFTWARE\\Google\\Chrome\\NativeMessagingHosts\\com.openai.codexextension",
  );
});

test("nativeManifestPath resolves to the shared Chrome manifest on Windows instead of a per-app copy", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tabbit-codex-host-"));
  const sourcePath = path.join(directory, `${CODEX_NATIVE_HOST_NAME}.json`);
  const variant = { profileRoot: path.join(directory, "Tabbit Browser") };
  const previousEnv = globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH;
  globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH = sourcePath;

  try {
    assert.equal(nativeManifestPath(variant, { platform: "win32" }), sourcePath);
    assert.equal(
      nativeManifestPath(variant, { platform: "darwin" }),
      path.join(variant.profileRoot, "NativeMessagingHosts", `${CODEX_NATIVE_HOST_NAME}.json`),
    );
  } finally {
    if (previousEnv === undefined) delete globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH;
    else globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH = previousEnv;
    await rm(directory, { recursive: true, force: true });
  }
});

test("installManifest and inspectManifestSync skip the copy step on Windows because source and destination are the same file", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "tabbit-codex-host-"));
  const sourcePath = path.join(directory, `${CODEX_NATIVE_HOST_NAME}.json`);
  const hostPath = path.join(directory, "host");
  await writeFile(hostPath, "host", "utf8");
  await writeFile(sourcePath, JSON.stringify({
    name: CODEX_NATIVE_HOST_NAME,
    type: "stdio",
    allowed_origins: [CODEX_ALLOWED_ORIGIN],
    path: hostPath,
  }), "utf8");
  const previousEnv = globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH;
  globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH = sourcePath;

  try {
    let installed = await installManifest({ platform: "win32" }).catch((error) => error);
    if (installed instanceof Error && installed.name === "MultipleTabbitVariantsError") {
      // Resolve the ambiguity the way the agent would after asking the user.
      installed = await installManifest({
        platform: "win32",
        variantName: installed.variants[0].name,
      }).catch((error) => error);
    }
    // selectTabbitVariant still requires a real detected Tabbit app; when none
    // is available in this environment, assert the failure is that lookup and
    // not a Windows-path regression.
    if (installed instanceof Error) {
      assert.match(installed.message, /Tabbit installation is not available|No Tabbit variant was found/);
      return;
    }
    assert.equal(installed.sourcePath, sourcePath);
    assert.equal(installed.manifestPath, sourcePath);

    const status = await inspectManifestSync({ platform: "win32", variantName: installed.selectedVariant });
    assert.equal(status.matches, true);
    assert.equal(status.exists, true);
    assert.equal(status.manifestPath, sourcePath);
    assert.equal(status.browserSelectionWarning, BROWSER_SELECTION_WARNING);
  } finally {
    if (previousEnv === undefined) delete globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH;
    else globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH = previousEnv;
    await rm(directory, { recursive: true, force: true });
  }
});
