import { describe, expect, it } from "vite-plus/test";
import {
  type CheckSettings,
  createStepEngineHarness,
  type EngineResult,
} from "./step-engine-harness";

const late = createStepEngineHarness();
const early = createStepEngineHarness(1);

const DESCEND = `const descend = (depth: number): string => (depth === 0 ? last() : descend(depth - 1));`;

const PROGRAMS: Record<string, { source: string; settings?: CheckSettings }> = {
  "a module that sets what an invariant reads": {
    source: `const last = () => ["b", "a"].sort().map((text) => text.toUpperCase().padStart(3, "-")).join("+");
${DESCEND}
let isBroken = false;
export function invariant(): boolean { return !isBroken; }
export function look(): string { return "seen"; }
isBroken = descend(3) === "--A+--B";
`,
  },
  "a module whose value JS.tla decides": {
    source: `const last = () => JSON.stringify(JSON.parse('{"a":[1,{"b":null}]}'));
${DESCEND}
const found = descend(2);
export const start = (): string => {
  if (found !== '{"a":[1,{"b":null}]}') throw new Error("found " + found);
  return found;
};
`,
  },
  "calls that print a note": {
    source: `const last = () => "b,a".split(",").sort().join("");
${DESCEND}
const found = descend(2);
export const reject = (flag: boolean): string => {
  if (flag) throw new Error("no " + found);
  return found;
};
export const accept = (count: 1 | 2): string => {
  if (count > 1) throw new Error("not " + found);
  return found;
};
`,
    settings: { isStrict: false },
  },
  "actions and an invariant": {
    source: `interface Entry {
  id: number;
  note: string;
}
const log: Entry[] = [];
const seen = new Map<string, number>();
const describe = (id: number): string => {
  seen.set("last", id);
  return \`entry \${id}\`;
};
export const add = (): void => {
  if (log.length >= 2) return;
  log.push({ id: log.length, note: "" });
  log[log.length - 1].note = describe(log.length);
};
export const drop = (): void => {
  const last = log.pop();
  if (last?.id === 5) throw new Error("five");
};
export const invariant = (): boolean => log.every((entry) => entry.note.length === 7);
`,
  },
  "a clock": {
    source: `const startAt = Date.now();
let isLate = false;
export const tick = (): void => {
  if (Date.now() - startAt >= 10) isLate = true;
};
export const reset = (): void => {
  isLate = false;
};
export const invariant = (): boolean => typeof isLate === "boolean";
`,
  },
  "a counter that nothing reads": {
    source: `class Store {
  count = 0;
}
const store = new Store();
export const add = () => {
  store.count++;
};
export const isStore = () => typeof store.count === "number";
`,
    settings: { maxStoredValues: 200_000 },
  },
};
const PARTS = 6;

const getOutcome = (result: EngineResult) => ({
  unfinished: result.fallbacks.filter((entry) => entry[0].endsWith("no finished native code")),
  status: result.status,
  message: result.message,
  distinct: result.distinct,
  generated: result.generated,
  counter: result.counter,
  trace: result.trace,
  prints: result.prints,
});

const isNamedStop = (result: EngineResult) =>
  /StackOverflowError|within 200000 stored values/.test(result.message ?? "");

describe("ends as without a stack overflow, or with a named stop, wherever native code overflows", () => {
  describe.each(Object.entries(PROGRAMS))("in %s", (name, program) => {
    const harness = name === "a counter that nothing reads" ? early : late;
    const run = (overflowAt?: number) =>
      harness.checkModel(program.source, "default", undefined, undefined, {
        ...program.settings,
        overflowAt,
      });

    it.each(Array.from({ length: PARTS }, (_value, part) => part + 1))(
      `at each point of part %i of ${PARTS}`,
      async (part) => {
        const expected = await run();
        expect(expected.overflowPoints).toBeGreaterThan(PARTS);
        for (let point = part; point <= expected.overflowPoints; point += PARTS) {
          const result = await run(point);
          if (!isNamedStop(result)) {
            expect({ point, ...getOutcome(result) }).toEqual({ point, ...getOutcome(expected) });
          }
        }
      },
    );
  });
});
