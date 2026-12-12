export interface RateLimit {
  limit: number;
  remaining: number;
  resetAt: string;
  cost: number;
}

/** Cursor pagination state for one search connection. */
export interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}

export type CheckState = "success" | "failure" | "pending" | "neutral" | "unknown";

export interface CheckSummary {
  state: CheckState;
  total: number;
  failing: number;
  pending: number;
}

export type ReviewState = "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";

export interface ReviewNode {
  id: string;
  state: ReviewState;
  submittedAt: string | null;
  /**
   * `__typename` is `Bot` for a GitHub App (Dependabot, Copilot, a lint bot)
   * and `User` for a person. Cached responses from before it was requested
   * omit it; see `isBotAuthor`.
   */
  author: { login: string; __typename?: string } | null;
}

export interface CommentNode {
  id: string;
  createdAt: string;
  author: { login: string } | null;
}

export interface LabelNode {
  name: string;
  color: string;
}

export interface ReviewerNode {
  requestedReviewer:
    | { __typename: "User"; login: string }
    | { __typename: "Team"; name: string; slug: string }
    | null;
}

/** The pull request a stacked pull request sits on, once it is identified. */
export interface StackedOnNode {
  number: number;
  url: string;
}

/**
 * Native GitHub stacked pull requests. `stack` is null for a pull request that
 * stands alone; `stackEntry` carries its place in the stack.
 */
export interface StackNode {
  number: number;
  size: number;
  baseRefName: string;
  /** The stack's rungs, lowest first. Absent on older cached responses. */
  entries?: { nodes: Array<StackEntryNode | null> } | null;
}

export interface StackEntryNode {
  /** 1 is closest to the stack's base branch. */
  position: number;
  /** The pull request that occupies this position in the stack. */
  pullRequest?: StackedOnNode | null;
}

export interface StackMembership {
  number: number;
  size: number;
  baseRefName: string;
  /** Null when GitHub did not return `stackEntry` for the pull request. */
  position: number | null;
  /**
   * True when the pull request was not reported as a native GitHub stack, but
   * its base branch is another branch (not `main` or `staging`), so it is
   * effectively stacked anyway.
   */
  inferred?: boolean;
  /**
   * The pull request this one is stacked on, so the base branch can be a link
   * rather than an inert branch name. Absent when it could not be identified.
   */
  stackedOn?: StackedOnNode | null;
}

export interface CheckContextNode {
  __typename: "CheckRun" | "StatusContext";
  name?: string;
  conclusion?: string | null;
  status?: string;
  context?: string;
  state?: string;
}

/**
 * GitHub's own merge-state verdict. `BEHIND` means the head branch is out of
 * date with its base, so it needs a rebase or an "Update branch" before it can
 * merge cleanly. Absent on responses cached before this field was requested.
 */
export type MergeStateStatus =
  | "BEHIND"
  | "BLOCKED"
  | "CLEAN"
  | "DIRTY"
  | "DRAFT"
  | "HAS_HOOKS"
  | "UNKNOWN"
  | "UNSTABLE";

export interface PullRequestNode {
  id: string;
  number: number;
  title: string;
  url: string;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  /**
   * GitHub's merge-state verdict; see `MergeStateStatus`. Absent on list
   * responses: the verdict is computed per pull request, so it is fetched by
   * the lean merge-status query and overlaid afterwards.
   */
  mergeStateStatus?: MergeStateStatus;
  reviewDecision: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | null;
  /** Branch the pull request would merge into. */
  baseRefName?: string;
  /** Branch the pull request's commits live on, another pull request's base. */
  headRefName?: string;
  repository: { nameWithOwner: string };
  author: { login: string; avatarUrl: string } | null;
  labels: { nodes: LabelNode[] } | null;
  reviewRequests: { totalCount: number; nodes: ReviewerNode[] } | null;
  /** Null or absent when the pull request is not part of a native stack. */
  stack?: StackNode | null;
  stackEntry?: StackEntryNode | null;
  reviews: { nodes: ReviewNode[] } | null;
  comments: { totalCount: number; nodes: CommentNode[] } | null;
  commits: {
    nodes: Array<{
      commit: {
        statusCheckRollup: {
          state: string;
          contexts: { totalCount: number; nodes: Array<CheckContextNode | null> } | null;
        } | null;
      };
    } | null>;
  } | null;
}

export type SearchNodes = Array<PullRequestNode | Record<string, never>>;

export interface SearchPayload {
  search: { nodes: SearchNodes; pageInfo?: PageInfo };
  viewer: { login: string };
  rateLimit: RateLimit;
}

/** One pull request's merge-state verdict, as the lean merge-status query returns it. */
export interface MergeStatusNode {
  id: string;
  mergeStateStatus?: MergeStateStatus | null;
}

/** The lean merge-status response: node ids in, verdicts out. */
export interface MergeStatusPayload {
  nodes: Array<MergeStatusNode | null>;
  rateLimit: RateLimit;
}

/**
 * The "my pull requests" view runs two searches in one request: the PRs the
 * viewer authored and the PRs assigned to them. `search` is the legacy single
 * connection, kept so an older cached response still reads.
 */
export interface MySearchPayload {
  search?: { nodes: SearchNodes; pageInfo?: PageInfo };
  authored?: { nodes: SearchNodes; pageInfo?: PageInfo };
  assigned?: { nodes: SearchNodes; pageInfo?: PageInfo };
  viewer?: { login: string };
  rateLimit: RateLimit;
}

/** Every condition that keeps an authored pull request from being merged. */
export type MergeBlocker =
  | "draft"
  | "conflicts"
  | "changes-requested"
  | "bot-changes-requested"
  | "ci-failing"
  | "ci-running"
  | "review-required"
  | "reviewers-requested"
  | "mergeability-unknown"
  | "stacked";

export interface MergeReadiness {
  state: "ready" | "waiting";
  /** Blocking conditions, most important first, so `reasons[0]` is the headline. */
  blockers: MergeBlocker[];
  /** Display labels aligned with `blockers`. */
  reasons: string[];
  /**
   * The pull request the stack is waiting on, when it is known. Only set when
   * `stacked` is a blocker, so a reason can point at it.
   */
  stackedOn?: StackedOnNode;
}

export interface PullRequestSummary {
  key: string;
  id: string;
  number: number;
  title: string;
  url: string;
  repo: string;
  author: string;
  authorAvatarUrl: string | null;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  mergeable: PullRequestNode["mergeable"];
  /** True when the head branch is behind its base and needs a rebase/update. */
  needsRebase: boolean;
  reviewDecision: PullRequestNode["reviewDecision"];
  /** Branch the pull request would merge into; empty when GitHub omitted it. */
  baseRefName: string;
  labels: LabelNode[];
  reviewRequestedFromMe: boolean;
  /** A `User` reviewer in `reviewRequests` is the viewer. */
  directReviewRequest: boolean;
  pendingReviewRequests: number;
  /** Display labels for pending requests: users as `@login`, teams by name. */
  requestedReviewers: string[];
  /** False when GitHub omitted `reviewRequests`, for example on a permission error. */
  reviewersKnown: boolean;
  /**
   * Stack membership: GitHub's native stack when present, otherwise inferred
   * from a base branch that is not `main` or `staging`. Null when the pull
   * request merges straight into a stable branch.
   */
  stack: StackMembership | null;
  teamReviewRequests: string[];
  approvals: number;
  approvedByViewer: boolean;
  approvalsByOthers: number;
  viewerKnown: boolean;
  /** People (not bots) whose latest decisive review requests changes. */
  changesRequested: number;
  /**
   * Bots (GitHub Apps) whose latest decisive review requests changes. Kept
   * apart from `changesRequested` because a bot's verdict is automated
   * feedback, not a person waiting on a reply.
   */
  botChangesRequested?: number;
  /** Logins behind `changesRequested`, for tooltips. */
  changeRequesters?: string[];
  /** Logins behind `botChangesRequested`, for tooltips. */
  botChangeRequesters?: string[];
  comments: number;
  newActivity: number;
  lastSeenAt: number | null;
  /** Unread `@viewer` mentions on this pull request; see lib/mentions.ts. */
  unreadMentions?: number;
  checks: CheckSummary;
  /** Whether every known condition for merging is satisfied, and what is left. */
  readiness: MergeReadiness;
}

/**
 * One queue row: a pull request plus how many rungs deep it sits in a stack. A
 * depth of 0 is a standalone pull request or the base of a stack.
 */
export interface StackedRow {
  pr: PullRequestSummary;
  depth: number;
  /** Keys of the rows stacked directly on this one, in display order. */
  childKeys: string[];
  /** How many rows a collapse of this row would hide, at every level below it. */
  descendants: number;
}

export interface ViewerPayload {
  viewer: { login: string; avatarUrl: string; name: string | null };
  rateLimit: RateLimit;
}
