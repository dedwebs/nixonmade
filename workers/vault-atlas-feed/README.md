# Vault Atlas NOW LIVE feed Worker

Serves `GET https://nixonmade.com/api/vault-atlas/now-live.json` for the Vault Atlas app.

This is its own Worker (`nixonmade-vault-atlas-feed`). It shares no code, bindings or
secrets with the payments Worker in `../../src`, and it holds no secrets.

## Where the data comes from

`dedwebs/vaultatlas-site` `feed/now-live.json` on `main` stays the single source of truth.
Every 5 minutes a Cron Trigger fetches
`https://raw.githubusercontent.com/dedwebs/vaultatlas-site/main/feed/now-live.json` and:

1. requires HTTP 200, no redirect, at most 256 KiB, valid UTF-8;
2. checks it against `now-live.schema.json` (schemaVersion exactly 1);
3. rejects an `updatedAt` more than 36 h in the future;
4. writes KV only if it is new and its `updatedAt` is later than the copy held.

On a write the old copy moves to `now-live:last-good` and the new one goes to
`now-live:current`. Any failure writes nothing, so the last good copy keeps being served.
A routine run writes nothing at all; KV is written twice per real feed change.

No scraping. No Cloudflare token in GitHub. Expect up to about 12 minutes from merge to
players: raw.githubusercontent.com caches up to 5 min, the cron runs every 5 min, the
response is cacheable for 60 s.

## What a client gets

- `200` with the exact repo bytes, `Content-Type: application/json; charset=utf-8`
- `Cache-Control: public, max-age=60`, a strong `ETag`; `If-None-Match` gives `304`
- `Access-Control-Allow-Origin: *`, methods `GET, HEAD, OPTIONS` only, no credentials
- no cookies; other methods `405`; other paths under the route `404`
- `503` with `Retry-After: 300` and `no-store` only before the first cron run

Logs are live-tail only (`persist: false`) and Logpush is off. The code logs one outcome
line per cron run and nothing about requests.

## One-time setup (Joe)

From a clean worktree of `origin/main`:

```sh
git -C ~/nixonmade fetch origin
git -C ~/nixonmade worktree add ~/nixonmade-deploy-feed origin/main
cd ~/nixonmade-deploy-feed
npm ci
npx wrangler kv namespace create vault-atlas-feed
```

Paste the printed `id` over `REPLACE_WITH_KV_NAMESPACE_ID` in
`workers/vault-atlas-feed/wrangler.jsonc`, commit that through a PR, merge, and pull.
(The id is not a secret.) Deploying with the placeholder fails, which is intended.

## Deploy

```sh
cd ~/nixonmade-deploy-feed
git fetch origin && git checkout --detach origin/main && git status --short   # must be empty
npm ci
npm run typecheck:feed && npm run test:feed
npm run deploy:feed
```

`deploy:feed` creates the route `nixonmade.com/api/vault-atlas/*` and the cron. A route
takes precedence over the nixonmade Custom Domain for that path, so checkout is untouched.
It does not redeploy the payments Worker (`npm run deploy` does that; don't run it here).

The first cron run fills KV within 5 minutes. Then check:

```sh
curl -sI https://nixonmade.com/api/vault-atlas/now-live.json
etag=$(curl -sI https://nixonmade.com/api/vault-atlas/now-live.json | awk -F': ' 'tolower($1)=="etag"{print $2}' | tr -d '\r')
curl -s -o /dev/null -w '%{http_code}\n' -H "If-None-Match: $etag" https://nixonmade.com/api/vault-atlas/now-live.json   # 304
diff <(curl -s https://nixonmade.com/api/vault-atlas/now-live.json) <(curl -s https://raw.githubusercontent.com/dedwebs/vaultatlas-site/main/feed/now-live.json)
npx wrangler tail nixonmade-vault-atlas-feed   # live cron outcome lines
```

Roll back: `npx wrangler delete nixonmade-vault-atlas-feed` removes the Worker, route and
cron; the KV namespace stays until deleted by hand.

## Limits

On the Workers Free plan the account has 100,000 Worker requests a day shared by every
Worker, checkout included, and 100,000 KV reads a day. Every feed request runs the Worker
and reads KV once (a 304 too). The cron adds 288 runs a day and no KV writes unless the
feed changed. If the account goes over the daily request limit, checkout fails too, so
move to Workers Paid before feed traffic gets near that. Free plan allows 5 Cron Triggers
per account; this uses 1.

## Tests

`npm run test:feed` (validation, update decisions, last-good fallback, headers, ETag/304).
