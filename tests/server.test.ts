import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { BACKGROUND_CONTEXT as c } from "@earendil-works/pi-roam/v1";
import {
  testServer,
  thingsStore,
  owner,
} from "@earendil-works/pi-roam/v1/testing";
import { Gateway } from "../contract.ts";
test("LiteLLM provider on a real isolated Pi Roam server", async (t) => {
  let id = "demo";
  const proxy = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer example" || !id) {
      res.writeHead(503).end();
      return;
    }
    if (req.url === "/model_group/info") {
      res.end(
        JSON.stringify({
          data: [
            { model_group: id, supported_reasoning_efforts: ["low", "medium"] },
          ],
        }),
      );
      return;
    }
    if (req.url === "/v2/user/info") {
      res.end(
        JSON.stringify({
          spend: 4,
          max_budget: 100,
          email: "private@example.test",
          keys: ["private"],
        }),
      );
      return;
    }
    res.end(
      JSON.stringify({
        data: [
          {
            model_name: id,
            model_info: {
              mode: "chat",
              supports_vision: true,
              supports_reasoning: true,
              max_input_tokens: 42424,
            },
          },
        ],
      }),
    );
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
  });
  const addr = proxy.address();
  assert(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port;
  let server = await testServer({ plugins: ["."] }, c);
  t.after(() => server.close(c));
  const store = await thingsStore(server.host, c);
  const principal = await owner(server, c);
  const workspace = store.pi;
  const thing = await store.make(
    {
      kind: Gateway.name,
      workspace,
      name: "Demo",
      input: { url },
      by: { kind: "person", person: principal.person },
    },
    c,
  );
  const check = async (first: boolean) =>
    server.host.root(
      async (ctx) => {
        const ref = await ctx.get(
          Gateway.contract,
          { workspace, thing },
          { readyTimeout: 3000 },
        );
        assert.equal(ref.endpoint.value, url);
        if (first) await ref.connect!({ key: "example" }, ctx);
        else {
          const previous = await ref.models.watch(ctx);
          assert.equal(previous.value.rows[0]?.model, "demo");
          await previous.stop();
          await ref.refreshModels!({}, ctx);
        }
        assert.deepEqual(await ref.budget!({}, ctx), {
          kind: "ok",
          spend: 4,
          max: 100,
        });
        assert.deepEqual(ref.modelDetails.value, [
          {
            id,
            efforts: ["low", "medium"],
            vision: true,
            api: "openai-completions",
            maxTokens: 16384,
          },
        ]);
        await assert.rejects(ref.connect!({ key: "incorrect" }, ctx));
        assert.deepEqual(await ref.budget!({}, ctx), {
          kind: "ok",
          spend: 4,
          max: 100,
        });
        assert.equal(ref.interval.value, first ? "6h" : "manual");
        if (first) await ref.setInterval!({ interval: "manual" }, ctx);
        else
          assert.deepEqual(ref.changes.value, {
            added: ["another"],
            removed: ["demo"],
          });
        const models = await ref.models.watch(ctx);
        try {
          assert.equal(models.value.rows[0]?.model, id);
          assert.equal(models.value.rows[0]?.contextWindow, 42424);
          assert.equal(ref.info.value.status, "signedIn");
          assert(!ref.authorize);
          id = "";
          await assert.rejects(ref.refreshModels!({}, ctx));
          assert.equal(models.value.rows.length, 1);
        } finally {
          await models.stop();
        }
      },
      c,
      { principal },
    );
  // An isolated Pi seeds its vault asynchronously on first boot.
  for (let attempt = 0; ; attempt++) {
    try {
      await check(true);
      break;
    } catch (error) {
      if (
        (error as { code?: string }).code !== "pi.secrets.vault-failed" ||
        attempt >= 30
      )
        throw error;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  server = await server.restart(c);
  id = "another";
  await check(false);
  assert.deepEqual(server.errors, []);
});
