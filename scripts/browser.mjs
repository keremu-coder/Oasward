// One place that opens the browser for the test scripts. CI installs the full `playwright` package and its own Chromium;
// a local run (scripts/ci-local.sh) can use `playwright-core` with a Chrome that is already installed: PW_CHROME=/usr/bin/google-chrome.
let playwright;
try { playwright = await import("playwright"); } catch { playwright = await import("playwright-core"); }
export const chromium = playwright.chromium;
export const launchBrowser = () => chromium.launch(process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {});
