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
    res.end(
      JSON.stringify({
        data: [
          {
            model_name: id,
            model_info: {
              mode: "chat",
              supports_vision: true,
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
  const server = await testServer({ plugins: ["."] }, c);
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
        else await ref.refreshModels!({}, ctx);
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
  id = "another";
  await check(false);
  assert.deepEqual(server.errors, []);
});
