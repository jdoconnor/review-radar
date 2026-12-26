import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useCachedQuery } from "../hooks/useCachedQuery";
import { useGithubStatus } from "../hooks/useGithubStatus";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { useMergeStatuses } from "../hooks/useMergeStatuses";
import { useReadyNotifications } from "../hooks/useReadyNotifications";
import { notificationSupport, type NotificationSupport } from "../lib/readyNotifications";
import { usePaginatedList } from "../hooks/usePaginatedList";
import { cacheStats, clearCache, pruneCacheIfDue, type CacheStats } from "../lib/cache";
import { queryFor, variablesFor, withMergeStatuses } from "../lib/queries";
import {
  markSeen,
  markManySeen,
  clearLastSeen,
  clearViewerSession,
  lastSeenFor,
  baselineFor,
  ensureBaseline,
  parseBotLogins,
  SESSION_VIEWER_KEY,
} from "../lib/settings";
import {
  CLOSED_QUERY,
  closedSeenKey,
  closedVariables,
  isClosedCleared,
  recentlyClosed,
  type ClosedPayload,
  type ClosedPullRequest,
} from "../lib/closed";
import {
  MENTIONS_QUERY,
  extractMentions,
  isMentionUnread,
  mentionSeenKey,
  mentionsVariables,
  unreadBySubject,
  type Mention,
  type MentionsPayload,
} from "../lib/mentions";
import {
  countMergeReadiness,
  pullRequestKey,
  stackParents,
  toSummary,
  clockTime,
} from "../lib/normalize";
import type { MySearchPayload, SearchPayload } from "../lib/types";
import { GITHUB_STATUS_PAGE, hasOutage, type GithubStatus } from "../lib/githubStatus";
import type { Settings } from "../lib/settings";
import type { ResolvedTheme, ThemePreference } from "../lib/theme";
import { loadFilterDefaults, saveFilterDefaults } from "../lib/filterDefaults";
import { DEFAULT_SORT, EMPTY_FILTERS, isSortOrder, ListToolbar } from "./ListToolbar";
import type { Filters, SortOrder } from "./ListToolbar";
import { ClosedPanel } from "./ClosedPanel";
import { MentionsPanel } from "./MentionsPanel";
import { PullRequestList } from "./PullRequestList";
import { ThemeToggle } from "./ThemeToggle";

interface Props {
  settings: Settings;
  onChange: (settings: Settings) => void;
  theme: ResolvedTheme;
  onToggleTheme: () => void;
  onSignOut: () => void;
}

/** Keep text and repo filters from splitting on the hash's "/" and ":" separators. */
function encodeHashPart(value: string): string {
  return encodeURIComponent(value);
}

function decodeHashPart(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // A hand-edited or legacy hash can hold a stray "%"; show it verbatim.
    return value;
  }
}

export function Dashboard({ settings, onChange, theme, onToggleTheme, onSignOut }: Props) {
  const [tab, setTab] = useState<Settings["defaultTab"]>(settings.defaultTab);
  const [seenVersion, setSeenVersion] = useState(0);
  const [showSettings, setShowSettings] = useState(false);
  const [cacheInfo, setCacheInfo] = useState<CacheStats | null>(null);
  const online = typeof navigator === "undefined" ? true : navigator.onLine;
  const [documentHidden, setDocumentHidden] = useState(typeof document === "undefined" ? true : document.hidden);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [sort, setSort] = useState<SortOrder>(DEFAULT_SORT[settings.defaultTab]);
  const [hydrated, setHydrated] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [refreshNotice, setRefreshNotice] = useState("");
  const refreshSeq = useRef(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const wide = useMediaQuery("(min-width: 68.75em)");

  // URL state persistence: read from location.hash on mount, write on tab/sort/filter changes.
  // This lets users share a URL and have the same view, and refresh preserves state.
  // Filter defaults are loaded from IndexedDB, then URL overrides are applied.
  // Effects are guarded with typeof window to avoid issues in test environments
  // (jsdom) where window.location may not behave like a browser.
  //
  // Nothing may be written until this read finishes. The first render still
  // holds the defaults, so an eager write would replace the saved hash with
  // "newest" (the queue default) before it could be read back.
  useEffect(() => {
    if (typeof window === "undefined") {
      setHydrated(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      const defaults = await loadFilterDefaults();
      if (cancelled) return;
      const base = defaults ?? EMPTY_FILTERS;
      // Accept both "#/t:mine/..." (current) and "#t:mine/..." (written by
      // earlier versions, which forgot the slash and so could never read it).
      const raw = window.location.hash.replace(/^#\/?/, "");
      if (!raw) {
        setFilters(base);
        setTab(settings.defaultTab);
        setSort(DEFAULT_SORT[settings.defaultTab]);
        setHydrated(true);
        return;
      }
      const parts = raw.split("/");
      // Expected format: t:mine/q:review/s:attention/r:owner%2Frepo/f:failing,new
      const lookup: Record<string, string> = {};
      parts.forEach((part) => {
        const idx = part.indexOf(":");
        if (idx > 0) lookup[part.slice(0, idx)] = part.slice(idx + 1);
      });
      const mergedFilters: Filters = { ...base };
      const nextTab = lookup.t === "mine" ? "mine" : lookup.t ? "review" : settings.defaultTab;
      setTab(nextTab);
      if (lookup.s && isSortOrder(lookup.s)) {
        setSort(lookup.s);
      } else {
        // Old links stored s:default; fall back to the queue's real default.
        setSort(DEFAULT_SORT[nextTab]);
      }
      if (lookup.q !== undefined) mergedFilters.text = decodeHashPart(lookup.q);
      if (lookup.r !== undefined) mergedFilters.repo = decodeHashPart(lookup.r);
      if (lookup.f) {
        const flags = lookup.f.split(",");
        mergedFilters.onlyFailing = flags.includes("failing");
        mergedFilters.onlyChanges = flags.includes("changes");
        mergedFilters.onlyNew = flags.includes("new");
        mergedFilters.onlyDirect = flags.includes("direct");
        mergedFilters.onlyTeam = flags.includes("team");
        mergedFilters.onlyReady = flags.includes("ready");
        mergedFilters.onlyNoReviewers = flags.includes("no-reviewers");
        mergedFilters.onlyRebase = flags.includes("rebase");
      }
      setFilters(mergedFilters);
      setHydrated(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [settings.defaultTab]); // initial load only; hash changes are rare

  // Persist filter defaults to IndexedDB whenever they change, so they
  // survive page reloads without needing a shared URL. Wait for the stored
  // defaults to load first, otherwise the initial empty state overwrites them.
  useEffect(() => {
    if (!hydrated) return;
    void saveFilterDefaults(filters);
  }, [hydrated, filters]);

  // Write URL hash when tab or sort changes, or when a quick filter chip is toggled.
  // We memoize the hash string so the effect doesn't fire on every re-render.
  const hashParts = useMemo(() => {
    const parts: string[] = [];
    parts.push(`t:${tab}`);
    parts.push(`q:${encodeHashPart(filters.text)}`);
    parts.push(`s:${sort}`);
    if (filters.repo) parts.push(`r:${encodeHashPart(filters.repo)}`);
    const flags: string[] = [];
    if (filters.onlyFailing) flags.push("failing");
    if (filters.onlyChanges) flags.push("changes");
    if (filters.onlyNew) flags.push("new");
    if (filters.onlyDirect) flags.push("direct");
    if (filters.onlyTeam) flags.push("team");
    if (filters.onlyReady) flags.push("ready");
    if (filters.onlyNoReviewers) flags.push("no-reviewers");
    if (filters.onlyRebase) flags.push("rebase");
    if (flags.length > 0) parts.push(`f:${flags.join(",")}`);
    return `#/${parts.join("/")}`;
  }, [
    tab,
    sort,
    filters.text,
    filters.repo,
    filters.onlyFailing,
    filters.onlyChanges,
    filters.onlyNew,
    filters.onlyDirect,
    filters.onlyTeam,
    filters.onlyReady,
    filters.onlyNoReviewers,
    filters.onlyRebase,
  ]);

  useEffect(() => {
    if (!hydrated || typeof window === "undefined") return;
    window.location.hash = hashParts;
  }, [hashParts, hydrated]); // only when the computed hash string changes

  const sessionViewer = (() => {
    try {
      return sessionStorage.getItem(SESSION_VIEWER_KEY);
    } catch {
      return null;
    }
  })();

  useEffect(() => {
    const update = (): void => setDocumentHidden(document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    setDocumentHidden(document.hidden);
  }, [document.hidden]);

  const reviewQuery = useCachedQuery<SearchPayload>({
    enabled: true,
    token: settings.token,
    query: queryFor("review"),
    variables: variablesFor("review"),
    refreshSeconds: settings.refreshSeconds,
    active: tab === "review",
  });

  const mineQuery = useCachedQuery<MySearchPayload>({
    enabled: true,
    token: settings.token,
    query: queryFor("mine"),
    variables: variablesFor("mine"),
    refreshSeconds: settings.refreshSeconds,
    // Ready-to-merge notifications need this list fresh whichever view is open.
    active: tab === "mine" || settings.notifyReady,
  });

  // Mentions are polled whichever view is open: the header badge is how the
  // reader learns about a new one. One request, like every other view. It
  // waits for the review queue's first clean answer, so the lists load first
  // and a rate-limited or rejected token never costs a third request.
  const [mentionsEnabled, setMentionsEnabled] = useState(false);
  const reviewErrorKind = reviewQuery.error?.kind;
  useEffect(() => {
    if (mentionsEnabled || !reviewQuery.settled || !reviewQuery.data) return;
    if (reviewErrorKind === "rate-limit" || reviewErrorKind === "auth") return;
    setMentionsEnabled(true);
  }, [mentionsEnabled, reviewQuery.settled, reviewQuery.data, reviewErrorKind]);
  useEffect(() => {
    setMentionsEnabled(false);
  }, [settings.token]);
  const mentionVars = useMemo(() => mentionsVariables(), []);
  const mentionsQuery = useCachedQuery<MentionsPayload>({
    enabled: mentionsEnabled,
    token: settings.token,
    query: MENTIONS_QUERY,
    variables: mentionVars,
    refreshSeconds: settings.refreshSeconds,
    active: true,
  });

  // Recently closed rides the same gate as mentions: one lean request that
  // starts once the lists have loaded cleanly.
  const closedVars = useMemo(() => closedVariables(), []);
  const closedQuery = useCachedQuery<ClosedPayload>({
    enabled: mentionsEnabled,
    token: settings.token,
    query: CLOSED_QUERY,
    variables: closedVars,
    refreshSeconds: settings.refreshSeconds,
    active: true,
  });

  // When enabled in Settings, every finished refresh (poll or manual) also asks githubstatus.com whether GitHub
  // itself is having a bad day, so a failing fetch can be told apart from a
  // problem on this end.
  const githubStatus = useGithubStatus(
    settings.checkGithubStatus,
    reviewQuery.refreshing || mineQuery.refreshing,
    reviewQuery.error?.kind === "rate-limit" || mineQuery.error?.kind === "rate-limit",
  );

  const viewerLogin =
    reviewQuery.data?.viewer?.login ??
    mineQuery.data?.viewer?.login ??
    mentionsQuery.data?.viewer?.login ??
    sessionViewer;

  const closedItems = useMemo(() => {
    void seenVersion;
    return recentlyClosed(closedQuery.data).filter(
      (pr) => !isClosedCleared(pr, lastSeenFor(closedSeenKey(pr))),
    );
  }, [closedQuery.data, closedQuery.lastUpdated, seenVersion]);
  const mentions = useMemo(
    () => extractMentions(mentionsQuery.data, viewerLogin),
    [mentionsQuery.data, viewerLogin],
  );
  const unreadMentionIds = useMemo(() => {
    void seenVersion;
    const now = Date.now();
    return new Set(
      mentions
        .filter((mention) => isMentionUnread(mention, lastSeenFor(mentionSeenKey(mention)), now))
        .map((mention) => mention.id),
    );
  }, [mentions, seenVersion]);
  const unreadMentionsBySubject = useMemo(
    () => unreadBySubject(mentions, unreadMentionIds),
    [mentions, unreadMentionIds],
  );
  const unreadMentionCount = unreadMentionIds.size;
  const mentionsRef = useRef<Mention[]>(mentions);
  mentionsRef.current = mentions;

  // Lazy pagination: the first page is the cache-first query above; "Load
  // more" appends further pages of 25 without ever auto-fetching them, so
  // the initial load stays small. A poll or manual refresh of the first page
  // never wipes the loaded pages.
  const reviewPages = usePaginatedList({
    kind: "review",
    token: settings.token,
    firstPage: reviewQuery.data,
  });
  const minePages = usePaginatedList({
    kind: "mine",
    token: settings.token,
    firstPage: mineQuery.data,
  });

  // Merge status is fetched separately from the list queries (see queries.ts):
  // it runs once either list has loaded, for the pull requests on screen —
  // including the ones a "Load more" brought in.
  const mergeStatusIds = useMemo(() => {
    const ids = new Set<string>();
    for (const pr of reviewPages.nodes) ids.add(pr.id);
    for (const pr of minePages.nodes) ids.add(pr.id);
    return [...ids];
  }, [reviewPages.nodes, minePages.nodes]);

  const { statuses: mergeStatusesById, pending: mergeStatusPending } = useMergeStatuses({
    enabled: mergeStatusIds.length > 0,
    token: settings.token,
    ids: mergeStatusIds,
    refreshSeconds: settings.refreshSeconds,
  });

  const reviewItems = useMemo(() => {
    void seenVersion;
    const nodes = withMergeStatuses(reviewPages.nodes, mergeStatusesById);
    const parents = stackParents(nodes);
    return nodes.map((pr) => {
      const key = pullRequestKey(pr);
      return {
        ...toSummary(pr, {
          lastSeenAt: null,
          botLogins: settings.botLogins,
          reviewRequestedFromMe: true,
          viewerLogin,
          stackedOn: parents.get(key) ?? null,
        }),
        unreadMentions: unreadMentionsBySubject.get(key) ?? 0,
      };
    });
  }, [
    reviewPages.nodes,
    seenVersion,
    viewerLogin,
    mergeStatusesById,
    unreadMentionsBySubject,
    settings.botLogins,
  ]);

  const mineItems = useMemo(() => {
    void seenVersion;
    const nodes = withMergeStatuses(minePages.nodes, mergeStatusesById);
    const parents = stackParents(nodes);
    // A pull request that has never been marked seen falls back to the first
    // time this browser started tracking activity. Without a fallback, a
    // missing mark reads as zero activity and the "N new" pill could never
    // turn on.
    const baseline = baselineFor();
    return nodes.map((pr) => {
      const key = pullRequestKey(pr);
      return {
        ...toSummary(pr, {
          lastSeenAt: lastSeenFor(key) ?? baseline,
          botLogins: settings.botLogins,
          reviewRequestedFromMe: false,
          viewerLogin,
          stackedOn: parents.get(key) ?? null,
        }),
        unreadMentions: unreadMentionsBySubject.get(key) ?? 0,
      };
    });
  }, [
    minePages.nodes,
    seenVersion,
    viewerLogin,
    mergeStatusesById,
    unreadMentionsBySubject,
    settings.botLogins,
  ]);

  // A fetch lands in pieces: the list first, then each merge-status batch. The
  // lists hold their row order until every piece is in, so a refresh re-sorts
  // the cards once instead of once per piece.
  const reviewSettling = reviewQuery.refreshing || mergeStatusPending;
  const mineSettling = mineQuery.refreshing || mergeStatusPending;

  const mineReadyCount = useMemo(() => countMergeReadiness(mineItems).ready, [mineItems]);
  useReadyNotifications({
    items: mineItems,
    settled: Boolean(mineQuery.data) && !mineSettling,
    enabled: settings.notifyReady,
    resetKey: settings.token,
  });

  // Start the activity clock the first time the dashboard has data. This is
  // deliberately not a per-PR mark: replacing the token clears last-seen marks,
  // and a new baseline is just a timestamp, never the previous user's PR keys.
  useEffect(() => {
    if (!mineQuery.data || baselineFor() !== null) return;
    ensureBaseline();
    setSeenVersion((value) => value + 1);
  }, [mineQuery.data]);

  const repos = useMemo(
    () =>
      [...new Set([...reviewItems, ...mineItems].map((item) => item.repo))].sort((left, right) =>
        left.localeCompare(right),
      ),
    [reviewItems, mineItems],
  );

  // Reading a pull request also reads the mentions on it.
  const onMarkSeen = useCallback((key: string) => {
    const at = Date.now();
    markSeen(key, at);
    const onSubject = mentionsRef.current.filter((mention) => mention.subjectKey === key);
    if (onSubject.length > 0) markManySeen(onSubject.map(mentionSeenKey), at);
    setSeenVersion((value) => value + 1);
  }, []);

  const onClearClosed = useCallback((pr: ClosedPullRequest) => {
    markSeen(closedSeenKey(pr));
    setSeenVersion((value) => value + 1);
  }, []);

  const onOpenMention = useCallback((mention: Mention) => {
    markSeen(mentionSeenKey(mention));
    setSeenVersion((value) => value + 1);
  }, []);

  const onMarkAllMentionsRead = useCallback(() => {
    markManySeen(mentionsRef.current.map(mentionSeenKey));
    setSeenVersion((value) => value + 1);
  }, []);

  // A manual refresh is a user action, so it gets its own busy state and a
  // spoken status. Background polling stays quiet: a poll that updates the
  // timestamp every minute should not announce itself.
  const runManualRefresh = useCallback((targets: Array<() => Promise<void>>, scope: string) => {
    const sequence = ++refreshSeq.current;
    setManualRefreshing(true);
    setRefreshNotice(`Refreshing ${scope} from GitHub…`);
    void Promise.allSettled(targets.map((target) => target())).then(() => {
      if (sequence !== refreshSeq.current) return;
      const time = clockTime(Date.now());
      setManualRefreshing(false);
      setRefreshNotice(time ? `Refreshed ${scope} at ${time}.` : `Refreshed ${scope}.`);
    });
  }, []);

  const refreshAll = useCallback(() => {
    runManualRefresh(
      [reviewQuery.refresh, mineQuery.refresh, mentionsQuery.refresh, closedQuery.refresh],
      "both queues",
    );
  }, [runManualRefresh, reviewQuery.refresh, mineQuery.refresh, mentionsQuery.refresh, closedQuery.refresh]);

  // The `r` shortcut refreshes the column that owns the keyboard, not both.
  const refreshActive = useCallback(() => {
    const target = tab === "review" ? reviewQuery : mineQuery;
    runManualRefresh([target.refresh], "this queue");
  }, [runManualRefresh, tab, reviewQuery, mineQuery]);

  const activeQuery = tab === "review" ? reviewQuery : mineQuery;
  const rateLimit = activeQuery.rateLimit;
  const resetAt = rateLimit?.resetAt ? new Date(rateLimit.resetAt) : null;
  const activeLastUpdated = activeQuery.lastUpdated;
  const activeFromCache = activeQuery.fromCache;

  // A token change is a user change. Never let the next person on this browser
  // inherit the previous person's cached pull requests or last-seen marks.
  const resetLocalData = useCallback(async (): Promise<void> => {
    clearViewerSession();
    await clearCache();
    clearLastSeen();
    setSeenVersion((value) => value + 1);
    setCacheInfo(await cacheStats());
  }, []);

  // Clearing the cache is not signing out: the token and the last-seen marks
  // stay until the user asks for that separately.
  const clearLocalCache = useCallback(async (): Promise<void> => {
    await clearCache();
    setCacheInfo(await cacheStats());
  }, []);

  useEffect(() => {
    if (!showSettings) return;
    void cacheStats().then(setCacheInfo);
  }, [showSettings]);

  // Drop stale cached responses on startup, at most once every six hours.
  useEffect(() => {
    void pruneCacheIfDue();
  }, []);

  const saveToken = async (token: string): Promise<void> => {
    await resetLocalData();
    onChange({ ...settings, token });
    setShowSettings(false);
  };

  const signOut = (): void => {
    void resetLocalData().finally(onSignOut);
  };

  const reviewList = (
    <PullRequestList
      kind="review"
      heading={wide ? "Needs my review" : undefined}
      active={wide ? tab === "review" : true}
      items={reviewItems}
      settling={reviewSettling}
      loading={reviewQuery.loading}
      filters={filters}
      sort={sort}
      searchRef={searchRef}
      viewerLogin={viewerLogin}
      error={reviewQuery.error}
      warning={reviewQuery.warning}
      stale={reviewQuery.stale}
      fromCache={reviewQuery.fromCache}
      lastUpdated={reviewQuery.lastUpdated}
      hasMore={reviewPages.hasMore}
      loadingMore={reviewPages.loadingMore}
      loadMoreError={reviewPages.loadMoreError}
      onLoadMore={reviewPages.loadMore}
      onActivate={() => setTab("review")}
      onMarkSeen={onMarkSeen}
      onRefresh={refreshActive}
    />
  );

  const mineList = (
    <PullRequestList
      kind="mine"
      heading={wide ? "My pull requests" : undefined}
      active={wide ? tab === "mine" : true}
      items={mineItems}
      settling={mineSettling}
      loading={mineQuery.loading}
      filters={filters}
      sort={sort}
      searchRef={searchRef}
      viewerLogin={viewerLogin}
      error={mineQuery.error}
      warning={mineQuery.warning}
      stale={mineQuery.stale}
      fromCache={mineQuery.fromCache}
      lastUpdated={mineQuery.lastUpdated}
      hasMore={minePages.hasMore}
      loadingMore={minePages.loadingMore}
      loadMoreError={minePages.loadMoreError}
      onLoadMore={minePages.loadMore}
      onActivate={() => setTab("mine")}
      onMarkSeen={onMarkSeen}
      onRefresh={refreshActive}
    />
  );

  // Compute the "updated <local time>" label for the active view.
  const updatedLabel = useMemo(() => {
    if (!activeLastUpdated) return null;
    const time = clockTime(activeLastUpdated);
    return time ? `updated ${time}` : null;
  }, [activeLastUpdated]);
  const updatedTitle = useMemo(
    () =>
      activeLastUpdated
        ? `Data last updated ${new Date(activeLastUpdated).toLocaleString()}`
        : "Data last updated",
    [activeLastUpdated],
  );

  return (
    <div className="app-shell">
      <header className="navbar topbar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ◉
          </span>
          <div>
            <strong>Review Radar</strong>
            <span className="brand-sub">{viewerLogin ? `@${viewerLogin}` : "review-radar"}</span>
          </div>
        </div>

        {!wide ? (
          <nav className="tabs tabs-box" aria-label="Views">
            <button
              type="button"
              className={`tab ${tab === "review" ? "tab-active" : ""}`}
              aria-current={tab === "review" ? "page" : undefined}
              onClick={() => setTab("review")}
              data-testid="tab-review"
            >
              Needs my review
              {reviewItems.length > 0 ? (
                <span className="badge badge-sm badge-primary">{reviewItems.length}</span>
              ) : null}
            </button>
            <button
              type="button"
              className={`tab ${tab === "mine" ? "tab-active" : ""}`}
              aria-current={tab === "mine" ? "page" : undefined}
              onClick={() => setTab("mine")}
              data-testid="tab-mine"
            >
              My pull requests
              {mineItems.length > 0 ? (
                <span className="badge badge-sm badge-primary">{mineItems.length}</span>
              ) : null}
              {mineReadyCount > 0 ? (
                <span
                  className="badge badge-sm badge-success"
                  data-testid="mine-ready-count"
                  title={`${mineReadyCount} ready to merge`}
                >
                  {mineReadyCount} ready
                </span>
              ) : null}
            </button>
          </nav>
        ) : null}

        <div className="topbar-actions">
          {!online ? (
            <span className="badge badge-warning badge-outline" data-testid="offline">
              Offline
            </span>
          ) : null}
          {activeFromCache ? (
            <span
              className="badge badge-ghost"
              data-testid="cache-indicator"
              title="Rendered from the local cache"
            >
              Cached
            </span>
          ) : null}
          {rateLimit ? (
            <span
              className={`badge badge-ghost font-mono ${rateLimit.remaining < 100 ? "badge-warning" : ""}`}
              title={resetAt ? `Resets ${resetAt.toLocaleTimeString()}` : "GitHub GraphQL rate limit"}
              data-testid="rate-limit-indicator"
            >
              {rateLimit.remaining.toLocaleString()}/{rateLimit.limit.toLocaleString()}
            </span>
          ) : null}
          {/* Show the local clock time of the active view's last refresh */}
          {updatedLabel && (
            <span className="badge badge-ghost" data-testid="updated-indicator" title={updatedTitle}>
              {updatedLabel}
            </span>
          )}
          {/* Show pill while document hidden */}
          {documentHidden && (
            <span className="badge badge-ghost" data-testid="hidden-pill" title="Document hidden">
              Hidden
            </span>
          )}
          <button
            type="button"
            className={`btn btn-sm mentions-toggle ${unreadMentionCount > 0 ? "has-unread" : "btn-ghost"}`}
            aria-controls="mentions-panel"
            onClick={() => {
              // The panel is always open; the button jumps to it.
              const panel = document.getElementById("mentions-panel");
              panel?.scrollIntoView?.({ block: "nearest" });
              panel?.focus({ preventScroll: true });
            }}
            title={
              unreadMentionCount > 0
                ? `${unreadMentionCount} unread ${unreadMentionCount === 1 ? "mention" : "mentions"}`
                : "Mentions"
            }
            data-testid="mentions-toggle"
          >
            <span aria-hidden="true">@</span>
            <span className="mentions-toggle-label">Mentions</span>
            {unreadMentionCount > 0 ? (
              <span className="badge badge-sm mention-pill" data-testid="mentions-badge">
                {unreadMentionCount}
                <span className="sr-only"> unread</span>
              </span>
            ) : null}
          </button>
          <ThemeToggle theme={theme} onToggle={onToggleTheme} />
          <button
            type="button"
            className="btn btn-sm btn-outline refresh-all"
            onClick={refreshAll}
            disabled={manualRefreshing}
            aria-busy={manualRefreshing || undefined}
            title={
              manualRefreshing
                ? "Waiting for GitHub to answer"
                : "Fetch the latest pull requests and reviews from GitHub now"
            }
            data-testid="refresh-all"
            data-state={manualRefreshing ? "refreshing" : "idle"}
          >
            {manualRefreshing ? (
              <>
                <span className="loading loading-spinner loading-xs" aria-hidden="true" />
                Refreshing…
              </>
            ) : (
              "Refresh"
            )}
          </button>
          <span className="sr-only" role="status" data-testid="refresh-status">
            {refreshNotice}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-circle btn-ghost"
            aria-label="Settings"
            onClick={() => setShowSettings(true)}
            data-testid="open-settings"
          >
            ⚙
          </button>
        </div>
      </header>

      <main className="content" aria-busy={manualRefreshing || undefined}>
        <GithubStatusBanner status={githubStatus} />
        <MentionsPanel
          mentions={mentions}
          unread={unreadMentionIds}
          loading={mentionsQuery.loading || (!mentionsQuery.data && !mentionsQuery.error)}
          error={mentionsQuery.error}
          stale={mentionsQuery.stale}
          onOpen={onOpenMention}
          onMarkAllRead={onMarkAllMentionsRead}
        />
        <ClosedPanel
          items={closedItems}
          loading={closedQuery.loading || (!closedQuery.data && !closedQuery.error)}
          error={closedQuery.error}
          stale={closedQuery.stale}
          onClear={onClearClosed}
        />
        <ListToolbar
          filters={filters}
          onFiltersChange={setFilters}
          sort={sort}
          onSortChange={setSort}
          repos={repos}
          view={wide ? "both" : tab}
          searchRef={searchRef}
        />
        {wide ? (
          <div className="workspace">
            {reviewList}
            {mineList}
          </div>
        ) : tab === "review" ? (
          reviewList
        ) : (
          mineList
        )}
      </main>

      {showSettings ? (
        <div
          className="modal modal-open app-modal-backdrop"
          role="presentation"
          onClick={() => setShowSettings(false)}
        >
          <section
            className="modal-box bg-base-200"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-head">
              <h2 id="settings-title">Settings</h2>
              <button
                type="button"
                className="btn btn-sm btn-circle btn-ghost"
                aria-label="Close settings"
                onClick={() => setShowSettings(false)}
              >
                ×
              </button>
            </div>
            <SettingsForm
              settings={settings}
              cacheInfo={cacheInfo}
              onSaveToken={(token) => void saveToken(token)}
              onRefreshChange={(refreshSeconds) => onChange({ ...settings, refreshSeconds })}
              onThemeChange={(nextTheme) => onChange({ ...settings, theme: nextTheme })}
              onCheckStatusChange={(checkGithubStatus) => onChange({ ...settings, checkGithubStatus })}
              onNotifyReadyChange={(notifyReady) => onChange({ ...settings, notifyReady })}
              onBotLoginsChange={(botLogins) => onChange({ ...settings, botLogins })}
              onClearCache={() => void clearLocalCache()}
              onSignOut={signOut}
            />
          </section>
        </div>
      ) : null}
    </div>
  );
}

function GithubStatusBanner({ status }: { status: GithubStatus | null }) {
  if (!status || !hasOutage(status)) return null;
  const severe = status.indicator === "major" || status.indicator === "critical";
  const checked = clockTime(status.checkedAt);
  return (
    <div
      className={`alert ${severe ? "alert-error" : "alert-warning"} github-status`}
      role="status"
      data-testid="github-status"
      data-indicator={status.indicator}
    >
      <div>
        <strong>GitHub status: {status.description || "Service disruption"}.</strong>{" "}
        {status.incidents.length > 0 ? (
          <ul className="github-status-list">
            {status.incidents.map((incident) => (
              <li key={`${incident.name}-${incident.status}`}>
                {incident.url ? (
                  <a href={incident.url} target="_blank" rel="noopener noreferrer" className="link">
                    {incident.name}
                  </a>
                ) : (
                  incident.name
                )}
                {incident.status ? <span className="banner-sub"> ({incident.status})</span> : null}
              </li>
            ))}
          </ul>
        ) : null}
        {status.degraded.length > 0 ? (
          <span className="banner-sub"> Affected: {status.degraded.join(", ")}.</span>
        ) : null}{" "}
        <a href={GITHUB_STATUS_PAGE} target="_blank" rel="noopener noreferrer" className="link">
          githubstatus.com
        </a>
        {checked ? <span className="banner-sub"> · checked {checked}</span> : null}
      </div>
    </div>
  );
}

function SettingsForm({
  settings,
  cacheInfo,
  onSaveToken,
  onRefreshChange,
  onThemeChange,
  onCheckStatusChange,
  onNotifyReadyChange,
  onBotLoginsChange,
  onClearCache,
  onSignOut,
}: {
  settings: Settings;
  cacheInfo: CacheStats | null;
  onSaveToken: (token: string) => void;
  onRefreshChange: (seconds: number) => void;
  onThemeChange: (theme: ThemePreference) => void;
  onCheckStatusChange: (enabled: boolean) => void;
  onNotifyReadyChange: (enabled: boolean) => void;
  onBotLoginsChange: (logins: string[]) => void;
  onClearCache: () => void;
  onSignOut: () => void;
}) {
  const [token, setToken] = useState("");
  // Typed text is kept as-is while editing and parsed when the field loses
  // focus, so a half-typed "foo," is not rewritten under the cursor.
  const [botDraft, setBotDraft] = useState(() => (settings.botLogins ?? []).join(", "));
  const commitBotLogins = (): void => {
    const next = parseBotLogins(botDraft);
    setBotDraft(next.join(", "));
    onBotLoginsChange(next);
  };
  const [permission, setPermission] = useState<NotificationSupport>(() => notificationSupport());
  const toggleNotifyReady = async (enabled: boolean): Promise<void> => {
    if (!enabled) {
      onNotifyReadyChange(false);
      return;
    }
    let next = notificationSupport();
    if (next === "default") {
      try {
        next = await Notification.requestPermission();
      } catch {
        next = notificationSupport();
      }
    }
    setPermission(next);
    onNotifyReadyChange(next === "granted");
  };
  return (
    <div className="settings-form">
      <label className="label" htmlFor="new-token">
        Replace token
      </label>
      <div className="inline">
        <input
          id="new-token"
          className="input flex-1"
          type="password"
          placeholder="github_pat_…"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          autoComplete="off"
        />
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={!token.trim()}
          onClick={() => onSaveToken(token.trim())}
        >
          Save
        </button>
      </div>

      <label className="label" htmlFor="refresh-seconds">
        Auto-refresh
      </label>
      <select
        id="refresh-seconds"
        className="select w-full"
        value={settings.refreshSeconds}
        onChange={(event) => onRefreshChange(Number(event.target.value))}
      >
        <option value={30}>every 30 seconds</option>
        <option value={60}>every minute</option>
        <option value={120}>every 2 minutes</option>
        <option value={300}>every 5 minutes</option>
        <option value={900}>every 15 minutes</option>
      </select>

      <label className="label" htmlFor="theme">
        Theme
      </label>
      <select
        id="theme"
        className="select w-full"
        value={settings.theme}
        onChange={(event) => onThemeChange(event.target.value as ThemePreference)}
        data-testid="theme-select"
      >
        <option value="system">Match system</option>
        <option value="light">Light</option>
        <option value="dark">Dark</option>
      </select>

      <label className="label cursor-pointer justify-start gap-2" htmlFor="check-github-status">
        <input
          id="check-github-status"
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={settings.checkGithubStatus}
          onChange={(event) => onCheckStatusChange(event.target.checked)}
          data-testid="check-github-status"
          aria-describedby="check-github-status-help"
        />
        Check GitHub status on every refresh
      </label>
      <p id="check-github-status-help" className="hint">
        Reads githubstatus.com after each refresh and shows a banner during an outage. No token
        or cookie is sent there.
      </p>

      <label className="label cursor-pointer justify-start gap-2" htmlFor="notify-ready">
        <input
          id="notify-ready"
          type="checkbox"
          className="checkbox checkbox-sm"
          checked={settings.notifyReady && permission === "granted"}
          disabled={permission === "unsupported" || permission === "denied"}
          onChange={(event) => void toggleNotifyReady(event.target.checked)}
          data-testid="notify-ready"
          aria-describedby="notify-ready-help"
        />
        Notify me when my pull requests are ready to merge
      </label>
      <p id="notify-ready-help" className="hint" data-testid="notify-ready-help">
        {permission === "unsupported"
          ? "This browser does not support desktop notifications."
          : permission === "denied"
            ? "Notifications are blocked for this site. Allow them in the browser's site settings, then reopen Settings."
            : "Shows a desktop notification while this tab is open in the background. While the tab is hidden, my pull requests refresh at most every 5 minutes."}
      </p>

      <label className="label" htmlFor="bot-logins">
        Treat these accounts as bots
      </label>
      <input
        id="bot-logins"
        className="input w-full"
        type="text"
        value={botDraft}
        onChange={(event) => setBotDraft(event.target.value)}
        onBlur={commitBotLogins}
        onKeyDown={(event) => {
          if (event.key === "Enter") commitBotLogins();
        }}
        spellCheck={false}
        autoComplete="off"
        data-testid="bot-logins"
        aria-describedby="bot-logins-help"
      />
      <p id="bot-logins-help" className="hint">
        Logins separated by commas. GitHub Apps are recognised on their own; list machine-user
        accounts here so their change requests show as a bot&rsquo;s, not a person&rsquo;s.
      </p>

      <p className="hint" data-testid="cache-stats">
        {cacheInfo
          ? `${cacheInfo.entries.toLocaleString()} cached ${cacheInfo.entries === 1 ? "response" : "responses"}`
          : "Checking cached responses…"}
      </p>
      {cacheInfo?.quotaExceeded ? (
        <p className="warning-text" role="status" data-testid="quota-warning">
          This browser is out of storage. Responses are kept in memory for this session; clear the
          local cache to make room.
        </p>
      ) : null}

      <div className="settings-actions">
        <button type="button" className="btn btn-sm" onClick={onClearCache} data-testid="clear-cache">
          Clear local cache
        </button>
        <button
          type="button"
          className="btn btn-error btn-outline btn-sm"
          onClick={onSignOut}
          data-testid="sign-out"
        >
          Sign out
        </button>
      </div>
      <p className="hint" data-testid="token-storage-note">
        The token is stored in this browser, never sent to us, and cleared when you sign out.
        Clearing the cache removes responses, not the token.
      </p>
    </div>
  );
}
