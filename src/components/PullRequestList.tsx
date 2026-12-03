import { useEffect, useMemo, useRef, useState } from "react";
import type { RefObject } from "react";
import type { GithubError } from "../lib/github";
import {
  countMergeReadiness,
  expandStackRows,
  filterSummaries,
  groupStackRows,
  sortForAttention,
} from "../lib/normalize";
import type { PullRequestSummary } from "../lib/types";
import { useAnimatedList, useFlipAnimation } from "../hooks/useAnimatedList";
import { EmptyState, Spinner } from "./Bits";
import { hasActiveFilters } from "./ListToolbar";
import type { Filters, SortOrder } from "./ListToolbar";
import { PullRequestRow } from "./PullRequestRow";

type VisibleRow = ReturnType<typeof expandStackRows>[number];
const visibleRowKey = (row: VisibleRow): string => row.pr.key;

interface Props {
  kind: "review" | "mine";
  heading?: string;
  active: boolean;
  items: PullRequestSummary[];
  /**
   * A fetch is still landing (the list or its merge statuses). Rows update in
   * place but keep their order until it settles, then sort once.
   */
  settling?: boolean;
  loading: boolean;
  filters: Filters;
  sort: SortOrder;
  searchRef: RefObject<HTMLInputElement | null>;
  viewerLogin: string | null;
  error: GithubError | null;
  warning: string | null;
  stale: boolean;
  fromCache: boolean;
  lastUpdated: number | null;
  /** Another page exists after the rows on screen. */
  hasMore: boolean;
  /** A "Load more" fetch is in flight. */
  loadingMore: boolean;
  /** The last "Load more" failed; the button stays so the reader can retry. */
  loadMoreError: GithubError | null;
  onLoadMore: () => void;
  onActivate: () => void;
  onMarkSeen: (key: string) => void;
  onRefresh: () => void;
}

export function PullRequestList({
  kind,
  heading,
  active,
  items,
  settling = false,
  loading,
  filters,
  sort,
  searchRef,
  viewerLogin,
  error,
  warning,
  stale,
  lastUpdated,
  hasMore,
  loadingMore,
  loadMoreError,
  onLoadMore,
  onActivate,
  onMarkSeen,
  onRefresh,
}: Props) {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  // Review requests have no last-seen mark or merge readiness, and "my pull
  // requests" now includes assigned work, so each queue ignores the other
  // queue's chips.
  const effectiveFilters = useMemo(
    () =>
      kind === "review"
        ? { ...filters, onlyNew: false, onlyReady: false, onlyNoReviewers: false }
        : { ...filters, onlyDirect: false, onlyTeam: false },
    [filters, kind],
  );
  const sorted = useMemo(() => {
    const filtered = filterSummaries(items, effectiveFilters);
    if (sort === "oldest") {
      return [...filtered].sort((l, r) => Date.parse(l.createdAt) - Date.parse(r.createdAt));
    }
    if (sort === "newest") {
      return [...filtered].sort((l, r) => Date.parse(r.updatedAt) - Date.parse(l.updatedAt));
    }
    return sortForAttention(filtered);
  }, [items, effectiveFilters, sort]);

  // A refresh lands in pieces (the list, then each merge-status batch), and
  // sorting after every piece made the cards dance. While a fetch is settling,
  // keep the order that was last on screen: known rows stay put with fresh
  // content, departed rows drop out, and new rows join at the end in sort
  // order. Once everything is in, the full sort applies in one move. Filter
  // and sort changes are the user's own and always apply at once.
  const lastOrder = useRef<{ keys: string[]; filters: Filters; sort: SortOrder } | null>(null);
  const visible = useMemo(() => {
    const previous = lastOrder.current;
    if (
      !settling ||
      !previous ||
      previous.keys.length === 0 ||
      previous.filters !== effectiveFilters ||
      previous.sort !== sort
    ) {
      return sorted;
    }
    const rank = new Map(previous.keys.map((key, index) => [key, index]));
    const known = sorted
      .filter((pr) => rank.has(pr.key))
      .sort((l, r) => (rank.get(l.key) ?? 0) - (rank.get(r.key) ?? 0));
    const fresh = sorted.filter((pr) => !rank.has(pr.key));
    return [...known, ...fresh];
  }, [sorted, settling, effectiveFilters, sort]);

  useEffect(() => {
    lastOrder.current = { keys: visible.map((pr) => pr.key), filters: effectiveFilters, sort };
  }, [visible, effectiveFilters, sort]);

  // A poll can reorder, insert or drop rows at any moment. If that happens while
  // the pointer rests over a card, the card under the cursor changes and a click
  // can land on a pull request the user never aimed at. So while the pointer is
  // inside the rows, render the key order that was on screen when it entered and
  // keep rows that the poll dropped in place; mouse-out releases the hold and the
  // newest order applies. Row content still updates, because rows are resolved
  // from the latest data by key.
  const [heldKeys, setHeldKeys] = useState<string[] | null>(null);
  const lastRows = useRef(new Map<string, PullRequestSummary>());

  const rowsByKey = useMemo(() => new Map(visible.map((pr) => [pr.key, pr])), [visible]);

  // Keep the newest copy of every row on screen so a row that a poll drops can
  // still be drawn in place while the pointer holds the list still.
  useEffect(() => {
    const known = lastRows.current;
    for (const pr of visible) known.set(pr.key, pr);
    if (heldKeys) return;
    for (const key of known.keys()) {
      if (!rowsByKey.has(key)) known.delete(key);
    }
  }, [visible, heldKeys, rowsByKey]);

  const shown = useMemo(() => {
    if (!heldKeys) return visible;
    const rows: PullRequestSummary[] = [];
    for (const key of heldKeys) {
      const pr = rowsByKey.get(key) ?? lastRows.current.get(key);
      if (pr) rows.push(pr);
    }
    return rows;
  }, [heldKeys, visible, rowsByKey]);

  // A stack reads as one unit: its base-most visible rung keeps the place the
  // sort gave it and the rungs stacked on it follow directly below, indented.
  // Every stack starts collapsed, so the queue stays short until a reader opens
  // the level they want. Expansion is keyed by pull request, so a poll or a
  // re-sort does not close the levels the reader opened.
  const displayed = useMemo(() => groupStackRows(shown), [shown]);
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const visibleRows = useMemo(
    () => expandStackRows(displayed, expandedKeys),
    [displayed, expandedKeys],
  );
  const ordered = useMemo(() => visibleRows.map((row) => row.pr), [visibleRows]);

  // Animation layer: new rows pop in staggered, departed rows leave a brief
  // decorative poof where they were, and surviving rows glide (FLIP) to
  // close the gap. Nothing functional waits on an animation — keyboard
  // order, selection and counts all keep reading `visibleRows`/`ordered`,
  // and a departed row leaves the DOM in the same commit as the data.
  const { entries: animatedRows, poofs } = useAnimatedList(visibleRows, visibleRowKey);
  const rowsRef = useRef<HTMLDivElement | null>(null);
  useFlipAnimation(rowsRef);

  const toggleStack = (key: string): void => {
    const next = new Set(expandedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setExpandedKeys(next);
    if (!next.has(key)) {
      // Collapsing can hide the selected row; keep the selection on the rung
      // that closed instead of losing it somewhere off screen.
      const stillVisible = expandStackRows(displayed, next).some(
        (row) => row.pr.key === selectedKey,
      );
      if (selectedKey && !stillVisible) setSelectedKey(key);
    }
  };

  const readinessCounts = useMemo(() => countMergeReadiness(shown), [shown]);

  useEffect(() => {
    if (selectedKey && !ordered.some((item) => item.key === selectedKey)) setSelectedKey(null);
  }, [ordered, selectedKey]);

  // Filters and sort are the user's own changes, not a poll landing under the
  // cursor, so they may rearrange the list immediately.
  useEffect(() => {
    setHeldKeys(null);
  }, [effectiveFilters, sort]);

  // The listener is registered once and reads the latest props from a ref that
  // is updated during render. Re-registering it from an effect keyed on the rows
  // left a window where a key pressed as the rows committed ran the previous
  // listener, whose row list was still empty, so nothing was selected.
  // Keyboard movement follows the rendered order, so a stack moves as a block.
  const latest = useRef({ active, visible: ordered, selectedKey, onMarkSeen, onRefresh });
  latest.current = { active, visible: ordered, selectedKey, onMarkSeen, onRefresh };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      const {
        active: isActive,
        visible: rows,
        selectedKey: current,
        onMarkSeen: markSeen,
        onRefresh: refresh,
      } = latest.current;
      if (!isActive) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) {
        if (event.key === "Escape") searchRef.current?.blur();
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedKey((value) => {
          const index = rows.findIndex((item) => item.key === value);
          return rows[Math.min(index + 1, rows.length - 1)]?.key ?? value;
        });
      } else if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedKey((value) => {
          const index = rows.findIndex((item) => item.key === value);
          return rows[Math.max(index - 1, 0)]?.key ?? value;
        });
      } else if (event.key === "Enter" || event.key === "o") {
        const selected = rows.find((item) => item.key === current);
        if (selected) {
          if (selected.newActivity > 0 || (selected.unreadMentions ?? 0) > 0) markSeen(selected.key);
          window.open(selected.url, "_blank", "noopener,noreferrer");
        }
      } else if (event.key === "m") {
        const selected = rows.find((item) => item.key === current);
        if (selected && (selected.newActivity > 0 || (selected.unreadMentions ?? 0) > 0)) markSeen(selected.key);
      } else if (event.key === "r") {
        refresh();
      } else if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [searchRef]);

  const hasFilters = hasActiveFilters(effectiveFilters);

  return (
    <section
      className={`list ${active ? "active" : ""}`}
      data-testid={kind === "review" ? "review-queue" : "mine-view"}
      data-active={active ? "true" : "false"}
      aria-label={heading ?? (kind === "review" ? "Review requests" : "My pull requests")}
      onMouseDown={onActivate}
      onFocusCapture={onActivate}
    >
      {heading ? (
        <div className="list-head">
          <h2>{heading}</h2>
          <span key={items.length} className="badge badge-sm badge-ghost count-pop">
            {items.length}
          </span>
        </div>
      ) : null}
      {kind === "mine" && visible.length > 0 ? (
        <div className="merge-summary" data-testid="merge-summary">
          {readinessCounts.ready > 0 ? (
            <span className="badge badge-sm badge-success" data-testid="ready-count">
              {readinessCounts.ready} ready to merge
            </span>
          ) : null}
          {readinessCounts.waiting > 0 ? (
            <span className="badge badge-sm badge-ghost" data-testid="waiting-count">
              {readinessCounts.waiting} waiting on something
            </span>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <div
          className={`alert ${error.kind === "auth" || error.kind === "forbidden" ? "alert-error" : "alert-warning"}`}
          role="status"
          data-testid={
            error.kind === "auth"
              ? "auth-error"
              : error.kind === "forbidden"
                ? "permission-error"
                : error.kind === "rate-limit"
                  ? "rate-limit"
                  : "error"
          }
        >
          <strong>
            {error.kind === "auth"
              ? "Token problem."
              : error.kind === "forbidden"
                ? "Token permissions."
                : error.kind === "rate-limit"
                  ? "GitHub rate limit."
                  : error.kind === "network"
                    ? "Offline."
                    : "GitHub error."}
          </strong>{" "}
          {error.kind === "rate-limit" && error.resetAt
            ? `Resets at ${new Date(error.resetAt).toLocaleTimeString()}. `
            : ""}
          {error.message}
          {stale && lastUpdated ? (
            <span className="banner-sub"> Showing cached results from {new Date(lastUpdated).toLocaleTimeString()}.</span>
          ) : null}
        </div>
      ) : null}

      {warning && !error ? (
        <div className="alert alert-warning" role="status" data-testid="permission-warning">
          <strong>Limited data.</strong> {warning}
        </div>
      ) : null}

      {loading && items.length === 0 ? (
        <div className="flex items-center justify-center gap-2.5 p-10 text-base-content/70">
          <Spinner label="Loading pull requests" />
          <span>Loading pull requests…</span>
        </div>
      ) : items.length === 0 && !hasFilters ? (
        kind === "review" ? (
          <EmptyState
            title="No pull requests are waiting on you"
            body="When someone requests your review, it shows up here. Take a breath."
          />
        ) : (
          <EmptyState
            title="No open pull requests of yours"
            body="Nothing you opened or were assigned to is open right now."
          />
        )
      ) : animatedRows.length === 0 ? (
        <EmptyState
          title="Nothing matches those filters"
          body="Clear the search or loosen the quick filters to see the rest."
          icon="⌕"
        />
      ) : (
        <div
          ref={rowsRef}
          className="rows"
          role="list"
          aria-label={kind === "review" ? "Review requests" : "My pull requests"}
          data-testid="pr-rows"
          data-held={heldKeys ? "true" : "false"}
          onPointerEnter={() => setHeldKeys((current) => current ?? visible.map((pr) => pr.key))}
          onPointerLeave={() => setHeldKeys(null)}
        >
          {animatedRows.flatMap(({ item: { pr, depth, childKeys, descendants }, phase, enterIndex }, index) => {
            const nodes = poofs
              .filter((poof) => Math.min(poof.index, animatedRows.length) === index)
              .map((poof) => (
                <div key={`poof-${poof.id}`} className="row-poof" data-testid="row-poof" aria-hidden="true">
                  <span>✦</span>
                  <span>✦</span>
                  <span>✦</span>
                </div>
              ));
            nodes.push(
              <PullRequestRow
                key={pr.key}
                pr={pr}
                kind={kind}
                viewerLogin={viewerLogin}
                stackDepth={depth}
                stackChildren={childKeys.length > 0 ? descendants : 0}
                stackExpanded={expandedKeys.has(pr.key)}
                onToggleStack={() => toggleStack(pr.key)}
                selected={selectedKey === pr.key}
                onSelect={() => setSelectedKey(pr.key)}
                onMarkSeen={onMarkSeen}
                phase={phase}
                enterIndex={enterIndex}
              />,
            );
            return nodes;
          })}
          {poofs
            .filter((poof) => poof.index >= animatedRows.length)
            .map((poof) => (
              <div key={`poof-${poof.id}`} className="row-poof" data-testid="row-poof" aria-hidden="true">
                <span>✦</span>
                <span>✦</span>
                <span>✦</span>
              </div>
            ))}
        </div>
      )}

      {hasMore ? (
        <div className="load-more">
          {loadMoreError ? (
            <div
              className="alert alert-warning"
              role="status"
              data-testid={kind === "review" ? "load-more-review-error" : "load-more-mine-error"}
            >
              <strong>Couldn&apos;t load more.</strong> {loadMoreError.message} Try again.
            </div>
          ) : null}
          <button
            type="button"
            className="btn btn-outline load-more-button"
            onClick={onLoadMore}
            disabled={loadingMore}
            aria-busy={loadingMore || undefined}
            data-testid={kind === "review" ? "load-more-review" : "load-more-mine"}
          >
            {loadingMore ? (
              <>
                <span className="loading loading-spinner loading-xs" aria-hidden="true" />
                Loading more…
              </>
            ) : (
              "Load more"
            )}
          </button>
        </div>
      ) : null}

      <p className="keyboard-hint">
        <kbd>j</kbd>/<kbd>k</kbd> move · <kbd>o</kbd> open · <kbd>m</kbd> mark seen · <kbd>r</kbd> refresh ·{" "}
        <kbd>/</kbd> filter
      </p>
    </section>
  );
}
