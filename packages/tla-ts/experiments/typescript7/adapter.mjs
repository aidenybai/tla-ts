// A TypeScript-6-shaped namespace over TypeScript 7's synchronous API. Swapped in for @typescript/typescript6.
import { createRequire } from "node:module";
import nodeFs from "node:fs";
import nodePath from "node:path";
const require = createRequire(import.meta.url);
const ROOT = process.env.TS7_ROOT ?? nodePath.dirname(require.resolve("typescript/package.json"));
const load = (path) => require(`${ROOT}/dist/${path}`);
const now = () => performance.now();

const ast = load("ast/index.js");
const { factory: baseFactory, ...factoryFunctions } = load("ast/factory.generated.js");
const apiModule = load("api/sync/api.js");
const { RemoteNode, RemoteNodeList, RemoteSourceFile } = load("api/node/node.js");
const { createFileSystemLayer, createFileSystem } = load("api/fs.js");
const enums = {};
for (const file of nodeFs.readdirSync(`${ROOT}/enums`)) if (file.endsWith(".js")) Object.assign(enums, require(`${ROOT}/enums/${file}`));
const extendEnum = (source, extra) => { const copy = { ...source }; for (const [name, value] of Object.entries(extra)) { copy[name] = value; copy[value] ??= name; } return copy; };

const SyntaxKind = extendEnum(enums.SyntaxKind, { EndOfFileToken: enums.SyntaxKind.EndOfFile, JSDocFunctionType: 9999 });
const GLOBAL_AUGMENTATION = 1 << 30;
const NodeFlags = extendEnum(enums.NodeFlags, { GlobalAugmentation: 1 << 30, Namespace: 1 << 29, NestedNamespace: 1 << 28 });
const ScriptTarget = extendEnum(enums.ScriptTarget, { LatestStandard: enums.ScriptTarget.ES2025 ?? enums.ScriptTarget.ES2024 });
const { TypeFlags, SymbolFlags, ObjectFlags, ModuleKind, ModuleResolutionKind, SignatureKind, IndexKind } = enums;
const Extension = { Ts: ".ts", Tsx: ".tsx", Dts: ".d.ts", Js: ".js", Jsx: ".jsx", Json: ".json", TsBuildInfo: ".tsbuildinfo", Mjs: ".mjs", Mts: ".mts", Dmts: ".d.mts", Cjs: ".cjs", Cts: ".cts", Dcts: ".d.cts" };
const JSDocParsingMode = { ParseAll: 0, ParseNone: 1, ParseForTypeErrors: 2, ParseForTypeInfo: 3 };

// TypeScript 7.1.2's decoder drops a byte order mark that starts a string literal.
const { Wtf8Decoder } = load("api/node/wtf8.js"); const rawDecode = Wtf8Decoder.prototype.decode;
Wtf8Decoder.prototype.decode = function (bytes) { const text = rawDecode.call(this, bytes); return bytes !== undefined && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf && text.charCodeAt(0) !== 0xfeff ? `\ufeff${text}` : text; };
// ---------- statistics ----------
export const stats = { requests: new Map(), queries: new Map(), conflicts: [], remapped: 0, memoHits: 0 };
const isStats = process.env.TS7_STATS === "1" || process.env.TS7_STATS_FILE !== undefined;
const count = (map, name) => map.set(name, (map.get(name) ?? 0) + 1);

// ---------- API ----------
let mainApi;
const getApi = () => {
  if (mainApi === undefined) {
    if (process.env.TS7_LOADED !== undefined) nodeFs.appendFileSync(process.env.TS7_LOADED, `${process.pid} ${process.argv.at(-1)}\n`);
    if (process.env.TS7_TRANSPORT === "ffi") mainApi = openFfiApi();
    else if (process.env.TS7_TRANSPORT === "wasm") mainApi = openWasmApi();
    else if (process.env.TS7_TRANSPORT === "inproc") { const { InprocTransport } = require("./inproc.cjs"); mainApi = new apiModule.API({ transport: new InprocTransport(process.cwd()) }); }
    else mainApi = new apiModule.API({ cwd: process.cwd(), ...(process.env.TS7_SERVER === undefined ? {} : { tsserverPath: process.env.TS7_SERVER }) });
    if (isStats) {
      const client = mainApi.client;
      for (const name of ["apiRequest", "apiRequestBinary"]) {
        const real = client[name];
        client[name] = function (method, ...rest) { const start = now(); try { return real.call(this, method, ...rest); } finally { const entry = stats.requests.get(method) ?? { count: 0, ms: 0 }; entry.count++; entry.ms += now() - start; stats.requests.set(method, entry); } };
      }
      if (process.env.TS7_STATS_FILE !== undefined) process.on("exit", () => nodeFs.appendFileSync(process.env.TS7_STATS_FILE, `${JSON.stringify({ model: process.argv.at(-1), requests: Object.fromEntries([...stats.requests].map(([name, entry]) => [name, [entry.count, +entry.ms.toFixed(2)]])), queries: Object.fromEntries(stats.queries), memoHits: stats.memoHits })}\n`));
      else process.on("exit", () => { process.stderr.write(`[ts7 requests] ${[...stats.requests].sort((a, b) => b[1].ms - a[1].ms).map(([name, entry]) => `${name} ${entry.count}x ${entry.ms.toFixed(1)}ms`).join(", ")}\n[ts7 queries] ${[...stats.queries].sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name}:${n}`).join(" ")} memoHits:${stats.memoHits} remapped:${stats.remapped} conflicts:${stats.conflicts.length}\n`); });
    }
  }
  return mainApi;
};
const openFfiApi = () => { const { FfiTransport } = require("./ffi.cjs"); return new apiModule.API({ transport: new FfiTransport(process.cwd()) }); };
const openWasmApi = () => {
  const { WasmTransport, instantiateWasmSync } = load("wasm/index.js");
  const module = new WebAssembly.Module(nodeFs.readFileSync(process.env.TS7_WASM));
  return new apiModule.API({ transport: new WasmTransport({ instance: instantiateWasmSync(module), cwd: process.cwd() }), fs: { ...hostCallbacks } });
};

// ---------- paths and sys ----------
const slash = (path) => path.replaceAll("\\", "/");
const getDirectoryPath = (path) => { const end = path.lastIndexOf("/"); return end <= 0 ? "/" : path.slice(0, end); };
const statOf = (path) => nodeFs.statSync(path, { throwIfNoEntry: false });
const getEntries = (path) => {
  const files = [], directories = [];
  let list; try { list = nodeFs.readdirSync(path || ".", { withFileTypes: true }); } catch { return { files, directories }; }
  for (const entry of list) {
    if (entry.name === "." || entry.name === "..") continue;
    const found = entry.isSymbolicLink() ? statOf(`${path}/${entry.name}`) : entry;
    if (found?.isFile()) files.push(entry.name); else if (found?.isDirectory()) directories.push(entry.name);
  }
  files.sort(); directories.sort(); return { files, directories };
};
const isCaseSensitive = process.platform === "linux";
const sys = {
  args: process.argv.slice(2), newLine: "\n", useCaseSensitiveFileNames: isCaseSensitive,
  write: (text) => process.stdout.write(text),
  readFile: (path) => { let buffer; try { buffer = nodeFs.readFileSync(path); } catch { return undefined; }
    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.toString("utf16le", 2);
    if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) return buffer.toString("utf8", 3);
    return buffer.toString("utf8"); },
  writeFile: (path, text) => nodeFs.writeFileSync(path, text),
  fileExists: (path) => statOf(path)?.isFile() === true,
  directoryExists: (path) => statOf(path)?.isDirectory() === true,
  getDirectories: (path) => getEntries(path).directories,
  realpath: (path) => { try { return nodeFs.realpathSync.native(path); } catch { return path; } },
  resolvePath: (path) => nodePath.resolve(path),
  getCurrentDirectory: () => process.cwd(), getExecutingFilePath: () => `${ROOT}/lib/typescript.js`,
  readDirectory: (path, extensions, excludes, includes, depth) => matchFiles(path, extensions, excludes, includes, isCaseSensitive, process.cwd(), depth, getEntries, sys.realpath),
  exit: (code) => process.exit(code),
};
const hostCallbacks = { readFile: sys.readFile, fileExists: sys.fileExists, directoryExists: sys.directoryExists, getAccessibleEntries: getEntries, realpath: sys.realpath, writeFile: () => undefined, removeFile: () => undefined, stat: (path) => { const found = statOf(path); return found === undefined ? undefined : { mode: found.mode, size: found.size, mtime: found.mtime }; } };

const getGlobPattern = (spec, base, isExclude) => {
  const full = spec.startsWith("/") ? spec : nodePath.posix.join(base, spec);
  const parts = full.split("/").filter((part) => part !== "");
  if (!isExclude && parts.length > 0 && !/[*?]/.test(parts.at(-1)) && !parts.at(-1).includes(".")) parts.push("**", "*");
  if (parts.at(-1) === "**" && !isExclude) parts.push("*");
  let pattern = "^";
  for (const [index, part] of parts.entries()) {
    if (part === "**") { pattern += isExclude ? "(/.+?)?" : "(/(?!(node_modules|bower_components|jspm_packages)(/|$))[^/.][^/]*)*?"; continue; }
    let text = part.replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("*", "[^/]*").replaceAll("?", "[^/]");
    if (!isExclude && index === parts.length - 1 && /^[*?]/.test(part)) text = `(?!\\.)${text}`;
    pattern += `/${text}`;
  }
  return new RegExp(`${pattern}${isExclude ? "($|/)" : "$"}`, isCaseSensitive ? "" : "i");
};
const matchFiles = (path, extensions, excludes, includes, _isCaseSensitive, currentDirectory, depth, getFileSystemEntries, realpath) => {
  const root = slash(nodePath.posix.resolve(slash(currentDirectory), slash(path)));
  const included = (includes ?? ["**/*"]).map((spec) => getGlobPattern(spec, root, false));
  const excluded = (excludes ?? []).map((spec) => getGlobPattern(spec, root, true));
  const results = included.map(() => []); const seen = new Set();
  const bases = [root]; for (const spec of includes ?? []) if (spec.startsWith("..") || spec.startsWith("/")) bases.push(getDirectoryPath(nodePath.posix.join(spec.startsWith("/") ? "/" : root, spec.replace(/\/[^/]*[*?].*$/, "/x"))));
  const visit = (directory, left) => {
    const real = realpath(directory); if (seen.has(real)) return; seen.add(real);
    const entries = getFileSystemEntries(directory); const prefix = directory === "/" ? "/" : `${directory}/`;
    for (const name of entries.files) {
      const file = prefix + name;
      if (extensions !== undefined && !extensions.some((extension) => file.endsWith(extension))) continue;
      if (excluded.some((pattern) => pattern.test(file))) continue;
      const index = included.findIndex((pattern) => pattern.test(file)); if (index !== -1) results[index].push(file);
    }
    if (left !== undefined && --left === 0) return;
    for (const name of entries.directories) { if (name === "node_modules" && !(includes ?? []).some((spec) => spec.includes("node_modules"))) continue; const child = prefix + name; if (!excluded.some((pattern) => pattern.test(child))) visit(child, left); }
  };
  for (const base of bases) visit(base, depth);
  return results.flat();
};

// ---------- nodes ----------
const fileFormats = new WeakMap(), fileVersions = new WeakMap(), filePrograms = new WeakMap();
const define = (target, name, get) => Object.defineProperty(target, name, { configurable: true, get });
const nodePrototype = RemoteNode.prototype;
const getter = (name) => { for (let proto = nodePrototype; proto; proto = Object.getPrototypeOf(proto)) { const found = Object.getOwnPropertyDescriptor(proto, name); if (found) return found.get; } };
const rawFlags = getter("flags"), rawPostfix = getter("postfixToken"), rawQuestion = getter("questionToken"), rawExclamation = getter("exclamationToken"), rawTypeOnly = getter("isTypeOnly");
const SK = SyntaxKind;
const NAMESPACE = 1 << 29, NESTED_NAMESPACE = 1 << 28;
define(nodePrototype, "flags", function () {
  const flags = rawFlags.call(this); if (this.kind !== SK.ModuleDeclaration) return flags;
  const keyword = this.keyword; const name = this.name; const isGlobal = keyword !== SK.NamespaceKeyword && name.kind === SK.Identifier && name.text === "global" && !/\bmodule\s*$/.test(this._sourceFile.text.slice(this.pos, name.getStart()));
  return isGlobal ? flags | GLOBAL_AUGMENTATION : flags | (keyword === SK.ModuleKeyword ? 0 : NAMESPACE) | (this.parent.kind === SK.ModuleDeclaration ? NESTED_NAMESPACE : 0);
});
define(nodePrototype, "elements", (getElements => function () { return this.kind === SK.ImportAttributes ? this.attributes : getElements.call(this); })(getter("elements")));
// TypeScript 7 writes the types of a JavaScript file's JSDoc into its tree. TypeScript 6 keeps them in the comments.
const isReparsed = (node) => node !== undefined && (rawFlags.call(node) & enums.NodeFlags.Reparsed) !== 0;
const { NODE_LEN, NODE_OFFSET_FLAGS, NODE_OFFSET_KIND, KIND_NODE_LIST } = load("api/node/protocol.js");
// Every flag that a node of the file has, from one scan of the encoded tree.
const getAllFlags = (file) => {
  if (file.tlaFlags !== undefined) return file.tlaFlags; let flags = 0; const view = file.view;
  for (let at = file._offsetNodes; at + NODE_LEN <= view.byteLength; at += NODE_LEN) if (view.getUint32(at + NODE_OFFSET_KIND, true) !== KIND_NODE_LIST) flags |= view.getUint32(at + NODE_OFFSET_FLAGS, true);
  return (file.tlaFlags = flags);
};
const hasReparsed = (file) => (file.hasReparsed ??= file.hasServerIdentity && (getAllFlags(file) & enums.NodeFlags.Reparsed) !== 0);
const ERROR_FLAGS = enums.NodeFlags.ThisNodeHasError | enums.NodeFlags.ThisNodeOrAnySubNodesHasError;
const isCast = (node) => { const kind = rawKind.call(node); return kind === SK.AsExpression || kind === SK.SatisfiesExpression; };
// A cast in JSDoc wraps the real expression in a reparsed one. This returns the real one, under the parent it has in the source.
const uncast = (node, parent) => { let found = node; while (isCast(found)) found = rawExpression.call(found); if (found !== node) found.parent = parent; return found; };
const rawExpression = getter("expression");
define(nodePrototype, "questionToken", function () { const token = rawPostfix.call(this); return token?.kind === SK.QuestionToken ? token : rawQuestion.call(this); });
for (const name of ["type", "typeParameters", "initializer", "questionToken", "modifiers", "heritageClauses", "statements", "members", "expression", "right", "body", "parameters", "arguments", "elements"]) {
  const read = getter(name);
  define(nodePrototype, name, function () {
    const found = read.call(this); if (found === undefined || !hasReparsed(this._sourceFile)) return found;
    if (!(found instanceof RemoteNode)) {
      if (!(found instanceof RemoteNodeList) || found.length === 0) return found;
      if (found.real !== undefined) return found.real;
      let hasAny = false; for (const item of found) if (isReparsed(item) || isCast(item)) { hasAny = true; break; }
      if (!hasAny) return (found.real = found);
      const real = []; for (const item of found) { if (isCast(item)) real.push(uncast(item, this)); else if (!isReparsed(item)) real.push(item); }
      if (real.length === 0 && name !== "statements" && name !== "elements" && name !== "arguments" && name !== "parameters") return (found.real = undefined);
      return (found.real = Object.assign(real, { pos: found.pos, end: found.end, hasTrailingComma: found.hasTrailingComma }));
    }
    if (isCast(found)) return uncast(found, this); if (name === "questionToken" && this.kind === SK.Parameter) return undefined; if (!isReparsed(found)) return found;
    if (name !== "body") return undefined;
    // TypeScript 7.1.2 answers a function's JSDoc signature for its body, as its child table has no entry for the signature.
    let body; rawForEachChild.call(this, (child) => { if (!isReparsed(child) && child.index > found.index) body = child; }); return body;
  });
}
const rawKind = getter("kind");
define(nodePrototype, "kind", function () { const known = this.tlaKind; if (known !== undefined) return known; const kind = rawKind.call(this); return (this.tlaKind = kind === SK.BindingElement && this.pos === this.end ? SK.OmittedExpression : kind); });
const rawForEachChild = nodePrototype.forEachChild;
const collectChildren = (node) => {
  const children = []; const hasTypes = hasReparsed(node._sourceFile);
  rawForEachChild.call(node, (child) => { if (hasTypes && isCast(child)) children.push(uncast(child, node)); else if (!hasTypes || !isReparsed(child)) children.push(child); });
  return children;
};
nodePrototype.forEachChild = function (visitNode, visitList) {
  if (visitList !== undefined) return rawForEachChild.call(this, (child) => (hasReparsed(this._sourceFile) ? (isCast(child) ? visitNode(uncast(child, this)) : isReparsed(child) ? undefined : visitNode(child)) : visitNode(child)), visitList);
  const children = (this.tlaChildren ??= collectChildren(this));
  for (let index = 0; index < children.length; index++) { const result = visitNode(children[index]); if (result) return result; }
};
for (const name of ["pos", "end"]) { const read = getter(name), slot = `tla$${name}`; define(nodePrototype, name, new Function("read", `return function () { const known = this.${slot}; return known !== undefined ? known : (this.${slot} = read.call(this)); };`)(read)); }
define(nodePrototype, "exclamationToken", function () { const token = rawPostfix.call(this); return token?.kind === SK.ExclamationToken ? token : rawExclamation.call(this); });
define(nodePrototype, "isTypeOnly", function () { return this.kind === SK.ImportClause ? this.phaseModifier === SK.TypeKeyword : rawTypeOnly.call(this); });
define(nodePrototype, "escapedText", function () { return this.text; });
define(nodePrototype, "original", () => undefined);
nodePrototype.getModifiers = undefined;
define(RemoteSourceFile.prototype, "impliedNodeFormat", function () { return fileFormats.get(this); });
define(RemoteSourceFile.prototype, "languageVersion", function () { return fileVersions.get(this) ?? ScriptTarget.ESNext; });
// The client has no parse errors, and the parser flags each node that has one. A caller that gets undefined asks the program.
define(RemoteSourceFile.prototype, "parseDiagnostics", function () { return (getAllFlags(this) & ERROR_FLAGS) === 0 ? [] : undefined; });
const isRemote = (node) => node instanceof RemoteNode;
// The client decodes a child or a text at each read. A tree never changes, so each node keeps what it read.
const NOTHING = Symbol("nothing");
for (const name of ["expression", "name", "left", "right", "operatorToken", "arguments", "statements", "body", "initializer", "parameters", "questionDotToken", "propertyName", "elements", "properties", "members", "modifiers", "type", "argumentExpression", "declarationList", "declarations", "condition", "whenTrue", "whenFalse", "thenStatement", "elseStatement", "statement", "operand", "text", "typeParameters", "typeArguments", "dotDotDotToken", "questionToken", "exclamationToken", "asteriskToken", "template", "templateSpans", "literal", "head", "tag", "label", "incrementor", "caseBlock", "clauses", "tryBlock", "catchClause", "finallyBlock", "variableDeclaration", "block", "heritageClauses", "types", "equalsGreaterThanToken", "typeName", "elementType"]) {
  const read = getter(name); if (read === undefined) continue;
  // One body per name, so that V8 specializes each.
  define(nodePrototype, name, new Function("read", "NOTHING", `return function () { const known = this.tla$${name}; if (known !== undefined) return known === NOTHING ? undefined : known; const found = read.call(this); this.tla$${name} = found === undefined ? NOTHING : found; return found; };`)(read, NOTHING));
}

const forEachChild = (node, visitNode, visitList) => node.forEachChild(visitNode, visitList);
const isOneOf = (...kinds) => { const set = new Set(kinds); return (node) => set.has(node.kind); };
const isDecoratorKind = (node) => node.kind === SK.Decorator;
const getModifiers = (node) => { const list = node.modifiers?.filter((modifier) => !isDecoratorKind(modifier)); return list?.length ? list : undefined; };
const getDecorators = (node) => { const list = node.modifiers?.filter(isDecoratorKind); return list?.length ? list : undefined; };
const getJSDocReturn = (node) => ast.getJSDocTags(node).find((tag) => tag.kind === SK.JSDocReturnTag)?.typeExpression?.type;
const getJSDocType = (node) => (ast.getJSDocTags(node).find((tag) => tag.kind === SK.JSDocTypeTag) ?? (node.kind === SK.Parameter ? ast.getJSDocParameterTags(node)[0] : undefined))?.typeExpression?.type;

// ---------- source files ----------
// The client finds a source file by a scan of all versions held at its path, so old ones are released. Their nodes stay valid.
const MAX_LEASES = 64; const leases = [];
const createSourceFile = (fileName, text, languageVersion, _hasParents, scriptKind) => {
  const options = typeof languageVersion === "object" ? languageVersion : { languageVersion };
  const lease = getApi().createSourceFile(resolveForApi(fileName), text, scriptKind === undefined ? undefined : { scriptKind });
  leases.push(lease); if (leases.length > MAX_LEASES) leases.shift().dispose(); const file = lease.sourceFile;
  return tagFile(file, options, fileName);
};
const resolveForApi = (fileName) => (fileName.startsWith("//") ? `/unc:${fileName.slice(1)}` : fileName.startsWith("/") ? fileName : `/${fileName}`);
const tagFile = (file, options, fileName) => {
  fileFormats.set(file, options.impliedNodeFormat); fileVersions.set(file, options.languageVersion);
  if (file.fileName !== fileName) Object.defineProperty(file, "fileName", { configurable: true, value: fileName });
  return file;
};

// ---------- checker facade ----------
const RAW = Symbol("raw");
const unwrap = (value) => value?.[RAW] ?? value;
class SymbolFacade {
  constructor(raw, owner) { this[RAW] = raw; this.owner = owner; this.flags = raw.flags; this.escapedName = raw.escapedName; this.nodes = undefined; this.valueNode = undefined; }
  get name() { return this[RAW].name; }
  get id() { return this[RAW].id; }
  get declarations() { if (this.nodes === undefined) { const handles = this[RAW].declarations; this.nodes = handles.length === 0 ? null : handles.map((handle) => this.owner.resolveHandle(handle)); } return this.nodes ?? undefined; }
  get valueDeclaration() { return (this.valueNode ??= this[RAW].valueDeclaration === undefined ? null : this.owner.resolveHandle(this[RAW].valueDeclaration)) ?? undefined; }
  get exports() { return this.owner.wrapTable(this[RAW].getExports()); }
  get members() { return this.owner.wrapTable(this[RAW].getMembers()); }
  get parent() { return this.owner.symbol(this[RAW].getParent()); }
  getName() { return this.name; }
  getEscapedName() { return this.escapedName; }
  getFlags() { return this.flags; }
  getDeclarations() { return this.declarations; }
}
class SignatureFacade {
  constructor(raw, owner) { this[RAW] = raw; this.owner = owner; }
  get declaration() { const handle = this[RAW].declaration; return handle === undefined ? undefined : this.owner.resolveHandle(handle); }
  get parameters() { return (this.parameterList ??= this[RAW].getParameters().map((symbol) => this.owner.symbol(symbol))); }
  get typeParameters() { const list = this[RAW].getTypeParameters(); return list.length === 0 ? undefined : list.map((type) => this.owner.type(type)); }
  getDeclaration() { return this.declaration; }
  getParameters() { return this.parameters; }
  getTypeParameters() { return this.typeParameters; }
  getReturnType() { return (this.returned ??= this.owner.type(this[RAW].getReturnType())); }
}
const lazy = (value, name, make) => { const found = make(); Object.defineProperty(value, name, { value: found, configurable: true }); return found; };
const defineLazy = (target, name, make) => Object.defineProperty(target, name, { configurable: true, enumerable: true, get() { const value = make(); Object.defineProperty(target, name, { configurable: true, enumerable: true, writable: true, value }); return value; } });
class TypeFacade {
  constructor(raw, owner) { this[RAW] = raw; this.owner = owner; this.flags = raw.flags; this.objectFlags = raw.objectFlags; this.id = raw.id; if (raw.value !== undefined) this.value = typeof raw.value === "bigint" ? { negative: raw.value < 0n, base10Value: String(raw.value < 0n ? -raw.value : raw.value) } : raw.value; if (raw.intrinsicName !== undefined) this.intrinsicName = raw.intrinsicName;
    if (raw.objectFlags & ObjectFlags.Mapped) this.modifiersType = undefined; 
    // tla asks whether these are in a type, so only a type that has one gets it.
    if (raw.target !== undefined) defineLazy(this, "target", () => owner.type(raw.getTarget()));
    if (raw.flags & TypeFlags.UniqueESSymbol) defineLazy(this, "escapedName", () => `__@${this.symbol.escapedName}@${this.symbol.id}`);
  }
  get symbol() { return lazy(this, "symbol", () => this.owner.symbol(this[RAW].getSymbol?.())); }
  get aliasSymbol() { return lazy(this, "aliasSymbol", () => this.owner.symbol(this[RAW].getAliasSymbol?.())); }
  get aliasTypeArguments() { return lazy(this, "aliasTypeArguments", () => { const list = this[RAW].aliasSymbol === undefined ? [] : this[RAW].getAliasTypeArguments?.() ?? []; return list.length === 0 ? undefined : list.map((type) => this.owner.type(type)); }); }
  get types() { return lazy(this, "types", () => (this.flags & (TypeFlags.UnionOrIntersection | TypeFlags.TemplateLiteral)) === 0 ? undefined : this[RAW].getTypes().map((type) => this.owner.type(type))); }
  get elementFlags() { return this[RAW].elementFlags; }
  get fixedLength() { return this[RAW].fixedLength; }
  get labeledElementDeclarations() { return this[RAW].labeledElementDeclarations?.map((handle) => handle === undefined ? undefined : this.owner.resolveHandle(handle)); }
  get typeParameters() { return this[RAW].getTypeParameters?.().map((type) => this.owner.type(type)); }
  get baseType() { return this.owner.type(this[RAW].getBaseType?.()); }
  get constraint() { return this.owner.type(this[RAW].getSubstConstraint?.()); }
  get node() { return lazy(this, "node", () => (this.objectFlags & ObjectFlags.Reference) === 0 ? undefined : this.owner.getDeferredNode(this.id) ?? this.owner.getInstanceNode(this)); }
  getFlags() { return this.flags; }
  getSymbol() { return this.symbol; }
  getProperties() { return this.owner.checker.getPropertiesOfType(this); }
  getProperty(name) { return this.owner.checker.getPropertyOfType(this, name); }
  getCallSignatures() { return this.owner.checker.getSignaturesOfType(this, SignatureKind.Call); }
  getConstructSignatures() { return this.owner.checker.getSignaturesOfType(this, SignatureKind.Construct); }
  getBaseTypes() { return this.isClassOrInterface() ? this.owner.checker.getBaseTypes(this) : undefined; }
  getNumberIndexType() { return this.owner.checker.getIndexTypeOfType(this, IndexKind.Number); }
  getStringIndexType() { return this.owner.checker.getIndexTypeOfType(this, IndexKind.String); }
  getNonNullableType() { return this.owner.checker.getNonNullableType(this); }
  isUnion() { return (this.flags & TypeFlags.Union) !== 0; }
  isIntersection() { return (this.flags & TypeFlags.Intersection) !== 0; }
  isUnionOrIntersection() { return (this.flags & TypeFlags.UnionOrIntersection) !== 0; }
  isLiteral() { return (this.flags & (TypeFlags.StringLiteral | TypeFlags.NumberLiteral | TypeFlags.BigIntLiteral)) !== 0; }
  isStringLiteral() { return (this.flags & TypeFlags.StringLiteral) !== 0; }
  isNumberLiteral() { return (this.flags & TypeFlags.NumberLiteral) !== 0; }
  isTypeParameter() { return (this.flags & TypeFlags.TypeParameter) !== 0; }
  isClassOrInterface() { return (this.objectFlags & (ObjectFlags.Class | ObjectFlags.Interface)) !== 0; }
  isClass() { return (this.objectFlags & ObjectFlags.Class) !== 0; }
}
const TYPE_RESULT = ["getTypeAtLocation", "getTypeOfSymbol", "getTypeOfSymbolAtLocation", "getDeclaredTypeOfSymbol", "getTypeFromTypeNode", "getNonNullableType", "getNullableType", "getAwaitedType", "getContextualType", "getApparentType", "getBaseConstraintOfType", "getIndexTypeOfType", "getReturnTypeOfSignature", "getStringType", "getNumberType", "getBooleanType", "getUndefinedType", "getNullType", "getAnyType", "getBigIntType", "getESSymbolType", "getVoidType", "getNeverType", "getUnknownType", "getTrueType", "getFalseType"];
const SYMBOL_RESULT = ["getSymbolAtLocation", "getAliasedSymbol", "getShorthandAssignmentValueSymbol", "getPropertyOfType", "getExportSpecifierLocalTargetSymbol", "getImmediateAliasedSymbol"];
const TYPES_RESULT = ["getBaseTypes"], SYMBOLS_RESULT = ["getPropertiesOfType", "getExportsOfModule", "getSymbolsInScope"];
const PLAIN_RESULT = ["isTypeAssignableTo", "isArrayType", "isTupleType", "isArrayLikeType", "isOptionalParameter", "typeToString", "signatureToString", "symbolToString", "getConstantValue"];
const isPrefetching = process.env.TS7_PREFETCH === "1";
// TypeScript 7 has the node of a deferred type reference and doesn't send it. TypeScript 6's isDeferredTypeReferenceNode finds such nodes, and each has a type of its own.
const ALIAS_PATH = new Set([SK.ParenthesizedType, SK.NamedTupleMember, SK.TypeReference, SK.UnionType, SK.IntersectionType, SK.IndexedAccessType, SK.ConditionalType, SK.TypeOperator, SK.ArrayType, SK.TupleType]);
const isResolvedByAlias = (node) => { let parent = node.parent; while (ALIAS_PATH.has(parent.kind)) parent = parent.parent; return parent.kind === SK.TypeAliasDeclaration; };
class CheckerFacade {
  mayResolveAlias(node) {
    const may = (inner) => inner !== undefined && this.mayResolveAlias(inner);
    switch (node.kind) {
      case SK.TypeReference: { const symbol = this.getSymbolAtLocation(node.typeName); return symbol !== undefined && ((symbol.flags & SymbolFlags.Alias ? this.getAliasedSymbol(symbol) : symbol).flags & SymbolFlags.TypeAlias) !== 0; }
      case SK.TypeQuery: return true;
      case SK.TypeOperator: return node.operator !== SK.UniqueKeyword && may(node.type);
      case SK.ParenthesizedType: case SK.OptionalType: case SK.NamedTupleMember: return may(node.type);
      case SK.RestType: return node.type.kind !== SK.ArrayType || may(node.type.elementType);
      case SK.UnionType: case SK.IntersectionType: return node.types.some(may);
      case SK.IndexedAccessType: return may(node.objectType) || may(node.indexType);
      case SK.ConditionalType: return may(node.checkType) || may(node.extendsType) || may(node.trueType) || may(node.falseType);
    }
    return false;
  }
  // An instance of a generic alias has the node of the alias. Its type arguments have the nodes written inside that node.
  getInstanceNode(type) {
    if (type.aliasTypeArguments === undefined) return undefined; const node = type.aliasSymbol?.declarations?.find((declaration) => declaration.kind === SK.TypeAliasDeclaration)?.type;
    return node !== undefined && [...this.deferred.values()].includes(node) ? node : undefined;
  }
  getTypeArguments(type) {
    const found = this.ask("getTypeArguments", [type]).map((argument) => this.type(argument)); const node = type.node; if (node === undefined) return found;
    const written = node.kind === SK.ArrayType ? [node.elementType] : node.kind === SK.TupleType ? node.elements : []; const nodes = new Set(this.deferred.values());
    found.forEach((argument, index) => { let inner = written[index]; while (inner !== undefined && (inner.kind === SK.NamedTupleMember || inner.kind === SK.OptionalType || inner.kind === SK.ParenthesizedType || inner.kind === SK.RestType)) inner = inner.type; if (inner !== undefined && nodes.has(inner) && !this.deferred.has(argument.id)) this.deferred.set(argument.id, inner); });
    return found;
  }
  getDeferredNode(id) {
    if (this.deferred === undefined) {
      this.deferred = new Map();
      const visit = (node) => {
        if ((node.kind === SK.ArrayType || node.kind === SK.TupleType) && isResolvedByAlias(node) && (node.parent.kind === SK.TypeAliasDeclaration || (node.kind === SK.ArrayType ? this.mayResolveAlias(node.elementType) : node.elements.some((element) => this.mayResolveAlias(element))))) this.deferred.set(this.getTypeFromTypeNode(node).id, node);
        node.forEachChild(visit);
      };
      for (const file of this.program.getSourceFiles()) if (!file.isDeclarationFile) file.forEachChild(function top(node) { if (node.kind === SK.TypeAliasDeclaration) visit(node); else node.forEachChild(top); });
    }
    return this.deferred.get(id);
  }
  constructor(program) {
    this.program = program; this.types = new Map(); this.symbols = new Map(); this.signatures = new Map(); this.checker = this; this.raw = program.rawProgram.getProject().checker; this.memo = new Map();
  }
  type(raw) { if (raw === undefined || raw === null) return undefined; let found = this.types.get(raw); if (found === undefined) { found = new TypeFacade(raw, this); this.types.set(raw, found); } return found; }
  symbol(raw) { if (raw === undefined || raw === null) return undefined; let found = this.symbols.get(raw); if (found === undefined) { found = new SymbolFacade(raw, this); this.symbols.set(raw, found); } return found; }
  signature(raw) { if (raw === undefined || raw === null) return undefined; let found = this.signatures.get(raw); if (found === undefined) { found = new SignatureFacade(raw, this); this.signatures.set(raw, found); } return found; }
  wrapTable(table) { const wrapped = new Map(); for (const [name, symbol] of table) wrapped.set(name, this.symbol(symbol)); return wrapped; }
  // TypeScript 7 declares an assigned property with the whole assignment, and TypeScript 6 with its left side.
  resolveHandle(handle) { const node = handle.resolve(this.program.rawProgram.getProject()); if (node?.kind !== SK.BinaryExpression) return node; const left = node.left; if (left.kind !== SK.PropertyAccessExpression && left.kind !== SK.ElementAccessExpression) return node; const object = left.expression; return object.kind === SK.ThisKeyword || object.kind === SK.Identifier && object.text === "module" ? node : left; }
  argument(value) { const raw = unwrap(value); return isRemote(raw) ? this.program.toOwnNode(raw) : raw; }
  ask(name, values) {
    if (isStats) count(stats.queries, name);
    const first = this.argument(values[0]);
    if (values.length > 1) return this.raw[name](first, ...values.slice(1).map((value) => this.argument(value)));
    let table = this.memo.get(name); if (table === undefined) this.memo.set(name, (table = new Map()));
    if (table.has(first)) { stats.memoHits++; return table.get(first); }
    if (isPrefetching && isRemote(first) && (name === "getSymbolAtLocation" || name === "getTypeAtLocation")) { this.prefetch(name, first, table); if (table.has(first)) return table.get(first); }
    const result = values.length === 0 ? this.raw[name]() : this.raw[name](first); table.set(first, result); return result;
  }
  prefetch(name, node, table) {
    const file = node.getSourceFile(); const key = `prefetched ${name}`; let files = this.memo.get(key); if (files === undefined) this.memo.set(key, (files = new Set())); if (files.has(file) || file.isDeclarationFile) return; files.add(file);
    const nodes = []; const visit = (child) => { if (child.kind === SK.Identifier) nodes.push(child); child.forEachChild(visit); }; visit(file);
    const found = this.raw[name](nodes); for (let index = 0; index < nodes.length; index++) table.set(nodes[index], found[index]);
  }
  resolveName(name, location, meaning, excludeGlobals) { return this.symbol(this.raw.resolveName(name, meaning, location === undefined ? undefined : this.argument(location), excludeGlobals)); }
  tryGetMemberInModuleExports(name, symbol) { return this.symbol(this.raw.getMemberInModuleExports(unwrap(symbol), name)); }
  getSignaturesOfType(type, kind) { return this.memoize("signatures" + kind, type, () => this.raw.getSignaturesOfType(unwrap(type), kind).map((signature) => this.signature(signature))); }
  getSignatureFromDeclaration(node) { return this.signature(this.ask("getSignatureFromDeclaration", [node])); }
  getIndexInfosOfType(type) { return this.ask("getIndexInfosOfType", [type]).map((info) => this.indexInfo(info)); }
  getIndexInfoOfType(type, kind) { const info = this.raw.getIndexInfoOfType(unwrap(type), kind); return info === undefined ? undefined : this.indexInfo(info); }
  indexInfo(info) { return { keyType: this.type(info.keyType), type: this.type(info.valueType), isReadonly: info.isReadonly, declaration: info.declaration === undefined ? undefined : this.resolveHandle(info.declaration) }; }
  getTypePredicateOfSignature(signature) { const found = this.raw.getTypePredicateOfSignature(unwrap(signature)); return found === undefined ? undefined : { ...found, type: this.type(found.type) }; }
  typeToTypeNode(type, enclosing, flags) { return this.raw.typeToTypeNode(unwrap(type), enclosing === undefined ? undefined : this.argument(enclosing), flags); }
  memoize(name, key, make) { let table = this.memo.get(name); if (table === undefined) this.memo.set(name, (table = new Map())); if (!table.has(key)) table.set(key, make()); return table.get(key); }
}
for (const name of TYPE_RESULT) CheckerFacade.prototype[name] = function (...values) { return this.type(this.ask(name, values)); };
for (const name of SYMBOL_RESULT) CheckerFacade.prototype[name] = function (...values) { return this.symbol(this.ask(name, values)); };
for (const name of TYPES_RESULT) CheckerFacade.prototype[name] = function (...values) { return this.ask(name, values).map((type) => this.type(type)); };
for (const name of SYMBOLS_RESULT) CheckerFacade.prototype[name] = function (...values) { return this.ask(name, values).map((symbol) => this.symbol(symbol)); };
for (const name of PLAIN_RESULT) CheckerFacade.prototype[name] = function (...values) { return this.ask(name, values); };

if (process.env.TS7_LEXICAL !== undefined) {
  const { createLexical } = require("./lexical.mjs"); const tally = {}; let resolve; const ask = CheckerFacade.prototype.getSymbolAtLocation; const asked = new WeakSet();
  CheckerFacade.prototype.getSymbolAtLocation = function (node) {
    const symbol = ask.call(this, node); if (asked.has(node)) return symbol; asked.add(node); resolve ??= createLexical(namespace); const own = this.argument(node); const found = resolve(own);
    let kind = found.kind; if (kind === "declared") kind = symbol?.declarations?.some((declaration) => found.declarations.some((inner) => inner === declaration || inner.pos === declaration.pos && inner.end === declaration.end)) ? "right" : "wrong"; else if (kind === "global") kind = symbol === undefined ? "global, unresolved" : symbol.declarations?.every((declaration) => declaration.getSourceFile().isDeclarationFile) === false ? "wrong" : "global";
    if (kind === "wrong" && process.env.TS7_LEXICAL_WRONG !== undefined) nodeFs.appendFileSync(process.env.TS7_LEXICAL_WRONG, `${found.kind} ${node.getText()} in ${node.parent.getText().slice(0, 80).replaceAll("\n", " ")} | ${SK[node.parent.kind]} | ${symbol?.declarations?.map((declaration) => SK[declaration.kind])}\n`);
    tally[kind] = (tally[kind] ?? 0) + 1; return symbol;
  };
  process.on("exit", () => nodeFs.appendFileSync(process.env.TS7_LEXICAL, `${JSON.stringify({ model: process.argv.at(-1), ...tally })}\n`));
}

// ---------- diagnostics ----------
const getChain = (diagnostic) => { const next = diagnostic.messageChain ?? []; return next.length === 0 ? diagnostic.text : { messageText: diagnostic.text, code: diagnostic.code, category: diagnostic.category, next: next.map((inner) => { const text = getChain(inner); return typeof text === "string" ? { messageText: text, code: inner.code, category: inner.category } : text; }) }; };
const flattenDiagnosticMessageText = (message, newLine, indent = 0) => {
  if (typeof message === "string") return message; if (message === undefined) return "";
  let text = indent ? newLine + "  ".repeat(indent) : ""; text += message.messageText; indent++;
  for (const inner of message.next ?? []) text += flattenDiagnosticMessageText(inner, newLine, indent);
  return text;
};
const toDiagnostic = (raw, getFile) => ({ code: raw.code, category: raw.category, start: raw.fileName === undefined ? undefined : raw.pos, length: raw.fileName === undefined ? undefined : raw.end - raw.pos, messageText: getChain(raw), get file() { return raw.fileName === undefined ? undefined : getFile(raw.fileName); }, relatedInformation: raw.relatedInformation?.map((inner) => toDiagnostic(inner, getFile)) });

// ---------- resolution ----------
const EXTENSIONS = [".d.ts", ".d.mts", ".d.cts", ".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".json"];
const getExtension = (path) => EXTENSIONS.find((extension) => path.endsWith(extension)) ?? ".ts";
const isVirtual = (host) => host !== undefined && typeof host.fileExists === "function" && !host.fileExists(process.execPath) && !host.fileExists(`${ROOT}/package.json`);
const resolvers = new Map();
const toRawOptions = (options = {}) => {
  const { configFilePath, configFile, ignoreDeprecations, suppressOutputPathCheck, ...rest } = options; const raw = {};
  for (const [name, value] of Object.entries(rest)) if (value !== undefined && typeof value !== "function") raw[name] = value;
  return raw;
};
const resolveModuleName = (name, containingFile, options, host, _cache, _redirected, mode) => {
  if (isVirtual(host)) return resolveVirtual(name, containingFile, options, host, mode);
  const raw = toRawOptions(options); const key = JSON.stringify(raw);
  let resolver = resolvers.get(key); if (resolver === undefined) resolvers.set(key, (resolver = { found: new Map(), remote: getApi().createModuleResolver(raw) }));
  const place = `${getDirectoryPath(containingFile)}\0${name}\0${mode}`; const known = resolver.found.get(place); if (known !== undefined) return known;
  const result = { resolvedModule: resolver.remote.resolveModuleName(name, getDirectoryPath(containingFile), mode).resolvedModule ?? undefined, failedLookupLocations: [] };
  if (result.resolvedModule !== undefined) result.resolvedModule = { ...result.resolvedModule, extension: result.resolvedModule.extension ?? getExtension(result.resolvedModule.resolvedFileName) };
  resolver.found.set(place, result); return result;
};
let virtualApi, virtualHost;
const getVirtualApi = (host) => {
  virtualHost = host;
  const entries = (path) => ({ files: host.readDirectory === undefined ? [] : [], directories: host.getDirectories?.(path) ?? [] });
  virtualApi ??= new apiModule.API({ cwd: "/", fs: { readFile: (path) => virtualHost.readFile(path), fileExists: (path) => virtualHost.fileExists(path), directoryExists: (path) => virtualHost.directoryExists?.(path) ?? true, getAccessibleEntries: entries, realpath: (path) => virtualHost.realpath?.(path) ?? path, writeFile: () => undefined, removeFile: () => undefined, stat: () => undefined } });
  return virtualApi;
};
const resolveVirtual = (name, containingFile, options, host, mode) => {
  if (process.env.TS7_VLOG !== undefined) nodeFs.appendFileSync(process.env.TS7_VLOG, `${name} from ${containingFile} mode ${mode} ${JSON.stringify(toRawOptions(options))} ${Object.keys(host)}\n`);
  const found = getVirtualApi(host).createModuleResolver(toRawOptions(options)).resolveModuleName(name, getDirectoryPath(containingFile), mode).resolvedModule;
  return { resolvedModule: found === undefined ? undefined : { ...found, extension: found.extension ?? getExtension(found.resolvedFileName) } };
};
const readPackageType = (directory, host) => { for (let path = directory; ; path = getDirectoryPath(path)) { const text = host.fileExists(`${path === "/" ? "" : path}/package.json`) ? host.readFile(`${path === "/" ? "" : path}/package.json`) : undefined; if (text !== undefined) { try { return JSON.parse(text).type; } catch { return undefined; } } if (path === "/") return undefined; } };
const getImpliedNodeFormatForFile = (fileName, _cache, host, options) => {
  if (/\.(d\.)?mts$|\.mjs$/.test(fileName)) return ModuleKind.ESNext; if (/\.(d\.)?cts$|\.cjs$/.test(fileName)) return ModuleKind.CommonJS;
  const resolution = getResolutionKind(options); const isNode = resolution >= ModuleResolutionKind.Node16 && resolution <= ModuleResolutionKind.NodeNext;
  if (!isNode && !fileName.includes("/node_modules/")) return undefined;
  return readPackageType(getDirectoryPath(fileName), host) === "module" ? ModuleKind.ESNext : ModuleKind.CommonJS;
};
const getResolutionKind = (options) => options.moduleResolution ?? (options.module >= ModuleKind.Node16 && options.module <= ModuleKind.NodeNext ? (options.module === ModuleKind.NodeNext ? ModuleResolutionKind.NodeNext : ModuleResolutionKind.Node16) : ModuleResolutionKind.Bundler);
const getEmitScriptTarget = (options) => options.target ?? ScriptTarget.LatestStandard;
const getUsageMode = (file, literal, options) => {
  const attributes = literal.parent?.attributes; const override = attributes?.elements?.find?.((element) => element.name.text === "resolution-mode")?.value?.text;
  if (override !== undefined) return override === "import" ? ModuleKind.ESNext : ModuleKind.CommonJS;
  const resolution = getResolutionKind(options); const isRequire = literal.parent?.kind === SK.CallExpression && literal.parent.expression.kind !== SK.ImportKeyword || literal.parent?.kind === SK.ExternalModuleReference;
  if (resolution === ModuleResolutionKind.Bundler) return isRequire ? ModuleKind.CommonJS : ModuleKind.ESNext;
  if (resolution < ModuleResolutionKind.Node16) return undefined;
  if (literal.parent?.kind === SK.CallExpression && !isRequire) return ModuleKind.ESNext;
  return isRequire ? ModuleKind.CommonJS : fileFormats.get(file) === ModuleKind.ESNext ? ModuleKind.ESNext : ModuleKind.CommonJS;
};

// ---------- program ----------
const LIB = "bundled:///libs/"; const LIB_PATH = process.env.TS7_LIB_DIR ?? (() => { const from = createRequire(`${nodeFs.realpathSync(ROOT)}/package.json`); const platform = `${process.platform}-${process.arch}`; for (const name of [`@typescript/typescript-${platform}`, `@tsrs/${platform}`]) { let found; try { found = nodePath.dirname(from.resolve(`${name}/package.json`)); } catch { continue; } return nodeFs.existsSync(`${found}/lib/lib.d.ts`) ? `${found}/lib` : found; } return `${ROOT}/lib`; })();
class LazyFile { constructor(fileName, program) { this.fileName = fileName; this.isDeclarationFile = true; this.program = program; } get text() { return this.real.text; } get statements() { return this.real.statements; } get real() { return (this.found ??= this.program.getSourceFile(this.fileName)); } }
class ProgramFacade {
  constructor(rootNames, options, host, projectReferences) {
    this.options = options; this.host = host; this.given = new Map(); this.references = projectReferences; this.names = new Map();
    const raw = toRawOptions(options); const files = new Map(); const entries = []; const answers = new Map(); const roots = [];
    const hooked = host !== undefined && (host.resolveModuleNameLiterals !== undefined || host.getDefaultLibLocation?.() === "");
    const virtual = isVirtual(host);
    if (host !== undefined) {
      const pending = [...rootNames]; const seen = new Set();
      const libraryLocation = host.getDefaultLibLocation?.();
      for (let fileName = pending.shift(); fileName !== undefined; fileName = pending.shift()) {
        const path = resolveForApi(fileName); if (seen.has(path)) continue; seen.add(path); this.names.set(path, fileName);
        if (/\.json$/.test(fileName)) continue;
        const file = host.getSourceFile(fileName, { languageVersion: getEmitScriptTarget(options), impliedNodeFormat: getImpliedNodeFormatForFile(fileName, undefined, host, options), jsDocParsingMode: host.jsDocParsingMode });
        if (file === undefined) continue;
        this.given.set(path, file); files.set(path, file.text);
        if (rootNames.includes(fileName)) roots.push(path);
        if (options.noResolve === true || file.isDeclarationFile && !virtual) continue;
        const literals = file.imports.filter((literal) => literal.kind === SK.StringLiteral || literal.kind === SK.NoSubstitutionTemplateLiteral);
        if (literals.length === 0) continue;
        const resolved = host.resolveModuleNameLiterals?.(literals, fileName, undefined, options, file) ?? literals.map((literal) => resolveModuleName(literal.text, fileName, options, host, undefined, undefined, getUsageMode(file, literal, options)));
        for (const [index, literal] of literals.entries()) {
          const module = resolved[index]?.resolvedModule; const mode = getUsageMode(file, literal, options); const directory = getDirectoryPath(path);
          const key = `${directory}\0${literal.text}\0${mode}`; const target = module?.resolvedFileName; const before = answers.get(key);
          if (before !== undefined && before.target !== target && process.env.TS7_CONFLICTS !== undefined) nodeFs.appendFileSync(process.env.TS7_CONFLICTS, `${process.argv.at(-1)} ${key.replaceAll("\0", " | ")}: ${before.target} (${before.fileName}) vs ${target} (${fileName})\n`);
          if (before !== undefined && before.target !== target) throw new Error(`TypeScript 7 resolves an import by folder, and ${before.fileName} and ${fileName} need different files for ${literal.text}`);
          if (before === undefined) { answers.set(key, { target, fileName }); entries.push({ moduleName: literal.text, containingDirectory: directory, resolutionMode: mode, result: target === undefined ? {} : { resolvedFileName: resolveForApi(target) } }); }
          if (target !== undefined && !/\.json$/.test(target) && !(/\.d\.[cm]?ts$/.test(target) && !virtual)) pending.push(target);
        }
      }
    } else for (const name of rootNames) roots.push(resolveForApi(slash(nodePath.resolve(name))));
    const api = getApi();
    const moduleResolver = hooked ? api.createModuleResolver(raw, { moduleResolutions: { fallback: virtual ? "unresolved" : "resolve", entries } }) : undefined;
    const snapshot = api.createSnapshot({ ...(files.size === 0 ? {} : { fileSystem: virtual && raw.noLib === true ? createFileSystem(files) : createFileSystemLayer(files) }), createPrograms: [{ rootFiles: roots, compilerOptions: raw, options: { moduleResolver, projectReferences: projectReferences?.map((reference) => ({ path: reference.path })) } }] });
    this.snapshot = snapshot; this.rawProgram = snapshot.programs?.[0] ?? snapshot.createdPrograms?.[0] ?? snapshot.operation?.createdPrograms?.[0];
    if (this.rawProgram === undefined) throw new Error(`no program in ${Object.keys(snapshot)}`);
    this.own = new Map();
    if (process.env.TS7_DEBUG !== undefined) nodeFs.appendFileSync(process.env.TS7_DEBUG, `${JSON.stringify({ virtual, hooked, options: raw, roots, files: [...files.keys()].slice(0, 60), names: this.rawProgram.getSourceFileNames().slice(0, 60), entries: entries.slice(0, 20), global: this.rawProgram.getGlobalDiagnostics?.().map((d) => d.text).slice(0, 5), config: this.rawProgram.getProgramDiagnostics?.().map((d) => d.text).slice(0, 5) })}\n`);
  }
  getTypeChecker() { return (this.checkerFacade ??= new CheckerFacade(this)); }
  getSourceFile(fileName) {
    const path = resolveForApi(fileName); if (this.own.has(path)) return this.own.get(path);
    const given = this.given.get(path); if (given !== undefined && this.options.noResolve === true) { this.own.set(path, given); return given; }
    let file = this.rawProgram.getSourceFile(fileName.startsWith(`${LIB_PATH}/`) ? LIB + fileName.slice(LIB_PATH.length + 1) : path);
    if (file !== undefined && given !== undefined && file !== given) { stats.remapped++; tagFile(file, { impliedNodeFormat: fileFormats.get(given), languageVersion: fileVersions.get(given) }, given.fileName); }
    if (file !== undefined && given === undefined && !fileFormats.has(file)) fileFormats.set(file, this.getMetadata(file.fileName)?.impliedNodeFormat || undefined);
    this.own.set(path, file); return file;
  }
  getMetadata(path) { this.metadata ??= new Map(); if (!this.metadata.has(path)) this.metadata.set(path, this.rawProgram.getSourceFileMetadata(path)); return this.metadata.get(path); }
  toOwnNode(node) {
    const file = node.sourceFile; if (file === undefined || file.symbolCache === undefined && !file.hasServerIdentity) return node;
    const own = this.getSourceFile(file.fileName); if (own === undefined || own === file || own.text !== file.text) return node;
    return own.getOrCreateNodeAtIndex(node.index);
  }
  getSourceFiles() { return this.rawProgram.getSourceFileNames().map((name) => (/\.d\.[cm]?ts$/.test(name) ? new LazyFile(name, this) : this.getSourceFile(name))).filter((file) => file !== undefined); }
  getCompilerOptions() { return this.options; }
  getProjectReferences() { return this.references; }
  getRootFileNames() { return this.rawProgram.getRootFileNames(); }
  getSyntacticDiagnostics(file) { return this.convert(this.rawProgram.getSyntacticDiagnostics(file === undefined ? undefined : resolveForApi(file.fileName))); }
  getSemanticDiagnostics(file) { return this.convert(this.rawProgram.getSemanticDiagnostics(file === undefined ? undefined : resolveForApi(file.fileName))); }
  getGlobalDiagnostics() { return this.convert(this.rawProgram.getGlobalDiagnostics()); }
  getOptionsDiagnostics() { return this.convert(this.rawProgram.getProgramDiagnostics()); }
  getConfigFileParsingDiagnostics() { return []; }
  convert(list) { return list.map((raw) => toDiagnostic(raw, (fileName) => this.getSourceFile(fileName))); }
  isSourceFileDefaultLibrary(file) { return this.getMetadata(resolveForApi(file.fileName))?.isDefaultLibrary === true || file.fileName.startsWith(LIB); }
  isSourceFileFromExternalLibrary(file) { return this.getMetadata(resolveForApi(file.fileName))?.isFromExternalLibrary === true; }
  getModeForUsageLocation(file, literal) { return getUsageMode(file, literal, this.options); }
  getResolvedModule(file, name, mode) { const found = this.rawProgram.getResolvedModule(resolveForApi(file.fileName), name, mode); return found === undefined ? undefined : { resolvedModule: { ...found, extension: found.extension ?? getExtension(found.resolvedFileName) } }; }
  emit(file, writeFile) { const output = file === undefined ? this.rawProgram.emitToString() : this.rawProgram.getJavaScriptEmit([resolveForApi(file.fileName)]); for (const [name, written] of output.outputFiles) writeFile(name, written.text ?? written); return { emitSkipped: output.emitSkipped, diagnostics: this.convert(output.diagnostics) }; }
}
const createProgram = (first, options, host) => Array.isArray(first) ? new ProgramFacade(first, options, host) : new ProgramFacade(first.rootNames, first.options, first.host, first.projectReferences);

// ---------- configuration ----------
const getParsedCommandLineOfConfigFile = (configPath, _options, host) => {
  if (!host.fileExists(configPath)) { host.onUnRecoverableConfigFileDiagnostic?.({ messageText: `Cannot read file '${configPath}'.`, code: 5083, category: 1 }); return undefined; }
  const parsed = (isVirtual(host) ? getVirtualApi(host) : getApi()).parseConfigFile(configPath);
  return { options: { ...parsed.options, configFilePath: configPath }, fileNames: [...parsed.fileNames], projectReferences: parsed.projectReferences, errors: (parsed.errors ?? parsed.diagnostics ?? []).map((raw) => toDiagnostic(raw, (fileName) => createSourceFile(fileName, host.readFile(fileName) ?? "", ScriptTarget.JSON))) };
};
const findConfigFile = (from, fileExists, name = "tsconfig.json") => { for (let path = slash(from); ; path = getDirectoryPath(path)) { const file = `${path === "/" ? "" : path}/${name}`; if (fileExists(file)) return file; if (path === "/" || path === "") return undefined; } };
const LIB_FILES = { [ScriptTarget.ESNext]: "lib.esnext.full.d.ts", [ScriptTarget.ES5]: "lib.d.ts", [ScriptTarget.ES2015]: "lib.es6.d.ts" };
const getDefaultLibFileName = (options) => LIB_FILES[getEmitScriptTarget(options)] ?? `lib.${(ScriptTarget[getEmitScriptTarget(options)] ?? "ES2024").toLowerCase()}.full.d.ts`;
const createCompilerHost = (options) => ({
  getSourceFile: (fileName, version) => { const text = readLibrary(fileName) ?? sys.readFile(fileName); return text === undefined ? undefined : createSourceFile(fileName, text, version); },
  getDefaultLibFileName: (given) => `${LIB_PATH}/${getDefaultLibFileName(given)}`, getDefaultLibLocation: () => LIB_PATH, writeFile: sys.writeFile, getCurrentDirectory: sys.getCurrentDirectory, getCanonicalFileName: (name) => (isCaseSensitive ? name : name.toLowerCase()), useCaseSensitiveFileNames: () => isCaseSensitive, getNewLine: () => "\n",
  fileExists: (path) => sys.fileExists(path) || readLibrary(path) !== undefined, readFile: (path) => sys.readFile(path) ?? readLibrary(path), directoryExists: sys.directoryExists, getDirectories: sys.getDirectories, realpath: sys.realpath,
});
const readLibrary = (fileName) => { if (!fileName.startsWith(`${LIB_PATH}/`)) return undefined; const program = (libraryProgram ??= new ProgramFacade([], { lib: ["lib.esnext.full.d.ts"], types: [] })); return sys.readFile(fileName) ?? program.rawProgram.getSourceFile(LIB + fileName.slice(LIB_PATH.length + 1))?.text; };
let libraryProgram;

// ---------- emit, print, transform ----------
const getItems = (statement) => statement.kind === SK.ImportDeclaration ? [statement, ...(statement.importClause === undefined ? [] : [statement.importClause, ...(statement.importClause.namedBindings === undefined ? [] : [statement.importClause.namedBindings, ...(statement.importClause.namedBindings.elements ?? [])])])] : statement.kind === SK.ExportDeclaration ? [statement, ...(statement.exportClause === undefined ? [] : [statement.exportClause, ...(statement.exportClause.elements ?? [])])] : [statement];
const originals = new WeakMap();
// TypeScript 7 removed alwaysStrict: false, and writes "use strict" at the top of each script.
const transpileModule = (text, given) => {
  if (given.compilerOptions?.alwaysStrict !== false) return transpileStrict(text, given);
  const { alwaysStrict, ...compilerOptions } = given.compilerOptions; const output = transpileStrict(text, { ...given, compilerOptions });
  const first = createSourceFile("/prologue.ts", text, ScriptTarget.ESNext, true).statements[0]; const isOwn = first?.kind === SK.ExpressionStatement && first.expression.kind === SK.StringLiteral && first.expression.text === "use strict";
  return isOwn ? output : { ...output, outputText: output.outputText.replace(/^"use strict";\r?\n/, "") };
};
const transpileStrict = (text, given) => {
  const output = getApi().transpileModule(text, { compilerOptions: toRawOptions(given.compilerOptions), fileName: given.fileName, reportDiagnostics: given.reportDiagnostics });
  if (given.transformers?.after !== undefined) {
    // TypeScript 7 runs no custom transformers, so this parses its output and pairs each module statement with the one it came from.
    const source = createSourceFile(given.fileName, text, ScriptTarget.ESNext, true), written = createSourceFile(given.fileName.replace(/ts$/, "js"), output.outputText, ScriptTarget.ESNext, true);
    const keyOf = (statement) => `${statement.kind}\0${statement.moduleSpecifier?.text}`; const from = [...source.statements];
    for (const statement of written.statements) {
      const index = from.findIndex((candidate) => keyOf(candidate) === keyOf(statement)); if (index === -1) continue; const [match] = from.splice(index, 1);
      const items = getItems(match); for (const item of getItems(statement)) { const nameOf = (node) => node.name?.text ?? ""; const original = items.find((candidate) => candidate.kind === item.kind && nameOf(candidate) === nameOf(item)); if (original !== undefined) originals.set(item, original); }
    }
    for (const make of given.transformers.after) make({ factory })(written);
  }
  return { outputText: output.outputText, diagnostics: output.diagnostics?.map((raw) => toDiagnostic(raw, (fileName) => createSourceFile(fileName, text, ScriptTarget.ESNext, true))), sourceMapText: output.sourceMapText };
};
const factory = { ...factoryFunctions, ...baseFactory, updateUnionTypeNode: (node, types) => factoryFunctions.updateUnionTypeNode?.(node, types) ?? factoryFunctions.createUnionTypeNode(types) };
factory.createSourceFile = (statements, endOfFileToken) => factoryFunctions.createSourceFile(statements, endOfFileToken, "", "/placeholder.ts", "/placeholder.ts");
const createScanner = (_languageVersion, skipTrivia, languageVariant, text, _onError, start, length) => ast.createScanner(skipTrivia, languageVariant, text, start, length);
const createPrinter = () => ({ printNode: (_hint, node) => getApi().printer.printNode(node).replace(/\n\s*/g, " ") });
const transform = (node, makers) => ({ transformed: [makers.reduce((current, make) => make({ factory })(current), node)] });

const namespace = {
  ...enums, ...ast, SyntaxKind, NodeFlags, ScriptTarget, Extension, JSDocParsingMode, EmitHint: { SourceFile: 0, Expression: 1, IdentifierName: 2, MappedTypeParameter: 3, Unspecified: 4, EmbeddedStatement: 5, JsxAttributeValue: 6 },
  version: "6.0.3", versionMajorMinor: "6.0", sys, forEachChild, factory, getModifiers, getDecorators,
  isClassLike: isOneOf(SK.ClassDeclaration, SK.ClassExpression), isParameter: isOneOf(SK.Parameter), isStringLiteralLike: isOneOf(SK.StringLiteral, SK.NoSubstitutionTemplateLiteral), isTypeAssertionExpression: isOneOf(SK.TypeAssertionExpression), isAccessor: isOneOf(SK.GetAccessor, SK.SetAccessor), isGetAccessor: isOneOf(SK.GetAccessor), isSetAccessor: isOneOf(SK.SetAccessor), isPropertySignature: isOneOf(SK.PropertySignature), isMethodSignature: isOneOf(SK.MethodSignature),
  isStatement: (node) => ast.isStatement(node) && (node.kind !== SK.Block || !(node.parent !== undefined && (node.parent.kind === SK.TryStatement || node.parent.kind === SK.CatchClause || ast.isFunctionLike(node.parent) || node.parent.kind === SK.ClassStaticBlockDeclaration))),
  isLiteralExpression: (node) => node.kind === SK.JsxText || ast.isLiteralExpression(node), isExpression: (node) => node.kind !== SK.JsxExpression && ast.isExpression(node), isTypeNode: (node) => node.kind === SK.ExpressionWithTypeArguments || ast.isTypeNode(node),
  isOmittedExpression: (node) => node.kind === SK.OmittedExpression || (node.kind === SK.BindingElement && node.name === undefined),
  isIterationStatement: (node, isLabeled) => ast.isIterationStatement(node, isLabeled), isExternalModule: (file) => file.externalModuleIndicator !== undefined,
  getJSDocReturnType: getJSDocReturn, getJSDocType, createSourceFile, createProgram, createCompilerHost, createModuleResolutionCache: () => ({ getPackageJsonInfoCache: () => undefined }), resolveModuleName, getImpliedNodeFormatForFile, getEmitScriptTarget, getSetExternalModuleIndicator: () => () => undefined,
  flattenDiagnosticMessageText, getDefaultLibFileName, getParsedCommandLineOfConfigFile, findConfigFile, getConfigFileParsingDiagnostics: (parsed) => parsed.errors, resolveProjectReferencePath: (reference) => (/\.json$/.test(reference.path) ? reference.path : `${reference.path}/tsconfig.json`), getPreEmitDiagnostics: (program) => [...program.getOptionsDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getGlobalDiagnostics(), ...program.getSemanticDiagnostics()],
  transpile: (text, compilerOptions, fileName) => transpileModule(text, { compilerOptions, fileName }).outputText, getDefaultLibFilePath: (options) => `${LIB_PATH}/${getDefaultLibFileName(options)}`,
  matchFiles, createScanner, transpileModule, createPrinter, transform, getOriginalNode: (node) => originals.get(node) ?? ast.getOriginalNode(node),
  setTextRange: (range, location) => { Object.assign(range, { pos: location.pos, end: location.end }); return range; },
  walkUpBindingElementsAndPatterns: (binding) => { let node = binding.parent; while (node.parent.kind === SK.BindingElement) node = node.parent.parent; return node.parent; },
};
export default namespace;
