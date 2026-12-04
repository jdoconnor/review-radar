import { render } from "@testing-library/react";
import { useRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { useFlipAnimation } from "../src/hooks/useAnimatedList";

function List({ tick }: { tick: number }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useFlipAnimation(ref);
  return (
    <div ref={ref} data-testid="rows" data-tick={tick}>
      <div data-flip-key="a" data-phase="stay">a</div>
      <div data-flip-key="b" data-phase="stay">b</div>
    </div>
  );
}

describe("FLIP animation", () => {
  it("does not slide rows when only the page scrolled between renders", () => {
    let scroll = 0;
    const tops: Record<string, number> = { rows: 100, a: 100, b: 160 };
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (
      this: HTMLElement,
    ) {
      const id = this.dataset.flipKey ?? this.dataset.testid ?? "";
      const top = (tops[id] ?? 0) - scroll;
      return { top, bottom: top, left: 0, right: 0, width: 0, height: 0, x: 0, y: top, toJSON: () => ({}) };
    });
    try {
      const { rerender, container } = render(<List tick={0} />);
      scroll = 400;
      rerender(<List tick={1} />);
      for (const el of container.querySelectorAll<HTMLElement>("[data-flip-key]")) {
        expect(el.style.transform).toBe("");
      }
    } finally {
      spy.mockRestore();
    }
  });
});
