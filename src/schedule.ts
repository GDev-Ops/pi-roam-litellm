export const intervals = {
  manual: 0,
  "15m": 15,
  "1h": 60,
  "6h": 360,
  "24h": 1440,
} as const;
export type Interval = keyof typeof intervals;
export function dueAt(interval: Interval, last: number, retry = 0) {
  return intervals[interval] && last
    ? Math.max(last + intervals[interval] * 60000, retry)
    : Infinity;
}
export function catalogChanges(
  previous: { id: string }[],
  next: { id: string }[],
) {
  const before = new Set(previous.map((m) => m.id)),
    after = new Set(next.map((m) => m.id));
  return {
    added: [...after].filter((id) => !before.has(id)),
    removed: [...before].filter((id) => !after.has(id)),
  };
}
