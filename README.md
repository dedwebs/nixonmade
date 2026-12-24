# Nixon Made

Company site for [nixonmade.com](https://nixonmade.com).

Wordmarks live in `public/brand/`.

```bash
npm install
npm run dev      # local
npm run deploy   # Cloudflare Workers + custom domain
npm test         # vitest, Stripe mocked
python3 scripts/build_marks.py   # regenerate marks (needs Fraunces ttf)
```

`npm test` uses `@cloudflare/vitest-plugin`, the maintained replacement for `@cloudflare/vitest-pool-workers`. The old package's last release still bundled the vulnerable dev-dependency tree.

## Stickler (free download and Support links)

Stickler is a free product (`kind: free` in `src/products.ts`). It has no Stripe ids, is never in the paid catalog, and is never matched by a checkout session.

- `GET`/`HEAD /stickler/download` streams the R2 object named by `PRODUCT_STICKLER_KEY` (upload it under the `stickler/` prefix) with `Content-Disposition: attachment` and `PRODUCT_STICKLER_FILENAME`. `no-store`, no edge cache, so the counters see every request. Empty key or missing object answers a plain 503 or 404 page.
- Limits use the `PurchaseGate` Durable Object: `RATE_LIMIT_FREE_IP_PER_HOUR` (default 10, hashed IP) and `RATE_LIMIT_FREE_PER_DAY` (default 2000, worker-wide, file downloads only). Over limit is a 429 with `Retry-After` and a "busy" page. Logs are static outcome codes, never IPs.
- `GET /stickler/support/donate` redirects (302) to `STICKLER_SUPPORT_LINK`, the one pay-what-you-want donation link (live: `plink_1UdJUX9YvevV3dxlxoYUn8Nd`, donor picks $5–$500). `/stickler/support/{5,10,20,other}` are aliases that go to the same link, kept because Stickler 2.0.0 opens them. The var is a Payment Link code or a full `https://buy.stripe.com/<code>` or `https://donate.stripe.com/<code>` URL. The Location is always rebuilt as `https://{buy,donate}.stripe.com/[A-Za-z0-9_]+`, anything else is rejected. Unset or invalid answers 503 "support links aren't set up yet". Other paths fall through to static assets and 404. This id is not part of any product allowlist.
- `/stickler/`, `/stickler/support/` and `/stickler/support/thanks/` are static pages in `public/`.

## Fleet Sheets (free download and Donate link)

Fleet Sheets used to cost $29 and is now free, with the same routes and limits as Stickler (`src/fleet-sheets.ts`).

- `GET`/`HEAD /fleet-sheets/download` streams `PRODUCT_FLEET_SHEETS_KEY`. The key must start with `FleetSheets-`, so a wrong var can't serve a paid file. It has its own daily counter and shares the per-connection one.
- `GET /fleet-sheets/support/donate` redirects to `FLEET_SHEETS_SUPPORT_LINK` (live: `plink_1UpwEn9YvevV3dxlJht5gCzd`, donor picks $5–$500). The Mac app and its docs open this path, so keep it. Unset or invalid answers 503.
- `/fleet-sheets/support/thanks/` is where Stripe sends donors afterwards.
- The product stays in the paid catalog only so earlier buyers' `/thanks` and `/redownload` links still work.

## Verified downloads

Field Kit, Ship Kit, and Fleet Sheets purchases made before it was free are delivered from a private R2 bucket after Stripe confirms the Checkout Session. The bucket is never public. A buyer gets a file link that lasts 15 minutes, and each purchase can be downloaded 5 times.

The Fleet Sheets file is a signed, stapled disk image, not a zip. Field Kit and Ship Kit stay zips.

### Payment Links (do this in Stripe, not in this repo)

This repo cannot change Payment Links. In the Stripe Dashboard, each Payment Link for these products must redirect after payment to:

```text
https://nixonmade.com/thanks?session_id={CHECKOUT_SESSION_ID}
```

Keep the braces. Stripe replaces `{CHECKOUT_SESSION_ID}`. Do not rename the parameter. Do not point the link at a different site. Test-mode links and live-mode links each need that redirect.

The old pages `/field-kit/thanks/` and `/ship-kit/thanks/` still work. If a buyer lands on one of them with a real `session_id`, the worker sends them to `/thanks` on this site only. Anything that is not a checkout session id stays on the old page. There is no redirect to another host.

### What you create in Cloudflare

Workers Paid is required, because the download counter is a Durable Object. The Free plan cannot run Durable Objects. The $5 monthly Workers subscription covers a shop of this size. A handful of purchases will not add a usage bill. See [Cost](#cost) below.

```bash
npx wrangler r2 bucket create nixonmade-downloads
npx wrangler secret put STRIPE_RESTRICTED_KEY
npx wrangler secret put DOWNLOAD_SIGNING_SECRET
npx wrangler secret put STRIPE_WEBHOOK_SECRET
```

Leave the R2 bucket private. Do not turn on the r2.dev public URL and do not add a public custom domain to the bucket.

`wrangler kv namespace create` is not part of setup. KV cannot add to a counter safely: two downloads can both read "4" and both write "5", and the cap of 5 becomes 6. The `PurchaseGate` Durable Object does the read, the check, and the write in one SQLite transaction (`storage.transactionSync`), so those two downloads cannot both pass. The class is created by the migration in `wrangler.jsonc` the next time the worker is deployed. There is no separate create command.

Generate the signing secret with `openssl rand -hex 32`. It must be at least 32 characters. The worker rejects a normal Stripe secret key (`sk_`). It accepts only a restricted key (`rk_test_` or `rk_live_`).

### Stripe restricted key

Create the key in Stripe → Developers → API keys → Restricted keys.

- Checkout Sessions: **Read**
- Nothing else. The key is not used to refund, to list customers, or to search email addresses.

Refunds are not visible on a Checkout Session. `payment_status` stays `paid` after a refund. A signed webhook (`charge.refunded`, `refund.created`, `refund.updated`) records the Payment Intent, and the worker stops downloads for it. Any successful refund, including a partial one, blocks further downloads. A failed or canceled refund does not. The block stays until you clear it; Stripe does not really undo a refund.

Add the endpoint in Stripe → Developers → Webhooks:

```text
https://nixonmade.com/api/stripe/webhook
```

Events: `charge.refunded`, `refund.created`, `refund.updated`, `charge.dispute.created`, and `charge.dispute.funds_withdrawn`. An opened dispute or a dispute that withdraws funds blocks downloads the same way a refund does. The block stays if the dispute is later closed. Put that endpoint's signing secret in `STRIPE_WEBHOOK_SECRET`. Use the test-mode endpoint's secret in `.dev.vars` and the live-mode secret in production. For local testing, the Stripe CLI is free: `stripe listen --forward-to localhost:8787/api/stripe/webhook`, and use the `whsec_` it prints.

The worker also asks Stripe for `payment_intent.latest_charge` on each session read. If that charge is refunded, the download stops immediately. A restricted key with only Checkout Sessions read is not allowed to expand PaymentIntents or Charges, and Stripe answers 403. The worker reads the session again without that expand, remembers the 403 for one hour, and keeps using the webhook above. Later lookups in that hour skip the expanded call instead of making two Stripe calls every time. Granting PaymentIntents read and Charges read on the same restricted key turns the expand into a second check. It is optional. The webhook is what a checkout-sessions-only key relies on.

Optional, in the Cloudflare dashboard: a WAF rate limiting rule for `nixonmade.com` on `/thanks`, `/api/download`, `/api/file`, and `/redownload`. That stops junk before the worker. Custom rate limiting rules depend on the zone plan. The worker still enforces its own limits if you skip the rule.

Production must use the **live** restricted key. A test-mode payment only verifies against a worker that has the **test** restricted key (`wrangler dev` and `.dev.vars`).

### Environment

Secrets (never in `wrangler.jsonc`, never in the browser):

| Name | Where |
| --- | --- |
| `STRIPE_RESTRICTED_KEY` | `wrangler secret put` and `.dev.vars` |
| `DOWNLOAD_SIGNING_SECRET` | `wrangler secret put` and `.dev.vars` |
| `STRIPE_WEBHOOK_SECRET` | `wrangler secret put` and `.dev.vars` |

Copy `.dev.vars.example` to `.dev.vars` for local dev. `.dev.vars` is gitignored.

Vars in `wrangler.jsonc` (not secrets). Empty link and price lists fail closed: a paid session for an unknown id does not get a file.

| Name | Meaning |
| --- | --- |
| `DOWNLOAD_LIMIT` | Successful file transfers per checkout session. Default 5. |
| `DOWNLOAD_TTL_SECONDS` | Life of a file button. Default 900 (15 minutes). |
| `RATE_LIMIT_IP_PER_MINUTE` | Requests per connection. Default 60. Uses `CF-Connecting-IP` only. IPv6 is grouped by /64. A request with no usable address is refused, so missing addresses do not share one bucket. |
| `RATE_LIMIT_SESSION_PER_MINUTE` | Requests per paid session. Default 20. |
| `RATE_LIMIT_STRIPE_IP_PER_MINUTE` | Checkout Session reads for one connection. Default 10. Checked before the shared cap. A buyer refreshing a page, or one client sending fake `cs_` ids, stops here and cannot empty the shared budget. |
| `RATE_LIMIT_STRIPE_PER_MINUTE` | Checkout Session reads for the whole worker. Default 300 per minute. This is the shared budget, raised so many buyers can open `/thanks` and `/api/file` at once. One connection can spend at most the per-IP cap above (10 of these 300). A session id already found valid, missing, or unmatched is remembered for 10 minutes and does not call Stripe or spend either cap. An unpaid session, or a body that is not JSON, is remembered for 30 seconds, because that answer can change. The expanded charge read can add a second call, but only until a 403 is remembered for one hour. |
| `PRODUCT_FIELD_KIT_TEST_LINKS` / `PRODUCT_FIELD_KIT_TEST_PRICES` | Comma-separated `plink_` and `price_` ids for test mode. |
| `PRODUCT_FIELD_KIT_LIVE_LINKS` / `PRODUCT_FIELD_KIT_LIVE_PRICES` | The same, for live mode. Empty until that product is on sale. A live session then fails closed. |
| `PRODUCT_FIELD_KIT_KEY` | Private R2 object key. Default `products/field-kit.zip`. Upload the file later. |
| `PRODUCT_FIELD_KIT_FILENAME` | Name the browser saves. Default `nixonmade-field-kit.zip`. |
| `PRODUCT_FIELD_KIT_TITLE` | Title on the download page. |
| `PRODUCT_SHIP_KIT_*` | Same shape. Put both the $49 kit and the $299 done-for-you ids here if both should deliver the same zip. |
| `PRODUCT_FLEET_SHEETS_LIVE_LINKS` / `PRODUCT_FLEET_SHEETS_LIVE_PRICES` | Live Payment Link `plink_1UVcxz9YvevV3dxlEFkHsQlc` and price `price_1UVcxv9YvevV3dxllPPANBuz`. These are allowlist ids, not secrets. |
| `PRODUCT_FLEET_SHEETS_KEY` | Private R2 object key `FleetSheets-v1.2.2-macOS.dmg` (1.2.2). SHA-256 `34e2e39d9ce14d259cc5262e7ea8da88afa1155e4edd22d6f1c5547f55629c61`, 18496921 bytes. |
| `PRODUCT_FLEET_SHEETS_FILENAME` | Name the browser saves. `nixonmade-fleet-sheets.dmg`. |
| `PRODUCT_FLEET_SHEETS_TITLE` | Title on the download page. Default `Fleet Sheets`. |
| `PRODUCT_MERRY_LEDGER_*` | Merry Ledger, $7 live: Payment Link `plink_1Ufa1V9YvevV3dxl8uWkcjY7`, price `price_1Ufa1L9YvevV3dxlTONS9Qa6`. Private R2 object `products/merry-ledger.zip` (one offline HTML file plus a read-me), saved as `nixonmade-merry-ledger.zip`. No test-mode ids. |

Each product's object key and download filename are set on their own. Both must end in `.zip` or both must end in `.dmg`. A `.zip` is sent as `application/zip`. A `.dmg` is sent as `application/x-apple-diskimage`. `Content-Disposition` is `attachment` with the configured filename. A mismatched pair, or any other suffix, is ignored and that product does not download.

A session matches a product only when its Payment Link id or a line-item price id is on that product's list for the session's own mode. A test id never unlocks a live session. If the link says Field Kit and the price says Ship Kit, nobody gets a file.

Upload the objects when the files exist. Local `wrangler dev` uses a local bucket; add `--local` for that. Omit `--local` to upload to the real private bucket.

```bash
npx wrangler r2 object put nixonmade-downloads/products/field-kit.zip --file=./field-kit.zip --local
npx wrangler r2 object put nixonmade-downloads/products/ship-kit.zip --file=./ship-kit.zip --local
npx wrangler r2 object put nixonmade-downloads/FleetSheets-v1.2.2-macOS.dmg --file=./FleetSheets-v1.2.2-macOS.dmg --local
```

The object keys above are the defaults. If you change `PRODUCT_*_KEY`, upload to that key instead.

### Routes

- `GET /thanks?session_id=cs_...` confirms the payment and shows the button.
- `GET /api/download?session_id=cs_...` returns the same decision as JSON: a path under `/api/file`, the expiry, and how many downloads are left.
- `GET /api/file?t=...` checks the signature, checks Stripe and the refund flag again, then streams the object. The signature is an HMAC-SHA256 compared with a fixed-length XOR loop. The response `Content-Type` follows the file: `application/zip` or `application/x-apple-diskimage`. `Content-Disposition` is `attachment` with that product's filename.
- `GET /redownload` and `POST /redownload` take a checkout session id, or a `nixonmade.com` URL that contains one, and send the browser to `/thanks`.
- `POST /api/stripe/webhook` records refunds.

Responses from these routes set `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and a Content-Security-Policy with `script-src 'none'`. Static pages get nosniff, `X-Frame-Options: DENY`, and a Content-Security-Policy that allows same-origin scripts and the Google font stylesheet. HSTS on `https://nixonmade.com` is `max-age=31536000; includeSubDomains` and does not use preload. The new pages do not load third-party fonts or scripts. `wrangler.jsonc` turns on Workers observability with `redact_query_string` and `logs.persist` set to false, so a tail drops the query string and logs are not stored as a separate product. The worker's own logs are short reason codes. They do not include the session id. Webhook and re-download bodies are capped while they stream, including when the request has no Content-Length.

Each file button may be fetched once more without using a second download, so a browser that asks twice does not burn the cap. Every fetch after that counts. Waiting does not earn another free fetch. Loading `/thanks` again mints a new button. The bookmarked page is the long-lived link. The button is not.

### Re-download, and why there is no email box

The safe option is the checkout session id. It is a long random value Stripe puts in the success URL. Someone who does not have it cannot guess it.

An email form that says "we found your purchase" or "we didn't" tells a stranger which addresses have bought something. An email form that always says the same sentence and then sends a link does not leak that, but it needs an email provider (Resend, Postmark, and the like charge for mail). This shop does not send that mail. No email provider was added.

`/redownload` does not ask for an email. Pasting someone else's address does not say whether they are a customer. If a buyer loses the session id, they email hello@nixonmade.com from the address they paid with and include the Stripe receipt. You look the payment up in the Stripe Dashboard and send them the `/thanks?session_id=cs_...` address. That is a manual step, and it costs nothing.

Stripe's own receipt does not include our download page unless you add a sentence in the Payment Link's after-payment message. Suggested sentence: "Your download stays on the page that opened after payment. Bookmark it."

### TEST checklist

Do this against `npm run dev` with a **test** restricted key in `.dev.vars`, the test Payment Link ids filled in, and a small file uploaded with `--local` (a zip for Field Kit and Ship Kit, a `.dmg` for Fleet Sheets). Use card `4242 4242 4242 4242`. Do not use a live key.

1. **Buy.** Open the test Payment Link. After payment you should land on `/thanks?session_id=cs_test_...`. The page names the product and shows a download button. Bookmark the page.
2. **Download.** The button saves the file: a zip for Field Kit and Ship Kit, and `nixonmade-fleet-sheets.dmg` for Fleet Sheets. `SESSION_ID=cs_test_... npm run e2e:download` checks the same path and checks that a damaged link is rejected.
3. **Expired link.** Wait 15 minutes, then use the old button. It should fail. Refresh the bookmarked `/thanks` page. A new button should work, and it should not have used an extra download if you never successfully fetched the old one.
4. **Download limit.** From the bookmarked page, download, then refresh so you get a new button, and repeat until you have done it 5 times. A second click on the same button does not count. A third click on that same button does. The sixth new button should say the 5 downloads are used.
5. **Re-download.** Open `/redownload`, paste the `cs_test_...` id (or the whole thanks URL), and confirm you land on the download page. The form has no email field. Two made-up email addresses get the same reply.
6. **Refund.** In the Stripe test dashboard, refund the payment. With `stripe listen` forwarding to the local webhook, reload `/thanks`. It should say the purchase could not be opened, the same as a bad link. Or simulate just the worker with `SESSION_ID=... PAYMENT_INTENT=pi_... STRIPE_WEBHOOK_SECRET=... npm run e2e:download -- --simulate-refund`. A real dashboard refund is the one that proves Stripe is reaching the webhook.

`npm test` runs the same cases with Stripe mocked. It does not need a key.

### Cost

- **Workers Paid, $5/month.** Required for the Durable Object. Included usage covers this shop.
- **Durable Objects.** A few storage operations per download. Not a separate monthly fee beyond Workers Paid at this volume.
- **R2.** The private bucket has a free tier (about 10 GB stored, and generous read/write operations). Egress from R2 to the Worker is free. The two zips and the Fleet Sheets disk image stay inside the free tier.
- **KV.** Not used. Do not create a namespace for this.
- **Workers Rate Limiting.** Not used. The same Durable Object enforces the per-IP and per-session limits, so there is no second product to turn on.
- **Stripe.** Reading a Checkout Session and receiving webhooks is included with Stripe. No extra Stripe product.
- **Email.** Not used. No Resend, Postmark, Mailchannels, or similar bill. Lost links are answered by hand from hello@nixonmade.com.
- **Stripe CLI.** Free, and only needed on your machine if you want to forward test webhooks to `wrangler dev`.
