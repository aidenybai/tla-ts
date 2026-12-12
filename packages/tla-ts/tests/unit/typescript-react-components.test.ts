import { describe, expect, it } from "vite-plus/test";
import { checkComponents, COUNTER, PASSING, type ComponentStep } from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
  it("renders a component whose state a hook keeps", () => {
    expect(checkComponents("counter.tsx", COUNTER)).toEqual({
      node: [],
      notes: [
        "tla-ts renders Counter as a React component with react-dom/server's renderToString, for each props value of { start: 0 | 1; }, then mounts each that renders with react-dom/client and fires each click, change and submit a user can make on it",
      ],
      thrown: [],
      events: [],
      verdict: PASSING,
    });
  });

  it("renders a component's checked call in the step engine as JS.tla renders it", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [], "production", "differential");
    expect({ difference: outcome.difference, verdict: outcome.verdict }).toEqual({
      difference: undefined,
      verdict: PASSING,
    });
  });

  it("rejects a component that reads the state a hook leaves unset", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [
      ["useState(() => ({ value: start }))", "useState<{ value: number }>()"],
    ]);
    const thrown =
      "Counter throws: TypeError: Cannot read properties of undefined (reading 'value')";
    expect(outcome.node).toEqual([thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const FRAMED = (operator: string): [string, string][] => [
    [
      "useState(() => ({ value: start }))",
      `useState(() => (window.top ${operator} window.self ? undefined : { value: start }))`,
    ],
  ];

  it("renders a component that reads whether its window is the top one, as a browser's top-level window is", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, FRAMED("!=="));
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects a component that reads a field of undefined where its window is the top one", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, FRAMED("==="));
    const thrown =
      "Counter throws: TypeError: Cannot read properties of undefined (reading 'value')";
    expect(outcome.node).toEqual([thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const GREETING = ["ada", "lin", "max"].map((id): ComponentStep => ({
    kind: "render",
    name: "Greeting",
    props: { id },
  }));

  it("rejects a component whose render reads a field of undefined", () => {
    const outcome = checkComponents("greeting.tsx", GREETING);
    const thrown =
      "Greeting throws: TypeError: Cannot read properties of undefined (reading 'first')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("accepts the component once its render guards the read", () => {
    const outcome = checkComponents("greeting.tsx", GREETING, [
      ["people[id].first", 'people[id]?.first ?? "you"'],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const DEFAULT_GREETING: [string, string][] = [
    ["export const Greeting", "const Greeting"],
    ["</p>;", "</p>;\nexport default Greeting;"],
  ];
  const GREETING_DEFAULT = ["ada", "lin", "max"].map((id): ComponentStep => ({
    kind: "render",
    name: "default",
    props: { id },
  }));

  it("rejects a component that a module exports by default under its own name", () => {
    const outcome = checkComponents("greeting.tsx", GREETING_DEFAULT, DEFAULT_GREETING);
    const error = "TypeError: Cannot read properties of undefined (reading 'first')";
    expect(outcome.node).toEqual([`default throws: ${error}`]);
    expect(outcome.thrown).toEqual([`Greeting throws: ${error}`]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("accepts that component once its render guards the read", () => {
    const outcome = checkComponents("greeting.tsx", GREETING_DEFAULT, [
      ...DEFAULT_GREETING,
      ["people[id].first", 'people[id]?.first ?? "you"'],
    ]);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const GATE = ["open", "closed"].map((mode): ComponentStep => ({
    kind: "render",
    name: "Gate",
    props: { mode },
  }));

  it("notes an error that a component throws on purpose", () => {
    const outcome = checkComponents("gate.tsx", GATE);
    expect(outcome.node).toEqual(["Gate throws: Error: the gate is closed"]);
    expect(outcome.thrown).toEqual(["Gate throws (not a violation): the gate is closed"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects the component where the engine throws in its place", () => {
    const outcome = checkComponents("gate.tsx", GATE, [
      ['throw new Error("the gate is closed")', "(mode as unknown as { close(): void }).close()"],
    ]);
    const thrown = "Gate throws: TypeError: mode.close is not a function";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const BUTTON = [{}, { disabled: false }, { disabled: true }].flatMap((disabled) =>
    ["save", "send"].map((label): ComponentStep => ({
      kind: "render",
      name: "Button",
      props: { ...disabled, label },
    })),
  );

  it("renders a component whose props React's own types declare", () => {
    expect(checkComponents("button.tsx", BUTTON)).toEqual({
      node: [],
      notes: [
        `tla-ts renders Button as a React component with react-dom/server's renderToString, for each props value of Pick<DetailedHTMLProps<ButtonHTMLAttributes<HTMLButtonElement>, HTMLButtonElement>, "disabled"> & { label: "save" | "send"; }, then mounts each that renders with react-dom/client and fires each click, change and submit a user can make on it`,
      ],
      thrown: [],
      events: [],
      verdict: PASSING,
    });
  });

  it("rejects the component where its render reads a field of a prop that React's types leave optional", () => {
    const outcome = checkComponents("button.tsx", BUTTON, [
      ['disabled === true ? "off" : label', "(disabled as boolean).toString()"],
    ]);
    const thrown =
      "Button throws: TypeError: Cannot read properties of undefined (reading 'toString')";
    expect(outcome.node).toEqual([thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const BADGE: ComponentStep[] = [
    { kind: "render", name: "Badge" },
    ...[0, 1, 2].map((count): ComponentStep => ({ kind: "call", name: "plural", args: [count] })),
  ];

  it("calls a function that isn't a component as before", () => {
    expect(checkComponents("badge.tsx", BADGE)).toEqual({
      node: [],
      notes: [
        "tla-ts renders Badge as a React component with react-dom/server's renderToString, with no props, then mounts each that renders with react-dom/client and fires each click, change and submit a user can make on it",
      ],
      thrown: [],
      events: [],
      verdict: PASSING,
    });
  });

  it("rejects the function where a call of it throws", () => {
    const outcome = checkComponents("badge.tsx", BADGE, [
      ['["none", "one", "many"]', '["none", "one"]'],
    ]);
    const thrown =
      "plural throws: TypeError: Cannot read properties of undefined (reading 'toUpperCase')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("stops at the performance API that React DOM's development build reads", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [], "development");
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBe("tla-ts can't run the host's performance, which JS.tla leaves out");
  });

  it("renders a component whose read prop it samples, and names the sample", () => {
    const outcome = checkComponents("tags.tsx", [], [['start?: "one" | "two"', "start?: string"]]);
    expect(outcome.notes).toContain(
      'tla-ts renders Tags with its prop start only from ({Undefined}) \\cup ({"", "a", "b"}), a sample of the values of string | undefined',
    );
    expect(outcome.verdict).toBe(PASSING);
  });

  it("renders no component whose required prop takes values it can't list", () => {
    const outcome = checkComponents(
      "tags.tsx",
      [],
      [['start?: "one" | "two"', "start: Promise<string>"]],
    );
    expect(outcome.notes).toContain(
      "tla-ts renders no Tags: its prop start is Promise<string>, whose values tla-ts can't list",
    );
  });

  const getRenderNote = (name: string, props: string) =>
    `tla-ts renders ${name} as a React component with react-dom/server's renderToString, for each props value of ${props}, then mounts each that renders with react-dom/client and fires each click, change and submit a user can make on it`;
  const getClassNameNote = (name: string) =>
    `tla-ts renders ${name} with its prop className only from ({Undefined}) \\cup ({"", "a", "b"}), a sample of the values of string | undefined`;
  const SPINNER_NOTES = [
    getRenderNote("Spinner", "SVGProps<SVGSVGElement>"),
    getClassNameNote("Spinner"),
    "tla-ts renders Spinner without the 487 optional props it doesn't read by name",
  ];
  const TEXTAREA_NOTES = [
    getRenderNote(
      "Textarea",
      "DetailedHTMLProps<TextareaHTMLAttributes<HTMLTextAreaElement>, HTMLTextAreaElement>",
    ),
    getClassNameNote("Textarea"),
    "tla-ts renders Textarea without the 293 optional props it doesn't read by name",
  ];
  const DIRECTION_NOTES = [
    getRenderNote(
      "DirectionProvider",
      "{ dir: Direction; children?: ReactNode; } & { direction?: Direction | undefined; }",
    ),
    "tla-ts renders DirectionProvider without its prop children: its prop children is ReactNode, whose values tla-ts can't list",
  ];
  const ASPECT_RATIO_NOTES = [
    getRenderNote(
      "AspectRatio",
      "ClassAttributes<HTMLDivElement> & HTMLAttributes<HTMLDivElement> & { ratio?: number | undefined; }",
    ),
    "tla-ts renders AspectRatio without the 281 optional props it doesn't read by name",
  ];

  const SPINNER = [undefined, "", "a", "b"].map((className): ComponentStep => ({
    kind: "render",
    name: "Spinner",
    props: className === undefined ? {} : { className },
  }));

  it("renders a component that passes the props of an svg on, with its className sampled", () => {
    const outcome = checkComponents("spinner.tsx", SPINNER);
    expect(outcome.node).toEqual([]);
    expect(outcome.notes).toEqual(SPINNER_NOTES);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects that component where it reads a className it doesn't get", () => {
    const outcome = checkComponents("spinner.tsx", SPINNER, [
      ['cn("size-4 animate-spin", className)', "className!.trim()"],
    ]);
    const thrown =
      "Spinner throws: TypeError: Cannot read properties of undefined (reading 'trim')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const TEXTAREA = [undefined, "", "a", "b"].map((className): ComponentStep => ({
    kind: "render",
    name: "Textarea",
    props: className === undefined ? {} : { className },
  }));

  it("renders a component that passes its ref on, without the ref", () => {
    const outcome = checkComponents("textarea.tsx", TEXTAREA);
    expect(outcome.node).toEqual([]);
    expect(outcome.notes).toEqual(TEXTAREA_NOTES);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects that component where its change handler throws on what a user types", () => {
    const typed: ComponentStep[] = [
      { kind: "mount", name: "Textarea", props: {} },
      { kind: "fire", event: 'change textarea 1 "b"' },
    ];
    const outcome = checkComponents("textarea.tsx", typed, [
      [
        "{...props} />",
        '{...props} onChange={(event) => { if (event.target.value === "b") throw new Error("typed b"); }} />',
      ],
    ]);
    const thrown = 'change textarea 1 "b" throws: Error: typed b';
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("rejects that component where it reads a prop by name that it may not get", () => {
    const steps = [undefined, -3, -2, -1, 0, 1, 2, 3].flatMap((rows) =>
      [undefined, "", "a", "b"].map((className): ComponentStep => ({
        kind: "render",
        name: "Textarea",
        props: {
          ...(className === undefined ? {} : { className }),
          ...(rows === undefined ? {} : { rows }),
        },
      })),
    );
    const outcome = checkComponents("textarea.tsx", steps, [
      ["{...props} />", "{...props} rows={props.rows!.valueOf()} />"],
    ]);
    const thrown =
      "Textarea throws: TypeError: Cannot read properties of undefined (reading 'valueOf')";
    expect(outcome.node).toEqual([thrown, thrown, thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const DIRECTION = ["ltr", "rtl"].flatMap((written) =>
    [undefined, "ltr", "rtl"].map((direction): ComponentStep => ({
      kind: "render",
      name: "DirectionProvider",
      props: direction === undefined ? { dir: written } : { dir: written, direction },
    })),
  );

  it("renders a component without the children it can't list", () => {
    const outcome = checkComponents("direction.tsx", DIRECTION);
    expect(outcome.node).toEqual([]);
    expect(outcome.notes).toEqual(DIRECTION_NOTES);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects that component where it drops the dir it gets", () => {
    const outcome = checkComponents("direction.tsx", DIRECTION, [
      ["direction ?? dir", "direction!"],
    ]);
    const thrown =
      "DirectionProvider throws: TypeError: Cannot read properties of undefined (reading 'toLowerCase')";
    expect(outcome.node).toEqual([thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const ASPECT_RATIO: ComponentStep[] = [{ kind: "render", name: "AspectRatio", props: {} }];

  it("renders a component that reads none of its props, without them", () => {
    const outcome = checkComponents("aspect-ratio.tsx", ASPECT_RATIO);
    expect(outcome.node).toEqual([]);
    expect(outcome.notes).toEqual(ASPECT_RATIO_NOTES);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects that component where it needs a ratio that it passes on unread", () => {
    const outcome = checkComponents("aspect-ratio.tsx", ASPECT_RATIO, [
      ["ratio = 1,", "ratio,"],
      ["100 / ratio", "100 / ratio!.valueOf()"],
    ]);
    const thrown =
      "AspectRatio throws: TypeError: Cannot read properties of undefined (reading 'valueOf')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const ALERT_NOTES = [
    getRenderNote(
      "Alert",
      'ClassAttributes<HTMLDivElement> & HTMLAttributes<HTMLDivElement> & { variant?: "default" | "destructive" | null | undefined; }',
    ),
    getClassNameNote("Alert"),
    "tla-ts renders Alert without the 279 optional props it doesn't read by name",
    ...["AlertTitle", "AlertDescription"].flatMap((name) => [
      getRenderNote(name, "DetailedHTMLProps<HTMLAttributes<HTMLDivElement>, HTMLDivElement>"),
      getClassNameNote(name),
      `tla-ts renders ${name} without the 279 optional props it doesn't read by name`,
    ]),
  ];
  const ALERT = [
    ...["Alert", "AlertTitle", "AlertDescription"].flatMap((name) =>
      [undefined, "", "a", "b"].map((className): ComponentStep => ({
        kind: "render",
        name,
        props: className === undefined ? {} : { className },
      })),
    ),
    ...["default", "destructive", null].map((variant): ComponentStep => ({
      kind: "render",
      name: "Alert",
      props: { variant },
    })),
  ];

  it("renders each of a file's components whose props it samples", () => {
    const outcome = checkComponents("alert.tsx", ALERT);
    expect(outcome.node).toEqual([]);
    expect(outcome.notes).toEqual(ALERT_NOTES);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects the second of those components where it reads a className it doesn't get", () => {
    const outcome = checkComponents("alert.tsx", ALERT, [
      ['cn("col-start-2 font-medium", className)', "className!.trim()"],
    ]);
    const thrown =
      "AlertTitle throws: TypeError: Cannot read properties of undefined (reading 'trim')";
    expect(outcome.node).toEqual([thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });

  const MARK = ["red", "blue"].flatMap((tone) =>
    [{ tone }, { key: "a", tone }].map((props): ComponentStep => ({
      kind: "render",
      name: "Mark",
      props,
    })),
  );

  it("renders a component whose props type declares React's key", () => {
    const outcome = checkComponents("mark.tsx", MARK);
    expect(outcome.node).toEqual([]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  it("rejects a component that reads the key React keeps from it", () => {
    const outcome = checkComponents("mark.tsx", MARK, [
      ["useState(props.tone)", "useState(props.key!.length)"],
    ]);
    const thrown = "Mark throws: TypeError: Cannot read properties of undefined (reading 'length')";
    expect(outcome.node).toEqual([thrown, thrown, thrown, thrown]);
    expect(outcome.thrown).toEqual([thrown]);
    expect(outcome.verdict).toBeUndefined();
  });
});
