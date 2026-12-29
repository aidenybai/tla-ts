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

  const OBJECTS: ComponentStep[] = [
    { kind: "mount", name: "Objects" },
    ...["element", "text", "document", "window", "global", "event", "created", "style"].map(
      (_subject, index): ComponentStep => ({ kind: "fire", event: `click button ${index + 1}` }),
    ),
  ];

  it.each(["on", "off", "differential"])(
    "reads the members of Object.prototype from the browser's objects as Chrome does, with the step engine %s",
    (stepEngine) => {
      const outcome = checkComponents("objects.tsx", OBJECTS, [], "production", stepEngine);
      expect(outcome.node).toEqual([]);
      expect(outcome.difference).toBeUndefined();
      expect(outcome.stop).toBeUndefined();
      expect(outcome.thrown).toEqual([]);
      expect(outcome.verdict).toBe(PASSING);
    },
  );

  it.each([
    ["text", "Symbol.toStringTag"],
    ["document", "Symbol.toStringTag"],
    ["window", "window.toString"],
    ["global", "window.toString"],
    ["created", "Symbol.toStringTag"],
  ])("stops where a program turns the browser's %s into a string, at %s", (name, member) => {
    const outcome = checkComponents("objects.tsx", OBJECTS, [
      [
        "const found = ",
        `if (name === "${name}") String(getSubject(event));\n        const found = `,
      ],
    ]);
    expect(outcome.stop).toBe(
      `tla-ts can't run the browser's ${member}, which its DOM model leaves out`,
    );
  });

  it("names the interface of an element as Chrome 159 does", () => {
    const names = [
      ["a", "HTMLAnchorElement"],
      ["area", "HTMLAreaElement"],
      ["button", "HTMLButtonElement"],
      ["th", "HTMLTableCellElement"],
      ["b", "HTMLElement"],
      ["x-menu", "HTMLElement"],
      ["blink", "HTMLUnknownElement"],
      ["font-face", "HTMLUnknownElement"],
      ["htmlelement", "HTMLUnknownElement"],
    ];
    const outcome = checkComponents("objects.tsx", OBJECTS, [
      [
        "const found = ",
        `const names = ${JSON.stringify(names)}.map(([tag]) => Object.prototype.toString.call(document.createElement(tag)));
        if (names.join() !== ${JSON.stringify(names.map(([, name]) => `[object ${name}]`).join())}) throw new Error(names.join());
        const found = `,
      ],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each(["a", "area"])(
    "stops at String() of an %s element, which a browser gives as its URL",
    (tag) => {
      const outcome = checkComponents("objects.tsx", OBJECTS, [
        ["const found = ", `String(document.createElement("${tag}"));\n        const found = `],
      ]);
      expect(outcome.stop).toBe(
        "tla-ts can't run the browser's HTMLHyperlinkElementUtils.toString, which its DOM model leaves out",
      );
    },
  );

  it("stops at the interface of an SVG element", () => {
    const outcome = checkComponents("objects.tsx", OBJECTS, [
      [
        "const found = ",
        'String(document.createElementNS("http://www.w3.org/2000/svg", "g"));\n        const found = ',
      ],
    ]);
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's Symbol.toStringTag, which its DOM model leaves out",
    );
  });

  it("stops at a member that only some elements have", () => {
    const outcome = checkComponents("objects.tsx", OBJECTS, [['"noSuchMember" in', '"href" in']]);
    expect(outcome.stop).toMatch(
      /^tla-ts can't run the browser's \w+\.href, which its DOM model leaves out$/,
    );
  });

  const MEMBERS: ComponentStep[] = [
    { kind: "mount", name: "Members" },
    { kind: "fire", event: "click button 1" },
  ];

  it.each(["on", "off", "differential"])(
    "reads a style object and a mouse click as Chrome does, with the step engine %s",
    (stepEngine) => {
      const outcome = checkComponents("members.tsx", MEMBERS, [], "production", stepEngine);
      expect(outcome.node).toEqual([]);
      expect(outcome.difference).toBeUndefined();
      expect(outcome.stop).toBeUndefined();
      expect(outcome.thrown).toEqual([]);
      expect(outcome.verdict).toBe(PASSING);
    },
  );

  it.each([
    ["event.currentTarget.style.cssText", "CSSStyleDeclarationBase.cssText"],
    ["event.currentTarget.style.length", "CSSStyleDeclarationBase.length"],
    [
      '(event.currentTarget.style.margin = "1px") + event.currentTarget.style.marginTop',
      "CSSStyleProperties.marginTop",
    ],
    [
      'Object.assign(event.currentTarget.style, { color: "#fff" }).color',
      "CSSStyleProperties.color",
    ],
    ['Object.assign(event.currentTarget.style, { width: "0" }).width', "CSSStyleProperties.width"],
    ['Object.assign(event.currentTarget.style, { flex: "none" }).flex', "CSSStyleProperties.flex"],
    [
      'event.currentTarget.style.setProperty("color", "red", "important")',
      "CSSStyleDeclarationBase.setProperty",
    ],
    ['typeof event.clientX === "number"', "MouseEvent.clientX"],
    ["event.pageY === 0", "MouseEvent.pageY"],
    ["event.nativeEvent.offsetX", "MouseEvent.offsetX"],
    ["event.nativeEvent.stopImmediatePropagation()", "Event.stopImmediatePropagation"],
  ])("stops at %s, which the DOM model leaves out", (expression, member) => {
    const outcome = checkComponents("members.tsx", MEMBERS, [
      ["const style = ", `void (${expression});\n      const style = `],
    ]);
    expect(outcome.stop).toBe(
      `tla-ts can't run the browser's ${member}, which its DOM model leaves out`,
    );
  });
});
