# Tabbit Troubleshooting

## General Guidance

- If communication with the Tabbit Codex Extension backend fails, do not complete
  the user's request with the in-app browser, `@browser`, `@chrome`, Google
  Chrome, AppleScript, shell scripts, remote debugging, CDP servers, or web
  search data.
- If the requested task requires clicking, typing, reading a live page, or
  playing media in Tabbit, stop when the Tabbit backend is unavailable. Tell the
  user what setup state failed and what to do next.
- Do not say that a page was opened or played in Tabbit unless the action was
  completed through the `tabbit` browser object returned by
  `setupTabbitRuntime()`.

## First Check

On the first Tabbit-backed browser task in a session:

1. Run the normal bootstrap from `SKILL.md`.
2. After `globalThis.tabbit` is created, make one lightweight browser-client
   call such as `await tabbit.user.openTabs()`.
3. If it fails, wait 2 seconds and retry that same lightweight call once.
4. If it still fails, stop and diagnose. Do not switch browser surfaces.

## Required Diagnostics

When setup, backend discovery, or a lightweight browser-client call fails, run
these checks from the plugin root using `node_repl` or a local Node command:

```js
const root = "<plugin root>";
const manifestModule = await import(`${root}/scripts/installManifest.mjs`);
const extensionModule = await import(`${root}/scripts/check-extension-installed.js`);
const runtimeModule = await import(`${root}/scripts/tabbit-browser-client.mjs`);

nodeRepl.write(JSON.stringify({
  installation: (await import(`${root}/scripts/settings.mjs`)).detectTabbitVariants(),
  manifest: await manifestModule.inspectManifestSync().catch((error) => ({ error: error.message })),
  preflight: await runtimeModule.checkTabbitConnectionPreflight().catch((error) => ({ error: error.message })),
  extension: await extensionModule.checkExtensionInstalled(),
}, null, 2));
```

If `setupBrowserRuntime()` succeeds but Tabbit backend selection fails, inspect
the exposed browser backends:

```js
const chromeRoot = "<official chrome plugin root>";
const browserClient = await import(`${chromeRoot}/scripts/browser-client.mjs`);
await browserClient.setupBrowserRuntime({ globals: globalThis });
nodeRepl.write(JSON.stringify(await agent.browsers.list(), null, 2));
```

## Failure Cases

### Multiple Tabbit App Variants

Tabbit uses one automatic user-data root per app variant. If several Tabbit
app variants are installed, setup and diagnostics first reuse the remembered
explicit app choice when that app is still installed. If there is no remembered
choice, or the remembered app is no longer installed, they throw
`MultipleTabbitVariantsError` listing the installed app names. Ask the user
which Tabbit app to use and retry the failing call with that `variantName`.
This is an app choice only; never present a profile picker.

### Extension Missing

Open the Codex Chrome Extension install page in the detected Tabbit installation,
bring that browser to the front, and ask the user to install the extension.
Then stop.

### Extension Disabled

Open `tabbit://extensions` in the detected Tabbit installation, bring that browser to
the front, and ask the user to enable the Codex Chrome Extension. Then stop.

### Official Codex Chrome Host Or Manifest Missing Or Invalid

Normal bootstrap reaches this check only after it has selected a Tabbit app
variant and confirmed that the official Codex Chrome Extension is installed and
enabled in that selected app. It then validates the official Chrome native-host
manifest before it copies anything into Tabbit. The validation covers the host
name, `stdio` type, official Codex extension origin, and the referenced host
executable.

If that official setup is missing or invalid:

- Stop before attempting Tabbit manifest sync.
- Tell the user to reinstall the official Chrome plugin from the ChatGPT/Codex
  plugin UI, then retry `@tabbit`.
- Do not import or run the official Chrome plugin's private
  `installManifest.mjs`.
- Do not install or repair the official Codex native host directly.

After the official Chrome setup passes validation, rerun normal Tabbit
bootstrap. On macOS it copies the verified official manifest into the selected
variant's `NativeMessagingHosts` directory. On Windows there is no per-app
copy: Tabbit reads native messaging hosts from the same
`HKCU`/`HKLM SOFTWARE\Google\Chrome\NativeMessagingHosts\<host name>` registry
key as Chrome, so a valid official registration is already usable by Tabbit.

### Tabbit Manifest Copy Missing Or Invalid

Run `installManifest()` only as part of normal Tabbit bootstrap. If the official
Chrome setup is healthy but the Tabbit manifest copy cannot be synchronized,
report the manifest status and stop. Do not repair unrelated native messaging
manifests or modify the official Chrome manifest.

### Known Browser Selection Limitation

When the official Codex extension is enabled in both Chrome and Tabbit, the
official `@chrome` integration may see both extension backends and select
Tabbit. The official browser selector does not reliably distinguish them. This
plugin does not attempt to solve that limitation with a gate, changes to the
official plugin, or native-host process termination. Report this limitation to
the user when returning the result of Tabbit browser work.

### Extension Enabled But No Matching Tabbit Backend

This is the current important failure mode.

The official Codex Chrome Extension may expose browser backends with generic
metadata such as:

```json
{
  "name": "Chrome",
  "type": "extension",
  "metadata": {
    "extensionId": "hehggadaopoacecdllhhajmbjkdcmajg",
    "profileName": "..."
  }
}
```

The Tabbit plugin first tries to enrich generic extension backends by matching
`metadata.extensionInstanceId` against the detected Tabbit user-data root's
`Local Extension Settings/<extension id>/extensionInstanceId` LevelDB value. If
that succeeds, the backend metadata is treated as Tabbit-specific and must
include the exact `profilePath` and `userDataRoot`. Paths supplied by a backend
without this local identity proof are not accepted. If the same instance ID is
also present in a Google Chrome profile or more than one Tabbit variant, setup
rejects it as ambiguous rather than selecting either browser.

If no backend metadata has the exact detected Tabbit user-data root after this
enrichment step, the Tabbit plugin cannot safely tell which extension backend
belongs to Tabbit. In that case:

- Do not pick a random `Chrome` backend.
- Do not use the in-app browser as a substitute.
- Tell the user that the Codex extension is installed and enabled, but the
  extension backend is not identifiable as the detected Tabbit installation.
- Ask the user to bring Tabbit to the front and retry.

Normal setup opens the selected app once and polls backend discovery up to five
times at two-second intervals. A backend that disconnects between discovery and
selection is treated as retryable within the same bounded polling window.

Use this short user-facing wording:

```text
Tabbit setup is partially working: the Codex extension is installed and enabled,
but the extension backend exposed to Codex is not identifiable as the detected
Tabbit installation. I cannot safely control Tabbit or use another browser as a
substitute. Please bring the selected Tabbit window to the front and retry, or
update the Tabbit extension metadata integration.
```

### Backend Matched But Lightweight Calls Fail

Open Tabbit, bring it to the front, wait 2 seconds, and
retry the same lightweight call once. If it still fails, stop and report that
the Tabbit extension backend is not responding. Do not continue with page data
from another browser surface or search result page.
