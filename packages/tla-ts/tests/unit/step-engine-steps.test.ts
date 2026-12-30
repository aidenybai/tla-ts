import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";
import type { CheckSettings, EngineResult, Mode } from "./step-engine-harness";

const harness = createStepEngineHarness();

const getEntries = (result: EngineResult, hook: string) =>
  result.entries.find((entry) => entry[0] === hook)?.[1] ?? 0;

const checkInAllModes = async (source: string, settings: CheckSettings = {}) => {
  const checkIn = (mode: Mode) =>
    harness.checkModel(source, mode, undefined, undefined, {
      ...settings,
      config: "CHECK_DEADLOCK FALSE",
    });
  const plain = await checkIn("off");
  const native = await checkIn("on");
  for (const result of [
    native,
    await checkIn("differential"),
    await checkIn("differential-nested"),
  ]) {
    expect(getCounts(result)).toEqual(getCounts(plain));
    expect(result.trace).toEqual(plain.trace);
    expect(result.locations).toEqual(plain.locations);
    expect(result.notes).toEqual(native.notes);
  }
  return native;
};

describe("decides a step natively", () => {
  const COUNTER = `let count = 0;
export const next = (by: 1 | 2) => {
  if (count + by <= 4) count += by;
};
export const holds = () => count <= 4;
`;

  it.each([
    ["StepOf", true],
    ["FaultActionOf", false],
  ])("in %s for a call that writes and for one that doesn't", async (operator, isStrict) => {
    const native = await checkInAllModes(COUNTER, { isStrict });
    expect(getCounts(native)).toEqual(["success", 5, 8, undefined]);
    expect(getEntries(native, operator)).toBe(10);
  });

  it("where a call writes the value a variable has", async () => {
    const native = await checkInAllModes(
      `let count = 0;\nexport const same = () => {\n  count = 0;\n};\n`,
    );
    expect(getCounts(native)).toEqual(["success", 1, 2, undefined]);
  });

  it("where a call keeps a value from Math.random", async () => {
    const native = await checkInAllModes(`let key = 0;
let isDrawn = false;
export const draw = () => {
  if (isDrawn) return;
  isDrawn = true;
  key = Math.random();
};
export const holds = () => typeof key === "number";
`);
    expect(getCounts(native)).toEqual(["success", 2, 2, undefined]);
    expect(getEntries(native, "StepOf")).toBe(2);
  });

  it.each([
    [false, 6, 16],
    [true, 18, 52],
  ])(
    "where a call leaves a timer or a promise, with waiting timers %s",
    async (isWaiting, distinct, generated) => {
      const native = await checkInAllModes(
        `let count = 0;
let release: (() => void) | undefined;
export const later = () => {
  setTimeout(() => {
    count = (count + 1) % 3;
  }, 10);
};
export const soon = () => {
  void Promise.resolve().then(() => {
    if (count === 5) count = 0;
  });
};
export const never = () => {
  void new Promise(() => {});
};
export const wait = () => {
  if (release) return;
  void new Promise<void>((resolve) => {
    release = resolve;
  }).then(() => {
    count = (count + 1) % 3;
  });
};
export const finish = () => {
  release?.();
  release = undefined;
};
export const holds = () => count < 3;
`,
        { isWaiting },
      );
      expect(getCounts(native)).toEqual(["success", distinct, generated, undefined]);
    },
  );
});

describe("names only the function that starts a task or throws", () => {
  const getModel = (last: string) => `let count = 0;
export const next = () => {
  count = (count + 1) % 3;
};
export const wait = () => {
  if (count === 1) setImmediate(() => {});
};
export const reset = () => {
  count = 0;
};
export const stay = () => {
  if (count === 5) count = 0;
};
export const last = () => {
  ${last}
};
`;

  it.each([
    ["in a check that finds no error", "count = 0;", "success", ["wait: immediate"]],
    [
      "where a later call throws",
      'if (count === 2) throw new Error("late");',
      "success",
      ["wait: immediate", "last: throw"],
    ],
    [
      "where the same call throws",
      'if (count === 2) {\n    setImmediate(() => {});\n    throw new Error("late");\n  }',
      "success",
      ["wait: immediate", "last: immediate", "last: throw"],
    ],
    [
      "where a later call stops and the tracing evaluator runs it again",
      'if (count === 2) void fetch("http://localhost");',
      "error",
      ["wait: immediate"],
    ],
    [
      "where a call that starts a task stops",
      'setImmediate(() => {});\n  if (count === 2) void fetch("http://localhost");',
      "error",
      ["last: immediate", "wait: immediate"],
    ],
  ])("%s", async (_title, last, status, notes) => {
    const native = await checkInAllModes(getModel(last), {
      isStrict: false,
      isWaiting: false,
    });
    expect(native.status).toBe(status);
    expect(native.notes).toEqual(notes);
  });
});

describe("runs a call once where it leaves the step to JS.tla", () => {
  it("where the call throws an error that isn't a fault", async () => {
    const native = await checkInAllModes(
      `let count = 0;
export const next = () => {
  if (count === 2) throw new RangeError("too many");
  count += 1;
};
export const reset = () => {
  count = 0;
  if (count === 0) throw new Error("wrote first");
};
`,
      { isStrict: false },
    );
    expect(getCounts(native)).toEqual(["success", 3, 6, undefined]);
    expect(getEntries(native, "ActionCall")).toBe(6);
    expect(getEntries(native, "FaultActionOf")).toBe(2);
  });

  it.each([true, false])(
    "where the call throws a fault, with strict throws %s",
    async (isStrict) => {
      const native = await checkInAllModes(
        `let count = 0;
export const next = (by: 1 | 2) => {
  count += by;
  const list: any = count === 4 ? undefined : [];
  list.push(1);
};
`,
        { isStrict },
      );
      expect(native.message).toContain("Cannot read properties of undefined");
    },
  );

  it("without leaving the call to a later step where JS.tla's step ends before its first call", async () => {
    const source = `let count = 0;
export const next = () => {
  count = (count + 1) % 3;
};
export const fail = (by: 1 | 2) => {
  if (count < 5) throw new RangeError(String(by));
};
`;
    const runs = "ModelRuns(converted.s, name, converted.args)}";
    const change: [string, string] = [
      runs,
      `(IF Len(converted.args) = 1 THEN {} ELSE ${runs.slice(0, -1)})}
NextReturns == \\A r \\in ModelRuns(heap, <<110, 101, 120, 116>>, <<>>) : r.c.type # "throw"`,
    ];
    const checkIn = (mode: Mode) =>
      harness.checkModel(source, mode, undefined, change, {
        config: "CHECK_DEADLOCK FALSE\nINVARIANT NextReturns",
      });
    const native = await checkIn("on");
    expect(getCounts(native)).toEqual(["success", 3, 4, undefined]);
    expect(getCounts(native)).toEqual(getCounts(await checkIn("off")));
  });

  it("where the call reads the clock", async () => {
    const native = await checkInAllModes(`let last = 0;
let count = 0;
export const run = () => {
  const now = Date.now();
  if (now - last > 100) {
    last = now;
    count = (count + 1) % 3;
  }
};
export const holds = () => count < 3;
`);
    expect(native.status).toBe("success");
    expect(getEntries(native, "StepOf")).toBe(0);
    expect(getEntries(native, "ActionCall")).toBe(3 * native.distinct);
  });

  it("where the call reads a value from Math.random", async () => {
    const native = await checkInAllModes(`let picked = 0;
export const pick = () => {
  picked = Math.random() < 0.5 ? 1 : 2;
};
export const holds = () => picked < 3;
`);
    expect(native.message).toContain("tla-ts can't read a value made from Math.random");
  });
});

describe("keeps what an exit means", () => {
  const getExit = (body: string) => `let count = 0;
export const next = () => {
  ${body}
  if (count < 3) count += 1;
};
export const holds = () => count <= 3;
`;

  it("for a call that exits and writes nothing, which is a step to the same state", async () => {
    const native = await checkInAllModes(getExit("if (count === 2) process.exit(0);"));
    expect(getCounts(native)).toEqual(["success", 3, 4, undefined]);
  });

  it("for a call that writes and then exits", async () => {
    const native = await checkInAllModes(
      getExit("if (count === 2) {\n    count = 7;\n    process.exit(0);\n  }"),
    );
    expect(native.message).toContain("changes the state and then calls process.exit");
  });

  it("for a call that exits with a code", async () => {
    const native = await checkInAllModes(getExit("if (count === 2) process.exit(3);"));
    expect(native.status).not.toBe("success");
  });
});

it("keeps a model on the fast path where one action needs JS.tla's step", async () => {
  const source = `let count = 0;
export const next = () => {
  count = Math.min(count + 1, 3);
};
export const parse = () => {
  count = JSON.parse(JSON.stringify([count]))[0];
  structuredClone(count);
};
export const holds = () => count <= 3;
`;
  const native = await checkInAllModes(source, { isLowerable: true });
  expect(native.isLowered).toBe(true);
  expect(getCounts(native)).toEqual(["success", 4, 9, undefined]);
  expect(getEntries(native, "StepOf")).toBeGreaterThan(0);
});

it("ends a step that reads no clock as JS.tla does where it drops or moves a held time", async () => {
  const native = await checkInAllModes(`let first = 0;
let second = 0;
let isOpen = false;
export const open = () => {
  first = Date.now();
  isOpen = true;
};
export const move = () => {
  second = first;
};
export const drop = () => {
  first = 0;
};
export const close = () => {
  if (Date.now() - second > 100) isOpen = false;
};
export const holds = () => typeof isOpen === "boolean";
`);
  expect(native.status).toBe("success");
  expect(getEntries(native, "StepOf")).toBeGreaterThan(0);
});

it("stops where JS.tla stops, at the same place", async () => {
  const native = await checkInAllModes(`let count = 0;
export const next = () => {
  count += 1;
  if (count === 3) console.log(String(Date.now()));
};
`);
  expect(native.message).toContain("tla-ts can't");
  expect(native.locations.length).toBeGreaterThan(3);
});

it("finds a violation with the trace JS.tla gives", async () => {
  const native = await checkInAllModes(`let count = 0;
let label = "a";
export const next = (by: 1 | 2) => {
  count += by;
  label = "x".repeat(count % 3);
};
export const idle = () => {
  if (count > 100) count = 0;
};
export const holds = () => count < 5;
`);
  expect(native.status).toBe("invariant-violation");
  expect(native.trace.length).toBeGreaterThan(2);
});
