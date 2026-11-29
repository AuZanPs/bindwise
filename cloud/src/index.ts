import { createApp } from "./app.js";
import { runScheduledChecks } from "./drift/job.js";
import type { Env } from "./env.js";

const app = createApp();

export default {
  fetch: app.fetch,
  async scheduled(_controller, env, ctx) {
    ctx.waitUntil(
      runScheduledChecks(env).then((summary) => {
        console.log(JSON.stringify({ event: "schedule", ...summary }));
      }),
    );
  },
} satisfies ExportedHandler<Env>;
