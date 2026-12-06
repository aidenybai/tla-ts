import ts from "@typescript/typescript6";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  DOM_MODEL,
  DOM_MODULE,
  DRIVER,
  DRIVER_CODE,
  DRIVER_IMPORT,
} from "../../src/typescript/spec/react";
import { DIST_CLI } from "./cli-harness";
import { runStepsInNode } from "./node-steps";

const FIXTURES = join(import.meta.dirname, "../fixtures/typescript/react");

const checkInTlaTs = (file: string, nodeEnv: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-fixtures-"));
  try {
    cpSync(FIXTURES, directory, { recursive: true });
    symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
    const run = spawnSync(process.execPath, [DIST_CLI, join(directory, file)], {
      encoding: "utf8",
      env: { ...process.env, NODE_ENV: nodeEnv },
    });
    const output = run.stdout + run.stderr;
    return {
      verdict:
        /^(Model checking completed\. No error has been found\.|Error: Invariant \w+ is violated\.)$/m.exec(
          output,
        )?.[1],
      states: [...output.matchAll(/^State \d+:/gm)].length,
    };
  } finally {
    rmSync(directory, { recursive: true });
  }
};

describe.each(["production", "development"])(
  "checks real React's %s build as Node runs it",
  (nodeEnv) => {
    it("agrees with Node", () => {
      expect(
        runStepsInNode(join(FIXTURES, "counter.mjs"), ["click", "click", "click"], {
          NODE_ENV: nodeEnv,
        }),
      ).toEqual(Array.from({ length: 4 }, () => ({ showsPresses: true })));
      expect(checkInTlaTs("counter.mjs", nodeEnv)).toEqual({
        verdict: "Model checking completed. No error has been found.",
        states: 0,
      });
    });

    it("rejects a counter whose effect is stale", () => {
      expect(
        runStepsInNode(join(FIXTURES, "stale-effect.mjs"), ["click"], { NODE_ENV: nodeEnv }),
      ).toEqual([{ showsPresses: true }, { showsPresses: false }]);
      expect(checkInTlaTs("stale-effect.mjs", nodeEnv)).toEqual({
        verdict: "Error: Invariant showsPresses is violated.",
        states: 2,
      });
    });
  },
);

describe("renders and clicks a counter with React DOM's production client as Node runs it", () => {
  const CLIENT = join(FIXTURES, "client");

  const runClient = (after: string) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-client-"));
    try {
      symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
      copyFileSync(join(CLIENT, "dom.ts"), join(directory, "dom.ts"));
      copyFileSync(join(CLIENT, "tsconfig.json"), join(directory, "tsconfig.json"));
      const source = readFileSync(join(CLIENT, "counter.tsx"), "utf8").replace(
        'after !== "1"',
        `after !== "${after}"`,
      );
      writeFileSync(join(directory, "counter.tsx"), source);
      const environment = { ...process.env, NODE_ENV: "production" };
      // Node runs TypeScript's react-jsx emit of the counter.
      const node = spawnSync(process.execPath, ["--input-type=module"], {
        cwd: directory,
        encoding: "utf8",
        env: environment,
        input: ts.transpileModule(source, {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
          },
        }).outputText,
      });
      const cli = spawnSync(process.execPath, [DIST_CLI, join(directory, "counter.tsx")], {
        encoding: "utf8",
        env: environment,
      });
      return { node: node.stdout + node.stderr, cli: cli.stdout + cli.stderr };
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  it("agrees with Node", () => {
    const outputs = runClient("1");
    expect(outputs.node).toBe("0 1\n");
    expect(outputs.cli).toContain("Model checking completed. No error has been found.");
  });

  it("rejects another text after the click", () => {
    const outputs = runClient("2");
    expect(outputs.node).toContain("Error: rendered 0 then 1");
    expect(outputs.cli).toContain("Error: rendered 0 then 1");
  });
});

type ComponentStep =
  | { kind: "render"; name: string; props?: Record<string, unknown> }
  | { kind: "call"; name: string; args: unknown[] }
  | { kind: "renderHook"; name: string; args: unknown[] }
  | { kind: "mount"; name: string; props?: Record<string, unknown> }
  | { kind: "fire"; event: string; holds?: string }
  | { kind: "view" }
  | { kind: "wait" };

describe("checks the React components a file exports as React renders them in Node", () => {
  const COMPONENTS = join(FIXTURES, "components");

  const checkComponents = (
    file: string,
    steps: ComponentStep[],
    replaced: [string, string][] = [],
    nodeEnv = "production",
    stepEngine?: string,
  ) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-components-"));
    try {
      symlinkSync(join(import.meta.dirname, "../../node_modules"), join(directory, "node_modules"));
      copyFileSync(join(COMPONENTS, "tsconfig.json"), join(directory, "tsconfig.json"));
      const source = replaced.reduce(
        (text, pair) => text.replace(...pair),
        readFileSync(join(COMPONENTS, file), "utf8"),
      );
      writeFileSync(join(directory, file), source);
      writeFileSync(
        join(directory, "component.mjs"),
        ts.transpileModule(source, {
          compilerOptions: {
            jsx: ts.JsxEmit.ReactJSX,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ESNext,
          },
        }).outputText,
      );
      writeFileSync(join(directory, "dom.mjs"), DOM_MODEL);
      writeFileSync(
        join(directory, "driver.mjs"),
        `${DRIVER_IMPORT.replace(DOM_MODULE, "./dom.mjs")}${DRIVER_CODE}\nexport { ${Object.values(DRIVER).join(", ")} };\n`,
      );
      const environment = { ...process.env, NODE_ENV: nodeEnv };
      const node = spawnSync(process.execPath, ["--input-type=module"], {
        cwd: directory,
        encoding: "utf8",
        env: environment,
        input: `const driver = await import("./driver.mjs");
const exported = await import("./component.mjs");
for (const step of ${JSON.stringify(steps)}) {
  try {
    if (step.kind === "render") driver.${DRIVER.render}(exported[step.name], step.props);
    else if (step.kind === "call") exported[step.name](...step.args);
    else if (step.kind === "renderHook") driver.${DRIVER.renderHook}(exported[step.name], ...step.args);
    else if (step.kind === "mount") driver.${DRIVER.mount}(exported[step.name], step.props);
    else if (step.kind === "view") console.log(driver.${DRIVER.view}()[1]);
    else if (step.kind === "wait") await new Promise((resolve) => setTimeout(resolve, 1000));
    else {
      const [kind, label, value] = step.event.match(/^(\\w+) (\\w+ \\d+)(?: (.*))?$/).slice(1);
      driver.${DRIVER.fire}(kind, label, value === undefined ? "" : JSON.parse(value));
      if (step.holds !== undefined) console.log(\`\${step.event}: \${step.holds} is \${exported[step.holds]()}\`);
    }
  } catch (error) {
    console.log(\`\${step.name ?? step.event} throws: \${error.name}: \${error.message}\`);
  }
}`,
      });
      const cli = spawnSync(process.execPath, [DIST_CLI, join(directory, file)], {
        encoding: "utf8",
        env:
          stepEngine === undefined
            ? environment
            : { ...environment, TLA_TS_STEP_ENGINE: stepEngine },
      });
      const output = cli.stdout + cli.stderr;
      return {
        node: (node.stdout + node.stderr).split("\n").filter((line) => line !== ""),
        notes: output.split("\n").filter((line) => line.startsWith("tla-ts ")),
        thrown: [...output.matchAll(/^"([\w ]+ (?:throws|leaves).*)"$/gm)].map((match) => match[1]),
        stop: /^"(tla-ts can't[^"]*)"$/m.exec(output)?.[1],
        difference: /^.*differs from JS\.tla's:\n.*$/m.exec(output)?.[0],
        events: [...output.matchAll(/^\/\\ event = "((?:[^"\\]|\\.)*)"$/gm)].map((match) =>
          JSON.parse(`"${match[1]}"`),
        ),
        verdict:
          /^(Model checking completed\. No error has been found\.|Error: Invariant \w+ is violated\.)$/m.exec(
            output,
          )?.[1],
      };
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  const PASSING = "Model checking completed. No error has been found.";

  const COUNTER = [0, 1].map((start): ComponentStep => ({
    kind: "render",
    name: "Counter",
    props: { start },
  }));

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

  const THEME: ComponentStep[] = [
    { kind: "call", name: "useIsDark", args: [] },
    { kind: "renderHook", name: "useIsDark", args: [] },
  ];

  it("renders a hook in a component that calls it, where a plain call throws", () => {
    expect(checkComponents("theme.ts", THEME)).toEqual({
      node: ["useIsDark throws: TypeError: Cannot read properties of null (reading 'use')"],
      notes: [
        "tla-ts renders useIsDark as a React hook, in a component that calls it, with react-dom/server's renderToString",
      ],
      thrown: [],
      events: [],
      verdict: PASSING,
    });
  });

  it("rejects a hook whose render reads a field of undefined", () => {
    const outcome = checkComponents("theme.ts", THEME, [["({ isDark: false })", "(undefined)"]]);
    expect(outcome.node).toEqual([
      "useIsDark throws: TypeError: Cannot read properties of null (reading 'use')",
      "useIsDark throws: TypeError: Cannot read properties of undefined (reading 'isDark')",
    ]);
    expect(outcome.thrown).toEqual([
      "useIsDark throws: TypeError: Cannot read properties of undefined (reading 'isDark')",
    ]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("calls no hook of a project without react-dom", () => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-components-"));
    try {
      mkdirSync(join(directory, "node_modules"));
      symlinkSync(
        join(import.meta.dirname, "../../node_modules/react"),
        join(directory, "node_modules/react"),
      );
      copyFileSync(join(COMPONENTS, "theme.ts"), join(directory, "theme.ts"));
      const cli = spawnSync(process.execPath, [DIST_CLI, join(directory, "theme.ts")], {
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "production" },
      });
      expect(cli.stdout + cli.stderr).toContain(
        "tla-ts renders no useIsDark: it's a React hook, which only a component's render calls, and tla-ts renders one only in an ES module that resolves react, react-dom, react-dom/client and react-dom/server",
      );
    } finally {
      rmSync(directory, { recursive: true });
    }
  });

  const CLOCK =
    "tla-ts can't tell which way a comparison of times the host's clock gives goes outside a step, which alone takes each way";

  const TALLY: ComponentStep[] = [
    { kind: "mount", name: "Tally" },
    ...Array.from({ length: 3 }, (): ComponentStep => ({
      kind: "fire",
      event: "click button 2",
      holds: "staysSmall",
    })),
  ];

  it("keeps state that useReducer, useRef, useMemo and useCallback keep", () => {
    const outcome = checkComponents("reducer.tsx", TALLY);
    expect(outcome.node).toEqual([
      "click button 2: staysSmall is true",
      "click button 2: staysSmall is true",
      "click button 2: staysSmall is false",
    ]);
    expect(outcome.events).toEqual([
      "mount Tally",
      "click button 2",
      "click button 2",
      "click button 2",
    ]);
    expect(outcome.verdict).toBe("Error: Invariant staysSmall is violated.");
  });

  it("accepts a reducer that counts around", () => {
    const outcome = checkComponents("reducer.tsx", TALLY, [
      ["count + 1", "(count + 1) % 3"],
      ['dispatch("reset")', 'dispatch("add")'],
    ]);
    expect(outcome.node).toEqual(
      Array.from({ length: 3 }, () => "click button 2: staysSmall is true"),
    );
    expect(outcome.verdict).toBe(PASSING);
  });

  const THEMED: ComponentStep[] = [
    { kind: "mount", name: "Themed" },
    { kind: "fire", event: "click button 1", holds: "staysLight" },
  ];

  it("reads a context that a Provider in the tree gives", () => {
    const outcome = checkComponents("context.tsx", THEMED);
    expect(outcome.node).toEqual(["click button 1: staysLight is false"]);
    expect(outcome.events).toEqual(["mount Themed", "click button 1"]);
    expect(outcome.verdict).toBe("Error: Invariant staysLight is violated.");
  });

  it("reads the context's default without the Provider", () => {
    const outcome = checkComponents("context.tsx", THEMED, [
      ["<Theme.Provider value={theme}>", "<>"],
      ["</Theme.Provider>", "</>"],
    ]);
    expect(outcome.node).toEqual(["click button 1: staysLight is true"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const LOGGED: ComponentStep[] = [
    { kind: "mount", name: "Logged" },
    { kind: "fire", event: "click button 1", holds: "notYetLaid" },
  ];

  it("runs a layout effect within the commit that flushSync makes", () => {
    const outcome = checkComponents("layout.tsx", LOGGED);
    expect(outcome.node).toEqual(["click button 1: notYetLaid is false"]);
    expect(outcome.events).toEqual(["mount Logged", "click button 1"]);
    expect(outcome.verdict).toBe("Error: Invariant notYetLaid is violated.");
  });

  it("runs a layout effect without dependencies at the mount alone", () => {
    const outcome = checkComponents("layout.tsx", LOGGED, [["}, [count]);", "}, []);"]]);
    expect(outcome.node).toEqual(["click button 1: notYetLaid is true"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const LOOPED =
    "Minified React error #185; visit https://react.dev/errors/185 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";

  it("rejects a layout effect that updates its state at each commit", () => {
    const outcome = checkComponents("layout.tsx", LOGGED, [
      ["log.push(`layout ${count}`);\n  }, [count]);", "setCount(count + 1);\n  });"],
    ]);
    expect(outcome.node[0]).toBe(`Logged throws: Error: ${LOOPED}`);
    expect(outcome.thrown).toEqual([`Logged throws: ${LOOPED}`]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("notes an error that a layout effect throws on purpose inside React's commit", () => {
    const outcome = checkComponents("layout.tsx", LOGGED, [
      ["log.push(`layout ${count}`);", 'throw new Error("laid out");'],
    ]);
    expect(outcome.node[0]).toBe("Logged throws: Error: laid out");
    expect(outcome.thrown).toEqual(["Logged throws (not a violation): laid out"]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const RERENDERED =
    "Minified React error #301; visit https://react.dev/errors/301 for the full message or use the non-minified dev environment for full errors and additional helpful warnings.";

  it("rejects a component that updates its state at each render", () => {
    const outcome = checkComponents("layout.tsx", LOGGED, [
      ["useState(0);", "useState(0);\n  if (count < 30) setCount(count + 1);"],
    ]);
    expect(outcome.node[0]).toBe(`Logged throws: Error: ${RERENDERED}`);
    expect(outcome.thrown).toEqual([`Logged throws: ${RERENDERED}`]);
    expect(outcome.verdict).toBeUndefined();
  });

  it("renders a component that updates its state in a few renders", () => {
    const outcome = checkComponents("layout.tsx", LOGGED, [
      ["useState(0);", "useState(0);\n  if (count < 2) setCount(count + 1);"],
    ]);
    expect(outcome.node).toEqual(["click button 1: notYetLaid is true"]);
    expect(outcome.thrown).toEqual([]);
    expect(outcome.verdict).toBe(PASSING);
  });

  const BOTH: ComponentStep[] = [
    { kind: "mount", name: "Logged" },
    { kind: "fire", event: "click button 1", holds: "notYetBoth" },
  ];

  it("stops at the clock that React's scheduler reads to schedule a passive effect", () => {
    const outcome = checkComponents("effects.tsx", BOTH);
    expect(outcome.node).toEqual(["click button 1: notYetBoth is false"]);
    expect(outcome.stop).toBe(CLOCK);
  });

  it("runs the effect within the commit where it's a layout effect", () => {
    const outcome = checkComponents("effects.tsx", BOTH, [
      ["  useEffect(() => {", "  useLayoutEffect(() => {"],
      ["import { useEffect, useLayoutEffect", "import { useLayoutEffect"],
    ]);
    expect(outcome.node).toEqual(["click button 1: notYetBoth is false"]);
    expect(outcome.verdict).toBe("Error: Invariant notYetBoth is violated.");
  });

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

  it("stops at the clock that React's scheduler reads to retry a lazy component", () => {
    const outcome = checkComponents("lazy.tsx", PAGE);
    expect(outcome.node).toEqual(["<p>loading</p>", "<p>loaded</p>"]);
    expect(outcome.stop).toBe(CLOCK);
  });

  it("renders the page that needs no Suspense", () => {
    const outcome = checkComponents("lazy.tsx", PAGE, [["<Loaded />", "<p>loaded</p>"]]);
    expect(outcome.node).toEqual(["<p>loaded</p>", "<p>loaded</p>"]);
    expect(outcome.verdict).toBe(PASSING);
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

  it("stops at the performance API that React DOM's development build reads", () => {
    const outcome = checkComponents("counter.tsx", COUNTER, [], "development");
    expect(outcome.node).toEqual([]);
    expect(outcome.stop).toBe("tla-ts can't run the host's performance, which JS.tla leaves out");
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

  it("renders no component whose props take values it can't list", () => {
    const outcome = checkComponents("tags.tsx", [], [['start?: "one" | "two"', "start?: string"]]);
    expect(outcome.notes).toContain(
      "tla-ts renders no Tags: its prop start is string | undefined, whose values tla-ts can't list",
    );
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
