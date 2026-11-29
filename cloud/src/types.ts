import type { WorkspaceRow } from "./db.js";
import type { Env } from "./env.js";

export interface AppDeps {
  /** Outbound fetch for Dodo, Cloudflare and alert webhooks. Injected in tests. */
  fetch?: typeof fetch;
  now?: () => number;
}

export interface AppEnv {
  Bindings: Env;
  Variables: { workspace: WorkspaceRow };
}
