import type { RateLimit } from "./types";

/**
 * Mentions: issues and pull requests where someone wrote `@viewer`.
 *
 * GitHub's notifications API would be the obvious source, but it is REST-only
 * and fine-grained tokens cannot read it. `mentions:@me` search works with the
 * same token the rest of the dashboard uses, and nesting the comment and
 * review bodies lets us find *which* comment mentioned the viewer, who wrote
 * it and when — all in one request, like every other view.
 */

/** How many mentioning issues and pull requests one request fetches. */
export const MENTION_PAGE_SIZE = 25;

/** Mentions older than this never count as unread. */
export const MENTION_UNREAD_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const RATE_LIMIT = `rateLimit { limit remaining resetAt cost }`;

export const MENTIONS_QUERY = `
  query Mentions($search: String!) {
    search(query: $search, type: ISSUE, first: ${MENTION_PAGE_SIZE}) {
      nodes {
        __typename
        ... on Issue {
          id number title url state createdAt updatedAt body
          repository { nameWithOwner }
          author { login }
          comments(last: 30) { nodes { id url createdAt body author { login } } }
        }
        ... on PullRequest {
          id number title url state createdAt updatedAt body
          repository { nameWithOwner }
          author { login }
          comments(last: 30) { nodes { id url createdAt body author { login } } }
          reviews(last: 20) { nodes { id url submittedAt body author { login } } }
        }
      }
    }
    viewer { login }
    ${RATE_LIMIT}
  }
`;

export function mentionsSearchText(): string {
  return "mentions:@me archived:false sort:updated-desc";
}

export function mentionsVariables(): Record<string, unknown> {
  return { search: mentionsSearchText() };
}

interface TextNode {
  id?: string;
  url?: string;
  createdAt?: string;
  submittedAt?: string | null;
  body?: string | null;
  author?: { login: string } | null;
}

export interface MentionSubjectNode {
  __typename?: string;
  id?: string;
  number?: number;
  title?: string;
  url?: string;
  state?: string;
  createdAt?: string;
  updatedAt?: string;
  body?: string | null;
  repository?: { nameWithOwner: string } | null;
  author?: { login: string } | null;
  comments?: { nodes: Array<TextNode | null> } | null;
  reviews?: { nodes: Array<TextNode | null> } | null;
}

export interface MentionsPayload {
  search?: { nodes?: Array<MentionSubjectNode | null> } | null;
  viewer?: { login: string };
  rateLimit: RateLimit;
}

export type MentionSource = "description" | "comment" | "review" | "thread";

export interface Mention {
  /** Stable per mention: the comment/review id, or the subject id for its description. */
  id: string;
  /** `owner/repo#n`, the same key the pull request lists use. */
  subjectKey: string;
  subjectKind: "pr" | "issue";
  subjectState: string;
  repo: string;
  number: number;
  title: string;
  /** Deep link: the comment or review when known, otherwise the issue/PR. */
  url: string;
  author: string;
  createdAt: string;
  source: MentionSource;
  /** A short plain-text excerpt around the mention; empty when not known. */
  snippet: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Markdown with the parts that are not the author addressing anyone removed:
 * quoted replies (`> @you said…`), fenced code and inline code. A reply that
 * quotes an old mention is not a new mention.
 */
export function stripNonProse(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/~~~[\s\S]*?(~~~|$)/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .split(/\r?\n/)
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

/** Index of `@login` used as a mention, or -1. Not an email or a longer login. */
export function findMention(text: string, login: string): number {
  if (!login) return -1;
  const pattern = new RegExp(`(^|[^\\w/.@-])@${escapeRegExp(login)}(?![\\w-])`, "i");
  const match = pattern.exec(text);
  if (!match) return -1;
  return match.index + (match[1] ?? "").length;
}

/** A one-line excerpt around a mention, with light markdown removed. */
export function mentionSnippet(text: string, index: number, max = 160): string {
  const start = Math.max(0, index - Math.floor(max / 3));
  const end = Math.min(text.length, start + max);
  const clean = text
    .slice(start, end)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/(\*\*|__|^#+\s*)/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  return `${start > 0 ? "…" : ""}${clean}${end < text.length ? "…" : ""}`;
}

function subjectKind(node: MentionSubjectNode): "pr" | "issue" | null {
  if (node.__typename === "PullRequest") return "pr";
  if (node.__typename === "Issue") return "issue";
  return null;
}

/**
 * Every mention of the viewer in a mentions search response, newest first.
 *
 * Each comment, review and description is checked for `@viewer`; mentions the
 * viewer wrote themselves are skipped. When GitHub matched a subject but none
 * of the fetched text names the viewer — the mention is in an inline review
 * thread or an older comment outside the fetched window — the subject still
 * appears once, as a `thread` mention dated by its last update, so nothing
 * GitHub found is silently dropped.
 */
export function extractMentions(
  payload: MentionsPayload | null | undefined,
  viewerLogin: string | null | undefined,
): Mention[] {
  const login = viewerLogin ?? payload?.viewer?.login ?? "";
  if (!login) return [];
  const self = login.toLowerCase();
  const mentions: Mention[] = [];
  for (const node of payload?.search?.nodes ?? []) {
    if (!node || typeof node.id !== "string" || typeof node.number !== "number") continue;
    const kind = subjectKind(node);
    if (!kind) continue;
    const repo = node.repository?.nameWithOwner ?? "";
    const base = {
      subjectKey: `${repo}#${node.number}`,
      subjectKind: kind,
      subjectState: node.state ?? "OPEN",
      repo,
      number: node.number,
      title: node.title ?? "",
    };
    const found: Mention[] = [];
    const consider = (
      id: string | undefined,
      body: string | null | undefined,
      author: string | undefined,
      createdAt: string | null | undefined,
      url: string | undefined,
      source: MentionSource,
    ): void => {
      if (!id || !body || !createdAt) return;
      if (!author || author.toLowerCase() === self) return;
      const prose = stripNonProse(body);
      const index = findMention(prose, login);
      if (index < 0) return;
      found.push({
        ...base,
        id,
        url: url || node.url || "",
        author,
        createdAt,
        source,
        snippet: mentionSnippet(prose, index),
      });
    };

    consider(node.id, node.body, node.author?.login, node.createdAt, node.url, "description");
    for (const comment of node.comments?.nodes ?? []) {
      if (!comment) continue;
      consider(comment.id, comment.body, comment.author?.login, comment.createdAt, comment.url, "comment");
    }
    for (const review of node.reviews?.nodes ?? []) {
      if (!review) continue;
      consider(review.id, review.body, review.author?.login, review.submittedAt, review.url, "review");
    }

    if (found.length === 0 && node.updatedAt) {
      found.push({
        ...base,
        id: `${node.id}:thread`,
        url: node.url ?? "",
        author: "",
        createdAt: node.updatedAt,
        source: "thread",
        snippet: "",
      });
    }
    mentions.push(...found);
  }
  return mentions.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

/** The last-seen key for one mention, kept in the same map as pull requests. */
export function mentionSeenKey(mention: Pick<Mention, "id">): string {
  return `mention:${mention.id}`;
}

/**
 * Unread: not marked seen, and recent. A `thread` mention has no comment of
 * its own — its date is the subject's last update — so once marked it stays
 * read; otherwise every later, unrelated comment would raise it again.
 */
export function isMentionUnread(
  mention: Mention,
  seenAt: number | null,
  now = Date.now(),
): boolean {
  const created = Date.parse(mention.createdAt);
  if (!Number.isFinite(created)) return false;
  if (now - created > MENTION_UNREAD_WINDOW_MS) return false;
  if (seenAt === null) return true;
  return mention.source !== "thread" && seenAt < created;
}

/** Unread mention counts per `owner/repo#n`, for the "@ you" pill on list rows. */
export function unreadBySubject(mentions: Mention[], unread: ReadonlySet<string>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const mention of mentions) {
    if (!unread.has(mention.id)) continue;
    counts.set(mention.subjectKey, (counts.get(mention.subjectKey) ?? 0) + 1);
  }
  return counts;
}

export function sourceLabel(source: MentionSource): string {
  switch (source) {
    case "description":
      return "in the description";
    case "comment":
      return "in a comment";
    case "review":
      return "in a review";
    case "thread":
      return "in a thread";
  }
}
