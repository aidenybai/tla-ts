import { describe, expect, it } from "vite-plus/test";
import { createSetFunctions, type PlainOrder } from "../../src/plain-order";
import { createRuleRunner, type FasterRule, type RuleRunner } from "../../src/rule-engine";
import { Operation, OP_STRIDE } from "../../src/rule-operations";
import { compileRule, type RuleCode } from "../../src/rule-program";
import { MIXED, RuleLevel } from "../../src/rule-plans";
import { UnsupportedRule } from "../../src/rule-syntax";
import { HELPERS, RecPool, type Plain } from "../../src/typed-tier-runtime";

const IS_CLOSURE = false;
const IS_PLAIN = false;
const IS_RULE = true;
const IS_FASTER = true;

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
    switch (random(12)) {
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
      case 8:
        return `H.modulo((${next()} & 4095) - ${random(3000)}, ${random(40) + 1})`;
      case 9:
        return `H.divide((${next()} & 4095) - ${random(3000)}, ${pick(["-1", "-7", "1", "3", "64"])})`;
      case 10:
        return `H.int(${next()})`;
      default:
        return `(1 << (${next()} & 15))`;
    }
  };
  const getBoolean = (depth: number): string => {
    const next = () => getNumber(Math.max(depth - 1, 0));
    if (depth === 0) return `(${next()} ${pick(["===", "!==", "<", "<=", ">", ">="])} ${next()})`;
    switch (random(7)) {
      case 0:
        return `(${getBoolean(depth - 1)} && ${getBoolean(depth - 1)})`;
      case 1:
        return `(${getBoolean(depth - 1)} || ${getBoolean(depth - 1)})`;
      case 2:
        return `!${getBoolean(depth - 1)}`;
      case 3:
        return `((${next()} & T[${random(64)}]) ${pick(["===", "!=="])} 0)`;
      case 5:
        return `H.has(${next()}, (${next()} & 63) - ${random(9)})`;
      case 4:
        return `(((${random(65536)} >>> ((${next()} >>> 4) & 15)) & 1) !== 0)`;
      default:
        return `(${next()} ${pick(["===", "<"])} ${next()})`;
    }
  };
  const getStatement = (depth: number): string => {
    if (depth === 0) return `emit(${getNumber(2)}, ${getNumber(1)}, c, false);`;
    const inner = () => getStatement(depth - 1);
    switch (random(8)) {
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
      case 5:
        return `{ let x = ${getNumber(1)}; for (let r = x & 4095; r !== 0; r &= r - 1) { const y = x; x = ${getNumber(1)} ^ r; emit(x, y, r, false); } emit(x, ${getNumber(1)}, c, false); }`;
      case 6:
        return `{ const x = (${getNumber(1)} & 4095) | ${random(64)}; for (let r = x; r !== 0; r &= r - 1) { emit(r, 31 - Math.clz32(r & -r), x, false); } emit(x, ${getNumber(1)}, c, false); }`;
      default:
        return `if (((x) => { if (${getBoolean(1)}) return x < 9; return ${getBoolean(1)}; })(${getNumber(1)})) { ${inner()} }`;
    }
  };
  return `const a = (state[0] | 0), b = (state[1] | 0), c = (state[2] | 0); ${getStatement(3)} ${getStatement(2)}`;
};

const createArraySource = (random: (limit: number) => number) => {
  const words = ["x", "y", "i"];
  const lists = ["rows"];
  const items = ["row"];
  let count = 0;
  const pick = (names: string[]) => names[random(names.length)];
  const getIndex = () => {
    switch (random(8)) {
      case 0:
        return pick(words);
      case 1:
        return `(${pick(words)}) - 1`;
      case 2:
      case 3:
        return String(random(2));
      default:
        return `${pick(words)} & 1`;
    }
  };
  const getRead = () => {
    if (random(2) === 0) return `(${pick(items)}[${getIndex()}] ?? H.deopt())`;
    return `((${pick(lists)}[${getIndex()}] ?? H.deopt())[${random(2)}] ?? H.deopt())`;
  };
  const getWord = () => {
    if (random(3) !== 0) return getRead();
    return random(2) === 0 ? pick(words) : `${pick(random(2) === 0 ? lists : items)}.length`;
  };
  const getTest = () => {
    const list = pick(random(2) === 0 ? lists : items);
    const index = pick(words);
    switch (random(4)) {
      case 0:
        return `(${index} < 0 || ${index} >= ${list}.length)`;
      case 1:
        return `(${index} >= 0 && ${index} < ${list}.length)`;
      default:
        return `(${getWord()} ${pick(["===", "!==", "<", "<=", ">="])} ${getWord()})`;
    }
  };
  const getStatement = (depth: number): string => {
    const name = `v${count++}`;
    const inner = () => (depth === 0 ? "" : getStatement(depth - 1));
    switch (random(depth === 0 ? 5 : 9)) {
      case 0: {
        const word = getWord();
        words.push(name);
        return `const ${name} = ${word};`;
      }
      case 1: {
        const read = `${pick(lists)}[${getIndex()}]`;
        items.push(name);
        return `const ${name} = ${read} ?? H.deopt();`;
      }
      case 2:
        return `x = ${getWord()} & ${random(4)};`;
      case 3: {
        const list = pick(lists);
        const code = `const ${name} = (() => { const k = ${getIndex()}; if (k < 0 || k >= ${list}.length) H.deopt(); if (${getTest()}) return ${list}; const c = ${list}.slice(); c[k] = [${getWord()}, ${getWord()}]; return c; })();`;
        lists.push(name);
        return code;
      }
      case 4:
        return `emit([${pick(lists)}, [${getWord()}, ${pick(words)}]], false);`;
      default: {
        const scopes = [words.length, lists.length, items.length];
        const restore = () => {
          words.length = scopes[0];
          lists.length = scopes[1];
          items.length = scopes[2];
        };
        const isLoop = random(3) === 0;
        const test = isLoop
          ? `for (let i = 0; i < ${pick(lists)}.length; i++)`
          : `if (${getTest()})`;
        const body = `${test} { ${inner()} ${inner()} }`;
        restore();
        if (isLoop) return body;
        const other = `else { ${inner()} }`;
        restore();
        return `${body} ${other}`;
      }
    }
  };
  const body = Array.from({ length: 6 }, () => getStatement(2)).join(" ");
  return `const rows = state[0]; const row = state[1]; const i = 1; const y = row[0]; let x = row[1]; ${body} emit([rows, [x, y]], false);`;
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
  const first = found.splice(0);
  const faster = createRuleRunner({ ...program, ...program.getFasterCode() }, emitted, () =>
    found.push([...emitted]),
  );
  for (let run = 0; run < 2; run++) {
    found.length = 0;
    faster.registers.set(state);
    faster.run();
    expect(found, source).toEqual(first);
  }
  return first;
};

const runCode = (source: string, state: number[]) => {
  const found: number[][] = [];
  // eslint-disable-next-line no-new-func
  const run = new Function("H", "T", "emit", "state", source);
  run(HELPERS, TABLE, (...words: number[]) => found.push(words.slice(0, 3)), state);
  return found;
};

const READ_ALL =
  "for (let j = 0, b = state[0], p; j < b.length && ((p = b[j]), true); j++) { if (p[0] === 9) r.push(p); } ";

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

  const runEmitter = (source: string, items: Plain[], onState?: (count: number) => void) => {
    const found: Plain[][] = [];
    const taken = new Int32Array(1);
    const program = compileRule(source, {
      constants: { H: HELPERS, C: taken, Math },
      states: ["state"],
      shapes: [{ kind: "array", item: { kind: "word" }, fields: [] }, { kind: "word" }],
      isStateEmitted: true,
    });
    const runner = createRuleRunner(
      program,
      new Int32Array(0),
      () => {},
      (state) => {
        found.push([...state, taken[0]]);
        onState?.(found.length);
      },
    );
    runner.references[0] = items;
    const run = () => {
      try {
        runner.run();
        return undefined;
      } catch (error) {
        return error;
      }
    };
    return { found, run };
  };

  it("hands over every state of a rule that emits many, in order", () => {
    const emitter = runEmitter(
      "for (let i = 0; i < 300; i++) { const n = [i, i + 1]; emit([n, i * 2], false); }",
      [1],
    );
    expect(emitter.run()).toBeUndefined();
    expect(emitter.found).toEqual(
      Array.from({ length: 300 }, (_item, index) => [[index, index + 1], index * 2, 0]),
    );
  });

  it("hands over the states that a rule emitted before it failed", () => {
    const source =
      "for (let i = 0; i < 100; i++) { if (i === 70) H.deopt(); emit([state[0], i], false); }";
    const emitter = runEmitter(source, [1]);
    expect(emitter.run()).toBeDefined();
    expect(emitter.found.map((state) => state[1])).toEqual(
      Array.from({ length: 70 }, (_item, index) => index),
    );
  });

  it("drops the other states once the search stops at one of them", () => {
    const stop = new Error("stop");
    const emitter = runEmitter(
      "for (let i = 0; i < 9; i++) emit([state[0], i], false);",
      [1],
      (count) => {
        if (count === 3) throw stop;
      },
    );
    expect(emitter.run()).toBe(stop);
    expect(emitter.found.map((state) => state[1])).toEqual([0, 1, 2]);
  });

  it("hands over a state before the rule names another action", () => {
    const emitter = runEmitter(
      "C[0] = 1; emit([state[0], 5], false); C[0] = 2; emit([state[0], 6], false);",
      [1],
    );
    emitter.run();
    expect(emitter.found).toEqual([
      [[1], 5, 1],
      [[1], 6, 2],
    ]);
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

  it("packs items, ranks masks and picks subsets as the helpers do", () => {
    const sources = [
      "emit(H.packSet(state[0], state[2] & 3, state[1] & 7, 5, 3, 7), H.packSetBool(state[0], state[2], (state[1] & 1) === 1, 31), H.packSetBool(state[1], state[2] & 3, true, 4), false);",
      "emit(H.rankMask(T, state[1] & 65535), H.subsetMask(H.bits(state[0] & 255), state[1] & ((1 << H.count(state[0] & 255)) - 1)), 0, false);",
    ];
    const random = createRandom(7);
    for (let index = 0; index < 200; index++) {
      const state = [random(1 << 24), random(4096), random(16)];
      for (const source of sources) {
        expect(runRule(source, state), source).toEqual(runCode(source, state));
      }
    }
  });

  it("joins comparisons as the generated code does, whether it stops at the first that fails or not", () => {
    const tests = [
      "(a) === (b)",
      "(b) === (c)",
      "((a >>> 1) & 1) === (c)",
      "(a) !== (2)",
      "((x = x + 1)) === (1)",
      "(H.modulo(a, 2)) === (c)",
    ];
    let compared = 0;
    for (const first of tests) {
      for (const second of tests) {
        for (const operator of ["===", "!=="]) {
          const joined = `(1 & (${first}) & (${second}) & ((c) < (2))) ${operator} 1`;
          const source = `const a = (state[0] | 0), b = (state[1] | 0), c = (state[2] | 0); let x = 0; if (${joined}) emit(a, x, 1); if (!(${joined}) && a > 0) emit(b, x, 2); const u = ${joined}; emit(u ? 1 : 0, x, 3);`;
          for (let bits = 0; bits < 27; bits++) {
            const state = [bits % 3, Math.floor(bits / 3) % 3, Math.floor(bits / 9)];
            expect(runRule(source, state), source).toEqual(runCode(source, state));
            compared++;
          }
        }
      }
    }
    expect(compared).toBe(1944);
  });

  it("evaluates a joined comparison that fails even after one that is false", () => {
    const source =
      "const a = (state[0] | 0), b = (state[1] | 0); emit((1 & ((a) === (b)) & ((H.packSet(a, b, 1, 5, 3, 7)) === (1))) === 1 ? 1 : 0, 0, 0);";
    expect(() => runCode(source, [0, 5, 0])).toThrow();
    expect(() => runRule(source, [0, 5, 0])).toThrow();
  });

  it("fails as the helpers do when a packed item doesn't fit", () => {
    const failures: [string, number[]][] = [
      ["emit(H.packSet(state[0], state[1], state[2], 5, 3, 7), 0, 0, false);", [0, 5, 1]],
      ["emit(H.packSet(state[0], state[1], state[2], 5, 3, 7), 0, 0, false);", [0, -1, 1]],
      ["emit(H.packSet(state[0], state[1], state[2], 5, 3, 7), 0, 0, false);", [0, 4, 8]],
      ["emit(H.packSet(state[0], state[1], state[2], 5, 3, 7), 0, 0, false);", [0, 4, -1]],
      ["emit(H.packSetBool(state[0], state[1], true, 4), 0, 0, false);", [0, 4, 0]],
    ];
    const getFailure = (run: typeof runCode, source: string, state: number[]) => {
      try {
        return run(source, state);
      } catch (error) {
        return error;
      }
    };
    for (const failure of failures) {
      const expected = getFailure(runCode, failure[0], failure[1]);
      expect(Array.isArray(expected)).toBe(false);
      expect(getFailure(runRule, failure[0], failure[1])).toBe(expected);
    }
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

  it("collects what it gives for each state with the word for that state", () => {
    const source = `let bits = 0;
      if ((known & 1) === 0 && next[0] === state[0] + 1 && !(next[0] === state[0])) bits |= 1;
      if ((known & 2) === 0 && next[1].length > state[1].length) bits |= 2;
      return bits;`;
    const program = compileRule(source, {
      constants: { H: HELPERS },
      states: ["next", "state"],
      shapes: [{ kind: "word" }, { kind: "array", item: { kind: "word" }, fields: [] }],
      word: "known",
      isWordReturned: true,
    });
    const states: Plain[][] = [];
    for (let index = 0; index < 60; index++) {
      states.push([index % 4, index % 3 === 0 ? [1, 2] : [1]]);
    }
    const order = Int32Array.from(states, (_state, index) => (index * 7) % states.length);
    const known = Int32Array.from(states, (_state, index) => index % 5);
    const results = new Int32Array(states.length);
    const runner = createRuleRunner(program, new Int32Array(0), () => {});
    runner.registers[2] = 1;
    runner.references[3] = [1];
    const expected = Array.from(order, (place, index) => {
      const isNext = place % 4 === 2 && (known[index] & 1) === 0;
      return (isNext ? 1 : 0) | (place % 3 === 0 && (known[index] & 2) === 0 ? 2 : 0);
    });
    for (let run = 0; run < 100; run++) {
      results.fill(-1);
      runner.collect(
        states,
        order,
        states.length,
        Int32Array.of(1),
        Int32Array.of(0),
        known,
        results,
      );
      expect([...results]).toEqual(expected);
    }
    expect(runner.isFaster()).toBe(true);
  });

  it("compares two fields of the same word as the generated code does", () => {
    const loops = "for (let q = 1; q <= 3; q++) for (let p = 1; p <= 3; p++) ";
    const getField = (word: string, index: string, bits: number) =>
      `((${word} >>> (((${index}) - 1) * ${bits})) & ${2 ** bits - 1})`;
    for (const bits of [1, 3, 8]) {
      for (const operator of ["===", "!==", "<", "<=", ">", ">="]) {
        for (const [left, right] of [
          ["a", "a"],
          ["a", "b"],
          ["b", "a"],
        ]) {
          const test = `${getField(left, "q", bits)} ${operator} ${getField(right, "p", bits)}`;
          const source = `const a = (state[0] | 0), b = (state[1] | 0); ${loops} { if (${test}) { emit(a, q, p); } }`;
          for (const state of [
            [0, 0, 0],
            [0x03_03_03, 0x03_04_03, 0],
            [0x04_03_03, 0x03_03_04, 0],
            [0x03_04_04, 0o123, 0],
            [0o1_1212, 0o2_2121, 0],
          ]) {
            expect(runRule(source, state), source).toEqual(runCode(source, state));
          }
        }
      }
    }
  });

  it("tests a table again after the rule has written to it", () => {
    const test = (operator: string) => `if ((a & T[b]) ${operator} 0)`;
    const store = "const a = (state[0] | 0), b = (state[1] | 0); T[1] = 6; T[2] = 5; T[3] = 0;";
    for (const first of ["!==", "==="]) {
      for (const second of ["!==", "==="]) {
        for (const change of ["T[b] = 0;", "T[b] = 7;", "T[2] = b;", "T[1] |= 1;"]) {
          const source = `${store} ${test(first)} { ${change} ${test(second)} emit(a, b, 1); } ${test(second)} emit(a, b, 2);`;
          const loop = `${store} for (let i = 0; i < 3; i++) { ${test(first)} { emit(a, b, i); ${change} } }`;
          for (const state of [1, 2, 4, 7].flatMap((bits) =>
            [1, 2, 3].map((row) => [bits, row, 0]),
          )) {
            expect(runRule(source, state), source).toEqual(runCode(source, state));
            expect(runRule(loop, state), loop).toEqual(runCode(loop, state));
          }
        }
      }
    }
  });

  it("compares a loop variable with constants around its range", () => {
    for (const start of [-2, 0, 3]) {
      for (const [header, last] of [
        [`for (let i = ${start}; i <= 90; i++)`, 90],
        [`for (let i = ${start}; i < 90; i += 1)`, 89],
      ] as const) {
        for (const operator of ["===", "!==", "<", "<=", ">", ">="]) {
          const bounds = [start - 1, start, start + 1, 40, last - 1, last, last + 1];
          const source = `const a = (state[0] | 0); ${header} { ${bounds
            .map((bound) => `if (i ${operator} ${bound}) emit(i, a, ${bound}, false);`)
            .join(" ")} }`;
          expect(runRule(source, [5, 0, 0]), source).toEqual(runCode(source, [5, 0, 0]));
        }
      }
    }
  });

  it("gives no range to a loop variable that its body changes or that steps down", () => {
    for (const source of [
      "for (let i = 0; i <= 90; i++) { if (i === 7) i = 200; if (i < 100) emit(i, 0, 0, false); else emit(i, 1, 0, false); }",
      "for (let i = 90; i > 0; i--) { if (i <= 90) emit(i, 0, 0, false); if (i < 50) emit(i, 1, 0, false); }",
      "for (let i = 0; i <= 90; i += 2) { if (i < 90) emit(i, 0, 0, false); }",
      "let i = 95; for (let j = 0; j <= 90; j++) { if (i < 91) emit(i, j, 0, false); if (j < 91) emit(i, j, 1, false); i = j; }",
    ]) {
      expect(runRule(source, [0, 0, 0]), source).toEqual(runCode(source, [0, 0, 0]));
    }
  });

  it("finds the place of a pair without building it", () => {
    const place =
      "((k) => k.length === 2 && k[0] >= 0 && k[0] < 3 && k[1] >= 0 && k[1] < 70 ? (k[0] - 0) * 70 + (k[1] - 0) * 1 : -1)";
    const source = `const a = (state[0] | 0), b = (state[1] | 0); for (let i = 0; i <= 69; i++) { emit(${place}([a, i]), ${place}([i, b]), i, false); if (${place}([a, i]) === -1) emit(a, i, 0, false); }`;
    for (const state of [0, 2, 3, -1].flatMap((first) =>
      [0, 69, 70].map((second) => [first, second, 0]),
    )) {
      expect(runRule(source, state), source).toEqual(runCode(source, state));
    }
    const program = compileRule(source, {
      constants: { H: HELPERS, T: TABLE, Math },
      states: ["state"],
      shapes: [{ kind: "word" }, { kind: "word" }, { kind: "word" }],
    });
    const made = new Set<number>([Operation.NewArray, Operation.MakeArray, Operation.Length]);
    expect(
      program.code.filter((word, offset) => offset % OP_STRIDE === 0 && made.has(word)),
    ).toEqual([]);
  });

  it("unrolls only short loops of a rule that is too large to unroll the rest", () => {
    for (const count of [30, 200, 900]) {
      const loops = Array.from(
        { length: count },
        (_item, index) =>
          `for (let i = 0; i < 6; i++) { for (let j = 0; j < 3; j++) { if (T[(i * 3 + j + ${index}) & 63] === b) emit(i, j, ${index}, false); } }`,
      ).join(" ");
      const source = `const b = (state[1] | 0); ${loops}`;
      for (const word of [0, 7, 18]) {
        expect(runRule(source, [0, word, 0])).toEqual(runCode(source, [0, word, 0]));
      }
    }
  });

  it("computes the same arrays as the generated code", () => {
    const list = { kind: "array" as const, item: { kind: "word" as const }, fields: [] };
    const lists = { kind: "array" as const, item: list, fields: [] };
    const sources = [
      "const v = state[0]; const n = H.setAt(v, 1, 9); emit([n, state[1]], n === v);",
      "const n = H.append(state[0], 7); emit([H.tail(n), state[1]], false);",
      "const n = state[0].slice(); n[0] = 4; n.push(3); emit([n, state[1]], false);",
      "const n = ([[4, state[0][0], 5]]).concat(state[1]); emit([state[0], n], n === state[1]);",
      "const n = ((r) => { for (let i = 1; i <= r.length; i++) r[i - 1] = i * 2; return r; })(new Array((state[0]).length)); emit([n, state[1]], false);",
      "for (let a = H.bits(H.range(1, 3)), p = H.odometer(a, 1, 2), q; p !== undefined && ((q = H.pick(a, p)), true); p = H.advance(p, a.length)) emit([q, state[1]], false);",
      "for (let a = H.bits(H.range(2, 4)), p = H.odometer(a, 1, 3), q = H.pickFirst(a, p); p !== undefined; p = H.advanceItems(p, a, q)) if ((q)[0] !== (q)[2]) emit([q.slice(), state[1]], false);",
      "for (let a = [], p = H.odometer(a, 1, 3), q = H.pickFirst(a, p); p !== undefined; p = H.advanceItems(p, a, q)) emit([q.slice(), state[1]], false); emit([[8], state[1]], false);",
      "if (state[1].every((e) => e.length > 1)) emit([state[0], state[1]], true); if (state[1].some((e) => e[0] === 5)) emit([[1], state[1]], false);",
      "const r = []; for (let i = 0; i < state[1].length; i++) { if (state[1][i][0] > 2) r.push(state[1][i]); } emit([state[0], r], false);",
      "const n = state[0][0] > 2 ? state[0] : H.tail(state[0]); emit([n, state[1]], H.sameScalars(n, state[0]));",
      "const S0 = []; const n = H.tail(state[0]); S0[0] = n; S0[1] = state[1]; emit(S0, false);",
      "const n = state[0][0] > 2 ? state[0].slice() : H.tail(state[0]); emit([n, state[1]], (1 & ((n.length) === (state[0].length)) & (H.sameScalars(n, state[0])) & ((n[0]) !== (5))) === 1);",
    ];
    const sameSources = [
      "emit([[H.same(state[0], state[1]) ? 1 : 0, H.same(state[1], state[1].slice()) ? 1 : 0], state[1]], H.same(state[1], state[1].concat([[1]])));",
      "const n = state[1].slice(); n[0] = [state[0][0], state[0][1]]; const m = state[1].slice(); m[0] = state[0]; if (!H.same(n, m)) emit([n[0], m], H.same(n[0], state[0]));",
    ];
    const helperSources = [
      "const m = [state[0][0] | 5, state[0].concat([4, 6])]; emit([[H.lookupMask(m, 0), H.lookupMask(m, 2), H.findMaskKey(m[0], 2), H.findMaskKey(m[0], 31), H.findMaskKey(m[0], -1)], state[1]], false);",
      "const m = [state[0][0] & 1 | 2, state[0]]; emit([[H.lookupMask(m, 1), state[0].includes(8) ? 1 : 0, state[1].includes(state[1][0]) ? 1 : 0], state[1]], false);",
      "const m = H.combineMasks([state[0][0] | 4, state[0].concat([9, 8, 7])], [5, [state[0][1], 6]]); emit([[m[0], m[1].length].concat(m[1]), state[1]], false);",
      "const m = H.fromSequenceMask(state[0]); emit([[m[0], m[1][0]], state[1]], m[1] === state[0]);",
      "const v = state[0], n = H.fromSequence(v.concat(v).concat(v).concat(v).concat(v)); emit([n[0].concat(H.fromSequence([])[0]), state[1]], n[1].length === n[0].length);",
      "const m = H.fromSequence(state[0]); emit([m[0], state[1]], m[1] === state[0]);",
      "const m = H.toSequence([[1, 2, 3], state[0]]); emit([m, state[1]], m === state[0]);",
      "const m = H.toSequence(H.fromSequence(state[0])); emit([m, state[1]], m === state[0]);",
      "const m = H.toSequenceMask([H.range(1, state[0].length), state[0]]); emit([m, state[1]], m === state[0]);",
      "const a = state[1]; for (let s = 0; s < (1 << H.selectionCount(a)); s++) emit([state[0], H.subsetOf(a, s)], false);",
      "const T = [3, 1, 2]; let x = 0; for (let i = 0; i < 3; i++) { const y = T[i]; const n = state[0][0] + i; const f = (v) => { x = x + (v ?? H.deopt()); return x; }; f(n); const z = T[i] ?? H.deopt(); x = x * 2 + z + y; } emit([[x], state[1]], false);",
    ];
    const mixedSources = [
      "let i = 0; const n = []; n.push(H.add(i++, 0)); n.push(H.count(i++)); emit([n, state[1]], i === 2);",
      "const pick = (x) => { if (x === 1) return 4294967297; return x; }; const n = pick(state[0][0]); emit([[n < 4294967296 ? 1 : 2, n === 4294967297 ? 3 : 4], state[1]], n >= 4294967296);",
      "const t = [state[0], 5, true]; let c = 0; for (let i = 0; i < 3; i++) if (t[i] === state[0]) c = c + 1; emit([[c, t[0].length], state[1]], false);",
      "const pick = (x) => { if (x > 2) return state[0]; return x; }; const n = pick(state[0][0]); emit([[n === state[0] ? 1 : 0], state[1]], false);",
      "let c = 0; for (let i = 0; i < state[0].length; i++) c += (state[0][i] === 8); emit([[c, (state[0][0] > 2) + 1], state[1]], false);",
      "const pick = (x) => { if (x === 1) return 4294967299; return x; }; let n = pick(state[0][0]); if (n >= 4294967296) { n -= 4294967296; n *= 3; } emit([[n], state[1]], false);",
      "let c = 0, d = 1; for (let i = 0; i < state[0].length; i === c ? (c++, d = d + i) : (d = d * 2), i++) { d = d + 1; } emit([[c, d], state[1]], false);",
      "const n = state[0].map((x) => x * 2); emit([n, state[1].map((e) => [e.length, 1])], false);",
      "const n = state[0].filter((x) => x !== 2); emit([n, state[1].filter((e) => e.length > 1)], false);",
      "const n = state[0].reduce((sum, x) => sum + x, 5); emit([[n], state[1]], n > 9);",
      "const t = [1, state[0]]; const u = H.setAt(t, 1, [state[0]]); emit([[u[1].length, u[1][0].length], state[1]], u === t);",
      "const n = state[1].flat(); emit([n, state[1].slice()], false);",
      "let x = 1; if (state[0].length > 2) x = state[0]; emit([[x === 1 ? 7 : x[1]], state[1]], false);",
    ];
    const booleanSources = [
      "const t = [true, 3, false, state[0]]; let c = 0; for (let i = 0; i < 3; i++) c = c * 5 + 2 * t[i] + (t[i] + 0); emit([[c, 4 & t[1], 1 << t[0]], state[1]], false);",
    ];
    const labeledSources = [
      "const r = []; for (let m = state[0][0] * 5 | -2147483648, q = 0; m !== 0; m >>>= 1, q++) if ((m & 1) !== 0) { if (q === 2) continue; if (q > 30) break; r.push(q); } emit([r, state[1]], false);",
      "const r = []; for (let m = state[0][0] * 5, q = 0; m !== 0; m >>>= 1, q++) if ((m & 1) !== 0) r.push(m + q); emit([r, state[1]], false);",
      "let x = 0, y = 0; for (let i = 0; i < state[0].length; i++) { y = x; x = state[0][i]; y = x + (x = x * 2) + y; } emit([[x, y], state[1]], false);",
      "const m = state[1].slice(); const k = [[1, 2], [3]].concat([state[0]]); m[0] = k[0]; const n = m.slice(); n[0] = [k[1][0], 4]; emit([[m[0][0], n[0][1]], n], false);",
      "const f = (n) => { const s = n > 0 ? f(n - 1) : [[n], state[0]]; const c = s[0].concat([n]); return [c, s[1]]; }; const r = f(3); emit([r[0].concat(r[1]), state[1]], false);",
      "let f; const ff = () => ((n) => n === 0 ? 1 : n * (f ??= ff())(n - 1)); emit([[(f ??= ff())(state[0].length), (f ??= ff())(5)], state[1]], (f ??= ff())(3) === 6);",
      "const fib = (n) => { if (n < 2) return n; const a = fib(n - 1); return a + fib(n - 2) + state[0].length; }; emit([[fib(9), fib(state[0].length)], state[1]], false);",
      "const f = (items, n) => n === 0 ? items : f(items.concat([n * state[0][0]]), n - 1); const r = f([], 4); emit([f(state[0], 3).concat(r), state[1]], false);",
      "const f = (n) => n === 0 ? 0 : f(n - 1) === 0 ? [n] : f(n - 1); const r = f(3); emit([[r[0], r.length], state[1]], false);",
      "const gcd = (a, b) => b === 0 ? a : gcd(b, H.modulo(a, b)); const even = (n) => n === 0 ? true : !even(n - 1); emit([[gcd(48, state[0][0] * 6)], state[1]], even(7));",
      "let total = 0; const walk = (n) => { total += n; for (let i = 0; i < n; i++) walk(i); return total; }; emit([[walk(4), total], state[1]], false);",
      "let k; const kf = () => state[0].concat([7]); const r = []; for (let i = 0; i < 2; i++) { let l; const lf = () => (k ??= kf()).length + i; if (state[0][0] > 1) { for (let q = 0; q < 2; q++) if ((l ??= lf()) > 2) r.push((l ??= lf()) * q); } r.push((l ??= lf()) - (k ??= kf())[i]); } emit([r, state[1]], false);",
      "let k; const kf = () => state[0].length > 2; const r = []; for (let i = 0; i < 3; i++) if ((k ??= kf()) && i > 0) r.push(i); emit([r.concat([(k ??= kf()) ? 1 : 0]), state[1]], (k ??= kf()));",
      "let k; const kf = () => state[0].length > 2 ? state[0] : 4; const r = []; for (let i = 0; i < 3; i++) r.push((k ??= kf()) === 4 ? 1 : (k ??= kf())[i]); emit([r, state[1]], false);",
      "const t = [1, state[0], true]; const u = H.tail(t); const w = H.subSeq(t, 2, 3); emit([[u[0].length, w[0][0], u.length], state[1]], u[1]);",
      "const t = [1, true, false]; const u = H.subSeq(t, 2, state[0].length > 2 ? 3 : 2); emit([[u.length], state[1]], u[0] === true);",
      "const found = (() => { const emit = (t) => { return (t[0] ?? H.deopt()) > 2 && t[1] === 1; }; enabled: { { for (let i = 0; i < state[0].length; i++) { const n = state[0][i]; if (emit([n, state[1].length, undefined])) break enabled; } } return false; } return true; })(); emit([[found ? 1 : 0], state[1]], found);",
      "let x = 0; outer: { if (state[0].length > 2) { x = 4; break outer; } x = 9; } emit([[x], state[1]], false);",
      "let x = 0; outer: { for (let i = 0; i < state[0].length; i++) { for (let k = 0; k < 9; k++) { if (k === 2) break; if (state[0][i] === 8) break outer; x += k + 1; } } x = 100; } emit([[x], state[1]], false);",
    ];
    const maskSources = [
      "const all = state[1].concat(state[1]); let m = 0, r = 3; for (; r !== 0; ) { const i = 31 - Math.clz32(r & -r); if (all[i][0] === state[0][0]) m |= 1 << i; r ^= 1 << i; } emit([[m, r], state[1]], false);",
      "let m = 0, r = 5; for (; r !== 0; ) { const i = 31 - Math.clz32(r & -r); m = m | (1 << i); r = r ^ (1 << i); } let q = 6; q ^= 1 << state[0][0]; emit([[m, r, q], state[1]], false);",
      "const all = state[1].concat(state[1]); const x = all[1][0]; const y = all[0][0]; emit([[x === y ? 1 : 0, all[1][0], 1 << (1 << 1)], state[1]], false);",
    ];
    const searchSources = [
      "const f = state[0].concat(state[0]); const find = (s, x) => { for (let m = s, q = 0; m !== 0; m >>>= 1, q++) if ((m & 1) !== 0) { if (f[q + 1] === x) return q; } return 99; }; const s = state[0][0], x = state[0][1]; emit([[find(s | 2, x), find(s, x + 1), find(s | 5, 3), find(s & 4, x), find(s | 6, s)], state[1]], false);",
      "const f = state[0].concat(state[0]); const find = (s, x) => { for (let m = s, q = 0; m !== 0; m >>>= 1, q++) if ((m & 1) !== 0) { if (f[q] !== x) return q; } return 99; }; const s = state[0][0], x = state[0][1]; emit([[find(s | 2, x), find(s, x + 1), find(s | 5, 3), find(s & 4, x), find(s | 6, s)], state[1]], false);",
      "const f = state[0].concat(state[0]); const find = (s, x) => { for (let m = s, q = 0; m !== 0; m >>>= 1, q++) if ((m & 1) !== 0) { if (f[q] === x) return q; } return 99; }; const s = state[0][0], x = state[0][1]; emit([[find(s | 2, x), find(s, x + 1), find(s | 5, 3), find(s & 4, x), find(s | 6, s)], state[1]], false);",
    ];
    const listSources = [
      "const r = [], x = state[0][0]; for (let i = 0; i < state[1].length; i++) { const e = state[1][i]; if (e[0] === x) r.push(e); } emit([[r.length], r], false);",
      "const r = []; for (let i = 0; i < state[1].length; i++) { const e = state[1][i]; if (e[0] !== 5) continue; r.push(e); r.push([i]); } emit([state[0], r], false);",
      "const all = state[1].concat(state[1]), x = state[0][1]; let c = 0; for (let i = 0; i < all.length; i++) { const e = all[i]; if (e[0] === x) c = c * 4 + i + 1; } emit([[c, all.length], state[1]], false);",
    ];
    const movedSources = [
      "const x = state[0][1]; if (x === 2) emit([[x, x], [[x]]], x === 2); const y = state[1][0][0]; if (y !== 5) { const r = []; r.push(y); r.push(y); emit([r, state[1]], false); } emit([[state[0][1]], state[1]], state[0][1] === 8);",
      "let c = 0; for (let i = 1; i < state[0].length; i++) { if (state[0][i - 1] === state[0][i]) c = c + 1; if (state[0][i - 1] !== 3) c = c + 4; } emit([[c], state[1]], false);",
      "let c = 0; for (let i = 0; i < state[0].length; i++) { const x = state[0][i]; if (x === 2) c = c + x; if (3 !== x) c = c * 2; const y = i + 1; c = c + state[0][y - 1] + y; } emit([[c], state[1]], false);",
      "const f = (n) => { let c = n, d = 0; for (let i = 0; i < n; i++) { const k = c * 2 + i; d = d + f(i); c = k - d; } return c + d; }; emit([[f(5), f(state[0].length)], state[1]], false);",
      "const f = (n, a) => { let k = [n]; for (let i = 0; i < n; i++) { const e = a.slice(); e.push(i); k = k.concat(f(n - 1, e)); k.push(e.length); } return k.concat(a); }; emit([f(3, state[0]), state[1]], false);",
      "const f = (n) => { const m = n * 3; const g = (x) => { if (x === 0) return m; return g(x - 1) + f(n - 1) + m + x; }; if (n < 1) return 1; return g(2) + m; }; emit([[f(3)], state[1]], false);",
      "let odd = 0; const f = (n) => { if (n === 0) return 1; const r = n * 5; return g(n - 1) + r; }; const g = (n) => { if (n === 0) return 2; const s = n * 7; return f(n - 1) * 2 + s; }; emit([[f(6), g(state[0].length)], state[1]], odd === 1);",
      "let s = 0; for (let j = 0; j < 3; j++) { const f = (n) => { if (n < 1) return j; const a = n + j, b = f(n - 1), c = a * b; return c + f(n - 2) + a; }; s = s * 3 + f(state[0].length); } emit([[s], state[1]], false);",
      "let a = state[1][0], b = a; for (let i = 0; i < state[1].length; i++) { b = a; a = state[1][i]; } emit([a, [a, b]], a === b);",
      "const first = (x) => { let y = x; y = state[0]; return [x, y]; }; const p = first(state[1][0]); emit([p[0], [p[1], p[0]]], false);",
      "let r = []; for (let i = 0; i < state[1].length; i++) { const e = state[1][i]; let f = e; if (e.length > 1) f = state[0]; r.push(f); r.push(e); } emit([state[0], r], false);",
      "let r = state[0]; for (let i = 0; i < state[1].length; i++) { const e = state[1][i], k = r; r = e.slice(); r.push(k.length); } emit([r, state[1]], false);",
      "let c = 0; const n = state[0].slice(); for (let i = 0; i < n.length; i++) { if (n[i] === 8 && n.length < 7) { n.push(9); continue; } c = c + i; } emit([[c, n.length], state[1]], false);",
      "let c = 0; for (let i = 0, k = state[0].length; i < k; i += 2) { if (state[0][i] === 1) continue; c = c * 3 + i; } emit([[c], state[1]], false);",
      "let c = 0; for (let i = 0; i < state[0].length; i++) for (let j = 0; j < i; j++) { if (state[0][j] === 2) break; c = c * 2 + j + 1; } emit([[c], state[1]], false);",
      "let i = 0; for (; i < state[1].length; i++) if (state[1][i].length === 1) break; emit([[i, state[1].length], state[1]], false);",
    ];
    const constantSources = [
      "const K = [[1, 2], [3, 1], [2, 2]]; const sum = (s) => s.length === 0 ? 0 : (() => { let l; const lf = () => s[0]; return H.add(((l ??= lf())[0] === state[0][0] ? 10 : (l ??= lf())[1]), sum(H.tail(s))); })(); emit([[sum(K), sum([])], state[1]], sum(H.tail(K)) > 9);",
      "const K = [1, 2, 3, 4, 5, 6, 7, 8, 9]; const sum = (s) => s.length === 0 ? state[0].length : s[0] * sum(H.tail(s)) - 1; emit([[sum(H.tail(H.tail(K)))], state[1]], false);",
      "const T = H.append([4, 5, 6, 7, 8, 9, 10, 11, 12], 13); const long = (s) => s.length === 0 ? 1 : state[0][1] + long(H.tail(s)); emit([[long(T.concat(T))], state[1]], false);",
      "let x = 1; const read = () => x; const y = read(); x = state[0][0]; const z = read(); x = 7; emit([[y, z, read()], state[1]], false);",
      "let x = 1; const bump = () => { x += 2; return x; }; const y = bump(); const z = bump(); emit([[x, y, z], state[1]], false);",
      "let x = 1; const read = () => x; if (state[0][0] === 3) x = 2; const y = read(); let z = 0; for (let i = 0; i < state[0].length; i++) { x = i; z = z * 4 + read(); } emit([[x, y, z, read()], state[1]], false);",
      "const pick = (n) => { const r = []; for (let i = 0, q; i < n && ((q = i * i), true); i++) { if (q === 4) continue; if (q > 20) break; { const q = 1; r.push(q); } r.push(q); } return r; }; const k = pick(9); let c = 0; for (let i = 0; i < k.length; i++) c = c * 3 + k[i] + state[0][0]; emit([k, [[c]]], false);",
      "const safe = (n) => { if (n > 1) return -n; else return H.deopt(); }; const both = (n) => (n > 5 || n === 2) && !(n === 7) ? n >>> 1 : ~n; emit([[safe(3), both(2), both(7), both(8), both(-1)], state[1]], false);",
      "let k; const kf = () => [2, 3]; let r = 0; if (state[0].length > 2) r = (k ??= kf())[1]; r = r + (k ??= kf())[0]; emit([[r], state[1]], false);",
      "const add = (a, b) => H.add(a, b); const f = () => add(2147483647, 1); emit([[add(2, 3), state[0][0] < 100 ? 1 : f()], state[1]], false);",
    ];
    sources.push(
      ...constantSources,
      ...sameSources,
      ...helperSources,
      ...mixedSources,
      ...booleanSources,
      ...labeledSources,
      ...movedSources,
      ...maskSources,
      ...searchSources,
      ...listSources,
    );
    const states: Plain[][] = [
      [[1, 2, 3], [[5, 6]]],
      [
        [3, 2],
        [[1, 2, 3], [5]],
      ],
      [
        [8, 8, 8, 8],
        [
          [3, 4],
          [2, 1],
          [9, 9],
        ],
      ],
    ];
    const operations = new Set<number>();
    const steps = sources.map((source) => source.replace(/^const S0 = \[\]; /u, ""));
    for (const [index, source] of sources.entries()) {
      for (const state of states) {
        const found: unknown[] = [];
        const program = compileRule(steps[index], {
          constants: { H: HELPERS, Math },
          states: ["state"],
          shapes: [list, lists],
          isStateEmitted: true,
        });
        const isSearch = program.code.some(
          (operation, offset) =>
            offset % OP_STRIDE === 0 &&
            (operation === Operation.FindEqualItem ||
              operation === Operation.FindOtherItem ||
              operation === Operation.FindRecord),
        );
        if (searchSources.includes(source) || listSources.includes(source)) {
          expect(isSearch, source).toBe(true);
        }
        for (let offset = 0; offset < program.code.length; offset += OP_STRIDE) {
          operations.add(program.code[offset]);
        }
        const run = (code: RuleCode) => {
          const runner = createRuleRunner(
            { ...program, ...code },
            new Int32Array(0),
            () => {},
            (next, isUnchanged) => found.push(structuredClone([next, isUnchanged])),
          );
          for (const [position, value] of state.entries()) {
            if (Array.isArray(value)) runner.references[position] = value;
          }
          runner.run();
          return found.splice(0);
        };
        const expected: unknown[] = [];
        // eslint-disable-next-line no-new-func
        const runSource = new Function("H", "state", "emit", source);
        runSource(HELPERS, state, (next: Plain[], isUnchanged: boolean) =>
          expected.push(structuredClone([next, isUnchanged])),
        );
        expect(run(program), source).toEqual(expected);
        expect(run(program.getFasterCode()), source).toEqual(expected);
      }
    }
    for (const operation of [
      Operation.LoadMixedPair,
      Operation.AddBit,
      Operation.FlipBit,
      Operation.FlipBitAndJump,
    ]) {
      expect(operations).toContain(operation);
    }
  });

  it("compares fields that hold values of several kinds", () => {
    const records = { kind: "array" as const, item: MIXED, fields: [] };
    const program = compileRule(
      "const all = state[0], x = all[0][1]; let found = 0; for (let i = 0; i < all.length; i++) if (all[i][1] === x) found |= 1 << i; emit(found, false);",
      { constants: {}, states: ["state"], shapes: [records] },
    );
    const isJoined = program.code.some(
      (operation, offset) => offset % OP_STRIDE === 0 && operation === Operation.JumpDifferentItem,
    );
    expect(isJoined).toBe(true);
    const shared = [1, 2];
    for (const code of [program, program.getFasterCode()]) {
      const found: number[] = [];
      const emitted = new Int32Array(1);
      const runner = createRuleRunner({ ...program, ...code }, emitted, () =>
        found.push(emitted[0]),
      );
      runner.references[0] = [
        [1, shared],
        [2, 7],
        [3, shared],
        [4, [1, 2]],
        [5, true],
      ];
      runner.run();
      runner.references[0] = [
        [1, true],
        [2, shared],
        [3, true],
      ];
      runner.run();
      expect(found).toEqual([0b101, 0b101]);
      runner.references[0] = [[1, 5], [2]];
      expect(() => runner.run()).toThrow();
      runner.references[0] = [[1, 5], 2];
      expect(() => runner.run()).toThrow();
    }
  });

  it("refuses code that it can't run", () => {
    const scope = { constants: {}, states: ["state"], shapes: [{ kind: "word" as const }] };
    expect(() => compileRule("emit(state[0].slice(), false);", scope)).toThrow(UnsupportedRule);
    expect(() => compileRule("emit(unknown, false);", scope)).toThrow(UnsupportedRule);
    expect(() => compileRule("emit((state[0] & 1) ?? 0, false);", scope)).toThrow(UnsupportedRule);
    const missing =
      "let x = 0, y = 0; for (let i = 0; i < state[0]; i++) { y = x; x = T[i]; } emit([y ?? H.deopt()], false);";
    const constants = { H: HELPERS, T: new Int32Array(1) };
    const steps = { ...scope, constants, isStateEmitted: true };
    expect(() => compileRule(missing, steps)).toThrow(UnsupportedRule);
  });

  it("changes and searches short sets as the set functions do", () => {
    const number: PlainOrder = { kind: "number" };
    const pair: PlainOrder = { kind: "tuple", items: [number, number], isNullable: false };
    const words = { kind: "array" as const, item: { kind: "word" as const }, fields: [] };
    const added = [
      Operation.HasItem,
      Operation.HasItems,
      Operation.WithoutItem,
      Operation.WithItem,
    ];
    for (const isPair of [false, true]) {
      const functions = createSetFunctions(new Int32Array(0), isPair ? pair : number);
      const constants = Object.fromEntries(functions);
      const source = `const s = state[0], t = state[1], q = state[2]${isPair ? "" : "[0]"};
        emit([exclude(s, q), unionAdd(s, q), [member(s, q) ? 1 : 0, subset(t, s) ? 1 : 0]], false);`;
      const list = isPair ? { kind: "array" as const, item: words, fields: [] } : words;
      const program = compileRule(source, {
        constants,
        states: ["state"],
        shapes: [list, list, words],
        isStateEmitted: true,
      });
      for (const operation of added) {
        const isUsed = program.code.some(
          (code, index) => index % OP_STRIDE === 0 && code === operation,
        );
        expect(isUsed, `operation ${operation}`).toBe(true);
      }
      const found: Plain[] = [];
      const runner = createRuleRunner(
        program,
        new Int32Array(0),
        () => {},
        (next) => found.push(structuredClone(next)),
      );
      const run = (name: string, ...values: Plain[]) => functions.get(name)?.run(...values) ?? [];
      const getItems = (size: number, step: number) =>
        Array.from({ length: size }, (_value, index): Plain => {
          const value = index * step + 1;
          return isPair ? [value >> 2, value % 4] : value;
        });
      for (const size of [0, 1, 2, 7, 8, 9, 16, 17, 40]) {
        for (let wanted = 0; wanted < 44; wanted++) {
          const item = isPair ? [wanted >> 2, wanted % 4] : [wanted];
          const items = getItems(size, 2);
          const others = getItems(wanted % 4, (wanted % 3) + 1);
          runner.references[0] = items;
          runner.references[1] = others;
          runner.references[2] = item;
          found.length = 0;
          runner.run();
          const value = isPair ? item : wanted;
          const checks = [
            run("member", items, value) === true ? 1 : 0,
            run("subset", others, items) === true ? 1 : 0,
          ];
          expect(found).toEqual([
            [run("exclude", items, value), run("unionAdd", items, value), checks],
          ]);
          expect(items).toEqual(getItems(size, 2));
        }
      }
    }
  });

  it("visits the records of a mask in order while the loop adds records to their pool", () => {
    const source = `let r = 0; for (let m = state[0], j, q; m !== 0 && ((j = RP[0].getFirstId(m)), (q = RP[0].records[j]), true); m ^= 1 << j) {
      if (q[1] !== 3) r |= 1 << j; r |= RP[0].bit([q[0] + 4, 0]); emit([r], false); } emit([r], false);`;
    const compare = (left: Plain[], right: Plain[]) =>
      Number(left[0]) - Number(right[0]) || Number(left[1]) - Number(right[1]);
    const run = (isRule: boolean, isFaster: boolean, order: number[]) => {
      const pool = new RecPool(2, compare);
      const mask = order.reduce((bits, item) => bits | pool.bit([item >> 2, item & 3]), 0);
      const found: Plain[][] = [];
      if (!isRule) {
        // eslint-disable-next-line no-new-func
        const generated = new Function("RP", "state", "emit", source);
        generated([pool], [mask], (state: Plain[]) => found.push([...state]));
        return found;
      }
      const program = compileRule(source, {
        constants: { H: HELPERS, RP: [pool] },
        states: ["state"],
        shapes: [{ kind: "word" }],
        isStateEmitted: true,
      });
      expect(program.code).toContain(Operation.FirstId);
      const runner = createRuleRunner(
        isFaster ? { ...program, ...program.getFasterCode() } : program,
        new Int32Array(0),
        () => {},
        (state) => found.push([...state]),
      );
      runner.registers[0] = mask;
      runner.run();
      return found;
    };
    for (const size of [1, 5, 9, 14]) {
      const random = createRandom(size);
      for (let round = 0; round < 20; round++) {
        const order = Array.from({ length: size }, () => random(16));
        const expected = run(IS_CLOSURE, IS_PLAIN, order);
        expect(run(IS_RULE, IS_PLAIN, order)).toEqual(expected);
        expect(run(IS_RULE, IS_FASTER, order)).toEqual(expected);
      }
    }
  });

  it("finds every record whose field is its own position in a list", () => {
    const source = `const r = []; for (let i = 0, a = state[0], q; i < a.length && ((q = a[i]), true); i++) { if (q[D[0][q[0]]] === i) r.push(q); } emit([r], false);`;
    const record = {
      kind: "array" as const,
      item: MIXED,
      fields: [{ kind: "word" as const }],
    };
    const program = compileRule(source, {
      constants: { H: HELPERS, D: [Int32Array.of(1, 2)] },
      states: ["state"],
      shapes: [{ kind: "array", item: record, fields: [] }],
      isStateEmitted: true,
    });
    const found: Plain[] = [];
    const runner = createRuleRunner(
      program,
      new Int32Array(0),
      () => {},
      (next) => found.push(structuredClone(next)),
    );
    runner.references[0] = [
      [0, 5],
      [0, 1],
      [1, 0, 2],
      [1, 3, 0],
      [0, 4],
    ];
    runner.run();
    expect(found).toEqual([
      [
        [
          [0, 1],
          [1, 0, 2],
          [0, 4],
        ],
      ],
    ]);
  });

  it.each([
    ["a constant", "", "7", 1],
    ["a variable", "for (let k = 6; k < 9; k++)", "k", 1],
    ["a constant after other loops over the list", READ_ALL + READ_ALL, "7", 1],
    [
      "a variable after other loops over the list",
      `${READ_ALL}for (let k = 6; k < 9; k++)`,
      "k",
      1,
    ],
    ["its position", "", "i", 0],
    ["its position after other loops over the list", READ_ALL, "i", 0],
  ])(
    "searches records by two fields for %s as the generated code does",
    (_name, loop, wanted, pairCount) => {
      const source = `const r = []; ${loop} { for (let i = 0, a = state[0], q; i < a.length && ((q = a[i]), true); i++) {
      if (q[D[0][q[0]]] === 20 && (D[1][q[0]] >= 0 ? q[D[1][q[0]]] : H.deopt()) === ${wanted}) r.push(q); } }
      emit([r], false);`;
      const constants = { H: HELPERS, D: [Int32Array.of(1, 1, 2), Int32Array.of(2, 3, -1)] };
      const record = { kind: "array" as const, item: MIXED, fields: [{ kind: "word" as const }] };
      const program = compileRule(source, {
        constants,
        states: ["state"],
        shapes: [{ kind: "array", item: record, fields: [] }],
        isStateEmitted: true,
      });
      const faster = program.getFasterCode();
      const isPair = (operation: number, offset: number) =>
        offset % OP_STRIDE === 0 && operation === Operation.FindTaggedPair;
      expect(faster.fused.filter(isPair).length).toBeGreaterThanOrEqual(pairCount);
      // eslint-disable-next-line no-new-func
      const generated = new Function("H", "D", "state", "emit", source);
      const getResult = (run: (found: Plain[]) => void) => {
        const found: Plain[] = [];
        try {
          run(found);
        } catch (error) {
          return error;
        }
        return found;
      };
      const records: Plain[] = [
        [0, 20, 7],
        [0, 20, 8],
        [0, 21, 7],
        [1, 20, 3, 7],
        [1, 20, 7, 3],
        [1, 19, 7, 7],
        [2, 20, 19],
        [2, 7, 20],
      ];
      if (wanted === "i") records.unshift([0, 20, 0], [0, 20, 1], [1, 20, 9, 2], [0, 20, 3]);
      const random = createRandom(5);
      let failed = 0;
      for (let round = 0; round < 500; round++) {
        const kinds = round % 4 === 0 ? records.length : records.length - 1;
        const items = Array.from({ length: random(9) }, () => records[random(kinds)]);
        const expected = getResult((found) =>
          generated(HELPERS, constants.D, [items], (next: Plain[]) => found.push(next)),
        );
        if (!Array.isArray(expected)) failed++;
        for (const code of [program, faster]) {
          const result = getResult((found) => {
            const runner = createRuleRunner(
              { ...program, ...code },
              new Int32Array(0),
              () => {},
              (next) => found.push(structuredClone(next)),
            );
            runner.references[0] = items;
            runner.run();
          });
          expect(result).toEqual(expected);
        }
      }
      expect(failed).toBeGreaterThan(20);
      expect(failed).toBeLessThan(400);
    },
  );

  it("drops the tests that a path has already decided", () => {
    const source = `const a = (state[0] | 0), b = (state[1] | 0), c = (state[2] | 0);
      let f = 0; for (let i = 0; i < 4; i++) {
        if (a === 3) emit(i, b, c, false);
        if (((b >>> 4) & 15) === 2) { f = 1; }
        if (f !== 0 && ((b >>> 4) & 15) === 2 && ((b >>> 4) & 15) !== 5) emit(a, i, c, false);
        if (a !== 3 && a !== 4) emit(a, b, i, false);
      }`;
    for (const first of [3, 4, 5]) {
      for (const second of [0, 32, 80]) {
        expect(runRule(source, [first, second, 9])).toEqual(runCode(source, [first, second, 9]));
      }
    }
  });

  it("leaves the fast path when a map isn't a sequence", () => {
    const source =
      "const m = H.toSequence([[1, state[0]], [7, state[1]]]); emit(m[0], m[1], m.length, false);";
    expect(runRule(source, [2, 9, 0])).toEqual([[7, 9, 2]]);
    expect(() => runRule(source, [3, 9, 0])).toThrow();
    expect(() => runCode(source, [3, 9, 0])).toThrow();
  });

  it("compiles a rule that ends in a failure again", () => {
    const program = compileRule("if (state[0] === 1) return true; H.deopt();", {
      constants: { H: HELPERS },
      states: ["state"],
      shapes: [{ kind: "word" }],
    });
    for (const code of [program, program.getFasterCode()]) {
      const runner = createRuleRunner({ ...program, ...code }, new Int32Array(0), () => {});
      runner.registers[0] = 1;
      expect(runner.run()).toBe(1);
      runner.registers[0] = 2;
      expect(() => runner.run()).toThrow();
    }
  });

  it("gives the same results after it compiles a rule again", () => {
    const emitted = new Int32Array(1);
    const found: number[] = [];
    const program = compileRule(
      "let f = 0; if (state[0] === 1) f = 1; if (f === 1) emit(5, false); if (state[0] === 1) emit(6, false);",
      { constants: {}, states: ["state"], shapes: [{ kind: "word" }] },
    );
    const runner = createRuleRunner(program, emitted, () => found.push(emitted[0]));
    for (let run = 0; run < 5000; run++) {
      runner.registers[0] = run % 3;
      found.length = 0;
      runner.run();
      expect(found).toEqual(run % 3 === 1 ? [5, 6] : []);
    }
  });

  it("shares the faster code of a rule with the threads that run the same rule", () => {
    const Odd = { has: (word: number) => word % 2 === 1 };
    const Large = { has: (word: number) => word > 4 };
    const fasterRules: FasterRule[] = [];
    const createPoolRunner = (pool: string) => {
      const program = compileRule(`return ${pool}.has(state[0]) || state[0] === 2;`, {
        constants: { Odd, Large },
        states: ["state"],
        shapes: [{ kind: "word" }],
      });
      let compiled = 0;
      const getFasterCode = () => {
        compiled++;
        return program.getFasterCode();
      };
      const ignore = () => {};
      const runner = createRuleRunner(
        { ...program, getFasterCode },
        new Int32Array(0),
        ignore,
        ignore,
        fasterRules,
      );
      return (isHeld: (word: number) => boolean) => {
        for (let run = 0; run < 5000; run++) {
          runner.registers[0] = run % 8;
          expect(runner.run() !== 0).toBe(isHeld(run % 8) || run % 8 === 2);
        }
        return compiled;
      };
    };
    expect(createPoolRunner("Odd")(Odd.has)).toBe(1);
    const shared = structuredClone(fasterRules);
    expect(createPoolRunner("Odd")(Odd.has)).toBe(0);
    expect(createPoolRunner("Large")(Large.has)).toBe(1);
    expect(fasterRules.map((rule) => rule.plain)).toEqual([shared[0].plain, shared[0].plain]);
  });

  it("prepares the faster code of the rules that run often, once", () => {
    const program = compileRule("return (state[0] & 7) > 4;", {
      constants: {},
      states: ["state"],
      shapes: [{ kind: "word" }],
    });
    let compiled = 0;
    const getFasterCode = () => {
      compiled++;
      return program.getFasterCode();
    };
    const runner = createRuleRunner({ ...program, getFasterCode }, new Int32Array(0), () => {});
    const runTimes = (runs: number) => {
      for (let run = 0; run < runs; run++) {
        runner.registers[0] = run;
        expect(runner.run() !== 0).toBe(run % 8 > 4);
      }
    };
    runner.prepare(1e9);
    runTimes(100);
    runner.prepare(19);
    expect(compiled).toBe(0);
    runner.prepare(20);
    expect(compiled).toBe(1);
    runTimes(5000);
    runner.prepare(20);
    expect(compiled).toBe(1);
  });

  it("reads the level of each run without calling a function", () => {
    const level = { value: 1 };
    const program = compileRule(
      "return ((state[0] | 0) <= J.value) && ((((state[0] | 0) + 2) > J.value) || (J.value === 9));",
      {
        constants: { H: HELPERS, J: new RuleLevel(level) },
        states: ["state"],
        shapes: [{ kind: "word" }],
      },
    );
    expect(program.calls).toHaveLength(0);
    expect(program.readInputs).toEqual([0]);
    const runner = createRuleRunner(program, new Int32Array(0), () => {});
    for (let word = 0; word < 12; word++) {
      for (let depth = 1; depth < 12; depth++) {
        runner.registers[0] = word;
        level.value = depth;
        const isHeld = word <= depth && (word + 2 > depth || depth === 9);
        expect(runner.run() !== 0).toBe(isHeld);
      }
    }
  });

  it("finds the results of recursive operators and passes booleans to helpers", () => {
    const sources = [
      "((r) => ((r = (n, a) => ((n > 2) && (((n & 1) === (a & 1)) || r(n - 1, a)))), r(state[0], state[1])))()",
      "((r) => ((r = (n, a) => ((n === a) ? (true) : ((n <= 0) ? (false) : (r(n - 2, a))))), r(state[0], state[1]) || r(state[1], 3)))()",
      "((r) => ((r = (n, a) => ((n <= 0) ? (a + 0) : (r(n - 1, a * 2 + n)))), r(state[0], state[1]) > 9))()",
      "((r) => ((r = (n) => ((n <= 0) ? ([]) : (H.append(r(n - 1), n)))), (r(state[0])).length > state[1]))()",
      "((r) => ((r = (n, a) => ((n < 2) ? (n + a) : (r(n - 1, a) * 2 + r(n - 2, a + n) + n * a))), r(state[0], state[1]) > 40))()",
      "((r) => ((r = (n, a) => { for (let i = 0; i < n; i++) { const k = n * 3 + i; if (((k ^ a) & 1) === 0 && r(n - i - 1, a + i) && k !== a + 7) return true; if (k === a * 2) return true; } return false; }), r(state[0], state[1])))()",
      "((r) => ((r = (n) => ((n <= 0) ? ([]) : (H.append(H.append(r(n - 1), n), r(n - 2).length)))), (r(state[0])).length > state[1] && (r(state[0]))[0] === 1))()",
      "Pool.has(state[0] > state[1], state[1])",
    ];
    const Pool = { has: (isMore: Plain, word: Plain) => isMore === true && word !== 2 };
    for (const source of sources) {
      const program = compileRule(`return ${source};`, {
        constants: { H: HELPERS, Pool },
        states: ["state"],
        shapes: [{ kind: "word" }, { kind: "word" }],
      });
      const runners = [program, program.getFasterCode()].map((code) =>
        createRuleRunner({ ...program, ...code }, new Int32Array(0), () => {}),
      );
      // eslint-disable-next-line no-new-func
      const run = new Function("H", "Pool", "state", `return ${source};`);
      for (let first = 0; first < 8; first++) {
        for (let second = 0; second < 8; second++) {
          const expected: unknown = run(HELPERS, Pool, [first, second]);
          for (const runner of runners) {
            runner.registers.set([first, second]);
            expect(runner.run() !== 0, `${source} ${first} ${second}`).toBe(expected);
          }
        }
      }
    }
  });

  it("joins the operations that read, test and copy items", () => {
    const words = { kind: "array" as const, item: { kind: "word" as const }, fields: [] };
    const lists = { kind: "array" as const, item: words, fields: [] };
    const records = { kind: "array" as const, item: MIXED, fields: [] };
    const cases = [
      {
        source:
          "const a = state[0][0], b = state[0][1]; for (let i = 0; i < 9; i++) if (i >= a && i <= b) emit([[i], state[1]], false);",
        joined: Operation.JumpOutside,
      },
      {
        source:
          "const w = state[0][0], a = state[0][1], b = state[0][2]; for (let i = 0; i < 4; i++) { const v = w >>> 1 & 7; if (v >= a && v <= b) emit([[v, i], state[1]], false); }",
        joined: Operation.JumpFieldOutside,
      },
      {
        source:
          "const a = state[0][1], b = state[0][2]; for (let i = 0; i < state[0].length; i++) { const v = state[0][i]; if (v >= a && v <= b) emit([[v, i], state[1]], false); }",
        joined: Operation.JumpItemOutside,
      },
      {
        source:
          "for (let i = 0; i < state[0].length; i++) { const x = state[0][i]; emit([[x], [[x, i, x, i, x, i, x], [i], [], [x, i, 1, 2, 3], [x, 4, i, 6], [x, i, 9], [i, x], [i, x, i, x, 5, 5]]], false); }",
        joined: Operation.MakeArray,
      },
      {
        source:
          "for (let i = 0; i < state[1].length; i++) { const n = state[1].slice(); const r = n[i].slice(); n[i] = r; r[0] = i; emit([state[0], n], false); emit([state[0], state[1]], false); }",
        joined: undefined,
      },
      {
        source:
          "const n = state[0].slice(); for (let i = 0; i < 6; i++) { if (i >= n.length) n.push(i * 2); n[0] = n[i]; } emit([n, state[1]], false);",
        joined: Operation.JumpShorter,
      },
    ];
    const states: Plain[][] = [
      [
        [2, 5, 7],
        [[4, 4], [5]],
      ],
      [[5, 2, 6, 3], [[1]]],
      [[0, 0, 0], []],
      [
        [-3, -3, 2_147_483_647],
        [[1], [2], [3, 4]],
      ],
    ];
    for (const entry of cases) {
      const source = entry.source;
      const joined = entry.joined;
      const program = compileRule(source, {
        constants: { H: HELPERS, Math },
        states: ["state"],
        shapes: [words, lists],
        isStateEmitted: true,
      });
      const codes = [program, program.getFasterCode()];
      if (joined !== undefined) {
        const hasJoined = codes.some((code) =>
          code.code.some((operation, offset) => offset % OP_STRIDE === 0 && operation === joined),
        );
        expect(hasJoined, source).toBe(true);
      }
      for (const state of states) {
        const before = structuredClone(state);
        const expected: unknown[] = [];
        // eslint-disable-next-line no-new-func
        new Function("H", "state", "emit", source)(HELPERS, state, (next: Plain[]) =>
          expected.push(structuredClone(next)),
        );
        for (const code of codes) {
          const found: unknown[] = [];
          const runner = createRuleRunner(
            { ...program, ...code },
            new Int32Array(0),
            () => {},
            (next) => found.push(structuredClone(next)),
          );
          for (const [position, value] of state.entries()) {
            if (Array.isArray(value)) runner.references[position] = value;
          }
          runner.run();
          expect(found, source).toEqual(expected);
          expect(state).toEqual(before);
        }
      }
    }
    const program = compileRule(
      "const all = state[0]; let sum = 0; for (let i = 0; i < all.length; i++) { const r = all[i], p = F[r[0]]; if (p >= 1) sum = sum * 4 + (r[p] === 7 ? 1 : 2); if (p >= 1 && r[p] === 7) sum = sum + 1; } emit(sum, false);",
      {
        constants: { F: Int32Array.of(-1, 1, 2) },
        states: ["state"],
        shapes: [{ kind: "array", item: records, fields: [] }],
      },
    );
    for (const code of [program, program.getFasterCode()]) {
      const emitted = new Int32Array(1);
      const found: number[] = [];
      const runner = createRuleRunner({ ...program, ...code }, emitted, () =>
        found.push(emitted[0]),
      );
      runner.references[0] = [
        [0, 7],
        [1, 7],
        [2, 7, true],
        [2, true, 7],
      ];
      runner.run();
      expect(found).toEqual([42]);
      runner.references[0] = [[2, 7]];
      expect(() => runner.run()).toThrow();
    }
  });

  it("reads an item again after the rule changes a copy of its array", () => {
    const words = { kind: "array" as const, item: { kind: "word" as const }, fields: [] };
    const sources = [
      "const n = state[0].slice(); const x = n[0]; n[0] = x + 1; const y = n[0]; n[0] = y + state[0][0]; emit([n.concat([x, y, n[0], state[0][0]])], false);",
      "const n = state[0].slice(); for (let i = 1; i < n.length; i++) { n[i] = n[i - 1] + n[i]; if (n[i] > 6) n[0] = n[i]; } emit([n.concat([n[0], n.length])], false);",
      "const n = state[0].slice(); const k = n.length; n.push(k); if (state[0].length === k) n.push(n.length); emit([n], n.length === k);",
      "let a = state[0]; const x = a[0]; if (x > 2) a = [9, 8, 7]; emit([[x, a[0], a.length, state[0][0], a[0] + a[1]]], false);",
      "let i = 0; const x = state[0][i]; i = 1; const y = state[0][i]; if (x < y) i = 0; emit([[x, y, state[0][i], state[0][1], state[0][0]]], false);",
      "for (let i = 0; i < 2; i++) { if (state[0].length > 2) emit([[state[0][2], i]], false); emit([[state[0][0], state[0].length]], false); }",
    ];
    for (const source of sources) {
      const program = compileRule(source, {
        constants: { H: HELPERS, Math },
        states: ["state"],
        shapes: [words],
        isStateEmitted: true,
      });
      for (const items of [
        [1, 2],
        [3, 2, 5],
        [4, 4, 0, 9],
      ]) {
        const expected: unknown[] = [];
        // eslint-disable-next-line no-new-func
        new Function("H", "state", "emit", source)(HELPERS, [items], (next: Plain[]) =>
          expected.push(structuredClone(next)),
        );
        for (const code of [program, program.getFasterCode()]) {
          const found: unknown[] = [];
          const runner = createRuleRunner(
            { ...program, ...code },
            new Int32Array(0),
            () => {},
            (next) => found.push(structuredClone(next)),
          );
          runner.references[0] = items;
          runner.run();
          expect(found, source).toEqual(expected);
        }
      }
    }
  });

  it("keeps what the last item gave to variables from outside of a search", () => {
    const word = { kind: "word" as const };
    const row = { kind: "array" as const, item: undefined, fields: [word, MIXED, MIXED, MIXED] };
    const rows = { kind: "array" as const, item: row, fields: [] };
    const places = [Int32Array.of(1, 2, 3, 1), Int32Array.of(2, 3, 1, 3)];
    const tests = [
      "if (row[0] !== kept) continue;",
      "kept = row[0]; if (kept !== index) continue;",
      "first = row[D[0][row[0]]]; if (first !== second) continue;",
      "first = row[D[0][row[0]]]; if (first !== kept) continue; second = row[D[1][row[0]]]; if (second !== 6) continue;",
      "if (row[D[0][row[0]]] !== first) continue; if ((D[1][row[0]] >= 0 ? row[D[1][row[0]]] : H.deopt()) !== second) continue;",
      "first = second; if (row[D[0][row[0]]] !== first) continue;",
      "first = kept; if (row[D[0][row[0]]] !== first) continue; second = 5;",
    ];
    const lists: Plain[][] = [
      [],
      [[0, 5, 6, 7]],
      [
        [3, 6, 5, 7],
        [1, 5, 6, 5],
        [0, 2, 6, 5],
      ],
    ];
    const kinds = new Set<number>();
    for (const test of tests) {
      for (const isOutside of [false, true]) {
        const start = isOutside ? "index = 0" : "let index = 0";
        const source = `const list = state[0]; let kept = state[1], first = state[2], second = state[3], row = state[4], count = 0${isOutside ? ", index = 0" : ""}; for (${start}; index < list.length && ((row = list[index]), true); index++) { ${isOutside ? test : test.replace("index", "2")} count = count + 1; kept = 2; } emit([list, kept, first, second, row, count], false);`;
        const program = compileRule(source, {
          constants: { H: HELPERS, D: places },
          states: ["state"],
          shapes: [rows, word, MIXED, MIXED, row, word],
          isStateEmitted: true,
        });
        for (const list of lists) {
          for (const first of [2, 5, 6]) {
            const state = [list, first & 3, first, 5, [1, 5, 6, 7], 0];
            const expected: unknown[] = [];
            // eslint-disable-next-line no-new-func
            new Function("H", "D", "state", "emit", source)(
              HELPERS,
              places,
              state,
              (next: Plain[]) => expected.push(structuredClone(next)),
            );
            for (const code of [program, program.getFasterCode()]) {
              const found: unknown[] = [];
              const runner = createRuleRunner(
                { ...program, ...code },
                new Int32Array(0),
                () => {},
                (next) => found.push(structuredClone(next)),
              );
              for (const place of [0, 2, 3, 4]) runner.references[place] = state[place];
              runner.registers[1] = first & 3;
              runner.run();
              expect(found, source).toEqual(expected);
              for (let offset = 0; offset < code.code.length; offset += OP_STRIDE) {
                kinds.add(code.code[offset]);
              }
            }
          }
        }
      }
    }
    expect(kinds).toContain(Operation.FindRecord);
    expect(kinds).toContain(Operation.FindTagged);
    expect(kinds).toContain(Operation.FindTaggedPair);
  });

  it("finds, adds and tests pooled records in loops as the generated code does", () => {
    const source = `const all = state[0]; let set = state[1]; let seen = 0;
      for (let i = 0; i < all.length; i++) {
        const item = all[i], kind = item[0], key = item[1];
        if (kind > 1) {
          const made = [kind, key, true];
          set = RP[0].withRecord(set, made);
        }
        const other = [key, kind];
        if (RP[0].hasRecord(set, other)) seen |= 1 << i;
        const kept = [3, key];
        const next = RP[0].withRecord(set, kept);
        if (key === 2) emit([[[key, seen]], next], false);
      }
      emit([[[0, seen]], set], false);`;
    const pair = {
      kind: "array" as const,
      item: undefined,
      fields: [{ kind: "word" as const }, { kind: "word" as const }],
    };
    const createPool = () => {
      const compare = (left: Plain[], right: Plain[]) =>
        left.length - right.length ||
        Number(left[0]) - Number(right[0]) ||
        Number(left[1]) - Number(right[1]);
      const pool = new RecPool(3, compare, undefined, 2);
      pool.getId([2, 1]);
      return pool;
    };
    const pools = [createPool(), createPool(), createPool()];
    const [plain, faster] = pools.slice(1).map((pool) =>
      compileRule(source, {
        constants: { H: HELPERS, RP: [pool] },
        states: ["state"],
        shapes: [
          { kind: "array", item: pair, fields: [] },
          { kind: "array", item: { kind: "word" }, fields: [] },
        ],
        isStateEmitted: true,
      }),
    );
    const code = faster.getFasterCode();
    const operations = new Set(code.fused.filter((_operation, offset) => offset % OP_STRIDE === 0));
    expect(operations).toContain(Operation.WithPushed);
    expect(operations).toContain(Operation.HasPushed);
    // eslint-disable-next-line no-new-func
    const generated = new Function("H", "RP", "state", "emit", source);
    const random = createRandom(11);
    for (let round = 0; round < 200; round++) {
      const items = Array.from({ length: random(8) }, () => [random(5), random(4)]);
      const expected: unknown[] = [];
      generated(HELPERS, [pools[0]], [items, [1, 0]], (next: Plain[]) =>
        expected.push(structuredClone(next)),
      );
      for (const program of [plain, { ...faster, ...code }]) {
        const found: unknown[] = [];
        const runner = createRuleRunner(
          program,
          new Int32Array(0),
          () => {},
          (next) => found.push(structuredClone(next)),
        );
        runner.references[0] = items;
        runner.references[1] = [1, 0];
        runner.run();
        expect(found, JSON.stringify(items)).toEqual(expected);
      }
    }
    expect(pools[2].records).toEqual(pools[0].records);
  });

  it.each([
    [
      "nested loops over the ids of one set",
      `for (let i = 0, a = RP[0].selectIds(state[0], 0), j; i < a.length && ((j = a[i]), true); i++) {
        for (let k = 0, b = RP[0].selectIds(state[0], 1), n; k < b.length && ((n = b[k]), true); k++) {
          if (RP[0].getField(0, n) !== RP[0].getField(1, j)) emit([state[0], [j, n, RP[0].getField(1, n)]], false);
        }
      }`,
    ],
    [
      "a field that some records don't have",
      `for (let i = 0, a = RP[0].selectIds(state[0], 1), j; i < a.length && ((j = a[i]), true); i++) {
        emit([state[0], [RP[0].getField(1, j), RP[0].getField(2, j)]], false);
      }`,
    ],
    [
      "records that the loop adds",
      `for (let i = 0, a = RP[0].selectIds(state[0], 0), j; i < a.length && ((j = a[i]), true); i++) {
        const next = RP[0].withRecord(state[0], [0, RP[0].getField(1, j) + 4, 1]);
        for (let k = 0, b = RP[0].selectIds(next, 0), n; k < b.length && ((n = b[k]), true); k++) emit([next, [n, RP[0].getField(1, n)]], false);
      }`,
    ],
    [
      "an operator that calls itself in a loop over ids",
      `const f0 = (d, x) => { let r = x; for (let i = 0, a = RP[0].selectIds(state[0], d), j; i < a.length && ((j = a[i]), true); i++) {
        r = d === 0 ? r : H.add(H.multiply(f0(d - 1, r) & 1023, 3), RP[0].getField(1, j)); } return r; };
      emit([state[0], [f0(1, 5), f0(0, 6)]], false);`,
    ],
  ])("reads the fields of records by id for %s", (_name, source) => {
    const compare = (left: Plain[], right: Plain[]) =>
      Number(left[0]) - Number(right[0]) ||
      Number(left[1]) - Number(right[1]) ||
      Number(left[2] ?? 0) - Number(right[2] ?? 0);
    const createPool = () => {
      const pool = new RecPool(3, compare, undefined, 3);
      pool.getId([1, 2]);
      pool.getFilter([0, 0], 0);
      pool.getFilter([1, 1], 2);
      pool.getColumn([0, 0], 0);
      pool.getColumn([1, 1], 1);
      pool.getColumn([2, -1], 0);
      return pool;
    };
    const pools = [createPool(), createPool(), createPool()];
    const words = { kind: "array" as const, item: { kind: "word" as const }, fields: [] };
    const compile = (pool: RecPool) =>
      compileRule(source, {
        constants: { H: HELPERS, RP: [pool] },
        states: ["state"],
        shapes: [words, words],
        isStateEmitted: true,
      });
    const plain = compile(pools[1]);
    const faster = compile(pools[2]);
    const code = faster.getFasterCode();
    // eslint-disable-next-line no-new-func
    const generated = new Function("H", "RP", "state", "emit", source);
    const random = createRandom(23);
    for (let round = 0; round < 60; round++) {
      const records = Array.from({ length: random(7) }, () =>
        random(3) === 0 ? [1, random(4)] : [0, random(4), random(3)],
      );
      const collect = (
        pool: RecPool,
        run: (set: Plain[], emit: (next: Plain[]) => void) => void,
      ) => {
        const found: unknown[] = [];
        try {
          run(pool.pack(records), (next) => found.push(structuredClone(next)));
        } catch (error) {
          found.push(String(error));
        }
        return found;
      };
      const expected = collect(pools[0], (set, emit) =>
        generated(HELPERS, [pools[0]], [set, []], emit),
      );
      for (const [index, program] of [plain, { ...faster, ...code }].entries()) {
        const found = collect(pools[index + 1], (set, emit) => {
          const runner = createRuleRunner(program, new Int32Array(0), () => {}, emit);
          runner.references[0] = set;
          runner.references[1] = [];
          runner.run();
        });
        expect(found, JSON.stringify(records)).toEqual(expected);
      }
    }
  });

  it("keeps the fields of records by id as their pool grows, in the order of a sorted set", () => {
    const pool = new RecPool(
      3,
      (left, right) => Number(right[1]) - Number(left[1]) || Number(left[0]) - Number(right[0]),
      undefined,
      2,
    );
    const first = pool.getId([0, 7, true]);
    const filter = pool.getFilter([1, 1], 7);
    const flags = pool.getColumn([2, -1], 0);
    const indexes = pool.getColumn([1, 1], 7);
    expect(pool.getColumn([2, -1], 0)).toBe(flags);
    expect(pool.getColumn([1, 1], 0)).not.toBe(indexes);
    const second = pool.getId([1, 9]);
    const third = pool.getId([1, 7]);
    const fourth = pool.getId([0, 2 ** 33, false]);
    expect(pool.getField(flags, first)).toBe(1);
    expect(pool.getField(flags, fourth)).toBe(0);
    expect(() => pool.getField(flags, second)).toThrow();
    expect(() => pool.getField(indexes, fourth)).toThrow();
    expect(pool.getField(indexes, second)).toBe(2);
    const set = pool.pack([
      [1, 7],
      [1, 9],
      [0, 7, true],
    ]);
    expect(pool.selectIds(set, filter)).toEqual([first, third]);
    const ids = new Int32Array(8);
    expect(pool.writeIds(set, filter, ids)).toBe(2);
    expect(pool.copyIds(ids, 2)).toEqual([first, third]);
    const copy = new RecPool(3, undefined, structuredClone(pool.getWorkerData()));
    expect(copy.getField(indexes, second)).toBe(2);
    expect(copy.selectIds(set, filter)).toEqual([first, third]);
  });

  it("adds records to a set and removes them without a change to the set it started from", () => {
    const pool = new RecPool(
      2,
      (left, right) => Number(left[0]) - Number(right[0]) || Number(left[1]) - Number(right[1]),
      undefined,
      2,
    );
    const random = createRandom(5);
    const getRecords = () =>
      Array.from({ length: 40 }, (_item, index) => [index >> 3, index & 7]).filter(
        () => random(3) === 0,
      );
    for (let round = 0; round < 50; round++) {
      const left = getRecords();
      const right = getRecords();
      const set = pool.pack(left);
      const before = set.slice();
      const isIn = (records: number[][], record: number[]) =>
        records.some((item) => item.join() === record.join());
      const added = right.filter((record) => !isIn(left, record));
      const kept = left.filter((record) => !isIn(right, record));
      expect(pool.withRecords(set, right)).toEqual(pool.pack([...left, ...added]));
      expect(pool.withoutRecords(set, right)).toEqual(pool.pack(kept));
      expect(set).toEqual(before);
      expect(pool.withRecords(set, left)).toBe(set);
      expect(pool.withoutRecords(set, [...added, [9, 9]])).toBe(set);
    }
    expect(pool.lookup([9, 9])).toBe(-1);
  });

  it.each([1, 3])(
    "gives a worker's pool of %d words the records found since it started",
    (words) => {
      const pool = new RecPool(
        3,
        (left, right) => Number(right[1]) - Number(left[1]) || Number(left[0]) - Number(right[0]),
        undefined,
        words,
      );
      const getRecord = (id: number) =>
        id % 3 === 0 ? [id % 4, id % 32] : [id % 4, id % 16, id % 5];
      const filter = pool.getFilter([1, 1], 7);
      const column = pool.getColumn([2, 2], 1);
      pool.getId(getRecord(0));
      const copy = new RecPool(3, undefined, structuredClone(pool.getWorkerData()));
      const found = [getRecord(0)];
      for (let id = 1; id < 30; id++) {
        const record = getRecord(id);
        expect(() => copy.getId([9, id])).toThrow();
        expect(copy.lookup(record)).toBe(pool.lookup(record));
        pool.getId(record);
        found.push(record);
        if (id % 4 !== 1) continue;
        const version = copy.tablesVersion;
        copy.grow(structuredClone(pool.getWorkerData()));
        expect(copy.tablesVersion).not.toBe(version);
        expect(found.map((item) => copy.lookup(item))).toEqual(
          found.map((item) => pool.lookup(item)),
        );
        expect(copy.columns[column].values).toEqual(pool.columns[column].values);
        expect(copy.rankFpExt).toEqual(pool.rankFpExt);
        if (words === 1) {
          const mask = found.reduce((bits, item) => bits | pool.maskOf(item), 0);
          expect(copy.elements(mask)).toEqual(pool.elements(mask));
          expect(copy.fast2).toEqual(pool.fast2);
          expect(copy.fast3).toEqual(pool.fast3);
          continue;
        }
        const set = pool.pack(found);
        expect(copy.expand(set)).toEqual(pool.expand(set));
        expect(copy.selectIds(set, filter)).toEqual(pool.selectIds(set, filter));
      }
    },
  );

  it("runs programs over arrays as the generated code does, also when they fail", () => {
    const list = { kind: "array" as const, item: { kind: "word" as const }, fields: [] };
    const lists = { kind: "array" as const, item: list, fields: [] };
    let compared = 0;
    let failed = 0;
    for (let seed = 1; seed <= 200; seed++) {
      const random = createRandom(seed);
      const source = createArraySource(random);
      const states = Array.from({ length: 6 }, () => [
        Array.from({ length: random(3) + 2 }, () => [random(4), random(4)]),
        [random(3), random(4)],
      ]);
      const collect = (run: (emit: (next: Plain[]) => void) => void) => {
        const found: unknown[] = [];
        try {
          run((next) => found.push(structuredClone(next)));
        } catch (error) {
          found.push(error);
        }
        return found;
      };
      let runners: RuleRunner[];
      let onState = (_next: Plain[]) => {};
      try {
        const program = compileRule(source, {
          constants: { H: HELPERS },
          states: ["state"],
          shapes: [lists, list],
          isStateEmitted: true,
        });
        runners = [program, { ...program, ...program.getFasterCode() }].map((code) =>
          createRuleRunner(
            code,
            new Int32Array(0),
            () => {},
            (next) => onState(next),
          ),
        );
      } catch (error) {
        if (error instanceof UnsupportedRule) continue;
        throw new Error(source, { cause: error });
      }
      // eslint-disable-next-line no-new-func
      const generated = new Function("H", "state", "emit", source);
      for (const state of states) {
        const expected = collect((emit) => generated(HELPERS, state, emit));
        for (const runner of runners) {
          const found = collect((emit) => {
            onState = emit;
            runner.references[0] = state[0];
            runner.references[1] = state[1];
            runner.run();
          });
          expect(found, `${source} ${JSON.stringify(state)}`).toEqual(expected);
        }
        compared++;
        if (!Array.isArray(expected.at(-1))) failed++;
      }
    }
    expect(compared).toBeGreaterThan(1000);
    expect(failed).toBeGreaterThan(200);
    expect(compared - failed).toBeGreaterThan(200);
  });
});
