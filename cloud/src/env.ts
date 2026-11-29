export interface Env {
  DB: D1Database;
  /** Public origin of the dashboard, e.g. https://cloud.bindwise.dev. Used for CORS and return URLs. */
  APP_URL: string;
  /** Dodo Payments API host. Defaults to test mode. */
  DODO_API_BASE?: string;
  DODO_PRODUCT_TEAM: string;
  DODO_PRODUCT_BUSINESS: string;
  /** Secrets */
  DODO_API_KEY?: string;
  DODO_WEBHOOK_SECRET?: string;
  TOKEN_ENCRYPTION_KEY?: string;
}

export const DEFAULT_DODO_API_BASE = "https://test.dodopayments.com";
