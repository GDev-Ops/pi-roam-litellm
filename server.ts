import { fetchUserBudget } from "./src/budget.ts";
import { toModel } from "./src/mapping.ts";
import {
  arr,
  defineFacet,
  EpochMs,
  type IdOf,
  invalid,
  method,
  num,
  opt,
  obj,
  str,
  ThingId,
  unknown,
  type Static,
} from "@earendil-works/pi-roam/v1";
import {
  DEFAULT_PROMPT_CACHE,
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
import { catalog } from "./src/preferences.ts";
import {
  Gateway,
  typeId,
  IntervalSchema,
  Entry,
  Preference,
} from "./contract.ts";
import { litellm } from "./plugin.ts";
import { discoverModels, normalizeBaseUrl } from "./src/discover.ts";

const preferences = litellm.thingValue(Gateway, "preferences", {
  version: 1,
  schema: arr(Preference),
  empty: [] as Preference[],
});
const State = obj({
  url: str(),
  token: str(),
  at: num(),
  models: arr(Entry),
  changes: opt(obj({ added: arr(str()), removed: arr(str()) })),
});
const empty: Static<typeof State> = { url: "", token: "", at: 0, models: [] };
const saved = litellm.thingValue(Gateway, "catalog", {
  version: 3,
  // Added only optional fields: efforts in v2 and vendor and the last catalog diff in v3.
  migrate: (old, from) => {
    if (from !== 1 && from !== 2)
      throw new Error("Unsupported catalog version");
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
    const prefs = preferences.at(self, thing as IdOf<typeof Gateway>).value;
    return {
      rows: modelRows(
        self,
        self.derive([state, prefs], ([s, p]) =>
          catalog(s.models, p).map(
            ({ id, name, reasoning, contextWindow, cost }) => ({
              model: id as ModelId,
              name,
              reasoning,
              contextWindow,
              cost,
            }),
          ),
        ),
      ),
      definition: async ({ model }) => {
        const { url, models } = state.value;
        const entry = catalog(models, prefs.value).find((m) => m.id === model);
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
    values: [saved, cache, frequency, preferences],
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
      const prefs = preferences.at(self, thing);
      const interval = frequency.at(self, thing);
      const syncFailed = self.writable(false);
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
            return {
              url,
              token: next,
              models,
              at: Date.now(),
              changes:
                newKey === undefined
                  ? catalogChanges(previous, models)
                  : { added: [], removed: [] },
            };
          }, ctx);
          failures = retry = 0;
          syncFailed.set(false);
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
        changes: self.derive(
          [state],
          ([s]) => s.changes ?? { added: [], removed: [] },
        ),
        setInterval: ({ interval: value }, ctx) =>
          interval.update(() => value, ctx),
        modelDetails: self.derive([state, prefs.value], ([s, p]) => {
          const map = new Map(p.map((pref) => [pref.id, pref]));
          return s.models.map((raw) => {
            const preference = map.get(raw.id);
            return { raw, ...(preference ? { preference } : {}) };
          });
        }),
        customize: async (input, ctx) => {
          const raw = state.value.models.find((m) => m.id === input.id);
          if (!raw) throw invalid("args", "Unknown model");
          if (
            input.maxTokens !== undefined &&
            input.maxTokens > (input.contextWindow ?? raw.contextWindow)
          )
            throw invalid("args", "Output exceeds context");
          return prefs.update((list) => {
            const next = list.filter((p) => p.id !== input.id);
            if (Object.keys(input).length > 1) next.push(input);
            return next;
          }, ctx);
        },
        visibility: async ({ ids, hidden }, ctx) => {
          const available = new Set(state.value.models.map((m) => m.id));
          if (ids.some((id) => !available.has(id)))
            throw invalid("args", "Unknown model");
          return prefs.update((list) => {
            const map = new Map(list.map((p) => [p.id, p]));
            for (const id of ids) {
              const { hidden: prior, ...other } = map.get(id) ?? { id };
              if (hidden) map.set(id, { ...other, hidden: true });
              else if (Object.keys(other).length > 1) map.set(id, other);
              else map.delete(id);
            }
            return [...map.values()];
          }, ctx);
        },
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
