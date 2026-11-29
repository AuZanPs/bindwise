# Bindwise Cloud

Hosted drift monitoring for Cloudflare Workers: the paid tier behind the free Bindwise CLI.

**Status: work in progress.** The API, billing and drift-job code is in place and typechecks; the dashboard, tests and a production deploy are still to do. Billing targets Dodo Payments **test mode** until live keys are set.

## Architecture

```
Dodo checkout ──webhook──▶ Worker (Hono) ──▶ D1 (workspaces, workers, runs)
                              │
          Cron (*/5) ─────────┤──▶ Cloudflare API (read-only settings)
                              │      └─ bindwise/core diffDeployment
                              └──▶ Slack / Discord alerts on new drift
```

- `src/routes/billing.ts`: checkout sessions and the Standard Webhooks-signed Dodo webhook.
- `src/routes/api.ts`: workspace API (Bearer API key) to register Workers, push configs, run checks, read history and set alerts.
- `src/drift/job.ts`: scheduled checks with bounded concurrency; alerts only when the drift fingerprint changes.
- `src/crypto.ts`: AES-GCM encryption for stored Cloudflare tokens, SHA-256 hashed API keys.
- `migrations/0001_init.sql`: D1 schema.

## Local development

```sh
pnpm install
cp cloud/.dev.vars.example cloud/.dev.vars   # fill in test-mode values
pnpm --filter bindwise-cloud db:migrate:local
pnpm --filter bindwise-cloud exec wrangler dev
```

| Secret | Purpose |
| --- | --- |
| `DODO_API_KEY` | Dodo Payments API key (test mode) |
| `DODO_WEBHOOK_SECRET` | Webhook signing secret (`whsec_…`) |
| `TOKEN_ENCRYPTION_KEY` | 32-byte base64 key for encrypting Cloudflare tokens |

Placeholder resource ids in `wrangler.jsonc` (`REPLACE_WITH_…`) must be replaced before deploying.
