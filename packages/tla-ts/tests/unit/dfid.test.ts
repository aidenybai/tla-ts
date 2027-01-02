import { expect, it } from "vite-plus/test";
import type { CheckProgress } from "../../src";
import { checkDepthFirst, type DepthFirstOutput } from "../../src/dfid";
import { TlaOutOfMemoryError } from "../../src/errors";
import { formatProbability } from "../../src/tlc/summary";

const searchDepthFirst = (body: string, coverage?: number, checks = "") => {
  const outputs: DepthFirstOutput[] = [];
  checkDepthFirst({
    source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\n${body}\n====`,
    config: `INIT Init\nNEXT Next\n${checks}`,
    maxDepth: 3,
    coverage,
    onOutput: (output) => outputs.push(output),
  });
  return outputs;
};

it("reports coverage at the end of the depth-first search with a zero interval", () => {
  const outputs = searchDepthFirst("Init == x = 0 /\\ y = 0\nNext == x' = 1 - x /\\ y' = y", 0);
  const relations = outputs.flatMap((output) =>
    output.kind === "coverage" ? output.coverage.relations : [],
  );
  expect(relations).toMatchObject([
    { kind: "init", distinct: 1, generated: 1 },
    { kind: "next", distinct: 0, generated: 3 },
  ]);
});

it("generates every successor of an action past an incomplete one, as TLC's Tool does", () => {
  const body =
    "Init == x = 0 /\\ y = 0\nA == x < 2 /\\ x' = x + 1 /\\ y' = y\nB == x' \\in {1, 2, 3} /\\ IF x' = 1 THEN TRUE ELSE y' = x'\nNext == A \\/ B";
  const messages = searchDepthFirst(body).flatMap((output) =>
    output.kind === "message" ? [output.message] : [],
  );
  expect(messages.at(-1)).toBe("5 states generated, 2 distinct states found.");
  const coverage = searchDepthFirst(body, 1).flatMap((output) =>
    output.kind === "coverage" ? output.coverage.relations : [],
  );
  expect(coverage.find((relation) => relation.label.startsWith("B "))).toMatchObject({
    distinct: 0,
    generated: 3,
    expressions: [
      { location: "line 6, col 6 to line 6, col 21 of module M", depth: 0, count: 3, cost: 0 },
      { location: "line 6, col 13 to line 6, col 21 of module M", depth: 1, count: 1, cost: 4 },
      { location: "line 6, col 29 to line 6, col 34 of module M", depth: 0, count: 3, cost: 0 },
      { location: "line 6, col 41 to line 6, col 44 of module M", depth: 0, count: 1, cost: 0 },
      { location: "line 6, col 51 to line 6, col 57 of module M", depth: 0, count: 2, cost: 0 },
    ],
  });
});

it.each([undefined, 1])(
  "reports the first incomplete initial state with coverage %s",
  (coverage) => {
    const outputs = searchDepthFirst("Init == x \\in {3, 4}\nNext == x' = x /\\ y' = y", coverage);
    const messages = outputs.flatMap((output) =>
      output.kind === "message" ? [output.message] : [],
    );
    expect(messages).toEqual([
      "State is not completely specified by the initial predicate:\n/\\ x = 3\n/\\ y = null\n",
    ]);
  },
);

it.each<[string, string, string[]]>([
  [
    "Init == x = 1 /\\ y = [i \\in {1, 2} |-> i][0]\nNext == UNCHANGED <<x, y>>",
    "",
    [
      "Init",
      "line 4, col 22 to line 4, col 44 of module M: 2",
      "|line 4, col 22 to line 4, col 41 of module M: 2:2",
      "||line 4, col 40 to line 4, col 40 of module M: 2",
      "||line 4, col 29 to line 4, col 34 of module M: 2:6",
    ],
  ],
  [
    "Init == x = 1 /\\ y = [i \\in {1, 2} |-> i[1]][1]\nNext == UNCHANGED <<x, y>>",
    "",
    [
      "Init",
      "line 4, col 22 to line 4, col 47 of module M: 2",
      "|line 4, col 22 to line 4, col 44 of module M: 2",
      "||line 4, col 40 to line 4, col 43 of module M: 1",
      "||line 4, col 29 to line 4, col 34 of module M: 2",
    ],
  ],
  [
    "Init == x = 1 /\\ y = 0\nNext == UNCHANGED <<x, y>>\nCon == [i \\in {1, 2} |-> i][y] = 1",
    "CONSTRAINT Con",
    [
      "Init",
      "line 4, col 9 to line 4, col 22 of module M: 2",
      "Con",
      "line 6, col 8 to line 6, col 34 of module M: 2",
      "|line 6, col 8 to line 6, col 30 of module M: 2",
      "||line 6, col 8 to line 6, col 27 of module M: 2:2",
      "|||line 6, col 26 to line 6, col 26 of module M: 2",
      "|||line 6, col 15 to line 6, col 20 of module M: 2:6",
      "||line 6, col 29 to line 6, col 29 of module M: 2",
    ],
  ],
  [
    "Init == x \\in {1, 2} /\\ y = 0\nNext == UNCHANGED <<x, y>>\nCon == x < 2\nInv == [i \\in {1, 2} |-> i][y] = 1",
    "INVARIANT Inv\nCONSTRAINT Con",
    [
      "Init",
      "line 4, col 9 to line 4, col 20 of module M: 2:6",
      "line 4, col 25 to line 4, col 29 of module M: 4",
      "Inv",
      "line 7, col 8 to line 7, col 34 of module M: 2",
      "|line 7, col 8 to line 7, col 30 of module M: 2",
      "||line 7, col 8 to line 7, col 27 of module M: 2:2",
      "|||line 7, col 26 to line 7, col 26 of module M: 2",
      "|||line 7, col 15 to line 7, col 20 of module M: 2:6",
      "||line 7, col 29 to line 7, col 29 of module M: 2",
      "Con",
      "line 6, col 8 to line 6, col 12 of module M: 3",
    ],
  ],
])(
  "leaves the body of a lazy function uncounted as it replays the initial states, as TLC's CallStackTool does: %s %s",
  (body, checks, lines) => {
    const relations = searchDepthFirst(body, 1, checks).flatMap((output) =>
      output.kind === "coverage" ? output.coverage.relations : [],
    );
    expect(
      relations
        .filter((relation) => relation.kind !== "next")
        .flatMap((relation) => [
          relation.label.split(" ")[0],
          ...relation.expressions.map(
            (expression) =>
              `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}${expression.cost > 0 ? `:${expression.cost}` : ""}`,
          ),
        ]),
    ).toEqual(lines);
  },
);

it("reports an incomplete initial state that it finds as it replays the initial states, as TLC's DFIDModelChecker does", () => {
  const messages = searchDepthFirst(
    "Init == (x = 1 /\\ y = 0) \\/ x = 2\nNext == UNCHANGED <<x, y>>\nInv == [i \\in {1, 2} |-> i][y] = 1",
    undefined,
    "INVARIANT Inv",
  ).flatMap((output) => (output.kind === "message" ? [output.message] : []));
  expect(messages).toContain(
    "State is not completely specified by the initial predicate:\n/\\ x = 2\n/\\ y = null\n",
  );
});

it("counts an incomplete initial state in the coverage of Init, as TLC's Tool does", () => {
  const relations = searchDepthFirst(
    "Init == x = 1 \\/ (x = 2 /\\ y = [i \\in {1, 2} |-> i][0])\nNext == UNCHANGED <<x, y>>",
    1,
  ).flatMap((output) => (output.kind === "coverage" ? output.coverage.relations : []));
  expect(relations[0]).toMatchObject({ kind: "init", distinct: 2, generated: 2 });
});

it("collects the initial states in a StateVec that -maxSetSize bounds, as TLC's DFIDModelChecker does", () => {
  const outputs: DepthFirstOutput[] = [];
  const exitCode = checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in 1..3\nNext == x' = x\n====",
    config: "INIT Init\nNEXT Next",
    maxDepth: 2,
    maxSetSize: 2,
    isTool: true,
    onOutput: (output) => outputs.push(output),
  });
  const messages = outputs.flatMap((output) => (output.kind === "message" ? [output] : []));
  expect(exitCode).toBe(75);
  expect(messages.map((message) => message.code)).toEqual([1000, 2103, 2206, 2204]);
  expect(messages[0].toolMessage).toBe(
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nThe error occurred when TLC was computing initial states.\nThe exception was a java.lang.RuntimeException\n: @!@!@STARTMSG 2172:0 @!@!@\nToo many possible next states for the last state in the trace.\n@!@!@ENDMSG 2172 @!@!@",
  );
  expect(messages.at(-1)?.message).toBe("0 states generated, 0 distinct states found.");
});

it.each([
  [
    "the unfinished successors of a state",
    "\\E k \\in 0..4 : x' = IF x = 0 THEN 0 ELSE k",
    3,
    [],
    "9 states generated, 1 distinct states found.",
  ],
  [
    "the successors of an action",
    "x < 9 /\\ (x' = 1 \\/ x' = 2 \\/ x' = 3)",
    2,
    [
      [9, 45],
      [9, 13],
      [19, 44],
      [39, 44],
    ],
    "1 states generated, 1 distinct states found.",
  ],
])(
  "stops the replay where -maxSetSize bounds %s, as TLC's DFIDModelChecker#doNext does",
  (_title, next, maxSetSize, frames, summary) => {
    const lines: string[] = [];
    const callStacks: (number[] | undefined)[][] = [];
    const exitCode = checkDepthFirst({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
      maxDepth: 3,
      maxSetSize,
      onOutput: (output) => {
        if (output.kind === "message") lines.push(output.message);
        if (output.kind === "nested-expressions") {
          callStacks.push(
            output.callStack
              .filter((expression, index, stack) => expression !== stack[index - 1])
              .map((expression) => {
                const range = expression.location.range;
                return range && [range.start.column, range.end.column];
              }),
          );
        }
      },
    });
    expect([exitCode, callStacks, lines.at(-1)]).toEqual([255, [frames], summary]);
  },
);

it("replays an incomplete successor as one of the states that -maxSetSize bounds, as TLC's StateVec does", () => {
  const outputs: DepthFirstOutput[] = [];
  const exitCode = checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nInit == x = 0 /\\ y = 0\nNext == x' \\in 0..5 /\\ (IF x' = 1 THEN TRUE ELSE y' = 0)\n====",
    config: "INIT Init\nNEXT Next",
    maxDepth: 3,
    maxSetSize: 3,
    coverage: 1,
    onOutput: (output) => outputs.push(output),
  });
  expect(exitCode).toBe(255);
  expect(
    outputs.flatMap((output) => (output.kind === "message" ? [output.message] : [])).at(-1),
  ).toBe("1 states generated, 1 distinct states found.");
  const relations = outputs.flatMap((output) =>
    output.kind === "coverage" ? output.coverage.relations : [],
  );
  expect(relations[1]).toMatchObject({ distinct: 0, generated: 0 });
  expect(relations[1].expressions.map((expression) => expression.count)).toEqual([6, 2, 8, 2, 4]);
});

it("ends the replay of an invariant that fails at an incomplete successor, as TLC's DFIDModelChecker#doNext does", () => {
  const outputs = searchDepthFirst(
    "Init == x = 0 /\\ y = 0\nNext == x' \\in 0..5 /\\ (IF x' = 2 THEN TRUE ELSE y' = 0)\nInv == x # 1 \\/ 1 \\div 0 = 1",
    1,
    "INVARIANT Inv",
  );
  expect(
    outputs.flatMap((output) => (output.kind === "nested-expressions" ? [output.callStack] : [])),
  ).toEqual([[]]);
  expect(
    outputs.flatMap((output) => (output.kind === "message" ? [output.message] : [])).at(-1),
  ).toBe("13 states generated, 2 distinct states found.");
});

it.each([
  ["each state of a deadlocked behavior", "", "<<0, 1>> <<1, 2>> <<2, 3>>"],
  [
    "each state of a behavior that violates an invariant",
    "INVARIANT Inv",
    "<<0, 1>> <<1, 2>> <<2, 3>>",
  ],
  ["an initial state an invariant fails to evaluate on", "INVARIANT InvError", "<<0, 1>>"],
])(
  'prints the VIEW of %s at the printed state\'s level, as TLC evaluates TLCGet("level") on that state',
  (_kind, property, views) => {
    const texts: string[] = [];
    checkDepthFirst({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nInv == x < 2\nInvError == x + {} = 1\nView == <<x, TLCGet("level")>>\n====',
      config: `INIT Init\nNEXT Next\nVIEW View\n${property}`,
      maxDepth: 4,
      isViewPrinted: true,
      onOutput: (output) => {
        if (output.kind === "state") texts.push(output.text);
        if (output.kind === "message") texts.push(output.message);
      },
    });
    expect(
      texts
        .join("\n")
        .match(/<<\d, \d>>/g)
        ?.join(" "),
    ).toBe(views);
  },
);

it("starts the random generator over from the seed at each level, as TLC's new DFIDWorker does", () => {
  const prints: string[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1 /\\ PrintT(RandomElement(1..1000))\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    maxDepth: 3,
    seed: 4n,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  expect(prints).toEqual(["731", "731", "919"]);
});

it("replays an error with the generator that drew for the initial states, as TLC's main thread does", () => {
  const prints: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Integers, Sequences, TLC\nVARIABLE x\nInit == x = 0 /\\ PrintT(<<"init", RandomElement(1..1000000)>>)\nNext == x < 2 /\\ x\' = x + 1 /\\ PrintT(<<"next", x, RandomElement(1..1000000)>>) /\\ (x = 1 => Head(<<>>) = 1)\n====',
    config: "INIT Init\nNEXT Next",
    maxDepth: 5,
    seed: 4n,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  expect(prints).toEqual([
    '<<"init", 730610>>',
    '<<"next", 0, 730610>>',
    '<<"next", 0, 730610>>',
    '<<"next", 1, 918715>>',
    '<<"next", 1, 918715>>',
  ]);
});

// Deviation from TLC: TLC fails the assumption with 'Cannot invoke "tlc2.tool.IWorker.setLocalValue(int, tlc2.value.IValue)" because "this.workers[i]" is null'.
it("reads in Init a register that ASSUME sets, as model checking does", () => {
  const messages: string[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES x, y\nASSUME TLCSet(1, 5)\nInit == x = TLCGet(1) /\\ y = 0\nNext == x < 6 /\\ x' = x + 1 /\\ y' = y\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    maxDepth: 3,
    onOutput: (output) => {
      if (output.kind === "message") messages.push(output.message);
    },
  });
  expect(messages.at(-1)).toBe("3 states generated, 2 distinct states found.");
});

it("evaluates the VIEW at each state's level before it prints the state of a violated invariant, as TLC does", () => {
  const lines: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = x + 1\nView == <<x, PrintT(<<x, TLCGet("level")>>)>>\nInv == x < 2\n====',
    config: "INIT Init\nNEXT Next\nVIEW View\nINVARIANT Inv",
    maxDepth: 4,
    onPrint: (text) => lines.push(text),
    onOutput: (output) => {
      if (output.kind === "state") lines.push(`State ${output.number}`);
    },
  });
  expect(lines.slice(-6)).toEqual([
    "<<0, 1>>",
    "State 1",
    "<<1, 2>>",
    "State 2",
    "<<2, 3>>",
    "State 3",
  ]);
});

it("evaluates the VIEW of the last expanded state before it replays the expansion for the nested expressions, as TLC's DFIDModelChecker does", () => {
  const lines: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x\' = x + 1\nView == <<x, PrintT(<<x, TLCGet("level")>>)>>\nInv == x < 2 \\/ 1 \\div 0 = 1\n====',
    config: "INIT Init\nNEXT Next\nVIEW View\nINVARIANT Inv",
    maxDepth: 4,
    onPrint: (text) => lines.push(text),
    onOutput: (output) => {
      if (output.kind === "state") lines.push(`State ${output.number}`);
    },
  });
  expect(lines.slice(lines.indexOf("State 3"))).toEqual(["State 3", "<<1, 2>>", "<<2, 3>>"]);
});

it("expands a set each time TLC formats a state of a violated invariant", () => {
  const reports: (string | undefined)[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Integers\nVARIABLES x, y\nInit == x = 0 /\\ y = SUBSET {1, 2}\nNext == x' = x + 1 /\\ y' = y\nView == <<x, {e \\in y : TRUE}>>\nInv == x < 2\n====",
    config: "INIT Init\nNEXT Next\nVIEW View\nINVARIANT Inv",
    maxDepth: 4,
    coverage: 1,
    onOutput: (output) => {
      if (output.kind !== "coverage") return;
      const expression = output.coverage.relations
        .flatMap((relation) => relation.expressions)
        .find((item) => item.location.startsWith("line 4, col 22 to"));
      reports.push(expression && `${expression.location}: ${expression.count}:${expression.cost}`);
    },
  });
  expect(reports.at(-1)).toBe("line 4, col 22 to line 4, col 34 of module M: 1:24");
});

it("splits the next-state relation before it checks the assumptions, as TLC's Tool does", () => {
  const prints: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == \\E i \\in (IF PrintT("split") THEN {1} ELSE {}) : x\' = (x + i) % 3\nASSUME PrintT("assume")\n====',
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    maxDepth: 3,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  expect(prints).toEqual(['"split"', '"assume"']);
});

// Deviation from TLC: past an initial state, Trace fails with 'Cannot invoke "tlc2.tool.TLCState.isInitial()" because "currentState" is null'.
it("reads Trace as the states on the path to the state, unlike TLC", () => {
  const prints: string[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nInit == x = 0\nA(p) == x < 3 /\\ x' = x + 1 /\\ PrintT(p)\nNext == A(Trace)\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    maxDepth: 3,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  expect(prints).toEqual(["<<[x |-> 0]>>", "<<[x |-> 0]>>", "<<[x |-> 0], [x |-> 1]>>"]);
});

// Deviation from TLC: the depth-first search fails to read Trace past an initial state, so these are the traces of TLC's breadth-first search.
it("reads a primed Trace as the states on the path to the successor", () => {
  const prints: string[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, TLC, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1 /\\ PrintT(Trace')\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    maxDepth: 3,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  expect(prints).toEqual([
    "<<[x |-> 0], [x |-> 1]>>",
    "<<[x |-> 0], [x |-> 1]>>",
    "<<[x |-> 0], [x |-> 1], [x |-> 2]>>",
  ]);
});

it.each([
  { version: undefined, levels: ["<<1, 2>>", "<<1, 2>>", "<<2, 3>>"] },
  { version: "1.7.4" as const, levels: ["<<1, 1>>", "<<1, 1>>", "<<2, 2>>"] },
])('reads TLCGet("level") and its primed value in Next with version $version', (example) => {
  const prints: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1 /\\ PrintT(<<TLCGet("level"), TLCGet("level")\'>>)\n====',
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    version: example.version,
    maxDepth: 3,
    onPrint: (text) => prints.push(text),
    onOutput: () => {},
  });
  expect(prints).toEqual(example.levels);
});

it.each(["INVARIANT", "CONSTRAINT"])(
  "gives an %s on an initial state level 0 with version 1.7.4, as TLC 1.7.4's breadth-first search does",
  (kind) => {
    const prints: string[] = [];
    checkDepthFirst({
      source:
        '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nSee == PrintT(<<x, TLCGet("level")>>)\n====',
      config: `INIT Init\nNEXT Next\n${kind} See\nCHECK_DEADLOCK FALSE`,
      version: "1.7.4",
      maxDepth: 3,
      onPrint: (text) => prints.push(text),
      onOutput: () => {},
    });
    expect([...new Set(prints)]).toEqual(["<<0, 0>>", "<<1, 1>>", "<<2, 2>>"]);
  },
);

it.each([`TLCGet("level")' > 0`, `TLCGet("level")' = TLCGet("level") + 1`, "Len(Trace') > 1"])(
  "takes the steps that %s allows",
  (condition) => {
    expect(
      checkDepthFirst({
        source: `---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC, TLCExt\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1 /\\ ${condition}\nInv == x < 2\n====`,
        config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
        maxDepth: 6,
        onOutput: () => {},
      }),
    ).toBe(12);
  },
);

it("takes no step whose ENABLED needs a primed level above 1, as TLC's DFIDWorker does", () => {
  expect(
    checkDepthFirst({
      source: `---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 3 /\\ x' = x + 1 /\\ ENABLED (x' = x + 1 /\\ TLCGet("level")' > 1)\nInv == x < 2\n====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
      maxDepth: 6,
      onOutput: () => {},
    }),
  ).toBe(0);
});

it('reads TLCGet("level") as the level of the state it expands and of its successor, as TLC\'s DFIDWorker does', () => {
  const messages: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == Assert(TLCGet("level") = x + 1, "Next") /\\ x < 6 /\\ x\' = x + 1\nInv == Assert(TLCGet("level") = x + 1, "Inv")\n====',
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
    maxDepth: 10,
    onOutput: (output) => {
      if (output.kind === "message") messages.push(output.message);
    },
  });
  expect(messages.at(-1)).toBe("28 states generated, 7 distinct states found.");
});

it("replays the step whose invariant fails to evaluate with the actions it counts under coverage, as TLC's DFIDModelChecker does", () => {
  const outputs: DepthFirstOutput[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE v\nInit == v = 0\nNext == v' = 1 - v\nBad == PrintT(v) /\\ (v = 1 => v \\div 0 = 1)\n====",
    config: "INIT Init\nNEXT Next\nINVARIANT Bad",
    maxDepth: 3,
    coverage: 1,
    onPrint: () => {},
    onOutput: (output) => outputs.push(output),
  });
  const relations = outputs.flatMap((output) =>
    output.kind === "coverage" ? output.coverage.relations : [],
  );
  const messages = outputs.flatMap((output) => (output.kind === "message" ? [output.message] : []));
  expect([
    relations.map((relation) => [
      relation.label,
      relation.expressions.map(
        (expression) =>
          `${"|".repeat(expression.depth)}${expression.location}: ${expression.count}`,
      ),
    ]),
    messages.at(-1),
  ]).toEqual([
    [
      [
        "Init line 4, col 1 to line 4, col 4 of module M",
        ["line 4, col 9 to line 4, col 13 of module M: 1"],
      ],
      [
        "Next line 5, col 1 to line 5, col 4 of module M",
        ["line 5, col 9 to line 5, col 18 of module M: 2"],
      ],
      [
        "Bad line 6, col 1 to line 6, col 3 of module M",
        [
          "line 6, col 8 to line 6, col 43 of module M: 2",
          "|line 6, col 8 to line 6, col 16 of module M: 2",
          "|line 6, col 22 to line 6, col 42 of module M: 2",
          "||line 6, col 22 to line 6, col 26 of module M: 2",
          "||line 6, col 31 to line 6, col 42 of module M: 1",
        ],
      ],
    ],
    "3 states generated, 2 distinct states found.",
  ]);
});

const formatDepthFirst = (config: string) => {
  const messages: string[] = [];
  const states: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES r, f, n\nTypeOK == r.a \\in Nat\nInit == r = [b |-> 0, a |-> 0] /\\ f = ("b" :> 0 @@ "a" :> 0) /\\ n = 0\nNext == n < 3 /\\ n\' = n + 1 /\\ r\' = [b |-> n, a |-> n] /\\ f\' = ("b" :> n @@ "a" :> n)\nInv == n < 2\nCons == n # 2\nPositive == n > 0\n====',
    config,
    maxDepth: 5,
    onPrint: () => {},
    onOutput: (output) => {
      if (output.kind === "message") messages.push(output.message);
      if (output.kind === "state") states.push(output.text);
    },
  });
  return { messages, states };
};

it("sorts the records of an initial state it fingerprints, as TLC's TLCStateMut#fingerPrint does", () => {
  expect(formatDepthFirst("INIT Init\nNEXT Next\nINVARIANT Positive").messages).toContain(
    "Invariant Positive is violated by the initial state:\n/\\ f = [a |-> 0, b |-> 0]\n/\\ n = 0\n/\\ r = [a |-> 0, b |-> 0]\n",
  );
});

it("sorts the records of the states it fingerprints and prints a successor outside the model as written, as TLC does", () => {
  expect(formatDepthFirst("INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTRAINT Cons").states).toEqual([
    "/\\ f = [a |-> 0, b |-> 0]\n/\\ n = 0\n/\\ r = [a |-> 0, b |-> 0]\n",
    "/\\ f = [a |-> 0, b |-> 0]\n/\\ n = 1\n/\\ r = [a |-> 0, b |-> 0]\n",
    "/\\ f = [b |-> 1, a |-> 1]\n/\\ n = 2\n/\\ r = [b |-> 1, a |-> 1]\n",
  ]);
});

const dumpDepthFirst = (body: string, config: string, options: { shouldColorize: boolean }) => {
  const written = new Map<string, string>();
  checkDepthFirst({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\n${body}\n====`,
    config,
    maxDepth: 4,
    dump: { path: "M.dot", dot: true, colorize: options.shouldColorize, actionLabels: true },
    writeFile: (path, content) => written.set(path, String(content)),
    onOutput: () => {},
  });
  return written.get("M.dot");
};

it("dumps the state graph at each level with unlabeled edges, as TLC's DFIDModelChecker does", () => {
  expect(
    dumpDepthFirst("Init == x = 0\nNext == x' = (x + 1) % 3", "INIT Init\nNEXT Next", {
      shouldColorize: true,
    }),
  ).toBe(
    [
      "strict digraph DiskGraph {",
      "node [shape=box,style=rounded]",
      'edge [colorscheme="paired12"]',
      "nodesep=0.35;",
      "subgraph cluster_graph {",
      'color="white";',
      '-3406341414084290173 [label="x = 0",style = filled]',
      "-3406341414084290173 -> -686636423115914061;",
      '-686636423115914061 [label="x = 1",tooltip="x = 1"];',
      "-3406341414084290173 -> -686636423115914061;",
      "-686636423115914061 -> -7115858903467826205;",
      '-7115858903467826205 [label="x = 2",tooltip="x = 2"];',
      "-3406341414084290173 -> -686636423115914061;",
      "-686636423115914061 -> -7115858903467826205;",
      "-7115858903467826205 -> -3406341414084290173;",
      "{rank = same; -3406341414084290173;}",
      "{rank = same; -686636423115914061;}",
      "{rank = same; -7115858903467826205;}",
      "}",
      "}",
    ].join("\n"),
  );
});

// Deviation from TLC: it returns without closing the writer after an initial state fails, which leaves the header alone in the file.
it("dumps the whole graph when an initial state violates an invariant, unlike TLC", () => {
  expect(
    dumpDepthFirst(
      "Init == x = 0\nNext == x' = x\nInv == x # 0",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
      { shouldColorize: false },
    ),
  ).toBe(
    'strict digraph DiskGraph {\nnode [shape=box,style=rounded]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n-3406341414084290173 [label="x = 0",style = filled]\n{rank = same; -3406341414084290173;}\n}\n}',
  );
});

// Deviation from TLC: DFIDModelChecker#modelCheck exits with 0, since its replay of the initial states skips the invariants of states it has seen.
it("exits with 75 after an initial state's invariant fails to evaluate, unlike TLC", () => {
  const outputs: DepthFirstOutput[] = [];
  const exitCode = checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in {0, 1, 2}\nNext == x' = x + 1\nInv == x = 1 => 1 \\div 0 = 0\n====",
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    maxDepth: 3,
    onOutput: (output) => outputs.push(output),
  });
  expect([
    exitCode,
    outputs.flatMap((output) => (output.kind === "message" ? [output.message] : [])),
  ]).toEqual([
    75,
    [
      "The second argument of \\div is 0.\nWhile working on the initial state:\nx = 1\n",
      "3 states generated, 3 distinct states found.",
    ],
  ]);
});

// Deviation from TLC: MP#replaceString stops at the StackOverflowError's null message, so DFIDModelChecker prints "%1%\nWhile working on the initial state:\n%2%".
it("reports a stack overflow in an initial state's invariant with the text TLC's ModelChecker prints, unlike its DFIDModelChecker", () => {
  const outputs: DepthFirstOutput[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nRECURSIVE Spin(_)\nSpin(n) == IF n = -1 THEN 0 ELSE Spin(n + 1)\nInit == x = 0\nNext == x' = x\nInv == Spin(x) = 0\n====",
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    maxDepth: 3,
    isTool: true,
    onOutput: (output) => outputs.push(output),
  });
  expect(outputs.find((output) => output.kind === "message")).toMatchObject({
    code: 2102,
    toolMessage:
      "This was a Java StackOverflowError. It was probably the result\nof an incorrect recursive function definition that caused TLC to enter\nan infinite loop when trying to compute the function or its application\nto an element in its putative domain.\nWhile working on the initial state:\nx = 0\n",
  });
});

it("leaves the header of the liveness graph that TLC opens before it refuses to check liveness", () => {
  const written = new Map<string, string>();
  checkDepthFirst({
    source:
      "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == x' = x\nSpec == Init /\\ [][Next]_x\nLive == <>(x = 0)\n====",
    config: "SPECIFICATION Spec\nPROPERTY Live",
    maxDepth: 4,
    dump: { path: "M.dot", dot: true },
    writeFile: (path, content) => written.set(path, String(content)),
    onOutput: () => {},
  });
  expect(written.get("M_liveness.dot")).toBe(
    'digraph DiskGraph {\nnode [shape=box,style=rounded]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n',
  );
});

it("dumps the step again as TLC's DFIDModelChecker replays an invariant that fails to evaluate", () => {
  expect(
    dumpDepthFirst(
      "Init == x = 0\nNext == x' = 1 - x\nBad == x = 1 => x \\div 0 = 1",
      "INIT Init\nNEXT Next\nINVARIANT Bad",
      { shouldColorize: false },
    ),
  ).toBe(
    [
      "strict digraph DiskGraph {",
      "node [shape=box,style=rounded]",
      "nodesep=0.35;",
      "subgraph cluster_graph {",
      'color="white";',
      '-3406341414084290173 [label="x = 0",style = filled]',
      "-3406341414084290173 -> -686636423115914061;",
      '-686636423115914061 [label="x = 1",tooltip="x = 1"];',
      "-3406341414084290173 -> -686636423115914061;",
      "{rank = same; -3406341414084290173;}",
      "}",
      "}",
    ].join("\n"),
  );
});

it("warns about symmetry during liveness checking whenever the configuration declares it, as TLC's Tool#hasSymmetry asks", () => {
  const progress: CheckProgress[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS TLC\nCONSTANTS a, b\nVARIABLE x\nInit == x \\in {a, b}\nNext == UNCHANGED x\nSym == Permutations({a})\nLive == <>(x = a)\n====",
    config: "CONSTANTS a = a\nb = b\nINIT Init\nNEXT Next\nSYMMETRY Sym\nPROPERTY Live",
    maxDepth: 3,
    onOutput: () => {},
    onProgress: (event) => {
      if (event.kind === "liveness-initializing") progress.push(event);
    },
  });
  expect(progress).toEqual([
    { kind: "liveness-initializing", isSymmetric: true, isConstrained: false },
  ]);
});

it("evaluates a VIEW on a permuted state at the state's level", () => {
  const outputs: DepthFirstOutput[] = [];
  checkDepthFirst({
    source: `---- MODULE M ----
EXTENDS Integers, TLC
CONSTANT Nodes
VARIABLES step, owner
Init == step = 0 /\\ owner \\in Nodes
Next == step < 3 /\\ step' = step + 1 /\\ owner' \\in Nodes
View == <<TLCGet("level"), owner>>
Symmetry == Permutations(Nodes)
====`,
    config:
      "INIT Init\nNEXT Next\nCONSTANT Nodes = {a, b, c}\nVIEW View\nSYMMETRY Symmetry\nCHECK_DEADLOCK FALSE",
    maxDepth: 6,
    onOutput: (output) => outputs.push(output),
  });
  const messages = outputs.flatMap((output) => (output.kind === "message" ? [output.message] : []));
  expect(messages.at(-1)).toBe("30 states generated, 4 distinct states found.");
});

it("reports an initial conjunct it evaluates whole at the instance that holds it, as TLC's Tool does", () => {
  const outputs: DepthFirstOutput[] = [];
  checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLES x, y\nJ == INSTANCE N WITH k <- 0\nSpec == x = 0 /\\ y = 0 /\\ J!Bad /\\ [][UNCHANGED <<x, y>>]_<<x, y>>\n====\n",
    config: "SPECIFICATION Spec\n",
    loadModule: (name) =>
      name === "N"
        ? "---- MODULE N ----\nEXTENDS Naturals\nCONSTANT k\nVARIABLES x, y\nSum == 1 + 1\nBad == x + 1\nInit == x = k /\\ y = 0\n====\n"
        : undefined,
    maxDepth: 3,
    onOutput: (output) => outputs.push(output),
  });
  expect(outputs.find((output) => output.kind === "message" && output.isError)).toMatchObject({
    message:
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nThe error occurred when TLC was computing initial states.\nThe exception was a java.lang.RuntimeException\n: In computing initial states, TLC expected a boolean expression,\nbut instead found 1.\nline 4, col 1 to line 4, col 27 of module M",
  });
});

const getSecondInitialLines = (next: string, config: string) => {
  const lines: string[] = [];
  checkDepthFirst({
    source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in {0, 1}\n${next}\n====`,
    config,
    maxDepth: 3,
    onOutput: (output) => {
      if (output.kind === "message") lines.push(output.message);
      if (output.kind === "state") lines.push(output.text);
    },
  });
  return lines;
};

it("prints the state that breaks an invariant from the second initial state, where TLC's DFIDWorker#printInvariantTrace prints only State 1", () => {
  expect(
    getSecondInitialLines(
      "Next == x' = x + 2\nInv == x # 3",
      "INIT Init\nNEXT Next\nINVARIANT Inv",
    ),
  ).toEqual([
    "Finished computing initial states: 2 states generated, with 2 of them distinct.",
    "Starting level 2: 2 states generated, 2 distinct states found.",
    "Invariant Inv is violated.",
    "The behavior up to this point is:",
    "x = 1\n",
    "x = 3\n",
    "4 states generated, 4 distinct states found.",
  ]);
});

it("prints a deadlocked second initial state once, where TLC's DFIDWorker#printErrorTrace prints it as State 1 and State 2", () => {
  expect(getSecondInitialLines("Next == x = 0 /\\ x' = 0", "INIT Init\nNEXT Next")).toEqual([
    "Finished computing initial states: 2 states generated, with 2 of them distinct.",
    "Starting level 2: 2 states generated, 2 distinct states found.",
    "Deadlock reached.",
    "The behavior up to this point is:",
    "x = 1\n",
    "3 states generated, 2 distinct states found.",
  ]);
});

const checkDepthFirstLines = (
  definitions: string,
  config: string,
  options: { isContinued: boolean },
) => {
  const lines: string[] = [];
  const exitCode = checkDepthFirst({
    source: `---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\n${definitions}\n====`,
    config: `${config}\nCHECK_DEADLOCK FALSE`,
    maxDepth: 5,
    isContinued: options.isContinued,
    onOutput: (output) => {
      if (output.kind === "message") lines.push(output.message);
      if (output.kind === "state") lines.push(output.text);
      if (output.kind === "nested-expressions") {
        lines.push(`${output.callStack.length} nested expressions`);
      }
    },
  });
  return [exitCode, lines];
};

it.each([
  [
    "invariant",
    "INVARIANT",
    76,
    "Evaluating invariant Early failed.",
    "4 states generated, 3 distinct states found.",
  ],
  [
    "constraint",
    "CONSTRAINT",
    255,
    "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nThe error occurred when TLC was computing the set of next states.\nThe exception was a java.lang.RuntimeException\n: Attempted to check if the value:\n1\nis an element of the integer 3",
    "3 states generated, 1 distinct states found.",
  ],
])(
  "replays the %s that reads a successor's level at that level, as TLC's DFIDModelChecker#doNext does",
  (_title, keyword, exitCode, failure, summary) => {
    const definitions =
      'LOCAL INSTANCE TLC\nInit == x = 0\nNext == \\E k \\in 1..2 : x\' = x + k\nEarly == TLCGet("level") > 1 => x \\in 3';
    expect(
      checkDepthFirstLines(definitions, `INIT Init\nNEXT Next\n${keyword} Early`, {
        isContinued: false,
      }),
    ).toEqual([
      exitCode,
      [
        "Finished computing initial states: 1 states generated, with 1 of them distinct.",
        "Starting level 2: 1 states generated, 1 distinct states found.",
        failure,
        "The behavior up to this point is:",
        "x = 0\n",
        "x = 1\n",
        "2 nested expressions",
        summary,
      ],
    ]);
  },
);

it("checks all entries when the parent shares a view with a different state", () => {
  expect(
    checkDepthFirstLines(
      "Init == x = <<0, 0>>\nNext == IF x[1] = 0 THEN (UNCHANGED x \\/ x' = <<1, 0>> \\/ x' = <<1, 3>>) ELSE x' = [x EXCEPT ![1] = 2]\nView == x[1]\nInv == x \\in [1..2 -> 0..2]",
      "INIT Init\nNEXT Next\nVIEW View\nINVARIANT Inv",
      { isContinued: false },
    ),
  ).toEqual([
    12,
    [
      "Finished computing initial states: 1 states generated, with 1 of them distinct.",
      "Starting level 2: 1 states generated, 1 distinct states found.",
      "Starting level 3: 4 states generated, 2 distinct states found.",
      "Invariant Inv is violated.",
      "The behavior up to this point is:",
      "x = <<0, 0>>\n",
      "x = <<1, 3>>\n",
      "x = <<2, 3>>\n",
      "8 states generated, 3 distinct states found.",
    ],
  ]);
});

it("checks an unchanged string after expanding a parent with the same fingerprint", () => {
  const states: string[] = [];
  const exitCode = checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals\nVARIABLES p, x\nInit == p = 0 /\\ x = "A"\nNext == IF p = 0 THEN (UNCHANGED <<p, x>> \\/ (p\' = 1 /\\ x\' = "A") \\/ (p\' = 1 /\\ x\' = "Ł")) ELSE (p\' = 2 /\\ UNCHANGED x)\nInv == x = "A"\n====',
    config: "INIT Init\nNEXT Next\nINVARIANT Inv",
    maxDepth: 5,
    onOutput: (output) => {
      if (output.kind === "state") states.push(output.text);
    },
  });
  expect(exitCode).toBe(12);
  expect(states).toEqual([
    '/\\ p = 0\n/\\ x = "A"\n',
    '/\\ p = 1\n/\\ x = "Ł"\n',
    '/\\ p = 2\n/\\ x = "Ł"\n',
  ]);
});

it("checks a successor of a state that breaks an invariant under -continue, as TLC's DFIDModelChecker#doNext does", () => {
  const messages: string[] = [];
  const exitCode = checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Integers\nVARIABLES n, m\nInit == n = 0 /\\ m = 0\nNext == \\/ n = 0 /\\ n' = 1 /\\ m' = m\n        \\/ n = 1 /\\ m < 2 /\\ m' = m + 1 /\\ n' = n\nInv == n = 0\n====",
    config: "INIT Init\nNEXT Next\nINVARIANT Inv\nCHECK_DEADLOCK FALSE",
    maxDepth: 5,
    isContinued: true,
    onOutput: (output) => {
      if (output.kind === "message") messages.push(output.message);
      if (output.kind === "state") {
        messages.push((output.number === 1 ? "" : (messages.pop() ?? "")) + output.text);
      }
    },
  });
  expect([exitCode, messages]).toEqual([
    12,
    [
      "Finished computing initial states: 1 states generated, with 1 of them distinct.",
      "Starting level 2: 1 states generated, 1 distinct states found.",
      "Invariant Inv is violated.",
      "The behavior up to this point is:",
      "/\\ m = 0\n/\\ n = 0\n/\\ m = 0\n/\\ n = 1\n",
      "Starting level 3: 2 states generated, 2 distinct states found.",
      "Invariant Inv is violated.",
      "The behavior up to this point is:",
      "/\\ m = 0\n/\\ n = 0\n/\\ m = 0\n/\\ n = 1\n/\\ m = 1\n/\\ n = 1\n",
      "Starting level 4: 4 states generated, 3 distinct states found.",
      "Invariant Inv is violated.",
      "The behavior up to this point is:",
      "/\\ m = 0\n/\\ n = 0\n/\\ m = 0\n/\\ n = 1\n/\\ m = 1\n/\\ n = 1\n/\\ m = 2\n/\\ n = 1\n",
      "Starting level 5: 7 states generated, 4 distinct states found.",
      "10 states generated, 4 distinct states found.",
    ],
  ]);
});

const UNEXPECTED_OVERFLOW =
  "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nSee the User Output or TLC Console for clues to what happened.\nThe exception was a java.lang.StackOverflowError\njava.lang.StackOverflowError";

it.each([
  [
    "the next-state relation",
    "Next == x' = Spin(x)",
    "INIT Init\nNEXT Next",
    ["x = 0\n", UNEXPECTED_OVERFLOW, "0 nested expressions"],
    "1 states generated, 1 distinct states found.",
  ],
  [
    "an invariant",
    "Next == x < 3 /\\ x' = x + 1\nInv == x = 0 \\/ Spin(x) = 0",
    "INIT Init\nNEXT Next\nINVARIANT Inv",
    ["x = 0\n", "x = 1\n", UNEXPECTED_OVERFLOW],
    "3 states generated, 2 distinct states found.",
  ],
  [
    "an action property",
    "Next == x < 3 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == [][Spin(x) = 0]_x",
    "SPECIFICATION Spec\nPROPERTY Prop",
    ["x = 0\n", "x = 1\n", UNEXPECTED_OVERFLOW, "0 nested expressions"],
    "3 states generated, 2 distinct states found.",
  ],
])(
  "reports a stack overflow in %s again as an unexpected StackOverflowError under -continue, as TLC's DFIDWorker#run does",
  (_name, definitions, config, behavior, counts) => {
    expect(
      checkDepthFirstLines(
        `RECURSIVE Spin(_)\nSpin(n) == IF n = -1 THEN 0 ELSE Spin(n + 1)\nInit == x = 0\n${definitions}`,
        config,
        { isContinued: true },
      ),
    ).toEqual([
      255,
      [
        "Finished computing initial states: 1 states generated, with 1 of them distinct.",
        "Starting level 2: 1 states generated, 1 distinct states found.",
        "This was a Java StackOverflowError. It was probably the result\nof an incorrect recursive function definition that caused TLC to enter\nan infinite loop when trying to compute the function or its application\nto an element in its putative domain.",
        "The behavior up to this point is:",
        ...behavior,
        counts,
      ],
    ]);
  },
);

it.each([
  [
    "an action property",
    "Next == x < 2 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == [][1 \\div (1 - x') >= 0]_x",
    "SPECIFICATION Spec\nPROPERTY Prop",
    13,
    "Evaluating action property Prop failed.",
    "3 states generated, 2 distinct states found.",
  ],
  [
    "an invariant outside the constraint",
    "Next == x' \\in {x + 1, x + 2}\nInv == x # 1 \\/ 1 \\div 0 = 0\nCon == x # 1",
    "INIT Init\nNEXT Next\nINVARIANT Inv\nCONSTRAINT Con",
    76,
    "Evaluating invariant Inv failed.",
    "5 states generated, 1 distinct states found.",
  ],
])(
  "exits with the status of %s that fails to evaluate again in the replay under -continue, where TLC's DFIDModelChecker#printTrace throws a ClassCastException and TLC exits 255",
  (_name, definitions, config, exitCode, error, counts) => {
    expect(
      checkDepthFirstLines(`Init == x = 0\n${definitions}`, config, { isContinued: true }),
    ).toEqual([
      exitCode,
      [
        "Finished computing initial states: 1 states generated, with 1 of them distinct.",
        "Starting level 2: 1 states generated, 1 distinct states found.",
        error,
        "The behavior up to this point is:",
        "x = 0\n",
        "x = 1\n",
        "3 nested expressions",
        counts,
      ],
    ]);
  },
);

// Deviation from TLC: DFIDModelChecker#printTrace throws a ClassCastException on the main thread after setErrState records the failure the replay finds, so TLC exits with its status, 13, 13 and 12 here.
it.each([
  [
    "an action property that fails to evaluate",
    "Next == x < 2 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == [][1 \\div (1 - x') >= 0]_x",
    "SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Prop",
    ["3 nested expressions", "3 states generated, 2 distinct states found."],
  ],
  [
    "a violated action property",
    "Next == x < 2 /\\ x' = x + 1\nSpec == Init /\\ [][Next]_x\nProp == [][x' # 1]_x",
    "SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Prop",
    ["3 states generated, 2 distinct states found."],
  ],
  [
    "a violated invariant of a later successor",
    "Next == x' \\in {x + 1, x + 2}\nInv2 == x # 2",
    "INIT Init\nNEXT Next\nINVARIANT Inv\nINVARIANT Inv2",
    ["5 states generated, 3 distinct states found."],
  ],
])(
  "exits with the status of an invariant that fails to evaluate when its replay finds %s, and prints nested expressions only for an evaluation error, as TLC's DFIDModelChecker does",
  (_name, definitions, config, ending) => {
    expect(
      checkDepthFirstLines(
        `Init == x = 0\nInv == x # 1 \\/ 1 \\div 0 = 0\n${definitions}`,
        config,
        { isContinued: false },
      ),
    ).toEqual([
      76,
      [
        "Finished computing initial states: 1 states generated, with 1 of them distinct.",
        "Starting level 2: 1 states generated, 1 distinct states found.",
        "Evaluating invariant Inv failed.",
        "The behavior up to this point is:",
        "x = 0\n",
        "x = 1\n",
        ...ending,
      ],
    ]);
  },
);

it("checks the assumptions of a specification without variables and then completes with no initial state, as TLC's DFIDModelChecker does without an initial predicate", () => {
  const outputs: DepthFirstOutput[] = [];
  const printed: string[] = [];
  const exitCode = checkDepthFirst({
    source: "---- MODULE M ----\nEXTENDS Naturals, TLC\nCONSTANT N\nASSUME PrintT(N + 1)\n====",
    config: "CONSTANT N = 3",
    maxDepth: 3,
    onPrint: (text) => printed.push(text),
    onOutput: (output) => outputs.push(output),
  });
  expect([
    exitCode,
    printed,
    outputs.map((output) =>
      output.kind === "message"
        ? `${output.code} ${output.message}`
        : output.kind === "success"
          ? `success ${output.optimistic} ${output.actual}`
          : output.kind,
    ),
  ]).toEqual([
    0,
    ["4"],
    [
      "2208 Finished computing initial states: 0 states generated, with 0 of them distinct.",
      "success 0 0",
      "2204 0 states generated, 0 distinct states found.",
    ],
  ]);
});

const searchTwoInitialStates = (source: string) => {
  const outputs: DepthFirstOutput[] = [];
  const exitCode = checkDepthFirst({
    source,
    config: "INIT Init\nNEXT Next",
    maxDepth: 3,
    onOutput: (output) => outputs.push(output),
  });
  return [
    exitCode,
    outputs.map((output) =>
      output.kind === "message"
        ? `${output.code} ${output.message}`
        : output.kind === "success"
          ? `success ${formatProbability(output.optimistic)} ${formatProbability(output.actual)}`
          : output.kind,
    ),
  ];
};

it("reports the distance of two fingerprints that share a negative low word, which TLC's MemFPIntSet#checkFPs reads as equal before it divides by zero", () => {
  expect(
    searchTwoInitialStates(
      "---- MODULE M ----\nVARIABLES x, y\nInit == \\/ x = 0 /\\ y = 1\n        \\/ x = 27370 /\\ y = 42572\nNext == UNCHANGED <<x, y>>\n====",
    ),
  ).toEqual([
    0,
    [
      "2208 Finished computing initial states: 2 states generated, with 2 of them distinct.",
      "2205 Starting level 2: 2 states generated, 2 distinct states found.",
      "success 2.2E-19 2.2E-19",
      "2204 4 states generated, 2 distinct states found.",
    ],
  ]);
});

it("reports the distance of two fingerprints with different negative low words, which TLC's MemFPIntSet#checkFPs measures by their low words alone as 2.2E-8", () => {
  expect(
    searchTwoInitialStates(
      "---- MODULE M ----\nVARIABLES x, y\nInit == \\/ x = 0 /\\ y = 1\n        \\/ x = 0 /\\ y = 4\nNext == UNCHANGED <<x, y>>\n====",
    ),
  ).toEqual([
    0,
    [
      "2208 Finished computing initial states: 2 states generated, with 2 of them distinct.",
      "2205 Starting level 2: 2 states generated, 2 distinct states found.",
      "success 2.2E-19 1.1E-19",
      "2204 4 states generated, 2 distinct states found.",
    ],
  ]);
});

it("reports a positive probability for two fingerprints in a bucket that differ by 2^63, where TLC's MemFPIntSet#checkFPs takes Math.abs(Long.MIN_VALUE)", () => {
  expect(
    searchTwoInitialStates(
      "---- MODULE M ----\nVARIABLES x, y, z\nInit == \\/ x = 0 /\\ y = 0 /\\ z = 0\n        \\/ x = 3424530 /\\ y = 1985122 /\\ z = 1350749\nNext == UNCHANGED <<x, y, z>>\n====",
    ),
  ).toEqual([
    0,
    [
      "2208 Finished computing initial states: 2 states generated, with 2 of them distinct.",
      "2205 Starting level 2: 2 states generated, 2 distinct states found.",
      "success 2.2E-19 1.1E-19",
      "2204 4 states generated, 2 distinct states found.",
    ],
  ]);
});

const checkPostcondition = (config: string, maxDepth: number) => {
  const prints: string[] = [];
  const messages: string[] = [];
  const exitCode = checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLE x\nInit == x = 0\nNext == x < 2 /\\ x\' = x + 1\nNever == x = 7\nPost == TLCGet("level") < 0\nStats == PrintT(<<TLCGet("level"), TLCGet("diameter"), TLCGet("stats").generated, TLCGet("stats").distinct, TLCGet("stats").queue>>)\nBad == x = 1 => CHOOSE v \\in {} : TRUE\n====',
    config: `INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n${config}`,
    maxDepth,
    onPrint: (text) => prints.push(text),
    onOutput: (output) => {
      if (output.kind === "message") messages.push(output.message);
      if (output.kind === "success") messages.push("success");
    },
  });
  return [exitCode, prints, messages];
};

const NEVER_WITNESSED =
  "The _POSSIBLE predicate Never at line 6, col 10 to line 6, col 14 of module M was never witnessed.\nOthers may be unwitnessed too; only witnessed predicates appear with a\nnon-zero count in the record printed above.\nSee https://explain.tlapl.us/possible-conditions for additional details.";

const POST_FALSE = "Postcondition Post at line 7, col 9 to line 7, col 27 of module M is false.";

const LEVELS = [
  "Finished computing initial states: 1 states generated, with 1 of them distinct.",
  "Starting level 2: 1 states generated, 1 distinct states found.",
  "Starting level 3: 2 states generated, 2 distinct states found.",
];

const LEVEL_4 = "Starting level 4: 4 states generated, 3 distinct states found.";

it.each([
  [
    "_POSSIBLE Never",
    3,
    ["[Never |-> 0]"],
    [NEVER_WITNESSED, "4 states generated, 3 distinct states found."],
  ],
  [
    "_POSSIBLE Never",
    9,
    ["[Never |-> 0]"],
    [LEVEL_4, NEVER_WITNESSED, "6 states generated, 3 distinct states found."],
  ],
  ["POSTCONDITION Post", 3, [], [POST_FALSE, "4 states generated, 3 distinct states found."]],
  [
    "POSTCONDITION Post",
    9,
    [],
    [LEVEL_4, POST_FALSE, "6 states generated, 3 distinct states found."],
  ],
])(
  "fails %s under -dfid %i as model checking does, where TLC's DFIDModelChecker checks no postconditions",
  (config, maxDepth, prints, messages) => {
    expect(checkPostcondition(config, maxDepth)).toEqual([10, prints, [...LEVELS, ...messages]]);
  },
);

it.each([
  ["overflows the stack", "Rec(0) = 1", RangeError],
  ["runs out of memory", "[i \\in 1 .. 134217729 |-> 0] # <<>>", TlaOutOfMemoryError],
])(
  "prints the statistics before a postcondition that %s under -dfid, as model checking does",
  (_title, post, error) => {
    const messages: string[] = [];
    expect(() =>
      checkDepthFirst({
        source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nRECURSIVE Rec(_)\nRec(n) == Rec(n + 1) + 1\nInit == x = 0\nNext == x < 2 /\\ x' = x + 1\nPost == ${post}\n====`,
        config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\nPOSTCONDITION Post",
        maxDepth: 9,
        onOutput: (output) => {
          if (output.kind === "message") messages.push(output.message);
        },
      }),
    ).toThrow(error);
    expect(messages).toEqual([...LEVELS, LEVEL_4, "6 states generated, 3 distinct states found."]);
  },
);

it("reports running out of memory in the initial states as too many of them, as TLC's DFIDModelChecker does", () => {
  const messages: string[] = [];
  const exitCode = checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x \\in [1 .. 2147483647 -> {1}]\nNext == x' = x\n====",
    config: "INIT Init\nNEXT Next",
    maxDepth: 3,
    onOutput: (output) => {
      if (output.kind === "message") messages.push(output.message);
    },
  });
  expect([exitCode, messages]).toEqual([
    255,
    ["Out Of Memory. There are probably too many initial states."],
  ]);
});

it("evaluates a postcondition under -dfid with the -1 that TLCGet reports for DFID's statistics", () => {
  expect(checkPostcondition("POSTCONDITION Stats", 9)).toEqual([
    0,
    ["<<0, -1, -1, -1, -1>>"],
    [...LEVELS, LEVEL_4, "success", "6 states generated, 3 distinct states found."],
  ]);
});

it("stops at a _POSSIBLE predicate that fails under -dfid as TLC's DFIDWorker stops at the constraint that tracks it", () => {
  expect(checkPostcondition("_POSSIBLE Bad", 9)).toEqual([
    255,
    [],
    [
      "Finished computing initial states: 1 states generated, with 1 of them distinct.",
      "Starting level 2: 1 states generated, 1 distinct states found.",
      "TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\nThe error occurred when TLC was computing the set of next states.\nThe exception was a java.lang.RuntimeException\n: Attempted to compute the value of an expression of form\nCHOOSE x \\in S: P, but no element of S satisfied P.\nline 9, col 17 to line 9, col 38 of module M",
      "The behavior up to this point is:",
      "3 states generated, 1 distinct states found.",
    ],
  ]);
});

it("ranks the seed and fingerprint polynomial of the config record TLC creates with the checker", () => {
  const printed: string[] = [];
  checkDepthFirst({
    source:
      '---- MODULE M ----\nEXTENDS Naturals, Sequences, TLC\nVARIABLE x\nASSUME PrintT({ToString(1 + 6), ToString(1 + 4), ToString(1 + 2)})\nASSUME PrintT({"-79925955" \\o "1", "-79925955" \\o "65342442794"})\nASSUME PrintT({"bf" \\o "x", "bf" \\o "s", "simulat" \\o "f", "simulat" \\o "e", "rando" \\o "n", "rando" \\o "m"})\nInit == x = 0\nNext == UNCHANGED x\n====',
    config: "INIT Init\nNEXT Next",
    maxDepth: 2,
    seed: 5n,
    onPrint: (text) => printed.push(text),
    onOutput: () => {},
  });
  expect(printed).toEqual([
    '{"5", "7", "3"}',
    '{"-7992595565342442794", "-799259551"}',
    '{"bfs", "bfx", "simulatf", "simulate", "randon", "random"}',
  ]);
});

it("prints what a lazy value of a later state prints after the states before it, as TLC's DFIDModelChecker#printTrace formats one state at a time", () => {
  const lines: string[] = [];
  const exitCode = checkDepthFirst({
    source:
      "---- MODULE M ----\nEXTENDS Naturals, TLC\nVARIABLES a, b\nInit == a = 0 /\\ b = 0\nNext == a = 0 /\\ a' = [p \\in 2 |-> 1] /\\ b' = {s \\in SUBSET {1} : PrintT(s)}\n====",
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE",
    maxDepth: 3,
    onPrint: (text) => lines.push(text),
    onOutput: (output) => {
      if (output.kind === "state") lines.push(output.text);
    },
  });
  expect([exitCode, lines]).toEqual([
    255,
    [
      "/\\ a = 0\n/\\ b = 0\n",
      "{}",
      "{1}",
      "/\\ a = [p \\in 2 |-> <expression 1>]\n/\\ b = {{}, {1}}\n",
    ],
  ]);
});

it.each([
  [
    "the initial states",
    "x \\in 1..2 /\\ {k \\in 1..2000000 : TRUE} # {}",
    "x' = x",
    false,
    ["The error occurred when TLC was computing initial states."],
  ],
  [
    "the next states",
    "x = 0",
    "x' = 1 /\\ {k \\in 1..2000000 : TRUE} # {}",
    false,
    ["The error occurred when TLC was computing the set of next states."],
  ],
  [
    "the next states under -continue",
    "x = 0",
    "x' = 1 /\\ {k \\in 1..2000000 : TRUE} # {}",
    true,
    [
      "The error occurred when TLC was computing the set of next states.",
      "See the User Output or TLC Console for clues to what happened.",
    ],
  ],
])(
  "names the exception class of a set too large for %s, as TLC's DFIDModelChecker does",
  (_part, init, next, isContinued, reasons) => {
    const messages: string[] = [];
    checkDepthFirst({
      source: `---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == ${init}\nNext == ${next}\n====`,
      config: "INIT Init\nNEXT Next",
      maxDepth: 3,
      isContinued,
      onOutput: (output) => {
        if (output.kind === "message") messages.push(output.message);
      },
    });
    expect(messages.filter((message) => message.startsWith("TLC threw"))).toEqual(
      reasons.map(
        (reason) =>
          `TLC threw an unexpected exception.\nThis was probably caused by an error in the spec or model.\n${reason}\nThe exception was a util.WrongInvocationException\n: Attempted to construct a set with too many elements (>1000000).`,
      ),
    );
  },
);
