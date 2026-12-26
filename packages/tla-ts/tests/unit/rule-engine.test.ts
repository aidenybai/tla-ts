import { describe, expect, it } from "vite-plus/test";
import { createRuleRunner } from "../../src/rule-engine";
import { compileRule } from "../../src/rule-program";
import { UnsupportedRule } from "../../src/rule-syntax";
import { HELPERS } from "../../src/typed-tier-runtime";

const TABLE = Int32Array.from({ length: 64 }, (_value, index) => (index * 37) % 19);

const createRandom = (seed: number) => {
  let state = seed;
  return (limit: number) => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    return (state >>> 8) % limit;
  };
};

const createProgramSource = (random: (limit: number) => number) => {
  const names = ["a", "b", "c"];
  const pick = (items: string[]) => items[random(items.length)];
  const getNumber = (depth: number): string => {
    if (depth === 0) return random(2) === 0 ? pick(names) : String(random(12));
    const next = () => getNumber(depth - 1);
    switch (random(9)) {
      case 0:
        return `H.add(${next()} & 1023, ${next()} & 1023)`;
      case 1:
        return `((${next()} >>> ${random(28) + 1}) & ${2 ** random(6) - 1})`;
      case 2:
        return `((${next()} & ~(15 << ${4 * random(7)})) | (${random(16)} << ${4 * random(7)}))`;
      case 3:
        return `(${next()} ${pick(["&", "|", "^"])} ${next()})`;
      case 4:
        return `T[${next()} & 63]`;
      case 5:
        return `(${getBoolean(depth - 1)} ? ${next()} : ${next()})`;
      case 6:
        return `((${next()} & 255) * ${random(9)} + ((${next()} >>> ${random(20)}) & 15))`;
      case 7:
        return `H.count(${next()})`;
      default:
        return `(1 << (${next()} & 15))`;
    }
  };
  const getBoolean = (depth: number): string => {
    const next = () => getNumber(Math.max(depth - 1, 0));
    if (depth === 0) return `(${next()} ${pick(["===", "!==", "<", "<=", ">", ">="])} ${next()})`;
    switch (random(6)) {
      case 0:
        return `(${getBoolean(depth - 1)} && ${getBoolean(depth - 1)})`;
      case 1:
        return `(${getBoolean(depth - 1)} || ${getBoolean(depth - 1)})`;
      case 2:
        return `!${getBoolean(depth - 1)}`;
      case 3:
        return `((${next()} & T[${random(64)}]) ${pick(["===", "!=="])} 0)`;
      case 4:
        return `(((${random(65536)} >>> ((${next()} >>> 4) & 15)) & 1) !== 0)`;
      default:
        return `(${next()} ${pick(["===", "<"])} ${next()})`;
    }
  };
  const getStatement = (depth: number): string => {
    if (depth === 0) return `emit(${getNumber(2)}, ${getNumber(1)}, c, false);`;
    const inner = () => getStatement(depth - 1);
    switch (random(6)) {
      case 0:
        return `if (${getBoolean(2)}) { ${inner()} } else { ${inner()} }`;
      case 1: {
        const name = `n${names.length}`;
        const code = `{ const ${name} = ${getNumber(2)}; `;
        names.push(name);
        const body = `${inner()} ${inner()} }`;
        names.pop();
        return code + body;
      }
      case 2:
        return `for (let i = ${random(3)}; i <= ${random(5)}; i++) { if (((a >>> i) & 1) !== 0) { ${inner()} } }`;
      case 3:
        return `{ let x = ${getNumber(1)}; if (${getBoolean(1)}) x = ${getNumber(1)}; emit(x, b, c, false); }`;
      case 4:
        return `for (let r = ${getNumber(1)} & 255; r !== 0; r &= r - 1) { emit(r, 31 - Math.clz32(r & -r), c, false); }`;
      default:
        return `if (((x) => { if (${getBoolean(1)}) return x < 9; return ${getBoolean(1)}; })(${getNumber(1)})) { ${inner()} }`;
    }
  };
  return `const a = (state[0] | 0), b = (state[1] | 0), c = (state[2] | 0); ${getStatement(3)} ${getStatement(2)}`;
};

const runRule = (source: string, state: number[]) => {
  const emitted = new Int32Array(3);
  const found: number[][] = [];
  const program = compileRule(source, {
    constants: { H: HELPERS, T: TABLE, Math },
    states: ["state"],
    shapes: [{ kind: "word" }, { kind: "word" }, { kind: "word" }],
  });
  const runner = createRuleRunner(program, emitted, () => found.push([...emitted]));
  runner.registers.set(state);
  runner.run();
  return found;
};

const runCode = (source: string, state: number[]) => {
  const found: number[][] = [];
  // eslint-disable-next-line no-new-func
  const run = new Function("H", "T", "emit", "state", source);
  run(HELPERS, TABLE, (...words: number[]) => found.push(words.slice(0, 3)), state);
  return found;
};

describe("rule engine", () => {
  it("emits the same states as the generated code", () => {
    let compared = 0;
    for (let seed = 1; seed <= 400; seed++) {
      const random = createRandom(seed);
      const source = createProgramSource(random);
      const state = [random(1 << 24), random(4096), random(16)];
      let found: number[][];
      try {
        found = runRule(source, state);
      } catch (error) {
        if (error instanceof UnsupportedRule) continue;
        throw new Error(source, { cause: error });
      }
      expect(found, source).toEqual(runCode(source, state));
      compared++;
    }
    expect(compared).toBeGreaterThan(300);
  });

  it("keeps a variable that a later operation could overwrite", () => {
    const source =
      "const x = state[0] & ~15; const y = x | 3; emit(x, y, x === 16 ? 1 : 2, false);";
    expect(runRule(source, [21, 0, 0])).toEqual([[16, 19, 1]]);
  });

  it("leaves the fast path when an index is outside a constant table", () => {
    const source = "const x = T[state[0]] ?? H.deopt(); emit(x, 0, 0, false);";
    expect(runRule(source, [1, 0, 0])).toEqual([[TABLE[1], 0, 0]]);
    expect(() => runRule(source, [TABLE.length, 0, 0])).toThrow();
    expect(() => runRule(source, [-1, 0, 0])).toThrow();
  });

  it("reads the items of an array", () => {
    const word = { kind: "word" as const };
    const program = compileRule(
      "const v = state[0]; for (let i = 0; i < v.length; i++) emit(v[i] ?? H.deopt(), false); emit(v[3] ?? H.deopt(), false);",
      {
        constants: { H: HELPERS },
        states: ["state"],
        shapes: [{ kind: "array", item: word, fields: [] }],
      },
    );
    const found: number[] = [];
    const emitted = new Int32Array(1);
    const runner = createRuleRunner(program, emitted, () => found.push(emitted[0]));
    runner.references[0] = [5, 6, 7, 8];
    runner.run();
    expect(found).toEqual([5, 6, 7, 8, 8]);
    runner.references[0] = [5, 6, 7];
    expect(() => runner.run()).toThrow();
  });

  it("refuses code that it can't run", () => {
    const scope = { constants: {}, states: ["state"], shapes: [{ kind: "word" as const }] };
    expect(() => compileRule("emit(state[0].slice(), false);", scope)).toThrow(UnsupportedRule);
    expect(() => compileRule("emit(unknown, false);", scope)).toThrow(UnsupportedRule);
    expect(() => compileRule("emit((state[0] & 1) ?? 0, false);", scope)).toThrow(UnsupportedRule);
  });
});
