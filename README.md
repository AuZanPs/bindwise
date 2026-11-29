<div align="center">

# bindwise

**Catch Cloudflare Workers config mistakes before they reach production.**

A fast linter for `wrangler.toml` / `wrangler.jsonc` that finds the bindings, vars and secrets
your environments silently don't have, and a drift check that compares your config with what is actually deployed.

[![CI](https://github.com/AuZanPs/bindwise/actions/workflows/ci.yml/badge.svg)](https://github.com/AuZanPs/bindwise/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/bindwise?color=2346d6&label=npm)](https://www.npmjs.com/package/bindwise)
[![License: MIT](https://img.shields.io/badge/license-MIT-202020.svg)](./LICENSE)

[Docs](https://auzanps.github.io/bindwise/) · [Rules](https://auzanps.github.io/bindwise/reference/rules/) · [GitHub Action](#github-actions) · [Bindwise Cloud](#bindwise-cloud)

</div>

---

```console
$ npx bindwise check

apps/orders/wrangler.toml
  error   env.production is missing KV namespace "CACHE" (declared in top-level)  BW001 env-missing-binding
          apps/orders/wrangler.toml:43:1
    42 │
  > 43 │ [env.production]
       │ ^
    44 │ routes = [{ pattern = "api.example.com", custom_domain = true }]
          → Bindings are not inherited by environments. Re-declare it under this environment.
  warning env.staging service binding "AUTH" targets "auth-worker", the same Worker as the top level  BW003 service-env-target
  error   env.ANALYTICS is used in code but not declared in wrangler.toml  BW011 undeclared-binding
  error   top-level var "PAYMENTS_API_KEY" looks like a secret: its name suggests a secret  BW007 secret-in-vars

✖ 10 errors, 6 warnings, 5 infos in 1 config.
```

## Why

Wrangler environments don't inherit bindings. Declare a KV namespace, D1 database or `vars` at the top level,
deploy with `--env production`, and production gets none of them. Nothing fails at deploy time; `env.CACHE`
is just `undefined` on the first request. Cloudflare's own docs call these keys
[non-inheritable](https://developers.cloudflare.com/workers/wrangler/configuration/#non-inheritable-keys), and since
`wrangler types` now merges every environment into one `Env` type, TypeScript won't catch it either.

The same config file hides a handful of other traps:

- a staging service binding that still points at the production Worker,
- a binding with no `id`, which makes Wrangler's automatic provisioning create a fresh, empty resource on deploy,
- `remote: true` bindings that let `wrangler dev` write to production data,
- an API key pasted into `vars`, a `.dev.vars` file that isn't gitignored,
- Durable Object classes with no migration, stale compatibility dates, duplicate binding names.

Bindwise checks all of it in milliseconds, locally and in CI, with no Cloudflare account needed.

## Install

```sh
npm i -D bindwise      # or: pnpm add -D bindwise / bun add -d bindwise
npx bindwise check
```

Node 20 or newer. Bindwise finds every `wrangler.json`, `wrangler.jsonc` and `wrangler.toml` under the
paths you give it (skipping `node_modules`, `.wrangler` and `dist`), so it works in monorepos out of the box.

## Commands

| Command | What it does |
| --- | --- |
| `bindwise check [paths...]` | Lint configs and the source code next to them. Exit 1 on errors. |
| `bindwise matrix [path]` | Table of every binding × every environment. Great for reviewing a config. |
| `bindwise drift --env production` | Compare a config with the deployed Worker through the Cloudflare API (read-only). |
| `bindwise rules [rule]` | List the rules, or explain one. |
| `bindwise init` | Write a starter `bindwise.json`. |

`check` options: `--format pretty|json|sarif|github|markdown`, `--output <file>`, `--env <name>` (repeatable),
`--max-warnings <n>`, `--no-source`, `--quiet`, `--config <file>`. Exit codes: `0` clean, `1` problems, `2` usage error.

```console
$ npx bindwise matrix apps/orders
  binding           kind            top-level  staging  production
  API_HOST          var             ✓          ✓        ✗
  CACHE             kv              ✓          ✓        ✗
  DB                d1              ✓          ✓        ✓
  CARTS             durable_object  ✓          ✗        ✗
  AUTH              service         ✓          ✓        ✗
  UPLOADS           r2              ✗          ✗        ✓
```

## Rules

| Rule | Default | Catches |
| --- | --- | --- |
| [BW001 env-missing-binding](https://auzanps.github.io/bindwise/rules/bw001-env-missing-binding/) | error | A binding from the top level (or from staging, for production) is missing in an environment |
| [BW002 env-missing-var](https://auzanps.github.io/bindwise/rules/bw002-env-missing-var/) | error | The same, for `vars` |
| [BW003 service-env-target](https://auzanps.github.io/bindwise/rules/bw003-service-env-target/) | warning | A service binding in `env.staging` calls the top-level (usually production) Worker |
| [BW004 shared-resource](https://auzanps.github.io/bindwise/rules/bw004-shared-resource/) | warning | Production shares a KV, D1, R2, Queue, Hyperdrive or Vectorize resource with another environment |
| [BW005 missing-resource-id](https://auzanps.github.io/bindwise/rules/bw005-missing-resource-id/) | warning | No resource id, so a deploy can provision a new empty resource |
| [BW006 remote-binding](https://auzanps.github.io/bindwise/rules/bw006-remote-binding/) | warning | `remote: true` bindings; error when they point at production |
| [BW007 secret-in-vars](https://auzanps.github.io/bindwise/rules/bw007-secret-in-vars/) | error | Tokens, keys and passwords in `vars` (by name, known prefixes and entropy) |
| [BW008 compatibility-date](https://auzanps.github.io/bindwise/rules/bw008-compatibility-date/) | warning | Missing, future or stale `compatibility_date` |
| [BW009 do-missing-migration](https://auzanps.github.io/bindwise/rules/bw009-do-missing-migration/) | error | Durable Object class with no migration that creates it |
| [BW010 duplicate-binding](https://auzanps.github.io/bindwise/rules/bw010-duplicate-binding/) | error | Two bindings with the same name in one environment |
| [BW011 undeclared-binding](https://auzanps.github.io/bindwise/rules/bw011-undeclared-binding/) | error | Code reads `env.X` but nothing declares `X` |
| [BW012 unused-binding](https://auzanps.github.io/bindwise/rules/bw012-unused-binding/) | info | Declared but never referenced in source |
| [BW013 nodejs-compat](https://auzanps.github.io/bindwise/rules/bw013-nodejs-compat/) | warning | `node:*` imports without the `nodejs_compat` flag |
| [BW014 assets-partial-override](https://auzanps.github.io/bindwise/rules/bw014-assets-partial-override/) | warning | An environment's `assets` block silently drops top-level fields |
| [BW015 workers-dev-production](https://auzanps.github.io/bindwise/rules/bw015-workers-dev-production/) | info | Production has routes but is also public on `*.workers.dev` |
| [BW016 multiple-config-files](https://auzanps.github.io/bindwise/rules/bw016-multiple-config-files/) | warning | `wrangler.toml` and `wrangler.jsonc` side by side |
| [BW017 dev-vars-ignored](https://auzanps.github.io/bindwise/rules/bw017-dev-vars-ignored/) | error | `.dev.vars` / `.env` that git would commit |
| [BW018 secrets-required](https://auzanps.github.io/bindwise/rules/bw018-secrets-required/) | warning | `secrets.required` out of sync with `.dev.vars.example` or `vars` |

Source-code checks (BW011 to BW013) read `src/**` next to each config. Secrets you set with
`wrangler secret put` count as declared when they appear in `secrets.required`, `.dev.vars.example`,
`.dev.vars` or the `Env` interface generated by `wrangler types`.

## Configuration

Optional. Put a `bindwise.json` next to your configs (or a `"bindwise"` key in `package.json`):

```jsonc
{
  "$schema": "https://unpkg.com/bindwise/schema.json",
  "productionEnvs": ["production"],            // default: production, prod, live
  "rules": { "BW012": "off", "compatibility-date": "error" },
  "compatibilityMaxAgeDays": 180,
  "sourceGlobs": ["src/**/*.ts"],
  "ignore": ["examples/**"],
  "suppress": [{ "rule": "BW001", "env": "preview", "binding": "ANALYTICS" }]
}
```

## GitHub Actions

```yaml
- uses: actions/checkout@v4
- uses: AuZanPs/bindwise@v1
  with:
    format: github     # inline annotations on the PR diff
    fail-on: error     # or warning
```

For GitHub code scanning, write SARIF and upload it:

```yaml
- uses: AuZanPs/bindwise@v1
  with: { format: sarif }
- uses: github/codeql-action/upload-sarif@v3
  with: { sarif_file: bindwise.sarif }
```

Inside any other CI, `npx bindwise check` picks the GitHub annotation format automatically when
`GITHUB_ACTIONS=true`, and `--format markdown` gives you a table ready for a PR comment.

## Drift detection

Config can be right and production still wrong: someone edited a var in the dashboard, a secret was
never set, the last deploy came from another branch. `bindwise drift` reads the deployed Worker's
settings and compares them with your config:

```console
$ CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... npx bindwise drift --env production
orders-api-production (env.production)
  error   required secret "STRIPE_KEY" is not set on the deployed Worker (run wrangler secret put STRIPE_KEY --env production)
  warning var "API_HOST" differs: config "api.example.com", deployed "api-v2.example.com" (edited in the dashboard? the next deploy overwrites it)
  warning "LEGACY_CACHE" (kv_namespace) exists on the deployed Worker but not in env.production config; the next deploy removes it
```

The token only needs **Workers Scripts: Read**. Bindwise never reads secret values; only names.

## Programmatic API

```ts
import { check, formatSarif } from "bindwise";

const result = check(["apps"], { options: { productionEnvs: ["prod"] } });
if (result.errorCount) console.log(formatSarif(result));
```

`bindwise/core` exports a filesystem-free subset (`parseConfigSource`, `lintParsed`, `diffDeployment`,
`buildMatrix`, reporters) that runs inside Workers, edge functions and browsers.

## Bindwise Cloud

The CLI and Action are free and MIT licensed, forever. **Bindwise Cloud** is the hosted layer for teams
running many Workers:

- scheduled drift checks of every deployed Worker against the config on `main`,
- Slack and Discord alerts only when something changes,
- an org dashboard with run history,
- custom policy packs for platform teams.

| | Open source | Team | Business |
| --- | --- | --- | --- |
| Price | $0 | $19 / month | $79 / month |
| CLI, Action, all rules, SARIF | ✓ | ✓ | ✓ |
| Monitored Workers | run drift yourself | 25 | Unlimited |
| Scheduled drift checks | | hourly | every 5 minutes |
| Slack / Discord alerts | | ✓ | ✓ |
| History | | 90 days | 1 year |
| Custom policies, SSO | | | ✓ |

The hosted service lives in [`cloud/`](./cloud) and runs in payment test mode until launch.
[Join the waitlist](https://github.com/AuZanPs/bindwise/discussions).

## Development

```sh
pnpm install
pnpm check          # lint, typecheck, build, test
pnpm --filter bindwise-docs dev
```

See [CONTRIBUTING.md](./CONTRIBUTING.md). New rules are small: a file in `src/rules/`, a test in
`test/rules.test.ts`, and a docs page.

## License

[MIT](./LICENSE) © Auzan PS
