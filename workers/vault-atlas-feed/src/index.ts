import { refreshFeed, serve } from "./feed";

export interface Env {
  FEED: KVNamespace;
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return serve(request, env.FEED);
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      refreshFeed(env.FEED, fetch, Date.now()).then((result) => {
        // Outcome only: no request data, no IPs. Logs are not persisted.
        console.log(JSON.stringify({ job: "vault-atlas-feed", ...result }));
      }),
    );
  },
} satisfies ExportedHandler<Env>;
