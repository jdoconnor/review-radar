import type { GithubError } from "../lib/github";
import { CLOSED_WINDOW_DAYS, type ClosedPullRequest } from "../lib/closed";
import { Age, Spinner } from "./Bits";

interface Props {
  items: ClosedPullRequest[];
  loading: boolean;
  error: GithubError | null;
  stale: boolean;
  viewerLogin: string | null;
}

/**
 * My pull requests that closed in the last few days, newest first. Closing is
 * an event, not standing state, so this is a short feed rather than a queue:
 * what happened, to which PR, and when. Always open, like the mentions panel.
 */
export function ClosedPanel({ items, loading, error, stale, viewerLogin }: Props) {
  const span = `last ${CLOSED_WINDOW_DAYS} days`;
  return (
    <section
      id="closed-panel"
      className="card card-border closed-panel"
      aria-labelledby="closed-title"
      data-testid="closed-panel"
    >
      <div className="closed-head">
        <h2 id="closed-title">Recently closed</h2>
        <span className="closed-count" data-testid="closed-count">
          {items.length > 0 ? `${items.length} in the ${span}` : span}
        </span>
      </div>

      {error && (stale || items.length > 0) ? (
        <p className="hint" role="status">
          Could not refresh recently closed pull requests. Showing the last cached list.
        </p>
      ) : null}

      {items.length === 0 ? (
        loading ? (
          <Spinner label="Loading recently closed pull requests" />
        ) : error ? (
          <p className="hint" role="status" data-testid="closed-error">
            Could not load recently closed pull requests: {error.message}
          </p>
        ) : (
          <p className="hint" data-testid="closed-empty">
            None of your pull requests closed in the {span}.
          </p>
        )
      ) : (
        <ul className="closed-list">
          {items.map((pr) => (
            <li
              key={pr.id}
              className="closed-item"
              data-testid="closed-pr"
              data-outcome={pr.outcome}
              data-subject-key={pr.key}
            >
              <a href={pr.url} target="_blank" rel="noreferrer" className="closed-link">
                <span className="closed-line">
                  <span
                    className={`badge badge-sm ${pr.outcome === "merged" ? "badge-success" : "badge-ghost"}`}
                  >
                    {pr.outcome === "merged" ? "Merged" : "Closed"}
                  </span>
                  {pr.outcome === "merged" && pr.mergedBy && pr.mergedBy !== viewerLogin ? (
                    <span className="closed-muted">by @{pr.mergedBy}</span>
                  ) : null}
                  <span className="closed-where">{pr.key}</span>
                </span>
                <span className="closed-title">{pr.title}</span>
              </a>
              <span className="closed-age">
                <Age iso={pr.closedAt} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
