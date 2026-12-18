import assert from "node:assert/strict";
import { test } from "node:test";
import { canOfferRelease, freezeNotice, type HeldFreezeView } from "../app/held-payments/freezenotice";

const STATES: HeldFreezeView["state"][] = ["ON", "OFF", "MISMATCH", "UNKNOWN", "NOT_INSTALLED", "NOT_USED"];

test("OFF is the only state with no warning, and only when the server allows release", () => {
  assert.equal(freezeNotice({ state: "OFF", releaseAllowed: true }), null);
  for (const state of STATES.filter((s) => s !== "OFF")) assert.ok(freezeNotice({ state, releaseAllowed: false }), `${state} shows a notice`);
});

test("nothing says payments are unfrozen unless the state is OFF", () => {
  for (const state of STATES.filter((s) => s !== "OFF")) {
    const note = freezeNotice({ state, releaseAllowed: false })!;
    assert.doesNotMatch(`${note.title} ${note.text}`, /payments are not frozen|unfrozen|freeze is off|freeze off/i, state);
  }
});

test("NOT_USED with the bill-book freeze on says payments are frozen; with it off it says the database freeze is not checked", () => {
  assert.match(freezeNotice({ state: "NOT_USED", releaseAllowed: false })!.title, /Payments are frozen/);
  assert.match(freezeNotice({ state: "NOT_USED", releaseAllowed: true })!.text, /not checked/);
});

test("each state has its own wording", () => {
  const seen = new Set(STATES.filter((s) => s !== "OFF").map((s) => freezeNotice({ state: s, releaseAllowed: false })!.title));
  assert.equal(seen.size, 4); // ON and NOT_USED(frozen) share "Payments are frozen"
  assert.match(freezeNotice({ state: "UNKNOWN", releaseAllowed: false })!.title, /Could not check/);
  assert.match(freezeNotice({ state: "ON", releaseAllowed: false })!.text, /already sent to the bank is not called back/);
});

test("before the first answer the screen says it is checking and blocks release", () => {
  assert.match(freezeNotice(null)!.title, /Checking/);
  assert.equal(canOfferRelease(null), false);
});

test("release buttons are offered only when the server says release is allowed", () => {
  for (const state of STATES) assert.equal(canOfferRelease({ state, releaseAllowed: false }), false);
  assert.equal(canOfferRelease({ state: "OFF", releaseAllowed: true }), true);
});

test("the panel never renders a release button or an unfrozen message before the status is known", async () => {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const React = await import("react");
  (globalThis as { React?: unknown }).React = React;
  const { createElement } = React;
  const Panel = (await import("../app/held-payments/panel")).default;
  const html = renderToStaticMarkup(createElement(Panel));
  assert.match(html, /Checking the payment freeze/);
  assert.doesNotMatch(html, /Release this payment/);
});
