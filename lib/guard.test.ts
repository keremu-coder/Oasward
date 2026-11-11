import assert from "node:assert/strict";
import { test } from "node:test";
import { afterMiss, FORGET_MS, FREE_TRIES, LOCK_MS, tooMany, waitMs, type Strikes } from "./guard";

function misses(times: number, start = 0, gap = 1000): Strikes {
  let strikes: Strikes | undefined;
  for (let i = 0; i < times; i++) strikes = afterMiss(strikes, start + i * gap);
  return strikes as Strikes;
}

test("the first few wrong tries are free, then the person is locked", () => {
  const free = misses(FREE_TRIES - 1);
  assert.equal(waitMs(free, 10_000), 0);
  const locked = misses(FREE_TRIES);
  const at = (FREE_TRIES - 1) * 1000;
  assert.equal(waitMs(locked, at), LOCK_MS[0]);
  assert.equal(waitMs(locked, at + LOCK_MS[0]), 0);
});

test("each further wrong try after the lock ends locks for longer, up to a cap", () => {
  let strikes = misses(FREE_TRIES);
  let now = (FREE_TRIES - 1) * 1000;
  const waits: number[] = [LOCK_MS[0]];
  for (let i = 1; i < 8; i++) {
    now += waits[waits.length - 1];
    strikes = afterMiss(strikes, now);
    waits.push(waitMs(strikes, now));
  }
  assert.deepEqual(waits.slice(0, 4), LOCK_MS);
  assert.equal(waits[waits.length - 1], LOCK_MS[LOCK_MS.length - 1]);
});

test("a person who stops guessing for long enough starts fresh", () => {
  const old = misses(FREE_TRIES + 2);
  const later = old.last + FORGET_MS + 1;
  const fresh = afterMiss(old, later);
  assert.equal(fresh.count, 1);
  assert.equal(waitMs(fresh, later), 0);
});

test("waiting out the longest lock does not wipe the record", () => {
  assert.ok(FORGET_MS > LOCK_MS[LOCK_MS.length - 1]);
});

test("the message gives whole minutes and never zero", () => {
  assert.match(tooMany(1), /about 1 minute,/);
  assert.match(tooMany(61_000), /about 2 minutes/);
});
