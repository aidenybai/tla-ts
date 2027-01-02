import { describe, expect, it } from "vite-plus/test";
import {
  checkComponents,
  CLOCK,
  PASSING,
  SCHEDULER_CLOCK,
  type ComponentStep,
} from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
  const ROTATING: ComponentStep[] = [
    { kind: "mount", name: "Rotating" },
    { kind: "fire", event: "click button 6", holds: "neverStartsWithC" },
    { kind: "fire", event: "click button 6", holds: "neverStartsWithC" },
  ];

  it("moves keyed items of memo, forwardRef and Fragment components", () => {
    const outcome = checkComponents("lists.tsx", ROTATING);
    expect(outcome.node).toEqual([
      "click button 6: neverStartsWithC is true",
      "click button 6: neverStartsWithC is false",
    ]);
    expect(outcome.events).toEqual(["mount Rotating", "click button 6", "click button 6"]);
    expect(outcome.verdict).toBe("Error: Invariant neverStartsWithC is violated.");
  });

  it("accepts a list that keeps its order", () => {
    const outcome = checkComponents("lists.tsx", ROTATING, [
      ["[...items.slice(1), items[0]]", "[...items]"],
    ]);
    expect(outcome.node).toEqual([
      "click button 6: neverStartsWithC is true",
      "click button 6: neverStartsWithC is true",
    ]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const DISCLOSURE: ComponentStep[] = [
    { kind: "mount", name: "Disclosure", props: { title: "Help" } },
    { kind: "fire", event: "click button 2", holds: "neverAsks" },
  ];

  it("renders what a condition shows", () => {
    const outcome = checkComponents("toggle.tsx", DISCLOSURE);
    expect(outcome.node).toEqual(["click button 2: neverAsks is false"]);
    expect(outcome.events).toEqual(['mount Disclosure {"title":"Help"}', "click button 2"]);
    expect(outcome.verdict).toBe("Error: Invariant neverAsks is violated.");
  });

  it("accepts a condition that never shows it", () => {
    const outcome = checkComponents("toggle.tsx", DISCLOSURE, [
      ["{isOpen && <p>", "{false && <p>"],
    ]);
    expect(outcome.node).toEqual(["click button 2: neverAsks is true"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const GUARDED: ComponentStep[] = [
    { kind: "mount", name: "Guarded" },
    { kind: "fire", event: "click button 2", holds: "neverCaught" },
  ];

  it("stops at the V8 stack that React reads to describe an error a boundary catches", () => {
    const outcome = checkComponents("boundary.tsx", GUARDED);
    expect(outcome.node.filter((line) => line.startsWith("click"))).toEqual([
      "click button 2: neverCaught is false",
    ]);
    expect(outcome.stop).toBe("tla-ts can't tell the position V8 gives this frame");
  });

  it("accepts the boundary's children where none throws", () => {
    const outcome = checkComponents("boundary.tsx", GUARDED, [
      ["isArmed ? <Bomb /> : <p>idle</p>", "isArmed ? <p>armed</p> : <p>idle</p>"],
      ["setIsArmed(true)", "setIsArmed(!isArmed)"],
    ]);
    expect(outcome.node).toEqual(["click button 2: neverCaught is true"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const PAGE: ComponentStep[] = [
    { kind: "mount", name: "Page" },
    { kind: "view" },
    { kind: "wait" },
    { kind: "view" },
  ];

  const CLOSING: ComponentStep[] = [
    { kind: "mount", name: "Disclosure", props: { title: "About" } },
    { kind: "fire", event: "click button 1", holds: "neverAsks" },
    { kind: "fire", event: "click button 1", holds: "neverAsks" },
  ];
  const ALWAYS: [string, string] = ['!document.body.textContent?.includes("Ask")', "true"];

  it("names React's scheduler where a click removes an element", () => {
    const outcome = checkComponents("toggle.tsx", CLOSING, [ALWAYS]);
    expect(outcome.node).toEqual(Array(2).fill("click button 1: neverAsks is true"));
    expect(outcome.stop).toBe(SCHEDULER_CLOCK);
  });

  it("doesn't name React's scheduler where the component compares the clock's times", () => {
    const outcome = checkComponents("toggle.tsx", CLOSING, [
      ALWAYS,
      ["setIsOpen(!isOpen)", "setIsOpen(performance.now() > 5)"],
    ]);
    expect(outcome.node).toEqual(Array(2).fill("click button 1: neverAsks is true"));
    expect(outcome.stop).toBe(CLOCK);
  });

  it("stops where React's scheduler orders the tasks of a lazy component", () => {
    const outcome = checkComponents("lazy.tsx", PAGE);
    expect(outcome.node).toEqual(["<p>loading</p>", "<p>loaded</p>"]);
    expect(outcome.stop).toBe(SCHEDULER_CLOCK);
  });

  it("renders the page that needs no Suspense", () => {
    const outcome = checkComponents("lazy.tsx", PAGE, [["<Loaded />", "<p>loaded</p>"]]);
    expect(outcome.node).toEqual(["<p>loaded</p>", "<p>loaded</p>"]);
    expect(outcome.verdict).toBe(PASSING);
  });
});
