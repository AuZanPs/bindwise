# Contributing

Thanks for helping make Wrangler configs safer.

## Setup

```sh
pnpm install
pnpm check    # biome, tsc, build, vitest
```

## Adding a rule

1. Pick the next free id (`BW019`, …) and a short kebab-case name.
2. Add it to the right file in `src/rules/` with `defineRule`, then register it in `src/rules/index.ts`.
   Rules get a parsed config and report through `ctx.report()`; they never touch the filesystem
   (pass file-derived data through `LintInputs` in `src/engine.ts` instead).
3. Add positive and negative cases to `test/rules.test.ts`.
4. Add a docs page in `docs/src/content/docs/rules/`.
5. Run `pnpm changeset` and describe the change.

A good rule points at a real mistake, cites the Cloudflare behaviour behind it, and says how to fix it in the hint.

## Commits

Small, focused commits with a clear message. Please include a test with every bug fix.
