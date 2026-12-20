import { describe, expect, it } from "vite-plus/test";
import { checkComponents, PASSING, type ComponentStep } from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
  const PRESSES: ComponentStep[] = [
    { kind: "mount", name: "Counter", props: { step: 1 } },
    ...Array.from({ length: 3 }, (): ComponentStep => ({
      kind: "fire",
      event: "click button 1",
      holds: "fewPresses",
    })),
  ];

  it("gives the clicks after which a click handler breaks an invariant", () => {
    const outcome = checkComponents("clicks.tsx", PRESSES);
    expect(outcome.node).toEqual([
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is false",
    ]);
    expect(outcome.events).toEqual([
      'mount Counter {"step":1}',
      "click button 1",
      "click button 1",
      "click button 1",
    ]);
    expect(outcome.verdict).toBe("Error: Invariant fewPresses is violated.");
  });

  it("accepts the clicks of a handler that keeps the invariant", () => {
    const outcome = checkComponents("clicks.tsx", PRESSES, [
      ["presses += 1;", "if (presses < 2) presses += 1;"],
    ]);
    expect(outcome.node).toEqual([
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
    ]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("stops where the clicks never lead back to a state", () => {
    const outcome = checkComponents("clicks.tsx", PRESSES, [
      ["presses += 1;", "if (presses < 2) presses += 1;"],
      ["(count + step) % 3", "count + step"],
    ]);
    expect(outcome.node).toEqual([
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
    ]);
    expect(outcome.stop).toBe(
      "tla-ts can't tell whether the states of a mounted React component end: the check stopped after every state within 10 events",
    );
    expect(outcome.verdict).toBeUndefined();
  });

  it("shows no user event for a step of an exported function", () => {
    const outcome = checkComponents("ping.tsx", [
      { kind: "mount", name: "Page" },
      { kind: "call", name: "ping", args: [] },
      { kind: "view" },
    ]);
    expect(outcome.node).toEqual(["<p>page</p>"]);
    expect(outcome.events).toEqual(["mount Page", ""]);
    expect(outcome.verdict).toBe("Error: Invariant neverPinged is violated.");
  });

  const SEARCH: ComponentStep[] = [
    { kind: "mount", name: "Search" },
    { kind: "fire", event: 'change input 2 "b"', holds: "neverSendsB" },
    { kind: "fire", event: "submit form 1", holds: "neverSendsB" },
  ];

  it("gives the change and the submit after which a form breaks an invariant", () => {
    const outcome = checkComponents("search.tsx", SEARCH);
    expect(outcome.node).toEqual([
      'change input 2 "b": neverSendsB is true',
      "submit form 1: neverSendsB is false",
    ]);
    expect(outcome.events).toEqual(["mount Search", 'change input 2 "b"', "submit form 1"]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
  });

  it("accepts a form that sends only what its handler keeps", () => {
    const outcome = checkComponents("search.tsx", SEARCH, [
      ["sent = query;", 'sent = query === "b" ? "" : query;'],
    ]);
    expect(outcome.node).toEqual([
      'change input 2 "b": neverSendsB is true',
      "submit form 1: neverSendsB is true",
    ]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("clicks the top element of a portal into the body", () => {
    const outcome = checkComponents("portal.tsx", [
      { kind: "mount", name: "Modal" },
      { kind: "fire", event: "click button 2" },
      { kind: "view" },
      { kind: "fire", event: "click button 3", holds: "neverConfirmed" },
    ]);
    expect(outcome.node).toEqual([
      "<div><button>open</button></div><button>confirm</button>",
      "click button 3: neverConfirmed is false",
    ]);
    expect(outcome.events).toEqual(["mount Modal", "click button 2", "click button 3"]);
    expect(outcome.verdict).toBe("Error: Invariant neverConfirmed is violated.");
  });

  const LATER: ComponentStep[] = [
    { kind: "mount", name: "Later" },
    { kind: "fire", event: "click button 1" },
    { kind: "view" },
    { kind: "wait" },
    { kind: "view" },
  ];

  it("stops at an event whose handler starts a timer", () => {
    const outcome = checkComponents("timer.tsx", LATER);
    expect(outcome.node).toEqual(["<button>hidden</button>", "<button>shown</button>"]);
    expect(outcome.stop).toBe(
      "tla-ts can't fire a user's next event after a timer starts: the user may act before it fires or after",
    );
  });

  it("stops at an event whose handler calls process.exit", () => {
    const outcome = checkComponents("timer.tsx", LATER, [
      ["setTimeout(() => setIsShown(true), 0)", "process.exit(0)"],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBe("tla-ts can't check a function that calls process.exit");
  });

  it("fires the events of a handler that toggles its state at once", () => {
    const outcome = checkComponents("timer.tsx", LATER, [
      ["setTimeout(() => setIsShown(true), 0)", "setIsShown(!isShown)"],
    ]);
    expect(outcome.node).toEqual(["<button>shown</button>", "<button>shown</button>"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const TAGS: ComponentStep[] = [
    { kind: "mount", name: "Tags", props: { isRemovable: true, start: "two" } },
    { kind: "fire", event: "click button 1" },
    { kind: "fire", event: "click button 2" },
    { kind: "fire", event: "click button 3" },
  ];

  const SHOWN = '() => setShown(shown === "" ? tags[selected].toUpperCase() : "")';

  it("finds the one props value and click order after which a handler throws", () => {
    const outcome = checkComponents("tags.tsx", TAGS);
    const thrown =
      "click button 3 throws: TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.events).toEqual([
      'mount Tags {"isRemovable":true,"start":"two"}',
      "click button 1",
      "click button 2",
    ]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("finds the throw that the same clicks in another order miss", () => {
    const outcome = checkComponents("tags.tsx", [TAGS[0], TAGS[2], TAGS[1], TAGS[3]]);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([
      "click button 3 throws: TypeError: Cannot read properties of undefined (reading 'toUpperCase')",
    ]);
  });

  it("accepts the tags once a removal moves the selection back", () => {
    const outcome = checkComponents("tags.tsx", TAGS, [
      ["setTags(tags.slice(0, -1))", "{ setTags(tags.slice(0, -1)); setSelected(0); }"],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects a handler that throws an error of its own", () => {
    const outcome = checkComponents("tags.tsx", TAGS, [
      [
        SHOWN,
        '() => {\n  if (selected >= tags.length) throw new Error("no tag is selected");\n  setShown(shown === "" ? tags[selected].toUpperCase() : "");\n}',
      ],
    ]);
    const thrown = "click button 3 throws: Error: no tag is selected";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("rejects a handler that leaves a promise rejected with no handler", () => {
    const outcome = checkComponents("tags.tsx", TAGS, [
      [
        SHOWN,
        'async () => {\n  if (selected >= tags.length) throw new Error("no tag is selected");\n  setShown(shown === "" ? tags[selected].toUpperCase() : "");\n}',
      ],
    ]);
    expect(outcome.node).toContain("Error: no tag is selected");
    expect(outcome.thrown).toEqual([
      "click button 3 leaves a promise rejected with no handler: Error: no tag is selected",
    ]);
    expect(outcome.verdict).toBeUndefined();
  });

  const MENU: ComponentStep[] = [
    { kind: "mount", name: "Menu" },
    { kind: "fire", event: "click button 2" },
  ];

  it("stops at a method of a browser's element that the DOM model leaves out", () => {
    const outcome = checkComponents("menu.tsx", MENU);
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's Element.closest, which its DOM model leaves out",
    );
    expect(outcome.verdict).toBeUndefined();
  });

  it("stops at a function of a browser's window that the DOM model leaves out", () => {
    const outcome = checkComponents("menu.tsx", MENU, [
      [
        'event.currentTarget.closest("nav") !== null',
        'getComputedStyle(event.currentTarget).display === "block"',
      ],
    ]);
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's window.getComputedStyle, which its DOM model leaves out",
    );
  });

  it("rejects a handler that calls a method no browser's element has", () => {
    const outcome = checkComponents("menu.tsx", MENU, [["closest(", "closets("]]);
    const thrown =
      "click button 2 throws: TypeError: event.currentTarget.closets is not a function";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.stop).toBeUndefined();
  });

  const DISPATCHED: [string, string][] = [
    [
      "export const Menu",
      `const guard = (node: HTMLElement) => {
  const outer = window.event;
  const fake = document.createEvent("Event");
  let caught: unknown;
  const onError = (event: ErrorEvent) => {
    caught = event.error;
    event.preventDefault();
  };
  const callback = () => {
    throw new RangeError("inside");
  };
  window.addEventListener("error", onError);
  node.addEventListener("react-guard", callback);
  fake.initEvent("react-guard", false, false);
  const isNotCanceled = node.dispatchEvent(fake);
  node.removeEventListener("react-guard", callback);
  window.removeEventListener("error", onError);
  return caught instanceof RangeError && isNotCanceled && window.event === outer;
};

export const Menu`,
    ],
    [
      'event.currentTarget.closest("nav") !== null',
      '!isInside &&\n  (() => {\n    if (!guard(event.currentTarget)) throw new Error("unguarded");\n    return true;\n  })()',
    ],
  ];

  it("passes a listener's error that the window's error listener cancels, as React's development build reads it", () => {
    const outcome = checkComponents("menu.tsx", MENU, DISPATCHED);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects a listener's error that no listener on the window cancels", () => {
    const outcome = checkComponents("menu.tsx", MENU, [
      ...DISPATCHED,
      ["event.preventDefault();", ""],
    ]);
    const thrown = "click button 2 throws: RangeError: inside";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
  });

  it("stops at an event that the program dispatches before it initializes it", () => {
    const outcome = checkComponents("menu.tsx", MENU, [
      ...DISPATCHED,
      ['fake.initEvent("react-guard", false, false);', ""],
    ]);
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's EventTarget.dispatchEvent, which its DOM model leaves out",
    );
  });
});
