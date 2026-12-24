import {
  arr,
  int,
  type Static,
  bool,
  num,
  opt,
  nul,
  union,
  oneOf,
  editor,
  method,
  obj,
  str,
} from "@earendil-works/pi-roam/v1";
import {
  ModelCost,
  ModelProvider,
  type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { litellm } from "./plugin.ts";
export const typeId = "litellm" as ProviderTypeId;
export const messages = litellm.messages({
  en: { title: "LiteLLM", connect: "Connect to LiteLLM" },
});
export const IntervalSchema = oneOf("manual", "15m", "1h", "6h", "24h");
const limit = int({ min: 1, max: 1000000000 });
export const Preference = obj({
  id: str(),
  hidden: opt(bool()),
  alias: opt(str({ max: 120 })),
  contextWindow: opt(limit),
  maxTokens: opt(limit),
  reasoning: opt(bool()),
  vision: opt(bool()),
  input: opt(num({ min: 0, max: 1000000 })),
  output: opt(num({ min: 0, max: 1000000 })),
});
export type Preference = Static<typeof Preference>;
export const Entry = obj({
  id: str(),
  vendor: opt(str()),
  api: oneOf("anthropic-messages", "openai-completions", "openai-responses"),
  reasoning: bool(),
  vision: bool(),
  contextWindow: num(),
  maxTokens: num(),
  cost: ModelCost,
  efforts: opt(arr(str())),
});
export const Gateway = litellm.thing("gateway", {
  implements: ModelProvider,
  version: 5,
  make: { atLeast: editor, for: "people" },
  input: obj({ url: str({ min: 1, max: 2048 }) }),
  state: {
    endpoint: str(),
    interval: IntervalSchema,
    syncFailed: bool(),
    changes: obj({ added: arr(str()), removed: arr(str()) }),
    modelDetails: arr(obj({ raw: Entry, preference: opt(Preference) })),
  },
  methods: {
    customize: method(Preference),
    visibility: method(obj({ ids: arr(str()), hidden: bool() })),
    setInterval: method(obj({ interval: IntervalSchema })),
    budget: method(
      obj({}),
      union([
        obj({
          kind: oneOf("ok"),
          spend: num(),
          resetAt: opt(num()),
          max: union([num(), nul()]),
        }),
        obj({ kind: oneOf("denied", "unavailable") }),
      ]),
    ),
    connect: method(obj({ key: str({ min: 1, max: 8192 }) })),
  },
  ticks: {
    login: {
      label: messages.message("connect"),
      for: "people",
      gives: ["connect", "budget", "setInterval", "customize", "visibility"],
    },
  },
});
