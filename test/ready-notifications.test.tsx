import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useReadyNotifications } from "../src/hooks/useReadyNotifications";
import { newlyReady, notificationContent, type ReadyItem } from "../src/lib/readyNotifications";

function item(key: string, ready: boolean): ReadyItem {
  const [repo = "", number = "0"] = key.split("#");
  return {
    key,
    repo,
    number: Number(number),
    title: `PR ${key}`,
    url: `https://github.com/${repo}/pull/${number}`,
    readiness: (ready ? { state: "ready", blockers: [] } : { state: "waiting", blockers: ["ci-failing"] }) as unknown as ReadyItem["readiness"],
  };
}

describe("newlyReady", () => {
  it("seeds on the first snapshot without announcing anything", () => {
    const { ready, fresh } = newlyReady(null, [item("o/r#1", true)]);
    expect([...ready]).toEqual(["o/r#1"]);
    expect(fresh).toEqual([]);
  });

  it("announces only pull requests that turned ready", () => {
    const { fresh } = newlyReady(new Set(["o/r#1"]), [item("o/r#1", true), item("o/r#2", true), item("o/r#3", false)]);
    expect(fresh.map((pr) => pr.key)).toEqual(["o/r#2"]);
  });
});

describe("notificationContent", () => {
  it("names a single pull request and links to it", () => {
    expect(notificationContent([item("o/r#2", true)])).toEqual({
      title: "Ready to merge: o/r#2",
      body: "PR o/r#2",
      tag: "review-radar-ready:o/r#2",
      url: "https://github.com/o/r/pull/2",
    });
  });

  it("summarises several", () => {
    const content = notificationContent(["o/r#1", "o/r#2", "o/r#3", "o/r#4"].map((key) => item(key, true)));
    expect(content?.title).toBe("4 pull requests ready to merge");
    expect(content?.body.split("\n")).toHaveLength(4);
    expect(content?.url).toBeNull();
  });
});

describe("useReadyNotifications", () => {
  const created: Array<{ title: string; options: NotificationOptions }> = [];
  let hidden = true;

  beforeEach(() => {
    created.length = 0;
    hidden = true;
    class FakeNotification {
      static permission: NotificationPermission = "granted";
      static requestPermission = vi.fn(async () => "granted" as NotificationPermission);
      onclick: (() => void) | null = null;
      constructor(title: string, options: NotificationOptions) {
        created.push({ title, options });
      }
      close(): void {}
    }
    vi.stubGlobal("Notification", FakeNotification);
    vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function setup(enabled = true) {
    return renderHook((props: { items: ReadyItem[]; settled: boolean }) =>
      useReadyNotifications({ ...props, enabled, resetKey: "t" }),
    { initialProps: { items: [item("o/r#1", false)], settled: true } });
  }

  it("notifies when a pull request becomes ready in a background tab", () => {
    const { rerender } = setup();
    rerender({ items: [item("o/r#1", true)], settled: true });
    expect(created).toHaveLength(1);
    expect(created[0]?.title).toBe("Ready to merge: o/r#1");
  });

  it("waits until the refresh has settled", () => {
    const { rerender } = setup();
    rerender({ items: [item("o/r#1", true)], settled: false });
    expect(created).toHaveLength(0);
    rerender({ items: [item("o/r#1", true)], settled: true });
    expect(created).toHaveLength(1);
  });

  it("does not repeat for a pull request that stays ready", () => {
    const { rerender } = setup();
    rerender({ items: [item("o/r#1", true)], settled: true });
    rerender({ items: [item("o/r#1", true), item("o/r#9", false)], settled: true });
    expect(created).toHaveLength(1);
  });

  it("stays quiet while the dashboard is in front of the viewer", () => {
    hidden = false;
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { rerender } = setup();
    rerender({ items: [item("o/r#1", true)], settled: true });
    expect(created).toHaveLength(0);
  });

  it("stays quiet when turned off", () => {
    const { rerender } = setup(false);
    rerender({ items: [item("o/r#1", true)], settled: true });
    expect(created).toHaveLength(0);
  });
});
