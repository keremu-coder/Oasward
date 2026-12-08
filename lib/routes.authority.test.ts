import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// A static guard on who chooses the company. Every signed-in route under app/api/core must resolve the caller through the signed session
// (seatCore, or liveSeat with the cookie), and no route may take the company or tenant from the request body or the address.
const root = path.join(process.cwd(), "app", "api");
function routes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? routes(full) : name === "route.ts" ? [full] : [];
  });
}

test("every signed-in core route resolves the caller from the signed session", () => {
  const bad: string[] = [];
  for (const file of routes(path.join(root, "core"))) {
    const text = readFileSync(file, "utf8");
    if (!/seatCore\(/.test(text) && !/liveSeat\(readCookie\(/.test(text)) bad.push(path.relative(root, file));
  }
  assert.deepEqual(bad, [], "these routes do not resolve a signed-in seat");
});

test("no route picks the company from the request body or address", () => {
  const bad: string[] = [];
  for (const file of routes(root)) {
    const rel = path.relative(root, file).split(path.sep).join("/");
    // Sign-in and the staff consent route take a company name on purpose: they check it against the person or a grant. Tip and witness take a link secret. The registry is for the install owner and `company` there is the NAME of a company being invited, not a company being opened.
    if (/^(enter|support-auth|register|tip|witness)/.test(rel) || rel === "registry/route.ts") continue;
    const text = readFileSync(file, "utf8");
    if (/body\??\.(tenant|tenantId|company|org|orgId)\b/.test(text) || /searchParams\.get\(["'](tenant|tenantId|company|org)["']\)/.test(text)) bad.push(rel);
  }
  assert.deepEqual(bad, [], "these routes read the company from the request");
});
