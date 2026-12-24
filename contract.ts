import {
  arr,
  bool,
  num,
  nul,
  union,
  oneOf,
  editor,
  method,
  obj,
  str,
} from "@earendil-works/pi-roam/v1";
import {
  ModelProvider,
  type ProviderTypeId,
} from "@earendil-works/pi-roam/v1/providers";
import { litellm } from "./plugin.ts";
export const typeId = "litellm" as ProviderTypeId;
export const messages = litellm.messages({
  en: { title: "LiteLLM", connect: "Connect to LiteLLM" },
});
export const Gateway = litellm.thing("gateway", {
  implements: ModelProvider,
  version: 3,
  make: { atLeast: editor, for: "people" },
  input: obj({ url: str({ min: 1, max: 2048 }) }),
  state: {
    endpoint: str(),
    modelDetails: arr(
      obj({
        id: str(),
        efforts: arr(str()),
        vision: bool(),
        maxTokens: num(),
        api: str(),
      }),
    ),
  },
  methods: {
    budget: method(
      obj({}),
      union([
        obj({ kind: oneOf("ok"), spend: num(), max: union([num(), nul()]) }),
        obj({ kind: oneOf("denied", "unavailable") }),
      ]),
    ),
    connect: method(obj({ key: str({ min: 1, max: 8192 }) })),
  },
  ticks: {
    login: {
      label: messages.message("connect"),
      for: "people",
      gives: ["connect", "budget"],
    },
  },
});
