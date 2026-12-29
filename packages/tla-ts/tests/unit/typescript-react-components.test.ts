import { describe, expect, it } from "vite-plus/test";
import { checkComponents, COUNTER, PASSING, type ComponentStep } from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
  it("renders a component whose state a hook keeps", () => {
    expect(checkComponents("counter.tsx", COUNTER)).toEqual({
      node: [],
      notes: [
        'tla-ts renders Counter as a React component with react-dom/server\'s renderToString, for each props value of { start: 0 | 1; }, then mounts each that renders with react-dom/client and fires each click and submit a user can make on it and each change of a select to one of its options, of a number input to one of "", "0", "1" and of another text field to one of "", "a", "b", except after a click on a link that leaves the page, which tla-ts doesn\'t follow',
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

  it.each([
    ["no state", ""],
    ["state that it reads", "let opened = 0;\nexport const open = () => {\n  opened = 1;\n};\n"],
  ])("passes a component that renders false in a module with %s", (_kind, state) => {
    const outcome = checkComponents(
      "gate.tsx",
      [{ kind: "render", name: "Gate" }],
      [
        ["export const Gate", `${state}export const Gate`],
        ['{ mode }: { mode: "open" | "closed" }', ""],
        [
          'if (mode === "closed") throw new Error("the gate is closed");',
          `const isOpen = ${state === "" ? '"".length' : "opened"} > 1;`,
        ],
        ["return <p>{mode}</p>", "return isOpen && <p>open</p>"],
      ],
    );
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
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
        `tla-ts renders Button as a React component with react-dom/server's renderToString, for each props value of Pick<DetailedHTMLProps<ButtonHTMLAttributes<HTMLButtonElement>, HTMLButtonElement>, "disabled"> & { label: "save" | "send"; }, then mounts each that renders with react-dom/client and fires each click and submit a user can make on it and each change of a select to one of its options, of a number input to one of "", "0", "1" and of another text field to one of "", "a", "b", except after a click on a link that leaves the page, which tla-ts doesn't follow`,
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
        'tla-ts renders Badge as a React component with react-dom/server\'s renderToString, with no props, then mounts each that renders with react-dom/client and fires each click and submit a user can make on it and each change of a select to one of its options, of a number input to one of "", "0", "1" and of another text field to one of "", "a", "b", except after a click on a link that leaves the page, which tla-ts doesn\'t follow',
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

  it("checks a component with React's development build where the program replaces performance", () => {
    const outcome = checkComponents(
      "counter.tsx",
      COUNTER,
      [["import {", 'import "./frozen-clock.ts";\nimport {']],
      "development",
    );
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBeUndefined();
    expect(outcome.verdict).toBe(PASSING);
  });

  const BUILD_NOTE = `tla-ts ran React's development build, because NODE_ENV isn't "production". That build times each render with performance, and React's production build doesn't. Set NODE_ENV=production to check with the production build.`;

  it("stops at the performance API that React DOM's development build reads", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [], "development");
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBe("tla-ts can't run the host's performance, which JS.tla leaves out");
    expect(outcome.notes.at(-1)).toBe(BUILD_NOTE);
  });

  it("names no other build where React's production build stops", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [
      ["count.value}<", 'String(document.querySelector("video > a"))}<'],
    ]);
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's ParentNode.querySelector, which its DOM model leaves out",
    );
    expect(outcome.notes).not.toContain(BUILD_NOTE);
  });

  it("names no other build where React's development build stops at something else", () => {
    const outcome = checkComponents(
      "counter.tsx",
      COUNTER,
      [
        ["import {", 'import "./frozen-clock.ts";\nimport {'],
        ["count.value}<", 'String(document.querySelector("video > a"))}<'],
      ],
      "development",
    );
    expect(outcome.stop).toBe(
      "tla-ts can't run the browser's ParentNode.querySelector, which its DOM model leaves out",
    );
    expect(outcome.notes).not.toContain(BUILD_NOTE);
  });
});
