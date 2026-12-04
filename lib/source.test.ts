import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "oasward-source-")));
process.env.MAVREN_SESSION_SECRET = "s".repeat(40);

const asked = (headers: Record<string, string>) => new Request("http://127.0.0.1/api/x", { headers });

test("the platform address wins, and fake addresses added before it change nothing", async () => {
  const { clientSource } = await import("./door.server");
  const honest = clientSource(asked({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "203.0.113.9" }));
  const faked = clientSource(asked({ "x-real-ip": "203.0.113.9", "x-forwarded-for": "198.51.100.1, 192.0.2.77, 203.0.113.9" }));
  assert.equal(faked, honest, "a caller cannot choose their own source by prefixing the list");
  const other = clientSource(asked({ "x-real-ip": "203.0.113.10", "x-forwarded-for": "203.0.113.10" }));
  assert.notEqual(other, honest, "a different real address is a different source");
});

test("without x-real-ip, only the last forwarded entry counts", async () => {
  const { clientSource } = await import("./door.server");
  const honest = clientSource(asked({ "x-forwarded-for": "203.0.113.9" }));
  const faked = clientSource(asked({ "x-forwarded-for": "1.2.3.4, 5.6.7.8, 203.0.113.9" }));
  assert.equal(faked, honest);
});

test("a value that is not an address is treated as unknown, not as a new source each time", async () => {
  const { clientSource } = await import("./door.server");
  const none = clientSource(asked({}));
  assert.equal(clientSource(asked({ "x-real-ip": "not-an-ip" })), none);
  assert.equal(clientSource(asked({ "x-forwarded-for": "garbage-1" })), none);
  assert.equal(clientSource(asked({ "x-forwarded-for": "garbage-2" })), none, "inventing a new string each time cannot reset a lock");
});
