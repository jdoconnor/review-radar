import { describe, expect, it } from "vitest";
import {
  MENTIONS_QUERY,
  extractMentions,
  findMention,
  isMentionUnread,
  mentionsSearchText,
  stripNonProse,
  unreadBySubject,
  type MentionsPayload,
  type MentionSubjectNode,
} from "../src/lib/mentions";

const RATE = { limit: 5000, remaining: 4999, resetAt: "2026-10-22T13:00:00Z", cost: 1 };

function payload(nodes: MentionSubjectNode[]): MentionsPayload {
  return { search: { nodes }, viewer: { login: "jdoconnor" }, rateLimit: RATE };
}

function pr(overrides: Partial<MentionSubjectNode> = {}): MentionSubjectNode {
  return {
    __typename: "PullRequest",
    id: "PR_1",
    number: 7,
    title: "Tidy the cache",
    url: "https://github.com/acme/app/pull/7",
    state: "OPEN",
    createdAt: "2026-11-01T10:00:00Z",
    updatedAt: "2026-11-03T10:00:00Z",
    body: "No mention here.",
    repository: { nameWithOwner: "acme/app" },
    author: { login: "alice" },
    comments: { nodes: [] },
    reviews: { nodes: [] },
    ...overrides,
  };
}

describe("mentions query", () => {
  it("is one search for mentions of the viewer", () => {
    expect(mentionsSearchText()).toContain("mentions:@me");
    expect(MENTIONS_QUERY.match(/search\(/g)).toHaveLength(1);
  });
});

describe("findMention", () => {
  it("matches @login as a word, case-insensitively", () => {
    expect(findMention("hey @JDOConnor, look", "jdoconnor")).toBe(4);
    expect(findMention("@jdoconnor first", "jdoconnor")).toBe(0);
  });

  it("ignores emails, longer logins and team paths", () => {
    expect(findMention("mail me@jdoconnor.com", "jdoconnor")).toBe(-1);
    expect(findMention("ping @jdoconnor-bot", "jdoconnor")).toBe(-1);
    expect(findMention("ping @jdoconnor2", "jdoconnor")).toBe(-1);
    expect(findMention("org/@jdoconnor", "jdoconnor")).toBe(-1);
  });
});

describe("stripNonProse", () => {
  it("drops quoted replies and code", () => {
    const text = "> @jdoconnor said this\nthanks\n```\n@jdoconnor\n```\n`@jdoconnor`";
    expect(findMention(stripNonProse(text), "jdoconnor")).toBe(-1);
  });
});

describe("extractMentions", () => {
  it("finds the comment that mentions the viewer, with author, link and snippet", () => {
    const mentions = extractMentions(
      payload([
        pr({
          comments: {
            nodes: [
              {
                id: "C_1",
                url: "https://github.com/acme/app/pull/7#issuecomment-1",
                createdAt: "2026-11-02T10:00:00Z",
                body: "Could **@jdoconnor** check the [eviction](https://x.test) path?",
                author: { login: "bob" },
              },
              {
                id: "C_2",
                url: "u",
                createdAt: "2026-11-02T11:00:00Z",
                body: "unrelated",
                author: { login: "carol" },
              },
            ],
          },
        }),
      ]),
      "jdoconnor",
    );
    expect(mentions).toHaveLength(1);
    expect(mentions[0]).toMatchObject({
      id: "C_1",
      subjectKey: "acme/app#7",
      subjectKind: "pr",
      author: "bob",
      source: "comment",
      url: "https://github.com/acme/app/pull/7#issuecomment-1",
    });
    expect(mentions[0]?.snippet).toBe("Could @jdoconnor check the eviction path?");
  });

  it("skips mentions the viewer wrote, and orders newest first across subjects", () => {
    const mentions = extractMentions(
      payload([
        pr({
          body: "cc @jdoconnor",
          comments: {
            nodes: [
              { id: "C_self", url: "u", createdAt: "2026-11-05T00:00:00Z", body: "@jdoconnor note to self", author: { login: "jdoconnor" } },
            ],
          },
          reviews: {
            nodes: [
              { id: "R_1", url: "r", submittedAt: "2026-11-04T00:00:00Z", body: "@jdoconnor please look", author: { login: "dan" } },
            ],
          },
        }),
        {
          ...pr({ __typename: "Issue", id: "I_1", number: 9, body: "@jdoconnor FYI", createdAt: "2026-11-06T00:00:00Z" }),
          reviews: undefined,
        },
      ]),
      "jdoconnor",
    );
    expect(mentions.map((mention) => mention.id)).toEqual(["I_1", "R_1", "PR_1"]);
    expect(mentions[0]?.subjectKind).toBe("issue");
    expect(mentions[1]?.source).toBe("review");
    expect(mentions[2]?.source).toBe("description");
  });

  it("keeps a subject GitHub matched even when the mention is outside the fetched text", () => {
    const mentions = extractMentions(payload([pr()]), "jdoconnor");
    expect(mentions).toHaveLength(1);
    expect(mentions[0]).toMatchObject({ id: "PR_1:thread", source: "thread", createdAt: "2026-11-03T10:00:00Z" });
  });

  it("ignores nodes without a type and tolerates a malformed payload", () => {
    expect(extractMentions(payload([{ id: "x", number: 1 }]), "jdoconnor")).toEqual([]);
    expect(extractMentions({ rateLimit: RATE } as MentionsPayload, "jdoconnor")).toEqual([]);
    expect(extractMentions(null, "jdoconnor")).toEqual([]);
  });
});

describe("unread state", () => {
  const now = Date.parse("2026-11-10T00:00:00Z");
  const base = extractMentions(
    payload([pr({ body: "@jdoconnor hi", createdAt: "2026-11-08T00:00:00Z" })]),
    "jdoconnor",
  )[0]!;

  it("is unread until marked seen after it was written", () => {
    expect(isMentionUnread(base, null, now)).toBe(true);
    expect(isMentionUnread(base, Date.parse("2026-11-07T00:00:00Z"), now)).toBe(true);
    expect(isMentionUnread(base, Date.parse("2026-11-09T00:00:00Z"), now)).toBe(false);
  });

  it("never counts old mentions as unread", () => {
    expect(isMentionUnread(base, null, Date.parse("2026-12-30T00:00:00Z"))).toBe(false);
  });

  it("keeps a marked thread mention read when the subject updates later", () => {
    const thread = { ...base, id: "PR_1:thread", source: "thread" as const };
    expect(isMentionUnread(thread, null, now)).toBe(true);
    expect(isMentionUnread(thread, Date.parse("2026-11-01T00:00:00Z"), now)).toBe(false);
  });

  it("counts unread mentions per pull request", () => {
    const counts = unreadBySubject([base, { ...base, id: "other" }], new Set([base.id, "other"]));
    expect(counts.get("acme/app#7")).toBe(2);
  });
});
