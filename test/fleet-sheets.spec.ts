import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/index";
import { loadCatalog, loadFreeProduct, matchProduct } from "../src/products";
import { nextIp, request, putProduct } from "./support";

const KEY = "FleetSheets-v1.2.2-macOS.dmg";
const LINK = "https://donate.stripe.com/test_fleet";
type E = Cloudflare.Env;

function withEnv(extra: Record<string, string> = {}): E {
  return { ...env, PRODUCT_FLEET_SHEETS_KEY: KEY, FLEET_SHEETS_SUPPORT_LINK: LINK, ...extra } as E;
}
const call = (e: E, path: string, init: RequestInit = {}) => worker.fetch(request(path, nextIp(), init), e);

describe("/fleet-sheets/download", () => {
  it("streams the disk image to anyone, no checkout", async () => {
    await putProduct(KEY, "dmg-bytes");
    for (const path of ["/fleet-sheets/download", "/fleet-sheets/download/"]) {
      const res = await call(withEnv(), path);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/x-apple-diskimage");
      expect(res.headers.get("content-disposition")).toBe('attachment; filename="nixonmade-fleet-sheets.dmg"');
      expect(res.headers.get("x-robots-tag")).toBe("noindex");
      expect(await res.text()).toBe("dmg-bytes");
    }
  });
  it("never serves a paid product's file, whatever the var says", async () => {
    for (const key of ["products/merry-ledger.zip", "Toolwarden-0.2.0.pkg", "products/fleet-sheets.dmg", "stickler/a.dmg", ""]) {
      const e = withEnv({ PRODUCT_FLEET_SHEETS_KEY: key });
      expect(loadFreeProduct(e, "fleet-sheets"), key).toBeNull();
      expect((await call(e, "/fleet-sheets/download")).status, key).toBe(503);
    }
  });
  it("has its own daily cap, apart from Stickler's", async () => {
    await putProduct(KEY, "x");
    await putProduct("stickler/Stickler.pkg", "x");
    const e = withEnv({ RATE_LIMIT_FREE_PER_DAY: "3" });
    // Two downloads were counted above in this file; run past the cap.
    for (let i = 0; i < 3; i++) await (await call(e, "/fleet-sheets/download")).text();
    expect((await call(e, "/fleet-sheets/download")).status).toBe(429);
    expect((await call(e, "/stickler/download")).status).toBe(200);
  });
  it("keeps earlier buyers' checkout sessions matching", () => {
    const match = matchProduct(loadCatalog(withEnv()), { livemode: true, paymentLinkId: "plink_fleetlive01", priceIds: [] });
    expect(match).toMatchObject({ slug: "fleet-sheets", key: KEY });
  });
});

describe("/fleet-sheets/support", () => {
  it("redirects Donate to the configured link", async () => {
    for (const path of ["/fleet-sheets/support/donate", "/fleet-sheets/support/donate/"]) {
      const res = await call(withEnv(), path);
      expect(res.status).toBe(302);
      expect(res.headers.get("location")).toBe(LINK);
    }
  });
  it("uses the live donation link from wrangler.jsonc", async () => {
    const res = await call(env as E, "/fleet-sheets/support/donate");
    expect(res.headers.get("location")).toBe("https://donate.stripe.com/6oUbIVepj29k5bv3gZeQM06");
  });
  it("answers 503 naming Fleet Sheets when the link is unset or unsafe", async () => {
    for (const link of ["", "https://evil.com/x"]) {
      const res = await call(withEnv({ FLEET_SHEETS_SUPPORT_LINK: link }), "/fleet-sheets/support/donate");
      expect(res.status).toBe(503);
      expect(res.headers.get("location")).toBeNull();
      expect(await res.text()).toContain("Back to Fleet Sheets");
    }
  });
  it("serves the thank-you page, out of search", async () => {
    const res = await call(withEnv(), "/fleet-sheets/support/thanks/");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toContain("noindex");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await res.text()).toContain("Download Fleet Sheets");
  });
});

describe("Fleet Sheets pages", () => {
  it("offer the free download and Donate, with no price or checkout left", async () => {
    for (const path of ["/", "/fleet-sheets/"]) {
      const html = await (await call(withEnv(), path)).text();
      expect(html, path).toContain('href="/fleet-sheets/download"');
      expect(html, path).toContain('<a class="btn btn-secondary" href="/fleet-sheets/support/donate">Donate</a>');
      expect(html, path).not.toMatch(/\$29|buy\.stripe\.com|donate\.stripe\.com/);
    }
    const docs = await (await call(withEnv(), "/docs/fleet-sheets/")).text();
    expect(docs).not.toMatch(/\$29|per\s+license|purchase/);
  });
});
