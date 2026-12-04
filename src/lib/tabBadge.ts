/**
 * Browser-tab signal for pull requests that are ready to merge. Both the title
 * prefix and the favicon badge work in Chromium (Brave, Chrome, Edge) and
 * Firefox; the favicon is an SVG data URL, which the CSP's `img-src data:`
 * already allows, so nothing leaves the browser.
 */

export const BASE_TITLE = "Review Radar · review-radar";

const RADAR_GLYPH =
  '<circle cx="16" cy="16" r="13" fill="none" stroke="#6e7781" stroke-width="2.5"/>' +
  '<circle cx="16" cy="16" r="7" fill="none" stroke="#6e7781" stroke-width="2.5"/>' +
  '<path d="M16 16 L26 7" stroke="#6e7781" stroke-width="2.5" stroke-linecap="round"/>' +
  '<circle cx="16" cy="16" r="2.5" fill="#6e7781"/>';

/** The label a favicon badge can fit: 1–9, then "9+". */
export function badgeLabel(count: number): string {
  return count > 9 ? "9+" : String(Math.max(0, Math.floor(count)));
}

export function tabTitle(readyCount: number, base: string = BASE_TITLE): string {
  return readyCount > 0 ? `(${readyCount} ready) ${base}` : base;
}

export function faviconSvg(readyCount: number): string {
  if (readyCount <= 0) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${RADAR_GLYPH}</svg>`;
  }
  const label = badgeLabel(readyCount);
  const fontSize = label.length > 1 ? 11 : 14;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${RADAR_GLYPH}` +
    '<circle cx="22" cy="22" r="10" fill="#1a7f37" stroke="#ffffff" stroke-width="1.5"/>' +
    `<text x="22" y="22" dy="0.36em" text-anchor="middle" font-family="system-ui, sans-serif" ` +
    `font-weight="700" font-size="${fontSize}" fill="#ffffff">${label}</text></svg>`
  );
}

export function faviconHref(readyCount: number): string {
  return `data:image/svg+xml,${encodeURIComponent(faviconSvg(readyCount))}`;
}
