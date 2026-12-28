import { join } from "node:path";
import { scheduler } from "node:timers/promises";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { check, parseModule } from "../../src";
import { desugar } from "../../src/contracts/desugar";
import { checkDepthFirst } from "../../src/dfid";
import { TlaSequenceLimitError } from "../../src/errors";
import { checkWithClock } from "../../src/parallel";
import { simulate } from "../../src/simulate";
import { compileModelToJsTla } from "../../src/typescript/spec/model";
import { prepareRuntime } from "../../src/typescript/spec/prepare";
import { encodeWorkerModules } from "../../src/typescript/spec/worker-program";
import { createMemorySystem } from "../../src/typescript/system";

const tlaTs: typeof import("../../src") = await import(
  join(import.meta.dirname, "../../dist/index.js")
);

const runtime = prepareRuntime(join(import.meta.dirname, "../../ecmascript"));

const RUNTIME = `---- MODULE Runtime ----
EXTENDS Naturals, TLC, Randomization
Orders(n) == Permutations(1..n) # {}
Picks(n) == RandomSubset(1, {1} \\X (1..n)) # {}
Functions(n) == {} \\in [1..n -> {1}]
Subsets(n) == RandomSubset(1, {1} \\X SUBSET (1..n)) # {}
====`;

const PREPARED_MODULES = [
  {
    name: "Runtime",
    text: RUNTIME,
    tokens: [],
    module: parseModule(RUNTIME),
    levels: undefined,
  },
];

const createSpec = (init: string, next: string, invariant: string, definition = "") => ({
  source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
${definition}
Init == v = 12 /\\ ${init}
Next == v' = v /\\ ${next}
Inv == ${invariant}
====`,
  config: "INIT Init\nNEXT Next\nINVARIANT Inv",
});

const createStepSpec = (setting: string, late: string) => ({
  source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Init == v = 12
Next == v < 14 /\\ v' = v + 1
Late == ${late}
====`,
  config: `INIT Init\nNEXT Next\n${setting}\nCHECK_DEADLOCK FALSE`,
});

const SIMULATION = {
  seed: 1n,
  traceDepth: 3,
  traceCount: 1n,
  aril: 0n,
  isGenerating: false,
  scheduler: "random",
  onSimulation: () => {},
  onProgress: () => {},
} as const;

const getLimitError = (length: number) => new TlaSequenceLimitError(length, 2 ** 27);

describe("a compiled program past V8's array limit", () => {
  it.each([
    ["Orders(v)", 479001600],
    ["Picks(v + 134217717)", 134217729],
    ["Functions(v + 134217717)", 134217729],
    ["Subsets(v + 16)", 2 ** 28],
  ])("stops with the length that %s needs", async (invariant, length) => {
    await expect(
      check({ ...createSpec("TRUE", "TRUE", invariant), preparedModules: PREPARED_MODULES }),
    ).rejects.toThrow(getLimitError(length));
  });

  it("stops where the length is past what a number holds", async () => {
    await expect(
      check({
        ...createSpec("TRUE", "TRUE", "Orders(v + 188)"),
        preparedModules: PREPARED_MODULES,
      }),
    ).rejects.toThrow("tla-ts can't hold a sequence of more than 1e308 elements,");
  });

  const POSITIONS = [
    ["the initial predicate", createSpec("Orders(12)", "TRUE", "TRUE")],
    ["the next-state relation", createSpec("TRUE", "Orders(v)", "TRUE")],
    ["an invariant", createSpec("TRUE", "TRUE", "Orders(v)")],
    ["an invariant after a step", createStepSpec("INVARIANT Late", "v = 13 => Orders(v - 1)")],
    ["an action property", createStepSpec("PROPERTY Late", "[][Orders(v)]_v")],
    ["an assumption", createSpec("TRUE", "TRUE", "TRUE", "ASSUME Orders(12)")],
  ] as const;

  it.each(POSITIONS)("stops model checking in %s", async (_position, spec) => {
    await expect(check({ ...spec, preparedModules: PREPARED_MODULES })).rejects.toThrow(
      getLimitError(479001600),
    );
  });

  it.each(POSITIONS)("stops a depth-first search in %s", (_position, spec) => {
    expect(() =>
      checkDepthFirst({
        ...spec,
        preparedModules: PREPARED_MODULES,
        maxDepth: 3,
        onOutput: () => {},
      }),
    ).toThrow(getLimitError(479001600));
  });

  it.each(POSITIONS)("stops a simulation in %s", (_position, spec) => {
    expect(() => simulate({ ...spec, ...SIMULATION, preparedModules: PREPARED_MODULES })).toThrow(
      getLimitError(479001600),
    );
  });

  it("reports a violation whose alias needs a collection past the limit", async () => {
    const spec = createStepSpec("INVARIANT Early\nALIAS Late", "[order |-> Orders(v)]");
    const result = await check({
      ...spec,
      source: spec.source.replace("Late ==", "Early == v < 13\nLate =="),
      preparedModules: PREPARED_MODULES,
    });
    expect(result.status).toBe("invariant-violation");
    const printed = JSON.stringify(result.violation?.trace);
    expect(printed).toContain("tla-ts can't hold a sequence of 479001600 elements");
    expect(printed).not.toContain("Java heap space");
  });

  const PERIODIC_SPEC = {
    source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Init == v = 0
Next == v < 1000 /\\ v' = v + 1
Late == Orders(12)
====`,
    config: "INIT Init\nNEXT Next\nCHECK_DEADLOCK FALSE\n_PERIODIC Late",
  };

  it("stops model checking in a periodic condition", async () => {
    let now = 0;
    await expect(
      checkWithClock(
        {
          ...PERIODIC_SPEC,
          preparedModules: PREPARED_MODULES,
        },
        { now: () => (now += 1000) },
      ),
    ).rejects.toThrow(getLimitError(479001600));
  });

  it("stops a simulation in a periodic condition", () => {
    expect(() =>
      simulate({ ...PERIODIC_SPEC, ...SIMULATION, preparedModules: PREPARED_MODULES }),
    ).toThrow(getLimitError(479001600));
  });

  it("checks a program that never reads its constant past the limit", async () => {
    const result = await check({
      ...createSpec("TRUE", "TRUE", "TRUE", "Large == Orders(12)"),
      preparedModules: PREPARED_MODULES,
    });
    expect(result.status).toBe("success");
  });

  it("stops where a program reads its constant past the limit", async () => {
    await expect(
      check({
        ...createSpec("TRUE", "TRUE", "Large", "Large == Orders(12)"),
        preparedModules: PREPARED_MODULES,
      }),
    ).rejects.toThrow(getLimitError(479001600));
  });

  it("prints a function past the limit in TLC's lazy form", async () => {
    const printed: string[] = [];
    const result = await check({
      ...createSpec("TRUE", "TRUE", "PrintT([pair \\in {1} \\X (1..134217729) |-> 1])"),
      preparedModules: PREPARED_MODULES,
      onPrint: (text) => printed.push(text),
    });
    expect(result.status).toBe("success");
    expect(printed).toEqual(["[pair \\in ({1} \\X 1..134217729) |-> <expression 1>]"]);
  });

  it("stops on the permutations of a type that TLA.symmetric names", async () => {
    const names = Array.from({ length: 12 }, (_value, index) => `"u${index}"`).join(" | ");
    const source = `import { TLA } from "tla";\nTLA.symmetric<User>();\ntype User = ${names};\nlet last: User | null = null;\nexport const visit = (user: User) => { last = user; };\nexport const holds = () => last !== undefined;\n`;
    const compiled = compileModelToJsTla(
      desugar(source, "users.ts", "check"),
      "users.ts",
      runtime,
      {
        system: createMemorySystem(new Map(), { fileName: "users.ts", source }),
      },
    );
    if (compiled.isScript) throw new Error("Expected a stateful model, got a script");
    await expect(check({ ...compiled, workers: 1, onPrint: () => {} })).rejects.toThrow(
      getLimitError(479001600),
    );
  });
});

describe("a TLA+ spec past V8's array limit", () => {
  const checkWritten = (spec: ReturnType<typeof createSpec>, workers = 1) =>
    tlaTs.check({
      ...spec,
      workers,
      loadModule: (name) => (name === "Runtime" ? RUNTIME : undefined),
    });
  const stopping = createSpec("TRUE", "TRUE", "Orders(v)");

  it.each([
    ["stops", stopping, "rejected"],
    ["succeeds", createSpec("TRUE", "TRUE", "TRUE"), "fulfilled"],
  ])(
    "keeps TLC's message before and after a compiled program that %s",
    async (_outcome, compiledSpec, status) => {
      expect((await checkWritten(stopping)).failure?.message).toContain("Java heap space");
      const [compiled] = await Promise.allSettled([
        tlaTs.check({ ...compiledSpec, preparedModules: PREPARED_MODULES }),
      ]);
      expect(compiled.status).toBe(status);
      expect((await checkWritten(stopping)).failure?.message).toContain("Java heap space");
      await expect(tlaTs.check({ ...stopping, preparedModules: PREPARED_MODULES })).rejects.toThrow(
        getLimitError(479001600),
      );
    },
  );

  it("reports the error of its kind with two workers", async () => {
    let launchedCount = 0;
    const countLaunch = () => launchedCount++;
    process.on("worker", countLaunch);
    onTestFinished(() => {
      process.off("worker", countLaunch);
    });
    const spec = {
      source: `---- MODULE Spec ----
EXTENDS Runtime
VARIABLE v
Init == v \\in {0, 1}
Next == v' = v + 1 /\\ (v < 5 \\/ Orders(v + 7))
====`,
      config: "INIT Init\nNEXT Next",
    };
    await expect(
      tlaTs.check({
        ...spec,
        workers: 2,
        preparedModules: PREPARED_MODULES,
        getWorkerProgram: encodeWorkerModules(PREPARED_MODULES),
      }),
    ).rejects.toThrow(getLimitError(479001600));
    await scheduler.yield();
    const compiledCount = launchedCount;
    expect(compiledCount).toBeGreaterThan(0);
    const written = await checkWritten(spec, 2);
    await scheduler.yield();
    expect(launchedCount).toBeGreaterThan(compiledCount);
    expect(written.failure?.toolMessage).toContain("Java heap space");
  });
});
