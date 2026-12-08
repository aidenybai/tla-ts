import { TlaUnsupportedError } from "../../errors";
import { INFIX_OPERATORS } from "../../parser";
import { formatString } from "../../printer";
import { shareNumbers } from "../../transfer";
import { isTlcInteger } from "../../values";

export type CodeNode = number;

export type Operand = CodeNode | string;

export const CODE_KINDS = {
  Number: 0,
  String: 1,
  Identifier: 2,
  ExceptAt: 3,
  Apply: 4,
  If: 5,
  Case: 6,
  Let: 7,
  Tuple: 8,
  SetEnumeration: 9,
  Record: 10,
  Except: 11,
  FunctionApplication: 12,
  FieldAccess: 13,
  FunctionConstruction: 14,
  Exists: 15,
  Definition: 16,
  Parameter: 17,
  Field: 18,
  Update: 19,
  FieldStep: 20,
  IndexStep: 21,
  Bound: 22,
  Units: 23,
} as const;

export const INLINE_PLACEMENT = 0;

export const grow = <Items extends Uint8Array | Uint16Array | Int32Array>(
  items: Items,
  length: number,
  create: (size: number) => Items,
) => {
  if (length <= items.length) return items;
  const grown = create(Math.max(length, items.length * 2));
  grown.set(items);
  return grown;
};

export const createInts = (size: number) => new Int32Array(size);

export interface CodeRows {
  kinds: Uint8Array;
  placements: Uint16Array;
  names: Int32Array;
  firsts: Int32Array;
  counts: Int32Array;
  operands: Int32Array;
  texts: readonly string[];
}

export const shareCodeRows = (rows: CodeRows): CodeRows => ({
  kinds: shareNumbers(Uint8Array, rows.kinds),
  placements: shareNumbers(Uint16Array, rows.placements),
  names: shareNumbers(Int32Array, rows.names),
  firsts: shareNumbers(Int32Array, rows.firsts),
  counts: shareNumbers(Int32Array, rows.counts),
  operands: shareNumbers(Int32Array, rows.operands),
  texts: rows.texts,
});
export class CodeStore {
  kinds: Uint8Array = new Uint8Array(1 << 16);
  placements: Uint16Array = new Uint16Array(1 << 16);
  names: Int32Array = new Int32Array(1 << 16);
  firsts: Int32Array = new Int32Array(1 << 16);
  counts: Int32Array = new Int32Array(1 << 16);
  operands: Int32Array = new Int32Array(1 << 17);
  size = 0;
  operandSize = 0;
  readonly texts: string[] = [];
  readonly textIds = new Map<string, number>();

  getTextId(text: string) {
    const known = this.textIds.get(text);
    if (known !== undefined) return known;
    const id = this.texts.length;
    this.texts.push(text);
    this.textIds.set(text, id);
    return id;
  }

  add(kind: number, placement: number, name: number, operands: readonly number[]) {
    const node = this.size;
    if (node === this.kinds.length) {
      this.kinds = grow(this.kinds, node + 1, (size) => new Uint8Array(size));
      this.placements = grow(this.placements, node + 1, (size) => new Uint16Array(size));
      this.names = grow(this.names, node + 1, createInts);
      this.firsts = grow(this.firsts, node + 1, createInts);
      this.counts = grow(this.counts, node + 1, createInts);
    }
    const first = this.operandSize;
    this.operands = grow(this.operands, first + operands.length, createInts);
    for (let position = 0; position < operands.length; position++) {
      this.operands[first + position] = operands[position];
    }
    this.kinds[node] = kind;
    this.placements[node] = placement;
    this.names[node] = name;
    this.firsts[node] = first;
    this.counts[node] = operands.length;
    this.size = node + 1;
    this.operandSize = first + operands.length;
    return node;
  }

  moveRows() {
    this.kinds = this.kinds.slice(0, this.size);
    this.placements = this.placements.slice(0, this.size);
    this.names = this.names.slice(0, this.size);
    this.firsts = this.firsts.slice(0, this.size);
    this.counts = this.counts.slice(0, this.size);
    this.operands = this.operands.slice(0, this.operandSize);
  }

  getRows(): CodeRows {
    return {
      kinds: this.kinds.slice(0, this.size),
      placements: this.placements.slice(0, this.size),
      names: this.names.slice(0, this.size),
      firsts: this.firsts.slice(0, this.size),
      counts: this.counts.slice(0, this.size),
      operands: this.operands.slice(0, this.operandSize),
      texts: [...this.texts],
    };
  }

  place(node: CodeNode, placement: number) {
    const copy = this.size;
    this.add(this.kinds[node], placement, this.names[node], []);
    this.firsts[copy] = this.firsts[node];
    this.counts[copy] = this.counts[node];
    return copy;
  }

  getOperand(node: CodeNode, position: number) {
    return this.operands[this.firsts[node] + position];
  }

  getName(node: CodeNode) {
    return this.texts[this.names[node]];
  }

  isEveryNumberTlc() {
    for (let node = 0; node < this.size; node++) {
      if (
        this.kinds[node] === CODE_KINDS.Number &&
        !isTlcInteger(Number(this.texts[this.names[node]]))
      ) {
        return false;
      }
    }
    return true;
  }
}

let store = new CodeStore();

export const getCodeStore = () => store;

export const installCodeStore = (rows?: CodeRows) => {
  store = new CodeStore();
  if (rows !== undefined) {
    store.kinds = rows.kinds;
    store.placements = rows.placements;
    store.names = rows.names;
    store.firsts = rows.firsts;
    store.counts = rows.counts;
    store.operands = rows.operands;
    store.size = rows.kinds.length;
    store.operandSize = rows.operands.length;
    for (const text of rows.texts) store.getTextId(text);
  }
  return store;
};

const add = (kind: number, name: string | number, operands: readonly number[]) =>
  store.add(
    kind,
    INLINE_PLACEMENT,
    typeof name === "string" ? store.getTextId(name) : name,
    operands,
  );

export const ref = (text: string) => add(CODE_KINDS.Identifier, text, []);

export const dot = (record: Operand, field: string) =>
  add(CODE_KINDS.FieldAccess, field, [toCode(record)]);

export const toCode = (operand: Operand): CodeNode => {
  if (typeof operand !== "string") return operand;
  if (!operand.includes(".")) return ref(operand);
  const fields = operand.split(".");
  let node = ref(fields[0]);
  for (let position = 1; position < fields.length; position++) node = dot(node, fields[position]);
  return node;
};

const toCodes = (operands: readonly Operand[]) => operands.map(toCode);

export const numeral = (value: number): CodeNode =>
  value < 0 ? apply("-.", [numeral(-value)]) : add(CODE_KINDS.Number, String(value), []);

export const string = (value: string) => add(CODE_KINDS.String, value, []);

export const apply = (operator: string, args: readonly Operand[]) =>
  add(CODE_KINDS.Apply, operator, toCodes(args));

export const isCodeUnitText = (text: string) => {
  const value = Number(text);
  return Number.isInteger(value) && value >= 0 && value <= 0xffff && String(value) === text;
};

const isCodeUnit = (node: CodeNode) =>
  store.kinds[node] === CODE_KINDS.Number &&
  store.placements[node] === INLINE_PLACEMENT &&
  isCodeUnitText(store.getName(node));

export const codeUnits = (text: string) =>
  text.length === 0 ? add(CODE_KINDS.Tuple, 0, []) : add(CODE_KINDS.Units, text, []);

export const tuple = (elements: readonly Operand[]) => {
  const codes = toCodes(elements);
  return codes.length > 0 && codes.every(isCodeUnit)
    ? codeUnits(codes.map((code) => String.fromCharCode(Number(store.getName(code)))).join(""))
    : add(CODE_KINDS.Tuple, 0, codes);
};

export const subscript = (value: Operand, args: readonly Operand[]) =>
  add(CODE_KINDS.FunctionApplication, 0, [toCode(value), ...toCodes(args)]);

export const ifThen = (condition: Operand, consequent: Operand, alternative: Operand) =>
  add(CODE_KINDS.If, 0, [toCode(condition), toCode(consequent), toCode(alternative)]);

export const letIn = (definitions: readonly CodeNode[], body: Operand) =>
  add(CODE_KINDS.Let, 0, [...definitions, toCode(body)]);

export const boundIn = (variable: string, values: Operand) =>
  add(CODE_KINDS.Bound, variable, [toCode(values)]);

export const functionOf = (bounds: readonly CodeNode[], body: Operand) =>
  add(CODE_KINDS.FunctionConstruction, 0, [...bounds, toCode(body)]);

export const setOf = (elements: readonly Operand[]) =>
  add(CODE_KINDS.SetEnumeration, 0, toCodes(elements));

export const recordOf = (fields: readonly (readonly [string, Operand])[]) =>
  add(
    CODE_KINDS.Record,
    0,
    fields.map((field) => add(CODE_KINDS.Field, field[0], [toCode(field[1])])),
  );

export const pathTo = (step: string | readonly Operand[]) =>
  typeof step === "string"
    ? add(CODE_KINDS.FieldStep, step, [])
    : add(CODE_KINDS.IndexStep, 0, toCodes(step));

export const except = (
  value: Operand,
  updates: readonly (readonly [readonly CodeNode[], Operand])[],
) =>
  add(CODE_KINDS.Except, 0, [
    toCode(value),
    ...updates.map((update) => add(CODE_KINDS.Update, 0, [...update[0], toCode(update[1])])),
  ]);

export const exceptAt = () => add(CODE_KINDS.ExceptAt, 0, []);

export const caseOf = (arms: readonly (readonly [Operand, Operand])[], other?: Operand) =>
  add(CODE_KINDS.Case, other === undefined ? 0 : 1, [
    ...arms.flatMap((arm) => [toCode(arm[0]), toCode(arm[1])]),
    ...(other === undefined ? [] : [toCode(other)]),
  ]);

export const exists = (bounds: readonly CodeNode[], body: Operand) =>
  add(CODE_KINDS.Exists, 0, [...bounds, toCode(body)]);

export const defineOperator = (name: string, params: readonly string[], body: Operand) =>
  add(CODE_KINDS.Definition, name, [
    ...params.map((param) => add(CODE_KINDS.Parameter, param, [])),
    toCode(body),
  ]);

export const getDefinitionName = (definition: CodeNode) => store.getName(definition);

export const getDefinitionArity = (definition: CodeNode) => store.counts[definition] - 1;

const MOST_INDENT = 6;
const INDENTS = MOST_INDENT + 2;

export const getPlacementId = (
  indent: number,
  isParenthesized: boolean,
  innerIndent: number,
  blankIndent: number,
) =>
  (((indent + 1) * INDENTS + innerIndent + 1) * INDENTS + blankIndent + 1) * 2 +
  Number(isParenthesized);

export const PLACEMENT_COUNT = INDENTS ** 3 * 2;

export const getIndent = (id: number) => Math.floor(id / (2 * INDENTS * INDENTS)) - 1;
export const getInnerIndent = (id: number) => (Math.floor(id / (2 * INDENTS)) % INDENTS) - 1;
export const getBlankIndent = (id: number) => (Math.floor(id / 2) % INDENTS) - 1;
export const isParenthesizedId = (id: number) => id % 2 === 1;

const place = (
  node: CodeNode,
  placement: {
    indent?: number;
    isParenthesized?: boolean;
    innerIndent?: number;
    blankIndent?: number;
  },
) => {
  const current = store.placements[node];
  const indent = placement.indent ?? getIndent(current);
  const innerIndent = placement.innerIndent ?? getInnerIndent(current);
  const blankIndent = placement.blankIndent ?? getBlankIndent(current);
  if (Math.max(indent, innerIndent, blankIndent) > MOST_INDENT) {
    throw new TlaUnsupportedError(
      `tla-ts can't indent a program's code by more than ${MOST_INDENT} spaces`,
    );
  }
  const isParenthesized = placement.isParenthesized ?? isParenthesizedId(current);
  return store.place(node, getPlacementId(indent, isParenthesized, innerIndent, blankIndent));
};

export const afterBlankLine = (operand: Operand, blankIndent: number) =>
  place(toCode(operand), { blankIndent });

export const onLine = (node: CodeNode, indent: number) => place(node, { indent });

export const parenthesized = (operand: Operand) =>
  place(toCode(operand), { isParenthesized: true });

export const withInnerLines = (node: CodeNode, indent: number) =>
  place(node, { innerIndent: indent });

const NAME = /^[A-Za-z_]\w*$/;
const CAPITALIZED = /\b[A-Z]\w*\b/g;

export const walkStoredCode = (
  codeStore: CodeStore,
  root: CodeNode,
  replace: (node: CodeNode) => CodeNode,
  visit?: (name: string, isInString: boolean, node?: CodeNode) => void,
) => {
  const texts = codeStore.texts;
  const visitWords = (text: string, node?: CodeNode) => {
    if (visit === undefined) return;
    const first = text.charCodeAt(0);
    if (first >= 65 && first <= 90 && NAME.test(text)) visit(text, false, node);
    else if (first === 34 || first === 92 || (first >= 65 && first <= 90)) {
      for (const match of text.matchAll(CAPITALIZED)) visit(match[0], first === 34);
    }
  };
  const slots: number[] = [];
  const nodes: CodeNode[] = [];
  const walkAt = (slot: number) => {
    const base = slots.length;
    for (let tail = slot; tail >= 0;) {
      const node = replace(codeStore.operands[tail]);
      slots.push(tail);
      nodes.push(node);
      tail = walkOperands(node);
    }
    for (let index = slots.length - 1; index >= base; index--) {
      codeStore.operands[slots[index]] = nodes[index];
    }
    slots.length = base;
    nodes.length = base;
  };
  const walkRun = (start: number, end: number) => {
    for (let slot = start; slot < end; slot++) walkAt(slot);
  };
  const walkBound = (bound: number) => {
    visitWords(texts[codeStore.names[bound]]);
    walkAt(codeStore.firsts[bound]);
  };
  const walkOperands = (node: CodeNode): number => {
    const first = codeStore.firsts[node];
    const count = codeStore.counts[node];
    const name = texts[codeStore.names[node]];
    switch (codeStore.kinds[node]) {
      case CODE_KINDS.String:
        if (visit !== undefined) visitWords(formatString(name));
        break;
      case CODE_KINDS.Identifier:
        visitWords(name, node);
        break;
      case CODE_KINDS.Apply:
        if (count === 2 && INFIX_OPERATORS.has(name)) {
          walkAt(first);
          visitWords(name, node);
          walkAt(first + 1);
        } else if (count === 1 && (name === "-." || name === "~")) walkAt(first);
        else {
          visitWords(name, node);
          walkRun(first, first + count);
        }
        break;
      case CODE_KINDS.If:
        visitWords("IF");
        walkAt(first);
        visitWords("THEN");
        walkAt(first + 1);
        visitWords("ELSE");
        return first + 2;
      case CODE_KINDS.Case: {
        const hasOther = codeStore.names[node] === 1;
        visitWords("CASE");
        walkRun(first, first + count - (hasOther ? 1 : 0));
        if (hasOther) {
          visitWords("OTHER");
          walkAt(first + count - 1);
        }
        break;
      }
      case CODE_KINDS.Let:
        visitWords("LET");
        for (let slot = first; slot < first + count - 1; slot++) {
          const definition = codeStore.operands[slot];
          const definitionFirst = codeStore.firsts[definition];
          const params = codeStore.counts[definition] - 1;
          visitWords(texts[codeStore.names[definition]]);
          for (let param = 0; param < params; param++) {
            visitWords(texts[codeStore.names[codeStore.operands[definitionFirst + param]]]);
          }
          walkAt(definitionFirst + params);
        }
        visitWords("IN");
        return first + count - 1;
      case CODE_KINDS.Tuple:
      case CODE_KINDS.SetEnumeration:
      case CODE_KINDS.FunctionApplication:
        walkRun(first, first + count);
        break;
      case CODE_KINDS.Record:
        for (let slot = first; slot < first + count; slot++) {
          const field = codeStore.operands[slot];
          visitWords(texts[codeStore.names[field]]);
          walkAt(codeStore.firsts[field]);
        }
        break;
      case CODE_KINDS.Except:
        walkAt(first);
        visitWords("EXCEPT");
        for (let slot = first + 1; slot < first + count; slot++) {
          const update = codeStore.operands[slot];
          const updateFirst = codeStore.firsts[update];
          const steps = codeStore.counts[update] - 1;
          for (let index = updateFirst; index < updateFirst + steps; index++) {
            const step = codeStore.operands[index];
            if (codeStore.kinds[step] === CODE_KINDS.FieldStep)
              visitWords(texts[codeStore.names[step]]);
            else walkRun(codeStore.firsts[step], codeStore.firsts[step] + codeStore.counts[step]);
          }
          walkAt(updateFirst + steps);
        }
        break;
      case CODE_KINDS.FieldAccess:
        walkAt(first);
        visitWords(name);
        break;
      case CODE_KINDS.FunctionConstruction:
        for (let slot = first; slot < first + count - 1; slot++)
          walkBound(codeStore.operands[slot]);
        walkAt(first + count - 1);
        break;
      case CODE_KINDS.Exists:
        visitWords("\\E");
        for (let slot = first; slot < first + count - 1; slot++)
          walkBound(codeStore.operands[slot]);
        walkAt(first + count - 1);
        break;
    }
    return -1;
  };
  const node = replace(root);
  const tail = walkOperands(node);
  if (tail >= 0) walkAt(tail);
  return node;
};

const HASH_LOW = 0xde_ad_be_ef;
const HASH_HIGH = 0x41_c6_ce_57;

const finishHash = (low: number, high: number) => {
  const finalLow =
    Math.imul(low ^ (low >>> 16), 2_246_822_507) ^ Math.imul(high ^ (high >>> 13), 3_266_489_909);
  const finalHigh =
    Math.imul(high ^ (high >>> 16), 2_246_822_507) ^
    Math.imul(finalLow ^ (finalLow >>> 13), 3_266_489_909);
  return 4_294_967_296 * (2_097_151 & finalHigh) + (finalLow >>> 0);
};

export const getTextLow = (text: string) => {
  let low = HASH_LOW;
  for (let index = 0; index < text.length; index++) {
    low = Math.imul(low ^ text.charCodeAt(index), 2_654_435_761);
  }
  return low;
};

export const getTextHigh = (text: string) => {
  let high = HASH_HIGH;
  for (let index = 0; index < text.length; index++) {
    high = Math.imul(high ^ text.charCodeAt(index), 1_597_334_677);
  }
  return high;
};

export const getTextHash = (text: string) => finishHash(getTextLow(text), getTextHigh(text));

export class Shapes {
  items = new Int32Array(1 << 16);
  length = 0;
  low = HASH_LOW;
  high = HASH_HIGH;

  push(item: number) {
    if (this.length === this.items.length)
      this.items = grow(this.items, this.length + 1, createInts);
    this.items[this.length] = item;
    this.length += 1;
  }

  mix(unit: number) {
    this.low = Math.imul(this.low ^ unit, 2_654_435_761);
    this.high = Math.imul(this.high ^ unit, 1_597_334_677);
  }

  add(item: number) {
    this.push(item);
    this.mix(item);
  }

  addHashed(item: number, low: number, high: number) {
    this.push(item);
    this.mix(low);
    this.mix(high);
  }

  startContent() {
    this.low = HASH_LOW;
    this.high = HASH_HIGH;
  }

  getContentHash() {
    return finishHash(this.low, this.high);
  }

  isSame(start: number, end: number, otherStart: number, otherEnd: number) {
    if (end - start !== otherEnd - otherStart) return false;
    for (let index = 0; index < end - start; index++) {
      if (this.items[start + index] !== this.items[otherStart + index]) return false;
    }
    return true;
  }
}

export class StoredShapes extends Shapes {
  textLows = new Int32Array(1 << 16);
  textHighs = new Int32Array(1 << 16);
  hashedTexts = 0;

  addName(codeStore: CodeStore, name: number) {
    if (name >= this.hashedTexts) this.hashTexts(codeStore.texts);
    this.addHashed(name, this.textLows[name], this.textHighs[name]);
  }

  hashTexts(texts: readonly string[]) {
    this.textLows = grow(this.textLows, texts.length, createInts);
    this.textHighs = grow(this.textHighs, texts.length, createInts);
    for (let id = this.hashedTexts; id < texts.length; id++) {
      this.textLows[id] = getTextLow(texts[id]);
      this.textHighs[id] = getTextHigh(texts[id]);
    }
    this.hashedTexts = texts.length;
  }

  addHead(codeStore: CodeStore, definition: CodeNode) {
    const params = codeStore.counts[definition] - 1;
    const first = codeStore.firsts[definition];
    this.add(codeStore.placements[definition]);
    this.add(params);
    for (let param = 0; param < params; param++) {
      this.addName(codeStore, codeStore.names[codeStore.operands[first + param]]);
    }
  }

  addUnits(codeStore: CodeStore, node: CodeNode) {
    const units = codeStore.texts[codeStore.names[node]];
    this.push(CODE_KINDS.Units);
    this.push(codeStore.placements[node]);
    this.push(codeStore.names[node]);
    this.mix(CODE_KINDS.Tuple);
    this.mix(codeStore.placements[node]);
    this.mix(units.length);
    for (let position = 0; position < units.length; position++) {
      const unit = units.charCodeAt(position);
      let scale = 1;
      while (scale * 10 <= unit) scale *= 10;
      let low = HASH_LOW;
      let high = HASH_HIGH;
      for (; scale >= 1; scale /= 10) {
        const digit = 48 + (Math.floor(unit / scale) % 10);
        low = Math.imul(low ^ digit, 2_654_435_761);
        high = Math.imul(high ^ digit, 1_597_334_677);
      }
      this.mix(CODE_KINDS.Number);
      this.mix(INLINE_PLACEMENT);
      this.mix(low);
      this.mix(high);
    }
  }

  addNode(codeStore: CodeStore, node: CodeNode) {
    const kind = codeStore.kinds[node];
    if (kind === CODE_KINDS.Units) {
      this.addUnits(codeStore, node);
      return;
    }
    const first = codeStore.firsts[node];
    const count = codeStore.counts[node];
    this.add(kind);
    this.add(codeStore.placements[node]);
    switch (kind) {
      case CODE_KINDS.Number:
      case CODE_KINDS.String:
      case CODE_KINDS.Identifier:
      case CODE_KINDS.FieldAccess:
        this.addName(codeStore, codeStore.names[node]);
        return;
      case CODE_KINDS.Apply:
        this.addName(codeStore, codeStore.names[node]);
        this.add(count);
        return;
      case CODE_KINDS.Case: {
        const hasOther = codeStore.names[node];
        this.add((count - hasOther) / 2);
        this.add(hasOther);
        return;
      }
      case CODE_KINDS.Let:
        this.add(count - 1);
        for (let slot = first; slot < first + count - 1; slot++) {
          const definition = codeStore.operands[slot];
          this.addName(codeStore, codeStore.names[definition]);
          this.addHead(codeStore, definition);
        }
        return;
      case CODE_KINDS.Tuple:
      case CODE_KINDS.SetEnumeration:
        this.add(count);
        return;
      case CODE_KINDS.Record:
        this.add(count);
        for (let slot = first; slot < first + count; slot++) {
          this.addName(codeStore, codeStore.names[codeStore.operands[slot]]);
        }
        return;
      case CODE_KINDS.Except:
        this.add(count - 1);
        for (let slot = first + 1; slot < first + count; slot++) {
          const update = codeStore.operands[slot];
          const steps = codeStore.counts[update] - 1;
          this.add(steps);
          for (let index = 0; index < steps; index++) {
            const step = codeStore.operands[codeStore.firsts[update] + index];
            if (codeStore.kinds[step] === CODE_KINDS.FieldStep) {
              this.add(-1);
              this.addName(codeStore, codeStore.names[step]);
            } else this.add(codeStore.counts[step]);
          }
        }
        return;
      case CODE_KINDS.FunctionApplication:
        this.add(count - 1);
        return;
      case CODE_KINDS.FunctionConstruction:
      case CODE_KINDS.Exists:
        this.add(count - 1);
        for (let slot = first; slot < first + count - 1; slot++) {
          this.add(-1);
          this.addName(codeStore, codeStore.names[codeStore.operands[slot]]);
        }
        return;
      default:
        return;
    }
  }
}
