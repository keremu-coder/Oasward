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

const result = spawnSync(
  process.execPath,
  ["--import", "tsx", "--test", "--test-concurrency=1", ...testFiles],
  {
    cwd: root,
    env: { ...process.env, NODE_ENV: "test", MAVREN_STORE: "file" },
    stdio: "inherit",
  },
);

if (result.error) throw result.error;
process.exit(result.status ?? 1);
