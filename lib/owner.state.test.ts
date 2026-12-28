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

test("the sign-in route accepts well-formed JSON and answers a wrong code as a refusal, not as a malformed request", async () => {
  const { POST } = await import("../app/api/enter/route");
  const response = await POST(new Request("https://example.test/api/enter", { method: "POST", body: JSON.stringify({ id: "owner", code: "a different synthetic phrase", company: "home" }), headers: { "content-type": "application/json" } }));
  assert.equal(response.status, 401);
  assert.match(JSON.stringify(await response.json()), /does not match/);
});

test("for anyone but the owner, a missing seat, a seat with no code and a wrong code get the same answer", async () => {
  writeFileSync("data/codes.json", JSON.stringify({ owner: OWNER_CODE, amaka: "synthetic amaka code 55" }));
  const { beginSignIn } = await import("./door.server");
  const asked: Record<string, Awaited<ReturnType<typeof beginSignIn>>> = {
    missingSeat: await beginSignIn("nobody-here", "synthetic guess one", "src-a"),
    noCode: await beginSignIn("chinedu", "synthetic guess two", "src-b"),
    wrongCode: await beginSignIn("amaka", "synthetic guess three", "src-c"),
    unknownCompany: await beginSignIn("amaka", "synthetic guess four", "src-d", "co-00000000"),
  };
  const messages = Object.values(asked).map((item) => ("error" in item ? item.error : "NO ERROR"));
  assert.equal(new Set(messages).size, 1, `the four refusals must be identical, got: ${JSON.stringify(messages)}`);
  assert.equal(messages[0], "That person and code do not match.");
  for (const item of Object.values(asked)) assert.ok(!("locked" in item && item.locked), "one miss is not a lock");
});

test("the same route status and body come back for those cases, and the right code still works", async () => {
  const { POST } = await import("../app/api/enter/route");
  const call = async (id: string, code: string, source: string) => {
    const response = await POST(new Request("https://example.test/api/enter", { method: "POST", body: JSON.stringify({ id, code }), headers: { "content-type": "application/json", "x-forwarded-for": source } }));
    return { status: response.status, body: JSON.stringify(await response.json()) };
  };
  const [missing, none, wrong] = [await call("nobody-here", "synthetic guess five", "10.0.0.1"), await call("chinedu", "synthetic guess six", "10.0.0.2"), await call("amaka", "synthetic guess seven", "10.0.0.3")];
  assert.deepEqual(missing, none);
  assert.deepEqual(none, wrong);
  assert.equal(wrong.status, 401);
  const right = await call("amaka", "synthetic amaka code 55", "10.0.0.4");
  assert.equal(right.status, 200);
});

test("the reasons go to the server log, and what was typed never does", async () => {
  const { beginSignIn } = await import("./door.server");
  const lines: string[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => void lines.push(args.map(String).join(" "));
  try {
    await beginSignIn("nobody-here", "TYPED-SECRET-ONE", "log-a");
    await beginSignIn("chinedu", "TYPED-SECRET-TWO", "log-b");
    await beginSignIn("amaka", "TYPED-SECRET-THREE", "log-c");
  } finally {
    console.warn = original;
  }
  const reasons = lines.map((line) => JSON.parse(line)).map((entry) => entry.reason).sort();
  assert.deepEqual(reasons, ["no_code", "seat_unknown", "wrong_code"]);
  const all = lines.join("\n");
  assert.ok(!/TYPED-SECRET|nobody-here/.test(all), "no submitted code and no unknown seat name may be logged");
  assert.ok(!/log-a|log-b|log-c/.test(all), "the source address is not logged");
});

test("a stranger at the door is not told the licence cap or the seat count", async () => {
  const { doorState } = await import("./door.server");
  const state = (await doorState(false, "home", false)) as Record<string, unknown>;
  assert.equal(state.seats, null);
  assert.equal(JSON.stringify(state).includes("included"), false);
});

test("a signed-in person still gets the seat count and the cap", async () => {
  const { doorState } = await import("./door.server");
  const state = await doorState(true, "home", false);
  assert.ok(state.seats && typeof state.seats.used === "number" && typeof state.seats.included === "number");
});

test("a direct request to /api/enter with no cookie carries no licence cap or seat count", async () => {
  const { GET } = await import("../app/api/enter/route");
  const res = await GET(new Request("http://localhost/api/enter"));
  assert.equal(res.status, 200);
  const body = (await res.json()) as { seats: unknown; people: unknown[]; person: unknown };
  assert.equal(body.seats, null);
  assert.ok(body.people.length > 0);
  assert.equal(body.person == null, true);
});
