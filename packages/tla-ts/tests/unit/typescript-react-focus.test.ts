import { describe, expect, it } from "vite-plus/test";
import { checkComponents, PASSING, runComponents, type ComponentStep } from "./react-components";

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

const SHOWN = [
  {
    name: "Group",
    events: ["click i 3", "click div 1", "click input 2", "blur input 2", "click div 1"],
    shown: ["idle", "focused", "focused", "focused", "idle", "focused"],
  },
  {
    name: "Start",
    events: ["click i 3", "click input 2", "blur input 2"],
    shown: ["1", "1", "2", "2"],
  },
  {
    name: "Saving",
    events: ["click button 2", "click p 1"],
    shown: ["Save ready, here", "Save saving, left", "Save saving, left"],
  },
  { name: "Removed", events: ["click p 1"], shown: ["", "button body"] },
  {
    name: "Menu",
    events: [
      "click button 2",
      "click li 4",
      "click li 5",
      "click ul 3",
      "click button 2",
      "click div 1",
      "click button 2",
      "blur button 2",
    ],
    shown: [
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
  },
  {
    name: "Search",
    events: ["click input 2", "click input 3", "submit form 1"],
    shown: ["nothing", "nothing", "nothing", "input"],
  },
  {
    name: "Labelled",
    events: [
      "click b 4",
      "click button 2",
      "click label 3",
      "click i 6",
      "click input 5",
      "click b 4",
    ],
    shown: [
      "Go Name",
      "Go Name input",
      "Go Name button",
      "Go Name input",
      "Go Name none",
      "Go Name input",
      "Go Name input",
    ],
  },
  {
    name: "Join",
    events: ["click form 1", "submit form 1", "click input 2", "submit form 1"],
    shown: [
      "Join",
      "Join",
      "Join click in button, submit in button",
      "Join click in button, submit in button",
      "Join click in input, submit in input",
    ],
  },
  {
    name: "Blocked",
    events: ["click input 2", "submit form 1"],
    shown: ["Off Join", "Off Join", "Off Join click in button, submit in button"],
  },
  {
    name: "Sizes",
    events: [
      "focus input 2",
      "blur input 2",
      "focus input 4",
      "click input 3",
      "blur input 3",
      "focus input 3",
    ],
    shown: ["none", "small", "none", "large", "medium medium", "medium none", "medium medium"],
  },
  { name: "Picker", events: ["click b 4"], shown: ["Item", "Item picked"] },
];

const COMPONENTS = ["Order", ...SHOWN.map((component) => component.name)];

const exportOnly = (...names: string[]) =>
  COMPONENTS.filter((component) => !names.includes(component)).map(
    (component): [string, string] => [`export function ${component}(`, `function ${component}(`],
  );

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
  it.each(SHOWN)("shows the focus in $name", (component) => {
    const lines = runComponents("focus.tsx", useComponent(component.name, component.events));
    expect(getShown(lines)).toEqual(component.shown);
  });

  it.each(
    [
      ["Group", "Start", "Saving", "Removed", "Menu", "Search"],
      ["Labelled"],
      ["Join"],
      ["Blocked"],
      ["Sizes"],
      ["Picker"],
    ].map((names) => ({ names, title: names.join(", ") })),
  )("finds no wrong focus in $title", (group) => {
    const outcome = checkComponents("focus.tsx", [], exportOnly(...group.names));
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
    const mounted = outcome.notes.flatMap(
      (note) => /^tla-ts renders (\w+) as a React component/.exec(note)?.[1] ?? [],
    );
    expect(mounted).toEqual(group.names);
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
        "click section 1",
      ]),
      [...exportOnly("Order"), getRecorded(LOGS)],
    );
    expect(getShown(outcome.node)).toEqual([
      "Go",
      "mousedown b in body, focus button from none in button, mouseup b in button, click b in button Go",
      "mousedown a in button, blur button from a in body, focus a from button in a, mouseup a in a, click a in a Go",
      "mousedown a in a, mouseup a in a, click a in a Go",
      "blur a from none in body Go",
      "focus button from none in button Go",
      "blur button from a in body, focus a from button in a Go",
      "mousedown section in a, blur a from none in body, mouseup section in body, click section in body Go",
    ]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.notes.filter((note) => note.includes("handler"))).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("finds an order that only a click on another element gives", () => {
    const missing =
      "mousedown section in button, blur button from none in body, mouseup section in body, click section in body";
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [...exportOnly("Order"), getRecorded(LOGS.filter((log) => log !== missing))],
    );
    expect(outcome.verdict).toBe("Error: Invariant isRecorded is violated.");
    expect(outcome.events).toEqual(["mount Order", "click button 3", "click section 1"]);
  });

  it("finds a group of radio buttons that Shift+Tab enters at its last one", () => {
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [
        ...exportOnly("Sizes"),
        ['size === "" && seen !== "medium"', 'size === "" && seen === "small"'],
      ],
    );
    expect(outcome.verdict).toBe("Error: Invariant entersGroupAsTabDoes is violated.");
    expect(outcome.events).toEqual(["mount Sizes", "focus input 4"]);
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

  it("stops where the focus selects text in the one field whose component handles onSelect", () => {
    const field = "<input {...EMPTY} autoFocus onFocus={() => count < 2 && setCount(count + 1)} />";
    const outcome = checkComponents(
      "focus.tsx",
      [],
      [
        ...exportOnly("Start"),
        [
          field,
          `<input {...EMPTY} />
      <b onSelectCapture={() => setCount(9)}>{createPortal(${field}, document.body)}</b>`,
        ],
        ["import {", 'import { createPortal } from "react-dom";\nimport {'],
      ],
    );
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's HTMLInputElement.selectionStart, which its DOM model leaves out",
    );
  });

  it("runs the focus handlers of a component and names its other handlers that nothing calls", () => {
    const outcome = checkComponents(
      "handlers.tsx",
      useComponent("Field", ["click input 2", "blur input 2"]),
      [
        ["export function Plain", "function Plain"],
        ["<input\n", '<input\n        value=""\n'],
        ['throw new Error("the field has the focus")', 'setText("focused")'],
      ],
    );
    expect(getShown(outcome.node)).toEqual(["idle wheel", "focused wheel", "left wheel"]);
    expect(outcome.verdict).toBe(PASSING);
    expect(outcome.notes.filter((note) => note.includes("handler"))).toEqual([
      "tla-ts calls no onKeyDown, onPointerDownCapture, onWheel, or onCopy handler that Field renders: it fires only clicks, submits, changes and moves of the focus",
    ]);
  });
});
