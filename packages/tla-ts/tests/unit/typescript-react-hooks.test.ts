import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import {
  checkComponents,
  COMPONENTS,
  PASSING,
  SCHEDULER_CLOCK,
  type ComponentStep,
} from "./react-components";

describe("checks the React components a file exports as React renders them in Node", () => {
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

  const getReactOnlyOutput = (entry: string) => {
    const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-components-"));
    try {
      mkdirSync(join(directory, "node_modules"));
      symlinkSync(
        join(import.meta.dirname, "../../node_modules/react"),
        join(directory, "node_modules/react"),
      );
      copyFileSync(join(COMPONENTS, "theme.ts"), join(directory, "theme.ts"));
      if (entry !== "theme.ts")
        writeFileSync(join(directory, entry), 'export * from "./theme.ts";\n');
      const cli = spawnSync(process.execPath, [DIST_CLI, join(directory, entry)], {
        encoding: "utf8",
        env: { ...process.env, NODE_ENV: "production" },
      });
      return cli.stdout + cli.stderr;
    } finally {
      rmSync(directory, { recursive: true });
    }
  };

  it("calls no hook of a project without react-dom", () => {
    expect(getReactOnlyOutput("theme.ts")).toContain(
      "tla-ts renders no useIsDark: it's a React hook, which only a component's render calls, and tla-ts renders one only in an ES module that resolves react, react-dom, react-dom/client and react-dom/server",
    );
  });

  it("takes a hook that a module re-exports from a file that imports react as a hook", () => {
    expect(getReactOnlyOutput("index.ts")).toContain(
      "tla-ts renders no useIsDark: it's a React hook, which only a component's render calls, and tla-ts renders one only in an ES module that resolves react, react-dom, react-dom/client and react-dom/server",
    );
  });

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

  it("notes a time that a layout effect throws", () => {
    const outcome = checkComponents("layout.tsx", LOGGED, [
      ["log.push(`layout ${count}`);", "throw Date.now();"],
    ]);
    expect(outcome.thrown).toEqual([
      "Logged throws (not a violation): a time from the host's clock",
    ]);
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
    expect(outcome.stop).toBe(SCHEDULER_CLOCK);
  });

  it.each([
    [
      "a transition",
      [
        ["import { useEffect", "import { startTransition, useEffect"],
        [
          "  useLayoutEffect(",
          "  const [late, setLate] = useState(0);\n  useLayoutEffect(() => startTransition(() => setLate(1)), []);\n  useLayoutEffect(",
        ],
      ],
    ],
    [
      "a deferred value",
      [
        ["import { useEffect", "import { useDeferredValue, useEffect"],
        ["  useLayoutEffect(", "  const late = useDeferredValue(count, 1);\n  useLayoutEffect("],
      ],
    ],
  ] satisfies [string, [string, string][]][])(
    "names React's scheduler where a mount orders the task of %s",
    (_task, replaced) => {
      const outcome = checkComponents(
        "effects.tsx",
        [],
        [...replaced, ["{count}\n    </button>", "{count} {late}\n    </button>"]],
      );
      expect(outcome.stop).toBe(SCHEDULER_CLOCK);
    },
  );

  it("runs the effect within the commit where it's a layout effect", () => {
    const outcome = checkComponents("effects.tsx", BOTH, [
      ["  useEffect(() => {", "  useLayoutEffect(() => {"],
      ["import { useEffect, useLayoutEffect", "import { useLayoutEffect"],
    ]);
    expect(outcome.node).toEqual(["click button 1: notYetBoth is false"]);
    expect(outcome.verdict).toBe("Error: Invariant notYetBoth is violated.");
  });
});
