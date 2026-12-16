import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
    title: "Not going ahead",
    url: "https://github.com/acme/app/pull/7",
    state: "CLOSED",
    merged: false,
    closedAt: hoursAgo(3),
    repository: { nameWithOwner: "acme/app" },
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
  const nodes = () => [
    closedNode({ id: "A", number: 7, title: "Not going ahead" }),
    closedNode({
      id: "B",
      number: 8,
      title: "Abandoned idea",
      url: "https://github.com/acme/app/pull/8",
      closedAt: hoursAgo(1),
    }),
    closedNode({ id: "C", number: 9, title: "Too old", closedAt: hoursAgo(24 * 5) }),
    closedNode({ id: "D", number: 10, title: "Landed", state: "MERGED", merged: true }),
  ];

  it("lists my PRs closed without merging in the last 3 days, newest first", async () => {
    stubFetch(nodes());
    render(<App />);

    const panel = await screen.findByTestId("closed-panel");
    const items = await within(panel).findAllByTestId("closed-pr");
    expect(items.map((item) => item.getAttribute("data-subject-key"))).toEqual([
      "acme/app#8",
      "acme/app#7",
    ]);
    expect(within(panel).queryByText("Too old")).not.toBeInTheDocument();
    expect(within(panel).queryByText("Landed")).not.toBeInTheDocument();
    expect(within(items[0]!).getByRole("link")).toHaveAttribute(
      "href",
      "https://github.com/acme/app/pull/8",
    );
  });

  it("clears one at a time, and a cleared PR stays cleared", async () => {
    stubFetch(nodes());
    const { unmount } = render(<App />);
    const panel = await screen.findByTestId("closed-panel");
    await within(panel).findAllByTestId("closed-pr");

    await userEvent.click(within(panel).getByRole("button", { name: "Clear acme/app#8" }));
    await waitFor(() => expect(within(panel).getAllByTestId("closed-pr")).toHaveLength(1));
    expect(within(panel).getByText("Not going ahead")).toBeInTheDocument();

    unmount();
    render(<App />);
    const again = await screen.findByTestId("closed-panel");
    await within(again).findAllByTestId("closed-pr");
    expect(within(again).getAllByTestId("closed-pr")).toHaveLength(1);
    expect(within(again).queryByText("Abandoned idea")).not.toBeInTheDocument();
  });

  it("says so when nothing is left", async () => {
    stubFetch([]);
    render(<App />);
    expect(await screen.findByTestId("closed-empty")).toHaveTextContent(/last 3 days/);
  });
});
