import { toModel } from "./src/mapping.ts";
import {
  arr,
  bool,
  defineFacet,
  EpochMs,
  type IdOf,
  invalid,
  method,
  num,
  obj,
  oneOf,
  str,
  ThingId,
  unknown,
  type Static,
} from "@earendil-works/pi-roam/v1";
import {
  DEFAULT_PROMPT_CACHE,
  ModelCost,
  ModelId,
  type ModelProviderInfo,
  type ModelsRefreshedAt,
  PromptCache,
} from "@earendil-works/pi-roam/v1/providers";
import { thingServer } from "@earendil-works/pi-roam/v1/server";
import {
  ModelDefinitions,
  ModelRows,
  modelRows,
  setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { Gateway, typeId } from "./contract.ts";
import { litellm } from "./plugin.ts";
import { discoverModels, normalizeBaseUrl } from "./src/discover.ts";

const Entry = obj({
  id: str(),
  api: oneOf("anthropic-messages", "openai-completions", "openai-responses"),
  reasoning: bool(),
  vision: bool(),
  contextWindow: num(),
  maxTokens: num(),
  cost: ModelCost,
});
const State = obj({ url: str(), token: str(), at: num(), models: arr(Entry) });
const empty: Static<typeof State> = { url: "", token: "", at: 0, models: [] };
const saved = litellm.thingValue(Gateway, "catalog", {
  version: 1,
  schema: State,
  empty,
});
const cache = litellm.thingValue(Gateway, "prompt-cache", {
  version: 1,
  schema: PromptCache,
  empty: DEFAULT_PROMPT_CACHE,
});
const Catalog = litellm.local("listing", {
  version: 1,
  params: { thing: ThingId },
  members: {
    rows: ModelRows,
    definition: method(obj({ model: ModelId }), unknown()),
  },
});

export default defineFacet((host, part) => {
  host.serve(Catalog, ({ thing }, self) => {
    const state = saved.at(self, thing as IdOf<typeof Gateway>).value;
    return {
      rows: modelRows(
        self,
        self.derive([state], ([s]) =>
          s.models.map(({ id, reasoning, contextWindow, cost }) => ({
            model: id as ModelId,
            name: id,
            reasoning,
            contextWindow,
            cost,
          })),
        ),
      ),
      definition: async ({ model }) => {
        const { url, models } = state.value;
        const entry = models.find((m) => m.id === model);
        if (!entry) return null;
        return toModel(url, entry);
      },
    };
  });
  part.contribute(ModelDefinitions, [
    {
      kind: Gateway.name,
      definition: async (thing, model, ctx) => {
        const listing = await ctx.get(Catalog, { thing });
        return ((await listing.definition({ model }, ctx)) ?? undefined) as
          import("@earendil-works/pi-roam/v1").JsonValue | undefined;
      },
    },
  ]);
  thingServer(host, Gateway, {
    values: [saved, cache],
    making: async ({ thing, input }, ctx) => {
      let url: string;
      try {
        url = normalizeBaseUrl(input.url);
      } catch {
        throw invalid("args", "Use an HTTPS LiteLLM URL or http://localhost");
      }
      await saved.start(thing, { ...empty, url }, ctx);
    },
    implement: ({ thing, self }) => {
      const store = saved.at(self, thing),
        state = store.value,
        settings = cache.at(self, thing);
      const secrets = self.get(Secrets, {});
      const listing = self.get(Catalog, { thing });
      let busy = false;
      type Context = import("@earendil-works/pi-roam/v1").Ctx<
        import("@earendil-works/pi-roam/v1").PiRoamPrincipal
      >;
      async function readKey(token: string, ctx: Context) {
        if (!token) throw invalid("args", "Connect LiteLLM in Settings");
        const bytes = await secrets.get({ thing, token }, ctx);
        try {
          return new TextDecoder().decode(bytes);
        } finally {
          bytes.fill(0);
        }
      }
      async function sync(ctx: Context, newKey?: string) {
        if (busy) throw invalid("args", "Refresh already in progress");
        busy = true;
        try {
          const { url, token } = state.value;
          const key =
            newKey === undefined ? await readKey(token, ctx) : newKey.trim();
          if (!key) throw invalid("args", "Empty key");
          const { models } = await discoverModels(url, key, {
            signal: ctx.abortSignal,
          }).catch(() => {
            throw invalid(
              "args",
              "LiteLLM discovery failed. Check URL, permissions and key.",
            );
          });
          if (!models.length) throw invalid("args", "No chat models returned");
          const next =
            newKey === undefined
              ? token
              : await secrets.put(
                  { thing, value: new TextEncoder().encode(key) },
                  ctx,
                );
          await store.update((current) => {
            if (current.token !== token)
              throw invalid("args", "Credential changed");
            return { url, token: next, models, at: Date.now() };
          }, ctx);
          if (token && token !== next)
            await secrets.remove({ thing, token }, ctx).catch(() => {});
          return null;
        } finally {
          busy = false;
        }
      }
      return {
        endpoint: self.derive([state], ([s]) => s.url),
        info: self.derive([state], ([s]): ModelProviderInfo => ({
          providerType: typeId,
          providerName: "LiteLLM",
          method: "api_key",
          status: s.token ? "signedIn" : "signInAgain",
          catalog: { kind: "listed" },
        })),
        models: self.list("models", listing.rows).value,
        modelsRefreshedAt: self.derive([state], ([s]): ModelsRefreshedAt =>
          s.at ? { kind: "refreshed", at: s.at as EpochMs } : { kind: "none" },
        ),
        connect: ({ key }, ctx) => sync(ctx, key),
        refreshModels: (_args, ctx) => sync(ctx),
        signInAgain: async () => {
          throw invalid("args", "Replace the key in LiteLLM settings");
        },
        authorize: async (_args, ctx) => ({
          auth: { apiKey: await readKey(state.value.token, ctx) },
        }),
        promptCache: settings.value,
        setPromptCache: (change, ctx) => setPromptCache(settings, change, ctx),
      };
    },
  });
});
