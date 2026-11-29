import type { DriftItem } from "bindwise/core";
import type { RunStatus } from "./db.js";

export const SLACK_HOOK = /^https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]{10,200}$/;
export const DISCORD_HOOK = /^https:\/\/discord\.com\/api\/webhooks\/\d{5,30}\/[A-Za-z0-9_-]{20,200}$/;

export interface AlertMessage {
  workerName: string;
  script: string;
  env: string | null;
  status: RunStatus;
  previousStatus: RunStatus | null;
  items: DriftItem[];
  message: string | null;
  dashboardUrl: string;
}

const MAX_ITEMS = 8;

function headline(m: AlertMessage): string {
  const target = `${m.workerName} (${m.script}${m.env ? `, env.${m.env}` : ""})`;
  if (m.status === "ok") return `Resolved: ${target} matches its config again`;
  if (m.status === "error") return `Check failed: ${target}`;
  const errors = m.items.filter((i) => i.severity === "error").length;
  const warnings = m.items.filter((i) => i.severity === "warning").length;
  const parts = [errors && `${errors} error${errors === 1 ? "" : "s"}`, warnings && `${warnings} warning${warnings === 1 ? "" : "s"}`]
    .filter(Boolean)
    .join(", ");
  return `Drift on ${target}: ${parts || "changes detected"}`;
}

function lines(m: AlertMessage): string[] {
  if (m.status === "error") return [m.message ?? "Unknown error"];
  const shown = m.items.filter((i) => i.severity !== "info").slice(0, MAX_ITEMS);
  const out = shown.map((i) => `• [${i.severity}] ${i.message}`);
  const rest = m.items.filter((i) => i.severity !== "info").length - shown.length;
  if (rest > 0) out.push(`…and ${rest} more`);
  return out;
}

export function slackPayload(m: AlertMessage) {
  const text = headline(m);
  const body = lines(m).join("\n");
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*${text}*` } },
      ...(body ? [{ type: "section", text: { type: "mrkdwn", text: body.slice(0, 2900) } }] : []),
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: `<${m.dashboardUrl}|Open Bindwise Cloud>` }],
      },
    ],
  };
}

export function discordPayload(m: AlertMessage) {
  const color = m.status === "ok" ? 0x202020 : m.status === "error" ? 0xa52b36 : 0x9c5313;
  return {
    username: "Bindwise Cloud",
    embeds: [
      {
        title: headline(m).slice(0, 256),
        description: lines(m).join("\n").slice(0, 3800),
        url: m.dashboardUrl,
        color,
      },
    ],
    allowed_mentions: { parse: [] },
  };
}

export interface AlertTargets {
  slack?: string | null;
  discord?: string | null;
}

/** Send to every configured target. Returns true if at least one delivery succeeded. */
export async function sendAlerts(
  targets: AlertTargets,
  message: AlertMessage,
  f: typeof fetch = fetch,
): Promise<boolean> {
  const jobs: Promise<boolean>[] = [];
  const post = async (url: string, payload: unknown) => {
    try {
      const res = await f(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      return res.ok;
    } catch {
      return false;
    }
  };
  if (targets.slack && SLACK_HOOK.test(targets.slack)) jobs.push(post(targets.slack, slackPayload(message)));
  if (targets.discord && DISCORD_HOOK.test(targets.discord)) {
    jobs.push(post(targets.discord, discordPayload(message)));
  }
  const results = await Promise.all(jobs);
  return results.some(Boolean);
}
