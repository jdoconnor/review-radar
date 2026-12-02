/**
 * GitHub's public status page (githubstatus.com, a Statuspage site). It is a
 * plain, unauthenticated JSON document: no token, cookie or referrer is ever
 * sent, and a failure is ignored so the dashboard never breaks because the
 * status page is down.
 */
export const GITHUB_STATUS_URL = "https://www.githubstatus.com/api/v2/summary.json";
export const GITHUB_STATUS_PAGE = "https://www.githubstatus.com/";

export type StatusIndicator = "none" | "minor" | "major" | "critical" | "maintenance";

export interface StatusIncident {
  name: string;
  impact: string;
  status: string;
  url: string | null;
}

export interface GithubStatus {
  indicator: StatusIndicator;
  description: string;
  /** Components GitHub reports as anything other than operational. */
  degraded: string[];
  incidents: StatusIncident[];
  checkedAt: number;
}

const INDICATORS = new Set<StatusIndicator>(["none", "minor", "major", "critical", "maintenance"]);

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function safeLink(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Parse a Statuspage summary. Returns null for anything that is not one. */
export function parseGithubStatus(body: unknown, checkedAt = Date.now()): GithubStatus | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  const status = record.status as Record<string, unknown> | undefined;
  if (!status || typeof status !== "object") return null;
  const indicator = text(status.indicator) as StatusIndicator;
  if (!INDICATORS.has(indicator)) return null;

  const components = Array.isArray(record.components) ? record.components : [];
  const degraded = components
    .filter((component): component is Record<string, unknown> => Boolean(component) && typeof component === "object")
    .filter((component) => !component.group && text(component.status) && text(component.status) !== "operational")
    .map((component) => text(component.name))
    .filter((name) => name && !/^visit www\.githubstatus\.com/i.test(name));

  const incidents = (Array.isArray(record.incidents) ? record.incidents : [])
    .filter((incident): incident is Record<string, unknown> => Boolean(incident) && typeof incident === "object")
    .filter((incident) => text(incident.status) !== "resolved" && text(incident.status) !== "postmortem")
    .map((incident) => ({
      name: text(incident.name),
      impact: text(incident.impact),
      status: text(incident.status),
      url: safeLink(incident.shortlink),
    }))
    .filter((incident) => incident.name);

  return { indicator, description: text(status.description), degraded, incidents, checkedAt };
}

/** True when GitHub reports a problem worth showing. */
export function hasOutage(status: GithubStatus | null): boolean {
  if (!status) return false;
  return status.indicator !== "none" || status.incidents.length > 0 || status.degraded.length > 0;
}

/** Fetch GitHub's status summary. Never throws; null means "unknown". */
export async function fetchGithubStatus(signal?: AbortSignal): Promise<GithubStatus | null> {
  try {
    const response = await fetch(GITHUB_STATUS_URL, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
    });
    if (!response.ok) return null;
    return parseGithubStatus(await response.json());
  } catch {
    return null;
  }
}
