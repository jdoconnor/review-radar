import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/App";
import { clearCache } from "../src/lib/cache";
import { makePr } from "./fixtures";

const RATE = { limit: 5000, remaining: 4999, resetAt: "2026-10-22T13:00:00Z", cost: 1 };

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

const recent = new Date(Date.now() - 60 * 60 * 1000).toISOString();

const mentionNodes = [
  {
    __typename: "PullRequest",
    id: "PR_mine",
    number: 42,
    title: "Add a review queue",
    url: "https://github.com/jdoconnor/review-radar/pull/42",
    state: "OPEN",
    createdAt: recent,
    updatedAt: recent,
    body: "",
    repository: { nameWithOwner: "jdoconnor/review-radar" },
    author: { login: "jdoconnor" },
    comments: {
      nodes: [
        {
          id: "IC_1",
          url: "https://github.com/jdoconnor/review-radar/pull/42#issuecomment-1",
          createdAt: recent,
          body: "@jdoconnor can you confirm the cache key?",
          author: { login: "bob" },
        },
      ],
    },
    reviews: { nodes: [] },
  },
  {
    __typename: "Issue",
    id: "I_9",
    number: 9,
    title: "Flaky deploy",
    url: "https://github.com/acme/ops/issues/9",
    state: "CLOSED",
    createdAt: recent,
    updatedAt: recent,
    body: "Assigning to @jdoconnor for triage",
    repository: { nameWithOwner: "acme/ops" },
    author: { login: "carol" },
    comments: { nodes: [] },
  },
];

function stubFetch(): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { variables?: { search?: string } };
    const search = String(body.variables?.search ?? "");
    if (search.includes("mentions:@me")) {
      return jsonResponse({ data: { search: { nodes: mentionNodes }, viewer: { login: "jdoconnor" }, rateLimit: RATE } });
    }
    if (search.includes("review-requested")) {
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

describe("mentions", () => {
  it("counts unread mentions in the header and lists them in a panel", async () => {
    stubFetch();
    render(<App />);

    const badge = await screen.findByTestId("mentions-badge");
    expect(badge).toHaveTextContent("2");

    const toggle = screen.getByTestId("mentions-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const panel = screen.getByTestId("mentions-panel");
    const items = within(panel).getAllByTestId("mention");
    expect(items).toHaveLength(2);
    expect(within(panel).getByText("@bob")).toBeInTheDocument();
    expect(within(panel).getByText(/can you confirm the cache key/)).toBeInTheDocument();
    expect(within(panel).getByText("closed")).toBeInTheDocument();
    const link = within(items[0]!).getByRole("link");
    expect(link.getAttribute("href")).toMatch(/issuecomment-1|issues\/9/);
  });

  it("flags the pull request row that mentions you, and reading it clears the mention", async () => {
    stubFetch();
    render(<App />);

    const pill = await screen.findByTestId("mention-pill");
    expect(pill).toHaveTextContent("@ you");
    await waitFor(() => expect(screen.getByTestId("mentions-badge")).toHaveTextContent("2"));

    const row = pill.closest('[data-testid="pr-row"]') as HTMLElement;
    await userEvent.click(row);

    await waitFor(() => expect(screen.queryByTestId("mention-pill")).not.toBeInTheDocument());
    expect(screen.getByTestId("mentions-badge")).toHaveTextContent("1");
  });

  it("opening a mention or marking all read clears the badge", async () => {
    stubFetch();
    render(<App />);
    await screen.findByTestId("mentions-badge");
    await userEvent.click(screen.getByTestId("mentions-toggle"));

    const panel = screen.getByTestId("mentions-panel");
    const first = within(panel).getAllByTestId("mention")[0]!;
    first.querySelector("a")!.addEventListener("click", (event) => event.preventDefault());
    await userEvent.click(within(first).getByRole("link"));
    await waitFor(() => expect(screen.getByTestId("mentions-badge")).toHaveTextContent("1"));

    await userEvent.click(screen.getByTestId("mentions-mark-all"));
    await waitFor(() => expect(screen.queryByTestId("mentions-badge")).not.toBeInTheDocument());
    expect(screen.getByTestId("mentions-unread-count")).toHaveTextContent("All read");
  });
});
