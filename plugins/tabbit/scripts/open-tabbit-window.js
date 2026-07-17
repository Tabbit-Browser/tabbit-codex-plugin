import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { DEFAULT_SETUP_URL, TABBIT_PRODUCTS } from "./constants.mjs";
import { findApp, selectTabbitVariant } from "./settings.mjs";

export async function openTabbitWindow({
  url = DEFAULT_SETUP_URL,
  dryRun = false,
  variantName,
  bringToFront = true,
} = {}) {
  const app = await findTabbitApp({ variantName });
  const command = commandForApp(app, url);
  const activateCommand = bringToFront && url != null ? activationCommandForApp(app) : null;
  if (!dryRun) {
    await launchCommand(command);
    if (activateCommand) {
      await launchCommand(activateCommand);
    }
  }
  return { app, command, activateCommand };
}

export async function launchCommand(
  command,
  {
    platform = os.platform(),
    spawnProcess = spawn,
    runSync = execFileSync,
  } = {},
) {
  if (platform !== "win32") {
    runSync(command[0], command.slice(1), { stdio: "ignore" });
    return;
  }

  await new Promise((resolve, reject) => {
    let child;
    try {
      child = spawnProcess(command[0], command.slice(1), {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
    } catch (error) {
      reject(error);
      return;
    }

    const cleanup = () => {
      child.removeListener("error", onError);
      child.removeListener("spawn", onSpawn);
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onSpawn = () => {
      cleanup();
      try {
        child.unref();
        resolve();
      } catch (error) {
        reject(error);
      }
    };
    child.once("error", onError);
    child.once("spawn", onSpawn);
  });
}

export async function findTabbitApp({ variantName } = {}) {
  const { selected } = await selectTabbitVariant({ variantName });
  if (selected.appPath && fs.existsSync(selected.appPath)) {
    return { name: selected.name, path: selected.appPath };
  }

  const product = TABBIT_PRODUCTS.find((candidate) => candidate.name === selected.name);
  if (!product) throw new Error(`Unknown Tabbit variant: ${selected.name}`);
  const app = findApp(product);
  if (!app) throw new Error(`Could not find an installed Tabbit app for ${product.name}.`);
  return app;
}

export function commandForApp(app, url, { platform = os.platform() } = {}) {
  const urlArgs = url == null ? [] : [url];
  if (platform === "darwin") return ["open", "-a", app.path, ...urlArgs];
  return [app.path, ...urlArgs];
}

function activationCommandForApp(app) {
  if (os.platform() === "darwin") return ["open", "-a", app.path];
  return null;
}

if (globalThis.process?.argv?.[1] && import.meta.url === `file://${globalThis.process.argv[1]}`) {
  const args = globalThis.process.argv.slice(2);
  const url = args.find((arg) => !arg.startsWith("--")) ?? DEFAULT_SETUP_URL;
  const dryRun = args.includes("--dry-run");
  const variantName = args.find((arg) => arg.startsWith("--variant="))?.slice("--variant=".length);
  try {
    console.log(JSON.stringify(await openTabbitWindow({ url, dryRun, variantName }), null, 2));
  } catch (error) {
    console.error(error.message);
    globalThis.process.exitCode = 1;
  }
}
