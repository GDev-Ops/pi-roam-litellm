import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchUserBudget, parseUserInfo } from "../src/budget.ts";
test("budget parses numeric strings and null caps, never assumes missing spend is zero", () => {
  assert.deepEqual(parseUserInfo({ spend: "0", max_budget: "120.25" }), {
    spend: 0,
    max: 120.25,
  });
  assert.deepEqual(
    parseUserInfo({ user_info: { spend: "84.50", max_budget: null } }),
    { spend: 84.5, max: null },
  );
  for (const spend of [undefined, {}, null, " ", Infinity])
    assert.equal(parseUserInfo({ spend }), undefined);
});
test("legacy budget fallback uses same credentials and refuses redirects", async () => {
  const paths: string[] = [];
  const result = await fetchUserBudget("https://proxy.invalid", "demo", {
    fetch: async (url, init) => {
      paths.push(url);
      assert.equal(init?.redirect, "error");
      assert.equal(
        new Headers(init?.headers).get("authorization"),
        "Bearer demo",
      );
      return paths.length === 1
        ? new Response(null, { status: 403 })
        : Response.json({
            user_info: { spend: 45, max_budget: 40 },
            keys: ["secret"],
          });
    },
  });
  assert.deepEqual(paths, [
    "https://proxy.invalid/v2/user/info",
    "https://proxy.invalid/user/info",
  ]);
  assert.deepEqual(result, { spend: 45, max: 40 });
});
test("refusal or outage returns no proxy diagnostics", async () => {
  for (const status of [401, 403, 503])
    assert.equal(
      await fetchUserBudget("https://proxy.invalid", "demo", {
        fetch: async () => new Response("secret", { status }),
      }),
      status === 503 ? undefined : "denied",
    );
});
test("only a valid budget reset is included", () => {
  const iso = "2026-08-01T00:00:00Z";
  assert.equal(
    parseUserInfo({ spend: 1, budget_reset_at: iso })?.resetAt,
    Date.parse(iso),
  );
  assert.equal(
    parseUserInfo({ spend: 1, budget_reset_at: "never" })?.resetAt,
    undefined,
  );
});
