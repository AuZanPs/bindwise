import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { apiRoutes } from "./routes/api.js";
import { billingRoutes } from "./routes/billing.js";
import type { AppDeps, AppEnv } from "./types.js";

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

export function createApp(deps: AppDeps = {}) {
  const app = new Hono<AppEnv>();

  app.use("/api/*", secureHeaders({ crossOriginResourcePolicy: "same-origin" }));
  // Browsers only need CORS when the dashboard is served from another origin (local dev against a
  // deployed API, for example). Webhooks are server-to-server and get no CORS headers.
  app.use("/api/*", async (c, next) => {
    if (c.req.path.startsWith("/api/webhooks/")) return next();
    const allowed = originOf(c.env.APP_URL);
    return cors({
      origin: (origin) => (allowed && origin === allowed ? origin : null),
      allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowHeaders: ["Authorization", "Content-Type"],
      maxAge: 600,
    })(c, next);
  });

  app.get("/api/health", (c) => c.json({ ok: true }));
  app.route("/api", billingRoutes(deps));
  app.route("/api", apiRoutes(deps));

  app.notFound((c) => c.json({ error: "not_found", message: "No such endpoint." }, 404));
  app.onError((err, c) => {
    console.error(JSON.stringify({ event: "unhandled", path: c.req.path, error: err.name }));
    return c.json({ error: "internal", message: "Something went wrong on our side." }, 500);
  });
  return app;
}
