import type { SourceLocation, SourceRange } from "./ast";

export interface PositionTable {
  readonly module: string;
  readonly lines: Int32Array;
  readonly columns: Int32Array;
  readonly endColumns: Int32Array;
  getLine?(index: number): number;
  getColumn?(index: number): number;
  getEndColumn?(index: number): number;
}

export class DeferredPositionTable implements PositionTable {
  readonly module: string;
  readonly #prefixCount: number;
  readonly #prefixLineOffset: number;
  readonly #prefixLines: Int32Array;
  readonly #prefixColumns: Int32Array;
  readonly #prefixEndColumns: Int32Array;
  readonly #tailLines: Int32Array;
  readonly #tailColumns: Int32Array;
  readonly #tailEndColumns: Int32Array;
  readonly #totalCount: number;
  #materializedLines: Int32Array | undefined;
  #materializedColumns: Int32Array | undefined;
  #materializedEndColumns: Int32Array | undefined;

  constructor(
    module: string,
    prefixLineOffset: number,
    prefixLines: Int32Array,
    prefixColumns: Int32Array,
    prefixEndColumns: Int32Array,
    tailLines: Int32Array,
    tailColumns: Int32Array,
    tailEndColumns: Int32Array,
  ) {
    this.module = module;
    this.#prefixCount = prefixLines.length;
    this.#prefixLineOffset = prefixLineOffset;
    this.#prefixLines = prefixLines;
    this.#prefixColumns = prefixColumns;
    this.#prefixEndColumns = prefixEndColumns;
    this.#tailLines = tailLines;
    this.#tailColumns = tailColumns;
    this.#tailEndColumns = tailEndColumns;
    this.#totalCount = prefixLines.length + tailLines.length;
  }

  getLine(index: number): number {
    const pCount = this.#prefixCount;
    return index < pCount
      ? this.#prefixLines[index] + this.#prefixLineOffset
      : this.#tailLines[index - pCount];
  }

  getColumn(index: number): number {
    const pCount = this.#prefixCount;
    return index < pCount ? this.#prefixColumns[index] : this.#tailColumns[index - pCount];
  }

  getEndColumn(index: number): number {
    const pCount = this.#prefixCount;
    return index < pCount ? this.#prefixEndColumns[index] : this.#tailEndColumns[index - pCount];
  }

  get lines(): Int32Array {
    let out = this.#materializedLines;
    if (out === undefined) {
      out = new Int32Array(this.#totalCount);
      const pCount = this.#prefixCount;
      const pLines = this.#prefixLines;
      const lineOff = this.#prefixLineOffset;
      for (let i = 0; i < pCount; i++) out[i] = pLines[i] + lineOff;
      out.set(this.#tailLines, pCount);
      this.#materializedLines = out;
    }
    return out;
  }

  get columns(): Int32Array {
    let out = this.#materializedColumns;
    if (out === undefined) {
      out = new Int32Array(this.#totalCount);
      out.set(this.#prefixColumns, 0);
      out.set(this.#tailColumns, this.#prefixCount);
      this.#materializedColumns = out;
    }
    return out;
  }

  get endColumns(): Int32Array {
    let out = this.#materializedEndColumns;
    if (out === undefined) {
      out = new Int32Array(this.#totalCount);
      out.set(this.#prefixEndColumns, 0);
      out.set(this.#tailEndColumns, this.#prefixCount);
      this.#materializedEndColumns = out;
    }
    return out;
  }
}

export class TokenLocation implements SourceLocation {
  readonly line: number;
  readonly column: number;
  readonly #table: PositionTable;
  #startToken: number;
  #endToken: number;

  constructor(line: number, column: number, table: PositionTable, startToken = -1, endToken = -1) {
    this.line = line;
    this.column = column;
    this.#table = table;
    this.#startToken = startToken;
    this.#endToken = endToken;
  }

  get table() {
    return this.#table;
  }

  get startToken() {
    return this.#startToken;
  }

  get endToken() {
    return this.#endToken;
  }

  get module(): string | undefined {
    return this.#endToken < 0 ? undefined : this.#table.module;
  }

  get range(): SourceRange | undefined {
    const table = this.#table;
    const start = this.#startToken;
    const end = this.#endToken;
    return end < 0
      ? undefined
      : {
          module: table.module,
          start: {
            line: table.getLine !== undefined ? table.getLine(start) : table.lines[start],
            column: table.getColumn !== undefined ? table.getColumn(start) : table.columns[start],
          },
          end: {
            line: table.getLine !== undefined ? table.getLine(end) : table.lines[end],
            column:
              table.getEndColumn !== undefined ? table.getEndColumn(end) : table.endColumns[end],
          },
        };
  }

  setRange(startToken: number, endToken: number) {
    this.#startToken = startToken;
    this.#endToken = endToken;
  }

  toJSON() {
    const table = this.#table;
    const range =
      this.#endToken < 0
        ? undefined
        : new TokenRange(table.module, table, this.#startToken, this.#endToken);
    return { line: this.line, column: this.column, range };
  }
}

export class TokenRange implements SourceRange {
  readonly module: string;
  readonly #table: PositionTable;
  readonly #startToken: number;
  readonly #endToken: number;

  constructor(module: string, table: PositionTable, startToken: number, endToken: number) {
    this.module = module;
    this.#table = table;
    this.#startToken = startToken;
    this.#endToken = endToken;
  }

  get table() {
    return this.#table;
  }

  get startToken() {
    return this.#startToken;
  }

  get endToken() {
    return this.#endToken;
  }

  get start(): SourceLocation {
    const table = this.#table;
    const idx = this.#startToken;
    return {
      line: table.getLine !== undefined ? table.getLine(idx) : table.lines[idx],
      column: table.getColumn !== undefined ? table.getColumn(idx) : table.columns[idx],
    };
  }

  get end(): SourceLocation {
    const table = this.#table;
    const idx = this.#endToken;
    return {
      line: table.getLine !== undefined ? table.getLine(idx) : table.lines[idx],
      column: table.getEndColumn !== undefined ? table.getEndColumn(idx) : table.endColumns[idx],
    };
  }

  toJSON() {
    return { module: this.module, start: this.start, end: this.end };
  }
}

export const getLocationModule = (location: SourceLocation) =>
  location instanceof TokenLocation ? location.module : location.range?.module;

export const withRangeStart = (range: SourceRange, start: SourceLocation): SourceRange => ({
  module: range.module,
  start,
  end: range.end,
});

export const withRangeEnd = (range: SourceRange, end: SourceLocation): SourceRange => ({
  module: range.module,
  start: range.start,
  end,
});
