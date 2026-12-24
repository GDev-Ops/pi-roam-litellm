import { thinkingLevelMap, type DiscoveredModel } from "./discover.ts";
export function toModel(root: string, entry: DiscoveredModel) {
  const { vision, efforts, ...rest } = entry;
  return {
    ...rest,
    ...(efforts?.length ? { thinkingLevelMap: thinkingLevelMap(efforts) } : {}),
    name: entry.id,
    provider: "litellm",
    input: vision ? ["text" as const, "image" as const] : ["text" as const],
    baseUrl: entry.api === "anthropic-messages" ? root : root + "/v1",
  };
}
