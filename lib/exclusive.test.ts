import assert from "node:assert/strict";
import { test } from "node:test";
import { exclusive } from "./exclusive";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function bump(book: { n: number }, lock: boolean): Promise<void> {
  const job = async () => {
    const seen = book.n;
    await wait(5);
    book.n = seen + 1;
  };
  if (lock) await exclusive("book", job);
  else await job();
}

test("without the lock two saves at once lose one, with it none are lost", async () => {
  const loose = { n: 0 };
  await Promise.all([bump(loose, false), bump(loose, false), bump(loose, false)]);
  assert.ok(loose.n < 3, "this shows the problem the lock prevents");
  const tight = { n: 0 };
  await Promise.all([bump(tight, true), bump(tight, true), bump(tight, true)]);
  assert.equal(tight.n, 3);
});

test("a job that fails does not block the ones behind it", async () => {
  const failing = exclusive("k", async () => {
    throw new Error("boom");
  });
  await assert.rejects(failing, /boom/);
  assert.equal(await exclusive("k", async () => "next"), "next");
});

test("different keys do not wait for each other", async () => {
  const order: string[] = [];
  const slow = exclusive("a", async () => {
    await wait(30);
    order.push("slow");
  });
  const quick = exclusive("b", async () => {
    order.push("quick");
  });
  await Promise.all([slow, quick]);
  assert.deepEqual(order, ["quick", "slow"]);
});
