import ts from "@typescript/typescript6";
import { getParentDirectory, isRootDirectory, joinPath } from "../../paths";
import { isNodeModule } from "../common-js";
import { skipCasts } from "../context";
import { isInTarget } from "../same/top-level";
import { createModuleResolver } from "../spec/resolve";
import type { ProgramSystem } from "../system";
import { createRequireLiteral, type FileParser } from "./modules";
import {
  findPossibleWrites,
  isNamingBuiltin,
  isSharedName,
  SPACE,
  type PossibleWrites,
} from "./possible-writes";
import { getOutermostCast, getWrittenTarget } from "./read-state";
import { isMemberAccess } from "./skipped-writes";
import { ANY_KEY, type Key } from "./values";

interface Named {
  value: unknown;
  isShared: boolean;
}

type Value = Named | undefined;

interface PackageFile {
  /** The file's text, if it names one of JavaScript's own objects. */
  text: string | undefined;
  /** The other files that the file loads. */
  loaded: readonly string[];
  written: readonly FileWrite[] | undefined;
}

interface FileWrite {
  keys: readonly Key[];
  /** The name of the function of the file that writes, unless the file writes as it loads. */
  writer: string | undefined;
}

interface ResolvedNames {
  imported: Map<string, string | undefined>;
  required: Map<string, string | undefined>;
}

const SCRIPT = /\.[cm]?[jt]sx?$/;

const SCRIPT_WITHOUT_TYPES = /\.[cm]?js$/;

const REQUIRED_EXTENSIONS = [".js", ".json", ".node", ".ts", ".cts", ".mts"];

const UNUSUAL_PATH = /[?#%\\]|(?:^|\/)\.{0,2}$/;

const NAMELESS_USE = /\*\s*as\b|\bimport\s*\(|\b(?:eval|require)\b|\\u/;

const EXPORTED_FILE = /\bexport\s*\*/;

const WORD = /[\w$]+/g;

const EXPORTED_NAMES = /\bexport\s*\{[^{}]*\}/g;

const leaveRenamed = (list: string) =>
  list
    .split(",")
    .filter((name) => /\sas\s/.test(name))
    .join();

const LOCKING_METHODS = new Set(["freeze", "preventExtensions", "seal"]);

const isComparing = (kind: ts.SyntaxKind) =>
  kind !== ts.SyntaxKind.BarBarToken &&
  kind !== ts.SyntaxKind.QuestionQuestionToken &&
  kind !== ts.SyntaxKind.AmpersandAmpersandToken &&
  kind !== ts.SyntaxKind.EqualsToken;

const listSides = (node: ts.Expression) => {
  if (ts.isConditionalExpression(node)) return [node.whenTrue, node.whenFalse];
  return ts.isBinaryExpression(node) && !isComparing(node.operatorToken.kind)
    ? [node.left, node.right]
    : [];
};

const isHolding = (value: unknown): value is object =>
  (typeof value === "object" && value !== null) || typeof value === "function";

const readMember = (holder: object, key: string): unknown => {
  if (key === "__proto__") return Object.getPrototypeOf(holder);
  for (let owner: object | null = holder; owner !== null; owner = Object.getPrototypeOf(owner)) {
    const found = Object.getOwnPropertyDescriptor(owner, key);
    if (found !== undefined) return found.value;
  }
  return undefined;
};

const findLiteral = (node: ts.Expression): Named | undefined => {
  if (ts.isArrayLiteralExpression(node)) return { value: [], isShared: false };
  if (ts.isObjectLiteralExpression(node)) return { value: {}, isShared: false };
  if (ts.isFunctionLike(node)) return { value: () => undefined, isShared: false };
  if (ts.isRegularExpressionLiteral(node)) return { value: /a/, isShared: false };
  return ts.isStringLiteralLike(node) ? { value: node.text, isShared: false } : undefined;
};

const findLiteralPrototype = (expression: ts.Expression) => {
  const node = skipCasts(expression);
  const only =
    ts.isObjectLiteralExpression(node) && node.properties.length === 1
      ? node.properties[0]
      : undefined;
  if (only === undefined || !ts.isPropertyAssignment(only)) return undefined;
  if (ts.isComputedPropertyName(only.name) || only.name.text !== "__proto__") return undefined;
  const given = findLiteral(skipCasts(only.initializer));
  return isHolding(given?.value) ? given : undefined;
};

const isBlockScoped = (node: ts.Node) =>
  ts.isClassDeclaration(node) ||
  ts.isFunctionDeclaration(node) ||
  (ts.isVariableDeclaration(node) &&
    (ts.getCombinedNodeFlags(node) & ts.NodeFlags.BlockScoped) !== 0);

const getScope = (declaration: ts.Node): ts.Node => {
  if (ts.isFunctionExpression(declaration) || ts.isClassExpression(declaration)) return declaration;
  const isInBlock = isBlockScoped(declaration);
  return (
    ts.findAncestor(
      declaration.parent,
      (outer) =>
        ts.isFunctionLike(outer) ||
        ts.isClassStaticBlockDeclaration(outer) ||
        ts.isCatchClause(outer) ||
        (isInBlock &&
          (ts.isBlock(outer) || ts.isCaseBlock(outer) || ts.isIterationStatement(outer, false))),
    ) ?? declaration.getSourceFile()
  );
};

type Declarations = ReadonlyMap<string, readonly ts.Node[]>;

const findWriter = (write: ts.Node) => {
  const statement = ts.findAncestor(write, (outer) => ts.isSourceFile(outer.parent));
  if (statement === undefined) return undefined;
  if (ts.isFunctionDeclaration(statement)) {
    const isDefault = (ts.getCombinedModifierFlags(statement) & ts.ModifierFlags.Default) !== 0;
    return isDefault ? undefined : statement.name?.text;
  }
  const declared = ts.isVariableStatement(statement)
    ? statement.declarationList.declarations.find(
        (declaration) => declaration.pos <= write.pos && write.end <= declaration.end,
      )
    : undefined;
  const value = declared?.initializer && skipCasts(declared.initializer);
  const isOfFunction =
    value !== undefined && (ts.isArrowFunction(value) || ts.isFunctionExpression(value));
  return isOfFunction && declared !== undefined && ts.isIdentifier(declared.name)
    ? declared.name.text
    : undefined;
};

const listFileWrites = (
  writes: readonly ts.Node[],
  declarations: Declarations,
): readonly FileWrite[] => {
  const scopesOfNames = new Map<string, ReadonlyMap<ts.Node, ts.Node>>();

  const listScopes = (name: string) => {
    const known = scopesOfNames.get(name);
    if (known !== undefined) return known;
    const named = declarations.get(name) ?? [];
    const scopes = new Map(named.map((declaration) => [getScope(declaration), declaration]));
    scopesOfNames.set(name, scopes);
    return scopes;
  };

  const findDeclared = (node: ts.Identifier) => {
    const scopes = listScopes(node.text);
    if (scopes.size === 0) return undefined;
    const scope = ts.findAncestor(node, (outer) => scopes.has(outer));
    return scope && scopes.get(scope);
  };

  const findGiven = (parameter: ts.ParameterDeclaration) => {
    const code = parameter.parent;
    if (!ts.isFunctionExpression(code) && !ts.isArrowFunction(code)) return undefined;
    const callee = getOutermostCast(code);
    return ts.isCallExpression(callee.parent) && callee.parent.expression === callee
      ? callee.parent.arguments[code.parameters.indexOf(parameter)]
      : undefined;
  };

  const listNamed = (expression: ts.Expression, seen: ReadonlySet<ts.Node>): readonly Value[] => {
    const node = skipCasts(expression);
    if (seen.has(node)) return [];
    const inner = new Set([...seen, node]);
    if (ts.isIdentifier(node)) {
      const declaration = findDeclared(node);
      if (declaration === undefined) {
        const isKnown = node.text !== "undefined" && isSharedName(node.text);
        return [isKnown ? { value: readMember(globalThis, node.text), isShared: true } : undefined];
      }
      const given = ts.isParameter(declaration) ? findGiven(declaration) : undefined;
      const source =
        given ?? (ts.isVariableDeclaration(declaration) ? declaration.initializer : undefined);
      return source === undefined ? [undefined] : listNamed(source, inner);
    }
    if (isMemberAccess(node)) {
      const key = getKey(node);
      const given = key === "__proto__" ? findLiteralPrototype(node.expression) : undefined;
      if (given !== undefined) return [given];
      return typeof key === "string"
        ? listNamed(node.expression, inner).map((holder) => holder && findMember(holder, key))
        : [undefined];
    }
    if (ts.isCallExpression(node) && getMethod(node, ["Object", "Reflect"]) === "getPrototypeOf") {
      return node.arguments.length === 1
        ? listNamed(node.arguments[0], inner).map(
            (held) => held && { value: Object.getPrototypeOf(Object(held.value)), isShared: true },
          )
        : [undefined];
    }
    const sides = listSides(node);
    return sides.length > 0 ? sides.flatMap((side) => listNamed(side, inner)) : [findLiteral(node)];
  };

  const findMember = (holder: Named, key: string): Value => {
    const target: unknown = Object(holder.value);
    if (!isHolding(target) || !(key in target)) return undefined;
    if (target === globalThis && !isSharedName(key)) return undefined;
    const isOwn = !holder.isShared && Object.hasOwn(target, key);
    return { value: readMember(target, key), isShared: !isOwn };
  };

  const getMethod = (node: ts.CallExpression, holders: readonly string[]) => {
    const callee = skipCasts(node.expression);
    const holder = ts.isPropertyAccessExpression(callee) && skipCasts(callee.expression);
    return holder !== false &&
      ts.isIdentifier(holder) &&
      holders.includes(holder.text) &&
      findDeclared(holder) === undefined
      ? callee.name.text
      : undefined;
  };

  const getConstant = (node: ts.Expression): Key | undefined => {
    const key = skipCasts(node);
    if (ts.isStringLiteralLike(key) || ts.isNumericLiteral(key)) return key.text;
    const declaration = ts.isIdentifier(key) ? findDeclared(key) : undefined;
    const value =
      declaration !== undefined && ts.isVariableDeclaration(declaration)
        ? declaration.initializer
        : undefined;
    return value !== undefined && ts.isStringLiteralLike(value) ? value.text : undefined;
  };

  const getKey = (node: ts.PropertyAccessExpression | ts.ElementAccessExpression) =>
    ts.isPropertyAccessExpression(node) ? node.name.text : getConstant(node.argumentExpression);

  const listValues = (node: ts.Expression) => listNamed(node, new Set());

  const isEveryShared = (node: ts.Expression, isMatching: (value: unknown) => boolean) => {
    const held = listValues(node);
    return held.length > 0 && held.every((found) => found?.isShared && isMatching(found.value));
  };

  const isPresent = (expression: ts.Expression): boolean => {
    const node = skipCasts(expression);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword) {
      const key = getConstant(node.left);
      return key !== undefined && isEveryShared(node.right, (value) => key in Object(value));
    }
    return isEveryShared(node, () => true);
  };

  const isNamingMissing = (node: ts.Expression) => {
    const value = skipCasts(node);
    return (
      ts.isVoidExpression(value) ||
      value.kind === ts.SyntaxKind.NullKeyword ||
      (ts.isIdentifier(value) && value.text === "undefined") ||
      (ts.isStringLiteralLike(value) && value.text === "undefined")
    );
  };

  const isNeverTrue = (expression: ts.Expression): boolean => {
    const node = skipCasts(expression);
    if (ts.isPrefixUnaryExpression(node)) {
      return node.operator === ts.SyntaxKind.ExclamationToken && isPresent(node.operand);
    }
    if (!ts.isBinaryExpression(node)) return false;
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) {
      return isNeverTrue(node.left) || isNeverTrue(node.right);
    }
    if (operator === ts.SyntaxKind.BarBarToken) {
      return isNeverTrue(node.left) && isNeverTrue(node.right);
    }
    const sides = [node.left, node.right].map(skipCasts);
    const isNegated =
      operator === ts.SyntaxKind.ExclamationEqualsToken ||
      operator === ts.SyntaxKind.ExclamationEqualsEqualsToken;
    const isEqual =
      operator === ts.SyntaxKind.EqualsEqualsToken ||
      operator === ts.SyntaxKind.EqualsEqualsEqualsToken;
    return sides.some((side, index) => {
      const other = sides[1 - index];
      if (isEqual && isNamingMissing(other)) {
        return isPresent(ts.isTypeOfExpression(side) ? side.expression : side);
      }
      return (
        isNegated &&
        ts.isTypeOfExpression(side) &&
        ts.isStringLiteralLike(other) &&
        isEveryShared(side.expression, (value) => typeof value === other.text)
      );
    });
  };

  const isNeverRun = (node: ts.Node): boolean => {
    let current = node;
    for (;;) {
      const outer = current.parent;
      if (outer === undefined || ts.isFunctionLike(outer) || ts.isSourceFile(outer)) return false;
      if (
        ts.isIfStatement(outer) &&
        outer.thenStatement === current &&
        isNeverTrue(outer.expression)
      ) {
        return true;
      }
      if (ts.isBinaryExpression(outer) && outer.right === current) {
        const operator = outer.operatorToken.kind;
        const isFallback =
          operator === ts.SyntaxKind.BarBarToken ||
          operator === ts.SyntaxKind.QuestionQuestionToken;
        if (isFallback && isPresent(outer.left)) return true;
        if (operator === ts.SyntaxKind.AmpersandAmpersandToken && isNeverTrue(outer.left)) {
          return true;
        }
      }
      current = outer;
    }
  };

  const isKeeping = (target: ts.Expression) => {
    const write = target.parent;
    if (!ts.isBinaryExpression(write) || write.left !== target || !isPresent(target)) return false;
    const operator = write.operatorToken.kind;
    const value = skipCasts(write.right);
    return (
      operator === ts.SyntaxKind.BarBarEqualsToken ||
      operator === ts.SyntaxKind.QuestionQuestionEqualsToken ||
      (operator === ts.SyntaxKind.EqualsToken &&
        ts.isBinaryExpression(value) &&
        !isComparing(value.operatorToken.kind) &&
        value.operatorToken.kind !== ts.SyntaxKind.AmpersandAmpersandToken &&
        value.left.getText() === target.getText())
    );
  };

  const listKeys = (node: ts.Expression | undefined): readonly Key[] => {
    const value = node && skipCasts(node);
    return value !== undefined && ts.isObjectLiteralExpression(value)
      ? value.properties.map((property) =>
          property.name === undefined || ts.isComputedPropertyName(property.name)
            ? ANY_KEY
            : property.name.text,
        )
      : [ANY_KEY];
  };

  const listWritten = (holder: ts.Expression, keys: readonly Key[]): readonly Key[] => {
    const held = listValues(holder).flatMap((found) =>
      found?.isShared && isHolding(found.value) ? [found.value] : [],
    );
    if (held.length === 0) return [];
    const isWhole = held.every((value) => value === globalThis);
    return keys.flatMap((key) => {
      if (isWhole && (typeof key !== "string" || !(key in globalThis))) return [];
      return key === "__proto__" ? [ANY_KEY] : [key];
    });
  };

  const listCallWrites = (node: ts.CallExpression): readonly Key[] => {
    const method = getMethod(node, ["Object", "Reflect"]) ?? "";
    const target = node.arguments[0];
    if (target === undefined) return [];
    if (["defineProperty", "deleteProperty", "set"].includes(method)) {
      const key = node.arguments[1];
      return listWritten(target, [(key && getConstant(key)) ?? ANY_KEY]);
    }
    if (method === "assign") {
      return node.arguments.slice(1).flatMap((source) => listWritten(target, listKeys(source)));
    }
    if (method === "defineProperties") return listWritten(target, listKeys(node.arguments[1]));
    return method === "setPrototypeOf" || LOCKING_METHODS.has(method)
      ? listWritten(target, [ANY_KEY])
      : [];
  };

  const listNodeWrites = (node: ts.Node): readonly Key[] => {
    if (ts.isCallExpression(node)) return listCallWrites(node);
    if (!ts.isIdentifier(node) && !isMemberAccess(node)) return [];
    const isWritten = isInTarget(node) || ts.isDeleteExpression(getOutermostCast(node).parent);
    if (!isWritten || isKeeping(node)) return [];
    if (isMemberAccess(node)) return listWritten(node.expression, [getKey(node) ?? ANY_KEY]);
    return findDeclared(node) === undefined && isSharedName(node.text) ? [node.text] : [];
  };

  return writes.flatMap((node) => {
    const keys = isNeverRun(node) ? [] : listNodeWrites(node);
    return keys.length === 0 ? [] : [{ keys, writer: findWriter(node) }];
  });
};

const WRITING_METHODS = new Set([
  ...LOCKING_METHODS,
  "assign",
  "defineProperties",
  "defineProperty",
  "deleteProperty",
  "set",
  "setPrototypeOf",
]);

const NAMING_KINDS: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.VariableDeclaration,
  ts.SyntaxKind.Parameter,
  ts.SyntaxKind.BindingElement,
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ClassDeclaration,
  ts.SyntaxKind.ClassExpression,
  ts.SyntaxKind.ImportClause,
  ts.SyntaxKind.ImportSpecifier,
  ts.SyntaxKind.NamespaceImport,
]);

const isNaming = (node: ts.Node): node is ts.NamedDeclaration => NAMING_KINDS.has(node.kind);

type Origin = "fresh" | "other" | "shared";

const listTargets = (target: ts.Node): readonly ts.Expression[] => {
  if (ts.isIdentifier(target) || isMemberAccess(target)) return [target];
  const found: ts.Expression[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isIdentifier(node) || isMemberAccess(node)) && isInTarget(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(target);
  return found;
};

const findWriting = (file: ts.SourceFile) => {
  const holders = new Map<ts.Node, ts.Expression>();
  const sources = new Map<string, ts.Expression[]>();
  const declarations = new Map<string, ts.Node[]>();

  const addSource = (name: ts.Node, source: ts.Expression | undefined) => {
    if (source === undefined || !ts.isIdentifier(name)) return;
    const known = sources.get(name.text);
    if (known === undefined) sources.set(name.text, [source]);
    else known.push(source);
  };

  const visit = (node: ts.Node) => {
    if (isNaming(node) && node.name !== undefined && ts.isIdentifier(node.name)) {
      const known = declarations.get(node.name.text);
      if (known === undefined) declarations.set(node.name.text, [node]);
      else known.push(node);
    }
    if (ts.isVariableDeclaration(node)) addSource(node.name, node.initializer);
    if (ts.isCallExpression(node)) {
      const callee = skipCasts(node.expression);
      if (ts.isFunctionExpression(callee) || ts.isArrowFunction(callee)) {
        for (const [index, parameter] of callee.parameters.entries()) {
          addSource(parameter.name, node.arguments[index]);
        }
      }
      const isWriter =
        ts.isPropertyAccessExpression(callee) &&
        WRITING_METHODS.has(callee.name.text) &&
        node.arguments.length > 0;
      if (isWriter) holders.set(node, node.arguments[0]);
    }
    const isLoop = ts.isForOfStatement(node) || ts.isForInStatement(node);
    const target = isLoop ? node.initializer : getWrittenTarget(node);
    for (const written of target === undefined ? [] : listTargets(target)) {
      if (isMemberAccess(written)) holders.set(written, written.expression);
      else if (ts.isIdentifier(written) && isSharedName(written.text)) {
        holders.set(written, written);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  const origins = new Map<string, Origin>();
  const getOrigin = (expression: ts.Expression): Origin => {
    const node = skipCasts(expression);
    if (isMemberAccess(node)) return getOrigin(node.expression) === "other" ? "other" : "shared";
    if (ts.isIdentifier(node)) {
      return isSharedName(node.text) ? "shared" : (origins.get(node.text) ?? "other");
    }
    const sides = listSides(node).map(getOrigin);
    if (sides.length > 0) {
      return sides.includes("shared") ? "shared" : sides.includes("fresh") ? "fresh" : "other";
    }
    if (ts.isCallExpression(node)) {
      const callee = skipCasts(node.expression);
      const isFinding =
        ts.isPropertyAccessExpression(callee) && callee.name.text === "getPrototypeOf";
      return isFinding ? "shared" : "other";
    }
    return findLiteral(node) === undefined ? "other" : "fresh";
  };
  let hasChanged = true;
  while (hasChanged) {
    hasChanged = false;
    for (const [name, held] of sources) {
      for (const source of held) {
        const known = origins.get(name);
        if (known === "shared") break;
        const origin = getOrigin(source);
        if (origin === "other" || origin === known) continue;
        origins.set(name, origin);
        hasChanged = true;
      }
    }
  }

  const writes = [...holders].flatMap((held) => (getOrigin(held[1]) === "shared" ? [held[0]] : []));
  return { writes, declarations };
};

const SPECIFIER = new RegExp(
  String.raw`\b(?:(?:from|import)${SPACE}(?=["'])|(?:import|require)${SPACE}(?:\?\.${SPACE})?\(${SPACE})(["'\x60])(?!\s|\$\{)([^"'\x60\n]+)\1`,
  "g",
);

const RELATIVE_PATH = /(["'`])(\.{1,2}\/[^"'`\n]+)\1/g;

export interface PackageSearch {
  /** Searches the text of each new file of a package, and of the packages that it loads, with undefined for a file that may write every key. A file may write each key that `listWrites` lists for it. */
  listPossible: (specifier: ts.StringLiteralLike) => readonly (PossibleWrites | undefined)[];
  listWrites: (specifier: ts.StringLiteralLike) => Iterable<Key>;
}

/** Creates a search for the members of JavaScript's own objects that a package's code, and the packages that it loads, write by name. */
export const createPackageSearch = (
  entry: string,
  system: ProgramSystem,
  parse: FileParser,
  listProgramPaths: () => readonly string[],
): PackageSearch => {
  const resolveModule = createModuleResolver(entry, system);
  const files = new Map<string, PackageFile>();
  const folders = new Map<string, ResolvedNames>();
  const searched = new Set<string>();

  const findPath = (specifier: ts.StringLiteralLike, options: { isRequire: boolean }) => {
    const path = isNodeModule(specifier.text)
      ? undefined
      : resolveModule(specifier, options.isRequire).file;
    return path !== undefined && SCRIPT.test(path) ? path : undefined;
  };

  const findFolder = (from: string) => {
    let folder = getParentDirectory(from);
    while (
      !isRootDirectory(folder) &&
      !system.fileExists(`${folder}/package.json`) &&
      !system.directoryExists(`${folder}/node_modules`)
    ) {
      folder = getParentDirectory(folder);
    }
    return folder;
  };

  const findNamed = (from: string, text: string, isRequire: boolean) => {
    const folder = findFolder(from);
    const resolved = folders.get(folder) ?? { imported: new Map(), required: new Map() };
    folders.set(folder, resolved);
    const names = isRequire ? resolved.required : resolved.imported;
    if (!names.has(text))
      names.set(text, findPath(createRequireLiteral(from, text), { isRequire }));
    return names.get(text);
  };

  const findRequired = (path: string) => {
    const candidates = [path, ...REQUIRED_EXTENSIONS.map((extension) => path + extension)];
    const isPackage = system.fileExists(`${path}/package.json`);
    const inFolder = REQUIRED_EXTENSIONS.map((extension) => `${path}/index${extension}`);
    return [...candidates, ...(isPackage ? [] : inFolder)].find((file) => system.fileExists(file));
  };

  const findLoaded = (from: string, text: string, options: { isRequire: boolean }) => {
    if (isNodeModule(text)) return undefined;
    if (!text.startsWith(".") && !text.startsWith("/"))
      return findNamed(from, text, options.isRequire);
    const named = joinPath(getParentDirectory(from), text);
    if (SCRIPT.test(text) && (files.has(named) || system.fileExists(named))) return named;
    const isInPackage = SCRIPT_WITHOUT_TYPES.test(from) && from.includes("/node_modules/");
    if (isInPackage && !UNUSUAL_PATH.test(text)) {
      const found = findRequired(named);
      if (found !== undefined) return SCRIPT.test(found) ? found : undefined;
      if (!system.directoryExists(named)) return undefined;
    }
    return findPath(createRequireLiteral(from, text), options);
  };

  const listLoaded = (path: string, text: string) => {
    const named = new Set<string>();
    const loaded = new Set<string | undefined>();
    for (const match of text.matchAll(SPECIFIER)) {
      named.add(match[2]);
      const isRequire = match[0].startsWith("require");
      loaded.add(findLoaded(path, match[2], { isRequire }));
    }
    for (const match of text.matchAll(RELATIVE_PATH)) {
      if (!named.has(match[2])) loaded.add(findLoaded(path, match[2], { isRequire: true }));
    }
    return [...loaded].filter((found) => found !== undefined);
  };

  const readFile = (path: string): PackageFile => {
    const known = files.get(path);
    if (known !== undefined) return known;
    const text = system.readFile(path) ?? "";
    const found = {
      text: isNamingBuiltin(text) ? text : undefined,
      loaded: listLoaded(path, text),
      written: undefined,
    };
    files.set(path, found);
    return found;
  };

  const findWritten = (path: string, file: PackageFile) => {
    if (file.text === undefined) return [];
    const code = findWriting(parse(path, file.text));
    return listFileWrites(code.writes, code.declarations);
  };

  const listPaths = (first: readonly string[]) => {
    const paths = new Set(first);
    for (const path of paths) {
      for (const loaded of readFile(path).loaded) paths.add(loaded);
    }
    return paths;
  };

  let namedCounts: ReadonlyMap<string, number> | undefined;

  const countNames = (): ReadonlyMap<string, number> | undefined => {
    const program = new Set(listProgramPaths());
    const counts = new Map<string, number>();
    for (const path of listPaths([...program])) {
      const text = system.readFile(path) ?? "";
      if (NAMELESS_USE.test(text) || (program.has(path) && EXPORTED_FILE.test(text))) {
        return undefined;
      }
      const code = program.has(path) ? text : text.replace(EXPORTED_NAMES, leaveRenamed);
      for (const word of code.match(WORD) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1);
    }
    return counts;
  };

  const isNamed = (writer: string | undefined) => {
    if (writer === undefined) return true;
    namedCounts ??= countNames() ?? new Map();
    return namedCounts.get(writer) !== 1;
  };

  return {
    listPossible: (specifier) => {
      if (isNodeModule(specifier.text)) return [undefined];
      const first = findPath(specifier, { isRequire: false });
      if (first === undefined || searched.has(first)) return [];
      return [...listPaths([first])].flatMap((path) => {
        if (searched.has(path)) return [];
        searched.add(path);
        const text = readFile(path).text;
        if (text === undefined) return [];
        return [SCRIPT_WITHOUT_TYPES.test(path) ? findPossibleWrites(text) : undefined];
      });
    },
    listWrites: (specifier) => {
      if (isNodeModule(specifier.text)) return [ANY_KEY];
      const first = findPath(specifier, { isRequire: false });
      const keys = new Set<Key>();
      for (const path of first === undefined ? [] : listPaths([first])) {
        const file = readFile(path);
        file.written ??= findWritten(path, file);
        for (const write of file.written) {
          if (isNamed(write.writer)) for (const key of write.keys) keys.add(key);
        }
      }
      return keys;
    },
  };
};
