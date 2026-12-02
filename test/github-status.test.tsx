import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/App";
import { clearCache } from "../src/lib/cache";
import { fetchGraphQL } from "../src/lib/github";
import { GITHUB_STATUS_URL, hasOutage, parseGithubStatus } from "../src/lib/githubStatus";
import { makePr } from "./fixtures";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const OPERATIONAL = {
  status: { indicator: "none", description: "All Systems Operational" },
  components: [
    { name: "API Requests", status: "operational" },
    { name: "Pull Requests", status: "operational" },
  ],
  incidents: [],
};

const OUTAGE = {
  status: { indicator: "major", description: "Partial System Outage" },
  components: [
    { name: "API Requests", status: "operational" },
    { name: "Pull Requests", status: "major_outage" },
    { name: "Visit www.githubstatus.com for more information", status: "operational" },
  ],
  incidents: [
    {
      name: "Incident with Pull Requests",
      status: "investigating",
      impact: "major",
      shortlink: "https://stspg.io/abc123",
    },
    { name: "Old incident", status: "resolved", impact: "minor", shortlink: "https://stspg.io/old" },
  ],
};

describe("parseGithubStatus", () => {
  it("reads the indicator, degraded components and open incidents", () => {
    const status = parseGithubStatus(OUTAGE, 1);
    expect(status).toEqual({
      indicator: "major",
      description: "Partial System Outage",
      degraded: ["Pull Requests"],
      incidents: [
        {
          name: "Incident with Pull Requests",
          status: "investigating",
          impact: "major",
          url: "https://stspg.io/abc123",
        },
      ],
      checkedAt: 1,
    });
    expect(hasOutage(status)).toBe(true);
  });

  it("treats an all-operational summary as no outage", () => {
    expect(hasOutage(parseGithubStatus(OPERATIONAL))).toBe(false);
  });

  it("rejects anything that is not a status summary, and unsafe links", () => {
    expect(parseGithubStatus(null)).toBeNull();
    expect(parseGithubStatus({ data: { search: {} } })).toBeNull();
    expect(parseGithubStatus({ status: { indicator: "weird" } })).toBeNull();
    const status = parseGithubStatus({
      status: { indicator: "minor", description: "Minor" },
      incidents: [{ name: "x", status: "identified", shortlink: "javascript:alert(1)" }],
    });
    expect(status?.incidents[0]?.url).toBeNull();
  });
});

describe("GitHub status on refresh", () => {
  beforeEach(async () => {
    await clearCache();
    localStorage.setItem("review-radar.token", "test-token");
    localStorage.setItem("review-radar.check-github-status", "1");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch(statusBody: () => unknown) {
    const mock = vi.fn(async (url: string, _init?: RequestInit) => {
      if (url === GITHUB_STATUS_URL) return jsonResponse(statusBody());
      return jsonResponse({
        data: {
          search: { nodes: [makePr({ id: "a", number: 1, title: "A pull request" })] },
          viewer: { login: "jdoconnor" },
          rateLimit: { limit: 5000, remaining: 4999, resetAt: "2026-10-22T13:00:00Z", cost: 1 },
        },
      });
    });
    vi.stubGlobal("fetch", mock);
    return mock;
  }

  it("checks githubstatus.com without the token and shows an outage banner", async () => {
    const mock = stubFetch(() => OUTAGE);
    render(<App />);

    const banner = await screen.findByTestId("github-status");
    expect(banner).toHaveTextContent("Partial System Outage");
    expect(banner).toHaveTextContent("Incident with Pull Requests");
    expect(banner).toHaveTextContent("Pull Requests");
    expect(banner).toHaveAttribute("data-indicator", "major");

    const statusCalls = mock.mock.calls.filter(([url]) => url === GITHUB_STATUS_URL);
    expect(statusCalls.length).toBeGreaterThan(0);
    for (const [, init] of statusCalls) {
      expect(JSON.stringify(init)).not.toContain("test-token");
      expect(init?.credentials).toBe("omit");
      expect(init?.referrerPolicy).toBe("no-referrer");
    }
  });

  it("shows nothing when GitHub is operational, and checks again on a manual refresh", async () => {
    let body: unknown = OPERATIONAL;
    const mock = stubFetch(() => body);
    render(<App />);

    expect(await screen.findByText("A pull request")).toBeInTheDocument();
    await waitFor(() =>
      expect(mock.mock.calls.some(([url]) => url === GITHUB_STATUS_URL)).toBe(true),
    );
    expect(screen.queryByTestId("github-status")).not.toBeInTheDocument();

    const before = mock.mock.calls.filter(([url]) => url === GITHUB_STATUS_URL).length;
    body = OUTAGE;
    await waitFor(() => expect(screen.getByTestId("refresh-all")).not.toBeDisabled());
    await userEvent.click(screen.getByTestId("refresh-all"));
    expect(await screen.findByTestId("github-status")).toBeInTheDocument();
    expect(mock.mock.calls.filter(([url]) => url === GITHUB_STATUS_URL).length).toBeGreaterThan(before);
  });

  it("ignores a failing status page", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === GITHUB_STATUS_URL) throw new TypeError("Failed to fetch");
        return jsonResponse({
          data: {
            search: { nodes: [makePr({ id: "a", number: 1, title: "Still here" })] },
            viewer: { login: "jdoconnor" },
            rateLimit: null,
          },
        });
      }),
    );
    render(<App />);
    expect(await screen.findByText("Still here")).toBeInTheDocument();
    expect(screen.queryByTestId("github-status")).not.toBeInTheDocument();
  });
});

describe("permission hints", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("asks for Pull requests, not Issues, when labels or comments are forbidden", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          data: { search: { nodes: [] } },
          errors: [
            {
              type: "FORBIDDEN",
              message: "Resource not accessible by personal access token",
              path: ["search", "nodes", 0, "labels"],
            },
            {
              type: "FORBIDDEN",
              message: "Resource not accessible by personal access token",
              path: ["search", "nodes", 0, "comments"],
            },
          ],
        }),
      ),
    );
    const result = await fetchGraphQL("t", "query PermHint { a }", {});
    expect(result.warning).toContain("Pull requests (read-only)");
    expect(result.warning).not.toContain("Issues");
  });

  it("explains a 401 as an invalid token, not missing repository access", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ message: "Bad credentials" }, 401)));
    await expect(fetchGraphQL("t", "query Auth401 { a }", {})).rejects.toThrow(/expired or revoked/);
  });
});

describe("GitHub status while rate-limited", () => {
  beforeEach(async () => {
    await clearCache();
    localStorage.setItem("review-radar.token", "test-token");
    localStorage.setItem("review-radar.check-github-status", "1");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("does not check the status page after a rate-limited refresh", async () => {
    const mock = vi.fn(async (url: string) => {
      if (url === GITHUB_STATUS_URL) return jsonResponse(OUTAGE);
      return new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
        status: 403,
        headers: { "content-type": "application/json", "x-ratelimit-remaining": "0" },
      });
    });
    vi.stubGlobal("fetch", mock);
    render(<App />);
    expect((await screen.findAllByTestId("rate-limit")).length).toBeGreaterThan(0);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mock.mock.calls.some(([url]) => url === GITHUB_STATUS_URL)).toBe(false);
    expect(screen.queryByTestId("github-status")).not.toBeInTheDocument();
  });
});

describe("GitHub status is opt-in", () => {
  beforeEach(async () => {
    await clearCache();
    localStorage.setItem("review-radar.token", "test-token");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("talks only to the GitHub API until the setting is turned on", async () => {
    const mock = vi.fn(async (url: string) => {
      if (url === GITHUB_STATUS_URL) return jsonResponse(OUTAGE);
      return jsonResponse({
        data: {
          search: { nodes: [makePr({ id: "a", number: 1, title: "Default off" })] },
          viewer: { login: "jdoconnor" },
          rateLimit: null,
        },
      });
    });
    vi.stubGlobal("fetch", mock);
    render(<App />);
    expect(await screen.findByText("Default off")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mock.mock.calls.every(([url]) => url === "https://api.github.com/graphql")).toBe(true);

    await userEvent.click(screen.getByTestId("open-settings"));
    await userEvent.click(screen.getByTestId("check-github-status"));
    expect(localStorage.getItem("review-radar.check-github-status")).toBe("1");
    await userEvent.click(screen.getByRole("button", { name: "Close settings" }));
    await waitFor(() => expect(screen.getByTestId("refresh-all")).not.toBeDisabled());
    await userEvent.click(screen.getByTestId("refresh-all"));
    expect(await screen.findByTestId("github-status")).toBeInTheDocument();
  });
});
