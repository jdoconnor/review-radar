import type { ThemePreference } from "./theme";

export interface Settings {
  token: string;
  refreshSeconds: number;
  defaultTab: "review" | "mine";
  theme: ThemePreference;
  /** Opt-in: also read githubstatus.com after each refresh. Off by default so
   * the app talks to nothing but the GitHub API unless the user asks. */
  checkGithubStatus: boolean;
  /** Opt-in: desktop notification when one of my pull requests becomes ready
   * to merge. Needs the browser's notification permission as well. */
  notifyReady: boolean;
  /**
   * Logins to treat as bots even though GitHub reports them as people. Machine
   * user accounts (a regular account driven by automation) come back from
   * GraphQL as `User`, so only this list can mark them. Lowercase, no `@`.
   * Optional so older callers that build a Settings literal keep compiling;
   * a missing list means the defaults.
   */
  botLogins?: string[];
}

/** Machine users seen in this team's reviews; used until the list is edited. */
export const DEFAULT_BOT_LOGINS: readonly string[] = [
  "securitypal-eng",
  "securitypal-eng-review",
  "securitypal-eng-reviewer",
];

/**
 * Earlier defaults. Before the list was only persisted when edited, any save
 * wrote the defaults of the day into storage, which then hid later additions.
 * A stored list equal to one of these was never edited, so it reads as unset.
 */
const SUPERSEDED_DEFAULTS: readonly (readonly string[])[] = [
  ["securitypal-eng", "securitypal-eng-review"],
];

function sameLogins(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");
}

/**
 * Parse a free-form list of logins: commas or whitespace between them, an
 * optional leading `@`, any case. Duplicates and blanks are dropped.
 */
export function parseBotLogins(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    const login = part.trim().replace(/^@/, "").toLowerCase();
    if (login) seen.add(login);
  }
  return [...seen];
}

const TOKEN_KEY = "review-radar.token";
const REFRESH_KEY = "review-radar.refresh-seconds";
const TAB_KEY = "review-radar.default-tab";
const THEME_KEY = "review-radar.theme";
const STATUS_KEY = "review-radar.check-github-status";
const NOTIFY_READY_KEY = "review-radar.notify-ready";
const LAST_SEEN_KEY = "review-radar.last-seen";
const BASELINE_KEY = "review-radar.activity-baseline";
const BOT_LOGINS_KEY = "review-radar.bot-logins";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    storage()?.setItem(key, value);
  } catch {
    // Quota or a locked-down browser: the in-memory state still works.
  }
}

function remove(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    // ignore
  }
}

function storedBotLogins(raw: string | null): string[] {
  if (raw === null) return [...DEFAULT_BOT_LOGINS];
  const parsed = parseBotLogins(raw);
  return SUPERSEDED_DEFAULTS.some((old) => sameLogins(parsed, old))
    ? [...DEFAULT_BOT_LOGINS]
    : parsed;
}

export function loadSettings(): Settings {
  const refresh = Number(read(REFRESH_KEY));
  const tab = read(TAB_KEY);
  const theme = read(THEME_KEY);
  // Unset means "never edited", which gets the defaults. An empty string is a
  // deliberate empty list and stays empty.
  const botLogins = read(BOT_LOGINS_KEY);
  return {
    token: read(TOKEN_KEY) ?? "",
    refreshSeconds: Number.isFinite(refresh) && refresh >= 15 ? refresh : 60,
    defaultTab: tab === "mine" ? "mine" : "review",
    theme: theme === "light" || theme === "dark" ? theme : "system",
    checkGithubStatus: read(STATUS_KEY) === "1",
    notifyReady: read(NOTIFY_READY_KEY) === "1",
    botLogins: storedBotLogins(botLogins),
  };
}

export function saveSettings(settings: Settings): void {
  if (settings.token) write(TOKEN_KEY, settings.token);
  else remove(TOKEN_KEY);
  write(REFRESH_KEY, String(settings.refreshSeconds));
  write(TAB_KEY, settings.defaultTab);
  write(THEME_KEY, settings.theme);
  write(STATUS_KEY, settings.checkGithubStatus ? "1" : "0");
  write(NOTIFY_READY_KEY, settings.notifyReady ? "1" : "0");
  // Only an edited list is stored; the defaults stay "unset" so they can grow.
  if (settings.botLogins && !sameLogins(settings.botLogins, DEFAULT_BOT_LOGINS)) {
    write(BOT_LOGINS_KEY, settings.botLogins.join(","));
  } else {
    remove(BOT_LOGINS_KEY);
  }
}

export function clearToken(): void {
  remove(TOKEN_KEY);
}

/** Session key that holds the viewer login until the next token is saved. */
export const SESSION_VIEWER_KEY = "review-radar.viewer";

/** Forget the session's viewer login, so a previous user does not stay on screen. */
export function clearViewerSession(): void {
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(SESSION_VIEWER_KEY);
  } catch {
    // A locked-down browser just keeps the value in memory.
  }
}

type LastSeenMap = Record<string, number>;

function readLastSeen(): LastSeenMap {
  const raw = read(LAST_SEEN_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object") return {};
    const result: LastSeenMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "number" && Number.isFinite(value)) result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

export function lastSeenFor(key: string): number | null {
  return readLastSeen()[key] ?? null;
}

/**
 * The fallback mark for a pull request that has never been marked seen: the
 * first time this browser started tracking activity. It is a plain timestamp,
 * so replacing the token can clear it without retaining any PR keys.
 */
export function baselineFor(): number | null {
  const raw = read(BASELINE_KEY);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) ? value : null;
}

/** Record the activity baseline once; later calls keep the original time. */
export function ensureBaseline(at = Date.now()): number {
  const existing = baselineFor();
  if (existing !== null) return existing;
  write(BASELINE_KEY, String(at));
  return at;
}

export function markSeen(key: string, at = Date.now()): void {
  const map = readLastSeen();
  map[key] = at;
  write(LAST_SEEN_KEY, JSON.stringify(map));
}

export function markManySeen(keys: string[], at = Date.now()): void {
  const map = readLastSeen();
  for (const key of keys) map[key] = at;
  write(LAST_SEEN_KEY, JSON.stringify(map));
}

export function clearLastSeen(): void {
  remove(LAST_SEEN_KEY);
  remove(BASELINE_KEY);
}
