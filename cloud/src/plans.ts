export type PlanId = "team" | "business";

export interface Plan {
  id: PlanId;
  name: string;
  priceUsd: number;
  /** `null` means unlimited. */
  workerLimit: number | null;
  /** Seconds between scheduled checks. */
  intervalSeconds: number;
  customPolicy: boolean;
  /** How long run history is kept. */
  retentionDays: number;
}

export const PLANS: Record<PlanId, Plan> = {
  team: {
    id: "team",
    name: "Team",
    priceUsd: 19,
    workerLimit: 25,
    intervalSeconds: 3600,
    customPolicy: false,
    retentionDays: 30,
  },
  business: {
    id: "business",
    name: "Business",
    priceUsd: 79,
    workerLimit: null,
    intervalSeconds: 300,
    customPolicy: true,
    retentionDays: 90,
  },
};

export function isPlanId(value: unknown): value is PlanId {
  return value === "team" || value === "business";
}

/** Cron fires every 5 minutes; allow a little slack so a 5-minute plan never skips a tick. */
export const SCHEDULE_SLACK_SECONDS = 30;

export function canAddWorker(plan: Plan, current: number): boolean {
  return plan.workerLimit === null || current < plan.workerLimit;
}
