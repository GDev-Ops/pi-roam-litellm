import { thinkingLevelMap, type DiscoveredModel } from "./discover.ts";
export function toModel(
  root: string,
  entry: DiscoveredModel & { name?: string },
) {
  const { vision, efforts, vendor: _vendor, ...rest } = entry;
  return {
    ...rest,
    ...(entry.reasoning && efforts?.length
      ? { thinkingLevelMap: thinkingLevelMap(efforts) }
      : {}),
    name: entry.name ?? entry.id,
    provider: "litellm",
    input: vision ? ["text" as const, "image" as const] : ["text" as const],
    baseUrl: entry.api === "anthropic-messages" ? root : root + "/v1",
  };
}
