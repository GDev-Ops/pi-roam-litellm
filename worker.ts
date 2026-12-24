import { defineFacet, type Provider } from "@earendil-works/pi-roam/v1";
import {
  anthropicMessagesApi,
  openAICompletionsApi,
  openAIResponsesApi,
  type ProviderStreams,
} from "@earendil-works/pi-roam/v1/worker";
import { thingHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { ModelProviderCode } from "@earendil-works/pi-roam/v1/worker/providers";
import { Gateway, typeId } from "./contract.ts";
export function provider(): Provider {
  const streams = new Map<string, ProviderStreams>([
    ["anthropic-messages", anthropicMessagesApi()],
    ["openai-completions", openAICompletionsApi()],
    ["openai-responses", openAIResponsesApi()],
  ]);
  return {
    id: typeId,
    name: "LiteLLM",
    auth: { apiKey: { name: "API key", resolve: async () => undefined } },
    chatApis: [...streams.keys()],
    getModels: () => [],
    stream: (model, context, options) =>
      streams.get(model.api)!.stream(model, context, options),
    streamSimple: (model, context, options) =>
      streams.get(model.api)!.streamSimple(model, context, options),
  };
}
export default defineFacet((_host, self) => {
  thingHarness(self, Gateway);
  self.contribute(ModelProviderCode, [
    { kind: Gateway.name, load: async () => provider() },
  ]);
});
