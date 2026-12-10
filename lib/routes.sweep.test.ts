import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Every API route, called with no sign-in at all. None may answer success or throw, except the few that are open to everyone on purpose.
const root = path.join(process.cwd(), "app", "api");
process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-sweep-")));
process.env.MAVREN_SESSION_SECRET = "s".repeat(40);
mkdirSync("data", { recursive: true });

function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? routes(full) : name === "route.ts" ? [full] : [];
  });
}

// Open on purpose: they are how a person signs in, registers, or asks what the sign-in needs. "health" is the uptime check and reveals nothing about any company.
const OPEN = new Set(["enter", "enter/claim", "enter/factor", "enter/face", "enter/away", "enter/recover", "enter/recovery", "register", "health"]);

const METHODS = ["GET", "POST", "PUT", "DELETE"] as const;

test("no route does anything for a caller who is not signed in", async () => {
  const found = routes(root);
  assert.ok(found.length > 30, "found the routes");
  const open: string[] = [];
  for (const file of found) {
    const name = path.relative(root, path.dirname(file)).split(path.sep).join("/");
    const mod = (await import(file)) as Record<string, unknown>;
    for (const method of METHODS) {
      const handler = mod[method];
      if (typeof handler !== "function") continue;
      const request = new Request(`http://localhost/api/${name}?go=1`, {
        method,
        headers: { origin: "http://localhost", host: "localhost", "content-type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      let status = 0;
      try {
        status = ((await (handler as (r: Request) => Promise<Response>)(request)) as Response).status;
      } catch (error) {
        assert.fail(`${method} /api/${name} threw instead of refusing: ${String(error)}`);
      }
      if (status >= 200 && status < 300) open.push(`${method} ${name}`);
      assert.ok(status !== 500, `${method} /api/${name} answered 500`);
    }
  }
  const unexpected = open.filter((x) => !OPEN.has(x.split(" ")[1]));
  assert.deepEqual(unexpected, [], "answered success to a caller with no sign-in");
});
