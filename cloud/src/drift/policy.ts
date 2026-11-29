import type { DriftItem, DriftKind } from "bindwise/core";
import { z } from "zod";

export const DRIFT_KINDS = [
  "missing-in-deployment",
  "only-in-deployment",
  "kind-mismatch",
  "resource-mismatch",
  "value-mismatch",
  "secret-missing",
  "secret-untracked",
  "compatibility-date",
  "compatibility-flags",
] as const satisfies readonly DriftKind[];

const severity = z.enum(["error", "warning", "info"]);

/** Business plan: tune which drift matters and how loud it is. */
export const PolicySchema = z
  .object({
    ignoreKinds: z.array(z.enum(DRIFT_KINDS)).max(DRIFT_KINDS.length).default([]),
    ignoreBindings: z.array(z.string().min(1).max(128)).max(200).default([]),
    severity: z.partialRecord(z.enum(DRIFT_KINDS), severity).default({}),
  })
  .strict();

export type Policy = z.infer<typeof PolicySchema>;

export function parsePolicy(json: string | null): Policy | null {
  if (!json) return null;
  try {
    const parsed = PolicySchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function applyPolicy(items: DriftItem[], policy: Policy | null): DriftItem[] {
  if (!policy) return items;
  const kinds = new Set<string>(policy.ignoreKinds);
  const bindings = new Set(policy.ignoreBindings);
  return items
    .filter((i) => !kinds.has(i.kind) && !(i.binding && bindings.has(i.binding)))
    .map((i) => {
      const override = policy.severity[i.kind];
      return override ? { ...i, severity: override } : i;
    });
}
