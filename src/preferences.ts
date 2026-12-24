import type { Preference } from "../contract.ts";
import type { DiscoveredModel } from "./discover.ts";

// Preserve the gateway id and route. An output cap cannot exceed the effective context.
export function effective(raw: DiscoveredModel, p?: Preference) {
  const contextWindow = p?.contextWindow ?? raw.contextWindow;
  const reasoning = p?.reasoning ?? raw.reasoning;
  return {
    ...raw,
    name: p?.alias?.trim() || raw.id,
    contextWindow,
    maxTokens: Math.min(p?.maxTokens ?? raw.maxTokens, contextWindow),
    vision: p?.vision ?? raw.vision,
    reasoning,
    cost: {
      ...raw.cost,
      input: p?.input ?? raw.cost.input,
      output: p?.output ?? raw.cost.output,
    },
  };
}
export function catalog(models: DiscoveredModel[], prefs: Preference[]) {
  const byId = new Map(prefs.map((p) => [p.id, p]));
  return models.flatMap((raw) => {
    const pref = byId.get(raw.id);
    return pref?.hidden ? [] : [effective(raw, pref)];
  });
}
