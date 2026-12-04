import type { PullRequestSummary } from "./types";

export type ReadyItem = Pick<PullRequestSummary, "key" | "title" | "repo" | "number" | "url" | "readiness">;

/**
 * Pull requests that are ready now and were not ready (or not listed) in the
 * previous settled snapshot. With no previous snapshot nothing is new: the
 * first load seeds the set instead of announcing everything already ready.
 */
export function newlyReady<T extends ReadyItem>(
  previous: ReadonlySet<string> | null,
  items: readonly T[],
): { ready: Set<string>; fresh: T[] } {
  const ready = new Set<string>();
  const fresh: T[] = [];
  for (const item of items) {
    if (item.readiness.state !== "ready") continue;
    ready.add(item.key);
    if (previous && !previous.has(item.key)) fresh.push(item);
  }
  return { ready, fresh };
}

export interface NotificationContent {
  title: string;
  body: string;
  /** Lets the browser replace an earlier notification for the same PR(s). */
  tag: string;
  /** Opened on click when exactly one pull request is announced. */
  url: string | null;
}

export function notificationContent(fresh: readonly ReadyItem[]): NotificationContent | null {
  if (fresh.length === 0) return null;
  const [pr] = fresh;
  if (pr && fresh.length === 1) {
    return {
      title: `Ready to merge: ${pr.repo}#${pr.number}`,
      body: pr.title,
      tag: `review-radar-ready:${pr.key}`,
      url: pr.url,
    };
  }
  const listed = fresh.slice(0, 3).map((pr) => `${pr.repo}#${pr.number} ${pr.title}`);
  if (fresh.length > 3) listed.push(`and ${fresh.length - 3} more`);
  return {
    title: `${fresh.length} pull requests ready to merge`,
    body: listed.join("\n"),
    tag: "review-radar-ready:many",
    url: null,
  };
}

export type NotificationSupport = "unsupported" | NotificationPermission;

export function notificationSupport(): NotificationSupport {
  if (typeof window === "undefined" || typeof window.Notification === "undefined") return "unsupported";
  return window.Notification.permission;
}
