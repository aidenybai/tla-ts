import { isCompiledBinary } from "./compiled-binary";
import { isUnitCompiled, type GeneratedUnit } from "./generated-code";
import {
  addPage,
  HELPERS,
  type CodeInputs,
  type CompiledSpec,
  type Cursor,
  type FastEmitContext,
  type FingerprinterCode,
  type Plain,
  type RecPool,
} from "./typed-tier-runtime";
import { compileRule, type RuleScope, type RuleShape } from "./rule-program";
import { createRuleRunner, type RuleRunner } from "./rule-engine";
import { UnsupportedRule } from "./rule-syntax";
import { toRule } from "./rule-markers";

interface SpecRules {
  next: string;
  invariants: string[];
  areWordsBooleans: boolean[];
}

const OVERRIDE = globalThis.process?.env?.TLA_TS_RULES;

/** Whether the rule engine replaces a unit, because an executable can't compile it. */
export const areRulesUsed = (unit: GeneratedUnit) =>
  OVERRIDE === undefined ? isCompiledBinary() && !isUnitCompiled(unit) : OVERRIDE === "1";

export const FINGERPRINT_BODY = " return (s/*: Plain[]*/) => {";
const RULE_BODY = toRule(FINGERPRINT_BODY);

const ignoreEmit = () => {};

const attempt = <Result>(create: () => Result): Result | undefined => {
  try {
    return create();
  } catch (error) {
    if (error instanceof UnsupportedRule) return undefined;
    throw error;
  }
};

const getBody = (source: string) =>
  source.slice(source.indexOf("=> {") + "=> {".length, source.lastIndexOf("}"));

export const createRuleFingerprinter = (
  code: FingerprinterCode,
  words: Int32Array,
  recPools: RecPool[],
  shapes: RuleShape[],
): ((state: Plain[]) => void) | undefined =>
  attempt(() => {
    const source = toRule(code.source.slice(code.source.indexOf("\n")));
    const start = source.lastIndexOf(RULE_BODY);
    const body = source.slice(start + RULE_BODY.length, source.lastIndexOf("}"));
    const scope: RuleScope = {
      constants: {
        H: HELPERS,
        S: code.slices,
        A: code.atoms,
        Z: code.zeroRuns,
        Q: code.zeroRunStarts,
        W: words,
        RP: recPools,
        Math,
        ...Object.fromEntries(code.domains.map((domain, index) => [`D${index}`, domain])),
        ...Object.fromEntries(code.terms.map((terms, index) => [`E${index}`, terms])),
      },
      states: ["s"],
      hashTables: { slices: code.slices, runs: code.zeroRuns, runStarts: code.zeroRunStarts },
      shapes,
    };
    const program = compileRule(`let h = 0, l = 0;${source.slice(0, start)};${body}`, scope);
    const runner = createRuleRunner(program, new Int32Array(0), ignoreEmit);
    return createStateLoader(shapes, runner);
  });

const createStateLoader = (shapes: RuleShape[], runner: RuleRunner) => {
  const width = shapes.length;
  const registers = runner.registers;
  const references = runner.references;
  return (state: Plain[]) => {
    for (let index = 0; index < width; index++) {
      const value = state[index];
      if (typeof value === "number") registers[index] = value;
      else if (typeof value === "boolean") registers[index] = value ? 1 : 0;
      else references[index] = value;
    }
    runner.run();
  };
};

const hashWords = (state: Int32Array, width: number, hash: Int32Array) => {
  let low = -2128831035;
  let high = -1756908916;
  if (width === 1) {
    const word = state[0] | 0;
    low = Math.imul(low ^ word, 0x85ebca6b);
    low ^= low >>> 16;
    high = Math.imul(high ^ ((word + 0x9e3779b9) | 0), 0x27d4eb2d);
    high ^= high >>> 15;
  } else if (width === 2) {
    low = Math.imul(low ^ state[0], 0x85ebca6b);
    high = Math.imul(high ^ state[1], 0x27d4eb2d);
    low ^= low >>> 16;
    high ^= high >>> 15;
  } else {
    for (let index = 0; index < width; index++) {
      const word = state[index] | 0;
      const first = Math.imul(word, 0xcc9e2d51);
      low ^= Math.imul((first << 15) | (first >>> 17), 0x1b873593);
      low = (Math.imul((low << 13) | (low >>> 19), 5) + 0xe6546b64) | 0;
      const second = Math.imul(word, 0x85ebca77);
      high ^= Math.imul((second << 13) | (second >>> 19), 0xc2b2ae3d);
      high = (Math.imul((high << 17) | (high >>> 15), 9) + 0x27d4eb2f) | 0;
    }
    low = Math.imul(low ^ (low >>> 16), 0x85ebca6b);
    low = Math.imul(low ^ (low >>> 13), 0xc2b2ae35);
    low ^= low >>> 16;
    high = Math.imul(high ^ (high >>> 16), 0x85ebca6b);
    high = Math.imul(high ^ (high >>> 13), 0xc2b2ae35);
    high ^= high >>> 16;
    hash[0] = low;
    hash[1] = high;
    return;
  }
  low = Math.imul(low ^ high, 0xc2b2ae35);
  low ^= low >>> 16;
  high = Math.imul(high ^ low, 0x165667b1);
  high ^= high >>> 15;
  hash[0] = low;
  hash[1] = high;
};

export const createWordDecoder = (areWordsBooleans: boolean[]) => {
  const width = areWordsBooleans.length;
  const state: Plain[] = areWordsBooleans.map(() => 0);
  let data: Uint8Array = new Uint8Array(0);
  let words: Int32Array = new Int32Array(0);
  return (cursor: Cursor) => {
    if (cursor.data !== data) {
      data = cursor.data;
      words = new Int32Array(data.buffer, data.byteOffset, data.byteLength >>> 2);
    }
    const start = cursor.position >>> 2;
    for (let index = 0; index < width; index++) {
      const word = words[start + index] | 0;
      state[index] = areWordsBooleans[index] ? word !== 0 : word;
    }
    cursor.position = (start + width) << 2;
    return state;
  };
};

export const createRuleNext = (
  rules: SpecRules,
  inputs: CodeInputs,
  recPools: RecPool[],
  compiled: CompiledSpec,
  context: FastEmitContext,
): ((state: Plain[]) => void) | undefined => {
  const areWordsBooleans = rules.areWordsBooleans;
  const shapes = areWordsBooleans.map((isBoolean): RuleShape =>
    isBoolean ? { kind: "boolean" } : { kind: "word" },
  );
  const constants = {
    H: HELPERS,
    C: compiled.taken,
    G: compiled.composed,
    RP: recPools,
    K: inputs.constants,
    B: inputs.bitmaps,
    R: inputs.ranks,
    RI: inputs.rankOrder,
    D: inputs.indexes,
    Math,
  };
  const width = areWordsBooleans.length;
  const byteLength = width * 4;
  const next = attempt(() => compileRule(rules.next, { constants, states: ["state"], shapes }));
  if (next === undefined) return undefined;
  const invariants = rules.invariants.map((invariant): RuleRunner | undefined =>
    attempt(() =>
      createRuleRunner(
        compileRule(getBody(invariant), {
          constants,
          states: ["state", "parent"],
          shapes,
        }),
        new Int32Array(0),
        ignoreEmit,
      ),
    ),
  );
  const invariantCount = invariants.length;
  const table = context.table;
  const keys = context.keys;
  const statistics = context.statistics;
  const expansion = context.expansion;
  const level = context.level;
  const expanding = context.expanding;
  const emitted = new Int32Array(width);
  const current = new Int32Array(width);
  const hash = new Int32Array(2);
  let hashes = table.hashes;
  let mask = table.mask;
  let page = keys.data;
  let pageWords = keys.words;
  const getState = () =>
    Array.from(emitted, (word, index): Plain => (areWordsBooleans[index] ? word !== 0 : word));
  const holds = (index: number) => {
    const invariant = invariants[index];
    if (invariant === undefined) return compiled.invariants[index](getState(), expanding.state);
    const inputWords = invariant.registers;
    for (let word = 0; word < width; word++) {
      inputWords[word] = emitted[word] | 0;
      inputWords[width + word] = current[word] | 0;
    }
    return invariant.run() !== 0;
  };
  const addState = () => {
    const distinct = statistics.distinct;
    if (++statistics.distinct > table.capacity) {
      context.growTable(table);
      hashes = table.hashes;
      mask = table.mask;
    }
    expansion.newStates++;
    if (level.depth >= statistics.depth) statistics.depth = level.depth + 1;
    keys.start = keys.size;
    if (keys.size + byteLength > keys.data.length) addPage(keys);
    if (keys.data !== page) {
      page = keys.data;
      pageWords = keys.words;
    }
    const start = keys.size >>> 2;
    for (let word = 0; word < width; word++) pageWords[start + word] = emitted[word] | 0;
    keys.size = (start + width) << 2;
    for (let index = 0; index < invariantCount; index++) {
      if (!holds(index)) context.stopOnViolation(getState(), distinct);
    }
  };
  const emit = () => {
    expansion.successors++;
    let changes = 0;
    for (let word = 0; word < width; word++) changes |= emitted[word] ^ current[word];
    if (changes === 0) return;
    hashWords(emitted, width, hash);
    const low = hash[0] | 0;
    const high = hash[1] | 0;
    if ((low | high) === 0) {
      if (table.zeroIndex !== -1) return;
      table.zeroIndex = statistics.distinct;
      addState();
      return;
    }
    const wrap = (mask << 1) | 1;
    for (let base = (low & mask) << 1; ; base = (base + 2) & wrap) {
      const storedLow = hashes[base] | 0;
      const storedHigh = hashes[base + 1] | 0;
      if (storedLow === low && storedHigh === high) return;
      if ((storedLow | storedHigh) === 0) {
        hashes[base] = low;
        hashes[base + 1] = high;
        addState();
        return;
      }
    }
  };
  const runner = createRuleRunner(next, emitted, emit);
  const registers = runner.registers;
  return (state) => {
    for (let word = 0; word < width; word++) {
      const value = Number(state[word]) | 0;
      registers[word] = value;
      current[word] = value;
    }
    runner.run();
  };
};
