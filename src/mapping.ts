import type { DiscoveredModel } from "./discover.ts";
export function toModel(root: string, entry: DiscoveredModel) {
  const { vision, ...rest } = entry;
  return {
    ...rest,
    name: entry.id,
    provider: "litellm",
    input: vision ? ["text" as const, "image" as const] : ["text" as const],
    baseUrl: entry.api === "anthropic-messages" ? root : root + "/v1",
  };
}
