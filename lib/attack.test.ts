import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

process.chdir(mkdtempSync(path.join(tmpdir(), "mavren-attack-")));
process.env.MAVREN_SESSION_SECRET = "a".repeat(40);
process.env.OASWARD_LICENSED = "yes";
mkdirSync("data", { recursive: true });
writeFileSync("data/codes.json", JSON.stringify({ amaka: "5521" }));

test("the open page does not name the company, a new address does not reset the lock, and a private alert address is never called", async () => {
  const { addCompany, beginSignIn, doorState } = await import("./door.server");
  const { pushHostOk } = await import("./alert");
  const { sendPush } = await import("./alert.server");
  const added = await addCompany("Harbour Private Ltd");
  assert.equal("ok" in added, true);
  const quiet = await doorState(false);
  const dumped = JSON.stringify(quiet);
  assert.equal(dumped.includes("Harbour"), false);
  assert.equal(dumped.includes("Private"), false);
  assert.ok(quiet.companies.some((item) => item.name.startsWith("Company")));
  assert.equal(pushHostOk("https://169.254.169.254/latest/meta-data"), false);
  assert.equal(pushHostOk("https://web.push.apple.com/some-phone"), true);
  assert.equal(pushHostOk("http://fcm.googleapis.com/fcm/send"), false);
  let called = false;
  const sent = await sendPush("https://169.254.169.254/latest", "not-a-key", "raw", async () => {
    called = true;
    return new Response(null, { status: 200 });
  });
  assert.equal(sent, "fail");
  assert.equal(called, false);
  // Each address only locks itself, but tries from many addresses add up and hold back a new one.
  const { FREE_TRIES_ALL } = await import("./guard");
  const results = await Promise.all(Array.from({ length: FREE_TRIES_ALL + 3 }, (_, i) => beginSignIn("amaka", "0000", `net-${i}`)));
  assert.ok(results.every((item) => "error" in item));
  const right = await beginSignIn("amaka", "5521", "another-net");
  assert.ok("error" in right && right.locked === true);
});

test("two companies judged at the same moment do not swap bills", async () => {
  const { bindCompany, listedPayments } = await import("./ledger");
  const { enterShelf } = await import("./shelf.server");
  const [left, right] = await Promise.all([
    enterShelf(async () => {
      bindCompany({ name: "Alpha Yard", live: true, vendors: [], payments: [{ id: "bill-alpha" } as never] });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return listedPayments().map((item) => item.id);
    }),
    enterShelf(async () => {
      bindCompany({ name: "Beta Yard", live: true, vendors: [], payments: [{ id: "bill-beta" } as never] });
      await new Promise((resolve) => setTimeout(resolve, 20));
      return listedPayments().map((item) => item.id);
    }),
  ]);
  assert.deepEqual(left, ["bill-alpha"]);
  assert.deepEqual(right, ["bill-beta"]);
});

test("a gate seat is not given a bank account, and finance cannot open the company", async () => {
  const { hideInvoiceNumbers } = await import("./ledger");
  const hidden = hideInvoiceNumbers(
    {
      payments: [{ id: "b", vendorId: "v", amount: 50, purpose: "diesel", requestedBy: "A", site: "Y", po: null, poAmount: null, invoice: "INV-1", needsField: true, splitGroup: null, date: "2026-01-01", qty: 4 }],
      vendors: [{ id: "v", name: "Creek", cac: "RC1", tin: "12345678", tinValid: false, incorporated: "", firstPaid: "", shelf: false, bank: "GTBank", accountName: "Creek", accountNumber: "0123456789", directors: "Ada", historicalPaid: 0 }],
    },
    "counter",
  );
  assert.equal(hidden.payments[0].amount, 0);
  assert.equal(hidden.payments[0].invoice, "");
  assert.equal(hidden.vendors[0].accountNumber, "");
  assert.equal(hidden.vendors[0].name, "Creek");
  const { issueSeat } = await import("./door.server");
  const { POST } = await import("../app/api/company/route");
  const token = await issueSeat("amaka");
  const response = await POST(new Request("http://localhost/api/company", {
    method: "POST",
    headers: { cookie: `mavren-seat=${encodeURIComponent(token)}`, "content-type": "application/json" },
    body: JSON.stringify({ live: true, line: 9_000_000_000, bill: { vendorName: "Creek Diesel" } }),
  }));
  // No origin header: an origin that does not match the server's own is refused as cross-site, which would pass this test for the wrong reason.
  assert.equal(response.status, 403);
  const refusal = (await response.json()) as { error?: string };
  assert.match(refusal.error ?? "", /Only the owner can change the company/);
});

test("a signed-in gate does not learn the other companies, and a bank code without the ticket is refused", async () => {
  const { addCompany, doorState, issueSeat } = await import("./door.server");
  const { bankTicketOk } = await import("./feed.server");
  const added = await addCompany("Harbour Private Ltd");
  assert.equal("ok" in added, true);
  const gate = await doorState(true, "home", false);
  assert.equal(JSON.stringify(gate).includes("Harbour"), false);
  const owner = await doorState(true, "home", true);
  assert.equal(JSON.stringify(owner).includes("Harbour"), true);
  const { GET } = await import("../app/api/company/route");
  const { GET: bankBack } = await import("../app/api/bank/back/route");
  const token = await issueSeat("ibrahim");
  const company = await GET(new Request("http://localhost/api/company", {
    headers: { cookie: `mavren-seat=${encodeURIComponent(token)}` },
  }));
  const body = await company.json();
  assert.equal(JSON.stringify(body).includes("Harbour"), false);
  assert.equal(body.group?.openBy, undefined);
  const ownerToken = await issueSeat("owner");
  const stolen = await bankBack(new Request("https://evil.example/api/bank/back?code=abcdefghijklmnop&state=not-the-ticket-1&go=1", {
    headers: { cookie: `mavren-seat=${encodeURIComponent(ownerToken)}` },
  }));
  assert.equal(stolen.status, 302);
  assert.equal(stolen.headers.get("location"), "https://oasward.com/?bank=closed");
  assert.equal(bankTicketOk("a".repeat(16), "b".repeat(16)), false);
  assert.equal(bankTicketOk("a".repeat(16), "a".repeat(16)), true);
});

