import {
  computeLineStarts,
  getChildren,
  getFirstToken,
  getLastToken,
  isJSDocNodeKind,
  NodeFlags,
  skipTrivia,
  SyntaxKind,
} from "tsrs/ast";
import type { SyntaxTree } from "./tree";

export interface NodeList extends Array<SyntaxNode> {
  pos: number;
  end: number;
  hasTrailingComma: boolean;
  parent: ParentNode;
}

type NodeVisitor = (node: SyntaxNode) => unknown;
type ListVisitor = (list: NodeList) => unknown;

const visitSlots = (
  slots: readonly (SyntaxNode | NodeList)[],
  visitNode: NodeVisitor,
  visitList: ListVisitor | undefined,
) => {
  for (let position = 0; position < slots.length; position++) {
    const slot = slots[position];
    if (!Array.isArray(slot)) {
      const result = visitNode(slot);
      if (result) return result;
    } else if (visitList !== undefined) {
      const result = visitList(slot);
      if (result) return result;
    } else {
      for (let index = 0; index < slot.length; index++) {
        const result = visitNode(slot[index]);
        if (result) return result;
      }
    }
  }
  return undefined;
};

// HACK: the helpers of tsrs read only members that these nodes have, but their types ask for more.
abstract class NodeMethods {
  abstract kind: SyntaxKind;
  abstract pos: number;
  abstract end: number;
  abstract flags: number;
  abstract parent: ParentNode | undefined;
  abstract jsDoc: SyntaxNode[] | undefined;

  abstract getSourceFile(): SourceFile;
  abstract forEachChild(visitNode: NodeVisitor, visitList?: ListVisitor): unknown;

  getStart(file = this.getSourceFile(), shouldIncludeJsDoc = false): number {
    if (this.pos === this.end && this.kind !== SyntaxKind.EndOfFile) return this.pos;
    if (isJSDocNodeKind(this.kind) || this.kind === SyntaxKind.JsxText) {
      return skipTrivia(file.text, this.pos, false, true);
    }
    const comment = shouldIncludeJsDoc ? this.jsDoc?.[0] : undefined;
    return comment === undefined
      ? skipTrivia(file.text, this.pos, false, false, (this.flags & NodeFlags.JSDoc) !== 0)
      : comment.getStart(file);
  }

  getFullStart() {
    return this.pos;
  }

  getEnd() {
    return this.end;
  }

  getWidth(file = this.getSourceFile()) {
    return this.end - this.getStart(file);
  }

  getFullWidth() {
    return this.end - this.pos;
  }

  getText(file = this.getSourceFile()) {
    return file.text.slice(this.getStart(file), this.end);
  }

  getFullText(file = this.getSourceFile()) {
    return file.text.slice(this.pos, this.end);
  }

  getChildren(file = this.getSourceFile()) {
    return getChildren(Object(this), Object(file));
  }

  getChildCount(file = this.getSourceFile()) {
    return this.getChildren(file).length;
  }

  getChildAt(index: number, file = this.getSourceFile()) {
    return this.getChildren(file)[index];
  }

  getFirstToken(file = this.getSourceFile()) {
    return getFirstToken(Object(this), Object(file));
  }

  getLastToken(file = this.getSourceFile()) {
    return getLastToken(Object(this), Object(file));
  }
}

export class SyntaxNode extends NodeMethods {
  kind: SyntaxKind;
  pos: number;
  end: number;
  flags: number;
  parent: ParentNode | undefined;
  file: SourceFile;
  index: number;
  text: string | undefined;
  jsDoc: SyntaxNode[] | undefined;
  slots: (SyntaxNode | NodeList)[] | undefined;
  replacements: ReadonlyMap<number, SyntaxNode> | undefined;
  [property: string]: unknown;

  constructor(
    kind: SyntaxKind,
    start: number,
    end: number,
    flags: number,
    parent: ParentNode | undefined,
    file: SourceFile,
    index: number,
  ) {
    super();
    this.kind = kind;
    this.pos = start;
    this.end = end;
    this.flags = flags;
    this.parent = parent;
    this.file = file;
    this.index = index;
    this.text = undefined;
    this.jsDoc = undefined;
    this.slots = undefined;
    this.replacements = undefined;
  }

  get escapedText() {
    return this.text?.startsWith("__") ? `_${this.text}` : this.text;
  }

  set escapedText(name) {
    this.text = name?.startsWith("___") ? name.slice(1) : name;
  }

  getSourceFile() {
    return this.file;
  }

  forEachChild(visitNode: NodeVisitor, visitList?: ListVisitor) {
    return this.slots === undefined ? undefined : visitSlots(this.slots, visitNode, visitList);
  }
}

export interface SourceFileOptions {
  fileName: string;
  text: string | undefined;
  impliedNodeFormat: number | undefined;
  languageVersion: number;
  readTree: (file: SourceFile) => SyntaxTree;
  readErrors: (file: SourceFile) => readonly unknown[];
}

const DECLARATION_FILE = /\.d\.(?:[^/]*\.)?[cm]?ts$/;

export class SourceFile extends NodeMethods {
  kind = SyntaxKind.SourceFile;
  pos = 0;
  parent = undefined;
  index = 1;
  fileName: string;
  impliedNodeFormat: number | undefined;
  languageVersion: number;
  isDeclarationFile: boolean;
  private readonly options: SourceFileOptions;
  private knownText: string | undefined;
  private knownTree: SyntaxTree | undefined;
  private knownStatements: NodeList | undefined;
  private knownErrors: readonly unknown[] | undefined;
  private lineStarts: readonly number[] | undefined;

  constructor(options: SourceFileOptions) {
    super();
    this.options = options;
    this.fileName = options.fileName;
    this.impliedNodeFormat = options.impliedNodeFormat;
    this.languageVersion = options.languageVersion;
    this.isDeclarationFile = DECLARATION_FILE.test(options.fileName);
    this.knownText = options.text;
    this.knownTree = undefined;
    this.knownStatements = undefined;
    this.knownErrors = undefined;
    this.lineStarts = undefined;
  }

  get tree() {
    return (this.knownTree ??= this.options.readTree(this));
  }

  get text(): string {
    return (this.knownText ??= this.tree.getText());
  }

  set text(text) {
    this.knownText = text;
  }

  get end() {
    return this.text.length;
  }

  get flags() {
    return this.tree.getFlags();
  }

  get statements() {
    return (this.knownStatements ??= this.tree.getStatements());
  }

  get endOfFileToken() {
    return this.tree.getEndOfFileToken();
  }

  get jsDoc() {
    return undefined;
  }

  get languageVariant() {
    return this.tree.getLanguageVariant();
  }

  get scriptKind() {
    return this.tree.getScriptKind();
  }

  get referencedFiles() {
    return this.tree.getReferencedFiles();
  }

  get typeReferenceDirectives() {
    return this.tree.getTypeReferenceDirectives();
  }

  get libReferenceDirectives() {
    return this.tree.getLibReferenceDirectives();
  }

  get imports() {
    return this.tree.getImports();
  }

  get moduleAugmentations() {
    return this.tree.getModuleAugmentations();
  }

  get externalModuleIndicator() {
    return this.tree.getExternalModuleIndicator();
  }

  get commonJsModuleIndicator() {
    return this.tree.getCommonJsModuleIndicator();
  }

  get parseDiagnostics() {
    return (this.knownErrors ??= this.tree.hasErrors() ? this.options.readErrors(this) : []);
  }

  hasText() {
    return this.knownText !== undefined;
  }

  adoptTree(tree: SyntaxTree) {
    this.knownTree ??= tree;
  }

  getSourceFile() {
    return this;
  }

  getLineStarts() {
    return (this.lineStarts ??= computeLineStarts(this.text));
  }

  getLineAndCharacterOfPosition(position: number) {
    const starts = this.getLineStarts();
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= position) low = middle;
      else high = middle - 1;
    }
    return { line: low, character: position - starts[low] };
  }

  getPositionOfLineAndCharacter(line: number, character: number) {
    return this.getLineStarts()[line] + character;
  }

  getLineEndOfPosition(position: number) {
    const starts = this.getLineStarts();
    const line = this.getLineAndCharacterOfPosition(position).line;
    if (line + 1 >= starts.length) return this.end;
    const last = starts[line + 1] - 1;
    return this.text[last] === "\n" && this.text[last - 1] === "\r" ? last - 1 : last;
  }

  forEachChild(visitNode: NodeVisitor, visitList?: ListVisitor) {
    const last = this.endOfFileToken;
    return visitSlots(
      last === undefined ? [this.statements] : [this.statements, last],
      visitNode,
      visitList,
    );
  }
}

export type ParentNode = SyntaxNode | SourceFile;
