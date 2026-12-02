import { useEffect, useRef, useState } from "react";
import { fetchGithubStatus, type GithubStatus } from "../lib/githubStatus";

/**
 * Check githubstatus.com every time the dashboard finishes a refresh from
 * GitHub. `refreshing` is true while either list is fetching, so lists that
 * refresh together share one check; each falling edge (poll or manual) starts
 * one. `rateLimited` skips the check: the cause is already known and shown, and
 * a rate-limited dashboard must not keep making requests. A failed check keeps
 * the last known status rather than clearing it. Disabled (the default), it
 * makes no request and shows nothing.
 */
export function useGithubStatus(
  enabled: boolean,
  refreshing: boolean,
  rateLimited: boolean,
): GithubStatus | null {
  const [status, setStatus] = useState<GithubStatus | null>(null);
  const mounted = useRef(true);
  const wasRefreshing = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const finished = wasRefreshing.current && !refreshing;
    wasRefreshing.current = refreshing;
    if (!enabled || !finished || rateLimited) return;
    void fetchGithubStatus().then((next) => {
      if (mounted.current && next) setStatus(next);
    });
  }, [enabled, refreshing, rateLimited]);

  return enabled ? status : null;
}
