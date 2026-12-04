declare global {
  namespace Cloudflare {
    interface Env {
      FEED: KVNamespace;
    }
  }
}
export {};
