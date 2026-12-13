import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App } from "../src/App";
import { clearCache } from "../src/lib/cache";
import { changeRequestsByKind, isBotAuthor, toSummary } from "../src/lib/normalize";
import {
  DEFAULT_BOT_LOGINS,
  loadSettings,
  parseBotLogins,
  saveSettings,
} from "../src/lib/settings";
import type { ReviewNode } from "../src/lib/types";
import { installFakeIndexedDb } from "./fake-idb";
import { makePr, makeSearchPayload } from "./fixtures";

const KEY = "review-radar.bot-logins";

// A machine user: a regular account run by automation. GraphQL calls it a User.
const MACHINE_USER: ReviewNode = {
  id: "R_machine",
  state: "CHANGES_REQUESTED",
  submittedAt: "2026-10-20T11:00:00Z",
  author: { __typename: "User", login: "securitypal-eng-review" },
};

const PERSON: ReviewNode = {
  id: "R_person",
  state: "CHANGES_REQUESTED",
  submittedAt: "2026-10-20T11:00:00Z",
  author: { __typename: "User", login: "alice" },
};

describe("configured bot logins", () => {
  it("marks a listed login as a bot even when GitHub says User", () => {
    const author = MACHINE_USER.author;
    expect(isBotAuthor(author)).toBe(false);
    expect(isBotAuthor(author, ["securitypal-eng-review"])).toBe(true);
    // Case and a leading @ do not matter.
    expect(isBotAuthor(author, ["@SecurityPal-Eng-Review"])).toBe(true);
    expect(isBotAuthor(PERSON.author, ["securitypal-eng-review"])).toBe(false);
  });

  it("counts a machine user's change request as a bot's in the summary", () => {
    const pr = makePr({ reviews: { nodes: [MACHINE_USER, PERSON] } });
    expect(changeRequestsByKind([MACHINE_USER, PERSON], [...DEFAULT_BOT_LOGINS])).toEqual({
      humans: ["alice"],
      bots: ["securitypal-eng-review"],
    });
    const summary = toSummary(pr, {
      lastSeenAt: null,
      reviewRequestedFromMe: false,
      botLogins: DEFAULT_BOT_LOGINS,
    });
    expect(summary.changesRequested).toBe(1);
    expect(summary.botChangesRequested).toBe(1);
  });
});

describe("bot login settings", () => {
  beforeEach(() => localStorage.clear());

  it("defaults to the securitypal machine users", () => {
    const expected = ["securitypal-eng", "securitypal-eng-review", "securitypal-eng-reviewer"];
    expect(DEFAULT_BOT_LOGINS).toEqual(expected);
    expect(loadSettings().botLogins).toEqual(expected);
  });

  it("does not persist the defaults, so they can grow later", () => {
    saveSettings({ ...loadSettings(), theme: "dark" });
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("reads a stored copy of the old defaults as unset", () => {
    localStorage.setItem(KEY, "securitypal-eng,securitypal-eng-review");
    expect(loadSettings().botLogins).toEqual([...DEFAULT_BOT_LOGINS]);
    // A list the user changed is kept.
    localStorage.setItem(KEY, "securitypal-eng");
    expect(loadSettings().botLogins).toEqual(["securitypal-eng"]);
  });

  it("parses commas, spaces, @ and case, and drops duplicates", () => {
    expect(parseBotLogins(" @Lint-Bot, deploy-bot  lint-bot,,")).toEqual(["lint-bot", "deploy-bot"]);
  });

  it("round-trips an edited list, including a deliberately empty one", () => {
    saveSettings({ ...loadSettings(), botLogins: ["ci-runner"] });
    expect(loadSettings().botLogins).toEqual(["ci-runner"]);
    saveSettings({ ...loadSettings(), botLogins: [] });
    expect(localStorage.getItem(KEY)).toBe("");
    expect(loadSettings().botLogins).toEqual([]);
  });
});

describe("bot logins in the app", () => {
  const fake = installFakeIndexedDb();

  beforeEach(async () => {
    localStorage.clear();
    fake.reset();
    vi.stubGlobal("indexedDB", fake.factory);
    await clearCache();
    localStorage.setItem("review-radar.token", "test-token");
    const pr = makePr({ reviews: { nodes: [MACHINE_USER] } });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ data: makeSearchPayload([pr]) }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shows a default machine user's request as a bot's, and as a person's once removed", async () => {
    render(<App />);
    const queue = await screen.findByTestId("review-queue");
    const row = await within(queue).findByTestId("pr-row");
    expect(within(row).getByTestId("bot-changes-pill")).toBeInTheDocument();
    expect(within(row).queryByTestId("changes-pill")).toBeNull();

    await userEvent.click(screen.getByTestId("open-settings"));
    const field = screen.getByLabelText("Treat these accounts as bots");
    expect(field).toHaveValue("securitypal-eng, securitypal-eng-review, securitypal-eng-reviewer");
    await userEvent.clear(field);
    await userEvent.type(field, "securitypal-eng{Enter}");

    await waitFor(() => expect(localStorage.getItem(KEY)).toBe("securitypal-eng"));
    const updated = within(screen.getByTestId("review-queue")).getByTestId("pr-row");
    await waitFor(() => expect(within(updated).getByTestId("changes-pill")).toBeInTheDocument());
    expect(within(updated).queryByTestId("bot-changes-pill")).toBeNull();
  });
});
