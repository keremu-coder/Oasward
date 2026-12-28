// The partial-success notice, rendered for real in a DOM (jsdom): it appears, it says what the server said, it stays on screen across a change of
// screen, and it goes only when the person presses "I have read this". The wiring in the desk (useFace -> setKeepNotice) is checked on the source.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import * as React from "react";
import { createElement, useState, act } from "react";
import { createRoot } from "react-dom/client";
import { KeptNotice } from "../app/kept-notice";

// The app is compiled by Next with the automatic JSX runtime; tsx runs this file with the classic one, which looks for a global React.
(globalThis as Record<string, unknown>).React = React;

const MESSAGE = "This phone is registered, but the spare code could not be confirmed as used up. Treat that spare code as spent.";

async function mount(element: ReturnType<typeof createElement>) {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { dom, container, root, unmount: () => act(async () => { root.unmount(); dom.window.close(); }) };
}

function Screen() {
  // A stand-in for the signed-in shell: the notice, a button that changes "tab", and the tab's content.
  const [notice, setNotice] = useState<string | null>(MESSAGE);
  const [tab, setTab] = useState("home");
  return createElement("main", null,
    createElement(KeptNotice, { message: notice, onDone: () => setNotice(null) }),
    createElement("button", { id: "next", onClick: () => setTab("bills") }, "go"),
    createElement("section", { id: "tab" }, tab));
}

test("the notice is an alert on the page with the server's words and a dismiss button", async () => {
  const { container, unmount } = await mount(createElement(Screen));
  const alert = container.querySelector('[role="alert"]');
  assert.ok(alert, "an alert is on the page");
  assert.equal(alert.querySelector("span")?.textContent, MESSAGE);
  const button = alert.querySelector("button");
  assert.equal(button?.textContent, "I have read this");
  assert.equal(button?.getAttribute("type"), "button");
  await unmount();
});

test("it is still there after the person changes tab, and goes only when they press the button", async () => {
  const { container, dom, unmount } = await mount(createElement(Screen));
  await act(async () => { (container.querySelector("#next") as HTMLElement).click(); });
  assert.equal(container.querySelector("#tab")?.textContent, "bills");
  assert.ok(container.querySelector('[role="alert"]'), "survives the change of tab");
  await act(async () => { (container.querySelector('[role="alert"] button') as HTMLElement).click(); });
  assert.equal(container.querySelector('[role="alert"]'), null, "gone after 'I have read this'");
  assert.equal(container.querySelector("#tab")?.textContent, "bills", "and the screen is otherwise untouched");
  void dom;
  await unmount();
});

test("no message, nothing on the page; and the component never uses a pop-up", async () => {
  const { container, unmount } = await mount(createElement(KeptNotice, { message: null, onDone: () => {} }));
  assert.equal(container.innerHTML, "");
  await unmount();
  const empty = await mount(createElement(KeptNotice, { message: "", onDone: () => {} }));
  assert.equal(empty.container.innerHTML, "", "an empty message must not leave an empty alert box with a button");
  await empty.unmount();
  assert.equal(readFileSync(new URL("../app/kept-notice.tsx", import.meta.url), "utf8").includes("alert("), false);
});

test("the desk puts the server's notice into that banner, in the signed-in shell, and no pop-up is left", () => {
  const desk = readFileSync(new URL("../app/desk.tsx", import.meta.url), "utf8");
  assert.equal(desk.includes("window.alert"), false);
  assert.match(desk, /if \(typeof data\.notice === "string"\) setKeepNotice\(data\.notice\);/);
  assert.match(desk, /<KeptNotice message=\{keepNotice\} onDone=\{\(\) => setKeepNotice\(null\)\} \/>/);
  assert.ok(desk.indexOf("<KeptNotice") > desk.indexOf('<main className={`shell${dock ? " has-dock" : ""}`}>'));
});
