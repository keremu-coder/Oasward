// Runs each case of owner.firstkey.spare.cases.ts in its own process and fails if any fails.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

for (const name of ["success", "repeated conflicts", "one conflict then success", "database failure", "the spare code is no longer", "setup-key registration"]) {
  test(`spare code handling: ${name}`, () => {
    const env: NodeJS.ProcessEnv = { ...process.env, SPARE_CASE: name };
    delete env.NODE_TEST_CONTEXT;
    const run = spawnSync(process.execPath, ["--import", "tsx", "--test", "lib/owner.firstkey.spare.cases.ts"], {
      env,
      encoding: "utf8",
      cwd: process.cwd(),
    });
    const out = `${run.stdout}\n${run.stderr}`;
    const tapPassed = /# pass 1\\b/.test(out) && /# fail 0\\b/.test(out);
    const specPassed = /✔\\s/.test(out) && !/✖\\s/.test(out);
    assert.ok(tapPassed || specPassed, `case "${name}" did not pass:\n${out.slice(-1800)}`);
  });
}
