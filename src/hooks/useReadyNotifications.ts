import { useEffect, useRef } from "react";
import {
  newlyReady,
  notificationContent,
  notificationSupport,
  type ReadyItem,
} from "../lib/readyNotifications";

interface Options {
  items: readonly ReadyItem[];
  /** The list and its merge statuses are in; readiness is final for now. */
  settled: boolean;
  enabled: boolean;
  /** Changing it (a new token) starts a fresh snapshot. */
  resetKey: string;
}

/**
 * Show a desktop notification when one of my pull requests becomes ready to
 * merge. Only while the dashboard is not in front of the viewer: a hidden or
 * unfocused tab. Nothing about the token goes into a notification.
 */
export function useReadyNotifications({ items, settled, enabled, resetKey }: Options): void {
  const previous = useRef<Set<string> | null>(null);

  useEffect(() => {
    previous.current = null;
  }, [resetKey, enabled]);

  useEffect(() => {
    if (!settled) return;
    const { ready, fresh } = newlyReady(previous.current, items);
    previous.current = ready;
    if (!enabled || notificationSupport() !== "granted") return;
    if (!document.hidden && document.hasFocus()) return;
    const content = notificationContent(fresh);
    if (!content) return;
    try {
      const notification = new Notification(content.title, {
        body: content.body,
        tag: content.tag,
      });
      notification.onclick = () => {
        window.focus();
        if (content.url) window.open(content.url, "_blank", "noopener,noreferrer");
        notification.close();
      };
    } catch {
      // Some browsers only allow notifications from a service worker; the tab
      // badge still carries the signal.
    }
  }, [items, settled, enabled]);
}
