// Adapted from Artefactory/pi-litellm a581b28. Never return the raw account payload.
import type { FetchLike } from "./discover.ts";
const DENIED_STATUSES = new Set([400, 401, 403, 404, 500]);

export interface Budget {
  spend: number;
  resetAt?: number;
  /** null when there is no spending cap. */
  max: number | null;
}

/** Parses a number from a header or JSON field; blank or non-numeric values give undefined. */
function toNumber(value: unknown): number | undefined {
  if (typeof value === "string" && !value.trim()) return undefined;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Parses `GET /v2/user/info` (`{ spend, max_budget }`) or `GET /user/info`
 * (`{ user_info: { spend, max_budget } }`).
 */
export function parseUserInfo(body: unknown): Budget | undefined {
  if (!body || typeof body !== "object") return undefined;
  const record = body as {
    spend?: unknown;
    max_budget?: unknown;
    user_info?: { spend?: unknown; max_budget?: unknown };
  };
  const info = record.user_info ?? record;
  const spend = toNumber(info?.spend);
  if (spend === undefined) return undefined;
  const raw = (info as { budget_reset_at?: unknown }).budget_reset_at;
  const resetAt = typeof raw === "string" ? Date.parse(raw) : NaN;
  return {
    spend,
    ...(Number.isFinite(resetAt) ? { resetAt } : {}),
    max: toNumber(info?.max_budget) ?? null,
  };
}

/**
 * Queries `/v2/user/info` first and falls back to `/user/info` on 404 (older proxies) or 403
 * (key only allowed the old route).
 * "denied" means a non-transient refusal/error (400/401/403/404/500); undefined is transient.
 */
export async function fetchUserBudget(
  root: string,
  apiKey: string,
  options: { fetch?: FetchLike; signal?: AbortSignal } = {},
): Promise<Budget | "denied" | undefined> {
  const fetchFn = options.fetch ?? fetch;
  const timeout = AbortSignal.timeout(10_000);
  const signal = options.signal
    ? AbortSignal.any([options.signal, timeout])
    : timeout;
  const init: RequestInit = {
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal,
    redirect: "error",
  };
  try {
    let response = await fetchFn(`${root}/v2/user/info`, init);
    // 404: proxy predates /v2. 403: the key's allowed_routes may list only the old path.
    if (response.status === 404 || response.status === 403) {
      response = await fetchFn(`${root}/user/info`, init);
    }
    if (DENIED_STATUSES.has(response.status)) return "denied";
    if (!response.ok) return undefined;
    return parseUserInfo(await response.json());
  } catch {
    return undefined;
  }
}
