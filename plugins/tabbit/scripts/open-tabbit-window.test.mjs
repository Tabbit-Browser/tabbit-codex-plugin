import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { launchCommand } from "./open-tabbit-window.js";

test("launchCommand detaches a Windows browser after spawn without waiting for exit", async () => {
  const child = new EventEmitter();
  let unrefCalls = 0;
  child.unref = () => {
    unrefCalls += 1;
  };
  const calls = [];

  await launchCommand([String.raw`C:\TabbitDev\Application\Tabbit Browser.exe`, "https://example.test"], {
    platform: "win32",
    spawnProcess(command, args, options) {
      calls.push({ command, args, options });
      queueMicrotask(() => child.emit("spawn"));
      return child;
    },
    runSync: () => assert.fail("Windows launch must not use a synchronous child process"),
  });

  assert.equal(unrefCalls, 1);
  assert.deepEqual(calls, [
    {
      command: String.raw`C:\TabbitDev\Application\Tabbit Browser.exe`,
      args: ["https://example.test"],
      options: { detached: true, stdio: "ignore", windowsHide: true },
    },
  ]);
});

test("launchCommand surfaces a Windows spawn error", async () => {
  const child = new EventEmitter();
  child.unref = () => assert.fail("A failed child must not be detached");
  const expectedError = new Error("launch failed");

  await assert.rejects(
    launchCommand([String.raw`C:\Missing\Tabbit Browser.exe`], {
      platform: "win32",
      spawnProcess() {
        queueMicrotask(() => child.emit("error", expectedError));
        return child;
      },
    }),
    expectedError,
  );
});

test("launchCommand preserves the synchronous macOS open behavior", async () => {
  const calls = [];

  await launchCommand(["open", "-a", "/Applications/Tabbit Browser.app"], {
    platform: "darwin",
    spawnProcess: () => assert.fail("macOS should keep using the short-lived open command"),
    runSync: (command, args, options) => calls.push({ command, args, options }),
  });

  assert.deepEqual(calls, [
    {
      command: "open",
      args: ["-a", "/Applications/Tabbit Browser.app"],
      options: { stdio: "ignore" },
    },
  ]);
});
