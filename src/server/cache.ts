import "@/lib/server-only-shim";

/**
 * Short-lived cache for heavy reads (portfolio history, bot stats…). Within `ttlMs` the same key returns the same answer,
 * and concurrent requests for a key share one query instead of each taking a database connection.
 */
const store = new Map<string, { at: number; v: Promise<unknown> }>();
export function cached<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const now = Date.now(), hit = store.get(key);
  if (hit && now - hit.at < ttlMs) return hit.v as Promise<T>;
  const v = fn().catch((e) => { store.delete(key); throw e; });
  store.set(key, { at: now, v });
  if (store.size > 5000) for (const [k, x] of store) if (now - x.at > 60_000) store.delete(k);
  return v;
}
/** Drop a user's cached answers (after they change something). */
export function bust(prefix: string) { for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k); }
