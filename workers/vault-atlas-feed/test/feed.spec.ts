import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  etagFor,
  etagMatches,
  FEED_SOURCE_URL,
  KEY_CURRENT,
  KEY_LAST_GOOD,
  MAX_FEED_BYTES,
  parseFeedDate,
  refreshFeed,
  serve,
  validateFeed,
} from "../src/feed";
import fixture from "./now-live.fixture.json";

const NOW = Date.parse("2026-12-03T12:00:00Z");
const URL_FEED = "https://nixonmade.com/api/vault-atlas/now-live.json";

function feed(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...structuredClone(fixture), ...overrides }, null, 2);
}

function source(body: string | null, init: ResponseInit = { status: 200 }): typeof fetch {
  const calls: string[] = [];
  const fn = (async (input: RequestInfo | URL) => {
    calls.push(String(input));
    if (body === null) throw new Error("network down");
    return new Response(body, init);
  }) as typeof fetch;
  return Object.assign(fn, { calls });
}

async function clearKv() {
  await env.FEED.delete(KEY_CURRENT);
  await env.FEED.delete(KEY_LAST_GOOD);
}

describe("parseFeedDate", () => {
  it("reads instants with offsets", () => {
    expect(parseFeedDate("2026-12-03T00:30:00Z")).toBe(Date.parse("2026-12-03T00:30:00Z"));
    expect(parseFeedDate("2026-12-03T12:00:00.250-05:00")).toBe(Date.parse("2026-12-03T17:00:00.250Z"));
  });

  it("reads date-only as New York midnight in winter and summer", () => {
    expect(parseFeedDate("2026-12-03")).toBe(Date.parse("2026-12-03T05:00:00Z"));
    expect(parseFeedDate("2026-07-04")).toBe(Date.parse("2026-07-04T04:00:00Z"));
  });

  it("rejects bad dates", () => {
    for (const bad of ["2026-13-01", "2026-02-30", "2026-12-03T10:00:00", "yesterday", "", 20261203, null]) {
      expect(parseFeedDate(bad)).toBeNull();
    }
  });
});

describe("validateFeed", () => {
  it("accepts the real repo feed", () => {
    const r = validateFeed(feed(), NOW);
    expect(r).toEqual({ ok: true, updatedAt: "2026-12-03T00:30:00Z", updatedAtMs: Date.parse("2026-12-03T00:30:00Z") });
  });

  it.each([
    ["not json", "{", "not-json"],
    ["array", "[]", "not-object"],
    ["schema 2", feed({ schemaVersion: 2 }), "schema-version"],
    ["schema string", feed({ schemaVersion: "1" }), "schema-version"],
    ["no updatedAt", feed({ updatedAt: undefined }), "updated-at"],
    ["far future", feed({ updatedAt: "2026-12-10T00:00:00Z" }), "updated-at-future"],
    ["25 h ahead", feed({ updatedAt: "2026-12-04T13:00:00Z" }), "updated-at-future"],
    ["events not array", feed({ events: {} }), "events"],
    ["event missing id", feed({ events: [{ title: "x", blurb: "y", start: "2026-12-01", end: "2026-12-02" }] }), "event"],
    ["event bad end", feed({ events: [{ id: "a", title: "x", blurb: "y", start: "2026-12-01", end: "soon" }] }), "event"],
    ["season number", feed({ season: { ...fixture.season, number: "27" } }), "season"],
    ["empty season", feed({ season: null }), "season"],
    ["short code", feed({ nukeCodes: { ...fixture.nukeCodes, alpha: "1234" } }), "nuke-codes"],
    ["sources wrong", feed({ nukeCodes: { ...fixture.nukeCodes, sources: [1] } }), "nuke-codes"],
  ])("rejects %s", (_name, body, reason) => {
    expect(validateFeed(body, NOW)).toEqual({ ok: false, reason });
  });

  it("accepts a feed dated up to 24 h ahead", () => {
    expect(validateFeed(feed({ updatedAt: "2026-12-04T11:00:00Z" }), NOW).ok).toBe(true);
    expect(validateFeed(feed({ updatedAt: "2026-12-04T12:00:00Z" }), NOW).ok).toBe(true);
  });

  it("accepts blank codes and null optional dates", () => {
    const body = feed({
      nukeCodes: { label: "Unknown", alpha: "", bravo: "", charlie: "", validFrom: null, validTo: null },
      events: [],
    });
    expect(validateFeed(body, NOW).ok).toBe(true);
  });

  it("rejects a body over the size cap", () => {
    const big = feed({ padding: "x".repeat(MAX_FEED_BYTES) });
    expect(validateFeed(big, NOW)).toEqual({ ok: false, reason: "too-large" });
  });
});

describe("refreshFeed", () => {
  beforeEach(clearKv);

  it("stores the first valid feed as current and last-good", async () => {
    const body = feed();
    const fetcher = source(body);
    expect(await refreshFeed(env.FEED, fetcher, NOW)).toEqual({ outcome: "updated", updatedAt: fixture.updatedAt });
    expect((fetcher as unknown as { calls: string[] }).calls).toEqual([FEED_SOURCE_URL]);
    expect(await env.FEED.get(KEY_CURRENT)).toBe(body);
    expect(await env.FEED.get(KEY_LAST_GOOD)).toBe(body);
  });

  it("does nothing when the feed is unchanged", async () => {
    await refreshFeed(env.FEED, source(feed()), NOW);
    expect(await refreshFeed(env.FEED, source(feed()), NOW)).toEqual({ outcome: "unchanged" });
  });

  it("moves the old copy to last-good on a newer feed", async () => {
    const first = feed();
    const second = feed({ updatedAt: "2026-12-03T06:00:00Z" });
    await refreshFeed(env.FEED, source(first), NOW);
    expect((await refreshFeed(env.FEED, source(second), NOW)).outcome).toBe("updated");
    expect(await env.FEED.get(KEY_CURRENT)).toBe(second);
    expect(await env.FEED.get(KEY_LAST_GOOD)).toBe(first);
  });

  it("refuses an older feed", async () => {
    const first = feed();
    await refreshFeed(env.FEED, source(first), NOW);
    const older = feed({ updatedAt: "2026-12-02T00:00:00Z" });
    expect(await refreshFeed(env.FEED, source(older), NOW)).toEqual({ outcome: "kept-last-good", reason: "not-newer" });
    expect(await env.FEED.get(KEY_CURRENT)).toBe(first);
  });

  it("accepts a same-dated hand fix and serves it with a new ETag", async () => {
    const first = feed();
    const fixed = feed({ events: [] });
    await refreshFeed(env.FEED, source(first), NOW);
    expect(await refreshFeed(env.FEED, source(fixed), NOW)).toEqual({ outcome: "updated", updatedAt: fixture.updatedAt });
    expect(await env.FEED.get(KEY_CURRENT)).toBe(fixed);
    expect(await env.FEED.get(KEY_LAST_GOOD)).toBe(first);
    const res = await serve(new Request(URL_FEED), env.FEED);
    expect(res.headers.get("etag")).toBe(await etagFor(fixed));
    expect(res.headers.get("etag")).not.toBe(await etagFor(first));
  });

  it("does not step back to the copy a same-dated fix replaced", async () => {
    const first = feed();
    const fixed = feed({ events: [] });
    await refreshFeed(env.FEED, source(first), NOW);
    await refreshFeed(env.FEED, source(fixed), NOW);
    expect(await refreshFeed(env.FEED, source(first), NOW)).toEqual({ outcome: "kept-last-good", reason: "not-newer" });
    expect(await env.FEED.get(KEY_CURRENT)).toBe(fixed);
  });

  it("refuses an older feed even after a same-dated fix", async () => {
    await refreshFeed(env.FEED, source(feed()), NOW);
    await refreshFeed(env.FEED, source(feed({ events: [] })), NOW);
    const older = feed({ updatedAt: "2026-12-02T23:00:00Z", events: [] , season: { ...fixture.season, title: "old" } });
    expect(await refreshFeed(env.FEED, source(older), NOW)).toEqual({ outcome: "kept-last-good", reason: "not-newer" });
  });

  it.each([
    ["network error", source(null), "fetch"],
    ["404", source("nope", { status: 404 }), "fetch"],
    ["redirect", source("", { status: 302, headers: { location: "https://evil.example/" } }), "fetch"],
    ["oversized declared length", source("{}", { status: 200, headers: { "content-length": String(MAX_FEED_BYTES + 1) } }), "fetch"],
    ["truncated json", source(feed().slice(0, 100)), "not-json"],
    ["empty object", source("{}"), "schema-version"],
  ])("keeps last-good on %s", async (_name, fetcher, reason) => {
    const good = feed();
    await refreshFeed(env.FEED, source(good), NOW);
    expect(await refreshFeed(env.FEED, fetcher, NOW)).toEqual({ outcome: "kept-last-good", reason });
    expect(await env.FEED.get(KEY_CURRENT)).toBe(good);
    expect(await env.FEED.get(KEY_LAST_GOOD)).toBe(good);
  });

  it("writes nothing when the first fetch fails", async () => {
    await refreshFeed(env.FEED, source(null), NOW);
    expect(await env.FEED.get(KEY_CURRENT)).toBeNull();
    expect(await env.FEED.get(KEY_LAST_GOOD)).toBeNull();
  });
});

describe("serve", () => {
  beforeEach(clearKv);

  it("answers 503 no-store before the first cron run", async () => {
    const res = await serve(new Request(URL_FEED), env.FEED);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("retry-after")).toBe("300");
  });

  it("serves the stored bytes with cache, ETag and read-only CORS, and no cookies", async () => {
    const body = feed();
    await refreshFeed(env.FEED, source(body), NOW);
    const res = await serve(new Request(URL_FEED, { headers: { origin: "https://example.com" } }), env.FEED);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(body);
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("public, max-age=60");
    expect(res.headers.get("etag")).toBe(await etagFor(body));
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toBe("GET, HEAD, OPTIONS");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("answers 304 on a matching If-None-Match", async () => {
    const body = feed();
    await refreshFeed(env.FEED, source(body), NOW);
    const etag = await etagFor(body);
    for (const inm of [etag, `W/${etag}`, `"other", ${etag}`, "*"]) {
      const res = await serve(new Request(URL_FEED, { headers: { "if-none-match": inm } }), env.FEED);
      expect(res.status).toBe(304);
      expect(res.headers.get("etag")).toBe(etag);
      expect(res.headers.get("cache-control")).toBe("public, max-age=60");
      expect(await res.text()).toBe("");
    }
    const stale = await serve(new Request(URL_FEED, { headers: { "if-none-match": '"old"' } }), env.FEED);
    expect(stale.status).toBe(200);
  });

  it("falls back to last-good when current is missing", async () => {
    const body = feed();
    await refreshFeed(env.FEED, source(body), NOW);
    await env.FEED.delete(KEY_CURRENT);
    const res = await serve(new Request(URL_FEED), env.FEED);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(body);
  });

  it("HEAD has headers but no body; OPTIONS is 204; writes are 405", async () => {
    await refreshFeed(env.FEED, source(feed()), NOW);
    const head = await serve(new Request(URL_FEED, { method: "HEAD" }), env.FEED);
    expect(head.status).toBe(200);
    expect(head.headers.get("etag")).not.toBeNull();
    expect(await head.text()).toBe("");
    expect((await serve(new Request(URL_FEED, { method: "OPTIONS" }), env.FEED)).status).toBe(204);
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      const res = await serve(new Request(URL_FEED, { method, body: method === "DELETE" ? null : "{}" }), env.FEED);
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("GET, HEAD, OPTIONS");
    }
  });

  it("404s other paths under the route", async () => {
    await refreshFeed(env.FEED, source(feed()), NOW);
    for (const path of ["/api/vault-atlas/", "/api/vault-atlas/now-live.json/", "/api/vault-atlas/other.json"]) {
      expect((await serve(new Request(`https://nixonmade.com${path}`), env.FEED)).status).toBe(404);
    }
  });
});

describe("etagMatches", () => {
  it("handles lists, weak tags and absence", () => {
    expect(etagMatches(null, '"a"')).toBe(false);
    expect(etagMatches('"b"', '"a"')).toBe(false);
    expect(etagMatches(' "b" , W/"a"', '"a"')).toBe(true);
  });
});
