import { fetchUserBudget } from "./src/budget.ts";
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
  opt,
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
  CheckSchedule,
  ModelRows,
  modelRows,
  setPromptCache,
} from "@earendil-works/pi-roam/v1/server/providers";
import { Secrets } from "@earendil-works/pi-roam/v1/server/secrets";
import { dueAt, catalogChanges } from "./src/schedule.ts";
import { Gateway, typeId, IntervalSchema } from "./contract.ts";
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
  efforts: opt(arr(str())),
});
const State = obj({ url: str(), token: str(), at: num(), models: arr(Entry) });
const empty: Static<typeof State> = { url: "", token: "", at: 0, models: [] };
const saved = litellm.thingValue(Gateway, "catalog", {
  version: 2,
  // v1 rows already satisfy v2: efforts is absent until the next successful refresh.
  migrate: (old, from) => {
    if (from !== 1) throw new Error("Unsupported catalog version");
    return old as Static<typeof State>;
  },
  schema: State,
  empty,
});
const frequency = litellm.thingValue(Gateway, "frequency", {
  version: 1,
  schema: IntervalSchema,
  empty: "6h" as const,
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
    values: [saved, cache, frequency],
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
      const interval = frequency.at(self, thing);
      const syncFailed = self.writable(false);
      const changes = self.writable<{ added: string[]; removed: string[] }>({
        added: [],
        removed: [],
      });
      const schedule = new CheckSchedule();
      let failures = 0,
        retry = 0;
      const plan = () =>
        schedule.dueAt(dueAt(interval.value.value, state.value.at, retry));
      self.on(interval.value, async () => {
        retry = 0;
        plan();
      });
      self.on(state, async () => plan());
      self.onLive(async (ctx) => {
        plan();
        await schedule.run(async () => {
          if (busy) {
            schedule.dueIn(30000);
            return;
          }
          try {
            await sync(ctx);
          } catch {
            if (ctx.abortSignal?.aborted) return;
            syncFailed.set(true);
            retry =
              Date.now() +
              Math.min(3600000, 60000 * 2 ** Math.min(6, failures++));
          }
          plan();
        }, ctx);
      });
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
          const { url, token, models: previous } = state.value;
          const key =
            newKey === undefined ? await readKey(token, ctx) : newKey.trim();
          if (!key) throw invalid("args", "Empty key");
          const { models } = await discoverModels(url, key, {
            signal: ctx.abortSignal,
          }).catch((error) => {
            const status =
              error instanceof Error
                ? /HTTP (\d{3})$/.exec(error.message)?.[1]
                : undefined;
            if (status === "401" || status === "403")
              throw invalid(
                "args",
                "LiteLLM: access denied. Check the key and its permissions.",
              );
            if (status)
              throw invalid("args", "LiteLLM discovery: HTTP " + status);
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
          failures = retry = 0;
          syncFailed.set(false);
          changes.set(
            newKey === undefined
              ? catalogChanges(previous, models)
              : { added: [], removed: [] },
          );
          plan();
          if (token && token !== next)
            await secrets.remove({ thing, token }, ctx).catch(() => {});
          return null;
        } finally {
          busy = false;
        }
      }
      return {
        interval: interval.value,
        syncFailed: self.derive([syncFailed], ([v]) => v),
        changes: self.derive([changes], ([v]) => v),
        setInterval: ({ interval: value }, ctx) =>
          interval.update(() => value, ctx),
        modelDetails: self.derive([state], ([s]) =>
          s.models.map(({ id, efforts, vision, maxTokens, api }) => ({
            id,
            efforts: efforts ?? [],
            vision,
            maxTokens,
            api,
          })),
        ),
        budget: async (_args, ctx) => {
          const { url, token } = state.value;
          const result = await fetchUserBudget(url, await readKey(token, ctx), {
            signal: ctx.abortSignal,
          });
          if (state.value.token !== token || result === undefined)
            return { kind: "unavailable" as const };
          if (result === "denied") return { kind: "denied" as const };
          return { kind: "ok" as const, ...result };
        },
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
