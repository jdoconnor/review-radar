import { useEffect } from "react";
import { BASE_TITLE, faviconHref, tabTitle } from "../lib/tabBadge";

const ICON_ID = "review-radar-favicon";

function iconLink(): HTMLLinkElement {
  const existing = document.getElementById(ICON_ID);
  if (existing instanceof HTMLLinkElement) return existing;
  const link = document.createElement("link");
  link.id = ICON_ID;
  link.rel = "icon";
  link.type = "image/svg+xml";
  document.head.appendChild(link);
  return link;
}

/**
 * Reflect the number of ready-to-merge pull requests in the browser tab: a
 * "(N ready)" title prefix and a green count badge on the favicon. Restores
 * the plain title and icon at zero and on unmount (sign-out).
 */
export function useTabBadge(readyCount: number): void {
  useEffect(() => {
    document.title = tabTitle(readyCount);
    iconLink().href = faviconHref(readyCount);
  }, [readyCount]);

  useEffect(
    () => () => {
      document.title = BASE_TITLE;
      iconLink().href = faviconHref(0);
    },
    [],
  );
}
