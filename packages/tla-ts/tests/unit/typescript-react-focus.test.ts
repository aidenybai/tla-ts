import { describe, expect, it } from "vite-plus/test";
import { checkComponents, PASSING, type ComponentStep } from "./react-components";

const useComponent = (name: string, events: string[]) => [
  { kind: "mount", name } satisfies ComponentStep,
  { kind: "view" } satisfies ComponentStep,
  ...events.flatMap((event): ComponentStep[] => [{ kind: "fire", event }, { kind: "view" }]),
];

const getShown = (lines: string[]) =>
  lines.map((line) =>
    line
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );

const COMPONENTS = [
  "Order",
  "Group",
  "Start",
  "Saving",
  "Removed",
  "Menu",
  "Labelled",
  "Join",
  "Search",
  "Sizes",
  "Picker",
];

const exportOnly = (name: string) =>
  COMPONENTS.filter((component) => component !== name).map((component): [string, string] => [
    `export function ${component}(`,
    `function ${component}(`,
  ]);

const LOGS = [
  "",
  "blur a from button in body, focus button from a in button",
  "blur a from none in body",
  "blur button from a in body, focus a from button in a",
  "blur button from none in body",
  "focus a from none in a",
  "focus button from none in button",
  "mousedown a in a, mouseup a in a, click a in a",
  "mousedown a in body, focus a from none in a, mouseup a in a, click a in a",
  "mousedown a in button, blur button from a in body, focus a from button in a, mouseup a in a, click a in a",
  "mousedown b in a, blur a from button in body, focus button from a in button, mouseup b in button, click b in button",
  "mousedown b in body, focus button from none in button, mouseup b in button, click b in button",
  "mousedown b in button, mouseup b in button, click b in button",
  "mousedown button in a, blur a from button in body, focus button from a in button, mouseup button in button, click button in button",
  "mousedown button in body, focus button from none in button, mouseup button in button, click button in button",
  "mousedown button in button, mouseup button in button, click button in button",
  "mousedown i in a, blur a from none in body, mouseup i in body, click i in body",
  "mousedown i in body, mouseup i in body, click i in body",
  "mousedown i in button, blur button from none in body, mouseup i in body, click i in body",
  "mousedown section in a, blur a from none in body, mouseup section in body, click section in body",
  "mousedown section in body, mouseup section in body, click section in body",
  "mousedown section in button, blur button from none in body, mouseup section in body, click section in body",
];

const getRecorded = (logs: string[]): [string, string] => [
  "export const showsFocus",
  `const LOGS = ${JSON.stringify(logs)};

export const isRecorded = () => LOGS.includes(getText("log") ?? "");

export const showsFocus`,
];

describe("moves the focus of a mounted React component as Chrome 159 does", () => {
  it.each([
    [
      "Group",
      ["click i 3", "click div 1", "click input 2", "blur input 2", "click div 1"],
      ["idle", "focused", "focused", "focused", "idle", "focused"],
    ],
    ["Start", ["click i 3", "click input 2", "blur input 2"], ["1", "1", "2", "2"]],
    [
      "Saving",
      ["click button 2", "click p 1"],
      ["Save ready, here", "Save saving, left", "Save saving, left"],
    ],
    [
      "Menu",
      [
        "click button 2",
        "click li 4",
        "click li 5",
        "click ul 3",
        "click button 2",
        "click div 1",
        "click button 2",
        "blur button 2",
      ],
      [
        "Open One Two",
        "Opened One Two",
        "Opened One Two",
        "Opened One Two",
        "Open One Two",
        "Opened One Two",
        "Open One Two",
        "Opened One Two",
        "Open One Two",
      ],
    ],
    [
      "Labelled",
      ["click b 4", "click button 2", "click label 3", "click i 6", "click input 5", "click b 4"],
      [
        "Go Name",
        "Go Name input",
        "Go Name button",
        "Go Name input",
        "Go Name none",
        "Go Name input",
        "Go Name input",
      ],
    ],
    [
      "Join",
      ["click i 4", "submit form 1", "click input 2", "submit form 1"],
      [
        "Join",
        "Join",
        "Join click in button, submit in button",
        "Join click in button, submit in button",
        "Join click in input, submit in input",
      ],
    ],
    ["Search", ["click input 2", "submit form 1"], ["nothing", "nothing", "input"]],
    [
      "Sizes",
      [
        "focus input 2",
        "blur input 2",
        "focus input 4",
        "click input 3",
        "blur input 3",
        "focus input 3",
      ],
      ["none", "small", "none", "large", "medium medium", "medium none", "medium medium"],
    ],
    ["Picker", ["click b 4"], ["Item", "Item picked"]],
  ])("shows the focus in %s", (name, events, shown) => {
    const outcome = checkComponents("focus.tsx", useComponent(name, events), exportOnly(name));
    expect(getShown(outcome.node)).toEqual(shown);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it("submits with a click on the enabled button where Enter meets a disabled one", () => {
    const outcome = checkComponents(
      "focus.tsx",
      useComponent("Join", ["click input 2", "submit form 1"]),
      [
        ...exportOnly("Join"),
        [
          "<button\n        onClick={() => {\n          const clicked",
          "<button disabled>Off</button>\n<button\n        onClick={() => {\n          const clicked",
        ],
      ],
    );
    expect(getShown(outcome.node)).toEqual([
      "Off Join",
      "Off Join",
      "Off Join click in button, submit in button",
    ]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("submits a form from its text field, and not from the checkbox beside it", () => {
    const outcome = checkComponents(
      "focus.tsx",
      useComponent("Search", ["click input 2", "click input 3", "submit form 1"]),
      [
        ...exportOnly("Search"),
        [
          '<input />\n      <i id="search">',
          '<input type="checkbox" />\n<input />\n<i id="search">',
        ],
        [
          "const focused = describe(document.activeElement)",
          'const focused = String(document.activeElement?.matches("[type]"))',
        ],
        ['getText("search") !== "body"', 'getText("search") !== "true"'],
      ],
    );
    expect(getShown(outcome.node)).toEqual(["nothing", "nothing", "nothing", "false"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    ["a second field", "<input />\n<input />"],
    ["only a checkbox", '<input type="checkbox" />'],
  ])("submits no form that has %s and no submit button", (_fields, inputs) => {
    const outcome = checkComponents("focus.tsx", useComponent("Search", ["click input 2"]), [
      ...exportOnly("Search"),
      ['<input />\n      <i id="search">', `${inputs}\n      <i id="search">`],
      ['getText("search") !== "body"', '["nothing", undefined].includes(getText("search"))'],
    ]);
    expect(getShown(outcome.node)).toEqual(["nothing", "nothing"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("fires the events of clicks and Tab keys in the same order", () => {
    const outcome = checkComponents(
      "focus.tsx",
      useComponent("Order", [
        "click b 4",
        "click a 2",
        "click a 2",
        "blur a 2",
        "focus button 3",
        "focus a 2",
        "click i 5",
      ]),
      [...exportOnly("Order"), getRecorded(LOGS)],
    );
    expect(getShown(outcome.node)).toEqual([
      "Link Go",
      "Link Go mousedown b in body, focus button from none in button, mouseup b in button, click b in button",
      "Link Go mousedown a in button, blur button from a in body, focus a from button in a, mouseup a in a, click a in a",
      "Link Go mousedown a in a, mouseup a in a, click a in a",
      "Link Go blur a from none in body",
      "Link Go focus button from none in button",
      "Link Go blur button from a in body, focus a from button in a",
      "Link Go mousedown i in a, blur a from none in body, mouseup i in body, click i in body",
    ]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.notes.filter((note) => note.includes("handler"))).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("fires no blur for a focused element that is removed, as the HTML standard says", () => {
    const outcome = checkComponents(
      "focus.tsx",
      useComponent("Removed", ["click p 1"]),
      exportOnly("Removed"),
    );
    expect(getShown(outcome.node)).toEqual(["", "button body"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("finds an order that only a click on another element gives", () => {
    const missing =
      "mousedown i in button, blur button from none in body, mouseup i in body, click i in body";
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [...exportOnly("Order"), getRecorded(LOGS.filter((log) => log !== missing))],
    );
    expect(outcome.verdict).toBe("Error: Invariant isRecorded is violated.");
    expect(outcome.events).toEqual(["mount Order", "click button 3", "click i 5"]);
  });

  it("finds a handler that misses a blur", () => {
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [...exportOnly("Group"), ["setFocused(false)", "undefined"]],
    );
    expect(outcome.verdict).toBe("Error: Invariant showsFocus is violated.");
    expect(outcome.events).toEqual(["mount Group", "click div 1", "blur input 2"]);
  });

  it("finds a button that a click disables without a blur", () => {
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [...exportOnly("Saving"), ["onBlur={() => isLeft || setLeft(true)}", ""]],
    );
    expect(outcome.verdict).toBe("Error: Invariant leavesDisabledButton is violated.");
    expect(outcome.events).toEqual(["mount Saving", "click button 2"]);
  });

  it.each([
    ["the field", "<input ref={input} />", "<input ref={input} onSelect={() => setText('all')} />"],
    [
      "an element around it",
      "    <div>\n      <input ref",
      "    <div onSelect={() => setText('all')}>\n      <input ref",
    ],
    [
      "a component around its portal",
      "    <div>\n      <input ref={input} />",
      "    <div onSelectCapture={() => setText('all')}>\n      {createPortal(<input ref={input} />, document.body)}",
    ],
  ])("stops where the focus selects text for an onSelect on %s", (_place, given, handled) => {
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [
        ...exportOnly("Picker"),
        [given, handled],
        ["import {", 'import { createPortal } from "react-dom";\nimport {'],
      ],
    );
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's HTMLInputElement.selectionStart, which its DOM model leaves out",
    );
  });

  it("runs the focus handlers of a component and names its other handlers that nothing calls", () => {
    const outcome = checkComponents("handlers.tsx", [
      { kind: "mount", name: "Field" },
      { kind: "fire", event: "click input 2" },
    ]);
    const thrown = "click input 2 throws: Error: the field has the focus";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.notes.filter((note) => note.includes("handler"))).toEqual([
      "tla-ts calls no onKeyDown, onPointerDownCapture, onWheel, or onCopy handler that Field renders: it fires only clicks, submits, changes and moves of the focus",
    ]);
  });
});
