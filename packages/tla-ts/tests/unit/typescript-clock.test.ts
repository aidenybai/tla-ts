import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createContext, Script } from "node:vm";
import { Worker } from "node:worker_threads";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createRandom } from "./random";

interface Outcome {
  prints: string[];
  message: string | undefined;
}

const WORKER = `const { register } = require("node:module");
  const { readFileSync } = require("node:fs");
  const { parentPort, workerData } = require("node:worker_threads");
  // HACK: Node strips the types of tla-ts's sources, whose imports leave out the extension.
  register("data:text/javascript," + encodeURIComponent(\`export const resolve = (specifier, context, next) =>
    next(specifier, context).catch((error) => (specifier.startsWith(".") ? next(specifier + ".ts", context) : Promise.reject(error)));\`));
  const loading = Promise.all([
    import(workerData.source + "/parallel.ts"),
    import(workerData.source + "/typescript/spec/compile.ts"),
    import(workerData.source + "/typescript/spec/prepare.ts"),
    import(workerData.source + "/typescript/spec/clock.ts"),
  ]).then(([parallel, compile, prepare, clock]) => ({
    check: parallel.check,
    compileToJsTla: compile.compileToJsTla,
    runtime: prepare.prepareRuntime(workerData.directory),
    steps: [
      "VARIABLE programDone",
      clock.getClockRuns("ApplyTo(RunProgram, t)"),
      "Init ==",
      '  /\\\\ \\\\A r \\\\in ClockRuns(<<>>, InitialState) : PrintT(IF r.c.type = "throw" /\\\\ r.c.value.type = "string" THEN r.c.value.value ELSE <<>>)',
      "  /\\\\ programDone = TRUE",
      "Next == UNCHANGED programDone",
    ].join("\\n"),
  }));
  loading.then(() => parentPort.postMessage({ id: -1 }));
  parentPort.on("message", async (request) => {
    const loaded = await loading;
    try {
      const compiled = loaded.compileToJsTla(readFileSync(request.path, "utf8"), request.path, loaded.runtime, { isModule: true, model: { steps: loaded.steps, entries: [] } });
      const prints = [];
      const result = await loaded.check({ ...compiled, workers: 1, onPrint: (text) => prints.push(text) });
      parentPort.postMessage({ id: request.id, prints, message: result.failure?.message });
    } catch (error) {
      parentPort.postMessage({ id: request.id, prints: [], message: error.message });
    }
  });`;

const worker = new Worker(WORKER, {
  eval: true,
  workerData: {
    source: pathToFileURL(join(import.meta.dirname, "../../src")).href,
    directory: join(import.meta.dirname, "../../ecmascript"),
  },
  resourceLimits: { stackSizeMb: 256 },
});
worker.unref();
const directory = mkdtempSync(join(tmpdir(), "tla-ts-clock-"));
afterAll(() => {
  rmSync(directory, { recursive: true });
  return worker.terminate();
});

const pending = new Map<number, (outcome: Outcome) => void>();
const ready = new Promise((resolve) => {
  worker.on("message", (message: Outcome & { id: number }) =>
    message.id === -1 ? resolve(undefined) : pending.get(message.id)?.(message),
  );
});
beforeAll(() => ready);

let requests = 0;
const checkBranches = (source: string) =>
  new Promise<Outcome>((resolve) => {
    requests += 1;
    const path = join(directory, `program${requests}.js`);
    writeFileSync(path, source);
    pending.set(requests, resolve);
    worker.postMessage({ id: requests, path });
  });

const getBranches = (outcome: Outcome) =>
  new Set(
    outcome.prints.map((text) =>
      String.fromCharCode(...[...text.matchAll(/\d+/g)].map((match) => Number(match[0]))),
    ),
  );

const createUnitRandom = (seed: number) => {
  const random = createRandom(seed);
  return () => random() / 4294967296;
};

type Clock = "perf" | "date";

interface Program {
  clock: Clock;
  reads: number;
  constants: number[];
  source: string;
}

const CONSTANTS = [0, 1, 5, 250, 1000, 5000, 2 ** 30, -5];
const RELATIONS = ["<", "<=", ">", ">=", "===", "!=="];

const pickFrom = <Item>(random: () => number, items: readonly Item[]) =>
  items[Math.floor(random() * items.length)];

const createProgram = (random: () => number, clock: Clock): Program => {
  const pick = <Item>(items: readonly Item[]) => pickFrom(random, items);
  const reads = 2 + Math.floor(random() * 3);
  const read = clock === "perf" ? "performance.now()" : "Date.now()";
  const lines = Array.from({ length: reads }, (_value, index) => `const t${index} = ${read};`);
  const values = Array.from({ length: reads }, (_value, index) => `t${index}`);
  const constants = new Set<number>();
  const compares = 1 + Math.floor(random() * 3);
  for (let index = 0; index < compares; index++) {
    if (random() < 0.6) {
      const constant = pick(CONSTANTS);
      constants.add(constant);
      const name = `v${index}`;
      lines.push(
        random() < 0.5
          ? `const ${name} = ${pick(values)} + ${constant};`
          : `const ${name} = ${pick(values)} - ${pick(values)};`,
      );
      values.push(name);
    }
    const constant = pick(CONSTANTS);
    const right = random() < 0.5 ? String(constant) : pick(values);
    if (right === String(constant)) constants.add(constant);
    lines.push(`o += (${pick(values)} ${pick(RELATIONS)} ${right}) ? "1" : "0";`);
  }
  return {
    clock,
    reads,
    constants: [...constants],
    source: ['let o = "";', ...lines, "throw o;"].join("\n"),
  };
};

const PERF_TOP = 2 ** 64 / 1e6;

const DATE_TOP = 8.64e15;

const createTimeline = (random: () => number, program: Program) => {
  const pick = <Item>(items: readonly Item[]) => pickFrom(random, items);
  const isDate = program.clock === "date";
  const constants = [...program.constants, 0, 1];
  const nudge = (value: number) =>
    value +
    pick([0, 0, 1, -1, 0.5, Number.EPSILON * Math.abs(value), -Number.EPSILON * Math.abs(value)]);
  const times: number[] = [];
  for (let index = 0; index < program.reads; index++) {
    const magnitude = 2 ** Math.floor(random() * (isDate ? 53 : 45));
    const anchor = pick([
      pick(constants),
      random() * 2000,
      magnitude,
      magnitude * (1 + random()),
      index === 0 ? 0 : pick(times) + pick(constants),
      index === 0 ? 0 : times[index - 1],
    ]);
    const value = nudge(isDate && random() < 0.3 ? -anchor : anchor);
    times.push(
      isDate
        ? // Node's Date.now() never gives -0, as Math.round does from -0.5 to 0.
          Math.round(Math.max(-DATE_TOP, Math.min(DATE_TOP, value))) + 0
        : Math.min(PERF_TOP, Math.max(0, value)),
    );
  }
  return isDate ? times : times.sort((left, right) => left - right);
};

const createRunner = (source: string) => {
  const script = new Script(`(() => {\n${source}\n})();`);
  let times: number[] = [];
  let index = 0;
  const clock = { now: () => times[index++] };
  const context = createContext({ performance: clock, Date: clock });
  return (timeline: number[]) => {
    times = timeline;
    index = 0;
    try {
      script.runInContext(context);
    } catch (error) {
      return String(error);
    }
    return "";
  };
};

const TIMELINES = 4000;

const checkProgram = async (seed: number, program: Program, toRead = (time: number) => time) => {
  const random = createUnitRandom(seed);
  const outcome = await checkBranches(program.source);
  if (outcome.message !== undefined) return { source: program.source, stop: outcome.message };
  const branches = getBranches(outcome);
  const run = createRunner(program.source);
  const concrete = new Set(
    Array.from({ length: TIMELINES }, () => run(createTimeline(random, program).map(toRead))),
  );
  return {
    source: program.source,
    unexplored: [...concrete].filter((outcomeText) => !branches.has(outcomeText)),
    unwitnessed: [...branches].filter((branch) => !concrete.has(branch)),
  };
};

describe("forks a check at each comparison of the host's clock's times that Node's doubles leave open", () => {
  describe.each(["perf", "date"] as const)("of %s reads", (clock) => {
    it.each(Array.from({ length: 8 }, (_value, index) => index + 1))(
      "explores each outcome Node's doubles reach in program %i",
      async (seed) => {
        const random = createUnitRandom(seed * 7919 + (clock === "perf" ? 0 : 1));
        const result = await checkProgram(seed, createProgram(random, clock));
        expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
      },
    );
  });
});

const ROUNDED: Program[] = [
  {
    clock: "perf",
    reads: 1,
    constants: [5000],
    source:
      'let o = "";\nconst t0 = performance.now();\nconst v0 = t0 + 5000;\no += (v0 - t0 > 5000) ? "1" : "0";\no += (v0 - t0 < 5000) ? "1" : "0";\nthrow o;',
  },
  {
    clock: "perf",
    reads: 1,
    constants: [5000],
    source:
      'let o = "";\nconst t0 = performance.now();\nconst v0 = t0 + 5000;\no += (v0 - 5000 === t0) ? "1" : "0";\nthrow o;',
  },
];

describe("forks a check where Node rounds a sum of the host's clock's times", () => {
  it.each(ROUNDED.map((program, index) => [index + 1, program] as const))(
    "explores each outcome Node's rounding reaches in program %i",
    async (_index, program) => {
      const result = await checkProgram(1, program);
      expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
    },
  );
});

const FRACTIONS: Program[] = [
  {
    clock: "perf",
    reads: 2,
    constants: [0.5, 0.25],
    source:
      'let o = "";\nconst t0 = performance.now();\nconst t1 = performance.now();\no += (t1 - t0 < 0.5) ? "1" : "0";\no += (0.25 >= t1 - t0) ? "1" : "0";\nthrow o;',
  },
  {
    clock: "date",
    reads: 2,
    constants: [0.5],
    source:
      'let o = "";\nconst t0 = Date.now();\nconst t1 = Date.now();\no += (t0 === 0.5) ? "1" : "0";\no += (t1 - t0 !== 0.5) ? "1" : "0";\no += (t0 < 0.5) ? "1" : "0";\nthrow o;',
  },
];

describe("forks a check where the host's clock's times meet a fraction of a millisecond", () => {
  it.each(FRACTIONS.map((program, index) => [index + 1, program] as const))(
    "explores each outcome Node reaches in program %i",
    async (_index, program) => {
      const result = await checkProgram(1, program);
      expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
    },
  );
});

const getWholeNanoseconds = (time: number) => Math.round(time * 1e6) / 1e6;

const NANOSECONDS: [string, Program][] = [
  [
    "one read and a time between two nanoseconds",
    {
      clock: "perf",
      reads: 1,
      constants: [5.001953125],
      source:
        'let o = "";\nconst t0 = performance.now();\no += t0 <= 5.001953125 ? "1" : "0";\no += t0 === 5.001953125 ? "1" : "0";\no += 5.001953125 !== t0 ? "1" : "0";\no += t0 >= 5.001953125 ? "1" : "0";\nthrow o;',
    },
  ],
  [
    "one read and a time half a nanosecond off",
    {
      clock: "perf",
      reads: 1,
      constants: [5.0078125],
      source:
        'let o = "";\nconst t0 = performance.now();\no += t0 === 5.0078125 ? "1" : "0";\no += t0 < 5.0078125 ? "1" : "0";\nthrow o;',
    },
  ],
  [
    "two reads around a time between two nanoseconds",
    {
      clock: "perf",
      reads: 2,
      constants: [5.001953125],
      source:
        'let o = "";\nconst t0 = performance.now();\nconst t1 = performance.now();\no += t0 >= 5.001953125 ? "1" : "0";\no += t1 <= 5.001953125 ? "1" : "0";\no += t0 === t1 ? "1" : "0";\nthrow o;',
    },
  ],
  [
    "one read and whole nanoseconds",
    {
      clock: "perf",
      reads: 1,
      constants: [0.5, 5.015625, 5.001953125],
      source:
        'let o = "";\nconst t0 = performance.now();\no += t0 === 0.5 ? "1" : "0";\no += t0 === 5.015625 ? "1" : "0";\no += t0 === 5.001953125 ? "1" : "0";\nthrow o;',
    },
  ],
  [
    "one read that 25 days round to a time between two nanoseconds",
    {
      clock: "perf",
      reads: 1,
      constants: [2147483648.001953125],
      source:
        'let o = "";\nconst t0 = performance.now();\no += t0 === 2147483648.001953125 ? "1" : "0";\no += t0 < 2147483648.001953125 ? "1" : "0";\nthrow o;',
    },
  ],
  [
    "a clock that the program replaces",
    {
      clock: "perf",
      reads: 1,
      constants: [5],
      source:
        'let o = "";\nconst t0 = performance.now();\nconst fake = { now: () => 5.001953125 };\no += fake.now() === 5.001953125 ? "1" : "0";\nconst { now } = performance;\nperformance.now = fake.now;\no += performance.now() === 5.001953125 ? "1" : "0";\nperformance.now = now;\no += t0 === 5 ? "1" : "0";\nthrow o;',
    },
  ],
];

describe("forks a check only at times that whole nanoseconds of the host's clock give", () => {
  it.each(NANOSECONDS)("explores each outcome Node reaches in %s", async (_name, program) => {
    const result = await checkProgram(1, program, getWholeNanoseconds);
    expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
  });

  it("keeps a difference of two reads that rounding can give", async () => {
    const outcome = await checkBranches(
      'const t0 = performance.now();\nthrow performance.now() - t0 === 5.001953125 ? "1" : "0";',
    );
    expect(outcome.message).toBeUndefined();
    expect(getBranches(outcome)).toEqual(new Set(["0", "1"]));
  });

  it("goes on where only that time is left", async () => {
    const outcome = await checkBranches(
      'const t0 = performance.now();\nif (t0 + 5 > 14.001953125 || t0 - 5 < 6.001953125) throw "0";\nthrow t0 === 10.001953125 ? "1" : "2";',
    );
    expect(outcome.message).toBeUndefined();
    expect(getBranches(outcome)).toEqual(new Set(["0", "1"]));
  });
});

const LOOKUPS = [
  [
    "a switch",
    'switch (t0) {\n  case "0":\n    o += "text";\n  case 0:\n    o += "a";\n    break;\n  default:\n    o += "b";\n  case t1:\n    o += "c";\n    break;\n  case 1000:\n    o += "d";\n}\no += t0 === 1000 ? "1" : "0";\no += t0 < t1 ? "1" : "0";',
  ],
  [
    "a switch in a generator",
    'const pick = function* () {\n  switch (t0) {\n    case yield:\n      o += "a";\n      break;\n    case 1000:\n      o += "b";\n      break;\n    default:\n      o += "c";\n  }\n};\nconst picked = pick();\npicked.next();\npicked.next(t1);\no += t0 === t1 ? "1" : "0";\no += t0 > 1000 ? "1" : "0";',
  ],
  [
    "includes",
    'o += [0, NaN, "5", 1000].includes(t0) ? "1" : "0";\no += [t1, 5].includes(t0) ? "1" : "0";\no += [t0].includes(NaN) ? "1" : "0";\no += t0 === 1000 ? "1" : "0";\no += t0 <= t1 ? "1" : "0";',
  ],
  [
    "indexOf and lastIndexOf",
    'o += [0, t1, 1000, 0].indexOf(t0);\no += [0, t1, 1000, 0].lastIndexOf(t0);\no += [t1, , ...Array(70).fill("5"), 1000].indexOf(t0);\no += [1000, , ...Array(70).fill("5"), t1].lastIndexOf(t0);\no += [t0, t1].indexOf(1000);\no += t0 === t1 ? "1" : "0";',
  ],
  [
    "Object.is",
    'o += Object.is(t0, 0) ? "1" : "0";\no += Object.is(-0, t0) ? "1" : "0";\no += Object.is(t1 - t0, 0) ? "1" : "0";\no += Object.is(t1 - t0, -0) ? "1" : "0";\no += Object.is(0 - t0, -0) ? "1" : "0";\no += Object.is(-(t0 - t0), -0) ? "1" : "0";\no += Object.is(t0, NaN) || Object.is("0", t0) ? "1" : "0";\no += Object.is(t0, t1) ? "1" : "0";\no += t0 === 0 ? "1" : "0";',
  ],
  [
    "a Map",
    'const names = new Map([\n  [0, "a"],\n  ["0", "b"],\n  [t1, "c"],\n]);\no += names.size;\no += names.get(t0);\no += names.has(1000) ? "1" : "0";\nnames.set(t0, "d");\no += [...names.values()].join("");\no += names.delete(0) ? "1" : "0";\no += names.size;\no += names.get(t1);\no += t0 < t1 ? "1" : "0";',
  ],
  [
    "a Set",
    'const seen = new Set([t0, 5]);\no += seen.size;\nseen.add(t1);\no += seen.size;\no += seen.has(0) ? "1" : "0";\no += seen.delete(t1) ? "1" : "0";\no += seen.has(t0) ? "1" : "0";\no += seen.size;\nseen.clear();\no += seen.has(t0) ? "1" : "0";\no += t0 === 5 ? "1" : "0";',
  ],
] as const;

describe("forks a check where a lookup compares the host's clock's times", () => {
  describe.each(["perf", "date"] as const)("of %s reads", (clock) => {
    it.each(LOOKUPS)("explores each outcome Node reaches in %s", async (_name, body) => {
      const read = clock === "perf" ? "performance.now()" : "Date.now()";
      const result = await checkProgram(1, {
        clock,
        reads: 2,
        constants: [5, 1000],
        source: `let o = "";\nconst t0 = ${read};\nconst t1 = ${read};\n${body}\nthrow o;`,
      });
      expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
    });
  });
});

it.each(["-0 - t0", "0 * -t0", "Math.round(-t0)", "-t0 % 1", "-t0"])(
  "stops at %s, whose sign Object.is reads where the time is 0",
  async (expression) => {
    const outcome = await checkBranches(
      `const t0 = performance.now();\nthrow Object.is(${expression}, -0) ? "1" : "0";`,
    );
    expect(outcome.message).toContain("can't read the host's clock");
  },
);

const getSumProgram = (reads: number, body: string): Program => ({
  clock: "perf",
  reads,
  constants: [],
  source: [
    'let o = "";',
    ...Array.from({ length: reads }, (_value, index) => `const t${index} = performance.now();`),
    body,
    "throw o;",
  ].join("\n"),
});

const SUMS = [
  getSumProgram(
    4,
    'let total = -0;\ntotal += t1 - t0;\ntotal += t3 - t2;\no += (0 !== total) ? "1" : "0";\no += (t1 - t0 > 0) ? "1" : "0";\no += (t3 === t2) ? "1" : "0";',
  ),
  getSumProgram(
    4,
    'const inner = (t1 - t0) + (t2 - t1);\nconst outer = inner + (t3 - t2);\no += (0 < outer) ? "1" : "0";\no += (inner === 0) ? "1" : "0";\no += (t3 > t2) ? "1" : "0";',
  ),
];

describe("forks a check where a sum of elapsed times of the host's clock meets zero", () => {
  it.each(SUMS.map((program, index) => [index + 1, program] as const))(
    "explores each outcome Node reaches in program %i",
    async (_index, program) => {
      const result = await checkProgram(1, program);
      expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
    },
  );

  it("takes each way where a sum of elapsed times meets a time other than zero and the outcome changes nothing", async () => {
    const result = await checkProgram(
      1,
      getSumProgram(
        4,
        'let color = ((t1 - t0) + (t3 - t2) < 5) ? "light" : "dark";\ncolor = "";\no += (t1 > t0) ? "1" : "0";',
      ),
    );
    expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
  });

  it("stops where a sum of elapsed times meets a time other than zero", async () => {
    const outcome = await checkBranches(
      getSumProgram(4, 'o += ((t1 - t0) + (t3 - t2) < 5) ? "1" : "0";').source,
    );
    expect(outcome.message).toContain("can't relate a sum of times the host's clock gives");
  });
});

describe("takes each way where the host's clock's times meet a number off its grid", () => {
  it("explores each outcome Node reaches where the times settle the comparison or it changes nothing", async () => {
    const result = await checkProgram(1, {
      clock: "perf",
      reads: 2,
      constants: [0.05, 1],
      source:
        'let o = "";\nconst t0 = performance.now();\nconst t1 = performance.now();\nlet shown = (0.05 < t1 - t0) ? "logged" : "";\nshown = "";\no += (t1 - t0 > 1) ? ((0.05 < t1 - t0) ? "1" : "0") : "2";\nthrow o;',
    });
    expect(result).toEqual({ ...result, unexplored: [], unwitnessed: [] });
  });

  it("stops where the comparison changes what the step does", async () => {
    const outcome = await checkBranches(
      getSumProgram(2, 'o += (t1 - t0 <= 0.05) ? "1" : "0";').source,
    );
    expect(outcome.message).toContain("to a number that isn't a multiple of 2^-9 ms");
  });
});
