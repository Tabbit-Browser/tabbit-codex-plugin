import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { TABBIT_PRODUCTS } from "./constants.mjs";

const TABBIT_PREFERENCES_FILE = "tabbit-preferences.json";

export function tabbitProfileRoot(product) {
  if (os.platform() === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", product.profileDirName);
  }

  if (os.platform() === "win32") {
    const localAppData =
      globalThis.process?.env?.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, product.windowsProductDir, "User Data");
  }

  return path.join(os.homedir(), ".config", product.windowsProductDir.toLowerCase().replaceAll(" ", "-"));
}

export function tabbitNativeHostDir(product) {
  return path.join(product.profileRoot ?? tabbitProfileRoot(product), "NativeMessagingHosts");
}

// Tabbit exposes one logical profile. Chromium stores it in Default, while a
// few older builds keep Preferences directly in the user-data root.
export function tabbitProfilePath(variant) {
  const root = variant.profileRoot ?? tabbitProfileRoot(variant);
  if (fs.existsSync(path.join(root, "Preferences"))) return root;
  const defaultProfile = path.join(root, "Default");
  if (fs.existsSync(path.join(defaultProfile, "Preferences"))) return defaultProfile;
  return defaultProfile;
}

export function detectTabbitVariants() {
  return TABBIT_PRODUCTS.map((product) => {
    const app = findApp(product);
    const profileRoot = tabbitProfileRoot(product);
    return {
      name: product.name,
      // A native-host manifest creates this directory. Treating its existence as
      // an installation would make manifest setup invent Tabbit variants.
      available: app != null,
      appPath: app?.path ?? null,
      profileRoot,
    };
  }).filter((variant) => variant.available);
}

export class MultipleTabbitVariantsError extends Error {
  constructor(variants) {
    const names = variants.map((variant) => variant.name).join(", ");
    super(
      `Multiple Tabbit variants are installed: ${names}. ` +
        "Ask the user which app to use, then retry with that variantName.",
    );
    this.name = "MultipleTabbitVariantsError";
    this.variants = variants;
  }
}

export function tabbitPreferencePath({
  codexHome = globalThis.process?.env?.CODEX_HOME ?? path.join(os.homedir(), ".codex"),
} = {}) {
  return path.join(codexHome, "tabbit", TABBIT_PREFERENCES_FILE);
}

export function readPreferredTabbitVariantName({ preferencePath = tabbitPreferencePath() } = {}) {
  try {
    const preferences = JSON.parse(fs.readFileSync(preferencePath, "utf8"));
    return typeof preferences?.variantName === "string" && preferences.variantName
      ? preferences.variantName
      : null;
  } catch {
    return null;
  }
}

export function writePreferredTabbitVariantName(variantName, { preferencePath = tabbitPreferencePath() } = {}) {
  if (typeof variantName !== "string" || !variantName) return false;
  try {
    fs.mkdirSync(path.dirname(preferencePath), { recursive: true });
    fs.writeFileSync(preferencePath, `${JSON.stringify({ variantName }, null, 2)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

export async function selectTabbitVariant({
  variantName,
  variants = detectTabbitVariants(),
  preferencePath = tabbitPreferencePath(),
  readPreference = readPreferredTabbitVariantName,
  writePreference = writePreferredTabbitVariantName,
} = {}) {
  if (variants.length === 0) {
    throw new Error("No Tabbit variant was found.");
  }

  if (variantName) {
    const selected = variants.find((variant) => variant.name === variantName);
    if (!selected) throw new Error(`Tabbit installation is not available: ${variantName}`);
    await writePreference(selected.name, { preferencePath });
    return { selected, variants };
  }

  const preferredVariantName = await readPreference({ preferencePath });
  if (preferredVariantName) {
    const selected = variants.find((variant) => variant.name === preferredVariantName);
    if (selected) return { selected, variants };
  }

  // Only a lone installed app may be selected without asking. With several
  // installed and no remembered choice, throw so the agent asks the user
  // instead of silently guessing.
  if (variants.length > 1) {
    throw new MultipleTabbitVariantsError(variants);
  }

  return { selected: variants[0], variants };
}

export function findApp(product) {
  if (os.platform() === "darwin") return findMacosApp(product);
  if (os.platform() === "win32") return findWindowsApp(product);
  return findLinuxApp(product);
}

function findMacosApp(product) {
  const searchRoots = ["/Applications", path.join(os.homedir(), "Applications")];
  for (const root of searchRoots) {
    const appPath = path.join(root, product.macosAppName);
    if (fs.existsSync(appPath)) return { name: product.name, path: appPath };
  }

  const output = runCommand(["mdfind", `kMDItemCFBundleIdentifier == '${product.macosBundleId}'`]);
  const appPath = output?.split(/\r?\n/).find((line) => line.endsWith(".app"));
  return appPath ? { name: product.name, path: appPath } : null;
}

export function findWindowsApp(
  product,
  {
    roots = windowsSearchRoots(),
    existsSync = fs.existsSync,
    runCommand: commandRunner = runCommand,
  } = {},
) {
  const installDirectories = registeredWindowsInstallLocations(product, commandRunner).flatMap(
    (installLocation) => [installLocation, path.win32.join(installLocation, "Application")],
  );
  installDirectories.push(
    ...roots.map((root) => path.win32.join(root, product.windowsProductDir, "Application")),
  );

  // Current Tabbit builds package every product mode with this shared binary
  // name. Keep the product-specific name as a fallback for older installs.
  const executableNames = [...new Set(["Tabbit Browser.exe", `${product.name}.exe`])];
  for (const directory of new Set(installDirectories)) {
    for (const executableName of executableNames) {
      const exePath = path.win32.join(directory, executableName);
      if (existsSync(exePath)) return { name: product.name, path: exePath };
    }
  }
  return null;
}

function windowsSearchRoots() {
  const systemRoot = path.parse(os.homedir()).root;
  return [
    globalThis.process?.env?.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"),
    globalThis.process?.env?.PROGRAMFILES ?? path.join(systemRoot, "Program Files"),
    globalThis.process?.env?.["PROGRAMFILES(X86)"] ?? path.join(systemRoot, "Program Files (x86)"),
  ].filter((root, index, all) => root && all.indexOf(root) === index);
}

function registeredWindowsInstallLocations(product, commandRunner) {
  const uninstallRoot = String.raw`Software\Microsoft\Windows\CurrentVersion\Uninstall`;
  const uninstallKey = `${uninstallRoot}\\${product.name}`;
  const escapedKey = uninstallKey.replaceAll("'", "''");
  // Query all Chromium registry views in one PowerShell process. The .NET API
  // preserves Unicode paths; reg.exe would emit the Windows OEM code page,
  // which Node cannot reliably decode as UTF-8.
  const script = [
    "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
    "$locations = @()",
    "foreach ($hive in 'CurrentUser', 'LocalMachine') {",
    "  foreach ($view in 'Registry32', 'Registry64') {",
    "    $baseKey = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)",
    `    $key = $baseKey.OpenSubKey('${escapedKey}')`,
    "    if ($key) {",
    "      $value = $key.GetValue('InstallLocation')",
    "      if ($value -is [string] -and $value) { $locations += $value }",
    "      $key.Dispose()",
    "    }",
    "    $baseKey.Dispose()",
    "  }",
    "}",
    "if ($locations.Count -gt 0) {",
    "  Write-Output (ConvertTo-Json -Compress -InputObject @($locations))",
    "  exit 0",
    "}",
    "exit 1",
  ].join("\n");
  const output = commandRunner([
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    script,
  ]);
  return parseWindowsInstallLocations(output);
}

function parseWindowsInstallLocations(output) {
  if (!output) return [];
  try {
    const parsed = JSON.parse(output.replace(/^\uFEFF/, ""));
    const values = Array.isArray(parsed) ? parsed : [parsed];
    return [
      ...new Set(
        values
          .filter((value) => typeof value === "string" && value)
          .map((value) => value.trim()),
      ),
    ];
  } catch {
    return [];
  }
}

function findLinuxApp(product) {
  const command = product.windowsProductDir.toLowerCase().replaceAll(" ", "-");
  const found = runCommand(["which", command]);
  return found ? { name: product.name, path: found } : null;
}

export function runCommand(args) {
  try {
    return execFileSync(args[0], args.slice(1), {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}
