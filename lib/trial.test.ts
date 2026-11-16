import assert from "node:assert/strict";
import { test } from "node:test";
import { TRIAL_DAYS, trialLeft, trialSentence } from "./trial";

test("a licence ends the trial, and day 91 stops a new release", () => {
  assert.equal(trialLeft("2026-01-01", "2026-01-01", false), TRIAL_DAYS);
  assert.equal(trialLeft("2026-01-01", "2026-03-31", false), 1);
  const ended = trialLeft("2026-01-01", "2026-04-02", false);
  assert.equal(ended !== null && ended < 0, true);
  assert.equal(trialLeft("2026-01-01", "2026-04-02", true), null);
  assert.match(trialSentence(12), /12 days/);
  assert.match(trialSentence(-1), /bills stay/);
  assert.match(trialSentence(null), /not a cut/);
  assert.equal(trialSentence(12).includes("%"), false);
});
