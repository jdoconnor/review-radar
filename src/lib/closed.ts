import type { RateLimit } from "./types";

/**
 * Recently closed: my pull requests that were closed without merging in the
 * last few days. A closed PR drops out of "My pull requests" the moment it
 * closes, so a PR someone closed on you is easy to miss. Merged PRs are not
 * listed: a merge is the outcome the author wanted. One
 * lean request — no reviews, comments or checks — like the mentions panel.
 */

/** How far back "recently closed" looks. */
export const CLOSED_WINDOW_DAYS = 3;
export const CLOSED_WINDOW_MS = CLOSED_WINDOW_DAYS * 24 * 60 * 60 * 1000;

/** Upper bound on one request. More than this closing in three days is rare. */
export const CLOSED_PAGE_SIZE = 25;

const RATE_LIMIT = `rateLimit { limit remaining resetAt cost }`;

export const CLOSED_QUERY = `
  query RecentlyClosed($search: String!) {
    search(query: $search, type: ISSUE, first: ${CLOSED_PAGE_SIZE}) {
      nodes {
        ... on PullRequest {
          id number title url state merged closedAt
          repository { nameWithOwner }
        }
      }
    }
    viewer { login }
    ${RATE_LIMIT}
  }
`;

/**
 * The search text. GitHub's `closed:` qualifier takes a date, not a time, so
 * the query reaches back to the start of the cutoff day and
 * {@link recentlyClosed} trims to the exact window. `is:unmerged` leaves out
 * merged pull requests.
 */
export function closedSearchText(now = Date.now()): string {
  const since = new Date(now - CLOSED_WINDOW_MS).toISOString().slice(0, 10);
  return `is:pr is:closed is:unmerged author:@me archived:false closed:>=${since} sort:updated-desc`;
}

export function closedVariables(now = Date.now()): Record<string, unknown> {
  return { search: closedSearchText(now) };
}

export interface ClosedNode {
  id?: string;
  number?: number;
  title?: string;
  url?: string;
  state?: string;
  merged?: boolean;
  closedAt?: string | null;
  repository?: { nameWithOwner: string } | null;
}

export interface ClosedPayload {
  search?: { nodes?: Array<ClosedNode | Record<string, never> | null> } | null;
  viewer?: { login: string };
  rateLimit: RateLimit;
}

export interface ClosedPullRequest {
  id: string;
  /** `owner/repo#n`, the key the other views use. */
  key: string;
  repo: string;
  number: number;
  title: string;
  url: string;
  closedAt: string;
}

/**
 * My pull requests closed within the window, newest first. Anything GitHub
 * returned that is not a closed pull request with a usable date — an issue,
 * a null node, a PR that reopened — is dropped.
 */
export function recentlyClosed(
  payload: ClosedPayload | null | undefined,
  now = Date.now(),
): ClosedPullRequest[] {
  const result: ClosedPullRequest[] = [];
  for (const node of payload?.search?.nodes ?? []) {
    const pr = node as ClosedNode | null;
    if (!pr || typeof pr.id !== "string" || typeof pr.number !== "number") continue;
    if (pr.state === "OPEN") continue;
    if (pr.merged === true || pr.state === "MERGED") continue;
    const closedAt = pr.closedAt ?? null;
    if (!closedAt) continue;
    const time = Date.parse(closedAt);
    if (!Number.isFinite(time) || now - time > CLOSED_WINDOW_MS) continue;
    const repo = pr.repository?.nameWithOwner ?? "";
    result.push({
      id: pr.id,
      key: `${repo}#${pr.number}`,
      repo,
      number: pr.number,
      title: pr.title ?? "",
      url: pr.url ?? "",
      closedAt,
    });
  }
  return result.sort((left, right) => Date.parse(right.closedAt) - Date.parse(left.closedAt));
}

/** The last-seen key for one closed PR, kept in the same map as the others. */
export function closedSeenKey(pr: Pick<ClosedPullRequest, "id">): string {
  return `closed:${pr.id}`;
}

/**
 * Whether the viewer cleared this PR. Clearing records a time, so a PR that
 * reopens and closes again (a later `closedAt`) comes back.
 */
export function isClosedCleared(pr: ClosedPullRequest, seenAt: number | null): boolean {
  return seenAt !== null && seenAt >= Date.parse(pr.closedAt);
}
