// @ts-nocheck
// Experiment: the parts of `typescript` 6 that tla reads, answered by tsrs in this process.
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const SDK = process.env.TSRS_SDK;
const sync = await import(`${SDK}/dist/api/sync/api.js`);
const ast = await import(`${SDK}/dist/ast/index.js`);
const scanner = await import(`${SDK}/dist/ast/scanner.js`);
const visitor = await import(`${SDK}/dist/ast/visitor.js`);
const { encodeFileSystemCallbackResult, serverFS } = await import(`${SDK}/dist/api/fsCallbacks.js`);
const { RemoteNode, RemoteSourceFile } = await import(`${SDK}/dist/api/node/node.js`);
const { Wtf8Decoder } = await import(`${SDK}/dist/api/node/wtf8.js`);
const addon = require(process.env.TSRS_ADDON);

// Deviation from the TypeScript 7 SDK: its decoder drops a leading U+FEFF, from a string literal as well as from a file.
const decode = Wtf8Decoder.prototype.decode;
Wtf8Decoder.prototype.decode = function (input, options) {
  const bytes = input === undefined ? undefined : ArrayBuffer.isView(input) ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength) : new Uint8Array(input);
  return bytes?.[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? `\ufeff${this.decode(bytes.subarray(3), options)}` : decode.call(this, input, options);
};

export const stats = { requests: 0, requestMs: 0, methods: new Map(), typescript6: new Map(), programs: 0, programMs: 0, parses: 0, parseMs: 0 };
const isTracing = process.env.TSRS_STATS !== undefined;

// ── The API session ──────────────────────────────────────────────────────────

let activeHost;
let activeFiles;
// tsrs names every root by an absolute path with a script's extension, which names such as `tla-ts:dom` don't have.
let activeAliases = new Map();
let activeRoots = new Set();
const aliasRoot = (name) => {
  const hasExtension = /\.(?:[cm]?[jt]sx?|json)$/.test(name);
  if (hasExtension) return name.startsWith("/") ? name : `${process.cwd()}/${name.replace(/^\.\//, "")}`;
  return `/tla-roots/${encodeURIComponent(name)}.js`;
};
const toHostName = (path) => activeAliases.get(path) ?? path;
const isBundled = (path) => path.startsWith("bundled:");
const readSource = (given) => {
  if (activeHost === undefined) return serverFS.useOS;
  const path = toHostName(given);
  if (isBundled(path)) return serverFS.useOS;
  if (/\.[cm]?[jt]sx?$/.test(given) && activeHost.getSourceFile !== undefined) {
    const file = activeHost.getSourceFile(path, { languageVersion: ast.ScriptTarget?.ESNext ?? 99 });
    if (file !== undefined) activeFiles.set(path, file);
    return file?.text;
  }
  return activeHost.readFile(path);
};
const callbacks = {
  readFile: readSource,
  fileExists: (path) => activeHost === undefined || isBundled(path) ? serverFS.useOS : activeHost.fileExists(toHostName(path)) || (activeRoots.has(path) && readSource(path) !== undefined),
  directoryExists: (path) => activeHost?.directoryExists === undefined || isBundled(path) ? serverFS.useOS : activeHost.directoryExists(path),
  realpath: (path) => activeHost?.realpath === undefined || isBundled(path) ? serverFS.useOS : activeAliases.has(path) ? path : activeHost.realpath(path),
};
const createTransport = () => {
  const handlers = new Map(Object.entries(callbacks).map(([name, callback]) => [name, (_name, payload) => JSON.stringify(encodeFileSystemCallbackResult(name, callback(JSON.parse(payload))))]));
  let failure;
  const session = addon.open(process.env.TSRS_LIBRARY, `${process.cwd()}\n${[...handlers.keys()].join(",")}`, (name, payload) => {
    try {
      return handlers.get(name)(name, payload);
    } catch (error) {
      failure = error;
      throw error;
    }
  });
  const request = (method, payload, isBinary) => {
    if (!isTracing) return addon.request(session, method, payload, isBinary);
    const start = performance.now();
    try {
      return addon.request(session, method, payload, isBinary);
    } catch (error) {
      if (failure !== undefined) throw failure;
      throw error;
    } finally {
      const time = performance.now() - start;
      const entry = stats.methods.get(method) ?? { count: 0, ms: 0 };
      entry.count += 1;
      entry.ms += time;
      stats.methods.set(method, entry);
      stats.requests += 1;
      stats.requestMs += time;
    }
  };
  return {
    lastBytesSent: 0,
    lastBytesReceived: 0,
    requestSync: (method, payload) => request(method, payload, false),
    requestBinarySync: (method, payload) => request(method, payload, true),
    registerCallback: (name, callback) => void handlers.set(name, callback),
    unregisterCallback: (name) => void handlers.delete(name),
    close: () => addon.close(session),
  };
};
let session;
const getApi = () => (session ??= new sync.API({ transport: createTransport() }));

// ── Nodes ────────────────────────────────────────────────────────────────────

const define = (prototype, name, get) => {
  if (Object.getOwnPropertyDescriptor(prototype, name) === undefined) Object.defineProperty(prototype, name, { configurable: true, get });
};
const SK = ast.SyntaxKind;
const nodePrototype = RemoteNode.prototype;
define(nodePrototype, "escapedText", function () { return this.kind === SK.Identifier || this.kind === SK.PrivateIdentifier ? ast.escapeLeadingUnderscores(this.text) : undefined; });
const original = Object.getOwnPropertyDescriptor(nodePrototype, "questionToken")?.get;
Object.defineProperty(nodePrototype, "questionToken", { configurable: true, get() { const own = original?.call(this); if (own !== undefined) return own; const token = this.postfixToken; return token?.kind === SK.QuestionToken ? token : undefined; } });
const bang = Object.getOwnPropertyDescriptor(nodePrototype, "exclamationToken")?.get;
Object.defineProperty(nodePrototype, "exclamationToken", { configurable: true, get() { const own = bang?.call(this); if (own !== undefined) return own; const token = this.postfixToken; return token?.kind === SK.ExclamationToken ? token : undefined; } });
const elements = Object.getOwnPropertyDescriptor(nodePrototype, "elements")?.get;
Object.defineProperty(nodePrototype, "elements", { configurable: true, get() { return this.kind === SK.ImportAttributes ? this.attributes : elements?.call(this); } });
define(nodePrototype, "default", function () { return this.kind === SK.TypeParameter ? this.defaultType : undefined; });
define(RemoteSourceFile.prototype, "languageVersion", () => 99);
define(RemoteSourceFile.prototype, "parseDiagnostics", function () { return parseDiagnosticsOf(this); });
const formats = new WeakMap();
define(RemoteSourceFile.prototype, "impliedNodeFormat", function () { return formats.get(this); });

// TypeScript 7 adds JSDoc declarations of a JavaScript file to the tree, and no option turns that off as ParseNone did.
const isReparsed = (node) => (node.flags & ast.NodeFlags.Reparsed) !== 0;
// The checker synthesizes type nodes in a file without a name.
const synthesized = new WeakSet();
const isScript = (node) => !synthesized.has(node.sourceFile) && !/\.[cm]?tsx?$/.test(node.sourceFile.fileName);
const statementsOf = Object.getOwnPropertyDescriptor(nodePrototype, "statements").get;
const keptStatements = new WeakMap();
Object.defineProperty(nodePrototype, "statements", { configurable: true, get() {
  const list = statementsOf.call(this);
  if (list === undefined || !isScript(this)) return list;
  if (!keptStatements.has(this)) {
    const all = [...list];
    const kept = all.filter((node) => !isReparsed(node));
    keptStatements.set(this, kept.length === all.length ? list : Object.assign(kept, { pos: list.pos, end: list.end, hasTrailingComma: false }));
  }
  return keptStatements.get(this);
} });
const typeOf = Object.getOwnPropertyDescriptor(nodePrototype, "type").get;
Object.defineProperty(nodePrototype, "type", { configurable: true, get() { const type = typeOf.call(this); return type !== undefined && isScript(this) && isReparsed(type) ? undefined : type; } });
const visitChildren = nodePrototype.forEachChild;
nodePrototype.forEachChild = function (visit, visitList) { return isScript(this) ? visitChildren.call(this, (node) => (isReparsed(node) ? undefined : visit(node)), visitList && ((list) => { const kept = [...list]; return visitList(kept.some(isReparsed) ? Object.assign(kept.filter((node) => !isReparsed(node)), { pos: list.pos, end: list.end }) : list); })) : visitChildren.call(this, visit, visitList); };

const programOf = new WeakMap();
const parseDiagnosticsOf = (file) => {
  const program = programOf.get(file);
  if (program !== undefined) return program.getSyntacticDiagnostics(file);
  const host = { getSourceFile: (name) => (name === file.fileName ? file : undefined), fileExists: (name) => name === file.fileName, directoryExists: () => false, readFile: () => undefined };
  return createProgram([file.fileName], { noLib: true, noResolve: true, types: [], allowJs: true, target: 99, module: 200 }, host).getSyntacticDiagnostics(file);
};

let loading = 0;
const parse = (fileName, text, options) => {
  const start = performance.now();
  const lease = getApi().createSourceFile(fileName, text, options);
  stats.parses += 1;
  stats.parseMs += performance.now() - start;
  return lease.sourceFile;
};
const createSourceFile = (fileName, text, given, _setParents, scriptKind) => {
  const format = typeof given === "object" ? given.impliedNodeFormat : undefined;
  const options = scriptKind === undefined ? {} : { scriptKind };
  if (loading === 0) {
    const file = parse(fileName, text, options);
    formats.set(file, format);
    return file;
  }
  // The program parses this text itself, so parse it here only if someone looks inside.
  let file;
  return new Proxy({ fileName, text, languageVersion: 99, impliedNodeFormat: format, isDeclarationFile: /\.d\.(?:[^/]*\.)?[cm]?ts$/.test(fileName) }, {
    get: (target, name) => name in target ? target[name] : Reflect.get((file ??= parse(fileName, text, options)), name, file),
  });
};

// ── Types, symbols and signatures ────────────────────────────────────────────

const TF = sync.TypeFlags;
const OF = sync.ObjectFlags;
const raw = Symbol("raw");
const facade = Symbol("facade");
const unwrap = (value) => value?.[raw] ?? value;
const wrapWith = (Facade) => (value, checker) => value === undefined || value === null ? undefined : (value[facade] ??= new Facade(value, checker));
const resolveHandle = (handle, checker) => handle === undefined ? undefined : handle.resolve(checker.project);

class SymbolFacade {
  constructor(value, checker) {
    this[raw] = value;
    this.checker = checker;
    this.flags = value.flags;
    this.escapedName = value.escapedName;
    this.name = value.name;
    this.list = false;
    this.value = false;
  }
  get id() { return this[raw].id; }
  get declarations() {
    if (this.list === false) {
      const handles = this[raw].declarations;
      this.list = handles.length === 0 ? undefined : handles.map((handle) => resolveHandle(handle, this.checker));
    }
    return this.list;
  }
  get valueDeclaration() {
    if (this.value === false) this.value = resolveHandle(this[raw].valueDeclaration, this.checker);
    return this.value;
  }
  get parent() { return wrapSymbol(this[raw].getParent(), this.checker); }
  get exports() { return this.table ??= this.wrapTable(this[raw].getExports()); }
  get members() { return this.memberTable ??= this.wrapTable(this[raw].getMembers()); }
  wrapTable(table) { return new Map([...table].map(([name, symbol]) => [name, wrapSymbol(symbol, this.checker)])); }
  getName() { return this.name; }
  getEscapedName() { return this.escapedName; }
  getFlags() { return this.flags; }
  getDeclarations() { return this.declarations; }
}
const wrapSymbol = wrapWith(SymbolFacade);

class SignatureFacade {
  constructor(value, checker) { this[raw] = value; this.checker = checker; }
  get declaration() { return resolveHandle(this[raw].declaration, this.checker); }
  get parameters() { return this.list ??= this[raw].getParameters().map((it) => wrapSymbol(it, this.checker)); }
  get typeParameters() { const found = this[raw].getTypeParameters(); return found.length === 0 ? undefined : found.map((it) => wrapType(it, this.checker)); }
  getDeclaration() { return this.declaration; }
  getParameters() { return this.parameters; }
  getTypeParameters() { return this.typeParameters; }
  getReturnType() { return this.returned ??= wrapType(this[raw].getReturnType(), this.checker); }
}
const wrapSignature = wrapWith(SignatureFacade);
const wrapIndexInfo = (info, checker) => info === undefined ? undefined : ({ keyType: wrapType(info.keyType, checker), type: wrapType(info.valueType, checker), isReadonly: info.isReadonly, declaration: resolveHandle(info.declaration, checker) });

class TypeFacade {
  constructor(value, checker) {
    this[raw] = value;
    this.checker = checker;
    this.flags = value.flags;
    this.objectFlags = value.objectFlags;
    this.id = value.id;
    this.owner = false;
    this.members = false;
  }
  get constraintType() { return this.objectFlags & OF.Mapped ? wrapType(this[raw].getConstraintType(), this.checker) : undefined; }
  get type() { return this.flags & TF.Index ? this.target : undefined; }
  // The SDK doesn't expose the checker's modifiersType, so this follows TypeScript's rule as far as the public types allow.
  get modifiersType() {
    if ((this.objectFlags & OF.Mapped) === 0) return undefined;
    const { checker, constraintType: keys } = this;
    if (keys.flags & TF.Index) return keys.type;
    const written = this.symbol?.declarations?.find((node) => node.kind === SK.MappedType)?.typeParameter.constraint;
    if (written?.kind === SK.TypeOperator) return checker.getTypeFromTypeNode(written.type);
    const parameter = written?.kind === SK.TypeReference ? checker.getTypeFromTypeNode(written) : undefined;
    const bound = parameter !== undefined && parameter.flags & TF.TypeParameter ? parameter.symbol.declarations[0].constraint : undefined;
    if (bound?.kind !== SK.TypeOperator) return wrapType(checker[raw].getUnknownType(), checker);
    const source = checker.getTypeFromTypeNode(bound.type);
    const alias = parameter.symbol.declarations[0].parent;
    const index = alias.typeParameters?.findIndex((it) => it.name.text === source.symbol?.name) ?? -1;
    if (index !== -1 && this.aliasSymbol?.declarations?.includes(alias)) return this.aliasTypeArguments[index];
    if (keys.flags & TF.TypeParameter) { const own = checker.getBaseConstraintOfType(keys); if (own !== undefined && own.flags & TF.Index) return own.type; }
    if (keys.flags & TF.Conditional) { const checked = wrapType(this[raw].getConstraintType().getCheckType(), checker); if (checked.flags & TF.Index) return checked.type; }
    throw new Error(`tsrs doesn't say which type ${checker.typeToString(this)} maps over`);
  }
  get symbol() { if (this.owner === false) this.owner = wrapSymbol(this[raw].getSymbol(), this.checker); return this.owner; }
  get aliasSymbol() { return wrapSymbol(this[raw].getAliasSymbol(), this.checker); }
  get aliasTypeArguments() { const found = this[raw].getAliasTypeArguments(); return found === undefined || found.length === 0 ? undefined : found.map((it) => wrapType(it, this.checker)); }
  get types() { if (this.members === false) this.members = (this.flags & (TF.Union | TF.Intersection)) === 0 ? undefined : this[raw].getTypes().map((it) => wrapType(it, this.checker)); return this.members; }
  get value() {
    const value = this[raw].value;
    return typeof value === "bigint" ? { negative: value < 0n, base10Value: String(value < 0n ? -value : value) } : value;
  }
  get intrinsicName() { return this[raw].intrinsicName; }
  get target() { return (this.objectFlags & OF.Reference) !== 0 || (this.flags & TF.Index) !== 0 ? wrapType(this[raw].getTarget(), this.checker) : undefined; }
  get elementFlags() { return this[raw].elementFlags; }
  get fixedLength() { return this[raw].fixedLength; }
  get minLength() { return this.elementFlags?.filter((flag) => (flag & (sync.ElementFlags.Required | sync.ElementFlags.Variadic)) !== 0).length; }
  get hasRestElement() { return this.elementFlags?.some((flag) => (flag & sync.ElementFlags.Variable) !== 0); }
  get readonly() { return this[raw].readonly; }
  get labeledElementDeclarations() { return this[raw].labeledElementDeclarations?.map((it) => resolveHandle(it, this.checker)); }
  get typeParameters() { const found = this[raw].getTypeParameters?.(); return found === undefined || found.length === 0 ? undefined : found.map((it) => wrapType(it, this.checker)); }
  get constraint() { return this.getConstraint(); }
  get baseType() { return wrapType(this[raw].getBaseType?.(), this.checker); }
  get node() { return undefined; }
  getFlags() { return this.flags; }
  getSymbol() { return this.symbol; }
  getProperties() { return this.properties ??= this[raw].getProperties().map((it) => wrapSymbol(it, this.checker)); }
  getApparentProperties() { return this[raw].getApparentProperties().map((it) => wrapSymbol(it, this.checker)); }
  getProperty(name) { return wrapSymbol(this[raw].getProperty(name), this.checker); }
  getCallSignatures() { return this.calls ??= this[raw].getCallSignatures().map((it) => wrapSignature(it, this.checker)); }
  getConstructSignatures() { return this.constructs ??= this[raw].getConstructSignatures().map((it) => wrapSignature(it, this.checker)); }
  getStringIndexType() { return wrapType(this[raw].getStringIndexType(), this.checker); }
  getNumberIndexType() { return wrapType(this[raw].getNumberIndexType(), this.checker); }
  getBaseTypes() { return this[raw].isClassOrInterface() ? this[raw].getBaseTypes()?.map((it) => wrapType(it, this.checker)) : undefined; }
  getNonNullableType() { return wrapType(this[raw].getNonNullableType(), this.checker); }
  getConstraint() { return wrapType(this[raw].getConstraint?.(), this.checker); }
  getDefault() { return wrapType(this[raw].getDefault?.(), this.checker); }
  isUnion() { return (this.flags & TF.Union) !== 0; }
  isIntersection() { return (this.flags & TF.Intersection) !== 0; }
  isUnionOrIntersection() { return (this.flags & (TF.Union | TF.Intersection)) !== 0; }
  isLiteral() { return (this.flags & (TF.StringLiteral | TF.NumberLiteral | TF.BigIntLiteral)) !== 0; }
  isStringLiteral() { return (this.flags & TF.StringLiteral) !== 0; }
  isNumberLiteral() { return (this.flags & TF.NumberLiteral) !== 0; }
  isTypeParameter() { return (this.flags & TF.TypeParameter) !== 0; }
  isClassOrInterface() { return (this.objectFlags & (OF.Class | OF.Interface)) !== 0; }
  isClass() { return (this.objectFlags & OF.Class) !== 0; }
}
const wrapType = wrapWith(TypeFacade);

const TYPE_METHODS = ["getTypeAtLocation", "getTypeOfSymbol", "getTypeFromTypeNode", "getDeclaredTypeOfSymbol", "getNonNullableType", "getApparentType", "getBaseConstraintOfType", "getAwaitedType", "getContextualType", "getNullableType", "getReturnTypeOfSignature", "getTypeOfSymbolAtLocation", "getIndexTypeOfType", "getWidenedType", "getBaseTypeOfLiteralType", "getAnyType", "getStringType", "getNumberType", "getBooleanType", "getBigIntType", "getESSymbolType", "getUndefinedType", "getNullType", "getVoidType", "getNeverType", "getUnknownType"];
const SYMBOL_METHODS = ["getSymbolAtLocation", "getAliasedSymbol", "getShorthandAssignmentValueSymbol", "getExportSpecifierLocalTargetSymbol", "getPropertyOfType"];
const PLAIN_METHODS = ["typeToString", "signatureToString", "symbolToString", "isArrayType", "isTupleType", "isArrayLikeType", "isTypeAssignableTo", "isOptionalParameter", "getConstantValue", "typeToTypeNode", "getFullyQualifiedName", "isContextSensitive"];

class CheckerFacade {
  constructor(checker, project, program) { this[raw] = checker; this.project = project; this.program = program; }
  // tla also asks about its own parse of a file in the program, whose nodes tsrs doesn't know. The same text gives the same indexes.
  toProgramNode(node) {
    if (!(node instanceof RemoteNode) || synthesized.has(node.sourceFile) || programOf.get(node.sourceFile) === this.program) return node;
    const file = this.program.getSourceFile(node.sourceFile.fileName);
    if (file === undefined || file === node.sourceFile || file.text !== node.sourceFile.text) return node;
    return node === node.sourceFile ? file : this.toProgramNode(node.parent).getOrCreateChildAtNodeIndex(node.index);
  }
  getTypeArguments(type) { return type.list ??= (type.objectFlags & OF.Reference) === 0 ? [] : this[raw].getTypeArguments(type[raw]).map((it) => wrapType(it, this)); }
  getPropertiesOfType(type) { return type.getProperties(); }
  getExportsOfModule(symbol) { return this[raw].getExportsOfModule(symbol[raw]).map((it) => wrapSymbol(it, this)); }
  getBaseTypes(type) { return this[raw].getBaseTypes(type[raw]).map((it) => wrapType(it, this)); }
  getSymbolsInScope(node, meaning) { return this[raw].getSymbolsInScope(this.toProgramNode(node), meaning).map((it) => wrapSymbol(it, this)); }
  resolveName(name, location, meaning, excludeGlobals) { return wrapSymbol(this[raw].resolveName(name, meaning, this.toProgramNode(location), excludeGlobals), this); }
  getSignatureFromDeclaration(node) { return wrapSignature(this[raw].getSignatureFromDeclaration(this.toProgramNode(node)), this); }
  getSignaturesOfType(type, kind) { return this[raw].getSignaturesOfType(type[raw], kind).map((it) => wrapSignature(it, this)); }
  getIndexInfosOfType(type) { return this[raw].getIndexInfosOfType(type[raw]).map((it) => wrapIndexInfo(it, this)); }
  getIndexInfoOfType(type, kind) { return wrapIndexInfo(this[raw].getIndexInfoOfType(type[raw], kind), this); }
  tryGetMemberInModuleExports(name, symbol) { return wrapSymbol(this[raw].getMemberInModuleExports(symbol[raw], name), this); }
  getTypePredicateOfSignature(signature) { const found = this[raw].getTypePredicateOfSignature(signature[raw]); return found === undefined ? undefined : { ...found, type: wrapType(found.type, this) }; }
}
const attach = (names, wrap) => {
  for (const name of names) {
    CheckerFacade.prototype[name] = function (first, second, third) {
      const one = this.toProgramNode(unwrap(first));
      return wrap(second === undefined && third === undefined ? this[raw][name](one) : this[raw][name](one, this.toProgramNode(unwrap(second)), third), this);
    };
  }
};
attach(TYPE_METHODS, wrapType);
attach(SYMBOL_METHODS, wrapSymbol);
attach(PLAIN_METHODS, (value) => value);
const typeToTypeNode = CheckerFacade.prototype.typeToTypeNode;
CheckerFacade.prototype.typeToTypeNode = function (...given) {
  const node = typeToTypeNode.apply(this, given);
  if (node !== undefined) synthesized.add(node.sourceFile);
  return node;
};

// ── Programs ─────────────────────────────────────────────────────────────────

const toMessage = (it) => it.messageChain === undefined || it.messageChain.length === 0 ? it.text : { messageText: it.text, category: it.category, code: it.code, next: it.messageChain.map((next) => { const message = toMessage(next); return typeof message === "string" ? { messageText: message, category: next.category, code: next.code } : message; }) };
const toDiagnostic = (it, getFile) => ({ file: it.fileName === undefined ? undefined : getFile(it.fileName), start: it.fileName === undefined ? undefined : it.pos, length: it.fileName === undefined ? undefined : it.end - it.pos, category: it.category, code: it.code, messageText: toMessage(it), relatedInformation: it.relatedInformation?.map((related) => toDiagnostic(related, getFile)) });

class ProgramFacade {
  constructor(program, options, host, references, aliases) {
    this.aliases = aliases;
    this.remoteNames = new Map([...aliases].map(([alias, name]) => [name, alias]));
    this.program = program;
    this.options = options;
    this.host = host;
    this.references = references;
    this.sources = new Map();
  }
  toDiagnostics(list) { return list.map((it) => toDiagnostic(it, (name) => this.getSourceFile(name))); }
  getSourceFile(name) {
    if (this.sources.has(name)) return this.sources.get(name);
    const file = this.program.getSourceFile(this.toRemote(name));
    const alias = file && this.aliases.get(file.fileName);
    if (alias !== undefined) Object.defineProperty(file, "fileName", { value: alias });
    this.sources.set(name, file);
    if (file !== undefined) {
      programOf.set(file, this);
      if (file.fileName !== name) this.sources.set(file.fileName, file);
    }
    return file;
  }
  toRemote(name) { return this.remoteNames.get(name) ?? name; }
  getSourceFiles() { return this.all ??= this.program.getSourceFileNames().map((name) => this.getSourceFile(name)); }
  getTypeChecker() { const project = this.program.getProject(); return this.checker ??= new CheckerFacade(project.checker, project, this); }
  getSemanticDiagnostics(file) { return this.toDiagnostics(this.program.getSemanticDiagnostics(file && this.toRemote(file.fileName))); }
  getSyntacticDiagnostics(file) { return this.toDiagnostics(this.program.getSyntacticDiagnostics(file && this.toRemote(file.fileName))); }
  getGlobalDiagnostics() { return this.toDiagnostics(this.program.getGlobalDiagnostics()); }
  getOptionsDiagnostics() { return this.toDiagnostics(this.program.getProgramDiagnostics()); }
  getConfigFileParsingDiagnostics() { return []; }
  getCompilerOptions() { return this.options; }
  getRootFileNames() { return this.program.getRootFileNames(); }
  getProjectReferences() { return this.references; }
  getCurrentDirectory() { return this.program.getCurrentDirectory(); }
  getModeForUsageLocation(file, usage) { const mode = this.program.getModeForUsageLocation(this.toRemote(file.fileName), usage); return mode === 0 ? undefined : mode; }
  isSourceFileFromExternalLibrary(file) { return this.program.isSourceFileFromExternalLibrary(file); }
  isSourceFileDefaultLibrary(file) { return this.program.isSourceFileDefaultLibrary(file); }
  emit(file, write) {
    const output = this.program.getJavaScriptEmit([this.toRemote(file.fileName)]);
    for (const [name, it] of output.outputFiles) write(name, it.text);
    return { emitSkipped: false, diagnostics: [] };
  }
}
const createProgram = (first, second, third) => {
  const { rootNames, options, host, projectReferences } = Array.isArray(first) ? { rootNames: first, options: second, host: third } : first;
  const start = performance.now();
  const previous = [activeHost, activeFiles, activeAliases, activeRoots];
  activeHost = host;
  activeFiles = new Map();
  activeRoots = new Set(rootNames.map(aliasRoot));
  activeAliases = new Map(rootNames.map((name) => [aliasRoot(name), name]).filter(([alias, name]) => alias !== name));
  loading += 1;
  try {
    const { configFilePath, configFile, pathsBasePath, ...rest } = options;
    const program = getApi().createProgram(rootNames.map(aliasRoot), { ...rest, ...(pathsBasePath === undefined ? {} : { pathsBasePath }) }, projectReferences === undefined ? undefined : { projectReferences });
    stats.programs += 1;
    stats.programMs += performance.now() - start;
    if (process.env.TSRS_DEBUG) console.error("[tsrs] program", rootNames, (performance.now() - start).toFixed(1) + "ms");
    return new ProgramFacade(program, options, host, projectReferences, activeAliases);
  } finally {
    loading -= 1;
    [activeHost, activeFiles, activeAliases, activeRoots] = previous;
  }
};

// ── Everything else ──────────────────────────────────────────────────────────

const forEachChild = (node, visit, visitArray) => node.forEachChild(visit, visitArray);
const isOneOf = (...kinds) => { const set = new Set(kinds); return (node) => node !== undefined && set.has(node.kind); };
const getJSDocTag = (node, kind) => (ast.getJSDocTags?.(node) ?? []).find((tag) => tag.kind === kind);
const flatten = (message, newLine, indent = 0) => {
  if (typeof message === "string") return message;
  if (message === undefined) return "";
  let text = indent === 0 ? "" : newLine + "  ".repeat(indent);
  text += message.messageText;
  for (const next of message.next ?? []) text += flatten(next, newLine, indent + 1);
  return text;
};
// TypeScript 7's API runs no JavaScript transformers, so this matches the imports and exports it wrote with the source's.
const originals = new WeakMap();
const getModuleKey = (node, statement) => `${node.kind} ${statement.moduleSpecifier?.text} ${node.kind === SK.ImportClause ? node.name?.text : node === statement ? "" : node.kind === SK.Identifier ? node.text : `${node.propertyName?.text} ${node.name?.text}`}`;
const visitModuleNodes = (file, visit) => {
  for (const statement of file.statements) {
    const clause = statement.importClause;
    if (statement.kind !== SK.ImportDeclaration && statement.kind !== SK.ExportDeclaration && statement.kind !== SK.ExportAssignment) continue;
    if (statement.isTypeOnly || clause?.isTypeOnly || clause?.phaseModifier === SK.TypeKeyword) continue;
    const walk = (node) => { visit(node, getModuleKey(node, statement), statement); node.forEachChild(walk); };
    statement.forEachChild(walk);
    visit(statement, getModuleKey(statement, statement), statement);
  }
};
const linkModuleNodes = (source, output) => {
  const nodes = new Map();
  const statements = new Map();
  visitModuleNodes(source, (node, key, statement) => nodes.set(key, [...(nodes.get(key) ?? []), { node, statement }]));
  visitModuleNodes(output, (node, key, statement) => {
    const found = node === statement && statements.has(node) ? { node: statements.get(node) } : nodes.get(key)?.shift();
    if (found === undefined) return;
    originals.set(node, found.node);
    if (node !== statement && node.kind !== SK.ImportClause && node.kind !== SK.StringLiteral) statements.set(statement, found.statement);
  });
  return output;
};
const createFactorySourceFile = (statements, endOfFileToken) => ({ kind: SK.SourceFile, statements, endOfFileToken, text: "", fileName: "", pos: -1, end: -1, flags: 0, languageVersion: 99, forEachChild: (visit) => { for (const it of statements) { const found = visit(it); if (found) return found; } } });
const shims = {
  isOmittedExpression: (node) => node.kind === SK.OmittedExpression || (node.kind === SK.BindingElement && node.name === undefined),
  isBindingElement: (node) => node.kind === SK.BindingElement && node.name !== undefined,
  factory: { ...ast.factory, createSourceFile: createFactorySourceFile },
  forEachChild,
  createSourceFile,
  createProgram,
  isClassLike: isOneOf(SK.ClassDeclaration, SK.ClassExpression),
  isParameter: isOneOf(SK.Parameter),
  isStringLiteralLike: isOneOf(SK.StringLiteral, SK.NoSubstitutionTemplateLiteral),
  isTypeAssertionExpression: isOneOf(SK.TypeAssertionExpression),
  isAccessor: isOneOf(SK.GetAccessor, SK.SetAccessor),
  isGetAccessor: isOneOf(SK.GetAccessor),
  isSetAccessor: isOneOf(SK.SetAccessor),
  isPropertySignature: isOneOf(SK.PropertySignature),
  isMethodSignature: isOneOf(SK.MethodSignature),
  isExpressionWithTypeArguments: isOneOf(SK.ExpressionWithTypeArguments, SK.TypeReference),
  getModifiers: (node) => { const found = node.modifiers?.filter((it) => it.kind !== SK.Decorator); return found?.length ? found : undefined; },
  getDecorators: (node) => { const found = node.modifiers?.filter((it) => it.kind === SK.Decorator); return found?.length ? found : undefined; },
  getJSDocReturnType: (node) => { const tag = getJSDocTag(node, SK.JSDocReturnTag); return tag?.typeExpression?.type; },
  getJSDocType: (node) => { const tag = getJSDocTag(node, SK.JSDocTypeTag) ?? ast.getJSDocParameterTags?.(node)?.find((it) => it.typeExpression); return tag?.typeExpression?.type; },
  flattenDiagnosticMessageText: flatten,
  getPreEmitDiagnostics: (program) => [...program.getOptionsDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSemanticDiagnostics()],
  getConfigFileParsingDiagnostics: (parsed) => parsed.errors,
  walkUpBindingElementsAndPatterns: (node) => { let current = node.parent; while (current.parent.kind === SK.BindingElement) current = current.parent.parent; return current.parent; },
  setTextRange: (range, from) => Object.assign(range, { pos: from.pos, end: from.end }),
  JSDocParsingMode: { ParseAll: 0, ParseNone: 1, ParseForTypeErrors: 2, ParseForTypeInfo: 3 },
  Extension: { Ts: ".ts", Tsx: ".tsx", Dts: ".d.ts", Js: ".js", Jsx: ".jsx", Json: ".json", TsBuildInfo: ".tsbuildinfo", Mjs: ".mjs", Mts: ".mts", Dmts: ".d.mts", Cjs: ".cjs", Cts: ".cts", Dcts: ".d.cts" },
  EmitHint: { SourceFile: 0, Expression: 1, IdentifierName: 2, MappedTypeParameter: 3, Unspecified: 4 },
  version: "7.1.2-tsrs",
  createScanner: (_target, skipTrivia, variant, text, _onError, start, length) => scanner.createScanner(skipTrivia, variant, text, start, length),
  createPrinter: () => ({ printNode: (_hint, node) => getApi().printer.printNode(node).replace(/\n\s*/g, " "), printFile: (file) => getApi().printer.printFile(file) }),
  transform: (node, transformers) => ({ transformed: [transformers.reduce((current, create) => create({ factory: ast.factory })(current), node)] }),
  getOriginalNode: (node) => originals.get(node) ?? node,
  transpileModule: (text, { transformers, ...given }) => {
    const output = getApi().transpileModule(text, given);
    if (transformers?.after !== undefined) {
      const file = linkModuleNodes(parse(given.fileName, text, {}), parse(`${given.fileName}.js`, output.outputText, {}));
      for (const create of transformers.after) create({ factory: ast.factory })(file);
    }
    return { ...output, diagnostics: (output.diagnostics ?? []).map((it) => toDiagnostic(it, () => undefined)) };
  },
  getEmitScriptTarget: (options) => options.target ?? 99,
  getSetExternalModuleIndicator: () => () => undefined,
};
const FROM_TYPESCRIPT_6 = new Set(["sys", "findConfigFile", "getParsedCommandLineOfConfigFile", "resolveModuleName", "createModuleResolutionCache", "getImpliedNodeFormatForFile", "resolveProjectReferencePath", "createCompilerHost", "getDefaultLibFileName", "matchFiles", "getFileMatcherPatterns"]);
let typescript6;
const getTypeScript6 = () => (typescript6 ??= require(process.env.TSRS_TYPESCRIPT_6));

const ts = {};
for (const source of [scanner, visitor, sync, ast, shims]) for (const [name, value] of Object.entries(source)) ts[name] = value;
for (const name of FROM_TYPESCRIPT_6) {
  Object.defineProperty(ts, name, { enumerable: true, configurable: true, get: () => { stats.typescript6.set(name, (stats.typescript6.get(name) ?? 0) + 1); return getTypeScript6()[name]; } });
}
if (isTracing) {
  process.on("exit", () => {
    const top = [...stats.methods].sort((left, right) => right[1].ms - left[1].ms).slice(0, 14).map(([name, it]) => `${name} ${it.count}x ${it.ms.toFixed(1)}ms`);
    console.error(`[tsrs] ${stats.programs} programs ${stats.programMs.toFixed(0)}ms, ${stats.parses} parses ${stats.parseMs.toFixed(0)}ms, ${stats.requests} requests ${stats.requestMs.toFixed(0)}ms\n  ${top.join("\n  ")}\n  TypeScript 6 used for: ${[...stats.typescript6].map(([name, count]) => `${name} ${count}x`).join(", ") || "nothing"}`);
  });
}
export default ts;
