import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogChanges, dueAt } from "../src/schedule.ts";
test("sync skips manual and unsigned, refreshes stale catalogs and respects failures", () => {
  const now = 1000000000;
  assert.equal(dueAt("manual", now), Infinity);
  assert.equal(dueAt("1h", 0), Infinity);
  assert.equal(dueAt("15m", now), now + 900000);
  assert.ok(dueAt("6h", now - 7 * 3600000) < now);
  assert.equal(dueAt("24h", now - 86400000, now + 60000), now + 60000);
});
test("changes compare gateway IDs, ignoring ordering", () => {
  assert.deepEqual(
    catalogChanges([{ id: "a" }, { id: "b" }], [{ id: "b" }, { id: "c" }]),
    { added: ["c"], removed: ["a"] },
  );
});
