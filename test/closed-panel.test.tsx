import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { App } from "../src/App";
import { clearCache } from "../src/lib/cache";
import { makePr } from "./fixtures";

const RATE = { limit: 5000, remaining: 4999, resetAt: "2026-10-22T13:00:00Z", cost: 1 };
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function closedNode(over: Record<string, unknown>) {
  return {
    id: "PR_x",
    number: 7,
    title: "Ship it",
    url: "https://github.com/acme/app/pull/7",
    state: "MERGED",
    merged: true,
    mergedAt: hoursAgo(3),
    closedAt: hoursAgo(3),
    repository: { nameWithOwner: "acme/app" },
    mergedBy: { login: "bob" },
    ...over,
  };
}

function stubFetch(closed: unknown[]): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { variables?: { search?: string } };
    const search = String(body.variables?.search ?? "");
    if (search.includes("is:closed")) {
      return jsonResponse({ data: { search: { nodes: closed }, viewer: { login: "jdoconnor" }, rateLimit: RATE } });
    }
    if (search.includes("mentions:@me") || search.includes("review-requested")) {
      return jsonResponse({ data: { search: { nodes: [] }, viewer: { login: "jdoconnor" }, rateLimit: RATE } });
    }
    return jsonResponse({
      data: {
        authored: { nodes: [makePr({ id: "PR_mine" })] },
        assigned: { nodes: [] },
        viewer: { login: "jdoconnor" },
        rateLimit: RATE,
      },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  await clearCache();
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem("review-radar.token", "test-token");
  localStorage.setItem("review-radar.default-tab", "mine");
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("recently closed", () => {
  it("lists my merged and closed PRs from the last 3 days, newest first", async () => {
    stubFetch([
      closedNode({ id: "A", number: 7, title: "Ship it" }),
      closedNode({
        id: "B",
        number: 8,
        title: "Abandoned idea",
        url: "https://github.com/acme/app/pull/8",
        state: "CLOSED",
        merged: false,
        mergedAt: null,
        closedAt: hoursAgo(1),
        mergedBy: null,
      }),
      closedNode({ id: "C", number: 9, title: "Too old", mergedAt: hoursAgo(24 * 5), closedAt: hoursAgo(24 * 5) }),
    ]);
    render(<App />);

    const panel = await screen.findByTestId("closed-panel");
    const items = await within(panel).findAllByTestId("closed-pr");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveAttribute("data-outcome", "closed");
    expect(items[1]).toHaveAttribute("data-outcome", "merged");
    expect(within(items[1]!).getByText("by @bob")).toBeInTheDocument();
    expect(within(panel).queryByText("Too old")).not.toBeInTheDocument();
    expect(within(items[0]!).getByRole("link")).toHaveAttribute(
      "href",
      "https://github.com/acme/app/pull/8",
    );
  });

  it("says so when nothing closed", async () => {
    stubFetch([]);
    render(<App />);
    expect(await screen.findByTestId("closed-empty")).toHaveTextContent(/last 3 days/);
  });
});
