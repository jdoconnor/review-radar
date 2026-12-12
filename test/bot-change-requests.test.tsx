import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { PullRequestRow } from "../src/components/PullRequestRow";
import {
  changeRequestsByKind,
  filterSummaries,
  isBotAuthor,
  sortForAttention,
  toSummary,
} from "../src/lib/normalize";
import type { PullRequestNode, ReviewNode } from "../src/lib/types";
import { makePr } from "./fixtures";

const GREEN_CHECKS: PullRequestNode["commits"] = {
  nodes: [
    {
      commit: {
        statusCheckRollup: { state: "SUCCESS", contexts: { totalCount: 0, nodes: [] } },
      },
    },
  ],
};

const HUMAN: ReviewNode = {
  id: "R_human",
  state: "CHANGES_REQUESTED",
  submittedAt: "2026-10-20T11:00:00Z",
  author: { __typename: "User", login: "alice" },
};

const BOT: ReviewNode = {
  id: "R_bot",
  state: "CHANGES_REQUESTED",
  submittedAt: "2026-10-20T11:05:00Z",
  author: { __typename: "Bot", login: "lint-checker" },
};

function prWith(reviews: ReviewNode[], overrides: Partial<PullRequestNode> = {}): PullRequestNode {
  return makePr({
    reviewDecision: null,
    reviews: { nodes: reviews },
    reviewRequests: { totalCount: 0, nodes: [] },
    commits: GREEN_CHECKS,
    ...overrides,
  });
}

function summaryOf(pr: PullRequestNode) {
  return toSummary(pr, { lastSeenAt: null, reviewRequestedFromMe: false, viewerLogin: "jdoconnor" });
}

describe("isBotAuthor", () => {
  it("trusts GraphQL's __typename", () => {
    expect(isBotAuthor({ __typename: "Bot", login: "copilot-pull-request-reviewer" })).toBe(true);
    expect(isBotAuthor({ __typename: "User", login: "alice" })).toBe(false);
    // __typename wins over a misleading login.
    expect(isBotAuthor({ __typename: "User", login: "robot[bot]" })).toBe(false);
  });

  it("falls back to the [bot] login suffix for cached responses without __typename", () => {
    expect(isBotAuthor({ login: "dependabot[bot]" })).toBe(true);
    expect(isBotAuthor({ login: "alice" })).toBe(false);
    expect(isBotAuthor(null)).toBe(false);
  });
});

describe("changeRequestsByKind", () => {
  it("splits change requests between people and bots", () => {
    expect(changeRequestsByKind([HUMAN, BOT])).toEqual({ humans: ["alice"], bots: ["lint-checker"] });
  });

  it("drops a bot whose latest review is no longer a change request", () => {
    const later: ReviewNode = { ...BOT, id: "R_bot2", state: "APPROVED", submittedAt: "2026-10-20T12:00:00Z" };
    expect(changeRequestsByKind([BOT, later])).toEqual({ humans: [], bots: [] });
  });
});

describe("summary and readiness", () => {
  it("counts a bot's change request separately from a person's", () => {
    const summary = summaryOf(prWith([HUMAN, BOT]));
    expect(summary.changesRequested).toBe(1);
    expect(summary.botChangesRequested).toBe(1);
    expect(summary.changeRequesters).toEqual(["alice"]);
    expect(summary.botChangeRequesters).toEqual(["lint-checker"]);
    expect(summary.readiness.blockers).toEqual(["changes-requested", "bot-changes-requested"]);
  });

  it("names a bot-only change request as its own blocker", () => {
    const readiness = summaryOf(prWith([BOT])).readiness;
    expect(readiness.state).toBe("waiting");
    expect(readiness.blockers).toEqual(["bot-changes-requested"]);
    expect(readiness.reasons).toEqual(["Bot requested changes"]);
  });

  it("keeps a person's change request working without __typename (old cache)", () => {
    const summary = summaryOf(prWith([{ ...HUMAN, author: { login: "alice" } }]));
    expect(summary.changesRequested).toBe(1);
    expect(summary.botChangesRequested).toBe(0);
  });

  it("keeps bot-only requests in the Changes filter and ranks them below people's", () => {
    const human = summaryOf(prWith([HUMAN], { id: "h", number: 1, updatedAt: "2026-10-20T10:00:00Z" }));
    const bot = summaryOf(prWith([BOT], { id: "b", number: 2, updatedAt: "2026-10-21T10:00:00Z" }));
    const filtered = filterSummaries([human, bot], {
      text: "",
      repo: "",
      onlyFailing: false,
      onlyChanges: true,
      onlyNew: false,
    });
    expect(filtered).toHaveLength(2);
    expect(sortForAttention([bot, human]).map((pr) => pr.number)).toEqual([1, 2]);
  });
});

describe("PullRequestRow", () => {
  function renderRow(reviews: ReviewNode[]) {
    render(
      <PullRequestRow
        pr={summaryOf(prWith(reviews))}
        kind="mine"
        viewerLogin="jdoconnor"
        selected={false}
        onSelect={() => {}}
        onMarkSeen={() => {}}
      />,
    );
  }

  it("shows people's and bots' change requests as separate pills", () => {
    renderRow([HUMAN, BOT]);
    const human = screen.getByTestId("changes-pill");
    expect(human).toHaveTextContent("1 change requested");
    expect(human).toHaveAttribute("title", "Changes requested by @alice");
    const bot = screen.getByTestId("bot-changes-pill");
    expect(bot).toHaveTextContent("1 bot requested changes");
    expect(bot).toHaveAttribute("title", "Changes requested by @lint-checker");
  });

  it("shows only the bot pill when only a bot asked for changes", () => {
    renderRow([BOT]);
    expect(screen.queryByTestId("changes-pill")).toBeNull();
    expect(screen.getByTestId("bot-changes-pill")).toBeInTheDocument();
  });
});
