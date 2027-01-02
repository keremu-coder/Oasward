import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const testFiles = [];

function collectTests(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) collectTests(file);
    else if (entry.isFile() && entry.name.endsWith(".test.ts")) {
      testFiles.push(path.relative(root, file).split(path.sep).join("/"));
    }
  }
}

collectTests(path.join(root, "lib"));
testFiles.sort();
if (testFiles.length === 0) throw new Error("No lib/*.test.ts files were found.");

// The unit tests assume a clean environment. A build machine may carry deployment or database settings
// (the public origin, the session secret, database URLs). Those must not leak into the tests.
const HERMETIC_DROP = /^(MAVREN_ORIGIN|MAVREN_SESSION_SECRET|OASWARD_CORE_URL|OASWARD_CORE_AUTH_URL|SCREENS_SEED|PG[A-Z]+)$/;
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !HERMETIC_DROP.test(key)));

const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", "--test-concurrency=1", ...testFiles],
  {
    cwd: root,
    env: { ...cleanEnv, NODE_ENV: "test", MAVREN_STORE: "file" },
    stdio: "inherit",
  },
);

if (result.error) throw result.error;
process.exit(result.status ?? 1);
