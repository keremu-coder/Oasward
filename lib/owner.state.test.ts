import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

// Finding A of the 12 December test: the public sign-in state said the owner had a code, and a sign-in said the owner had not given one.
process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-owner-state-")));
process.env.MAVREN_SESSION_SECRET = "o".repeat(40);
mkdirSync("data", { recursive: true });

const OWNER_CODE = "a long synthetic phrase for tests";

test("before the owner has a code, the state and the sign-in agree that there is none", async () => {
  const { doorState, beginSignIn } = await import("./door.server");
  const state = await doorState(false, "home", false);
  assert.equal(state.needsOwnerCode, true);
  assert.equal(state.people.find((item) => item.id === "owner")?.hasCode, false, "the owner seat must not claim a code that is not there");
  const miss = await beginSignIn("owner", "anything at all here");
  assert.ok("error" in miss && /not given you a code/.test(miss.error));
});

test("once the owner has a code, the state and the sign-in agree that there is one", async () => {
  writeFileSync("data/codes.json", JSON.stringify({ owner: OWNER_CODE }));
  const { doorState, beginSignIn } = await import("./door.server");
  const state = await doorState(false, "home", false);
  assert.equal(state.needsOwnerCode, false);
  assert.equal(state.people.find((item) => item.id === "owner")?.hasCode, true);
  const wrong = await beginSignIn("owner", "a different synthetic phrase");
  assert.ok("error" in wrong, "a wrong code is refused");
  assert.match("error" in wrong ? wrong.error : "", /does not match/, "a wrong code is never answered as 'no code'");
  assert.ok(!/not given you a code/.test("error" in wrong ? wrong.error : ""));
  const right = await beginSignIn("owner", OWNER_CODE, "phone");
  assert.ok(!("error" in right), "the right code moves on to the next step");
});

test("the owner is looked up at the install, whatever company the request names", async () => {
  const { doorState, beginSignIn } = await import("./door.server");
  const state = await doorState(false, "co-deadbeef", false);
  assert.equal(state.needsOwnerCode, false);
  const wrong = await beginSignIn("owner", "a different synthetic phrase", "here", "co-deadbeef");
  assert.ok("error" in wrong && /does not match/.test(wrong.error));
});

test("a stranger's list never says which of the other seats have a code", async () => {
  const { doorState } = await import("./door.server");
  const state = await doorState(false, "home", false);
  for (const person of state.people.filter((item) => item.id !== "owner")) assert.equal(person.hasCode, true, `${person.id} must look the same whether or not it has a code`);
});

test("the sign-in route refuses a body that is not JSON or names nobody, instead of answering 'no code'", async () => {
  const { POST } = await import("../app/api/enter/route");
  const call = (body: string) =>
    POST(new Request("https://example.test/api/enter", { method: "POST", body, headers: { "content-type": "application/json" } }));
  for (const bad of ["not json", "{}", '{"id":"","code":"x"}', '{"id":"owner"}', "null"]) {
    const response = await call(bad);
    assert.equal(response.status, 400, `body ${bad} must be a 400`);
    assert.ok(!/not given you a code/.test(JSON.stringify(await response.json())));
  }
});
