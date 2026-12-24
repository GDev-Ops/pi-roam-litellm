import { test } from "node:test";
import assert from "node:assert/strict";
import { catalog, effective } from "../src/preferences.ts";
import { fromV1Models } from "../src/discover.ts";
import { toModel } from "../src/mapping.ts";
const raw = {
  ...fromV1Models(["route"])[0],
  reasoning: true,
  efforts: ["low"],
  vendor: "openai",
};
test("alias and overrides preserve model identity and do not mutate source", () => {
  const d = effective(raw, {
    id: raw.id,
    alias: "My model",
    contextWindow: 4000,
    vision: true,
    reasoning: false,
    input: 2.5,
  });
  const model = toModel("https://proxy.invalid", d);
  assert.equal(model.id, "route");
  assert.equal(model.name, "My model");
  assert.equal(model.thinkingLevelMap, undefined);
  assert.equal(model.maxTokens, 4000);
  assert.equal(model.cost.input, 2.5);
  assert.equal(raw.cost.input, 0);
  assert.equal(raw.vision, false);
  assert.equal("vendor" in model, false);
});
test("hidden models are excluded until restored; removed models cannot be resurrected", () => {
  assert.deepEqual(catalog([raw], [{ id: "route", hidden: true }]), []);
  assert.deepEqual(catalog([], [{ id: "route", alias: "Alias" }]), []);
  assert.equal(catalog([raw], [])[0].name, "route");
});
