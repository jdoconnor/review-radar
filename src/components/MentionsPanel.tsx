import type { GithubError } from "../lib/github";
import { sourceLabel, type Mention } from "../lib/mentions";
import { Age, Spinner } from "./Bits";

interface Props {
  mentions: Mention[];
  unread: ReadonlySet<string>;
  loading: boolean;
  error: GithubError | null;
  stale: boolean;
  onOpen: (mention: Mention) => void;
  onMarkAllRead: () => void;
  onClose: () => void;
}

/**
 * The mentions inbox. Mentions are events, not standing state like a review
 * request, so they read as a short newest-first feed — who, where, a line of
 * what they said — with unread ones highlighted. Opening one marks it read.
 */
export function MentionsPanel({
  mentions,
  unread,
  loading,
  error,
  stale,
  onOpen,
  onMarkAllRead,
  onClose,
}: Props) {
  const unreadCount = mentions.filter((mention) => unread.has(mention.id)).length;
  return (
    <section
      id="mentions-panel"
      className="card card-border mentions-panel"
      aria-labelledby="mentions-title"
      data-testid="mentions-panel"
    >
      <div className="mentions-head">
        <h2 id="mentions-title">Mentions</h2>
        <span className="mentions-count" data-testid="mentions-unread-count">
          {unreadCount > 0 ? `${unreadCount} unread` : "All read"}
        </span>
        <div className="mentions-actions">
          {unreadCount > 0 ? (
            <button
              type="button"
              className="btn btn-xs btn-ghost"
              onClick={onMarkAllRead}
              data-testid="mentions-mark-all"
            >
              Mark all read
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-xs btn-circle btn-ghost"
            aria-label="Close mentions"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </div>

      {error && (stale || mentions.length > 0) ? (
        <p className="hint" role="status">
          Could not refresh mentions. Showing the last cached list.
        </p>
      ) : null}

      {mentions.length === 0 ? (
        loading ? (
          <Spinner label="Loading mentions" />
        ) : error ? (
          <p className="hint" role="status" data-testid="mentions-error">
            Could not load mentions: {error.message}
          </p>
        ) : (
          <p className="hint" data-testid="mentions-empty">
            Nobody has mentioned you recently.
          </p>
        )
      ) : (
        <ul className="mentions-list">
          {mentions.map((mention) => {
            const isUnread = unread.has(mention.id);
            const where = `${mention.repo}#${mention.number}`;
            return (
              <li
                key={mention.id}
                className={`mention ${isUnread ? "mention-unread" : ""}`}
                data-testid="mention"
                data-unread={isUnread ? "true" : "false"}
                data-subject-key={mention.subjectKey}
              >
                <a
                  href={mention.url}
                  target="_blank"
                  rel="noreferrer"
                  className="mention-link"
                  onClick={() => onOpen(mention)}
                  onAuxClick={() => onOpen(mention)}
                >
                  <span className="mention-line">
                    {isUnread ? (
                      <span className="mention-dot" aria-hidden="true" />
                    ) : null}
                    {isUnread ? <span className="sr-only">Unread: </span> : null}
                    <strong>{mention.author ? `@${mention.author}` : "Someone"}</strong>{" "}
                    <span className="mention-muted">
                      mentioned you {sourceLabel(mention.source)} on
                    </span>{" "}
                    <span className="mention-where">
                      {mention.subjectKind === "pr" ? "PR" : "issue"} {where}
                    </span>
                    {mention.subjectState !== "OPEN" ? (
                      <span className="badge badge-xs badge-ghost">
                        {mention.subjectState.toLowerCase()}
                      </span>
                    ) : null}
                  </span>
                  <span className="mention-title">{mention.title}</span>
                  {mention.snippet ? (
                    <span className="mention-snippet">{mention.snippet}</span>
                  ) : null}
                </a>
                <span className="mention-age">
                  <Age iso={mention.createdAt} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
