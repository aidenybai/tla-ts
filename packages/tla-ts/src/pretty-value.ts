import { DELIMITERS, prettyPrint, WIDTH } from "./pretty-print";
import {
  formatValue,
  getEmptyFunctionText,
  getFunctionClass,
  getPrintedPairs,
  getWrittenKeys,
  isFieldName,
  isSequenceDomain,
  type FunctionValue,
  type Value,
} from "./values";

const ENCODER = new TextEncoder();
const DECODER = new TextDecoder();
const INITIAL_BYTES = 1024;
const INITIAL_NODES = 256;
const DELIMITER_BYTES = 32;
const SHORT_TEXT = 32;
const LONGEST_LOOPED_COPY = 24;
const NO_VALUES: Value[] = [];

const END = 1;
const KIND = 2;
const NEXT = 3;
const PARENT = 4;
const INDEX = 5;
const IS_KEY = 6;
const INNER_WIDTH = 7;
const TRAILER_WIDTH = 8;
const PAD = 9;
const GROUP_SIZE = 10;

const SET = 0;
const SEQUENCE = 1;
const RECORD = 2;
const FUNCTION = 3;

const LAYOUTS = [DELIMITERS.Set, DELIMITERS.Sequence, DELIMITERS.Record, DELIMITERS.Function].map(
  (delimiters) => ({
    padWidth: delimiters.pad.length,
    dividerPadWidth: delimiters.dividerPad.length,
    closingWidth: delimiters.close.trim().length,
    open: ENCODER.encode(delimiters.open),
    close: ENCODER.encode(delimiters.close),
    separator: ENCODER.encode(delimiters.separator),
    divider: ENCODER.encode(delimiters.divider),
  }),
);
const OPENINGS = [123, 60, 91, 40];
const CLOSINGS = [125, 62, 93, 41];

const UNPARSED = -1;

const NEW_LINE = 10;
const SPACE = 32;
const QUOTE = 34;
const COMMA = 44;
const MINUS = 45;
const DOT = 46;
const ZERO = 48;
const COLON = 58;
const GREATER = 62;
const AT_SIGN = 64;
const BACKSLASH = 92;
const UNDERSCORE = 95;
const LETTER_N = 110;
const BAR = 124;
const LAST_ASCII = 127;

const ESCAPED_LETTERS = new Map([
  [9, 116],
  [NEW_LINE, LETTER_N],
  [12, 102],
  [13, 114],
  [BACKSLASH, BACKSLASH],
]);

const isLetterOrDigit = (code: number) =>
  (code >= 97 && code <= 122) || (code >= 48 && code <= 57) || (code >= 65 && code <= 90);

const getFunctionKind = (value: FunctionValue) => {
  const domain = value.domain;
  if (domain.length === 0) return getEmptyFunctionText(value) === "[]" ? RECORD : SEQUENCE;
  const functionClass = getFunctionClass(value);
  if (functionClass === "record") return RECORD;
  if (functionClass === "tuple" || isSequenceDomain(domain)) return SEQUENCE;
  return typeof domain[0] === "string" &&
    domain.every((key) => typeof key === "string" && isFieldName(key))
    ? RECORD
    : FUNCTION;
};

const writeBytes = (target: Uint8Array, start: number, source: Uint8Array) => {
  let length = start;
  for (let index = 0; index < source.length; index++) target[length++] = source[index];
  return length;
};

export class PrettyWriter {
  length = 0;
  private bytes = new Uint8Array(INITIAL_BYTES);
  private nodes = new Int32Array(INITIAL_NODES);
  private isParsed = true;
  private groupItems: Value[][] = [];
  private groupKeys: (Value[] | undefined)[] = [];

  takeBytes() {
    const bytes = this.bytes.slice(0, this.length);
    this.length = 0;
    return bytes;
  }

  takeDotLabel() {
    const textEnd = this.length;
    const bytes = this.reserve(textEnd, 2 * textEnd);
    let start = 0;
    let end = textEnd;
    while (start < end && bytes[start] <= SPACE) start++;
    while (end > start && bytes[end - 1] <= SPACE) end--;
    let length = textEnd;
    for (let index = start; index < end; index++) {
      const code = bytes[index];
      if (code === NEW_LINE || code === QUOTE || code === BACKSLASH) bytes[length++] = BACKSLASH;
      bytes[length++] = code === NEW_LINE ? LETTER_N : code;
    }
    this.length = 0;
    return DECODER.decode(bytes.subarray(textEnd, length));
  }

  writeText(text: string) {
    const end = text.length <= SHORT_TEXT ? this.writeAscii(this.length, text) : UNPARSED;
    if (end !== UNPARSED) {
      this.length = end;
      return;
    }
    const bytes = this.reserve(this.length, text.length * 3);
    this.length += ENCODER.encodeInto(text, bytes.subarray(this.length)).written;
  }

  writeNumber(value: number) {
    this.length = this.writeInteger(this.length, value);
  }

  writeValue(value: Value) {
    const start = this.length;
    const end = this.writeOneLine(value);
    if (end === UNPARSED) {
      this.writeText(prettyPrint(formatValue(value)));
      return;
    }
    if (end - start <= WIDTH || !this.isParsed || this.nodes[0] >= 0) {
      this.length = end;
      return;
    }
    const laidOutEnd = this.layOut(end);
    this.bytes.copyWithin(start, end, laidOutEnd);
    this.length = start + laidOutEnd - end;
  }

  private reserve(length: number, count: number) {
    const needed = length + count + DELIMITER_BYTES;
    if (needed > this.bytes.length) {
      const bytes = new Uint8Array(2 * needed);
      bytes.set(this.bytes.subarray(0, length));
      this.bytes = bytes;
    }
    return this.bytes;
  }

  private growNodes() {
    const nodes = new Int32Array(2 * this.nodes.length);
    nodes.set(this.nodes);
    this.nodes = nodes;
    return nodes;
  }

  private writeAscii(start: number, text: string) {
    const bytes = this.reserve(start, text.length);
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code > LAST_ASCII) return UNPARSED;
      bytes[start + index] = code;
    }
    return start + text.length;
  }

  private writeInteger(start: number, value: number) {
    const bytes = this.reserve(start, 0);
    let rest = value;
    let last = start;
    if (rest < 0) {
      bytes[last++] = MINUS;
      rest = -rest;
    }
    for (let power = 10; power <= rest; power *= 10) last++;
    const end = last + 1;
    do {
      const quotient = Math.floor(rest / 10);
      bytes[last--] = ZERO + rest - quotient * 10;
      rest = quotient;
    } while (rest > 0);
    return end;
  }

  // TLC's parser ends a string at the first quote in its text, an escaped one too.
  private writeString(start: number, text: string) {
    const bytes = this.reserve(start, 2 * text.length);
    let length = start;
    bytes[length++] = QUOTE;
    for (let index = 0; index < text.length; index++) {
      const code = text.charCodeAt(index);
      if (code === QUOTE || code > LAST_ASCII) return UNPARSED;
      if (code < SPACE || code === BACKSLASH) {
        const letter = ESCAPED_LETTERS.get(code);
        if (letter !== undefined) {
          bytes[length++] = BACKSLASH;
          bytes[length++] = letter;
          continue;
        }
      }
      bytes[length++] = code;
    }
    bytes[length++] = QUOTE;
    return length;
  }

  private writeName(start: number, name: string) {
    if (name.length === 0 || name.startsWith("SUBSET")) return UNPARSED;
    const bytes = this.reserve(start, name.length);
    for (let index = 0; index < name.length; index++) {
      const code = name.charCodeAt(index);
      if (code === UNDERSCORE) this.isParsed = false;
      else if (!isLetterOrDigit(code)) return UNPARSED;
      bytes[start + index] = code;
    }
    return start + name.length;
  }

  private writeAtom(start: number, value: Value) {
    if (typeof value === "number") {
      return Number.isInteger(value) ? this.writeInteger(start, value) : UNPARSED;
    }
    if (typeof value === "string") return this.writeString(start, value);
    if (typeof value === "boolean") return this.writeAscii(start, value ? "TRUE" : "FALSE");
    if (value.kind === "ModelValue") return this.writeName(start, value.name);
    if (value.kind !== "Interval") return UNPARSED;
    if (value.low < 0) this.isParsed = false;
    const lowEnd = this.writeInteger(start, value.low);
    this.bytes[lowEnd] = DOT;
    this.bytes[lowEnd + 1] = DOT;
    return this.writeInteger(lowEnd + 2, value.high);
  }

  private writeOneLine(root: Value): number {
    this.isParsed = true;
    let length = this.length;
    let bytes = this.bytes;
    let nodes = this.nodes;
    let nodeCount = 0;
    let depth = 0;
    let group = -1;
    let kind = SET;
    let items = NO_VALUES;
    let keys: Value[] | undefined;
    let index = 0;
    let value = root;
    let isKey = false;
    while (true) {
      if (nodeCount + 2 * GROUP_SIZE > nodes.length) nodes = this.growNodes();
      if (length + DELIMITER_BYTES > bytes.length) bytes = this.reserve(length, 0);
      if (
        typeof value === "object" &&
        (value.kind === "Set" ||
          value.kind === "Function" ||
          (value.kind === "Interval" && value.low > value.high))
      ) {
        if (group !== -1) nodes[group + INDEX] = index;
        nodes[nodeCount] = ~length;
        nodes[nodeCount + PARENT] = group;
        nodes[nodeCount + IS_KEY] = isKey ? 1 : 0;
        group = nodeCount;
        nodeCount += GROUP_SIZE;
        index = -1;
        isKey = false;
        keys = undefined;
        if (value.kind === "Function") {
          kind = getFunctionKind(value);
          items = value.range;
          if (kind >= RECORD) keys = value.domain;
          if (keys !== undefined && getWrittenKeys(value) !== keys) {
            const pairs = getPrintedPairs(value);
            keys = pairs.map((pair) => pair[0]);
            items = pairs.map((pair) => pair[1]);
          }
        } else {
          kind = SET;
          items = value.kind === "Set" ? value.elements : NO_VALUES;
        }
        nodes[group + KIND] = kind;
        this.groupItems[depth] = items;
        this.groupKeys[depth] = keys;
        depth++;
        bytes[length++] = OPENINGS[kind];
        if (kind === SEQUENCE) bytes[length++] = OPENINGS[kind];
        if (
          items.length === 0 &&
          value.kind === "Function" &&
          getEmptyFunctionText(value) === "<< >>"
        ) {
          bytes[length++] = SPACE;
        }
      } else {
        nodes[nodeCount++] = length;
        if (typeof value === "number" && value >= 0 && value < 10) {
          bytes[length++] = ZERO + value;
        } else {
          length = this.writeAtom(length, value);
          bytes = this.bytes;
        }
        if (length === UNPARSED || depth === 0) return length;
      }
      while (!isKey && ++index === items.length) {
        if (length + DELIMITER_BYTES > bytes.length) bytes = this.reserve(length, 0);
        bytes[length++] = CLOSINGS[kind];
        if (kind === SEQUENCE) bytes[length++] = CLOSINGS[kind];
        nodes[group + END] = length;
        nodes[group + NEXT] = nodeCount;
        if (--depth === 0) return length;
        isKey = nodes[group + IS_KEY] === 1;
        group = nodes[group + PARENT];
        index = nodes[group + INDEX];
        kind = nodes[group + KIND];
        items = this.groupItems[depth - 1];
        keys = this.groupKeys[depth - 1];
      }
      if (!isKey && index > 0) {
        if (kind === FUNCTION) {
          bytes[length++] = SPACE;
          bytes[length++] = AT_SIGN;
          bytes[length++] = AT_SIGN;
        } else bytes[length++] = COMMA;
        bytes[length++] = SPACE;
      }
      if (keys === undefined) {
        value = items[index];
        continue;
      }
      if (kind === FUNCTION) {
        const key = keys[index];
        if (!isKey && typeof key === "number" && key >= 0 && key < 10) {
          nodes[nodeCount++] = length;
          bytes[length++] = ZERO + key;
          isKey = true;
        }
        if (isKey) {
          isKey = false;
          bytes[length++] = SPACE;
          bytes[length++] = COLON;
          bytes[length++] = GREATER;
          bytes[length++] = SPACE;
          value = items[index];
        } else {
          isKey = true;
          value = key;
        }
        continue;
      }
      nodes[nodeCount++] = length;
      length = this.writeName(length, String(keys[index]));
      if (length === UNPARSED) return UNPARSED;
      bytes = this.bytes;
      bytes[length++] = SPACE;
      bytes[length++] = BAR;
      bytes[length++] = MINUS;
      bytes[length++] = GREATER;
      bytes[length++] = SPACE;
      value = items[index];
    }
  }

  private copyText(target: number, start: number, end: number) {
    const bytes = this.reserve(target, end - start);
    if (end - start > LONGEST_LOOPED_COPY) {
      bytes.copyWithin(target, start, end);
      return target + end - start;
    }
    let length = target;
    for (let index = start; index < end; index++) bytes[length++] = bytes[index];
    return length;
  }

  private writeLine(start: number, ending: Uint8Array, pad: number) {
    const bytes = this.reserve(start, pad + 1);
    let length = writeBytes(bytes, start, ending);
    bytes[length++] = NEW_LINE;
    for (let index = 0; index < pad; index++) bytes[length++] = SPACE;
    return length;
  }

  private openGroup(group: number, columnWidth: number, trailerWidth: number, pad: number) {
    const nodes = this.nodes;
    const layout = LAYOUTS[nodes[group + KIND]];
    nodes[group + INNER_WIDTH] = columnWidth - layout.padWidth;
    nodes[group + TRAILER_WIDTH] = trailerWidth + layout.close.length;
    nodes[group + PAD] = pad + layout.padWidth;
    return layout.open;
  }

  private layOut(start: number) {
    const nodes = this.nodes;
    const getStart = (node: number) => (nodes[node] < 0 ? ~nodes[node] : nodes[node]);
    const getNext = (node: number) => (nodes[node] < 0 ? nodes[node + NEXT] : node + 1);
    let group = 0;
    let node = GROUP_SIZE;
    let isValue = false;
    let length = writeBytes(this.reserve(start, 0), start, this.openGroup(0, WIDTH, 0, 0));
    while (true) {
      const layout = LAYOUTS[nodes[group + KIND]];
      const groupNext = nodes[group + NEXT];
      if (node === groupNext) {
        length = writeBytes(this.reserve(length, 0), length, layout.close);
        if (group === 0) return length;
        isValue = nodes[group + IS_KEY] === 1;
        group = nodes[group + PARENT];
        continue;
      }
      const lastEnd = nodes[group + END] - layout.closingWidth;
      const innerTrailer = nodes[group + TRAILER_WIDTH];
      const separatorWidth = layout.separator.length;
      const textStart = getStart(node);
      const next = getNext(node);
      let width = nodes[group + INNER_WIDTH];
      let pad = nodes[group + PAD];
      let end = next === groupNext ? lastEnd : getStart(next) - separatorWidth - 1;
      let trailerWidth = next === groupNext ? innerTrailer : separatorWidth;
      if (isValue) {
        isValue = false;
        width -= layout.dividerPadWidth;
        pad += layout.dividerPadWidth;
        length = this.writeLine(length, layout.divider, pad);
      } else {
        if (node !== group + GROUP_SIZE) length = this.writeLine(length, layout.separator, pad);
        if (layout.divider.length > 0) {
          const after = getNext(next);
          const pairEnd = after === groupNext ? lastEnd : getStart(after) - separatorWidth - 1;
          const pairTrailer = after === groupNext ? innerTrailer : separatorWidth;
          if (pairEnd - textStart <= width - pairTrailer) {
            length = this.copyText(length, textStart, pairEnd);
            node = after;
            continue;
          }
          isValue = true;
          end = getStart(next) - layout.divider.length - 1;
          trailerWidth = layout.divider.length;
          if (end - textStart > width - trailerWidth) trailerWidth += innerTrailer;
        }
      }
      if (nodes[node] >= 0 || end - textStart <= width - trailerWidth) {
        length = this.copyText(length, textStart, end);
        node = next;
        continue;
      }
      isValue = false;
      length = writeBytes(
        this.reserve(length, 0),
        length,
        this.openGroup(node, width, trailerWidth, pad),
      );
      group = node;
      node += GROUP_SIZE;
    }
  }
}
