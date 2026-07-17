import { existsSync, readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  BROWSER_SELECTION_WARNING,
  CHROME_SOURCE_MANIFEST_PATH_COMPONENTS,
  CODEX_ALLOWED_ORIGIN,
  CODEX_NATIVE_HOST_NAME,
} from "./constants.mjs";
import { runCommand, selectTabbitVariant, tabbitNativeHostDir } from "./settings.mjs";

export const CODEX_CHROME_REINSTALL_GUIDANCE =
  "Reinstall the official Chrome plugin from the ChatGPT/Codex plugin UI, then retry @tabbit. " +
  "The Tabbit plugin does not install or repair the official Codex native host directly.";

// Chromium resolves native messaging hosts on Windows from a per-user (then
// per-machine) registry key. Tabbit ships without GOOGLE_CHROME_BRANDING or
// CHROMIUM_BRANDING, so its unmodified upstream lookup code
// (chrome/browser/extensions/api/messaging/launch_context_win.cc) always
// falls through to the same key Chrome itself uses — there is no
// Tabbit-specific native messaging registry namespace, and consequently no
// per-app manifest file to sync on Windows.
const WINDOWS_NATIVE_MESSAGING_REGISTRY_SUBKEY = "SOFTWARE\\Google\\Chrome\\NativeMessagingHosts";

export class CodexChromeSetupError extends Error {
  constructor(problem, options = {}) {
    super(`Codex Chrome integration is not ready: ${problem} ${CODEX_CHROME_REINSTALL_GUIDANCE}`, options);
    this.name = "CodexChromeSetupError";
  }
}

// Queried through .NET registry APIs in PowerShell rather than reg.exe:
// reg.exe labels the default value with a localized string ("(默认)" on
// zh-CN Windows) and emits the OEM code page, which garbles non-ASCII
// manifest paths under Node's UTF-8 decoding. GetValue('') also expands
// REG_EXPAND_SZ, matching Chromium's RegKey::ReadValue (base/win/registry.cc).
export function windowsChromeNativeMessagingManifestPath(hostName, { run = runCommand } = {}) {
  const subkey = `${WINDOWS_NATIVE_MESSAGING_REGISTRY_SUBKEY}\\${hostName}`;
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    // Chromium's lookup order: HKCU before HKLM, and within each hive the
    // 32-bit registry view before the 64-bit one (launch_context_win.cc).
    "foreach ($hive in 'CurrentUser', 'LocalMachine') {",
    "  foreach ($view in 'Registry32', 'Registry64') {",
    `    $key = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view).OpenSubKey('${subkey.replaceAll("'", "''")}')`,
    "    if ($key) {",
    "      $value = $key.GetValue('')",
    "      if ($value -is [string] -and $value) { Write-Output $value; exit 0 }",
    "    }",
    "  }",
    "}",
    "exit 1",
  ].join("\n");
  const value = run(["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script]);
  if (value) return value;

  // No matching registry entry: return a non-existent placeholder path so
  // existsSync() downstream fails cleanly with a message that still names
  // where this looked, instead of throwing out of a default parameter.
  return `registry:HKCU|HKLM\\${subkey}`;
}

export function chromeSourceManifestPath({ platform = os.platform() } = {}) {
  if (globalThis.process?.env?.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH) {
    return path.resolve(globalThis.process.env.CODEX_CHROME_NATIVE_HOST_MANIFEST_PATH);
  }

  if (platform === "win32") {
    return windowsChromeNativeMessagingManifestPath(CODEX_NATIVE_HOST_NAME);
  }

  if (platform !== "darwin") {
    throw new Error(`Tabbit plugin manifest sync currently supports macOS and Windows only: ${platform}`);
  }

  return path.join(os.homedir(), ...CHROME_SOURCE_MANIFEST_PATH_COMPONENTS);
}

export function nativeManifestPath(variant, { platform = os.platform() } = {}) {
  if (!variant?.profileRoot) throw new Error("A detected Tabbit installation is required for manifest sync.");
  const filename = `${CODEX_NATIVE_HOST_NAME}.json`;
  if (platform === "darwin") {
    return path.join(tabbitNativeHostDir(variant), filename);
  }
  if (platform === "win32") {
    // Same file backs both Chrome and Tabbit on Windows (see comment above).
    return chromeSourceManifestPath({ platform });
  }

  throw new Error(`Unsupported platform: ${platform}`);
}

export async function readVerifiedChromeSourceManifest({ sourcePath = chromeSourceManifestPath() } = {}) {
  if (!existsSync(sourcePath)) {
    throw new Error(`Missing Codex Chrome native-host manifest: ${sourcePath}`);
  }

  const manifest = JSON.parse(await readFile(sourcePath, "utf8"));
  const allowedOrigins = Array.isArray(manifest.allowed_origins) ? manifest.allowed_origins : [];
  if (manifest.name !== CODEX_NATIVE_HOST_NAME) {
    throw new Error(`Unexpected native-host name in ${sourcePath}: ${manifest.name}`);
  }
  if (manifest.type !== "stdio") {
    throw new Error(`Unexpected native-host type in ${sourcePath}: ${manifest.type}`);
  }
  if (!allowedOrigins.includes(CODEX_ALLOWED_ORIGIN)) {
    throw new Error(`Missing Codex extension origin in ${sourcePath}.`);
  }
  if (typeof manifest.path !== "string" || !existsSync(manifest.path)) {
    throw new Error(`Codex native-host executable does not exist: ${manifest.path}`);
  }

  return { sourcePath, manifest };
}

export async function inspectCodexChromeSetup({ sourcePath = chromeSourceManifestPath() } = {}) {
  try {
    const verified = await readVerifiedChromeSourceManifest({ sourcePath });
    return {
      ready: true,
      sourcePath: verified.sourcePath,
      hostPath: verified.manifest.path,
      problem: null,
    };
  } catch (error) {
    return {
      ready: false,
      sourcePath,
      hostPath: null,
      problem: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function requireCodexChromeSetup({ sourcePath = chromeSourceManifestPath() } = {}) {
  try {
    return await readVerifiedChromeSourceManifest({ sourcePath });
  } catch (error) {
    const problem = error instanceof Error ? error.message : String(error);
    throw new CodexChromeSetupError(problem, { cause: error });
  }
}

export async function inspectManifestSync({ variantName, platform = os.platform() } = {}) {
  const { selected } = await selectTabbitVariant({ variantName });
  const manifestPath = nativeManifestPath(selected, { platform });
  const codexChrome = await inspectCodexChromeSetup({ sourcePath: chromeSourceManifestPath({ platform }) });
  if (!codexChrome.ready) {
    return {
      sourcePath: codexChrome.sourcePath,
      selectedVariant: selected.name,
      manifestPath,
      exists: existsSync(manifestPath),
      matches: false,
      codexChrome,
      guidance: CODEX_CHROME_REINSTALL_GUIDANCE,
      browserSelectionWarning: BROWSER_SELECTION_WARNING,
    };
  }

  if (platform === "win32") {
    // manifestPath === codexChrome.sourcePath: no separate Tabbit copy
    // exists on Windows, so a ready official setup is already in sync.
    return {
      sourcePath: codexChrome.sourcePath,
      selectedVariant: selected.name,
      manifestPath,
      exists: true,
      matches: true,
      codexChrome,
      browserSelectionWarning: BROWSER_SELECTION_WARNING,
    };
  }

  const { sourcePath, manifest } = await readVerifiedChromeSourceManifest({
    sourcePath: codexChrome.sourcePath,
  });
  const body = `${JSON.stringify(manifest, null, 2)}\n`;
  return {
    sourcePath,
    selectedVariant: selected.name,
    manifestPath,
    exists: existsSync(manifestPath),
    matches: existsSync(manifestPath) && safeRead(manifestPath) === body,
    codexChrome,
    browserSelectionWarning: BROWSER_SELECTION_WARNING,
  };
}

export async function installManifest({ variantName, platform = os.platform() } = {}) {
  const { sourcePath, manifest } = await requireCodexChromeSetup({
    sourcePath: chromeSourceManifestPath({ platform }),
  });
  const { selected } = await selectTabbitVariant({ variantName });
  const manifestPath = nativeManifestPath(selected, { platform });

  if (platform === "win32") {
    // Writing here would mean rewriting the official Codex Chrome manifest
    // itself (source and destination are the same file on Windows), which
    // this plugin must never install or repair directly.
    return { sourcePath, selectedVariant: selected.name, manifestPath };
  }

  const body = `${JSON.stringify(manifest, null, 2)}\n`;
  if (!existsSync(manifestPath) || safeRead(manifestPath) !== body) {
    await mkdir(path.dirname(manifestPath), { recursive: true });
    await writeFile(manifestPath, body, "utf8");
  }

  return { sourcePath, selectedVariant: selected.name, manifestPath };
}

function safeRead(filePath) {
  try {
    return existsSync(filePath) ? readFileSync(filePath, "utf8") : null;
  } catch {
    return null;
  }
}

if (globalThis.process?.argv?.[1] && import.meta.url === `file://${globalThis.process.argv[1]}`) {
  installManifest()
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
    })
    .catch((error) => {
      console.error(error.message);
      globalThis.process.exitCode = 1;
    });
}
