import { describe, expect, it } from "vitest";
import {
  CLOSED_WINDOW_MS,
  closedSearchText,
  recentlyClosed,
  type ClosedPayload,
} from "../src/lib/closed";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const RATE = { limit: 5000, remaining: 4999, resetAt: "2026-12-16T13:00:00Z", cost: 1 };

function node(over: Record<string, unknown>) {
  return {
    id: "PR_1",
    number: 1,
    title: "A change",
    url: "https://github.com/acme/app/pull/1",
    state: "MERGED",
    merged: true,
    mergedAt: hoursAgo(5),
    closedAt: hoursAgo(5),
    repository: { nameWithOwner: "acme/app" },
    mergedBy: { login: "me" },
    ...over,
  };
}

describe("closedSearchText", () => {
  it("asks for my closed PRs since the cutoff day", () => {
    expect(closedSearchText(NOW)).toBe(
      "is:pr is:closed author:@me archived:false closed:>=2026-12-13 sort:updated-desc",
    );
  });
});

describe("recentlyClosed", () => {
  it("returns merged and closed PRs newest first", () => {
    const payload: ClosedPayload = {
      search: {
        nodes: [
          node({ id: "A", number: 1, mergedAt: hoursAgo(30) }),
          node({ id: "B", number: 2, state: "CLOSED", merged: false, mergedAt: null, closedAt: hoursAgo(2) }),
        ],
      },
      rateLimit: RATE,
    };
    const result = recentlyClosed(payload, NOW);
    expect(result.map((pr) => [pr.id, pr.outcome])).toEqual([
      ["B", "closed"],
      ["A", "merged"],
    ]);
    expect(result[1]?.key).toBe("acme/app#1");
  });

  it("drops anything older than the window, open PRs, and non-PR nodes", () => {
    const payload: ClosedPayload = {
      search: {
        nodes: [
          node({ id: "old", mergedAt: new Date(NOW - CLOSED_WINDOW_MS - 1000).toISOString() }),
          node({ id: "open", state: "OPEN", merged: false, mergedAt: null, closedAt: null }),
          {},
          null,
          node({ id: "ok" }),
        ],
      },
      rateLimit: RATE,
    };
    expect(recentlyClosed(payload, NOW).map((pr) => pr.id)).toEqual(["ok"]);
  });

  it("tolerates a missing payload", () => {
    expect(recentlyClosed(null, NOW)).toEqual([]);
    expect(recentlyClosed({ rateLimit: RATE }, NOW)).toEqual([]);
  });
});
