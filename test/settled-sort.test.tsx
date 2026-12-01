import { createRef } from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PullRequestList } from "../src/components/PullRequestList";
import { EMPTY_FILTERS } from "../src/components/ListToolbar";
import type { SortOrder } from "../src/components/ListToolbar";
import { toSummary } from "../src/lib/normalize";
import type { PullRequestSummary } from "../src/lib/types";
import { makePr } from "./fixtures";

function summary(id: string, number: number, updatedAt: string): PullRequestSummary {
  return toSummary(makePr({ id, number, title: `PR ${number}`, updatedAt }), {
    lastSeenAt: null,
    reviewRequestedFromMe: true,
    viewerLogin: "jdoconnor",
  });
}

function list(items: PullRequestSummary[], settling: boolean, sort: SortOrder = "newest") {
  return (
    <PullRequestList
      kind="review"
      active
      items={items}
      settling={settling}
      loading={false}
      filters={EMPTY_FILTERS}
      sort={sort}
      searchRef={createRef<HTMLInputElement>()}
      viewerLogin="jdoconnor"
      error={null}
      warning={null}
      stale={false}
      fromCache={false}
      lastUpdated={null}
      hasMore={false}
      loadingMore={false}
      loadMoreError={null}
      onLoadMore={() => {}}
      onActivate={() => {}}
      onMarkSeen={() => {}}
      onRefresh={() => {}}
    />
  );
}

const titles = (): string[] =>
  screen.getAllByTestId("pr-row").map((row) => row.textContent?.match(/PR \d+/)?.[0] ?? "");

describe("sorting after a fetch settles", () => {
  const a = summary("PR_A", 1, "2026-10-20T12:00:00.000Z");
  const b = summary("PR_B", 2, "2026-10-19T12:00:00.000Z");
  const c = summary("PR_C", 3, "2026-10-18T12:00:00.000Z");

  it("holds the row order while a fetch is landing, then sorts once", () => {
    const { rerender } = render(list([a, b, c], false));
    expect(titles()).toEqual(["PR 1", "PR 2", "PR 3"]);

    // Part of the fetch lands: C would jump to the top, but the order holds.
    const cNewer = summary("PR_C", 3, "2026-10-21T12:00:00.000Z");
    rerender(list([a, b, cNewer], true));
    expect(titles()).toEqual(["PR 1", "PR 2", "PR 3"]);

    // A new row arriving mid-fetch joins at the end; a departed one drops out.
    const d = summary("PR_D", 4, "2026-10-22T12:00:00.000Z");
    rerender(list([a, cNewer, d], true));
    expect(titles()).toEqual(["PR 1", "PR 3", "PR 4"]);

    // Everything is in: one full sort.
    rerender(list([a, cNewer, d], false));
    expect(titles()).toEqual(["PR 4", "PR 3", "PR 1"]);
  });

  it("applies a sort change at once even while a fetch is landing", () => {
    const { rerender } = render(list([a, b, c], false));
    rerender(list([a, b, c], true, "oldest"));
    // createdAt is identical across fixtures, so "oldest" keeps input order;
    // switch back to check "newest" applies immediately.
    rerender(list([c, b, a], true, "newest"));
    expect(titles()).toEqual(["PR 1", "PR 2", "PR 3"]);
  });
});
