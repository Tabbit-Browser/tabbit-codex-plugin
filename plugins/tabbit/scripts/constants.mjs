export const CODEX_EXTENSION_ID = "hehggadaopoacecdllhhajmbjkdcmajg";
export const CODEX_NATIVE_HOST_NAME = "com.openai.codexextension";
export const CODEX_EXTENSION_INSTALL_URL =
  "https://chromewebstore.google.com/detail/codex/hehggadaopoacecdllhhajmbjkdcmajg";
export const CODEX_ALLOWED_ORIGIN = `chrome-extension://${CODEX_EXTENSION_ID}/`;
export const CHROME_SOURCE_MANIFEST_PATH_COMPONENTS = [
  "Library",
  "Application Support",
  "Google",
  "Chrome",
  "NativeMessagingHosts",
  `${CODEX_NATIVE_HOST_NAME}.json`,
];
export const DEFAULT_SETUP_URL = CODEX_EXTENSION_INSTALL_URL;
export const BROWSER_SELECTION_WARNING =
  "Known limitation: when the official Codex extension is enabled in both Chrome and Tabbit, " +
  "@chrome may select Tabbit because the official browser selector does not distinguish them. " +
  "This plugin does not isolate or terminate browser backends.";
export const TABBIT_PRODUCTS = [
  {
    name: "Tabbit Browser",
    appPath: "/Applications/Tabbit Browser.app",
    macosBundleId: "com.tab-browser.Tabbit",
    macosAppName: "Tabbit Browser.app",
    profileDirName: "Tabbit Browser",
    windowsProductDir: "Tabbit Browser",
  },
  {
    name: "TabbitDev Browser",
    appPath: "/Applications/TabbitDev Browser.app",
    macosBundleId: "com.tab-browser.TabbitDev",
    macosAppName: "TabbitDev Browser.app",
    profileDirName: "TabbitDev Browser",
    windowsProductDir: "TabbitDev Browser",
  },
  {
    name: "Tabbit",
    appPath: "/Applications/Tabbit.app",
    macosBundleId: "com.tabbit-ai.Tabbit",
    macosAppName: "Tabbit.app",
    profileDirName: "Tabbit",
    windowsProductDir: "Tabbit",
  },
  {
    name: "TabbitDev",
    appPath: "/Applications/TabbitDev.app",
    macosBundleId: "com.tabbit-ai.TabbitDev",
    macosAppName: "TabbitDev.app",
    profileDirName: "TabbitDev",
    windowsProductDir: "TabbitDev",
  },
];
