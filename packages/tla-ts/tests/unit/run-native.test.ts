import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import { evaluateStartupDefinitions, getStartupValue } from "../../src/evaluate";
import { createCheckEnvironment } from "../../src/search";
import { type EngineProgram, runNative } from "../../src/step-engine";
import { createConstants, registers } from "../../src/step-engine/engine";

const SYMBOLS = readFileSync(join(import.meta.dirname, "../../ecmascript/JS.tla"), "utf8")
  .match(/^Sym\w+ == Sym\(\d+\)$/gm)
  ?.join("\n");

const SOURCE = `---- MODULE ESRuntime ----
EXTENDS Naturals
CONSTANTS Empty, Absent
VARIABLE x
Undefined == [type |-> "undefined"]
Null == [type |-> "null"]
NoPrivateEnvironment == [type |-> "none"]
True == [type |-> "boolean", value |-> TRUE]
False == [type |-> "boolean", value |-> FALSE]
Sym(id) == [type |-> "symbol", id |-> id]
${SYMBOLS}
Object == [class |-> "ordinary", proto |-> Null, ext |-> TRUE, slots |-> <<>>, privs |-> Empty, props |-> <<>>, keys |-> <<>>]
State == [
  objs |-> [pages |-> <<<<Object>>>>, size |-> 1],
  envs |-> [pages |-> <<>>, size |-> 0],
  envsHeld |-> 0,
  written |-> FALSE,
  writeMark |-> [objects |-> 0, environments |-> 0],
  modules |-> <<>>,
  realms |-> <<[intrinsics |-> <<>>]>>,
  realmId |-> 1,
  exitCode |-> Empty,
  frame |-> <<>>,
  callers |-> <<>>
]
Init == x = 0
Next == x' = x
====`;

const createEngine = () => {
  const specification = createCheckEnvironment(
    parseConfig("CONSTANTS Empty = Empty\nAbsent = Absent\nINIT Init\nNEXT Next"),
    { source: SOURCE },
    () => {},
  ).specification;
  const environment = specification.environment;
  evaluateStartupDefinitions(specification.startupModules, environment);
  const getValue = (key: string) => {
    const definition = environment.definitions.get(key);
    const value = definition && getStartupValue(definition, environment);
    if (value === undefined) throw new Error(`no ${key}`);
    return value;
  };
  const engine: EngineProgram = {
    program: {
      context: { environment, state: undefined, next: undefined, scope: undefined },
      inferred: new Map(),
    },
    constants: createConstants(environment, getValue),
    natives: undefined,
    heap: undefined,
    maxHeapObjects: undefined,
    isComparing: false,
    nativeDepth: 0,
    isInterpreting: false,
  };
  return { engine, state: getValue("State@ESRuntime") };
};

const createRunner = () => {
  const created = createEngine();
  const engine = created.engine;
  const state = created.state;
  const run = (act: () => void) =>
    runNative(
      engine,
      state,
      (natives) => {
        expect(natives.fragments.size).toBe(0);
        expect(engine.program.inferred.size).toBe(0);
        expect(registers.nativeHeap.getClass(1)).toBe("ordinary");
        act();
        return true;
      },
      () => state,
    );
  const overflow = () => {
    engine.natives?.fragments.set("Left", null);
    engine.program.inferred.set("Left", "value");
    registers.nativeHeap.objectClass[1] = "half read";
    throw new RangeError("Maximum call stack size exceeded");
  };
  return { run, overflow, state };
};

describe("starts a run after a stack overflow with a new heap, no fragments and no inferred kinds", () => {
  it("in a call from the evaluator", () => {
    const runner = createRunner();
    expect(() => runner.run(runner.overflow)).toThrow(RangeError);
    expect(runner.run(() => {})).toBe(runner.state);
  });

  it("in a call from another run, which goes on", () => {
    const runner = createRunner();
    const result = runner.run(() => {
      expect(() => runner.run(runner.overflow)).toThrow(RangeError);
      expect(runner.run(() => {})).toBe(runner.state);
    });
    expect(result).toBe(runner.state);
  });
});
