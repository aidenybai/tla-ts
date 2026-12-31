import { SyntaxKind } from "tsrs/ast";
import type {
  APIMethodInfo,
  CompactSymbolReference,
  IndexInfoResponse,
  SignatureResponse,
  ProtocolSymbolReference,
  ProtocolSymbolResponse,
  TypeResponse,
} from "tsrs/proto";
import {
  ElementFlags,
  IndexKind,
  ObjectFlags,
  SignatureKind,
  SymbolFlags,
  TypeFlags,
} from "tsrs/sync";
import { TlaTypeScriptError } from "../errors";
import { type ParentNode, type SourceFile, SyntaxNode } from "./nodes";
import type { TextMethod } from "./session";

export type ProgramParams<Method extends keyof APIMethodInfo> = Omit<
  NonNullable<APIMethodInfo[Method]["params"]>,
  "snapshot" | "project"
>;

export interface CheckerProgram {
  ask: <Method extends TextMethod>(
    method: Method,
    params: ProgramParams<Method>,
  ) => APIMethodInfo[Method]["result"];
  getNode: (handle: string) => ParentNode;
  getHandle: (node: ParentNode) => string;
  getSourceFiles: () => readonly SourceFile[];
  readTypeNode: (params: ProgramParams<"typeToTypeNode">) => ParentNode | undefined;
}

type MethodReturning<Result> = {
  [Method in TextMethod]: [NonNullable<APIMethodInfo[Method]["result"]>] extends [Result]
    ? Method
    : never;
}[TextMethod];
type TypeMethod = MethodReturning<TypeResponse>;
type TypesMethod = MethodReturning<TypeResponse[]>;
type SymbolMethod = MethodReturning<ProtocolSymbolResponse>;
type SymbolsMethod = MethodReturning<ProtocolSymbolResponse[]>;

const COUNTED_ELEMENT = ElementFlags.Required | ElementFlags.Variadic;

const PRIVATE_NAME = /^__#\d+@(#.*)$/;

const getDisplayName = (name: string) =>
  PRIVATE_NAME.exec(name)?.[1] ?? (name.startsWith("___") ? name.slice(1) : name);

export class CheckerSymbol {
  readonly escapedName: string;
  readonly name: string;
  readonly flags: number;
  readonly reference: ProtocolSymbolReference;
  private readonly checker: Checker;
  private readonly data: ProtocolSymbolResponse;
  private knownDeclarations: ParentNode[] | undefined;
  private knownExports: Map<string, CheckerSymbol> | undefined;
  private knownMembers: Map<string, CheckerSymbol> | undefined;

  constructor(data: ProtocolSymbolResponse, checker: Checker) {
    this.escapedName = data.name;
    this.name = getDisplayName(data.name);
    this.flags = data.flags;
    this.reference = data.reference;
    this.checker = checker;
    this.data = data;
    this.knownDeclarations = undefined;
    this.knownExports = undefined;
    this.knownMembers = undefined;
  }

  get id() {
    return this.reference.id;
  }

  get checkFlags() {
    return this.data.checkFlags ?? 0;
  }

  get declarations() {
    if (this.data.declarations === undefined) return undefined;
    return (this.knownDeclarations ??= this.data.declarations.map((handle) =>
      this.checker.getDeclaration(handle),
    ));
  }

  get valueDeclaration() {
    return this.data.valueDeclaration === undefined
      ? undefined
      : this.checker.getDeclaration(this.data.valueDeclaration);
  }

  get parent(): CheckerSymbol | undefined {
    return this.checker.getOwnedSymbol(this.data.parent, "getParentOfSymbol", {
      symbol: this.reference,
    });
  }

  get exports(): Map<string, CheckerSymbol> {
    return (this.knownExports ??= this.checker.getSymbolTable("getExportsOfSymbol", this));
  }

  get members(): Map<string, CheckerSymbol> {
    return (this.knownMembers ??= this.checker.getSymbolTable("getMembersOfSymbol", this));
  }

  getName() {
    return this.name;
  }

  getEscapedName() {
    return this.escapedName;
  }

  getFlags() {
    return this.flags;
  }

  getDeclarations() {
    return this.declarations;
  }
}

export class CheckerSignature {
  readonly id: number;
  private readonly checker: Checker;
  private readonly data: SignatureResponse;
  private knownParameters: CheckerSymbol[] | undefined;
  private knownTypeParameters: CheckerType[] | undefined;
  private knownReturnType: CheckerType | undefined;

  constructor(data: SignatureResponse, checker: Checker) {
    this.id = data.id;
    this.checker = checker;
    this.data = data;
    this.knownParameters = undefined;
    this.knownTypeParameters = undefined;
    this.knownReturnType = undefined;
  }

  get declaration() {
    return this.data.declaration === undefined
      ? undefined
      : this.checker.getDeclaration(this.data.declaration);
  }

  get parameters() {
    return (this.knownParameters ??=
      this.data.parameters === undefined
        ? []
        : this.checker.requestSymbols("getParametersOfSignature", { objectId: this.id }));
  }

  get typeParameters(): CheckerType[] | undefined {
    if (this.data.typeParameters === undefined) return undefined;
    return (this.knownTypeParameters ??= this.checker.getOwnedTypes(
      this.data.typeParameters,
      "getTypeParametersOfSignature",
      { objectId: this.id },
    ));
  }

  getDeclaration() {
    return this.declaration;
  }

  getParameters() {
    return this.parameters;
  }

  getTypeParameters() {
    return this.typeParameters;
  }

  getReturnType() {
    return (this.knownReturnType ??= this.checker.findType("getReturnTypeOfSignature", {
      objectId: this.id,
    }));
  }
}

export class CheckerType {
  readonly id: number;
  readonly flags: number;
  readonly objectFlags: number;
  readonly data: TypeResponse;
  readonly checker: Checker;
  private knownSymbol: CheckerSymbol | undefined;
  private knownTypes: CheckerType[] | undefined;
  private knownArguments: readonly CheckerType[] | undefined;
  private knownAliasArguments: CheckerType[] | undefined;
  private knownTypeParameters: CheckerType[] | undefined;
  private knownProperties: CheckerSymbol[] | undefined;
  private knownCalls: CheckerSignature[] | undefined;
  private knownConstructs: CheckerSignature[] | undefined;
  private knownModifiersType: CheckerType | undefined;

  constructor(data: TypeResponse, checker: Checker) {
    this.id = data.id;
    this.flags = data.flags;
    this.objectFlags = data.objectFlags ?? 0;
    this.data = data;
    this.checker = checker;
    this.knownSymbol = undefined;
    this.knownTypes = undefined;
    this.knownArguments = undefined;
    this.knownAliasArguments = undefined;
    this.knownTypeParameters = undefined;
    this.knownProperties = undefined;
    this.knownCalls = undefined;
    this.knownConstructs = undefined;
    this.knownModifiersType = undefined;
  }

  get symbol(): CheckerSymbol | undefined {
    return (this.knownSymbol ??= this.checker.getOwnedSymbol(this.data.symbol, "getSymbolOfType", {
      objectId: this.id,
    }));
  }

  get aliasSymbol(): CheckerSymbol | undefined {
    return this.checker.getOwnedSymbol(this.data.aliasSymbol, "getAliasSymbolOfType", {
      objectId: this.id,
    });
  }

  get aliasTypeArguments(): CheckerType[] | undefined {
    if (this.data.aliasTypeArguments === undefined) return undefined;
    return (this.knownAliasArguments ??= this.checker.getOwnedTypes(
      this.data.aliasTypeArguments,
      "getAliasTypeArgumentsOfType",
      { objectId: this.id },
    ));
  }

  // HACK: tsrs orders a union by its members' values, and TypeScript 6 by when it made each one, which their ids tell.
  get types(): CheckerType[] | undefined {
    if (!this.isUnionOrIntersection()) return undefined;
    if (this.knownTypes === undefined) {
      const types = this.checker.requestTypes("getTypesOfType", { objectId: this.id });
      this.knownTypes = this.isUnion() ? types.sort((left, right) => left.id - right.id) : types;
    }
    return this.knownTypes;
  }

  get value() {
    const value = this.data.value;
    if ((this.flags & TypeFlags.BigIntLiteral) === 0) return value;
    const digits = String(value);
    const isNegative = digits.startsWith("-");
    return { negative: isNegative, base10Value: isNegative ? digits.slice(1) : digits };
  }

  get escapedName() {
    return this.data.escapedName;
  }

  get intrinsicName() {
    return this.data.intrinsicName;
  }

  get type(): CheckerType | undefined {
    return (this.flags & TypeFlags.Index) === 0
      ? undefined
      : this.checker.getOwnedType(this.data.target, "getTargetOfType", { objectId: this.id });
  }

  // HACK: tsrs leaves out the empty list of an empty tuple.
  get elementFlags() {
    return this.data.elementFlags ?? (this.data.fixedLength === undefined ? undefined : []);
  }

  get fixedLength() {
    return this.data.fixedLength;
  }

  get minLength() {
    return this.elementFlags?.filter((flag) => (flag & COUNTED_ELEMENT) !== 0).length;
  }

  get hasRestElement() {
    return this.elementFlags?.some((flag) => (flag & ElementFlags.Variable) !== 0);
  }

  get readonly() {
    return this.data.readonly;
  }

  get labeledElementDeclarations() {
    return this.data.labeledElementDeclarations?.map((handle) =>
      handle === "" ? undefined : this.checker.getDeclaration(handle),
    );
  }

  get typeParameters(): CheckerType[] | undefined {
    if (this.data.typeParameters === undefined) return undefined;
    return (this.knownTypeParameters ??= this.checker.getOwnedTypes(
      this.data.typeParameters,
      "getTypeParametersOfType",
      { objectId: this.id },
    ));
  }

  get constraintType(): CheckerType | undefined {
    return this.checker.getOwnedType(this.data.constraintType, "getConstraintTypeOfMappedType", {
      objectId: this.id,
    });
  }

  get baseType(): CheckerType | undefined {
    return this.checker.getOwnedType(this.data.baseType, "getBaseTypeOfType", {
      objectId: this.id,
    });
  }

  get constraint(): CheckerType | undefined {
    return (this.flags & TypeFlags.TypeParameter) !== 0
      ? this.checker.findType("getConstraintOfTypeParameter", { objectId: this.id })
      : this.checker.getOwnedType(this.data.substConstraint, "getConstraintOfType", {
          objectId: this.id,
        });
  }

  get modifiersType(): CheckerType | undefined {
    if ((this.objectFlags & ObjectFlags.Mapped) === 0) return undefined;
    return (this.knownModifiersType ??= this.checker.getModifiersType(this));
  }

  getTypeArguments(): readonly CheckerType[] {
    return (this.knownArguments ??=
      (this.objectFlags & ObjectFlags.Reference) === 0
        ? []
        : this.checker.requestTypeArguments(this));
  }

  getFlags() {
    return this.flags;
  }

  getSymbol() {
    return this.symbol;
  }

  getProperties() {
    return (this.knownProperties ??= this.checker.requestSymbols("getPropertiesOfType", {
      type: this.id,
    }));
  }

  getApparentProperties() {
    return this.checker.requestSymbols("getApparentPropertiesOfType", { objectId: this.id });
  }

  getProperty(name: string): CheckerSymbol | undefined {
    return this.checker.getPropertyOfType(this, name);
  }

  getCallSignatures() {
    return (this.knownCalls ??= this.checker.getSignaturesOfType(this, SignatureKind.Call));
  }

  getConstructSignatures() {
    return (this.knownConstructs ??= this.checker.getSignaturesOfType(
      this,
      SignatureKind.Construct,
    ));
  }

  getStringIndexType(): CheckerType | undefined {
    return this.checker.getIndexTypeOfType(this, IndexKind.String);
  }

  getNumberIndexType(): CheckerType | undefined {
    return this.checker.getIndexTypeOfType(this, IndexKind.Number);
  }

  getBaseTypes(): CheckerType[] | undefined {
    return this.isClassOrInterface() ? this.checker.getBaseTypes(this) : undefined;
  }

  getNonNullableType(): CheckerType | undefined {
    return this.checker.getNonNullableType(this);
  }

  getConstraint(): CheckerType | undefined {
    return this.checker.getBaseConstraintOfType(this);
  }

  getDefault(): CheckerType | undefined {
    return this.checker.findType("getDefaultFromTypeParameter", { objectId: this.id });
  }

  isUnion() {
    return (this.flags & TypeFlags.Union) !== 0;
  }

  isIntersection() {
    return (this.flags & TypeFlags.Intersection) !== 0;
  }

  isUnionOrIntersection() {
    return (this.flags & (TypeFlags.Union | TypeFlags.Intersection)) !== 0;
  }

  isLiteral() {
    return (
      (this.flags &
        (TypeFlags.StringLiteral | TypeFlags.NumberLiteral | TypeFlags.BigIntLiteral)) !==
      0
    );
  }

  isStringLiteral() {
    return (this.flags & TypeFlags.StringLiteral) !== 0;
  }

  isNumberLiteral() {
    return (this.flags & TypeFlags.NumberLiteral) !== 0;
  }

  isTypeParameter() {
    return (this.flags & TypeFlags.TypeParameter) !== 0;
  }

  isClassOrInterface() {
    return (this.objectFlags & (ObjectFlags.Class | ObjectFlags.Interface)) !== 0;
  }

  isClass() {
    return (this.objectFlags & ObjectFlags.Class) !== 0;
  }
}

export class TargetedType extends CheckerType {
  get target(): CheckerType | undefined {
    return this.checker.getOwnedType(this.data.target, "getTargetOfType", { objectId: this.id });
  }

  get node(): SyntaxNode | undefined {
    return (this.objectFlags & ObjectFlags.Reference) === 0
      ? undefined
      : this.checker.getDeferredNode(this);
  }
}

const ALIAS_PATH_KINDS = new Set([
  SyntaxKind.ParenthesizedType,
  SyntaxKind.NamedTupleMember,
  SyntaxKind.TypeReference,
  SyntaxKind.UnionType,
  SyntaxKind.IntersectionType,
  SyntaxKind.IndexedAccessType,
  SyntaxKind.ConditionalType,
  SyntaxKind.TypeOperator,
  SyntaxKind.ArrayType,
  SyntaxKind.TupleType,
]);

const ELEMENT_WRAPPER_KINDS = new Set([
  SyntaxKind.NamedTupleMember,
  SyntaxKind.OptionalType,
  SyntaxKind.ParenthesizedType,
  SyntaxKind.RestType,
]);

const getChildNodes = (value: unknown): readonly SyntaxNode[] =>
  Array.isArray(value) ? value : [];

const getProperty = (node: ParentNode | undefined, name: string) => {
  const value = node instanceof SyntaxNode ? node[name] : undefined;
  return value instanceof SyntaxNode ? value : undefined;
};

const getConstraintNode = (parameter: ParentNode | undefined) =>
  getProperty(parameter, "constraint");

const isResolvedByAlias = (node: ParentNode) => {
  let parent = node.parent;
  while (parent !== undefined && ALIAS_PATH_KINDS.has(parent.kind)) parent = parent.parent;
  return parent?.kind === SyntaxKind.TypeAliasDeclaration;
};

const getWrittenElements = (node: ParentNode) => {
  if (!(node instanceof SyntaxNode)) return [];
  const elements =
    node.kind === SyntaxKind.ArrayType ? [node.elementType] : getChildNodes(node.elements);
  return elements.map((element) => {
    let inner = element;
    while (inner instanceof SyntaxNode && ELEMENT_WRAPPER_KINDS.has(inner.kind)) inner = inner.type;
    return inner instanceof SyntaxNode ? inner : undefined;
  });
};

const getAliasArgument = (type: CheckerType, parameter: CheckerType) => {
  const alias = parameter.symbol?.declarations?.[0]?.parent;
  if (
    !parameter.isTypeParameter() ||
    !(alias instanceof SyntaxNode) ||
    type.aliasSymbol?.declarations?.includes(alias) !== true
  ) {
    return undefined;
  }
  const index = getChildNodes(alias.typeParameters).findIndex(
    (innerParameter) => getProperty(innerParameter, "name")?.text === parameter.symbol?.name,
  );
  return type.aliasTypeArguments?.[index];
};

const getSymbolKey = (file: string | undefined, id: number) => `${file ?? ""} ${id}`;

export class Checker {
  private readonly program: CheckerProgram;
  private readonly types: Map<number, CheckerType>;
  private readonly symbols: Map<string, CheckerSymbol>;
  private readonly signatures: Map<number, CheckerSignature>;
  private readonly nodeTypes: Map<ParentNode, CheckerType | undefined>;
  private readonly nodeSymbols: Map<ParentNode, CheckerSymbol | undefined>;
  private readonly symbolTypes: Map<CheckerSymbol, CheckerType | undefined>;
  private deferredNodes: Map<number, SyntaxNode> | undefined;

  constructor(program: CheckerProgram) {
    this.program = program;
    this.types = new Map();
    this.symbols = new Map();
    this.signatures = new Map();
    this.nodeTypes = new Map();
    this.nodeSymbols = new Map();
    this.symbolTypes = new Map();
    this.deferredNodes = undefined;
  }

  // HACK: tsrs declares a property that JavaScript assigns with the whole assignment, and TypeScript 6 with its left side.
  getDeclaration(handle: string) {
    const node = this.program.getNode(handle);
    if (node.kind !== SyntaxKind.BinaryExpression || !(node instanceof SyntaxNode)) return node;
    const left = node.left;
    if (
      !(left instanceof SyntaxNode) ||
      (left.kind !== SyntaxKind.PropertyAccessExpression &&
        left.kind !== SyntaxKind.ElementAccessExpression)
    ) {
      return node;
    }
    const object = left.expression;
    return object instanceof SyntaxNode &&
      (object.kind === SyntaxKind.ThisKeyword ||
        (object.kind === SyntaxKind.Identifier && object.text === "module"))
      ? node
      : left;
  }

  private createType(data: TypeResponse): CheckerType {
    const known = this.types.get(data.id);
    if (known !== undefined) return known;
    const type =
      data.target === undefined || (data.flags & TypeFlags.Index) !== 0
        ? new CheckerType(data, this)
        : new TargetedType(data, this);
    this.types.set(data.id, type);
    return type;
  }

  private createSymbol(data: ProtocolSymbolResponse) {
    const key = getSymbolKey(data.reference.file?.nodeId, data.reference.id);
    const known = this.symbols.get(key);
    if (known !== undefined) return known;
    const symbol = new CheckerSymbol(data, this);
    this.symbols.set(key, symbol);
    return symbol;
  }

  private createSignature(data: SignatureResponse) {
    const known = this.signatures.get(data.id);
    if (known !== undefined) return known;
    const signature = new CheckerSignature(data, this);
    this.signatures.set(data.id, signature);
    return signature;
  }

  private createIndexInfo(data: IndexInfoResponse) {
    return {
      keyType: this.createType(data.keyType),
      type: this.createType(data.valueType),
      isReadonly: data.isReadonly ?? false,
      declaration:
        data.declaration === undefined ? undefined : this.getDeclaration(data.declaration),
    };
  }

  findType<Method extends TypeMethod>(method: Method, params: ProgramParams<Method>) {
    const data = this.program.ask(method, params);
    return data === undefined || data === null ? undefined : this.createType(data);
  }

  requestTypes<Method extends TypesMethod>(method: Method, params: ProgramParams<Method>) {
    return (this.program.ask(method, params) ?? []).map((data) => this.createType(data));
  }

  requestSymbols<Method extends SymbolsMethod>(method: Method, params: ProgramParams<Method>) {
    return (this.program.ask(method, params) ?? []).map((data) => this.createSymbol(data));
  }

  getOwnedType<Method extends TypeMethod>(
    id: number | undefined,
    method: Method,
    params: ProgramParams<Method>,
  ) {
    return id === undefined ? undefined : (this.types.get(id) ?? this.findType(method, params));
  }

  getOwnedTypes<Method extends TypesMethod>(
    ids: readonly number[],
    method: Method,
    params: ProgramParams<Method>,
  ) {
    const known = ids.flatMap((id) => this.types.get(id) ?? []);
    return known.length === ids.length ? known : this.requestTypes(method, params);
  }

  getOwnedSymbol<Method extends SymbolMethod>(
    reference: CompactSymbolReference | undefined,
    method: Method,
    params: ProgramParams<Method>,
  ) {
    if (reference === undefined) return undefined;
    const known = this.symbols.get(getSymbolKey(reference.file, reference.id));
    return known ?? this.findSymbol(method, params);
  }

  findSymbol<Method extends SymbolMethod>(method: Method, params: ProgramParams<Method>) {
    const data = this.program.ask(method, params);
    return data === undefined || data === null ? undefined : this.createSymbol(data);
  }

  getSymbolTable(method: "getExportsOfSymbol" | "getMembersOfSymbol", symbol: CheckerSymbol) {
    return new Map(
      this.requestSymbols(method, { symbol: symbol.reference }).map((inner) => [
        inner.escapedName,
        inner,
      ]),
    );
  }

  getTypeAtLocation(node: ParentNode) {
    const known = this.nodeTypes.get(node);
    if (known !== undefined) return known;
    const type = this.findType("getTypeAtLocation", { location: this.program.getHandle(node) });
    this.nodeTypes.set(node, type);
    return type;
  }

  getSymbolAtLocation(node: ParentNode) {
    if (this.nodeSymbols.has(node)) return this.nodeSymbols.get(node);
    const symbol = this.findSymbol("getSymbolAtLocation", {
      location: this.program.getHandle(node),
    });
    this.nodeSymbols.set(node, symbol);
    return symbol;
  }

  getTypeOfSymbol(symbol: CheckerSymbol) {
    if (this.symbolTypes.has(symbol)) return this.symbolTypes.get(symbol);
    const type = this.findType("getTypeOfSymbol", { symbol: symbol.reference });
    this.symbolTypes.set(symbol, type);
    return type;
  }

  getTypeOfSymbolAtLocation(symbol: CheckerSymbol, node: ParentNode) {
    return this.findType("getTypeOfSymbolAtLocation", {
      symbol: symbol.reference,
      location: this.program.getHandle(node),
    });
  }

  getDeclaredTypeOfSymbol(symbol: CheckerSymbol) {
    return this.findType("getDeclaredTypeOfSymbol", { symbol: symbol.reference });
  }

  getTypeFromTypeNode(node: ParentNode) {
    return this.findType("getTypeFromTypeNode", { location: this.program.getHandle(node) });
  }

  getContextualType(node: ParentNode) {
    return this.findType("getContextualType", { location: this.program.getHandle(node) });
  }

  getNonNullableType(type: CheckerType) {
    return this.findType("getNonNullableType", { objectId: type.id });
  }

  getNullableType(type: CheckerType, flags: number) {
    return this.findType("getNullableType", { type: type.id, flags });
  }

  getApparentType(type: CheckerType) {
    return this.findType("getApparentType", { objectId: type.id });
  }

  getAwaitedType(type: CheckerType) {
    return this.findType("getAwaitedType", { type: type.id });
  }

  getBaseConstraintOfType(type: CheckerType) {
    return this.findType("getBaseConstraintOfType", { type: type.id });
  }

  getReturnTypeOfSignature(signature: CheckerSignature) {
    return signature.getReturnType();
  }

  getBaseTypes(type: CheckerType) {
    return this.requestTypes("getBaseTypes", { type: type.id });
  }

  getAnyType() {
    return this.findType("getAnyType", {});
  }

  getStringType() {
    return this.findType("getStringType", {});
  }

  getNumberType() {
    return this.findType("getNumberType", {});
  }

  getBooleanType() {
    return this.findType("getBooleanType", {});
  }

  getBigIntType() {
    return this.findType("getBigIntType", {});
  }

  getESSymbolType() {
    return this.findType("getESSymbolType", {});
  }

  getUndefinedType() {
    return this.findType("getUndefinedType", {});
  }

  getNullType() {
    return this.findType("getNullType", {});
  }

  getVoidType() {
    return this.findType("getVoidType", {});
  }

  getNeverType() {
    return this.findType("getNeverType", {});
  }

  getUnknownType() {
    return this.findType("getUnknownType", {});
  }

  getTypeArguments(type: CheckerType) {
    return type.getTypeArguments();
  }

  getPropertiesOfType(type: CheckerType) {
    return type.getProperties();
  }

  getPropertyOfType(type: CheckerType, name: string) {
    return this.findSymbol("getPropertyOfType", { type: type.id, name });
  }

  getAliasedSymbol(symbol: CheckerSymbol) {
    return this.findSymbol("getAliasedSymbol", { symbol: symbol.reference });
  }

  getExportsOfModule(symbol: CheckerSymbol) {
    return this.requestSymbols("getExportsOfModule", { symbol: symbol.reference });
  }

  tryGetMemberInModuleExports(name: string, symbol: CheckerSymbol) {
    return this.findSymbol("getMemberInModuleExports", { symbol: symbol.reference, name });
  }

  getShorthandAssignmentValueSymbol(node: ParentNode) {
    return this.findSymbol("getShorthandAssignmentValueSymbol", {
      location: this.program.getHandle(node),
    });
  }

  getExportSpecifierLocalTargetSymbol(node: ParentNode) {
    return this.findSymbol("getExportSpecifierLocalTargetSymbol", {
      location: this.program.getHandle(node),
    });
  }

  resolveName(
    name: string,
    node: ParentNode | undefined,
    meaning: number,
    shouldExcludeGlobals: boolean,
  ) {
    return this.findSymbol("resolveName", {
      name,
      location: node === undefined ? undefined : this.program.getHandle(node),
      meaning,
      excludeGlobals: shouldExcludeGlobals,
    });
  }

  getSymbolsInScope(node: ParentNode, meaning: number) {
    return this.requestSymbols("getSymbolsInScope", {
      location: this.program.getHandle(node),
      meaning,
    });
  }

  getSignaturesOfType(type: CheckerType, kind: SignatureKind) {
    return (this.program.ask("getSignaturesOfType", { type: type.id, kind }) ?? []).map((data) =>
      this.createSignature(data),
    );
  }

  getSignatureFromDeclaration(node: ParentNode) {
    const data = this.program.ask("getSignatureFromDeclaration", {
      location: this.program.getHandle(node),
    });
    return data === undefined || data === null ? undefined : this.createSignature(data);
  }

  getIndexInfosOfType(type: CheckerType) {
    return (this.program.ask("getIndexInfosOfType", { type: type.id }) ?? []).map((data) =>
      this.createIndexInfo(data),
    );
  }

  getIndexInfoOfType(type: CheckerType, kind: IndexKind) {
    const data = this.program.ask("getIndexInfoOfType", { type: type.id, kind });
    return data === undefined || data === null ? undefined : this.createIndexInfo(data);
  }

  getIndexTypeOfType(type: CheckerType, kind: IndexKind) {
    return this.getIndexInfoOfType(type, kind)?.type;
  }

  getTypePredicateOfSignature(signature: CheckerSignature) {
    const data = this.program.ask("getTypePredicateOfSignature", { signature: signature.id });
    return data === undefined || data === null
      ? undefined
      : {
          kind: data.kind,
          parameterIndex: data.parameterIndex,
          parameterName: data.parameterName,
          type: data.type === undefined ? undefined : this.createType(data.type),
        };
  }

  // HACK: tsrs has no request for getModifiersTypeFromMappedType, so this finds the type from its other answers.
  getModifiersType(type: CheckerType) {
    const mapped = type.symbol?.declarations?.find(
      (declaration) => declaration.kind === SyntaxKind.MappedType,
    );
    const source = this.getDeclaredSource(mapped);
    if (mapped === undefined || source === undefined) return this.getUnknownType();
    if (this.getTypeFromTypeNode(mapped) === type) return source;
    const filled = this.getSourceOfTemplate(type, mapped, source) ?? getAliasArgument(type, source);
    if (filled !== undefined) return filled;
    const keys = type.constraintType;
    if (keys?.type !== undefined) return keys.type;
    if (keys === undefined || (keys.flags & TypeFlags.Instantiable) === 0) {
      return this.getUnknownType();
    }
    const bound = keys.isTypeParameter() ? keys.constraint : undefined;
    if (bound?.type !== undefined) return bound.type;
    const checked =
      (keys.flags & TypeFlags.Conditional) === 0
        ? undefined
        : this.findType("getCheckTypeOfType", { objectId: keys.id });
    if (checked?.type !== undefined) return checked.type;
    throw new TlaTypeScriptError(
      `tla-ts can't tell which type ${this.typeToString(type)} maps over`,
    );
  }

  private getDeclaredSource(mapped: ParentNode | undefined) {
    const written = getConstraintNode(getProperty(mapped, "typeParameter"));
    if (written === undefined) return undefined;
    const operand = getProperty(written, "type");
    if (
      written.kind === SyntaxKind.TypeOperator &&
      written.operator === SyntaxKind.KeyOfKeyword &&
      operand !== undefined
    ) {
      return this.getTypeFromTypeNode(operand);
    }
    const keys = this.getTypeFromTypeNode(written);
    return (keys?.isTypeParameter() === true ? keys.constraint : keys)?.type;
  }

  private getSourceOfTemplate(type: CheckerType, mapped: ParentNode, source: CheckerType) {
    const written = getProperty(mapped, "type");
    const object = getProperty(written, "objectType");
    if (object === undefined || this.getTypeFromTypeNode(object) !== source) return undefined;
    const template = this.findType("getTemplateTypeOfMappedType", { objectId: type.id });
    const access = (template?.types ?? [template]).find(
      (member) => member !== undefined && (member.flags & TypeFlags.IndexedAccess) !== 0,
    );
    return access === undefined
      ? undefined
      : this.findType("getObjectTypeOfType", { objectId: access.id });
  }

  isTypeAssignableTo(source: CheckerType, target: CheckerType) {
    return this.program.ask("isTypeAssignableTo", { source: source.id, target: target.id });
  }

  isArrayType(type: CheckerType) {
    return this.program.ask("isArrayType", { type: type.id });
  }

  isTupleType(type: CheckerType) {
    return type instanceof TargetedType && type.target?.data.isTupleType === true;
  }

  isArrayLikeType(type: CheckerType) {
    return this.program.ask("isArrayLikeType", { type: type.id });
  }

  isOptionalParameter(node: ParentNode) {
    return this.program.ask("isOptionalParameter", { location: this.program.getHandle(node) });
  }

  getConstantValue(node: ParentNode) {
    return this.program.ask("getConstantValue", { location: this.program.getHandle(node) });
  }

  typeToString(type: CheckerType, node?: ParentNode, flags?: number) {
    return this.program.ask("typeToString", {
      type: type.id,
      location: node === undefined ? undefined : this.program.getHandle(node),
      flags,
    });
  }

  signatureToString(signature: CheckerSignature, node?: ParentNode, flags?: number) {
    return this.program.ask("signatureToString", {
      signature: signature.id,
      location: node === undefined ? undefined : this.program.getHandle(node),
      flags,
    });
  }

  symbolToString(symbol: CheckerSymbol) {
    return this.program.ask("symbolToString", { symbol: symbol.reference });
  }

  typeToTypeNode(type: CheckerType, node: ParentNode | undefined, flags: number | undefined) {
    return this.program.readTypeNode({
      type: type.id,
      location: node === undefined ? undefined : this.program.getHandle(node),
      flags,
    });
  }

  requestTypeArguments(type: CheckerType) {
    const types = this.requestTypes("getTypeArguments", { type: type.id });
    const node = type instanceof TargetedType ? type.node : undefined;
    if (node === undefined) return types;
    const deferred = this.getDeferredNodes();
    const nodes = new Set(deferred.values());
    const written = getWrittenElements(node);
    for (const [index, argument] of types.entries()) {
      const element = written[index];
      if (element !== undefined && nodes.has(element) && !deferred.has(argument.id)) {
        deferred.set(argument.id, element);
      }
    }
    return types;
  }

  getDeferredNode(type: CheckerType) {
    const nodes = this.getDeferredNodes();
    const node = nodes.get(type.id);
    if (node !== undefined || nodes.size === 0) return node;
    if (type.aliasTypeArguments === undefined) return undefined;
    const alias = type.aliasSymbol?.declarations?.find(
      (declaration) => declaration.kind === SyntaxKind.TypeAliasDeclaration,
    );
    const written = alias instanceof SyntaxNode ? alias.type : undefined;
    return written instanceof SyntaxNode && [...nodes.values()].includes(written)
      ? written
      : undefined;
  }

  private getDeferredNodes() {
    if (this.deferredNodes !== undefined) return this.deferredNodes;
    const nodes = new Map<number, SyntaxNode>();
    this.deferredNodes = nodes;
    const visitType = (node: SyntaxNode) => {
      const isDeferred =
        (node.kind === SyntaxKind.ArrayType || node.kind === SyntaxKind.TupleType) &&
        isResolvedByAlias(node) &&
        (node.parent?.kind === SyntaxKind.TypeAliasDeclaration ||
          (node.kind === SyntaxKind.ArrayType
            ? this.mayResolveAlias(node.elementType)
            : getChildNodes(node.elements).some((element) => this.mayResolveAlias(element))));
      if (isDeferred) {
        const type = this.getTypeFromTypeNode(node);
        if (type !== undefined) nodes.set(type.id, node);
      }
      node.forEachChild(visitType);
    };
    const visit = (node: SyntaxNode) => {
      if (node.kind === SyntaxKind.TypeAliasDeclaration) visitType(node);
      else node.forEachChild(visit);
    };
    for (const file of this.program.getSourceFiles()) {
      if (!file.isDeclarationFile) file.forEachChild(visit);
    }
    return nodes;
  }

  private mayResolveAlias(node: unknown): boolean {
    if (!(node instanceof SyntaxNode)) return false;
    switch (node.kind) {
      case SyntaxKind.TypeReference: {
        const name = node.typeName;
        const symbol = name instanceof SyntaxNode ? this.getSymbolAtLocation(name) : undefined;
        const target =
          symbol !== undefined && (symbol.flags & SymbolFlags.Alias) !== 0
            ? this.getAliasedSymbol(symbol)
            : symbol;
        return target !== undefined && (target.flags & SymbolFlags.TypeAlias) !== 0;
      }
      case SyntaxKind.TypeQuery:
        return true;
      case SyntaxKind.TypeOperator:
        return node.operator !== SyntaxKind.UniqueKeyword && this.mayResolveAlias(node.type);
      case SyntaxKind.ParenthesizedType:
      case SyntaxKind.OptionalType:
      case SyntaxKind.NamedTupleMember:
        return this.mayResolveAlias(node.type);
      case SyntaxKind.RestType:
        return (
          node.type instanceof SyntaxNode &&
          (node.type.kind !== SyntaxKind.ArrayType || this.mayResolveAlias(node.type.elementType))
        );
      case SyntaxKind.UnionType:
      case SyntaxKind.IntersectionType:
        return getChildNodes(node.types).some((inner) => this.mayResolveAlias(inner));
      case SyntaxKind.IndexedAccessType:
        return this.mayResolveAlias(node.objectType) || this.mayResolveAlias(node.indexType);
      case SyntaxKind.ConditionalType:
        return (
          this.mayResolveAlias(node.checkType) ||
          this.mayResolveAlias(node.extendsType) ||
          this.mayResolveAlias(node.trueType) ||
          this.mayResolveAlias(node.falseType)
        );
    }
    return false;
  }
}
