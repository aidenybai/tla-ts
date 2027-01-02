import { describe, expect, it } from "vite-plus/test";
import {
  checkComponents,
  PASSING,
  runComponents,
  SCHEDULER_CLOCK,
  type ComponentStep,
} from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
  const ENDLESS =
    "tla-ts can't tell whether the states of a mounted React component end: the check stopped after every state within 10 events. Where they differ only in data React keeps, such as each update that sets a state to the value it holds, a TLA.view of what the component shows, such as document.body.textContent, lets the check end. States with the same view count as one, so the view must include everything that later events depend on";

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
    expect(outcome.stop).toBe(ENDLESS);
    expect(outcome.verdict).toBeUndefined();
  });

  it("names the handlers that no event it fires calls", () => {
    const outcome = checkComponents(
      "handlers.tsx",
      [
        { kind: "mount", name: "Field" },
        { kind: "fire", event: "click input 2" },
        { kind: "fire", event: 'change input 2 "a"' },
        { kind: "view" },
      ],
      [
        ["onFocus=", "onKeyUp="],
        ["onBlur=", "onPaste="],
      ],
    );
    expect(outcome.node).toEqual([
      "<form><input></input><span>idle</span><b>wheel</b><p></p></form>",
    ]);
    expect(outcome.notes.filter((note) => note.includes("handler"))).toEqual([
      "tla-ts calls no onKeyUp, onPaste, onKeyDown, onWheel, or onCopy handler that Field renders: it fires only clicks, submits and changes",
    ]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    { hook: "useLayoutEffect", stop: undefined, verdict: PASSING },
    { hook: "useEffect", stop: SCHEDULER_CLOCK, verdict: undefined },
  ])("names the listeners of $hook that no event it fires calls", (listening) => {
    const outcome = checkComponents(
      "listeners.tsx",
      [
        { kind: "mount", name: "Shortcut" },
        { kind: "fire", event: "click p 1" },
        { kind: "view" },
        { kind: "fire", event: 'change input 2 "a"' },
        { kind: "view" },
      ],
      [
        ["useLayoutEffect, ", "useEffect, useLayoutEffect, "],
        ["  useLayoutEffect(() => {\n    window", `  ${listening.hook}(() => {\n    window`],
      ],
    );
    expect(outcome.node).toEqual([
      "<p><input></input><i>click</i></p>",
      "<p><input></input><i>input</i></p>",
    ]);
    expect(outcome.notes.filter((note) => note.includes("listener"))).toEqual([
      "tla-ts calls no keydown, resize, pointermove, change, or message listener that Shortcut adds: it fires only click, submit, input, change of a select",
      "tla-ts may never call the listener that Shortcut adds for the event type: it fires only click, submit, input, change of a select",
    ]);
    expect(outcome.stop).toBe(listening.stop);
    expect(outcome.verdict).toBe(listening.verdict);
  });

  it("names the listeners that a move of the focus doesn't call", () => {
    const outcome = checkComponents(
      "listeners.tsx",
      [
        { kind: "mount", name: "Shortcut" },
        { kind: "fire", event: "click input 2" },
        { kind: "view" },
      ],
      [
        ['"pointermove", throwUnheard', '"mousedown", hear'],
        [
          'window.addEventListener("message", throwUnheard)',
          'field.current?.addEventListener("focus", hear);\n    window.addEventListener("blur", throwUnheard)',
        ],
        ["<p ref={box}>", "<p ref={box} onFocus={() => undefined}>"],
      ],
    );
    expect(outcome.node).toEqual(["<p><input></input><i>click</i></p>"]);
    expect(outcome.notes.filter((note) => note.includes("listener"))).toEqual([
      "tla-ts calls no keydown, resize, change, or blur listener that Shortcut adds: it fires only click, submit, input, change of a select, pointerdown, pointerup, mousedown, mouseup, and focus and blur of an element",
      "tla-ts may never call the listener that Shortcut adds for the event type: it fires only click, submit, input, change of a select, pointerdown, pointerup, mousedown, mouseup, and focus and blur of an element",
    ]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  const WINDOW_ORDER = "window:capture, document:capture, body:capture, react, body, document";

  it.each([
    { title: "around those of the document", name: "Order", log: `${WINDOW_ORDER}, window` },
    { title: "unless the document stops the click", name: "Stopped", log: WINDOW_ORDER },
    {
      title: "in the capture phase of a focus, which doesn't bubble",
      name: "Focused",
      log: "window:capture, document:capture, body:capture, react",
    },
  ])("runs the listeners of the window $title", (listening) => {
    expect(
      runComponents("window.tsx", [
        { kind: "mount", name: listening.name },
        { kind: "fire", event: "click button 1" },
        { kind: "view" },
      ]),
    ).toEqual([`<button><i>${listening.log}</i></button>`]);
  });

  it("runs the listeners of the window in Chrome's order in each state", () => {
    const outcome = checkComponents("window.tsx", []);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    { title: "that runs once", name: "Once", heard: ["once ", ""] },
    {
      title: "added twice for one phase only once",
      name: "Twice",
      heard: ["phase-1 phase-3 ", "phase-1 phase-3 "],
    },
    {
      title: "that runs once before it can send its event again",
      name: "Repeated",
      heard: ["ping ", ""],
    },
    {
      title: "until it is removed for the same phase",
      name: "Mismatched",
      heard: ["phase-1 ", "phase-1 "],
    },
    {
      title: "that is passive without letting it prevent the default",
      name: "Passive",
      heard: ["false false true ", "false false true "],
    },
    { title: "until its signal is aborted", name: "Signal", heard: ["first ", ""] },
    // Chrome and Node's EventTarget remove by type, function and phase at an abort, unlike the DOM standard.
    {
      title: "until a signal it was added with is aborted, even if it was added again since",
      name: "Readded",
      heard: ["first ", "first "],
    },
    {
      title: "added again by an abort listener of its signal",
      name: "Renewed",
      heard: ["heard first ", "first heard "],
    },
    {
      title: "never once its signal is aborted, even from an abort listener",
      name: "Aborting",
      heard: ["abort ", ""],
    },
    {
      title: "only if it is a function or an object",
      name: "Refused",
      heard: Array.from(
        { length: 2 },
        () =>
          "TypeError: Failed to execute 'addEventListener' on 'EventTarget': parameter 2 is not of type 'Object'. TypeError: Failed to execute 'removeEventListener' on 'EventTarget': parameter 2 is not of type 'Object'. ",
      ),
    },
    {
      title: "unless an earlier listener removes it",
      name: "Removed",
      heard: ["first ", "first "],
    },
    {
      title: "from the event after the one that adds it",
      name: "Added",
      heard: ["first ", "first added "],
    },
    {
      title: "that is an object, and a function on its element",
      name: "Listener",
      heard: ["object true ", "object true "],
    },
  ])("runs a listener $title", (listening) => {
    expect(
      runComponents("listener-lists.tsx", [
        { kind: "mount", name: listening.name },
        { kind: "fire", event: "click button 1" },
        { kind: "view" },
        { kind: "fire", event: "click button 1" },
        { kind: "view" },
      ]),
    ).toEqual(listening.heard.map((text) => `<button><i>${text}</i></button>`));
  });

  it("runs the listeners that Chrome runs in each state", () => {
    const outcome = checkComponents("listener-lists.tsx", []);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    {
      title: "renders between them",
      name: "Menu",
      view: "<p><button></button><b>shut</b><i>opened closed </i></p>",
    },
    {
      title: "renders between the phases of a click",
      name: "Captured",
      view: "<p><button></button><b>on</b><i>on </i></p>",
    },
    {
      title: "renders after all of them for an event that code dispatches",
      name: "Dispatched",
      view: "<p><button></button><b>on</b><i>first second-off after-off promise-off </i></p>",
    },
    {
      title: "runs the promise callbacks between them",
      name: "Promised",
      view: "<p><button></button><b></b><i>first promise-1 promise-2 second </i></p>",
    },
    {
      title: "runs none between those of an event that a promise callback dispatches",
      name: "DispatchedLater",
      view: "<p><button></button><b></b><i>first second after promise last </i></p>",
    },
    {
      title: "leaves a transition until after them",
      name: "Transition",
      view: "<p><button></button><b>true-false</b><i>document-true-false </i></p>",
    },
    {
      title: "calls none that the render between them removes",
      name: "Removed",
      view: "<p><button></button><b></b><i>first </i></p>",
    },
  ])("runs the listeners of an event: $title", (listening) => {
    expect(
      runComponents("microtasks.tsx", [
        { kind: "mount", name: listening.name },
        { kind: "fire", event: "click button 2" },
        { kind: "view" },
      ]),
    ).toEqual([listening.view]);
  });

  it.each([
    {
      title: "renders between them",
      name: "Focused",
      event: "focus button 1",
      view: "<button><b>on</b><i>document-on</i></button>",
    },
    {
      title: "renders after all of them for a focus that code moves",
      name: "FocusedByCode",
      event: "click button 2",
      view: "<p><button></button><button><b>on</b><i>after-off</i></button></p>",
    },
    {
      title: "reports an error before the promise callbacks",
      name: "Throwing",
      event: "click button 1",
      view: "<button><i>first error promise promise-of-error second </i></button>",
    },
  ])("runs the listeners of an event in a file that names focus: $title", (listening) => {
    expect(
      runComponents("microtasks-focus.tsx", [
        { kind: "mount", name: listening.name },
        { kind: "fire", event: listening.event },
        { kind: "view" },
      ]),
    ).toEqual([listening.view]);
  });

  it("finds a microtask that throws before the next listener", () => {
    const outcome = checkComponents("microtask-throws.tsx", [
      { kind: "mount", name: "Form" },
      { kind: "fire", event: "click button 1" },
    ]);
    expect(outcome.thrown).toEqual(["click button 1 throws: Error: checked before saving"]);
    expect(outcome.verdict).toBeUndefined();
  });

  it.each(["microtasks.tsx", "microtasks-focus.tsx"])(
    "runs the microtasks of %s between listeners in each state",
    (file) => {
      const outcome = checkComponents(
        file,
        [],
        file === "microtasks.tsx" ? [["export function Transition", "function Transition"]] : [],
      );
      expect(outcome.stop).toBeUndefined();
      expect(outcome.verdict).toBe(PASSING);
    },
  );

  it.each([
    {
      title: "presses and releases the mouse first, and renders between them",
      name: "Pressed",
      view: "<button><b>up</b><i>pointerdown-0-1-down mousedown-0-1-down pointerup-0-0-down mouseup-0-0-up click-0-0-up </i></button>",
    },
    {
      title: "gives the pointer that pressed",
      name: "Pointer",
      view: "<button><i>1-mouse-true 1-mouse-true </i></button>",
    },
    {
      title: "fires no mousedown or mouseup after a prevented pointerdown",
      name: "Prevented",
      view: "<button><i>pointerdown pointerup click </i></button>",
    },
    {
      title: "fires no mousedown, mouseup or click at an element that the press disables",
      name: "Disabled",
      view: "<section><button></button><i>pointerdown pointerup </i></section>",
    },
    {
      title: "ends once the press removes the element and nothing else hears it",
      name: "Closed",
      view: "<p><i>closed</i></p>",
    },
  ])("a click in a file that names a mouse event $title", (pressing) => {
    expect(
      runComponents("mouse.tsx", [
        { kind: "mount", name: pressing.name },
        {
          kind: "fire",
          event: `click button ${["Closed", "Disabled"].includes(pressing.name) ? 2 : 1}`,
        },
        { kind: "view" },
      ]),
    ).toEqual([pressing.view]);
  });

  it.each([
    { title: "removes", name: "Removed", text: "mousedown focus-section " },
    { title: "disables", name: "Disabled", text: "pointerdown focus-section " },
  ])("moves the focus to an ancestor of an element that the press $title", (pressing) => {
    const lines = runComponents("mouse-focus.tsx", [
      { kind: "mount", name: pressing.name },
      { kind: "fire", event: "click button 2" },
      { kind: "view" },
    ]);
    expect(lines.map((line) => /<i>(.*)<\/i>/.exec(line)?.[1])).toEqual([pressing.text]);
  });

  it("leaves the focus where a prevented pointerdown hides mousedown", () => {
    expect(
      runComponents("mouse-focus.tsx", [
        { kind: "mount", name: "Prevented" },
        { kind: "fire", event: "click button 1" },
        { kind: "view" },
      ]),
    ).toEqual(["<button><i>pointerdown </i></button>"]);
  });

  it.each([
    { file: "mouse.tsx", removing: "Closed" },
    { file: "mouse-focus.tsx", removing: "Removed" },
  ])("presses the mouse in each state of $file", (pressing) => {
    const outcome = checkComponents(
      pressing.file,
      [],
      [[`export function ${pressing.removing}`, `function ${pressing.removing}`]],
    );
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each(["onMouseUp", "onMouseUpCapture"])(
    "stops where a press removes the element and %s of another would hear the release",
    (handler) => {
      const outcome = checkComponents("mouse-removed.tsx", [], [["onMouseUp", handler]]);
      expect(outcome.stop).toBe(
        "tla-ts can't run the browser's DocumentOrShadowRoot.elementFromPoint, which its DOM model leaves out",
      );
    },
  );

  it("goes on after a press that removes the element where nothing else hears the release", () => {
    const outcome = checkComponents(
      "mouse.tsx",
      [],
      ["Pressed", "Pointer", "Prevented", "Disabled"].map((name) => [
        `export function ${name}`,
        `function ${name}`,
      ]),
    );
    expect(outcome.stop).toBe(SCHEDULER_CLOCK);
  });

  it("finds a listener of the window that throws", () => {
    const outcome = checkComponents("window-throws.tsx", [
      { kind: "mount", name: "Menu" },
      { kind: "fire", event: "click button 1" },
    ]);
    expect(outcome.node).toEqual(["click button 1 throws: Error: the window was clicked"]);
    expect(outcome.thrown).toEqual(["click button 1 throws: Error: the window was clicked"]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("names the handlers of an element in a file that needs none of React's types", () => {
    const outcome = checkComponents(
      "search.tsx",
      [
        { kind: "mount", name: "Search" },
        { kind: "fire", event: 'change input 2 "a"', holds: "neverSendsB" },
      ],
      [
        [
          'let sent = "";',
          'let sent = "";\nconst Box = (props: any) => <p>{props.text}</p>;\nconst kit = { Box };',
        ],
        ["<form", "<form onKeyDown={(event) => event.preventDefault()}"],
        ["sent = query;", "sent = query;\nJSON.stringify({ onLoad: query });"],
        ["<p>{query}</p>", "<Box text={query} onOpen={() => 1} /><kit.Box onClose={() => 1} />"],
      ],
    );
    expect(outcome.node).toEqual(['change input 2 "a": neverSendsB is true']);
    expect(outcome.notes.filter((note) => note.includes("handler"))).toEqual([
      "tla-ts calls no onKeyDown handler that Search renders: it fires only clicks, submits and changes",
    ]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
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

  const SAME_VALUE: [string, string][] = [
    ["presses += 1;", ""],
    ["(count + step) % 3", "step"],
  ];

  it("stops at clicks that set a state to the value it holds, which React keeps as updates", () => {
    const outcome = checkComponents("clicks.tsx", PRESSES, SAME_VALUE);
    expect(outcome.node).toEqual([
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
      "click button 1: fewPresses is true",
    ]);
    expect(outcome.stop).toBe(ENDLESS);
  });

  it("ends the clicks that set a state to the value it holds under a view of what the component shows", () => {
    const outcome = checkComponents("clicks.tsx", PRESSES, [
      ...SAME_VALUE,
      [
        "export const fewPresses",
        'import { TLA } from "tla";\nexport const shown = TLA.view(() => document.body.textContent);\n\nexport const fewPresses',
      ],
    ]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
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

  it.each([
    ["whose only submit button is disabled", "<button disabled>Send</button>"],
    [
      "whose only submit button is in a disabled fieldset",
      "<fieldset disabled><legend>To</legend><p><button>Send</button></p></fieldset>",
    ],
    [
      "that has a second field and no submit button",
      '<input /><button type="button">Clear</button>',
    ],
  ])("submits no form %s, as no user can", (_form, content) => {
    const outcome = checkComponents("search.tsx", SEARCH.slice(0, 2), [
      ["<p>{query}</p>", content],
    ]);
    expect(outcome.node).toEqual(['change input 2 "b": neverSendsB is true']);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    ["clicks no button in a disabled fieldset", "<fieldset disabled><legend>To</legend>", PASSING],
    [
      "clicks a button in the first legend of a disabled fieldset",
      "<fieldset disabled><legend>",
      "Error: Invariant neverSendsB is violated.",
    ],
    ["clicks a button in a fieldset", "<fieldset>", "Error: Invariant neverSendsB is violated."],
  ])("%s", (_title, opened, verdict) => {
    const closed = opened.endsWith("<legend>") ? "</legend></fieldset>" : "</fieldset>";
    const outcome = checkComponents(
      "search.tsx",
      [{ kind: "mount", name: "Search" }],
      [
        [
          "<p>{query}</p>",
          `${opened}<button type="button" onClick={() => (sent = "b")}>Send</button>${closed}`,
        ],
        ["sent = query;", ""],
      ],
    );
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(verdict);
  });

  it.each([
    [
      "clicks nothing inside a disabled button",
      '<button disabled><b className="inside">Send</b></button>',
      PASSING,
    ],
    [
      "clicks nothing inside a button in a disabled fieldset",
      '<fieldset disabled><legend>To</legend><button><i><b className="inside">Send</b></i></button></fieldset>',
      PASSING,
    ],
    [
      "clicks a disabled fieldset",
      '<fieldset disabled className="inside">To</fieldset>',
      "Error: Invariant neverSendsB is violated.",
    ],
    [
      "clicks a paragraph in a disabled fieldset",
      '<fieldset disabled><p className="inside">To</p></fieldset>',
      "Error: Invariant neverSendsB is violated.",
    ],
    [
      "clicks what is inside a button in the first legend of a disabled fieldset",
      '<fieldset disabled><legend><button><b className="inside">Send</b></button></legend></fieldset>',
      "Error: Invariant neverSendsB is violated.",
    ],
  ])("%s", (_title, content, verdict) => {
    const outcome = checkComponents(
      "search.tsx",
      [{ kind: "mount", name: "Search" }],
      [
        [
          "<p>{query}</p>",
          `<section onClick={(event) => { if ((event.target as Element).matches(".inside")) sent = "b"; }}>${content}</section>`,
        ],
        ["sent = query;", ""],
      ],
    );
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(verdict);
  });

  const TERMS: ComponentStep[] = [
    { kind: "mount", name: "Terms" },
    { kind: "fire", event: "click b 3" },
    { kind: "view" },
  ];
  const LABEL = `<label>
        <b>{log}</b>
        <input type="checkbox" />
      </label>`;

  it.each([
    ["the checkbox in a label", LABEL],
    [
      "the checkbox that gets the focus",
      LABEL.replace("<input", "<input onFocus={() => undefined}"),
    ],
    [
      "the control that htmlFor names",
      '<label htmlFor="terms"><b>{log}</b></label><button id="terms" />',
    ],
    [
      "the control that the label's click renders",
      '<label><b>{log}</b>{log !== "" && <input />}</label>',
    ],
    [
      "the first control in a label",
      '<label><b>{log}</b><input type="hidden" /><button /><input disabled /></label>',
    ],
  ])("clicks %s after a click on its text", (_control, label) => {
    const outcome = checkComponents("labels.tsx", TERMS, [[LABEL, label]]);
    expect(outcome.node.map((html) => /<b>(.*?)<\/b>/.exec(html)?.[1])).toEqual(["text, control"]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    ["a disabled control", LABEL, LABEL.replace("<input", "<input disabled")],
    [
      "the control of a label whose click is prevented",
      "<label>",
      "<label onClick={(event) => event.preventDefault()}>",
    ],
    [
      "a control where the text is in a button",
      "<b>{log}</b>",
      '<button type="button"><b>{log}</b></button>',
    ],
    [
      "a control that the label's click disables",
      '<input type="checkbox" />',
      '<input type="checkbox" disabled={log !== ""} />',
    ],
    [
      "a hidden input before a disabled control",
      '<input type="checkbox" />',
      '<input type="hidden" /><input disabled />',
    ],
    ["a control that htmlFor doesn't name", "<label>", '<label htmlFor="other">'],
  ])("doesn't click %s after a click on the label's text", (_control, given, label) => {
    const steps = TERMS.map((step) =>
      step.kind === "fire" && label.includes("<button") ? { ...step, event: "click b 4" } : step,
    );
    const outcome = checkComponents("labels.tsx", steps, [[given, label]]);
    expect(outcome.node.map((html) => /<b>(.*?)<\/b>/.exec(html)?.[1])).toEqual(["text"]);
    expect(outcome.verdict).toBe("Error: Invariant clicksControlToo is violated.");
  });

  it("submits no form that has only a checkbox, as Enter does nothing there", () => {
    const outcome = checkComponents(
      "search.tsx",
      [
        { kind: "mount", name: "Search" },
        { kind: "fire", event: "click input 2", holds: "neverSendsB" },
      ],
      [
        [
          "<input value={query} onChange={(event) => setQuery(event.target.value)} />",
          '<input type="checkbox" checked={query === "b"} onChange={() => setQuery(query === "b" ? "" : "b")} />',
        ],
      ],
    );
    expect(outcome.node).toEqual(["click input 2: neverSendsB is true"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    [
      "with an enabled submit button behind a disabled one",
      "<button disabled>Send</button><button>Save</button>",
    ],
    [
      "whose submit button is enabled once a field has text",
      "<button disabled={query === ''}>Send</button>",
    ],
    [
      "whose submit button is in the legend of a disabled fieldset",
      "<fieldset disabled><legend><button>Send</button></legend></fieldset>",
    ],
    ["with one field and no submit button", '<button type="button">Clear</button>'],
    ["with one text field, a date field and no submit button", '<input type="date" disabled />'],
    ["with two fields and a submit button", '<input /><input type="submit" />'],
  ])("submits a form %s", (_form, content) => {
    const outcome = checkComponents("search.tsx", SEARCH, [["<p>{query}</p>", content]]);
    expect(outcome.events).toEqual(["mount Search", 'change input 2 "b"', "submit form 1"]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
  });

  it("submits a form that prevents Enter in onKeyDown, a handler it never calls", () => {
    const outcome = checkComponents("search.tsx", SEARCH, [
      [
        "<form",
        '<form\n      onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}',
      ],
    ]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
  });

  it("submits a form whose submit button is outside it", () => {
    const outcome = checkComponents("search.tsx", SEARCH, [
      ["<form", '<><button form="search">Send</button><form id="search"'],
      ["</form>", "</form></>"],
      ["<p>{query}</p>", "<button disabled>Save</button>"],
    ]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
  });

  const GROUPS: ComponentStep[] = [
    { kind: "mount", name: "Controlled" },
    { kind: "mount", name: "Uncontrolled", props: { isKept: false } },
    { kind: "mount", name: "Uncontrolled", props: { isKept: true } },
  ];

  const RADIOS = GROUPS.flatMap((mount): ComponentStep[] => [
    mount,
    ...["click input 2", "click input 3", "click input 3", "click input 2"].flatMap(
      (event): ComponentStep[] => [{ kind: "fire", event }, { kind: "view" }],
    ),
  ]);

  it("picks the second radio button of a group", () => {
    const outcome = checkComponents("radios.tsx", RADIOS);
    expect(outcome.events).toEqual(["mount Controlled", "click input 3"]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe("Error: Invariant neverPicksLarge is violated.");
  });

  it("keeps one radio button of a group picked, and reports each pick once", () => {
    const outcome = checkComponents("radios.tsx", RADIOS, [
      ["export const neverPicksLarge", "const neverPicksLarge"],
    ]);
    expect(outcome.node.map((html) => /<p>(.*?)<\/p>/.exec(html)?.[1])).toEqual(
      GROUPS.flatMap(() => ["small", "large", "large", "small"]),
    );
    expect(outcome.stop).toBeUndefined();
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

  const NUMBER: [string, string] = ["<input value", '<input type="number" value'];

  it("changes a number input to a number", () => {
    const outcome = checkComponents(
      "search.tsx",
      [SEARCH[0], { kind: "fire", event: 'change input 2 "1"', holds: "neverSendsB" }, SEARCH[2]],
      [NUMBER, ['sent !== "b"', 'sent !== "1"']],
    );
    expect(outcome.node).toEqual([
      'change input 2 "1": neverSendsB is true',
      "submit form 1: neverSendsB is false",
    ]);
    expect(outcome.events).toEqual(["mount Search", 'change input 2 "1"', "submit form 1"]);
    expect(outcome.verdict).toBe("Error: Invariant neverSendsB is violated.");
  });

  it("changes a number input to no letter, which a browser's number input drops", () => {
    const outcome = checkComponents("search.tsx", SEARCH.slice(0, 1), [NUMBER]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each([
    ["", "none"],
    ['<button type="button">Clear</button><button>Send</button>', "Send"],
  ])(
    "submits a form that holds %j with the submitter %s, as the Enter key does",
    (buttons, name) => {
      const outcome = checkComponents("search.tsx", SEARCH, [
        [
          "sent = query;",
          `const { submitter } = event.nativeEvent as SubmitEvent;
        if ((submitter?.textContent ?? "none") !== "${name}") throw new Error("another submitter");`,
        ],
        ["<p>{query}</p>", `<p>{query}</p>${buttons}`],
      ]);
      expect(outcome.node).toEqual([
        'change input 2 "b": neverSendsB is true',
        "submit form 1: neverSendsB is true",
      ]);
      expect(outcome.stop).toBeUndefined();
      expect(outcome.thrown).toEqual([]);
      expect(outcome.verdict).toBe(PASSING);
    },
  );

  // React calls no onChange for a hidden or an image input: https://github.com/facebook/react/blob/v19.3.1/packages/react-dom-bindings/src/events/isTextInputElement.js
  const ON_INPUT: [string, string] = [
    "onChange={(event) => setQuery(event.target.value)}",
    "onInput={(event) => setQuery(event.currentTarget.value)}",
  ];

  it("fires no event at a hidden input, which no user can change", () => {
    const outcome = checkComponents("search.tsx", SEARCH.slice(0, 1), [
      ["<input value", '<input type="hidden" value'],
      ON_INPUT,
    ]);
    expect(outcome.events).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("changes no image input, which a user can only click", () => {
    const outcome = checkComponents("search.tsx", SEARCH.slice(0, 1), [
      ["<input value", '<input type="image" value'],
      ON_INPUT,
    ]);
    expect(outcome.events).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it.each(["color", "date", "range"])(
    "stops at an input of type %s, whose values tla-ts doesn't list",
    (type) => {
      const outcome = checkComponents("search.tsx", SEARCH.slice(0, 1), [
        ["<input value", `<input type="${type}" value`],
      ]);
      expect(outcome.stop).toBe(
        `tla-ts can't choose the values a user enters in an input of type ${type}`,
      );
      expect(outcome.verdict).toBeUndefined();
    },
  );

  const NAVIGATIONS: ComponentStep[] = [
    { kind: "mount", name: "Nav" },
    { kind: "fire", event: "click a 2", holds: "fewNavigations" },
    { kind: "fire", event: "click a 2", holds: "fewNavigations" },
  ];

  it("clicks a link whose handler prevents its navigation", () => {
    const outcome = checkComponents("links.tsx", NAVIGATIONS);
    expect(outcome.node).toEqual([
      "click a 2: fewNavigations is true",
      "click a 2: fewNavigations is false",
    ]);
    expect(outcome.events).toEqual(["mount Nav", "click a 2", "click a 2"]);
    expect(outcome.verdict).toBe("Error: Invariant fewNavigations is violated.");
  });

  it("clicks what a link holds", () => {
    const outcome = checkComponents(
      "links.tsx",
      [NAVIGATIONS[0], { kind: "fire", event: "click span 3", holds: "fewNavigations" }],
      [["      about\n", "      <span onClick={() => (navigations += 1)}>about</span>\n"]],
    );
    expect(outcome.node).toEqual(["click span 3: fewNavigations is false"]);
    expect(outcome.events).toEqual(["mount Nav", "click span 3"]);
    expect(outcome.verdict).toBe("Error: Invariant fewNavigations is violated.");
  });

  const UNPREVENTED: [string, string] = ["event.preventDefault();", ""];

  it.each<[string, string, [string, string][]]>([
    ["a link", "click a 2", []],
    ["what a link holds", "click span 3", [["      about\n", "      <span>about</span>\n"]]],
    ["a link to the page itself", "click a 2", [['href="/about"', 'href=""']]],
  ])(
    "checks the state a click on %s leaves, which navigates, and fires no event after it",
    (_name, event, replaced) => {
      const outcome = checkComponents(
        "links.tsx",
        [NAVIGATIONS[0], { kind: "fire", event, holds: "fewNavigations" }],
        [UNPREVENTED, ...replaced],
      );
      expect(outcome.node).toEqual([`${event}: fewNavigations is true`]);
      expect(outcome.verdict).toBe(PASSING);
    },
  );

  it("checks the invariants in the state a click on a link leaves", () => {
    const outcome = checkComponents("links.tsx", NAVIGATIONS.slice(0, 2), [
      UNPREVENTED,
      ["navigations < 2", "navigations < 1"],
    ]);
    expect(outcome.events).toEqual(["mount Nav", "click a 2"]);
    expect(outcome.verdict).toBe("Error: Invariant fewNavigations is violated.");
  });

  it("fires events after a click on a link to a fragment, which keeps the page", () => {
    const outcome = checkComponents("links.tsx", NAVIGATIONS, [
      UNPREVENTED,
      ['href="/about"', 'href="#about"'],
    ]);
    expect(outcome.events).toEqual(["mount Nav", "click a 2", "click a 2"]);
    expect(outcome.verdict).toBe("Error: Invariant fewNavigations is violated.");
  });

  it.each<[string, string, string, [string, string][]]>([
    [
      "opens another page",
      "click a 2",
      "/about",
      [['href="/about"', 'href="/about" target="_blank"']],
    ],
    ["downloads", "click a 2", "/about", [['href="/about"', 'href="/about" download']]],
    [
      "runs a script",
      "click a 2",
      "javascript:throw new Error('React has blocked a javascript: URL as a security precaution.')",
      [['href="/about"', 'href="javascript:void 0"']],
    ],
    ["opens a mail", "click a 2", "mailto:a@b.c", [['href="/about"', 'href="mailto:a@b.c"']]],
    [
      "may name the page and a fragment",
      "click a 2",
      "/about#team",
      [['href="/about"', 'href="/about#team"']],
    ],
    [
      "a base element resolves",
      "click a 2",
      "/about",
      [["<nav>", '<nav>\n    <base href="/docs/" />']],
    ],
    [
      "holds a button",
      "click button 3",
      "/about",
      [["      about\n", "      <button>about</button>\n"]],
    ],
    [
      "moves to a fragment the window listens for",
      "click a 2",
      "#about",
      [
        ['href="/about"', 'href="#about"'],
        [
          "let navigations = 0;",
          'let navigations = 0;\nwindow.addEventListener("hashchange", () => {});',
        ],
      ],
    ],
  ])("stops at a click on a link that %s", (_name, event, href, replaced) => {
    const outcome = checkComponents(
      "links.tsx",
      [NAVIGATIONS[0], { kind: "fire", event, holds: "fewNavigations" }],
      [UNPREVENTED, ...replaced],
    );
    expect(outcome.node).toEqual([`${event}: fewNavigations is true`]);
    expect(outcome.stop).toBe(
      `tla-ts can't tell whether a click on a link to ${href} unloads the page`,
    );
    expect(outcome.verdict).toBeUndefined();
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

  const CRASH = "TypeError: Cannot read properties of undefined (reading 'toUpperCase')";

  it("rejects a render error that React reports after a click's handler awaits", () => {
    const outcome = checkComponents(
      "crash.tsx",
      [
        { kind: "mount", name: "List" },
        { kind: "fire", event: "click button 1" },
        { kind: "settle", event: "click button 1" },
      ],
      [["export const empty = () => clear();", ""]],
    );
    expect(outcome.node).toEqual([`click button 1 throws: ${CRASH}`]);
    expect(outcome.thrown).toEqual([`click button 1 throws: ${CRASH}`]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("rejects a render error that React reports after an action sets a state", () => {
    const outcome = checkComponents(
      "crash.tsx",
      [
        { kind: "mount", name: "List" },
        { kind: "call", name: "empty", args: [] },
        { kind: "settle", event: "empty" },
      ],
      [
        ["await Promise.resolve();", "return;"],
        [
          "export const empty = () => clear();",
          "let calls = 0;\nexport const empty = () => {\n  calls += 1;\n  clear();\n};\nexport const fewCalls = () => calls < 1;",
        ],
      ],
    );
    expect(outcome.node).toEqual([`empty throws: ${CRASH}`]);
    expect(outcome.thrown).toEqual([
      expect.stringContaining(`empty throws: ${CRASH} (arguments <<>>, at `),
    ]);
    expect(outcome.verdict).toBeUndefined();
  });

  const EMPTIED: ComponentStep[] = [
    { kind: "mount", name: "List" },
    { kind: "call", name: "empty", args: [] },
    { kind: "settle", event: "empty" },
  ];

  it("calls an exported function as a step of a mounted component where the module has no state of its own", () => {
    const outcome = checkComponents("crash.tsx", EMPTIED, [
      ["await Promise.resolve();", "return;"],
    ]);
    expect(outcome.node).toEqual([`empty throws: ${CRASH}`]);
    expect(outcome.thrown).toEqual([
      expect.stringContaining(`empty throws: ${CRASH} (arguments <<>>, at `),
    ]);
    expect(outcome.events).toEqual(["mount List"]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("names that function where the states its calls reach never end", () => {
    const outcome = checkComponents("crash.tsx", EMPTIED, [
      ["await Promise.resolve();", "return;"],
      ["items[0].toUpperCase()", "items.length"],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBe(
      ENDLESS.replace("within 10 events", "within 10 events, counting calls of empty"),
    );
    expect(outcome.verdict).toBeUndefined();
  });

  it("passes that function under a view where the component renders what it sets", () => {
    const outcome = checkComponents("crash.tsx", EMPTIED, [
      ["await Promise.resolve();", "return;"],
      ["items[0].toUpperCase()", "items.length"],
      [
        "export const empty",
        'import { TLA } from "tla";\nexport const shown = TLA.view(() => document.body.textContent);\n\nexport const empty',
      ],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const HELD: [string, string] = [
    "export const empty = () => clear();",
    "const held = [{ size: 0 }];\n\nexport const empty = (item: { size: number }) => {\n  if (held.includes(item)) clear();\n};",
  ];

  it("calls an exported function on a mounted component with a value that its array holds", () => {
    const outcome = checkComponents(
      "crash.tsx",
      [],
      [["await Promise.resolve();", "return;"], HELD],
    );
    expect(outcome.thrown).toEqual([expect.stringContaining(`empty throws: ${CRASH}`)]);
    expect(outcome.events).toEqual(["mount List"]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("names that function once where its states never end", () => {
    const outcome = checkComponents(
      "crash.tsx",
      [],
      [["await Promise.resolve();", "return;"], ["items[0].toUpperCase()", "items.length"], HELD],
    );
    expect(outcome.stop).toBe(
      ENDLESS.replace("within 10 events", "within 10 events, counting calls of empty"),
    );
    expect(outcome.verdict).toBeUndefined();
  });
});
