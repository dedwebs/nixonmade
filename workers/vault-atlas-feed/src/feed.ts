// Vault Atlas NOW LIVE feed: validate, decide, store, serve.
// The single source of truth is dedwebs/vaultatlas-site feed/now-live.json.
// This Worker never scrapes and never edits the feed; it copies it.

export const FEED_SOURCE_URL =
  "https://raw.githubusercontent.com/dedwebs/vaultatlas-site/main/feed/now-live.json";
export const FEED_PATH = "/api/vault-atlas/now-live.json";
export const KEY_CURRENT = "now-live:current";
export const KEY_LAST_GOOD = "now-live:last-good";
export const MAX_FEED_BYTES = 256 * 1024;
// A feed dated further ahead than this is rejected, so one bad date can't
// lock out every later update. Matches vaultatlas-site validate_feed.py (24 h).
export const MAX_FUTURE_MS = 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export interface StoredMeta {
  etag: string;
  updatedAt: string;
  storedAt: string;
}

export interface StoredFeed {
  body: string;
  meta: StoredMeta;
}

export type Validation = { ok: true; updatedAtMs: number; updatedAt: string } | { ok: false; reason: string };

const DATE_RE =
  /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const CODE_RE = /^(\d{8})?$/;

/** Parse a feed date. Date-only values are midnight in America/New_York. */
export function parseFeedDate(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const m = DATE_RE.exec(value);
  if (!m) return null;
  const [, y, mo, d] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const probe = new Date(Date.UTC(year, month - 1, day));
  if (probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null;
  if (value.length > 10) {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : null;
  }
  return Date.UTC(year, month - 1, day) - newYorkOffsetMs(year, month, day);
}

// Offset of America/New_York from UTC at local midnight of that day, in ms
// (negative: -5 h or -4 h). DST changes at 02:00, so noon UTC gives the
// offset that applies at midnight.
function newYorkOffsetMs(year: number, month: number, day: number): number {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    timeZoneName: "shortOffset",
  });
  const part = fmt
    .formatToParts(new Date(Date.UTC(year, month - 1, day, 4)))
    .find((p) => p.type === "timeZoneName")?.value;
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(part ?? "");
  if (!m) return -5 * 3600_000;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 3600_000 + Number(m[3] ?? 0) * 60_000);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === "string";
const isDate = (v: unknown) => parseFeedDate(v) !== null;
const isNullableDate = (v: unknown) => v === undefined || v === null || isDate(v);

/** Check a feed body against now-live.schema.json (schemaVersion 1). */
export function validateFeed(body: string, nowMs: number): Validation {
  if (new TextEncoder().encode(body).byteLength > MAX_FEED_BYTES) return { ok: false, reason: "too-large" };
  let feed: unknown;
  try {
    feed = JSON.parse(body);
  } catch {
    return { ok: false, reason: "not-json" };
  }
  if (!isObject(feed)) return { ok: false, reason: "not-object" };
  if (feed.schemaVersion !== 1) return { ok: false, reason: "schema-version" };
  const updatedAtMs = parseFeedDate(feed.updatedAt);
  if (updatedAtMs === null) return { ok: false, reason: "updated-at" };
  if (updatedAtMs > nowMs + MAX_FUTURE_MS) return { ok: false, reason: "updated-at-future" };

  if (!Array.isArray(feed.events)) return { ok: false, reason: "events" };
  for (const e of feed.events) {
    if (
      !isObject(e) ||
      !isStr(e.id) ||
      e.id.length === 0 ||
      !isStr(e.title) ||
      !isStr(e.blurb) ||
      !(e.questId === undefined || e.questId === null || isStr(e.questId)) ||
      !isDate(e.start) ||
      !isDate(e.end)
    ) {
      return { ok: false, reason: "event" };
    }
  }

  const s = feed.season;
  if (
    !isObject(s) ||
    !isStr(s.id) ||
    !Number.isInteger(s.number) ||
    !isStr(s.title) ||
    !isStr(s.subtitle) ||
    !isNullableDate(s.start) ||
    !isNullableDate(s.endEstimate)
  ) {
    return { ok: false, reason: "season" };
  }

  const n = feed.nukeCodes;
  if (
    !isObject(n) ||
    !isStr(n.label) ||
    ![n.alpha, n.bravo, n.charlie].every((c) => isStr(c) && CODE_RE.test(c)) ||
    !isNullableDate(n.validFrom) ||
    !isNullableDate(n.validTo) ||
    !(n.sources === undefined || (Array.isArray(n.sources) && n.sources.every(isStr))) ||
    !(n.notes === undefined || n.notes === null || isStr(n.notes))
  ) {
    return { ok: false, reason: "nuke-codes" };
  }
  return { ok: true, updatedAtMs, updatedAt: feed.updatedAt as string };
}

export async function etagFor(body: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `"${hex.slice(0, 32)}"`;
}

async function readStored(kv: KVNamespace, key: string): Promise<StoredFeed | null> {
  const { value, metadata } = await kv.getWithMetadata<StoredMeta>(key, { type: "text", cacheTtl: 60 });
  if (value === null || !isObject(metadata) || !isStr(metadata.etag)) return null;
  return { body: value, meta: metadata };
}

/** The feed to serve: current, else last-good, else nothing. */
export async function loadServedFeed(kv: KVNamespace): Promise<StoredFeed | null> {
  return (await readStored(kv, KEY_CURRENT)) ?? (await readStored(kv, KEY_LAST_GOOD));
}

/** Fetch with a timeout, no redirects and a byte cap. Null on any failure. */
export async function fetchSource(fetcher: typeof fetch, url = FEED_SOURCE_URL): Promise<string | null> {
  let res: Response;
  try {
    res = await fetcher(url, {
      headers: { accept: "application/json", "user-agent": "nixonmade-feed-worker" },
      redirect: "manual",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (res.status !== 200 || !res.body) {
    await res.body?.cancel().catch(() => undefined);
    return null;
  }
  const declared = res.headers.get("content-length");
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_FEED_BYTES)) {
    await res.body.cancel().catch(() => undefined);
    return null;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > MAX_FEED_BYTES) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(merged);
  } catch {
    return null;
  }
}

export type RefreshOutcome =
  | { outcome: "updated"; updatedAt: string }
  | { outcome: "unchanged" }
  | { outcome: "kept-last-good"; reason: string };

/**
 * One cron run. Writes KV only when the source feed is valid and newer than
 * what we hold, or has the same updatedAt with different bytes (a hand fix). On any failure nothing is written, so the stored copy stays.
 */
export async function refreshFeed(kv: KVNamespace, fetcher: typeof fetch, nowMs: number): Promise<RefreshOutcome> {
  const body = await fetchSource(fetcher);
  if (body === null) return { outcome: "kept-last-good", reason: "fetch" };
  const check = validateFeed(body, nowMs);
  if (!check.ok) return { outcome: "kept-last-good", reason: check.reason };

  let current: StoredFeed | null;
  try {
    current = await loadServedFeed(kv);
  } catch {
    return { outcome: "kept-last-good", reason: "kv-read" };
  }
  const etag = await etagFor(body);
  if (current) {
    if (current.meta.etag === etag) return { outcome: "unchanged" };
    const held = validateFeed(current.body, Number.POSITIVE_INFINITY);
    if (held.ok && check.updatedAtMs < held.updatedAtMs) {
      return { outcome: "kept-last-good", reason: "not-newer" };
    }
    // Same updatedAt, different bytes: a hand fix on the repo. Accept it, but
    // never step back to the copy it replaced (a stale raw.githubusercontent
    // cache could still hand us that one for a few minutes).
    if (held.ok && check.updatedAtMs === held.updatedAtMs) {
      let previous: StoredFeed | null;
      try {
        previous = await readStored(kv, KEY_LAST_GOOD);
      } catch {
        return { outcome: "kept-last-good", reason: "kv-read" };
      }
      if (previous && previous.meta.etag === etag) {
        return { outcome: "kept-last-good", reason: "not-newer" };
      }
    }
  }

  const meta: StoredMeta = { etag, updatedAt: check.updatedAt, storedAt: new Date(nowMs).toISOString() };
  try {
    // last-good first: if the second write fails, current is still intact.
    if (current) {
      await kv.put(KEY_LAST_GOOD, current.body, { metadata: current.meta });
    } else {
      await kv.put(KEY_LAST_GOOD, body, { metadata: meta });
    }
    await kv.put(KEY_CURRENT, body, { metadata: meta });
  } catch {
    return { outcome: "kept-last-good", reason: "kv-write" };
  }
  return { outcome: "updated", updatedAt: check.updatedAt };
}

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-allow-headers": "If-None-Match",
  "access-control-expose-headers": "ETag",
  "access-control-max-age": "86400",
};

function baseHeaders(): Headers {
  const h = new Headers(CORS);
  h.set("x-content-type-options", "nosniff");
  h.set("cross-origin-resource-policy", "cross-origin");
  h.set("referrer-policy", "no-referrer");
  return h;
}

export function etagMatches(header: string | null, etag: string): boolean {
  if (header === null) return false;
  if (header.trim() === "*") return true;
  return header.split(",").some((t) => t.trim().replace(/^W\//, "") === etag);
}

/** HTTP handler for the route. Read-only; never sets cookies. */
export async function serve(request: Request, kv: KVNamespace): Promise<Response> {
  const url = new URL(request.url);
  const h = baseHeaders();
  if (url.pathname !== FEED_PATH) {
    h.set("cache-control", "no-store");
    return new Response("Not found\n", { status: 404, headers: h });
  }
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: h });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    h.set("allow", "GET, HEAD, OPTIONS");
    h.set("cache-control", "no-store");
    return new Response("Method not allowed\n", { status: 405, headers: h });
  }
  let feed: StoredFeed | null;
  try {
    feed = await loadServedFeed(kv);
  } catch {
    feed = null;
  }
  if (!feed) {
    h.set("cache-control", "no-store");
    h.set("retry-after", "300");
    return new Response("Feed not available yet\n", { status: 503, headers: h });
  }
  h.set("cache-control", "public, max-age=60");
  h.set("etag", feed.meta.etag);
  if (etagMatches(request.headers.get("if-none-match"), feed.meta.etag)) {
    return new Response(null, { status: 304, headers: h });
  }
  h.set("content-type", "application/json; charset=utf-8");
  return new Response(request.method === "HEAD" ? null : feed.body, { status: 200, headers: h });
}
