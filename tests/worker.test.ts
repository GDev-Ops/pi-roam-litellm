import { normalizeContext } from "@earendil-works/pi-ai";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { provider } from "../worker.ts";
import { toModel } from "../src/mapping.ts";
import { fromV1Models } from "../src/discover.ts";

for (const [api, path] of [
  ["anthropic-messages", "messages"],
  ["openai-responses", "responses"],
  ["openai-completions", "chat/completions"],
] as const) {
  test(api + " sends model and key to the configured gateway", async (t) => {
    const seen: unknown[] = [];
    const proxy = createServer(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      seen.push([
        req.url?.split("?")[0],
        req.headers["x-api-key"] ??
          req.headers.authorization?.replace(/^Bearer /, ""),
        JSON.parse(body).model,
      ]);
      // Terminate after transport verification, without simulating generated tokens.
      res
        .writeHead(400, { "Content-Type": "application/json" })
        .end(JSON.stringify({ error: { message: "test end" } }));
    });
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    t.after(() => {
      proxy.close();
    });
    const addr = proxy.address();
    assert(addr && typeof addr !== "string");
    const root = "http://127.0.0.1:" + addr.port + "/gateway";
    const model = toModel(root, { ...fromV1Models(["demo"])[0], api });
    const result = await provider()
      .streamSimple(
        model,
        normalizeContext({
          messages: [{ role: "user", timestamp: 1, content: "test" }],
        }),
        { apiKey: "example", signal: AbortSignal.timeout(6000) },
      )
      .result();
    assert.deepEqual(
      seen,
      [["/gateway/v1/" + path, "example", "demo"]],
      result.errorMessage,
    );
  });
}
