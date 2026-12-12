import type { ReactNode } from "react";
import type { CheckState, MergeReadiness, PullRequestSummary } from "../lib/types";
import { checkLabel, relativeTime } from "../lib/normalize";

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <span
      className="loading loading-dots loading-sm text-primary"
      role="status"
      aria-label={label}
    />
  );
}

export function EmptyState({
  title,
  body,
  icon = "✓",
}: {
  title: string;
  body: string;
  icon?: string;
}) {
  return (
    <div className="card card-border empty-state" data-testid="empty-state">
      <span className="empty-icon" aria-hidden="true">
        {icon}
      </span>
      <h2>{title}</h2>
      <p>{body}</p>
    </div>
  );
}

function StatusIcon({
  children,
  label,
  testId,
  className = "",
  count,
  dataApproval,
  dataCount,
  dataReviewerState,
}: {
  children: ReactNode;
  label: string;
  testId: string;
  className?: string;
  count?: number;
  dataApproval?: "viewer" | "others" | "unknown" | "none";
  dataCount?: number;
  dataReviewerState?: "none" | "requested";
}) {
  return (
    <span
      className={`status-icon ${className}`.trim()}
      data-testid={testId}
      data-approval={dataApproval}
      data-count={dataCount}
      data-reviewer-state={dataReviewerState}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className="status-glyph" aria-hidden="true">
        {children}
      </span>
      {count != null ? (
        <span className="status-count" aria-hidden="true">
          {count}
        </span>
      ) : null}
      <span className="sr-only">{label}</span>
    </span>
  );
}

function ApprovalGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="m5.1 8.2 1.9 1.9 3.9-4.2"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <path
        d="M1.75 8h3l1.5-4 3.5 8 1.5-4h3"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ConflictGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <path
        d="M8 2.25 14 13.25H2L8 2.25Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path d="M8 6v3.25" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="8" cy="11.5" r=".75" fill="currentColor" />
    </svg>
  );
}

function CommentGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <path
        d="M2.25 3.25h11.5v7.5H7l-3.25 2.5v-2.5h-1.5v-7.5Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ReviewerGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <circle cx="6" cy="5" r="2.5" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M1.75 13.25c0-2.1 1.9-3.75 4.25-3.75s4.25 1.65 4.25 3.75"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path d="M12.25 3.25v4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M10.25 5.25h4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

function RebaseGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <path
        d="M2.75 8a5.25 5.25 0 0 1 9.4-2.66M13.25 8a5.25 5.25 0 0 1-9.4 2.66"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
      <path
        d="M12.6 2.4v2.9H9.7M3.4 13.6v-2.9h2.9"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function StackGlyph() {
  return (
    <svg viewBox="0 0 16 16" fill="none" focusable="false">
      <path
        d="M8 1.75 14 5 8 8.25 2 5l6-3.25Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <path
        d="m2.75 8 5.25 2.85L13.25 8"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="m2.75 11 5.25 2.85L13.25 11"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ApprovalStatus({ pr }: { pr: PullRequestSummary }) {
  const others = pr.approvalsByOthers;
  if (pr.approvedByViewer) {
    const label =
      others > 0
        ? `You approved (${pr.approvals} approval${pr.approvals === 1 ? "" : "s"}, ${others} other${others === 1 ? "" : "s"})`
        : `You approved (${pr.approvals} approval${pr.approvals === 1 ? "" : "s"})`;
    return (
      <StatusIcon
        label={label}
        testId="approval-pill"
        className="approval"
        count={pr.approvals}
        dataApproval="viewer"
      >
        <ApprovalGlyph />
      </StatusIcon>
    );
  }
  if (pr.approvalsByOthers > 0) {
    const label = `${pr.approvalsByOthers} approval${pr.approvalsByOthers === 1 ? "" : "s"}${
      pr.viewerKnown ? " by others" : ""
    }`;
    return (
      <StatusIcon
        label={label}
        testId="approval-pill"
        className="approval"
        count={pr.approvalsByOthers}
        dataApproval={pr.viewerKnown ? "others" : "unknown"}
      >
        <ApprovalGlyph />
      </StatusIcon>
    );
  }
  return (
    <StatusIcon
      label="No approvals"
      testId="approval-pill"
      className="status-muted"
      count={0}
      dataApproval="none"
    >
      <ApprovalGlyph />
    </StatusIcon>
  );
}

export function CheckStatus({ state, failing, total }: { state: CheckState; failing: number; total: number }) {
  const label = state === "failure" && failing > 0 ? `${failing}/${total} failing` : checkLabel(state);
  return (
    <StatusIcon label={label} testId="check-pill" className={`check-${state}`}>
      <CheckGlyph />
    </StatusIcon>
  );
}

function requestersTitle(who: string, names: string[] | undefined): string | undefined {
  if (!names || names.length === 0) return undefined;
  return `${who} requested by ${names.map((name) => `@${name}`).join(", ")}`;
}

/** Change requests from people: someone is waiting on a reply or a fix. */
export function ChangesPill({ count, names }: { count: number; names?: string[] }) {
  if (count <= 0) return null;
  return (
    <span
      className="badge badge-sm badge-error badge-outline changes"
      data-testid="changes-pill"
      data-requester-kind="human"
      title={requestersTitle("Changes", names)}
    >
      {count} change{count === 1 ? "" : "s"} requested
    </span>
  );
}

/**
 * Change requests from bots (GitHub Apps such as a linter, a security scanner
 * or an AI reviewer). Shown apart from people's requests, in amber rather than
 * red, because nobody is waiting on a conversation: the fix is usually to push
 * a change that satisfies the bot or to dismiss its review.
 */
export function BotChangesPill({ count, names }: { count: number; names?: string[] }) {
  if (count <= 0) return null;
  const label = `${count} ${count === 1 ? "bot" : "bots"} requested changes`;
  return (
    <span
      className="badge badge-sm badge-outline bot-changes"
      data-testid="bot-changes-pill"
      data-requester-kind="bot"
      title={requestersTitle("Changes", names) ?? label}
    >
      {label}
    </span>
  );
}

export function NewActivityPill({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="badge badge-sm fresh" data-testid="new-activity">
      {count} new
    </span>
  );
}

export function MentionPill({ count }: { count: number }) {
  if (count <= 0) return null;
  const label = `${count} unread ${count === 1 ? "mention" : "mentions"} of you`;
  return (
    <span className="badge badge-sm mention-pill" data-testid="mention-pill" title={label}>
      <span aria-hidden="true">@ you{count > 1 ? ` ×${count}` : ""}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

export function DraftPill() {
  return (
    <span className="badge badge-sm badge-ghost draft" data-testid="draft-pill">
      Draft
    </span>
  );
}

export function ConflictStatus({ conflicting }: { conflicting: boolean }) {
  if (!conflicting) return null;
  return (
    <StatusIcon label="Merge conflicts" testId="conflict-pill" className="conflict">
      <ConflictGlyph />
    </StatusIcon>
  );
}

/**
 * GitHub marks a pull request `BEHIND` when its head branch is out of date with
 * the base. Nothing on the row would otherwise say why it matched the "Needs
 * rebase" filter, so the state gets its own compact icon.
 */
export function RebaseStatus({ behind }: { behind: boolean }) {
  if (!behind) return null;
  return (
    <StatusIcon
      label="Needs rebase: the branch is behind its base"
      testId="rebase-pill"
      className="rebase"
    >
      <RebaseGlyph />
    </StatusIcon>
  );
}

export function CommentsStatus({ count }: { count: number }) {
  const label = `${count} comment${count === 1 ? "" : "s"}`;
  return (
    <StatusIcon label={label} testId="comments" count={count}>
      <CommentGlyph />
    </StatusIcon>
  );
}

export function DirectReviewPill({ viewer }: { viewer: string | null }) {
  return (
    <span
      className="badge badge-sm badge-info badge-outline direct"
      data-testid="direct-review"
      title={viewer ? `Review requested from @${viewer}` : "Review requested from you"}
    >
      Direct
    </span>
  );
}

export function TeamReviewPill({ teams }: { teams: string[] }) {
  if (teams.length === 0) return null;
  return (
    <span className="badge badge-sm badge-info badge-outline team" data-testid="team-review" title={teams.join(", ")}>
      Team review
    </span>
  );
}

/**
 * How many reviewers are already requested on an authored PR. It shares the
 * icon-and-count shape of the other row statuses so a zero still reads at a
 * glance without a text pill taking over the row. Zero stays called out in amber
 * because that is the case a user wants to notice.
 */
export function ReviewersPill({
  count,
  names,
  known,
}: {
  count: number;
  names: string[];
  known: boolean;
}) {
  if (!known) return null;
  const noun = count === 1 ? "reviewer" : "reviewers";
  const listed = names.slice(0, 5).join(", ");
  const more = count > names.length ? `${listed ? ", " : ""}${count - names.length} more` : "";
  const label =
    count === 0
      ? "0 reviewers requested. Add a reviewer on GitHub if you meant to."
      : `${count} ${noun} requested${listed ? `: ${listed}${more}` : ""}`;
  return (
    <StatusIcon
      label={label}
      testId="reviewers-pill"
      className={`reviewers${count === 0 ? " missing" : ""}`}
      count={count}
      dataCount={count}
      dataReviewerState={count === 0 ? "none" : "requested"}
    >
      <ReviewerGlyph />
    </StatusIcon>
  );
}

/**
 * Stack membership from GitHub or inferred from a base branch that is not
 * `main` or `staging`. The pill says which rung of a native stack the pull
 * request occupies; a pull request that merges straight to a stable branch
 * renders nothing.
 */
export function StackPill({ stack }: { stack: PullRequestSummary["stack"] }) {
  if (!stack) return null;
  const inferred = stack.inferred === true;
  const hasPosition = stack.position !== null;
  const hasSize = stack.size > 0;
  const visible = inferred
    ? "Stack"
    : hasPosition && hasSize
      ? `Stack ${stack.position}/${stack.size}`
      : hasSize
        ? `Stack · ${stack.size} PRs`
        : "Stack";
  const target = stack.baseRefName ? ` targeting ${stack.baseRefName}` : "";
  const description = inferred
    ? stack.baseRefName
      ? `Stacked on ${stack.baseRefName}, which is not main or staging.`
      : "Stacked on another branch, not main or staging."
    : hasPosition && hasSize
      ? `Part of a ${stack.size}-pull-request stack, position ${stack.position}${target}.`
      : hasSize
        ? `Part of a ${stack.size}-pull-request stack${target}.`
        : "Part of a pull request stack.";
  return (
    <span
      className={`badge badge-sm badge-info badge-outline stack${inferred ? " inferred" : ""}`}
      data-testid="stack-pill"
      data-stack-number={stack.number || undefined}
      data-stack-size={hasSize ? stack.size : undefined}
      data-stack-position={stack.position ?? undefined}
      data-stack-base={stack.baseRefName || undefined}
      data-stack-inferred={inferred ? "true" : undefined}
      role="img"
      aria-label={description}
      title={description}
    >
      <StackGlyph />
      <span aria-hidden="true">{visible}</span>
    </span>
  );
}

/**
 * One-glance answer for an authored PR: green when nothing is left to wait on,
 * otherwise the headline blocker. The complete list is in the tooltip so a row
 * never hides *why* it is waiting.
 *
 * When the headline blocker is a stack and the pull request it waits on is
 * known, that message is a link to it, so getting to the base PR is one click.
 */
export function MergeReadinessPill({ readiness }: { readiness: MergeReadiness }) {
  const ready = readiness.state === "ready";
  const reasons = readiness.reasons;
  const headline = reasons[0] ?? "something";
  const stackedOn = readiness.blockers[0] === "stacked" ? readiness.stackedOn : undefined;
  const description = ready
    ? "Ready to merge: no conflicts, no failing checks, and no review outstanding."
    : `Waiting on ${reasons.join(", ")}.`;
  return (
    <span
      className={`badge badge-sm readiness ${ready ? "ready badge-success" : "waiting badge-ghost"}`}
      data-testid="merge-readiness"
      data-readiness={readiness.state}
      data-blockers={readiness.blockers.join(",")}
      title={description}
    >
      <span className="readiness-dot" aria-hidden="true" />
      {ready ? (
        "Ready to merge"
      ) : (
        <>
          Waiting:{" "}
          {stackedOn ? (
            <a
              className="reason-link"
              href={stackedOn.url}
              target="_blank"
              rel="noreferrer"
              data-testid="stacked-on-link"
              data-stacked-on={stackedOn.number}
              title={`Open pull request #${stackedOn.number}`}
              onClick={(event) => event.stopPropagation()}
            >
              {headline}
            </a>
          ) : (
            headline
          )}
        </>
      )}
    </span>
  );
}

export function LabelChips({ labels }: { labels: PullRequestSummary["labels"] }) {
  return (
    <span className="labels">
      {labels.slice(0, 5).map((label) => (
        <span
          key={label.name}
          className="badge badge-xs badge-outline label-chip"
          style={{
            borderColor: `#${label.color}`,
            color: `#${label.color}`,
          }}
        >
          {label.name}
        </span>
      ))}
    </span>
  );
}

export function Age({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString()}>
      {relativeTime(iso)}
    </time>
  );
}
