import { describe, expect, it } from "vite-plus/test";
import { checkComponents, PASSING, type ComponentStep } from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
  const MENU: ComponentStep[] = [
    { kind: "mount", name: "Menu" },
    { kind: "fire", event: "click button 2" },
  ];

  it("stops at a method of a browser's element that the DOM model leaves out", () => {
    const outcome = checkComponents("menu.tsx", MENU, [
      ['closest("nav") !== null', "getBoundingClientRect().width > 0"],
    ]);
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's Element.getBoundingClientRect, which its DOM model leaves out",
    );
    expect(outcome.verdict).toBeUndefined();
  });

  it("finds the elements that Chrome finds for a selector and a parent", () => {
    const outcome = checkComponents("selectors.tsx", [
      { kind: "mount", name: "Panel" },
      ...["section 1", "div 2", "button 3", "span 4", "a 5", "svg 6", "path 7"].map(
        (label): ComponentStep => ({ kind: "fire", event: `click ${label}` }),
      ),
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("lists the fields that Chrome lists for a selector", () => {
    const outcome = checkComponents("fields.tsx", [
      { kind: "mount", name: "Fields" },
      { kind: "fire", event: "click button 7" },
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each(["input, section", "form input", "input:checked", "[style]", '[type="RADIO"]'])(
    "stops at querySelectorAll(%j) instead of an empty list",
    (selector) => {
      const outcome = checkComponents(
        "fields.tsx",
        [{ kind: "mount", name: "Fields" }],
        [['querySelectorAll("section")', `querySelectorAll(${JSON.stringify(selector)})`]],
      );
      expect(outcome.stop).toBe(
        "tla-ts can't run the browser's ParentNode.querySelectorAll, which its DOM model leaves out",
      );
    },
  );

  it("rejects a handler that expects another element for a selector", () => {
    const outcome = checkComponents("menu.tsx", MENU, [
      [
        'setIsInside(event.currentTarget.closest("nav") !== null)',
        'event.currentTarget.closest("main")!.remove()',
      ],
    ]);
    expect(outcome.thrown).toEqual(outcome.node);
    expect(outcome.node).toEqual([
      "click button 2 throws: TypeError: Cannot read properties of null (reading 'remove')",
    ]);
  });

  it.each(["nav > button", "nav, main", "button:hover", "*", "", "[style]", '[title="A"]'])(
    "stops at the selector %j, which the DOM model leaves out",
    (selector) => {
      const outcome = checkComponents("menu.tsx", MENU, [
        ["<nav>", '<nav title="a">'],
        ['closest("nav")', `closest(${JSON.stringify(selector)})`],
      ]);
      expect(outcome.stop).toBe(
        "tla-ts can't run the browser's Element.closest, which its DOM model leaves out",
      );
    },
  );

  it.each(["[viewbox]", "SVG"])(
    "stops at the selector %j, whose case Chrome ignores and the HTML Standard doesn't",
    (selector) => {
      const outcome = checkComponents(
        "selectors.tsx",
        [
          { kind: "mount", name: "Panel" },
          { kind: "fire", event: "click section 1" },
        ],
        [["[viewBox]", selector]],
      );
      expect(outcome.stop).toBe(
        "tla-ts can't run the browser's ParentNode.querySelector, which its DOM model leaves out",
      );
    },
  );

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
