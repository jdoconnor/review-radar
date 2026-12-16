import { describe, expect, it } from "vitest";
import {
  CLOSED_WINDOW_MS,
  closedSearchText,
  isClosedCleared,
  recentlyClosed,
  type ClosedPayload,
} from "../src/lib/closed";

const NOW = Date.parse("2026-12-16T12:00:00Z");
const hoursAgo = (h: number) => new Date(NOW - h * 3_600_000).toISOString();
const RATE = { limit: 5000, remaining: 4999, resetAt: "2026-12-16T13:00:00Z", cost: 1 };

function closed(over: Record<string, unknown>) {
  return {
    id: "PR_1",
    number: 1,
    title: "A change",
    url: "https://github.com/acme/app/pull/1",
    state: "CLOSED",
    merged: false,
    closedAt: hoursAgo(5),
    repository: { nameWithOwner: "acme/app" },
    ...over,
  };
}

describe("closedSearchText", () => {
  it("asks for my PRs closed without merging since the cutoff day", () => {
    expect(closedSearchText(NOW)).toBe(
      "is:pr is:closed is:unmerged author:@me archived:false closed:>=2026-12-13 sort:updated-desc",
    );
  });
});

describe("recentlyClosed", () => {
  it("returns closed-without-merge PRs newest first and skips merged ones", () => {
    const payload: ClosedPayload = {
      search: {
        nodes: [
          closed({ id: "A", number: 1, closedAt: hoursAgo(30) }),
          closed({ id: "B", number: 2, closedAt: hoursAgo(2) }),
          closed({ id: "M", number: 3, state: "MERGED", merged: true }),
        ],
      },
      rateLimit: RATE,
    };
    const result = recentlyClosed(payload, NOW);
    expect(result.map((pr) => pr.id)).toEqual(["B", "A"]);
    expect(result[1]?.key).toBe("acme/app#1");
  });

  it("drops anything older than the window, open PRs, and non-PR nodes", () => {
    const payload: ClosedPayload = {
      search: {
        nodes: [
          closed({ id: "old", closedAt: new Date(NOW - CLOSED_WINDOW_MS - 1000).toISOString() }),
          closed({ id: "open", state: "OPEN", closedAt: null }),
          {},
          null,
          closed({ id: "ok" }),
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

describe("isClosedCleared", () => {
  const pr = recentlyClosed({ search: { nodes: [closed({ closedAt: hoursAgo(5) })] }, rateLimit: RATE }, NOW)[0]!;
  it("is cleared once seen after closing, and returns if it closes again", () => {
    expect(isClosedCleared(pr, null)).toBe(false);
    expect(isClosedCleared(pr, NOW)).toBe(true);
    expect(isClosedCleared(pr, NOW - 10 * 3_600_000)).toBe(false);
  });
});
