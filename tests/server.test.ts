import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { BACKGROUND_CONTEXT as c, until } from "@earendil-works/pi-roam/v1";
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
              litellm_provider: "openai",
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
          assert.equal(previous.value.rows[0]?.name, "Custom");
          assert.equal(previous.value.rows[0]?.contextWindow, 32000);
          await previous.stop();
          await ref.refreshModels!({}, ctx);
        }
        assert.deepEqual(await ref.budget!({}, ctx), {
          kind: "ok",
          spend: 4,
          max: 100,
        });
        const raw = ref.modelDetails.value[0].raw;
        assert.equal(raw.id, id);
        assert.equal(raw.vendor, "openai");
        assert.deepEqual(raw.efforts, ["low", "medium"]);
        assert.equal(raw.vision, true);
        assert.equal(raw.api, "openai-completions");
        assert.equal(raw.maxTokens, 16384);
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
          await assert.rejects(
            ref.customize!({ id, contextWindow: 10, maxTokens: 20 }, ctx),
          );
          await ref.customize!(
            { id, alias: "Custom", contextWindow: 32000 },
            ctx,
          );
          await ref.visibility!({ ids: [id], hidden: true }, ctx);
          await until(ref.models, (x) => x.rows.length === 0, ctx);
          assert.equal(ref.modelDetails.value[0].raw.contextWindow, 42424);
          assert.equal(ref.modelDetails.value[0].preference?.hidden, true);
          await ref.visibility!({ ids: [id], hidden: false }, ctx);
          await ref.refreshModels!({}, ctx);
          const shown = await until(
            ref.models,
            (x) => x.rows[0]?.name === "Custom",
            ctx,
          );
          assert.equal(shown.rows[0]?.model, id);
          assert.equal(shown.rows[0]?.name, "Custom");
          assert.equal(shown.rows[0]?.contextWindow, 32000);
          if (!first) {
            await ref.customize!({ id }, ctx);
            await until(ref.models, (x) => x.rows[0]?.name === id, ctx);
          }
          id = "";
          await assert.rejects(ref.refreshModels!({}, ctx));
          assert.equal(
            (await until(ref.models, (x) => x.rows.length === 1, ctx)).rows[0]
              ?.model,
            raw.id,
          );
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
