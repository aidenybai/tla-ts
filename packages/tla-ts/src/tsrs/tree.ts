import { NodeFlags, SyntaxKind } from "tsrs/ast";
import { CHILD_PROPERTIES } from "./child-properties";
import { type NodeList, type ParentNode, SourceFile, SyntaxNode } from "./nodes";
import { decodeText, restoreSurrogates } from "./wtf8";

const STRING_OFFSETS_POSITION = 24;
const STRINGS_POSITION = 28;
const EXTENDED_DATA_POSITION = 32;
const STRUCTURED_DATA_POSITION = 36;
const NODES_POSITION = 40;
const SOURCE_FILE_ID_POSITION = 44;
const LEASE_POSITION = 52;

const RECORD_WORDS = 7;
const END_WORD = 2;
const NEXT_WORD = 3;
const PARENT_WORD = 4;
const DATA_WORD = 5;
const FLAGS_WORD = 6;
const LIST_KIND = 0xffffffff;
const OFFSET_MASK = 0x00ffffff;
const CHILDREN_MASK = 0xff;
const ACCESS_CHILDREN = 0b101;
const NO_STRUCTURED_DATA = 0xffffffff;
const STATEMENTS_INDEX = 2;
const JSX_TAG_KINDS: ReadonlySet<number> = new Set([
  SyntaxKind.JsxOpeningElement,
  SyntaxKind.JsxSelfClosingElement,
  SyntaxKind.JsxFragment,
]);
const NO_NAMES: readonly string[] = [];

const PREFIX_OPERATORS = [
  SyntaxKind.PlusToken,
  SyntaxKind.MinusToken,
  SyntaxKind.TildeToken,
  SyntaxKind.ExclamationToken,
  SyntaxKind.PlusPlusToken,
  SyntaxKind.MinusMinusToken,
];
const TYPE_OPERATORS = [
  SyntaxKind.KeyOfKeyword,
  SyntaxKind.ReadonlyKeyword,
  SyntaxKind.UniqueKeyword,
];
const PHASE_MODIFIERS = [
  undefined,
  SyntaxKind.TypeKeyword,
  SyntaxKind.DeferKeyword,
  SyntaxKind.SourceKeyword,
];

const getHeaderId = (bytes: Uint8Array, position: number) =>
  String(new DataView(bytes.buffer, bytes.byteOffset).getBigUint64(position, true));

export const getTreeId = (bytes: Uint8Array) => getHeaderId(bytes, SOURCE_FILE_ID_POSITION);

export const getTreeLease = (bytes: Uint8Array) => getHeaderId(bytes, LEASE_POSITION);

export interface FileReference {
  pos: number;
  end: number;
  fileName: string;
}

const setData = (node: SyntaxNode, data: number) => {
  switch (node.kind) {
    case SyntaxKind.Block:
    case SyntaxKind.ArrayLiteralExpression:
    case SyntaxKind.ObjectLiteralExpression:
      node.multiLine = (data & 1) !== 0;
      return;
    case SyntaxKind.HeritageClause:
      node.token = data === 1 ? SyntaxKind.ImplementsKeyword : SyntaxKind.ExtendsKeyword;
      return;
    case SyntaxKind.ExportAssignment:
      node.isExportEquals = data === 1 ? true : undefined;
      return;
    case SyntaxKind.ExportSpecifier:
    case SyntaxKind.ImportEqualsDeclaration:
    case SyntaxKind.ExportDeclaration:
    case SyntaxKind.ImportSpecifier:
      node.isTypeOnly = data === 1;
      return;
    case SyntaxKind.ImportClause:
      node.isTypeOnly = data === 1;
      node.phaseModifier = PHASE_MODIFIERS[data];
      return;
    case SyntaxKind.PrefixUnaryExpression:
      node.operator = PREFIX_OPERATORS[data];
      return;
    case SyntaxKind.PostfixUnaryExpression:
      node.operator = data === 1 ? SyntaxKind.MinusMinusToken : SyntaxKind.PlusPlusToken;
      return;
    case SyntaxKind.MetaProperty:
      node.keywordToken = data === 1 ? SyntaxKind.NewKeyword : SyntaxKind.ImportKeyword;
      return;
    case SyntaxKind.TypeOperator:
      node.operator = TYPE_OPERATORS[data];
      return;
    case SyntaxKind.ImportAttributes:
      node.multiLine = (data & 1) !== 0;
      node.token = (data & 2) === 0 ? SyntaxKind.WithKeyword : SyntaxKind.AssertKeyword;
      return;
    case SyntaxKind.JsxText:
      node.containsOnlyTriviaWhiteSpaces = data === 1;
      return;
    case SyntaxKind.ImportType:
      node.isTypeOf = data === 1;
      return;
    case SyntaxKind.JSDocTypeLiteral:
      node.isArrayType = data === 1;
      return;
    case SyntaxKind.JSDocParameterTag:
    case SyntaxKind.JSDocPropertyTag:
      node.isBracketed = (data & 1) !== 0;
      node.isNameFirst = (data & 2) !== 0;
      return;
    case SyntaxKind.ModuleDeclaration:
      node.keyword = data === 1 ? SyntaxKind.NamespaceKeyword : SyntaxKind.ModuleKeyword;
      return;
  }
};

const isTextKind = (kind: SyntaxKind) =>
  kind === SyntaxKind.JsxText ||
  kind === SyntaxKind.PrivateIdentifier ||
  kind === SyntaxKind.JSDocText ||
  kind === SyntaxKind.JSDocLink ||
  kind === SyntaxKind.JSDocLinkPlain ||
  kind === SyntaxKind.JSDocLinkCode;

const isLiteralKind = (kind: SyntaxKind) =>
  kind >= SyntaxKind.FirstLiteralToken && kind <= SyntaxKind.LastTemplateToken;

const isCastKind = (kind: SyntaxKind) =>
  kind === SyntaxKind.AsExpression || kind === SyntaxKind.SatisfiesExpression;

const getPendingName = (kind: SyntaxKind, mask: number) =>
  (CHILD_PROPERTIES.get(kind) ?? NO_NAMES)[31 - Math.clz32(mask & -mask)];

const takeName = (kind: SyntaxKind, pending: Int32Array, index: number) => {
  const mask = pending[index];
  pending[index] = mask & (mask - 1);
  return getPendingName(kind, mask);
};

// HACK: tsrs also writes the signature that a function's JSDoc type names, which has no property in the table.
const skipReparsed = (kind: SyntaxKind, pending: Int32Array, index: number) => {
  const mask = pending[index];
  if (mask === 0) return;
  const name = getPendingName(kind, mask);
  if (name !== "body" && name !== "equalsGreaterThanToken") pending[index] = mask & (mask - 1);
};

const getTokenName = (name: string, kind: SyntaxKind) =>
  name !== "postfixToken"
    ? name
    : kind === SyntaxKind.QuestionToken
      ? "questionToken"
      : "exclamationToken";

const removeList = (parent: ParentNode, list: NodeList) => {
  if (parent instanceof SourceFile) return;
  const names = CHILD_PROPERTIES.get(parent.kind) ?? [];
  const name = names.find((innerName) => parent[innerName] === list);
  if (name === undefined || name === "parameters" || name === "arguments") return;
  parent[name] = undefined;
  parent.slots = (parent.slots ?? []).filter((slot) => slot !== list);
};

export class SyntaxTree {
  private readonly file: SourceFile;
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly words: Uint32Array;
  private readonly strings: number;
  private readonly stringOffsets: number;
  private readonly fileData: number;
  private readonly structuredData: number;
  private readonly extendedData: number;
  private readonly isAscii: boolean;
  private readonly textLength: number;
  private readonly hasSurrogates: boolean;
  private readonly nodes: (SyntaxNode | undefined)[];
  private readonly isFile: boolean;
  private readonly statementStarts: number[];
  private readonly endOfFileIndex: number;
  private hasAllStatements: boolean;
  private isForcedModule: boolean;

  constructor(file: SourceFile, bytes: Uint8Array) {
    this.file = file;
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const start = this.view.getUint32(NODES_POSITION, true);
    this.words = new Uint32Array(new Uint8Array(bytes.subarray(start)).buffer);
    this.strings = this.view.getUint32(STRINGS_POSITION, true);
    this.stringOffsets = this.view.getUint32(STRING_OFFSETS_POSITION, true);
    this.extendedData = this.view.getUint32(EXTENDED_DATA_POSITION, true);
    this.structuredData = this.view.getUint32(STRUCTURED_DATA_POSITION, true);
    this.nodes = [];
    this.nodes.length = this.words.length / RECORD_WORDS;
    this.statementStarts = [];
    this.hasAllStatements = false;
    this.isForcedModule = false;
    this.hasSurrogates = file.hasText() && !file.text.isWellFormed();
    this.isFile = this.words[RECORD_WORDS] === SyntaxKind.SourceFile;
    if (!this.isFile) {
      this.fileData = 0;
      this.textLength = 0;
      this.isAscii = false;
      this.endOfFileIndex = 0;
      return;
    }
    this.fileData = this.extendedData + (this.words[RECORD_WORDS + DATA_WORD] & OFFSET_MASK);
    const textIndex = this.view.getUint32(this.fileData, true);
    this.textLength =
      this.view.getUint32(this.stringOffsets + textIndex * 4 + 4, true) -
      this.view.getUint32(this.stringOffsets + textIndex * 4, true);
    this.isAscii = this.textLength === this.words[RECORD_WORDS + END_WORD];
    this.endOfFileIndex = this.words[STATEMENTS_INDEX * RECORD_WORDS + NEXT_WORD];
    const count = this.words[STATEMENTS_INDEX * RECORD_WORDS + DATA_WORD];
    let index = STATEMENTS_INDEX + 1;
    for (let position = 0; position < count; position++) {
      this.statementStarts.push(index);
      index = this.words[index * RECORD_WORDS + NEXT_WORD];
    }
  }

  getText() {
    return this.getString(this.view.getUint32(this.fileData, true));
  }

  getFileName() {
    return this.getString(this.view.getUint32(this.fileData + 4, true));
  }

  getFlags() {
    return this.words[RECORD_WORDS + FLAGS_WORD];
  }

  getLanguageVariant() {
    return this.view.getUint32(this.fileData + 12, true);
  }

  getScriptKind() {
    return this.view.getUint32(this.fileData + 16, true);
  }

  getReferencedFiles() {
    return this.readReferences(20);
  }

  getTypeReferenceDirectives() {
    return this.readReferences(24);
  }

  getLibReferenceDirectives() {
    return this.readReferences(28);
  }

  getImports() {
    return this.readNodes(32);
  }

  getModuleAugmentations() {
    return this.readNodes(36);
  }

  getExternalModuleIndicator() {
    const index = this.view.getUint32(this.fileData + 44, true);
    if (index === 0) return this.isForcedModule ? true : undefined;
    return index === 1 ? true : this.getNode(index);
  }

  getCommonJsModuleIndicator() {
    const index = this.view.getUint32(this.fileData + 48, true);
    return index === 0 ? undefined : this.getNode(index);
  }

  forceModule() {
    this.isForcedModule = true;
  }

  hasJsxTag() {
    for (let word = RECORD_WORDS; word < this.words.length; word += RECORD_WORDS) {
      if (JSX_TAG_KINDS.has(this.words[word])) return true;
    }
    return false;
  }

  hasErrors() {
    for (let word = RECORD_WORDS; word < this.words.length; word += RECORD_WORDS) {
      if (
        this.words[word] !== LIST_KIND &&
        (this.words[word + FLAGS_WORD] & (NodeFlags.ThisNodeHasError | NodeFlags.JSDoc)) ===
          NodeFlags.ThisNodeHasError
      ) {
        return true;
      }
    }
    return false;
  }

  getNode(index: number): ParentNode {
    if (index === 1) return this.file;
    if (this.nodes[index] === undefined) {
      if (index >= this.endOfFileIndex) this.readRange(this.endOfFileIndex, this.nodes.length);
      else this.readStatement(this.getStatementPosition(index));
    }
    // HACK: tsrs copies JSDoc types into the code, where TypeScript 6 has only the node around them.
    for (let position = index; position > 1;) {
      const node = this.nodes[position];
      if (node !== undefined) return node;
      position = this.words[position * RECORD_WORDS + PARENT_WORD];
    }
    return this.file;
  }

  getStatements(): NodeList {
    const list = this.createList(STATEMENTS_INDEX, this.file);
    for (let position = 0; position < this.statementStarts.length; position++) {
      this.readStatement(position);
      const statement = this.nodes[this.statementStarts[position]];
      if (statement !== undefined) list.push(statement);
    }
    this.hasAllStatements = true;
    return list;
  }

  getEndOfFileToken() {
    this.getNode(this.endOfFileIndex);
    return this.nodes[this.endOfFileIndex];
  }

  getRoot() {
    this.readRange(1, this.nodes.length);
    return this.nodes[1];
  }

  encodeNode(root: SyntaxNode) {
    const records = [0, 0, 0, 0, 0, 0, 0];
    const kinds: SyntaxKind[] = [0];
    const addRecord = (index: number, parent: number) => {
      const start = index * RECORD_WORDS;
      const added = kinds.length;
      for (let word = 0; word < RECORD_WORDS; word++) records.push(this.words[start + word]);
      records[added * RECORD_WORDS + PARENT_WORD] = parent;
      kinds.push(this.words[start]);
      return added;
    };
    const addNode = (node: SyntaxNode, parent: number) => {
      const added = addRecord(node.index, parent);
      addChildren(node.index, node.replacements, added);
      return added;
    };
    const addChildren = (
      index: number,
      replacements: ReadonlyMap<number, SyntaxNode> | undefined,
      parent: number,
    ) => {
      let previous = 0;
      let child = this.words[(index + 1) * RECORD_WORDS + PARENT_WORD] === index ? index + 1 : 0;
      while (child !== 0) {
        const replacement = replacements?.get(child);
        const added =
          replacement === undefined ? addRecord(child, parent) : addNode(replacement, parent);
        if (replacement === undefined) {
          const isList = this.words[child * RECORD_WORDS] === LIST_KIND;
          addChildren(child, isList ? replacements : undefined, added);
        }
        if (previous !== 0) records[previous * RECORD_WORDS + NEXT_WORD] = added;
        records[added * RECORD_WORDS + NEXT_WORD] = 0;
        previous = added;
        child = this.words[child * RECORD_WORDS + NEXT_WORD];
      }
    };
    records[addNode(root, 0) * RECORD_WORDS + NEXT_WORD] = 0;
    const start = this.view.getUint32(NODES_POSITION, true);
    const bytes = new Uint8Array(start + records.length * 4);
    bytes.set(this.bytes.subarray(0, start));
    const view = new DataView(bytes.buffer);
    for (let word = 0; word < records.length; word++) {
      view.setUint32(start + word * 4, records[word], true);
    }
    return { bytes, kinds };
  }

  private getStatementPosition(index: number) {
    let low = 0;
    let high = this.statementStarts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.statementStarts[middle] <= index) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  private readStatement(position: number) {
    const start = this.statementStarts[position];
    if (this.hasAllStatements || this.nodes[start] !== undefined) return;
    const end =
      position + 1 < this.statementStarts.length
        ? this.statementStarts[position + 1]
        : this.endOfFileIndex;
    this.readRange(start, end);
  }

  private createList(index: number, parent: ParentNode): NodeList {
    const word = index * RECORD_WORDS;
    return Object.assign([], {
      pos: this.words[word + 1] | 0,
      end: this.words[word + END_WORD] | 0,
      hasTrailingComma: (this.words[word + FLAGS_WORD] & 1) !== 0,
      parent,
    });
  }

  private readRange(start: number, end: number) {
    const words = this.words;
    const nodes = this.nodes;
    const lists: (NodeList | undefined)[] = [];
    lists.length = end - start;
    const pending = new Int32Array(end - start);
    let casts: Map<number, number> | undefined;
    // HACK: tsrs also writes a list that holds only nodes from JSDoc, which TypeScript 6 leaves out.
    let trimmed: Set<number> | undefined;
    for (let index = start; index < end; index++) {
      const word = index * RECORD_WORDS;
      let kind = words[word];
      const flags = words[word + FLAGS_WORD];
      let parentIndex = words[word + PARENT_WORD];
      if (casts !== undefined) {
        const outer = casts.get(parentIndex);
        if (outer !== undefined) {
          casts.set(parentIndex, 0);
          if (outer === 0) continue;
          parentIndex = outer;
        }
      }
      const isTop = index === start;
      const list = isTop ? undefined : lists[parentIndex - start];
      const parent = isTop
        ? undefined
        : nodes[list === undefined ? parentIndex : words[parentIndex * RECORD_WORDS + PARENT_WORD]];
      if (!isTop && parent === undefined) continue;
      if (kind === LIST_KIND) {
        if (parent === undefined) continue;
        const innerList = this.createList(index, parent);
        parent[takeName(parent.kind, pending, parentIndex - start)] = innerList;
        (parent.slots ??= []).push(innerList);
        lists[index - start] = innerList;
        continue;
      }
      // HACK: tsrs wraps the operand of a JSDoc cast in a node with the same end, which TypeScript 6 doesn't have.
      if (isCastKind(kind) && words[word + END_WORD] === words[word + RECORD_WORDS + END_WORD]) {
        (casts ??= new Map()).set(index, parentIndex);
        continue;
      }
      if ((flags & NodeFlags.Reparsed) !== 0) {
        if (list !== undefined) (trimmed ??= new Set()).add(parentIndex);
        else if (parent !== undefined) skipReparsed(parent.kind, pending, parentIndex - start);
        continue;
      }
      // HACK: tsrs writes what an interface extends as a type reference, whose parts have the same places.
      if (kind === SyntaxKind.TypeReference && parent?.kind === SyntaxKind.HeritageClause) {
        kind = SyntaxKind.ExpressionWithTypeArguments;
      }
      const isAccess =
        kind === SyntaxKind.QualifiedName &&
        (parent?.kind === SyntaxKind.ExpressionWithTypeArguments ||
          parent?.kind === SyntaxKind.PropertyAccessExpression);
      if (isAccess) kind = SyntaxKind.PropertyAccessExpression;
      const node = new SyntaxNode(
        kind,
        words[word + 1] | 0,
        words[word + END_WORD] | 0,
        flags,
        parent ?? (this.isFile ? this.file : undefined),
        this.file,
        index,
      );
      nodes[index] = node;
      const data = words[word + DATA_WORD];
      if (kind === SyntaxKind.Identifier || isTextKind(kind)) {
        node.text = this.getString(data & OFFSET_MASK);
      } else if (isLiteralKind(kind)) {
        node.text = this.getString(
          this.view.getUint32(this.extendedData + (data & OFFSET_MASK), true),
        );
      } else {
        const names = CHILD_PROPERTIES.get(kind);
        if (names !== undefined) {
          pending[index - start] = isAccess ? ACCESS_CHILDREN : data & CHILDREN_MASK;
          for (let position = 0; position < names.length; position++) {
            node[names[position]] = undefined;
          }
        }
      }
      setData(node, (data >>> 24) & 0x3f);
      if (parent === undefined) continue;
      if (list !== undefined) {
        list.push(node);
        continue;
      }
      if (kind === SyntaxKind.JSDoc) {
        (parent.jsDoc ??= []).push(node);
        continue;
      }
      parent[getTokenName(takeName(parent.kind, pending, parentIndex - start), kind)] = node;
      (parent.slots ??= []).push(node);
    }
    if (trimmed === undefined) return;
    for (const index of trimmed) {
      const list = lists[index - start];
      const parent = nodes[words[index * RECORD_WORDS + PARENT_WORD]];
      if (list === undefined || list.length > 0 || parent === undefined) continue;
      removeList(parent, list);
    }
  }

  private getString(index: number): string {
    const offset = this.stringOffsets + index * 4;
    const start = this.view.getUint32(offset, true);
    const end = this.view.getUint32(offset + 4, true);
    if (this.isAscii && end <= this.textLength && this.file.hasText()) {
      return this.file.text.slice(start, end);
    }
    const text = decodeText(this.bytes.subarray(this.strings + start, this.strings + end));
    return this.hasSurrogates ? restoreSurrogates(text) : text;
  }

  private readReferences(position: number): FileReference[] {
    const reader = this.createReader(position);
    if (reader === undefined) return [];
    return reader.readList(() => {
      reader.readLength();
      const start = reader.readNumber();
      const end = reader.readNumber();
      const fileName = reader.readString();
      reader.readNumber();
      reader.skipByte();
      return { pos: start, end, fileName };
    });
  }

  private readNodes(position: number): ParentNode[] {
    const reader = this.createReader(position);
    return reader === undefined
      ? []
      : reader
          .readList(() => reader.readNumber())
          .filter((index) => !this.isReparsed(index))
          .map((index) => this.getNode(index));
  }

  private isReparsed(index: number) {
    return (this.words[index * RECORD_WORDS + FLAGS_WORD] & NodeFlags.Reparsed) !== 0;
  }

  private createReader(position: number) {
    const offset = this.view.getUint32(this.fileData + position, true);
    return offset === NO_STRUCTURED_DATA
      ? undefined
      : new MessagePackReader(this.bytes, this.view, this.structuredData + offset);
  }
}

class MessagePackReader {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private position: number;

  constructor(bytes: Uint8Array, view: DataView, position: number) {
    this.bytes = bytes;
    this.view = view;
    this.position = position;
  }

  readList<Item>(readItem: () => Item): Item[] {
    const items: Item[] = [];
    const length = this.readLength();
    for (let count = 0; count < length; count++) items.push(readItem());
    return items;
  }

  readLength() {
    return this.readSized(0x90, 0x0f, 0xdc);
  }

  readString() {
    const first = this.bytes[this.position];
    const length =
      first >= 0xa0 && first < 0xc0 ? this.readSized(0xa0, 0x1f, 0) : this.readLong(0xd9);
    const start = this.position;
    this.position += length;
    return decodeText(this.bytes.subarray(start, this.position));
  }

  readNumber() {
    const first = this.bytes[this.position];
    if (first < 0x80) {
      this.position++;
      return first;
    }
    return this.readLong(0xcc);
  }

  skipByte() {
    this.position++;
  }

  private readSized(tag: number, mask: number, long: number) {
    const first = this.bytes[this.position];
    if ((first & ~mask) === tag) {
      this.position++;
      return first & mask;
    }
    return this.readLong(long - 1);
  }

  private readLong(tag: number) {
    const width = 1 << (this.bytes[this.position] - tag);
    const start = this.position + 1;
    this.position = start + width;
    return width === 1
      ? this.view.getUint8(start)
      : width === 2
        ? this.view.getUint16(start, false)
        : this.view.getUint32(start, false);
  }
}
