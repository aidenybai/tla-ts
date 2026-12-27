import ts from "@typescript/typescript6";
import {
  flushShakeDiskCache,
  loadCachedFileShake,
  loadCachedSccPurity,
  saveCachedFileShake,
  saveCachedSccPurity,
  type SerializedFileShake,
} from "./module-unit";
import type { ProgramFile } from "./specialize";

const SK = ts.SyntaxKind;

interface NamedImportItem {
  readonly local: string;
  readonly imported: string;
  readonly node?: ts.ImportSpecifier;
}

interface ImportDeclInfo {
  readonly stmtIdx: number;
  readonly specifier: string;
  readonly isBare: boolean;
  readonly defaultLocal: string | undefined;
  readonly nsLocal: string | undefined;
  readonly named: readonly NamedImportItem[];
}

interface NamedExportItem {
  readonly exportName: string;
  readonly localOrImportName: string;
  readonly node?: ts.ExportSpecifier;
}

interface ExportDeclInfo {
  readonly stmtIdx: number;
  readonly specifier: string | undefined;
  readonly isStar: boolean;
  readonly nsExportName: string | undefined;
  readonly named: readonly NamedExportItem[];
}

interface ImportBinding {
  readonly specifier: string;
  readonly importedName: string; // "*" for namespace, "default" for default, else export name
  readonly stmtIdx: number;
}

interface LocalExportEntry {
  readonly stmtIdx: number;
  readonly localName: string | undefined;
}

interface ReExportEntry {
  readonly specifier: string;
  readonly importedName: string;
  readonly stmtIdx: number;
}

type TopLevelBinding =
  | {
      readonly kind: "function";
      readonly node: ts.FunctionLikeDeclaration;
      readonly stmtIdx: number;
    }
  | { readonly kind: "class"; readonly node: ts.ClassDeclaration; readonly stmtIdx: number }
  | {
      readonly kind: "var";
      readonly init: ts.Expression | undefined;
      readonly isConst: boolean;
      readonly stmtIdx: number;
      readonly isReassigned: boolean;
    };

interface FileShakeAst {
  readonly stmtCount: number;
  readonly isSummaryOnly: boolean;
  readonly hasGlobalPropWrites: boolean;
  readonly globalPropWriteKeyNames: readonly string[];
  readonly safeConstExports: ReadonlySet<string>;
  readonly hasBailout: boolean;
  readonly mutatesBuiltins: boolean;
  readonly globalPropWriteKeys: readonly ts.Expression[];
  readonly hasTopLevelAwait: boolean;
  readonly imports: ReadonlyMap<string, ImportBinding>;
  readonly importDecls: readonly ImportDeclInfo[];
  readonly importDeclByStmt: ReadonlyMap<number, ImportDeclInfo>;
  readonly exportDecls: readonly ExportDeclInfo[];
  readonly exportDeclByStmt: ReadonlyMap<number, ExportDeclInfo>;
  readonly localExports: ReadonlyMap<string, LocalExportEntry>;
  readonly reExports: ReadonlyMap<string, ReExportEntry>;
  readonly starExports: readonly { readonly specifier: string; readonly stmtIdx: number }[];
  readonly declToStmts: ReadonlyMap<string, readonly number[]>;
  readonly hoistedFnNames: ReadonlySet<string>;
  readonly bindings: ReadonlyMap<string, TopLevelBinding>;
  readonly stmtDeclNames: readonly (readonly string[])[];
  readonly stmtOwnerAttach: readonly (string | undefined)[];
  readonly stmtRefs: readonly (readonly string[])[];
  readonly stmtNsProps: readonly (readonly (readonly [string, string])[])[];
  readonly stmtNsEscaped: readonly (readonly string[])[];
  readonly allStaticSpecifiers: readonly string[];
}

const EMPTY_HOISTED = new Set<string>();
const EMPTY_BINDINGS = new Map<string, TopLevelBinding>();
const EMPTY_GLOBAL_KEYS: readonly ts.Expression[] = [];
const EMPTY_STRINGS: readonly string[] = [];
const EMPTY_STRING_SET: ReadonlySet<string> = new Set<string>();
const hydratedSummaryCache = new WeakMap<SerializedFileShake, FileShakeAst>();

interface LibShakeEntry {
  readonly rawTextHash: string;
  readonly allExports: boolean;
  readonly exports: ReadonlySet<string>;
}

interface LibShakeSnapshot {
  readonly files: ReadonlyMap<string, LibShakeEntry>;
  readonly totalExports: number;
}

const MAX_LIB_SHAKE_CACHE = 12;
const libShakeCache: LibShakeSnapshot[] = [];

const serializeFileShakeAst = (ast: FileShakeAst): SerializedFileShake => ({
  stmtCount: ast.stmtCount,
  hasBailout: ast.hasBailout,
  mutatesBuiltins: ast.mutatesBuiltins,
  hasGlobalPropWrites: ast.hasGlobalPropWrites,
  ...(ast.globalPropWriteKeyNames.length > 0
    ? { globalPropWriteKeyNames: ast.globalPropWriteKeyNames }
    : {}),
  ...(ast.safeConstExports.size > 0 ? { safeConstExports: [...ast.safeConstExports] } : {}),
  hasTopLevelAwait: ast.hasTopLevelAwait,
  imports: [...ast.imports.entries()].map(([k, v]) => [k, v.specifier, v.importedName, v.stmtIdx]),
  importDecls: ast.importDecls.map((d) => ({
    stmtIdx: d.stmtIdx,
    specifier: d.specifier,
    isBare: d.isBare,
    ...(d.defaultLocal !== undefined ? { defaultLocal: d.defaultLocal } : {}),
    ...(d.nsLocal !== undefined ? { nsLocal: d.nsLocal } : {}),
    named: d.named.map((n) => [n.local, n.imported]),
  })),
  exportDecls: ast.exportDecls.map((d) => ({
    stmtIdx: d.stmtIdx,
    ...(d.specifier !== undefined ? { specifier: d.specifier } : {}),
    isStar: d.isStar,
    ...(d.nsExportName !== undefined ? { nsExportName: d.nsExportName } : {}),
    named: d.named.map((n) => [n.exportName, n.localOrImportName]),
  })),
  localExports: [...ast.localExports.entries()].map(([k, v]) => [
    k,
    v.stmtIdx,
    v.localName ?? null,
  ]),
  reExports: [...ast.reExports.entries()].map(([k, v]) => [
    k,
    v.specifier,
    v.importedName,
    v.stmtIdx,
  ]),
  starExports: ast.starExports.map((s) => [s.specifier, s.stmtIdx]),
  declToStmts: [...ast.declToStmts.entries()],
  stmtDeclNames: ast.stmtDeclNames,
  stmtOwnerAttach: ast.stmtOwnerAttach.map((v) => v ?? null),
  stmtRefs: ast.stmtRefs,
  stmtNsProps: ast.stmtNsProps,
  stmtNsEscaped: ast.stmtNsEscaped,
  allStaticSpecifiers: ast.allStaticSpecifiers,
});

const hydrateFileShakeAst = (s: SerializedFileShake): FileShakeAst => {
  const existing = hydratedSummaryCache.get(s);
  if (existing !== undefined) return existing;
  const imports = new Map<string, ImportBinding>();
  for (let i = 0; i < s.imports.length; i++) {
    const [k, specifier, importedName, stmtIdx] = s.imports[i];
    imports.set(k, { specifier, importedName, stmtIdx });
  }
  const importDecls: ImportDeclInfo[] = new Array(s.importDecls.length);
  const importDeclByStmt = new Map<number, ImportDeclInfo>();
  for (let i = 0; i < s.importDecls.length; i++) {
    const d = s.importDecls[i];
    const info: ImportDeclInfo = {
      stmtIdx: d.stmtIdx,
      specifier: d.specifier,
      isBare: d.isBare,
      defaultLocal: d.defaultLocal,
      nsLocal: d.nsLocal,
      named: d.named.map(([local, imported]) => ({ local, imported })),
    };
    importDecls[i] = info;
    importDeclByStmt.set(d.stmtIdx, info);
  }
  const exportDecls: ExportDeclInfo[] = new Array(s.exportDecls.length);
  const exportDeclByStmt = new Map<number, ExportDeclInfo>();
  for (let i = 0; i < s.exportDecls.length; i++) {
    const d = s.exportDecls[i];
    const info: ExportDeclInfo = {
      stmtIdx: d.stmtIdx,
      specifier: d.specifier,
      isStar: d.isStar,
      nsExportName: d.nsExportName,
      named: d.named.map(([exportName, localOrImportName]) => ({ exportName, localOrImportName })),
    };
    exportDecls[i] = info;
    exportDeclByStmt.set(d.stmtIdx, info);
  }
  const localExports = new Map<string, LocalExportEntry>();
  for (let i = 0; i < s.localExports.length; i++) {
    const [k, stmtIdx, localName] = s.localExports[i];
    localExports.set(k, { stmtIdx, localName: localName ?? undefined });
  }
  const reExports = new Map<string, ReExportEntry>();
  for (let i = 0; i < s.reExports.length; i++) {
    const [k, specifier, importedName, stmtIdx] = s.reExports[i];
    reExports.set(k, { specifier, importedName, stmtIdx });
  }
  const starExports = s.starExports.map(([specifier, stmtIdx]) => ({ specifier, stmtIdx }));
  const declToStmts = new Map<string, readonly number[]>(s.declToStmts);
  const stmtOwnerAttach = s.stmtOwnerAttach.map((v) => v ?? undefined);
  const ast: FileShakeAst = {
    stmtCount: s.stmtCount,
    isSummaryOnly: true,
    hasGlobalPropWrites: s.hasGlobalPropWrites,
    globalPropWriteKeyNames: s.globalPropWriteKeyNames ?? EMPTY_STRINGS,
    safeConstExports:
      s.safeConstExports !== undefined && s.safeConstExports.length > 0
        ? new Set(s.safeConstExports)
        : EMPTY_STRING_SET,
    hasBailout: s.hasBailout,
    mutatesBuiltins: s.mutatesBuiltins,
    globalPropWriteKeys: EMPTY_GLOBAL_KEYS,
    hasTopLevelAwait: s.hasTopLevelAwait,
    imports,
    importDecls,
    importDeclByStmt,
    exportDecls,
    exportDeclByStmt,
    localExports,
    reExports,
    starExports,
    declToStmts,
    hoistedFnNames: EMPTY_HOISTED,
    bindings: EMPTY_BINDINGS,
    stmtDeclNames: s.stmtDeclNames,
    stmtOwnerAttach,
    stmtRefs: s.stmtRefs,
    stmtNsProps: s.stmtNsProps,
    stmtNsEscaped: s.stmtNsEscaped,
    allStaticSpecifiers: s.allStaticSpecifiers,
  };
  hydratedSummaryCache.set(s, ast);
  return ast;
};

const KNOWN_PURE_GLOBALS = new Set([
  "undefined",
  "NaN",
  "Infinity",
  "Object",
  "Array",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Symbol",
  "BigInt",
  "Number",
  "String",
  "Boolean",
  "Math",
  "Date",
  "RegExp",
  "Promise",
  "Error",
  "TypeError",
  "RangeError",
  "SyntaxError",
  "ReferenceError",
  "URIError",
  "EvalError",
  "AggregateError",
  "Function",
  "Reflect",
  "Proxy",
  "JSON",
  "ArrayBuffer",
  "SharedArrayBuffer",
  "DataView",
  "Int8Array",
  "Uint8Array",
  "Uint8ClampedArray",
  "Int16Array",
  "Uint16Array",
  "Int32Array",
  "Uint32Array",
  "Float32Array",
  "Float64Array",
  "BigInt64Array",
  "BigUint64Array",
  "URL",
  "URLSearchParams",
  "TextEncoder",
  "TextDecoder",
  "AbortController",
  "AbortSignal",
  "EventTarget",
  "Event",
  "CustomEvent",
  "Headers",
  "Request",
  "Response",
  "ReadableStream",
  "WritableStream",
  "TransformStream",
  "MessageChannel",
  "StructuredClone",
  "globalThis",
  "console",
  "queueMicrotask",
  "setTimeout",
  "clearTimeout",
  "setInterval",
  "clearInterval",
  "encodeURI",
  "decodeURI",
  "encodeURIComponent",
  "decodeURIComponent",
  "isNaN",
  "isFinite",
  "parseInt",
  "parseFloat",
]);

const WATCHED_BUILTINS = new Set([
  "globalThis",
  "window",
  "self",
  "Object",
  "Array",
  "Map",
  "Set",
  "WeakMap",
  "WeakSet",
  "Symbol",
  "BigInt",
  "Number",
  "String",
  "Boolean",
  "Math",
  "Date",
  "RegExp",
  "Promise",
  "Function",
  "Reflect",
  "Proxy",
  "JSON",
]);

const WELL_KNOWN_SYMBOLS = new Set([
  "asyncIterator",
  "hasInstance",
  "isConcatSpreadable",
  "iterator",
  "match",
  "matchAll",
  "replace",
  "search",
  "species",
  "split",
  "toPrimitive",
  "toStringTag",
  "unscopables",
  "dispose",
  "asyncDispose",
]);

const PURE_ZERO_ARG_CTORS = new Set(["Map", "Set", "WeakMap", "WeakSet", "Object", "Array"]);

const fileAstCache = new WeakMap<ts.SourceFile, FileShakeAst>();
const sourceFileIds = new WeakMap<ts.SourceFile, number>();
let nextSourceFileId = 1;
const getSourceFileId = (sf: ts.SourceFile): number => {
  let id = sourceFileIds.get(sf);
  if (id === undefined) {
    id = nextSourceFileId++;
    sourceFileIds.set(sf, id);
  }
  return id;
};

interface CachedSccPurity {
  readonly stmtIsPure: readonly Uint8Array[];
  readonly hasOwnImpure: Uint8Array;
}
const MAX_SCC_PURITY_CACHE = 2048;
const sccPurityCache = new Map<string, CachedSccPurity>();

const unwrapExpr = (node: ts.Expression): ts.Expression => {
  let cur = node;
  while (true) {
    if (ts.isParenthesizedExpression(cur)) cur = cur.expression;
    else if (
      ts.isAsExpression(cur) ||
      ts.isTypeAssertionExpression(cur) ||
      ts.isSatisfiesExpression(cur)
    ) {
      cur = cur.expression;
    } else if (ts.isNonNullExpression(cur)) cur = cur.expression;
    else return cur;
  }
};

const hasExportMod = (node: ts.Node): boolean => {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  if (mods === undefined) return false;
  for (let i = 0; i < mods.length; i++) {
    if (mods[i].kind === SK.ExportKeyword) return true;
  }
  return false;
};

const hasDefaultMod = (node: ts.Node): boolean => {
  if (!ts.canHaveModifiers(node)) return false;
  const mods = ts.getModifiers(node);
  if (mods === undefined) return false;
  for (let i = 0; i < mods.length; i++) {
    if (mods[i].kind === SK.DefaultKeyword) return true;
  }
  return false;
};

const collectBindingNames = (name: ts.BindingName, out: string[]): void => {
  if (ts.isIdentifier(name)) {
    out.push(name.text);
    return;
  }
  for (let i = 0; i < name.elements.length; i++) {
    const el = name.elements[i];
    if (ts.isOmittedExpression(el)) continue;
    collectBindingNames(el.name, out);
  }
};

const getRootIdentifierName = (expr: ts.Expression): string | undefined => {
  let cur = unwrapExpr(expr);
  while (ts.isPropertyAccessExpression(cur) || ts.isElementAccessExpression(cur)) {
    cur = unwrapExpr(cur.expression);
  }
  return ts.isIdentifier(cur) ? cur.text : undefined;
};

const isAssignmentOperator = (kind: ts.SyntaxKind): boolean =>
  kind >= SK.FirstAssignment && kind <= SK.LastAssignment;

const detectOwnerAttachment = (
  stmt: ts.Statement,
  declToStmts: ReadonlyMap<string, readonly number[]>,
): string | undefined => {
  if (!ts.isExpressionStatement(stmt)) return undefined;
  const expr = unwrapExpr(stmt.expression);
  // Pattern 1: LocalName.prototype = expr
  if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === SK.EqualsToken) {
    const lhs = unwrapExpr(expr.left);
    if (
      ts.isPropertyAccessExpression(lhs) &&
      lhs.name.text === "prototype" &&
      ts.isIdentifier(lhs.expression) &&
      declToStmts.has(lhs.expression.text)
    ) {
      return lhs.expression.text;
    }
  }
  // Pattern 2: Object.defineProperty(LocalName, ...) / Object.defineProperties(LocalName, ...) / Object.setPrototypeOf(LocalName, ...)
  if (ts.isCallExpression(expr) && expr.arguments.length >= 2) {
    const callee = unwrapExpr(expr.expression);
    if (
      ts.isPropertyAccessExpression(callee) &&
      ts.isIdentifier(callee.expression) &&
      callee.expression.text === "Object" &&
      (callee.name.text === "defineProperty" ||
        callee.name.text === "defineProperties" ||
        callee.name.text === "setPrototypeOf")
    ) {
      const target = unwrapExpr(expr.arguments[0]);
      if (ts.isIdentifier(target) && declToStmts.has(target.text)) {
        return target.text;
      }
    }
  }
  return undefined;
};

const analyzeSourceFile = (sf: ts.SourceFile): FileShakeAst => {
  const cached = fileAstCache.get(sf);
  if (cached !== undefined) return cached;

  const stmts = sf.statements;
  const imports = new Map<string, ImportBinding>();
  const importDecls: ImportDeclInfo[] = [];
  const importDeclByStmt = new Map<number, ImportDeclInfo>();
  const exportDecls: ExportDeclInfo[] = [];
  const exportDeclByStmt = new Map<number, ExportDeclInfo>();
  const localExports = new Map<string, LocalExportEntry>();
  const reExports = new Map<string, ReExportEntry>();
  const starExports: { specifier: string; stmtIdx: number }[] = [];
  const declToStmts = new Map<string, number[]>();
  const hoistedFnNames = new Set<string>();
  const bindings = new Map<string, TopLevelBinding>();
  const stmtDeclNames: string[][] = new Array(stmts.length);
  const allStaticSpecifiersSet = new Set<string>();

  let hasBailout = false;
  let mutatesBuiltins = false;
  const globalPropWriteKeys: ts.Expression[] = [];
  let hasTopLevelAwait = false;

  const addDecl = (name: string, stmtIdx: number) => {
    let list = declToStmts.get(name);
    if (list === undefined) {
      list = [stmtIdx];
      declToStmts.set(name, list);
    } else if (list[list.length - 1] !== stmtIdx) {
      list.push(stmtIdx);
    }
  };

  // Pass 1: Collect imports, exports, and top-level declarations.
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    const declNames: string[] = [];
    stmtDeclNames[i] = declNames;

    if (ts.isImportDeclaration(s)) {
      if (s.importClause?.isTypeOnly === true) continue;
      if (!ts.isStringLiteral(s.moduleSpecifier)) {
        hasBailout = true;
        continue;
      }
      if (s.importClause?.phaseModifier !== undefined) {
        hasBailout = true;
        continue;
      }
      const spec = s.moduleSpecifier.text;
      allStaticSpecifiersSet.add(spec);
      const clause = s.importClause;
      let defaultLocal: string | undefined;
      let nsLocal: string | undefined;
      const named: NamedImportItem[] = [];
      if (clause?.name !== undefined) {
        defaultLocal = clause.name.text;
        imports.set(defaultLocal, { specifier: spec, importedName: "default", stmtIdx: i });
      }
      const nb = clause?.namedBindings;
      if (nb !== undefined) {
        if (ts.isNamespaceImport(nb)) {
          nsLocal = nb.name.text;
          imports.set(nsLocal, { specifier: spec, importedName: "*", stmtIdx: i });
        } else if (ts.isNamedImports(nb)) {
          for (let j = 0; j < nb.elements.length; j++) {
            const el = nb.elements[j];
            if (el.isTypeOnly) continue;
            const local = el.name.text;
            const imported = (el.propertyName ?? el.name).text;
            named.push({ local, imported, node: el });
            imports.set(local, { specifier: spec, importedName: imported, stmtIdx: i });
          }
        }
      }
      const isBare = defaultLocal === undefined && nsLocal === undefined && named.length === 0;
      const info: ImportDeclInfo = {
        stmtIdx: i,
        specifier: spec,
        isBare,
        defaultLocal,
        nsLocal,
        named,
      };
      importDecls.push(info);
      importDeclByStmt.set(i, info);
      continue;
    }

    if (ts.isExportDeclaration(s)) {
      if (s.isTypeOnly) continue;
      let spec: string | undefined;
      if (s.moduleSpecifier !== undefined) {
        if (!ts.isStringLiteral(s.moduleSpecifier)) {
          hasBailout = true;
          continue;
        }
        spec = s.moduleSpecifier.text;
        allStaticSpecifiersSet.add(spec);
      }
      const clause = s.exportClause;
      if (clause === undefined) {
        if (spec !== undefined) {
          starExports.push({ specifier: spec, stmtIdx: i });
          const info: ExportDeclInfo = {
            stmtIdx: i,
            specifier: spec,
            isStar: true,
            nsExportName: undefined,
            named: [],
          };
          exportDecls.push(info);
          exportDeclByStmt.set(i, info);
        }
      } else if (ts.isNamespaceExport(clause)) {
        if (spec !== undefined) {
          const expName = clause.name.text;
          reExports.set(expName, { specifier: spec, importedName: "*", stmtIdx: i });
          const info: ExportDeclInfo = {
            stmtIdx: i,
            specifier: spec,
            isStar: false,
            nsExportName: expName,
            named: [],
          };
          exportDecls.push(info);
          exportDeclByStmt.set(i, info);
        }
      } else if (ts.isNamedExports(clause)) {
        const named: NamedExportItem[] = [];
        for (let j = 0; j < clause.elements.length; j++) {
          const el = clause.elements[j];
          if (el.isTypeOnly) continue;
          const exportName = el.name.text;
          const localOrImportName = (el.propertyName ?? el.name).text;
          named.push({ exportName, localOrImportName, node: el });
          if (spec !== undefined) {
            reExports.set(exportName, {
              specifier: spec,
              importedName: localOrImportName,
              stmtIdx: i,
            });
          } else {
            localExports.set(exportName, { stmtIdx: i, localName: localOrImportName });
          }
        }
        const info: ExportDeclInfo = {
          stmtIdx: i,
          specifier: spec,
          isStar: false,
          nsExportName: undefined,
          named,
        };
        exportDecls.push(info);
        exportDeclByStmt.set(i, info);
      }
      continue;
    }

    if (ts.isExportAssignment(s)) {
      if (s.isExportEquals === true) {
        hasBailout = true;
        continue;
      }
      localExports.set("default", { stmtIdx: i, localName: undefined });
      continue;
    }

    if (ts.isImportEqualsDeclaration(s)) {
      hasBailout = true;
      continue;
    }

    if (ts.isFunctionDeclaration(s)) {
      const name = s.name?.text;
      if (name !== undefined) {
        addDecl(name, i);
        declNames.push(name);
        hoistedFnNames.add(name);
        bindings.set(name, { kind: "function", node: s, stmtIdx: i });
      }
      if (hasExportMod(s)) {
        const expName = hasDefaultMod(s) ? "default" : name;
        if (expName !== undefined) localExports.set(expName, { stmtIdx: i, localName: name });
      }
      continue;
    }

    if (ts.isClassDeclaration(s)) {
      const name = s.name?.text;
      if (name !== undefined) {
        addDecl(name, i);
        declNames.push(name);
        bindings.set(name, { kind: "class", node: s, stmtIdx: i });
      }
      if (hasExportMod(s)) {
        const expName = hasDefaultMod(s) ? "default" : name;
        if (expName !== undefined) localExports.set(expName, { stmtIdx: i, localName: name });
      }
      continue;
    }

    if (ts.isVariableStatement(s)) {
      const isExp = hasExportMod(s);
      const isConst = (s.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (let j = 0; j < s.declarationList.declarations.length; j++) {
        const d = s.declarationList.declarations[j];
        if (ts.isIdentifier(d.name)) {
          const name = d.name.text;
          addDecl(name, i);
          declNames.push(name);
          if (isExp) localExports.set(name, { stmtIdx: i, localName: name });
          const init = d.initializer !== undefined ? unwrapExpr(d.initializer) : undefined;
          if (!bindings.has(name)) {
            if (
              isConst &&
              init !== undefined &&
              (ts.isFunctionExpression(init) || ts.isArrowFunction(init))
            ) {
              bindings.set(name, { kind: "function", node: init, stmtIdx: i });
            } else {
              bindings.set(name, { kind: "var", init, isConst, stmtIdx: i, isReassigned: false });
            }
          }
        } else {
          const names: string[] = [];
          collectBindingNames(d.name, names);
          for (let k = 0; k < names.length; k++) {
            addDecl(names[k], i);
            declNames.push(names[k]);
            if (isExp) localExports.set(names[k], { stmtIdx: i, localName: names[k] });
          }
        }
      }
    }
  }

  // Pass 2: For each statement, collect references, namespace accesses, bailouts, reassignments, and builtin mutations.
  const reassignedNames = new Set<string>();
  const stmtOwnerAttach: (string | undefined)[] = new Array(stmts.length);
  const stmtRefs: string[][] = new Array(stmts.length);
  const stmtNsProps: [string, string][][] = new Array(stmts.length);
  const stmtNsEscaped: string[][] = new Array(stmts.length);

  // Track namespace imports specifically so we can check shadowing inside nested scopes cleanly.
  const nsImportNames = new Set<string>();
  for (const [local, imp] of imports) {
    if (imp.importedName === "*") nsImportNames.add(local);
  }

  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    stmtOwnerAttach[i] = detectOwnerAttachment(s, declToStmts);

    if (
      ts.isImportDeclaration(s) ||
      ts.isExportDeclaration(s) ||
      ts.isEmptyStatement(s) ||
      ts.isTypeAliasDeclaration(s) ||
      ts.isInterfaceDeclaration(s)
    ) {
      stmtRefs[i] = [];
      stmtNsProps[i] = [];
      stmtNsEscaped[i] = [];
      continue;
    }

    const refs = new Set<string>();
    const nsProps: [string, string][] = [];
    const nsEscaped = new Set<string>();
    const shadowStack: Set<string>[] = [];
    let fnDepth = 0;

    const isShadowed = (name: string): boolean => {
      for (let d = shadowStack.length - 1; d >= 0; d--) {
        if (shadowStack[d].has(name)) return true;
      }
      return false;
    };

    const collectScopeNames = (body: ts.Node, scopeSet: Set<string>) => {
      const scan = (n: ts.Node) => {
        if (ts.isVariableDeclaration(n)) {
          const names: string[] = [];
          collectBindingNames(n.name, names);
          for (let k = 0; k < names.length; k++) scopeSet.add(names[k]);
          return;
        }
        if (ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n)) {
          if (n.name !== undefined) scopeSet.add(n.name.text);
          return;
        }
        if (
          ts.isFunctionExpression(n) ||
          ts.isArrowFunction(n) ||
          ts.isMethodDeclaration(n) ||
          ts.isConstructorDeclaration(n) ||
          ts.isGetAccessorDeclaration(n) ||
          ts.isSetAccessorDeclaration(n)
        ) {
          return;
        }
        ts.forEachChild(n, scan);
      };
      ts.forEachChild(body, scan);
    };

    const classifyGlobalPropWrite = (lhs: ts.Expression): "safe" | "check-key" | "unsafe" => {
      if (ts.isPropertyAccessExpression(lhs)) {
        const obj = unwrapExpr(lhs.expression);
        if (
          ts.isIdentifier(obj) &&
          (obj.text === "globalThis" || obj.text === "window" || obj.text === "self")
        ) {
          return WATCHED_BUILTINS.has(lhs.name.text) ? "unsafe" : "safe";
        }
      } else if (ts.isElementAccessExpression(lhs)) {
        const obj = unwrapExpr(lhs.expression);
        if (
          ts.isIdentifier(obj) &&
          (obj.text === "globalThis" || obj.text === "window" || obj.text === "self")
        ) {
          const arg = unwrapExpr(lhs.argumentExpression);
          if (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) {
            return WATCHED_BUILTINS.has(arg.text) ? "unsafe" : "safe";
          }
          if (ts.isIdentifier(arg)) {
            globalPropWriteKeys.push(arg);
            return "check-key";
          }
          return "unsafe";
        }
      }
      return "unsafe";
    };

    const visit = (node: ts.Node, parent: ts.Node | undefined): void => {
      const kind = node.kind;
      if (kind === SK.HeritageClause) {
        const hc = node as ts.HeritageClause;
        if (hc.token !== SK.ExtendsKeyword) return;
        for (let t = 0; t < hc.types.length; t++) {
          visit(hc.types[t].expression, hc.types[t]);
        }
        return;
      }
      if (kind === SK.ExpressionWithTypeArguments) {
        visit((node as ts.ExpressionWithTypeArguments).expression, node);
        return;
      }
      if (ts.isTypeNode(node)) return;

      if (kind === SK.WithStatement) {
        hasBailout = true;
        return;
      }
      if (kind === SK.AwaitExpression && fnDepth === 0) {
        hasTopLevelAwait = true;
      }
      if (
        kind === SK.ForOfStatement &&
        (node as ts.ForOfStatement).awaitModifier !== undefined &&
        fnDepth === 0
      ) {
        hasTopLevelAwait = true;
      }

      if (kind === SK.CallExpression) {
        const call = node as ts.CallExpression;
        if (call.expression.kind === SK.ImportKeyword) {
          hasBailout = true;
          return;
        }
        // Detect Object.defineProperty(Object.prototype, ...) or Object.assign(globalThis, ...)
        const callee = unwrapExpr(call.expression);
        if (
          ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === "Object" &&
          (callee.name.text === "defineProperty" ||
            callee.name.text === "defineProperties" ||
            callee.name.text === "setPrototypeOf" ||
            callee.name.text === "assign") &&
          call.arguments.length >= 1
        ) {
          const arg0 = unwrapExpr(call.arguments[0]);
          const root = getRootIdentifierName(arg0);
          if (
            root !== undefined &&
            WATCHED_BUILTINS.has(root) &&
            !isShadowed(root) &&
            !declToStmts.has(root) &&
            !imports.has(root)
          ) {
            let safeGlobalAssign = false;
            if (
              callee.name.text === "assign" &&
              ts.isIdentifier(arg0) &&
              (arg0.text === "globalThis" || arg0.text === "window" || arg0.text === "self") &&
              call.arguments.length >= 2
            ) {
              safeGlobalAssign = true;
              for (let ai = 1; ai < call.arguments.length && safeGlobalAssign; ai++) {
                const src = unwrapExpr(call.arguments[ai]);
                if (!ts.isObjectLiteralExpression(src)) {
                  safeGlobalAssign = false;
                  break;
                }
                for (let pi = 0; pi < src.properties.length; pi++) {
                  const prop = src.properties[pi];
                  if (
                    ts.isSpreadAssignment(prop) ||
                    ts.isGetAccessorDeclaration(prop) ||
                    ts.isSetAccessorDeclaration(prop)
                  ) {
                    safeGlobalAssign = false;
                    break;
                  }
                  const pname = prop.name;
                  const key =
                    ts.isIdentifier(pname) || ts.isStringLiteral(pname) ? pname.text : undefined;
                  if (
                    key === undefined ||
                    key === "__proto__" ||
                    key === "constructor" ||
                    WATCHED_BUILTINS.has(key) ||
                    KNOWN_PURE_GLOBALS.has(key)
                  ) {
                    safeGlobalAssign = false;
                    break;
                  }
                }
              }
            }
            if (!safeGlobalAssign) mutatesBuiltins = true;
          }
        }
      }

      // Detect reassignments and builtin mutations
      if (kind === SK.BinaryExpression) {
        const bin = node as ts.BinaryExpression;
        if (isAssignmentOperator(bin.operatorToken.kind)) {
          const lhs = unwrapExpr(bin.left);
          if (ts.isIdentifier(lhs)) {
            reassignedNames.add(lhs.text);
            if (
              WATCHED_BUILTINS.has(lhs.text) &&
              !isShadowed(lhs.text) &&
              !declToStmts.has(lhs.text) &&
              !imports.has(lhs.text)
            ) {
              mutatesBuiltins = true;
            }
          } else {
            const root = getRootIdentifierName(lhs);
            if (
              root !== undefined &&
              WATCHED_BUILTINS.has(root) &&
              !isShadowed(root) &&
              !declToStmts.has(root) &&
              !imports.has(root) &&
              classifyGlobalPropWrite(lhs) === "unsafe"
            ) {
              mutatesBuiltins = true;
            }
            if (ts.isPropertyAccessExpression(lhs) && ts.isIdentifier(lhs.expression)) {
              const nsName = lhs.expression.text;
              if (nsImportNames.has(nsName) && !isShadowed(nsName)) nsEscaped.add(nsName);
            }
          }
        }
      } else if (kind === SK.PrefixUnaryExpression || kind === SK.PostfixUnaryExpression) {
        const un = node as ts.PrefixUnaryExpression | ts.PostfixUnaryExpression;
        if (un.operator === SK.PlusPlusToken || un.operator === SK.MinusMinusToken) {
          const op = unwrapExpr(un.operand);
          if (ts.isIdentifier(op)) reassignedNames.add(op.text);
          else {
            const root = getRootIdentifierName(op);
            if (
              root !== undefined &&
              WATCHED_BUILTINS.has(root) &&
              !isShadowed(root) &&
              !declToStmts.has(root) &&
              !imports.has(root)
            ) {
              mutatesBuiltins = true;
            }
          }
        }
      } else if (kind === SK.DeleteExpression) {
        const del = node as ts.DeleteExpression;
        const root = getRootIdentifierName(del.expression);
        if (
          root !== undefined &&
          WATCHED_BUILTINS.has(root) &&
          !isShadowed(root) &&
          !declToStmts.has(root) &&
          !imports.has(root)
        ) {
          mutatesBuiltins = true;
        }
      }

      // Handle function/class/block scopes for accurate namespace shadowing
      if (
        ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isArrowFunction(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isConstructorDeclaration(node) ||
        ts.isGetAccessorDeclaration(node) ||
        ts.isSetAccessorDeclaration(node)
      ) {
        const scope = new Set<string>();
        if (
          (ts.isFunctionExpression(node) || ts.isFunctionDeclaration(node)) &&
          node.name !== undefined
        ) {
          scope.add(node.name.text);
        }
        for (let p = 0; p < node.parameters.length; p++) {
          const pNames: string[] = [];
          collectBindingNames(node.parameters[p].name, pNames);
          for (let k = 0; k < pNames.length; k++) scope.add(pNames[k]);
        }
        if (node.body !== undefined && ts.isBlock(node.body)) {
          collectScopeNames(node.body, scope);
        }
        // Visit computed property name outside function scope if method/accessor
        if (
          (ts.isMethodDeclaration(node) ||
            ts.isGetAccessorDeclaration(node) ||
            ts.isSetAccessorDeclaration(node)) &&
          ts.isComputedPropertyName(node.name)
        ) {
          visit(node.name.expression, node.name);
        }
        shadowStack.push(scope);
        fnDepth++;
        for (let p = 0; p < node.parameters.length; p++) {
          const param = node.parameters[p];
          visit(param.name, param);
          if (param.initializer !== undefined) visit(param.initializer, param);
        }
        if (node.body !== undefined) visit(node.body, node);
        fnDepth--;
        shadowStack.pop();
        return;
      }

      if (kind === SK.CatchClause) {
        const cc = node as ts.CatchClause;
        const scope = new Set<string>();
        if (cc.variableDeclaration !== undefined) {
          const names: string[] = [];
          collectBindingNames(cc.variableDeclaration.name, names);
          for (let k = 0; k < names.length; k++) scope.add(names[k]);
        }
        shadowStack.push(scope);
        if (cc.variableDeclaration !== undefined) visit(cc.variableDeclaration, cc);
        visit(cc.block, cc);
        shadowStack.pop();
        return;
      }

      // Namespace property access: ns.prop (read-only)
      if (kind === SK.PropertyAccessExpression) {
        const pa = node as ts.PropertyAccessExpression;
        if (ts.isIdentifier(pa.expression)) {
          const objName = pa.expression.text;
          if (nsImportNames.has(objName) && !isShadowed(objName)) {
            // Check not a write/delete target
            const isWriteTarget =
              parent !== undefined &&
              ((ts.isBinaryExpression(parent) &&
                isAssignmentOperator(parent.operatorToken.kind) &&
                parent.left === pa) ||
                ((ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
                  (parent.operator === SK.PlusPlusToken ||
                    parent.operator === SK.MinusMinusToken) &&
                  parent.operand === pa) ||
                (ts.isDeleteExpression(parent) && parent.expression === pa));
            if (isWriteTarget) {
              nsEscaped.add(objName);
            } else {
              nsProps.push([objName, pa.name.text]);
            }
            return;
          }
        }
        visit(pa.expression, pa);
        return;
      }

      if (kind === SK.Identifier) {
        const id = node as ts.Identifier;
        // Skip non-reference positions
        if (parent !== undefined) {
          if (ts.isPropertyAccessExpression(parent) && parent.name === id) return;
          if (ts.isPropertyAssignment(parent) && parent.name === id) return;
          if (ts.isMethodDeclaration(parent) && parent.name === id) return;
          if (ts.isGetAccessorDeclaration(parent) && parent.name === id) return;
          if (ts.isSetAccessorDeclaration(parent) && parent.name === id) return;
          if (ts.isPropertyDeclaration(parent) && parent.name === id) return;
          if (ts.isBindingElement(parent) && parent.propertyName === id) return;
          if (ts.isLabeledStatement(parent) && parent.label === id) return;
          if (
            (ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) &&
            parent.label === id
          )
            return;
          if (
            (ts.isVariableDeclaration(parent) ||
              ts.isParameter(parent) ||
              ts.isBindingElement(parent) ||
              ts.isFunctionDeclaration(parent) ||
              ts.isFunctionExpression(parent) ||
              ts.isClassDeclaration(parent) ||
              ts.isClassExpression(parent)) &&
            parent.name === id
          ) {
            return;
          }
        }
        const name = id.text;
        if (name === "eval") {
          hasBailout = true;
          return;
        }
        if (nsImportNames.has(name) && !isShadowed(name)) {
          nsEscaped.add(name);
        } else {
          refs.add(name);
        }
        return;
      }

      ts.forEachChild(node, (child) => visit(child, node));
    };

    visit(s, undefined);
    stmtRefs[i] = [...refs];
    stmtNsProps[i] = nsProps;
    stmtNsEscaped[i] = [...nsEscaped];
  }

  // Mark reassigned top-level vars
  for (const name of reassignedNames) {
    const b = bindings.get(name);
    if (b !== undefined && b.kind === "var") {
      bindings.set(name, { ...b, isReassigned: true });
    }
  }

  const isSafeConstInit = (init: ts.Expression): boolean => {
    const u = unwrapExpr(init);
    if (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) {
      return !WATCHED_BUILTINS.has(u.text);
    }
    if (ts.isCallExpression(u)) {
      const c = unwrapExpr(u.expression);
      if (
        (ts.isIdentifier(c) && c.text === "Symbol") ||
        (ts.isPropertyAccessExpression(c) &&
          ts.isIdentifier(c.expression) &&
          c.expression.text === "Symbol" &&
          c.name.text === "for")
      ) {
        return true;
      }
    }
    return false;
  };

  // Filter out globalThis[key] writes whose key is already proven safe as a local non-reassigned const.
  if (globalPropWriteKeys.length > 0 && !mutatesBuiltins) {
    let writeIdx = 0;
    for (let i = 0; i < globalPropWriteKeys.length; i++) {
      const arg = globalPropWriteKeys[i];
      let locallySafe = false;
      if (ts.isIdentifier(arg)) {
        const b = bindings.get(arg.text);
        if (
          b !== undefined &&
          b.kind === "var" &&
          b.isConst &&
          !b.isReassigned &&
          b.init !== undefined &&
          isSafeConstInit(b.init)
        ) {
          locallySafe = true;
        }
      }
      if (!locallySafe) globalPropWriteKeys[writeIdx++] = arg;
    }
    globalPropWriteKeys.length = writeIdx;
  }

  const globalPropWriteKeyNames: string[] = [];
  for (let i = 0; i < globalPropWriteKeys.length; i++) {
    const arg = globalPropWriteKeys[i];
    if (ts.isIdentifier(arg)) globalPropWriteKeyNames.push(arg.text);
  }
  const safeConstExports = new Set<string>();
  for (const [expName, localExp] of localExports) {
    if (localExp.localName === undefined) continue;
    const b = bindings.get(localExp.localName);
    if (
      b !== undefined &&
      b.kind === "var" &&
      b.isConst &&
      !b.isReassigned &&
      b.init !== undefined &&
      isSafeConstInit(b.init)
    ) {
      safeConstExports.add(expName);
    }
  }

  const ast: FileShakeAst = {
    stmtCount: stmts.length,
    isSummaryOnly: false,
    hasGlobalPropWrites: globalPropWriteKeys.length > 0,
    globalPropWriteKeyNames:
      globalPropWriteKeyNames.length > 0 ? globalPropWriteKeyNames : EMPTY_STRINGS,
    safeConstExports: safeConstExports.size > 0 ? safeConstExports : EMPTY_STRING_SET,
    hasBailout,
    mutatesBuiltins,
    globalPropWriteKeys,
    hasTopLevelAwait,
    imports,
    importDecls,
    importDeclByStmt,
    exportDecls,
    exportDeclByStmt,
    localExports,
    reExports,
    starExports,
    declToStmts,
    hoistedFnNames,
    bindings,
    stmtDeclNames,
    stmtOwnerAttach,
    stmtRefs,
    stmtNsProps,
    stmtNsEscaped,
    allStaticSpecifiers: [...allStaticSpecifiersSet],
  };
  fileAstCache.set(sf, ast);
  return ast;
};

// Abstract call-site value used during inter-procedural purity proof.
type AbstractVal =
  | { readonly tag: "unknown" }
  | { readonly tag: "undefined" }
  | { readonly tag: "null" }
  | { readonly tag: "boolean"; readonly value: boolean }
  | { readonly tag: "number"; readonly value: number }
  | { readonly tag: "anyNumber" }
  | { readonly tag: "string"; readonly value: string }
  | { readonly tag: "anyString" }
  | { readonly tag: "fn"; readonly protoMethods?: ReadonlyMap<string, unknown> }
  | {
      readonly tag: "plainObj";
      readonly props: ReadonlyMap<string, AbstractVal>;
      readonly methods?: ReadonlyMap<string, unknown>;
    };

const UNKNOWN_VAL: AbstractVal = { tag: "unknown" };

const isTruthyAbstract = (v: AbstractVal): boolean | undefined => {
  switch (v.tag) {
    case "undefined":
    case "null":
      return false;
    case "boolean":
      return v.value;
    case "number":
      return v.value !== 0 && !Number.isNaN(v.value);
    case "string":
      return v.value.length > 0;
    case "fn":
    case "plainObj":
      return true;
    default:
      return undefined;
  }
};

const hashFnv1a = (str: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + ((i & 0xff) << 1);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}`;
};

type ExportResolution =
  | { readonly kind: "binding"; readonly key: string }
  | { readonly kind: "null" }
  | { readonly kind: "ambiguous" }
  | { readonly kind: "unknown" };

const NULL_RESOLUTION: ExportResolution = { kind: "null" };
const UNKNOWN_RESOLUTION: ExportResolution = { kind: "unknown" };

// https://tc39.es/ecma262/#sec-resolveexport
const resolveExport = (
  files: readonly ProgramFile[],
  asts: readonly (FileShakeAst | undefined)[],
  fileIdx: number,
  exportName: string,
  resolveSet: Set<string>,
): ExportResolution => {
  const file = files[fileIdx];
  const ast = asts[fileIdx];
  if (ast === undefined) {
    const isExported =
      file.kind === "commonjs"
        ? file.exportNames.includes(exportName)
        : file.kind === "json"
          ? exportName === "default"
          : undefined;
    if (isExported === undefined) return UNKNOWN_RESOLUTION;
    return isExported ? { kind: "binding", key: `${fileIdx}:${exportName}` } : NULL_RESOLUTION;
  }
  const key = `${fileIdx}\0${exportName}`;
  if (resolveSet.has(key)) return NULL_RESOLUTION;
  resolveSet.add(key);
  const resolveIn = (specifier: string, importedName: string): ExportResolution => {
    const target = file.targets.get(specifier);
    if (target === undefined || target === 0) return UNKNOWN_RESOLUTION;
    return importedName === "*"
      ? { kind: "binding", key: `${target - 1}:*namespace*` }
      : resolveExport(files, asts, target - 1, importedName, resolveSet);
  };
  const local = ast.localExports.get(exportName);
  if (local !== undefined) {
    const imported = local.localName === undefined ? undefined : ast.imports.get(local.localName);
    return imported === undefined || imported.importedName === "*"
      ? { kind: "binding", key: `${fileIdx}:${local.localName ?? "*default*"}` }
      : resolveIn(imported.specifier, imported.importedName);
  }
  const reExport = ast.reExports.get(exportName);
  if (reExport !== undefined) return resolveIn(reExport.specifier, reExport.importedName);
  if (exportName === "default") return NULL_RESOLUTION;
  let starKey: string | undefined;
  for (const starExport of ast.starExports) {
    const resolution = resolveIn(starExport.specifier, exportName);
    if (resolution.kind === "ambiguous" || resolution.kind === "unknown") return resolution;
    if (resolution.kind === "null") continue;
    if (starKey === undefined) starKey = resolution.key;
    else if (starKey !== resolution.key) return { kind: "ambiguous" };
  }
  return starKey === undefined ? NULL_RESOLUTION : { kind: "binding", key: starKey };
};

const isLinkable = (
  files: readonly ProgramFile[],
  asts: readonly (FileShakeAst | undefined)[],
): boolean => {
  const isResolvable = (fileIdx: number, specifier: string, importedName: string) => {
    const target = files[fileIdx].targets.get(specifier);
    return (
      target === undefined ||
      target === 0 ||
      importedName === "*" ||
      resolveExport(files, asts, target - 1, importedName, new Set()).kind === "binding"
    );
  };
  for (let fileIdx = 0; fileIdx < asts.length; fileIdx++) {
    const ast = asts[fileIdx];
    if (ast === undefined) continue;
    for (const imported of ast.imports.values()) {
      if (!isResolvable(fileIdx, imported.specifier, imported.importedName)) return false;
    }
    for (const reExport of ast.reExports.values()) {
      if (!isResolvable(fileIdx, reExport.specifier, reExport.importedName)) return false;
    }
  }
  return true;
};

const setRangeAndParent = <T extends ts.Node>(node: T, orig: ts.Node): T => {
  ts.setTextRange(node, orig);
  (node as { parent?: ts.Node }).parent = orig.parent;
  return node;
};

const hasDynamicCode = (sourceFile: ts.SourceFile): boolean => {
  const pending: ts.Node[] = [sourceFile];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (
      node.kind === SK.WithStatement ||
      ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === "eval") ||
      (ts.isCallExpression(node) && node.expression.kind === SK.ImportKeyword)
    ) {
      return true;
    }
    ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return false;
};

export const pruneModuleGraph = (
  files: ProgramFile[],
  entryBindings?: readonly string[],
): ProgramFile[] => {
  if (files.length <= 1) return files;
  if (files[0].kind !== "module") return files;

  // Step 1: Global safety bailouts and AST analysis for all ES modules.
  const asts: (FileShakeAst | undefined)[] = new Array(files.length);
  let anyMutatesBuiltins = false;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (file.isRejected === true) return files;
    if (file.failures !== undefined && file.failures.size > 0) return files;
    if (file.missingRequires !== undefined && file.missingRequires.size > 0) return files;
    if (file.kind === "host") return files;
    if (file.kind !== "module") {
      if (
        file.kind !== "json" &&
        /\b(?:import\s*\(|eval\b|with\b)/.test(file.rawText ?? file.sourceFile.text)
      ) {
        if (file.ensureSourceFile !== undefined) {
          file.sourceFile = file.ensureSourceFile();
          file.ensureSourceFile = undefined;
        }
        if (hasDynamicCode(file.sourceFile)) return files;
        anyMutatesBuiltins = true;
      }
      continue;
    }
    if (i >= 1 && file.ensureSourceFile !== undefined && file.rawTextHash !== undefined) {
      const cached = loadCachedFileShake(file.rawTextHash);
      if (cached !== undefined) {
        if (cached.hasBailout) return files;
        if (cached.mutatesBuiltins) anyMutatesBuiltins = true;
        asts[i] = hydrateFileShakeAst(cached);
        continue;
      }
    }
    if (file.ensureSourceFile !== undefined) {
      file.sourceFile = file.ensureSourceFile();
      file.ensureSourceFile = undefined;
    }
    const ast = analyzeSourceFile(file.sourceFile);
    if (i >= 1 && file.rawTextHash !== undefined) {
      saveCachedFileShake(file.rawTextHash, serializeFileShakeAst(ast));
    }
    if (ast.hasBailout) return files;
    if (ast.mutatesBuiltins) anyMutatesBuiltins = true;
    asts[i] = ast;
  }
  if (!isLinkable(files, asts)) return files;

  const ensureParsed = (fileIdx: number): FileShakeAst | undefined => {
    const existing = asts[fileIdx];
    if (existing === undefined || !existing.isSummaryOnly) return existing;
    const file = files[fileIdx];
    if (file.ensureSourceFile !== undefined) {
      file.sourceFile = file.ensureSourceFile();
      file.ensureSourceFile = undefined;
    }
    const full = analyzeSourceFile(file.sourceFile);
    asts[fileIdx] = full;
    return full;
  };

  // Step 2: Compute Tarjan SCCs on the static ES module import/re-export graph.
  const n = files.length;
  const sccId = new Int32Array(n).fill(-1);
  const sccMembers: number[][] = [];
  {
    const index = new Int32Array(n).fill(-1);
    const low = new Int32Array(n);
    const onStack = new Uint8Array(n);
    const stack: number[] = [];
    let curIdx = 0;
    let curScc = 0;

    const strongConnect = (v: number) => {
      index[v] = curIdx;
      low[v] = curIdx;
      curIdx++;
      stack.push(v);
      onStack[v] = 1;

      const ast = asts[v];
      if (ast !== undefined) {
        const targets = files[v].targets;
        for (let i = 0; i < ast.allStaticSpecifiers.length; i++) {
          const t = targets.get(ast.allStaticSpecifiers[i]);
          if (t === undefined || t <= 0 || t > n) continue;
          const w = t - 1;
          if (index[w] === -1) {
            strongConnect(w);
            if (low[w] < low[v]) low[v] = low[w];
          } else if (onStack[w] !== 0) {
            if (index[w] < low[v]) low[v] = index[w];
          }
        }
      }

      if (low[v] === index[v]) {
        const members: number[] = [];
        while (true) {
          const w = stack.pop()!;
          onStack[w] = 0;
          sccId[w] = curScc;
          members.push(w);
          if (w === v) break;
        }
        sccMembers.push(members);
        curScc++;
      }
    };

    for (let i = 0; i < n; i++) {
      if (index[i] === -1) strongConnect(i);
    }
  }

  // Helper: Resolve an export name on fileIdx to its defining (fileIdx, binding) across re-exports & export *.
  const resolveExportTarget = (
    fileIdx: number,
    exportName: string,
    visited: Set<string>,
  ): { fileIdx: number; binding: TopLevelBinding; isHoisted: boolean } | undefined => {
    const key = `${fileIdx}\0${exportName}`;
    if (visited.has(key)) return undefined;
    visited.add(key);

    const ast = asts[fileIdx];
    if (ast === undefined) return undefined;

    const localExp = ast.localExports.get(exportName);
    if (localExp !== undefined) {
      if (localExp.localName !== undefined) {
        const full = ast.isSummaryOnly ? ensureParsed(fileIdx)! : ast;
        const b = full.bindings.get(localExp.localName);
        if (b !== undefined) {
          return { fileIdx, binding: b, isHoisted: full.hoistedFnNames.has(localExp.localName) };
        }
        // Local export of an imported binding: `import { x } from "./y"; export { x }`
        const imp = ast.imports.get(localExp.localName);
        if (imp !== undefined && imp.importedName !== "*") {
          const t = files[fileIdx].targets.get(imp.specifier);
          if (t !== undefined && t > 0) {
            return resolveExportTarget(t - 1, imp.importedName, visited);
          }
        }
      }
      return undefined;
    }

    const reExp = ast.reExports.get(exportName);
    if (reExp !== undefined && reExp.importedName !== "*") {
      const t = files[fileIdx].targets.get(reExp.specifier);
      if (t !== undefined && t > 0) {
        return resolveExportTarget(t - 1, reExp.importedName, visited);
      }
      return undefined;
    }

    for (let i = 0; i < ast.starExports.length; i++) {
      const t = files[fileIdx].targets.get(ast.starExports[i].specifier);
      if (t !== undefined && t > 0) {
        const found = resolveExportTarget(t - 1, exportName, visited);
        if (found !== undefined) return found;
      }
    }
    return undefined;
  };

  // Helper: Check if module fileIdx can export `exportName` (directly, via re-export, or via export *).
  const canExportCache = new Map<string, boolean>();
  const moduleCanExport = (
    fileIdx: number,
    exportName: string,
    visiting = new Set<number>(),
  ): boolean => {
    if (visiting.has(fileIdx)) return false;
    const key = `${fileIdx}\0${exportName}`;
    const cached = canExportCache.get(key);
    if (cached !== undefined) return cached;
    const ast = asts[fileIdx];
    if (ast === undefined) return true; // Non-module: conservative
    if (ast.localExports.has(exportName) || ast.reExports.has(exportName)) {
      canExportCache.set(key, true);
      return true;
    }
    visiting.add(fileIdx);
    let result = false;
    for (let i = 0; i < ast.starExports.length; i++) {
      const t = files[fileIdx].targets.get(ast.starExports[i].specifier);
      if (t !== undefined && t > 0 && moduleCanExport(t - 1, exportName, visiting)) {
        result = true;
        break;
      }
    }
    visiting.delete(fileIdx);
    canExportCache.set(key, result);
    return result;
  };

  // Helper: Resolve an expression (identifier or ns.prop) to a TopLevelBinding if acyclic/hoisted.
  const resolveBindingExpr = (
    fileIdx: number,
    expr: ts.Expression,
    stmtIdx: number,
    depth = 0,
  ): { fileIdx: number; binding: TopLevelBinding } | undefined => {
    if (depth > 8) return undefined;
    const ast = ensureParsed(fileIdx);
    if (ast === undefined) return undefined;
    const e = unwrapExpr(expr);

    if (ts.isIdentifier(e)) {
      const name = e.text;
      const b = ast.bindings.get(name);
      if (b !== undefined) {
        if (b.kind === "var" && b.isReassigned) return undefined;
        // Must be hoisted or declared earlier if evaluating at top-level
        if (stmtIdx >= 0 && !ast.hoistedFnNames.has(name) && b.stmtIdx >= stmtIdx) return undefined;
        // Follow const alias: `const Reference = Service` or `const f = ns.g`
        if (b.kind === "var" && b.isConst && b.init !== undefined) {
          const u = unwrapExpr(b.init);
          if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) {
            const aliased = resolveBindingExpr(fileIdx, u, b.stmtIdx, depth + 1);
            if (aliased !== undefined) return aliased;
          }
        }
        return { fileIdx, binding: b };
      }
      const imp = ast.imports.get(name);
      if (imp !== undefined && imp.importedName !== "*") {
        const t = files[fileIdx].targets.get(imp.specifier);
        if (t !== undefined && t > 0) {
          const targetIdx = t - 1;
          const resolved = resolveExportTarget(targetIdx, imp.importedName, new Set());
          if (resolved === undefined) return undefined;
          if (stmtIdx >= 0 && sccId[targetIdx] === sccId[fileIdx] && !resolved.isHoisted)
            return undefined;
          if (
            resolved.binding.kind === "var" &&
            resolved.binding.isConst &&
            !resolved.binding.isReassigned &&
            resolved.binding.init !== undefined
          ) {
            const u = unwrapExpr(resolved.binding.init);
            if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) {
              const aliased = resolveBindingExpr(
                resolved.fileIdx,
                u,
                resolved.binding.stmtIdx,
                depth + 1,
              );
              if (aliased !== undefined) return aliased;
            }
          }
          return { fileIdx: resolved.fileIdx, binding: resolved.binding };
        }
      }
      return undefined;
    }

    if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression)) {
      const imp = ast.imports.get(e.expression.text);
      if (imp !== undefined && imp.importedName === "*") {
        const t = files[fileIdx].targets.get(imp.specifier);
        if (t !== undefined && t > 0) {
          const targetIdx = t - 1;
          const resolved = resolveExportTarget(targetIdx, e.name.text, new Set());
          if (resolved === undefined) return undefined;
          if (stmtIdx >= 0 && sccId[targetIdx] === sccId[fileIdx] && !resolved.isHoisted)
            return undefined;
          if (
            resolved.binding.kind === "var" &&
            resolved.binding.isConst &&
            !resolved.binding.isReassigned &&
            resolved.binding.init !== undefined
          ) {
            const u = unwrapExpr(resolved.binding.init);
            if (ts.isIdentifier(u) || ts.isPropertyAccessExpression(u)) {
              const aliased = resolveBindingExpr(
                resolved.fileIdx,
                u,
                resolved.binding.stmtIdx,
                depth + 1,
              );
              if (aliased !== undefined) return aliased;
            }
          }
          return { fileIdx: resolved.fileIdx, binding: resolved.binding };
        }
      }
    }

    return undefined;
  };

  // Check any `globalThis[key] = ...` writes across modules to verify `key` is a non-builtin constant string/symbol.
  const isExportSummarySafeConst = (
    fileIdx: number,
    exportName: string,
    visited: Set<string>,
  ): boolean => {
    const key = `${fileIdx}\0${exportName}`;
    if (visited.has(key)) return false;
    visited.add(key);
    const curAst = asts[fileIdx];
    if (curAst === undefined) return false;
    if (curAst.safeConstExports.has(exportName)) return true;
    const localExp = curAst.localExports.get(exportName);
    if (localExp !== undefined) {
      if (localExp.localName !== undefined) {
        const imp = curAst.imports.get(localExp.localName);
        if (imp !== undefined && imp.importedName !== "*") {
          const t = files[fileIdx].targets.get(imp.specifier);
          if (t !== undefined && t > 0) {
            return isExportSummarySafeConst(t - 1, imp.importedName, visited);
          }
        }
      }
      return false;
    }
    const reExp = curAst.reExports.get(exportName);
    if (reExp !== undefined && reExp.importedName !== "*") {
      const t = files[fileIdx].targets.get(reExp.specifier);
      if (t !== undefined && t > 0) {
        return isExportSummarySafeConst(t - 1, reExp.importedName, visited);
      }
      return false;
    }
    for (let si = 0; si < curAst.starExports.length; si++) {
      const t = files[fileIdx].targets.get(curAst.starExports[si].specifier);
      if (t !== undefined && t > 0 && isExportSummarySafeConst(t - 1, exportName, visited)) {
        return true;
      }
    }
    return false;
  };
  if (!anyMutatesBuiltins) {
    for (let i = 0; i < n && !anyMutatesBuiltins; i++) {
      const rawAst = asts[i];
      if (rawAst === undefined || !rawAst.hasGlobalPropWrites) continue;
      if (rawAst.isSummaryOnly && rawAst.globalPropWriteKeyNames.length > 0) {
        let allSafeFromSummary = true;
        for (let k = 0; k < rawAst.globalPropWriteKeyNames.length; k++) {
          const imp = rawAst.imports.get(rawAst.globalPropWriteKeyNames[k]);
          if (imp === undefined || imp.importedName === "*") {
            allSafeFromSummary = false;
            break;
          }
          const t = files[i].targets.get(imp.specifier);
          if (
            t === undefined ||
            t <= 0 ||
            !isExportSummarySafeConst(t - 1, imp.importedName, new Set())
          ) {
            allSafeFromSummary = false;
            break;
          }
        }
        if (allSafeFromSummary) continue;
      }
      const ast = ensureParsed(i)!;
      for (let k = 0; k < ast.globalPropWriteKeys.length; k++) {
        const resolved = resolveBindingExpr(i, ast.globalPropWriteKeys[k], -1);
        let safe = false;
        if (
          resolved !== undefined &&
          resolved.binding.kind === "var" &&
          resolved.binding.isConst &&
          !resolved.binding.isReassigned &&
          resolved.binding.init !== undefined
        ) {
          const u = unwrapExpr(resolved.binding.init);
          if (ts.isStringLiteral(u) || ts.isNoSubstitutionTemplateLiteral(u)) {
            safe = !WATCHED_BUILTINS.has(u.text);
          } else if (ts.isCallExpression(u)) {
            const c = unwrapExpr(u.expression);
            if (
              (ts.isIdentifier(c) && c.text === "Symbol") ||
              (ts.isPropertyAccessExpression(c) &&
                ts.isIdentifier(c.expression) &&
                c.expression.text === "Symbol" &&
                c.name.text === "for")
            ) {
              safe = true;
            }
          }
        }
        if (!safe) {
          anyMutatesBuiltins = true;
          break;
        }
      }
    }
  }

  // Step 3: 100% Sound Static Purity Prover.
  interface CallEnv {
    readonly fresh: Set<string>;
    readonly plainObjs: Set<string>;
    readonly vals: Map<string, AbstractVal>;
    readonly fns: Map<string, ReturnedFn>;
    readonly superClass?: { readonly fileIdx: number; readonly cls: ts.ClassDeclaration };
  }
  interface ReturnedFn {
    readonly fileIdx: number;
    readonly node: ts.FunctionLikeDeclaration;
    readonly closureEnv?: CallEnv;
  }
  interface PureEvalResult {
    readonly pure: boolean;
    readonly fresh: boolean;
    readonly plainObj: boolean;
    readonly isObject?: boolean;
    readonly primitiveKind?:
      | "number"
      | "string"
      | "bigint"
      | "boolean"
      | "symbol"
      | "null"
      | "undefined";
    readonly builtinKind?: "Map" | "Set" | "WeakMap" | "WeakSet" | "ArrayBuffer";
    readonly abstractVal: AbstractVal;
    readonly returnedFn?: ReturnedFn;
  }

  const IMPURE: PureEvalResult = {
    pure: false,
    fresh: false,
    plainObj: false,
    abstractVal: UNKNOWN_VAL,
  };
  const PURE_UNKNOWN: PureEvalResult = {
    pure: true,
    fresh: false,
    plainObj: false,
    abstractVal: UNKNOWN_VAL,
  };

  // Memoize purity of top-level var bindings (when evaluated in their own module).
  const bindingEvalCache = new Map<string, PureEvalResult>();
  const bindingEvalActive = new Set<string>();

  const snapshotEnv = (env: CallEnv | undefined): CallEnv | undefined =>
    env === undefined
      ? undefined
      : {
          fresh: new Set(env.fresh),
          plainObjs: new Set(env.plainObjs),
          vals: new Map(env.vals),
          fns: new Map(env.fns),
        };

  const evalExpr = (
    fileIdx: number,
    rawExpr: ts.Expression,
    stmtIdx: number, // >= 0 at module top-level, -1 inside a function body
    env: CallEnv | undefined,
    depth: number,
  ): PureEvalResult => {
    if (depth > 18) return IMPURE;
    const ast = asts[fileIdx];
    if (ast === undefined) return IMPURE;
    const expr = unwrapExpr(rawExpr);
    const kind = expr.kind;

    switch (kind) {
      case SK.NumericLiteral: {
        const val = Number((expr as ts.NumericLiteral).text);
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "number",
          abstractVal: { tag: "number", value: val },
        };
      }
      case SK.BigIntLiteral:
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "bigint",
          abstractVal: UNKNOWN_VAL,
        };
      case SK.StringLiteral:
      case SK.NoSubstitutionTemplateLiteral: {
        const val = (expr as ts.StringLiteralLike).text;
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "string",
          abstractVal: { tag: "string", value: val },
        };
      }
      case SK.TrueKeyword:
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "boolean",
          abstractVal: { tag: "boolean", value: true },
        };
      case SK.FalseKeyword:
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "boolean",
          abstractVal: { tag: "boolean", value: false },
        };
      case SK.NullKeyword:
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "null",
          abstractVal: { tag: "null" },
        };
      case SK.RegularExpressionLiteral:
        return { pure: true, fresh: true, plainObj: false, abstractVal: UNKNOWN_VAL };

      case SK.FunctionExpression:
      case SK.ArrowFunction:
        return {
          pure: true,
          fresh: true,
          plainObj: false,
          abstractVal: { tag: "fn" },
          returnedFn: {
            fileIdx,
            node: expr as ts.FunctionLikeDeclaration,
            closureEnv: snapshotEnv(env),
          },
        };

      case SK.ThisKeyword:
        if (env !== undefined && env.fresh.has("this")) {
          return { pure: true, fresh: true, plainObj: true, abstractVal: UNKNOWN_VAL };
        }
        return stmtIdx < 0 ? PURE_UNKNOWN : IMPURE;

      case SK.ClassExpression:
        return evalClassPure(fileIdx, expr as ts.ClassExpression, stmtIdx, env, depth);

      case SK.Identifier: {
        const name = (expr as ts.Identifier).text;
        if (name === "undefined") {
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "undefined",
            abstractVal: { tag: "undefined" },
          };
        }
        if (name === "NaN" || name === "Infinity") {
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "number",
            abstractVal: { tag: "number", value: name === "NaN" ? Number.NaN : Infinity },
          };
        }
        if (name === "arguments" && stmtIdx < 0 && env !== undefined) {
          const props = new Map<string, AbstractVal>();
          const lenVal = env.vals.get("arguments.length");
          if (lenVal !== undefined) {
            props.set("length", lenVal);
            if (lenVal.tag === "number") {
              for (let a = 0; a < lenVal.value; a++) {
                const av = env.vals.get(`arguments.${a}`);
                if (av !== undefined) props.set(String(a), av);
              }
            }
          }
          return {
            pure: true,
            fresh: false,
            plainObj: true,
            abstractVal: { tag: "plainObj", props },
          };
        }
        if (env !== undefined && (env.vals.has(name) || env.fresh.has(name) || env.fns.has(name))) {
          const av =
            env.vals.get(name) ?? (env.fns.has(name) ? { tag: "fn" as const } : UNKNOWN_VAL);
          const isFresh = env.fresh.has(name);
          const isPlain = av.tag === "plainObj" || env.plainObjs.has(name);
          const prim =
            av.tag === "number" || av.tag === "anyNumber"
              ? "number"
              : av.tag === "string" || av.tag === "anyString"
                ? "string"
                : av.tag === "boolean" || av.tag === "null" || av.tag === "undefined"
                  ? av.tag
                  : undefined;
          return {
            pure: true,
            fresh: isFresh,
            plainObj: isPlain,
            primitiveKind: prim,
            abstractVal: av,
            returnedFn: env.fns.get(name),
          };
        }
        // Check local module binding
        const b = ast.bindings.get(name);
        if (b !== undefined) {
          if (stmtIdx >= 0 && !ast.hoistedFnNames.has(name) && b.stmtIdx >= stmtIdx) return IMPURE;
          if (b.kind === "function") {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              abstractVal: { tag: "fn" },
              returnedFn: { fileIdx, node: b.node },
            };
          }
          if (b.kind === "class") {
            return { pure: true, fresh: false, plainObj: false, abstractVal: { tag: "fn" } };
          }
          if (b.kind === "var" && b.isConst && !b.isReassigned && b.init !== undefined) {
            return evalTopLevelBinding(fileIdx, name, b, depth + 1);
          }
          return PURE_UNKNOWN;
        }
        // Check module import
        const imp = ast.imports.get(name);
        if (imp !== undefined) {
          const t = files[fileIdx].targets.get(imp.specifier);
          if (t === undefined || t <= 0) return IMPURE;
          const targetIdx = t - 1;
          if (imp.importedName === "*") {
            return PURE_UNKNOWN;
          }
          const resolved = resolveExportTarget(targetIdx, imp.importedName, new Set());
          if (
            stmtIdx >= 0 &&
            sccId[targetIdx] === sccId[fileIdx] &&
            !(resolved?.isHoisted === true)
          ) {
            return IMPURE;
          }
          if (resolved !== undefined) {
            if (resolved.binding.kind === "function") {
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                abstractVal: { tag: "fn" },
                returnedFn: { fileIdx: resolved.fileIdx, node: resolved.binding.node },
              };
            }
            if (
              resolved.binding.kind === "var" &&
              resolved.binding.isConst &&
              !resolved.binding.isReassigned &&
              resolved.binding.init !== undefined
            ) {
              return evalTopLevelBinding(
                resolved.fileIdx,
                imp.importedName,
                resolved.binding,
                depth + 1,
              );
            }
          }
          return PURE_UNKNOWN;
        }
        // Check known global identifier
        if (KNOWN_PURE_GLOBALS.has(name)) {
          return PURE_UNKNOWN;
        }
        return IMPURE;
      }

      case SK.TypeOfExpression: {
        const te = expr as ts.TypeOfExpression;
        const op = unwrapExpr(te.expression);
        const inner = evalExpr(fileIdx, op, stmtIdx, env, depth + 1);
        if (inner.pure && inner.abstractVal.tag !== "unknown") {
          const t =
            inner.abstractVal.tag === "fn"
              ? "function"
              : inner.abstractVal.tag === "plainObj" || inner.abstractVal.tag === "null"
                ? "object"
                : inner.abstractVal.tag;
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "string",
            abstractVal: { tag: "string", value: t },
          };
        }
        if (ts.isIdentifier(op) && !ast.declToStmts.has(op.text) && !ast.imports.has(op.text)) {
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "string",
            abstractVal: UNKNOWN_VAL,
          };
        }
        return inner.pure
          ? {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "string",
              abstractVal: UNKNOWN_VAL,
            }
          : IMPURE;
      }

      case SK.VoidExpression: {
        const ve = expr as ts.VoidExpression;
        const r = evalExpr(fileIdx, ve.expression, stmtIdx, env, depth + 1);
        return r.pure
          ? {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "undefined",
              abstractVal: { tag: "undefined" },
            }
          : IMPURE;
      }

      case SK.PrefixUnaryExpression: {
        const un = expr as ts.PrefixUnaryExpression;
        if (
          stmtIdx < 0 &&
          env !== undefined &&
          (un.operator === SK.PlusPlusToken || un.operator === SK.MinusMinusToken)
        ) {
          const op = unwrapExpr(un.operand);
          if (ts.isIdentifier(op) && env.vals.has(op.text)) {
            const cur = env.vals.get(op.text)!;
            if (cur.tag === "number") {
              const next = un.operator === SK.PlusPlusToken ? cur.value + 1 : cur.value - 1;
              env.vals.set(op.text, { tag: "number", value: next });
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "number",
                abstractVal: { tag: "number", value: next },
              };
            }
          }
          return IMPURE;
        }
        if (un.operator === SK.ExclamationToken) {
          const r = evalExpr(fileIdx, un.operand, stmtIdx, env, depth + 1);
          if (!r.pure) return IMPURE;
          const truth = isTruthyAbstract(r.abstractVal);
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "boolean",
            abstractVal: truth === undefined ? UNKNOWN_VAL : { tag: "boolean", value: !truth },
          };
        }
        if (
          un.operator === SK.MinusToken ||
          un.operator === SK.PlusToken ||
          un.operator === SK.TildeToken
        ) {
          const r = evalExpr(fileIdx, un.operand, stmtIdx, env, depth + 1);
          if (!r.pure) return IMPURE;
          if (r.primitiveKind === "number") {
            if (r.abstractVal.tag === "number") {
              const v =
                un.operator === SK.MinusToken
                  ? -r.abstractVal.value
                  : un.operator === SK.PlusToken
                    ? Number(r.abstractVal.value)
                    : ~r.abstractVal.value;
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "number",
                abstractVal: { tag: "number", value: v },
              };
            }
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "number",
              abstractVal: UNKNOWN_VAL,
            };
          }
          if (r.primitiveKind === "bigint" && un.operator !== SK.PlusToken) {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "bigint",
              abstractVal: UNKNOWN_VAL,
            };
          }
          return IMPURE;
        }
        return IMPURE;
      }

      case SK.PostfixUnaryExpression: {
        const un = expr as ts.PostfixUnaryExpression;
        if (
          stmtIdx < 0 &&
          env !== undefined &&
          (un.operator === SK.PlusPlusToken || un.operator === SK.MinusMinusToken)
        ) {
          const op = unwrapExpr(un.operand);
          if (ts.isIdentifier(op) && env.vals.has(op.text)) {
            const cur = env.vals.get(op.text)!;
            if (cur.tag === "number") {
              const next = un.operator === SK.PlusPlusToken ? cur.value + 1 : cur.value - 1;
              env.vals.set(op.text, { tag: "number", value: next });
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "number",
                abstractVal: cur,
              };
            }
          }
        }
        return IMPURE;
      }

      case SK.BinaryExpression: {
        const bin = expr as ts.BinaryExpression;
        const op = bin.operatorToken.kind;
        if (isAssignmentOperator(op)) return IMPURE;
        const left = evalExpr(fileIdx, bin.left, stmtIdx, env, depth + 1);
        if (!left.pure) return IMPURE;
        if (op === SK.AmpersandAmpersandToken) {
          const t = isTruthyAbstract(left.abstractVal);
          if (t === false) return left;
          const right = evalExpr(fileIdx, bin.right, stmtIdx, env, depth + 1);
          if (!right.pure) return IMPURE;
          return t === true ? right : PURE_UNKNOWN;
        }
        if (op === SK.BarBarToken) {
          const t = isTruthyAbstract(left.abstractVal);
          if (t === true) return left;
          const right = evalExpr(fileIdx, bin.right, stmtIdx, env, depth + 1);
          if (!right.pure) return IMPURE;
          return t === false ? right : PURE_UNKNOWN;
        }
        if (op === SK.QuestionQuestionToken) {
          if (left.abstractVal.tag === "null" || left.abstractVal.tag === "undefined") {
            return evalExpr(fileIdx, bin.right, stmtIdx, env, depth + 1);
          }
          if (left.abstractVal.tag !== "unknown") return left;
          const right = evalExpr(fileIdx, bin.right, stmtIdx, env, depth + 1);
          return right.pure ? PURE_UNKNOWN : IMPURE;
        }
        const right = evalExpr(fileIdx, bin.right, stmtIdx, env, depth + 1);
        if (!right.pure) return IMPURE;
        if (op === SK.EqualsEqualsEqualsToken || op === SK.ExclamationEqualsEqualsToken) {
          let av: AbstractVal = UNKNOWN_VAL;
          if (
            (left.abstractVal.tag === "string" && right.abstractVal.tag === "string") ||
            (left.abstractVal.tag === "number" && right.abstractVal.tag === "number") ||
            (left.abstractVal.tag === "boolean" && right.abstractVal.tag === "boolean")
          ) {
            const eq = left.abstractVal.value === right.abstractVal.value;
            av = { tag: "boolean", value: op === SK.EqualsEqualsEqualsToken ? eq : !eq };
          } else if (
            (left.abstractVal.tag === "undefined" && right.abstractVal.tag === "undefined") ||
            (left.abstractVal.tag === "null" && right.abstractVal.tag === "null")
          ) {
            av = { tag: "boolean", value: op === SK.EqualsEqualsEqualsToken };
          } else if (
            left.abstractVal.tag !== "unknown" &&
            right.abstractVal.tag !== "unknown" &&
            left.abstractVal.tag !== right.abstractVal.tag &&
            !(
              (left.abstractVal.tag === "number" && right.abstractVal.tag === "anyNumber") ||
              (left.abstractVal.tag === "anyNumber" && right.abstractVal.tag === "number") ||
              (left.abstractVal.tag === "string" && right.abstractVal.tag === "anyString") ||
              (left.abstractVal.tag === "anyString" && right.abstractVal.tag === "string")
            )
          ) {
            av = { tag: "boolean", value: op === SK.ExclamationEqualsEqualsToken };
          }
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "boolean",
            abstractVal: av,
          };
        }
        if (op === SK.InKeyword) {
          if (
            (left.primitiveKind === "string" ||
              left.primitiveKind === "number" ||
              left.primitiveKind === "symbol") &&
            (right.plainObj ||
              right.isObject ||
              right.abstractVal.tag === "plainObj" ||
              right.abstractVal.tag === "fn")
          ) {
            let av: AbstractVal = UNKNOWN_VAL;
            if (right.abstractVal.tag === "plainObj" && left.abstractVal.tag === "string") {
              if (right.abstractVal.props.has(left.abstractVal.value)) {
                av = { tag: "boolean", value: true };
              }
            }
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "boolean",
              abstractVal: av,
            };
          }
          return IMPURE;
        }
        if (op === SK.PlusToken) {
          if (left.primitiveKind === "string" && right.primitiveKind === "string") {
            const av: AbstractVal =
              left.abstractVal.tag === "string" && right.abstractVal.tag === "string"
                ? { tag: "string", value: left.abstractVal.value + right.abstractVal.value }
                : UNKNOWN_VAL;
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "string",
              abstractVal: av,
            };
          }
          if (left.primitiveKind === "number" && right.primitiveKind === "number") {
            const av: AbstractVal =
              left.abstractVal.tag === "number" && right.abstractVal.tag === "number"
                ? { tag: "number", value: left.abstractVal.value + right.abstractVal.value }
                : UNKNOWN_VAL;
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "number",
              abstractVal: av,
            };
          }
          if (left.primitiveKind === "bigint" && right.primitiveKind === "bigint") {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "bigint",
              abstractVal: UNKNOWN_VAL,
            };
          }
          if (
            (left.primitiveKind === "string" &&
              (right.primitiveKind === "number" ||
                right.primitiveKind === "boolean" ||
                right.primitiveKind === "null" ||
                right.primitiveKind === "undefined")) ||
            (right.primitiveKind === "string" &&
              (left.primitiveKind === "number" ||
                left.primitiveKind === "boolean" ||
                left.primitiveKind === "null" ||
                left.primitiveKind === "undefined"))
          ) {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "string",
              abstractVal: UNKNOWN_VAL,
            };
          }
          return IMPURE;
        }
        if (
          op === SK.MinusToken ||
          op === SK.AsteriskToken ||
          op === SK.SlashToken ||
          op === SK.PercentToken ||
          op === SK.AsteriskAsteriskToken ||
          op === SK.LessThanLessThanToken ||
          op === SK.GreaterThanGreaterThanToken ||
          op === SK.GreaterThanGreaterThanGreaterThanToken ||
          op === SK.AmpersandToken ||
          op === SK.BarToken ||
          op === SK.CaretToken
        ) {
          if (left.primitiveKind === "number" && right.primitiveKind === "number") {
            let av: AbstractVal = UNKNOWN_VAL;
            if (left.abstractVal.tag === "number" && right.abstractVal.tag === "number") {
              const l = left.abstractVal.value;
              const r = right.abstractVal.value;
              const v =
                op === SK.MinusToken
                  ? l - r
                  : op === SK.AsteriskToken
                    ? l * r
                    : op === SK.SlashToken
                      ? l / r
                      : op === SK.PercentToken
                        ? l % r
                        : op === SK.AsteriskAsteriskToken
                          ? l ** r
                          : op === SK.LessThanLessThanToken
                            ? l << r
                            : op === SK.GreaterThanGreaterThanToken
                              ? l >> r
                              : op === SK.GreaterThanGreaterThanGreaterThanToken
                                ? l >>> r
                                : op === SK.AmpersandToken
                                  ? l & r
                                  : op === SK.BarToken
                                    ? l | r
                                    : l ^ r;
              av = { tag: "number", value: v };
            }
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "number",
              abstractVal: av,
            };
          }
          if (
            left.primitiveKind === "bigint" &&
            right.primitiveKind === "bigint" &&
            op !== SK.SlashToken &&
            op !== SK.PercentToken &&
            op !== SK.AsteriskAsteriskToken &&
            op !== SK.GreaterThanGreaterThanGreaterThanToken
          ) {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "bigint",
              abstractVal: UNKNOWN_VAL,
            };
          }
          return IMPURE;
        }
        if (
          op === SK.LessThanToken ||
          op === SK.LessThanEqualsToken ||
          op === SK.GreaterThanToken ||
          op === SK.GreaterThanEqualsToken
        ) {
          if (left.abstractVal.tag === "number" && right.abstractVal.tag === "number") {
            const l = left.abstractVal.value;
            const r = right.abstractVal.value;
            const b =
              op === SK.LessThanToken
                ? l < r
                : op === SK.LessThanEqualsToken
                  ? l <= r
                  : op === SK.GreaterThanToken
                    ? l > r
                    : l >= r;
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "boolean",
              abstractVal: { tag: "boolean", value: b },
            };
          }
          if (
            (left.primitiveKind === "number" && right.primitiveKind === "number") ||
            (left.primitiveKind === "string" && right.primitiveKind === "string") ||
            (left.primitiveKind === "bigint" && right.primitiveKind === "bigint")
          ) {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "boolean",
              abstractVal: UNKNOWN_VAL,
            };
          }
          return IMPURE;
        }
        return IMPURE;
      }

      case SK.ConditionalExpression: {
        const cond = expr as ts.ConditionalExpression;
        const c = evalExpr(fileIdx, cond.condition, stmtIdx, env, depth + 1);
        if (!c.pure) return IMPURE;
        const t = isTruthyAbstract(c.abstractVal);
        if (t === true) {
          return evalExpr(fileIdx, cond.whenTrue, stmtIdx, env, depth + 1);
        }
        if (t === false) {
          return evalExpr(fileIdx, cond.whenFalse, stmtIdx, env, depth + 1);
        }
        const a = evalExpr(fileIdx, cond.whenTrue, stmtIdx, env, depth + 1);
        if (!a.pure) return IMPURE;
        const b = evalExpr(fileIdx, cond.whenFalse, stmtIdx, env, depth + 1);
        if (!b.pure) return IMPURE;
        return {
          pure: true,
          fresh: a.fresh && b.fresh,
          plainObj: a.plainObj && b.plainObj,
          abstractVal: UNKNOWN_VAL,
        };
      }

      case SK.TemplateExpression: {
        const tpl = expr as ts.TemplateExpression;
        for (let i = 0; i < tpl.templateSpans.length; i++) {
          const r = evalExpr(fileIdx, tpl.templateSpans[i].expression, stmtIdx, env, depth + 1);
          if (
            !r.pure ||
            (r.primitiveKind !== "string" &&
              r.primitiveKind !== "number" &&
              r.primitiveKind !== "boolean" &&
              r.primitiveKind !== "bigint" &&
              r.primitiveKind !== "null" &&
              r.primitiveKind !== "undefined")
          ) {
            return IMPURE;
          }
        }
        return {
          pure: true,
          fresh: false,
          plainObj: false,
          primitiveKind: "string",
          abstractVal: UNKNOWN_VAL,
        };
      }

      case SK.ArrayLiteralExpression: {
        const arr = expr as ts.ArrayLiteralExpression;
        for (let i = 0; i < arr.elements.length; i++) {
          const el = arr.elements[i];
          if (ts.isOmittedExpression(el)) continue;
          if (ts.isSpreadElement(el)) return IMPURE;
          const r = evalExpr(fileIdx, el, stmtIdx, env, depth + 1);
          if (!r.pure) return IMPURE;
        }
        return { pure: true, fresh: true, plainObj: false, abstractVal: UNKNOWN_VAL };
      }

      case SK.ObjectLiteralExpression: {
        const obj = expr as ts.ObjectLiteralExpression;
        let isPlain = true;
        const props = new Map<string, AbstractVal>();
        const methods = new Map<string, ReturnedFn>();
        for (let i = 0; i < obj.properties.length; i++) {
          const prop = obj.properties[i];
          if (ts.isSpreadAssignment(prop)) {
            const sr = evalExpr(fileIdx, prop.expression, stmtIdx, env, depth + 1);
            if (!sr.pure || !sr.plainObj) return IMPURE;
            if (sr.abstractVal.tag === "plainObj") {
              for (const [k, v] of sr.abstractVal.props) props.set(k, v);
              if (sr.abstractVal.methods !== undefined) {
                for (const [k, m] of sr.abstractVal.methods) methods.set(k, m as ReturnedFn);
              }
            }
            continue;
          }
          let computedStrKey: string | undefined;
          if (prop.name !== undefined && ts.isComputedPropertyName(prop.name)) {
            const kr = evalExpr(fileIdx, prop.name.expression, stmtIdx, env, depth + 1);
            if (!kr.pure) return IMPURE;
            if (
              kr.primitiveKind !== "string" &&
              kr.primitiveKind !== "number" &&
              kr.primitiveKind !== "symbol"
            ) {
              return IMPURE;
            }
            if (kr.abstractVal.tag === "string") computedStrKey = kr.abstractVal.value;
          }
          if (ts.isPropertyAssignment(prop)) {
            const vr = evalExpr(fileIdx, prop.initializer, stmtIdx, env, depth + 1);
            if (!vr.pure) return IMPURE;
            const pKey =
              computedStrKey ??
              (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
                ? prop.name.text
                : undefined);
            if (pKey !== undefined) {
              props.set(pKey, vr.abstractVal);
              if (vr.returnedFn !== undefined) methods.set(pKey, vr.returnedFn);
            }
          } else if (ts.isShorthandPropertyAssignment(prop)) {
            const vr = evalExpr(fileIdx, prop.name, stmtIdx, env, depth + 1);
            if (!vr.pure) return IMPURE;
            props.set(prop.name.text, vr.abstractVal);
            if (vr.returnedFn !== undefined) methods.set(prop.name.text, vr.returnedFn);
          } else if (ts.isMethodDeclaration(prop)) {
            const pKey =
              computedStrKey ??
              (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)
                ? prop.name.text
                : undefined);
            if (pKey !== undefined) {
              props.set(pKey, { tag: "fn" });
              methods.set(pKey, { fileIdx, node: prop, closureEnv: snapshotEnv(env) });
            }
          } else if (ts.isGetAccessorDeclaration(prop) || ts.isSetAccessorDeclaration(prop)) {
            isPlain = false;
          } else {
            return IMPURE;
          }
        }
        return {
          pure: true,
          fresh: true,
          plainObj: isPlain,
          isObject: true,
          abstractVal: isPlain
            ? { tag: "plainObj", props, methods: methods.size > 0 ? methods : undefined }
            : UNKNOWN_VAL,
        };
      }

      case SK.PropertyAccessExpression: {
        const pa = expr as ts.PropertyAccessExpression;
        const propName = pa.name.text;
        const objExpr = unwrapExpr(pa.expression);

        // Namespace access: ns.prop
        if (ts.isIdentifier(objExpr)) {
          const imp = ast.imports.get(objExpr.text);
          if (imp !== undefined && imp.importedName === "*") {
            const t = files[fileIdx].targets.get(imp.specifier);
            if (t === undefined || t <= 0) return IMPURE;
            const targetIdx = t - 1;
            const resolved = resolveExportTarget(targetIdx, propName, new Set());
            if (
              stmtIdx >= 0 &&
              sccId[targetIdx] === sccId[fileIdx] &&
              !(resolved?.isHoisted === true)
            ) {
              return IMPURE;
            }
            if (resolved !== undefined) {
              if (resolved.binding.kind === "function") {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  abstractVal: { tag: "fn" },
                  returnedFn: { fileIdx: resolved.fileIdx, node: resolved.binding.node },
                };
              }
              if (
                resolved.binding.kind === "var" &&
                resolved.binding.isConst &&
                !resolved.binding.isReassigned &&
                resolved.binding.init !== undefined
              ) {
                return evalTopLevelBinding(resolved.fileIdx, propName, resolved.binding, depth + 1);
              }
            }
            return PURE_UNKNOWN;
          }
          // Well-known symbols: Symbol.iterator, Symbol.toStringTag, etc.
          if (
            objExpr.text === "Symbol" &&
            !anyMutatesBuiltins &&
            !ast.declToStmts.has("Symbol") &&
            !ast.imports.has("Symbol") &&
            WELL_KNOWN_SYMBOLS.has(propName)
          ) {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "symbol",
              abstractVal: UNKNOWN_VAL,
            };
          }
          // Known built-in static properties (Number.MAX_SAFE_INTEGER, Math.PI, Object.prototype, globalThis.Array, etc.)
          if (
            !anyMutatesBuiltins &&
            !ast.declToStmts.has(objExpr.text) &&
            !ast.imports.has(objExpr.text) &&
            (objExpr.text === "Number" ||
              objExpr.text === "Math" ||
              objExpr.text === "Object" ||
              objExpr.text === "Array" ||
              objExpr.text === "String" ||
              objExpr.text === "Function" ||
              objExpr.text === "Promise" ||
              objExpr.text === "Date" ||
              objExpr.text === "Reflect" ||
              objExpr.text === "JSON" ||
              objExpr.text === "Error" ||
              (objExpr.text === "globalThis" &&
                (KNOWN_PURE_GLOBALS.has(propName) ||
                  propName === "setImmediate" ||
                  propName === "scheduler")))
          ) {
            if (propName === "prototype") {
              return { pure: true, fresh: false, plainObj: true, abstractVal: UNKNOWN_VAL };
            }
            if (objExpr.text === "globalThis" && KNOWN_PURE_GLOBALS.has(propName)) {
              return { pure: true, fresh: false, plainObj: true, abstractVal: UNKNOWN_VAL };
            }
            return PURE_UNKNOWN;
          }
          // arguments.length inside function body
          if (stmtIdx < 0 && objExpr.text === "arguments" && propName === "length") {
            const argLen = env?.vals.get("arguments.length");
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "number",
              abstractVal: argLen ?? UNKNOWN_VAL,
            };
          }
        }

        const objRes = evalExpr(fileIdx, objExpr, stmtIdx, env, depth + 1);
        if (!objRes.pure) return IMPURE;

        if (objRes.abstractVal.tag === "string" && propName === "length") {
          return {
            pure: true,
            fresh: false,
            plainObj: false,
            primitiveKind: "number",
            abstractVal: { tag: "number", value: objRes.abstractVal.value.length },
          };
        }

        // Optional chaining on null/undefined
        if (pa.questionDotToken !== undefined) {
          if (objRes.abstractVal.tag === "null" || objRes.abstractVal.tag === "undefined") {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "undefined",
              abstractVal: { tag: "undefined" },
            };
          }
          if (objRes.abstractVal.tag === "plainObj") {
            const pv = objRes.abstractVal.props.get(propName) ?? { tag: "undefined" as const };
            return {
              pure: true,
              fresh: false,
              plainObj: pv.tag === "plainObj",
              primitiveKind: pv.tag === "undefined" ? "undefined" : undefined,
              abstractVal: pv,
            };
          }
          if (objRes.plainObj) return PURE_UNKNOWN;
          return IMPURE;
        }

        if (objRes.abstractVal.tag === "plainObj") {
          const pv = objRes.abstractVal.props.get(propName) ?? { tag: "undefined" as const };
          const mf = objRes.abstractVal.methods?.get(propName) as ReturnedFn | undefined;
          return {
            pure: true,
            fresh: false,
            plainObj: pv.tag === "plainObj",
            primitiveKind:
              pv.tag === "number" ||
              pv.tag === "string" ||
              pv.tag === "boolean" ||
              pv.tag === "null" ||
              pv.tag === "undefined"
                ? pv.tag
                : undefined,
            abstractVal: pv,
            returnedFn: mf,
          };
        }
        if (objRes.abstractVal.tag === "fn" && objRes.abstractVal.protoMethods !== undefined) {
          const mf = objRes.abstractVal.protoMethods.get(propName) as ReturnedFn | undefined;
          if (mf !== undefined) {
            return {
              pure: true,
              fresh: false,
              plainObj: false,
              abstractVal: { tag: "fn" },
              returnedFn: mf,
            };
          }
        }
        if (objRes.plainObj || objRes.fresh || objRes.abstractVal.tag === "fn") {
          return PURE_UNKNOWN;
        }
        return IMPURE;
      }

      case SK.ElementAccessExpression: {
        const ea = expr as ts.ElementAccessExpression;
        const objExpr = unwrapExpr(ea.expression);
        // arguments[0], arguments[1], ...
        if (stmtIdx < 0 && ts.isIdentifier(objExpr) && objExpr.text === "arguments") {
          const idxRes = evalExpr(fileIdx, ea.argumentExpression, stmtIdx, env, depth + 1);
          if (idxRes.pure && idxRes.abstractVal.tag === "number") {
            const av = env?.vals.get(`arguments.${idxRes.abstractVal.value}`) ?? {
              tag: "undefined" as const,
            };
            return { pure: true, fresh: false, plainObj: av.tag === "plainObj", abstractVal: av };
          }
          return idxRes.pure ? PURE_UNKNOWN : IMPURE;
        }
        const objRes = evalExpr(fileIdx, objExpr, stmtIdx, env, depth + 1);
        if (!objRes.pure || (!objRes.plainObj && !objRes.fresh)) return IMPURE;
        const keyRes = evalExpr(fileIdx, ea.argumentExpression, stmtIdx, env, depth + 1);
        if (!keyRes.pure) return IMPURE;
        if (
          keyRes.primitiveKind !== "string" &&
          keyRes.primitiveKind !== "number" &&
          keyRes.primitiveKind !== "symbol"
        ) {
          return IMPURE;
        }
        if (objRes.abstractVal.tag === "plainObj") {
          const propKey =
            keyRes.abstractVal.tag === "string"
              ? keyRes.abstractVal.value
              : keyRes.abstractVal.tag === "number"
                ? String(keyRes.abstractVal.value)
                : undefined;
          if (propKey !== undefined) {
            const av = objRes.abstractVal.props.get(propKey) ?? { tag: "undefined" as const };
            return {
              pure: true,
              fresh: false,
              plainObj: av.tag === "plainObj",
              primitiveKind:
                av.tag === "number" ||
                av.tag === "string" ||
                av.tag === "boolean" ||
                av.tag === "null" ||
                av.tag === "undefined"
                  ? av.tag
                  : undefined,
              abstractVal: av,
            };
          }
        }
        return PURE_UNKNOWN;
      }

      case SK.NewExpression: {
        const ne = expr as ts.NewExpression;
        const callee = unwrapExpr(ne.expression);
        const rawArgs = ne.arguments ?? [];
        const argResults: PureEvalResult[] = [];
        for (let i = 0; i < rawArgs.length; i++) {
          if (ts.isSpreadElement(rawArgs[i])) return IMPURE;
          const ar = evalExpr(fileIdx, rawArgs[i], stmtIdx, env, depth + 1);
          if (!ar.pure) return IMPURE;
          argResults.push(ar);
        }
        if (
          !anyMutatesBuiltins &&
          ts.isIdentifier(callee) &&
          !ast.declToStmts.has(callee.text) &&
          !ast.imports.has(callee.text)
        ) {
          if (PURE_ZERO_ARG_CTORS.has(callee.text) && argResults.length === 0) {
            const bk =
              callee.text === "Map" ||
              callee.text === "Set" ||
              callee.text === "WeakMap" ||
              callee.text === "WeakSet"
                ? callee.text
                : undefined;
            return {
              pure: true,
              fresh: true,
              plainObj: callee.text === "Object",
              isObject: true,
              builtinKind: bk,
              abstractVal: UNKNOWN_VAL,
            };
          }
          if (callee.text === "TextEncoder" && argResults.length === 0) {
            return {
              pure: true,
              fresh: true,
              plainObj: false,
              isObject: true,
              abstractVal: UNKNOWN_VAL,
            };
          }
          if (
            callee.text === "ArrayBuffer" &&
            argResults.length === 1 &&
            argResults[0].abstractVal.tag === "number" &&
            Number.isInteger(argResults[0].abstractVal.value) &&
            argResults[0].abstractVal.value >= 0 &&
            argResults[0].abstractVal.value <= 1048576
          ) {
            return {
              pure: true,
              fresh: true,
              plainObj: false,
              isObject: true,
              builtinKind: "ArrayBuffer",
              abstractVal: UNKNOWN_VAL,
            };
          }
          if (
            callee.text === "DataView" &&
            argResults.length === 1 &&
            argResults[0].builtinKind === "ArrayBuffer"
          ) {
            return {
              pure: true,
              fresh: true,
              plainObj: false,
              isObject: true,
              abstractVal: UNKNOWN_VAL,
            };
          }
          if (callee.text === "TextDecoder" && argResults.length <= 2) {
            const encOk =
              argResults.length === 0 ||
              argResults[0].primitiveKind === "undefined" ||
              (argResults[0].abstractVal.tag === "string" &&
                (argResults[0].abstractVal.value.toLowerCase() === "utf-8" ||
                  argResults[0].abstractVal.value.toLowerCase() === "utf8"));
            const optOk =
              argResults.length < 2 ||
              argResults[1].primitiveKind === "undefined" ||
              argResults[1].plainObj;
            if (encOk && optOk) {
              return {
                pure: true,
                fresh: true,
                plainObj: false,
                isObject: true,
                abstractVal: UNKNOWN_VAL,
              };
            }
          }
        }
        // User class or constructor function (top-level or closure-captured, e.g. `new PrimitiveImpl(value)`)
        const resolved = resolveBindingExpr(fileIdx, callee, stmtIdx);
        if (resolved !== undefined) {
          if (resolved.binding.kind === "class") {
            return evalNewClass(resolved.fileIdx, resolved.binding.node, argResults, depth + 1);
          }
          if (resolved.binding.kind === "function") {
            return evalUserCall(
              { fileIdx: resolved.fileIdx, node: resolved.binding.node },
              argResults,
              true,
              depth + 1,
            );
          }
        }
        const calleeRes = evalExpr(fileIdx, callee, stmtIdx, env, depth + 1);
        if (calleeRes.pure && calleeRes.returnedFn !== undefined) {
          return evalUserCall(calleeRes.returnedFn, argResults, true, depth + 1);
        }
        return IMPURE;
      }

      case SK.CallExpression: {
        const call = expr as ts.CallExpression;
        const callee = unwrapExpr(call.expression);
        const rawArgs = call.arguments;
        const argResults: PureEvalResult[] = [];
        for (let i = 0; i < rawArgs.length; i++) {
          if (ts.isSpreadElement(rawArgs[i])) return IMPURE;
          const ar = evalExpr(fileIdx, rawArgs[i], stmtIdx, env, depth + 1);
          if (!ar.pure) return IMPURE;
          argResults.push(ar);
        }

        // Built-in pure calls (only when no file in graph mutates built-ins)
        if (!anyMutatesBuiltins) {
          if (ts.isPropertyAccessExpression(callee)) {
            const method = callee.name.text;
            if (method === "charCodeAt" && argResults.length === 1) {
              const strRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (
                strRes.pure &&
                strRes.abstractVal.tag === "string" &&
                argResults[0].abstractVal.tag === "number"
              ) {
                const code = strRes.abstractVal.value.charCodeAt(argResults[0].abstractVal.value);
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "number",
                  abstractVal: { tag: "number", value: code },
                };
              }
              if (
                strRes.pure &&
                strRes.primitiveKind === "string" &&
                argResults[0].primitiveKind === "number"
              ) {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "number",
                  abstractVal: { tag: "anyNumber" },
                };
              }
            }
            // Safe primitive String/Number prototype methods
            if (method === "toString" && argResults.length <= 1) {
              const numRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (numRes.pure && numRes.primitiveKind === "number") {
                const radixOk =
                  argResults.length === 0 ||
                  argResults[0].primitiveKind === "undefined" ||
                  (argResults[0].abstractVal.tag === "number" &&
                    Number.isInteger(argResults[0].abstractVal.value) &&
                    argResults[0].abstractVal.value >= 2 &&
                    argResults[0].abstractVal.value <= 36);
                if (radixOk) {
                  return {
                    pure: true,
                    fresh: false,
                    plainObj: false,
                    primitiveKind: "string",
                    abstractVal: UNKNOWN_VAL,
                  };
                }
              }
            }
            if (method === "padStart" && argResults.length >= 1 && argResults.length <= 2) {
              const strRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (
                strRes.pure &&
                strRes.primitiveKind === "string" &&
                argResults[0].abstractVal.tag === "number" &&
                argResults[0].abstractVal.value >= 0 &&
                argResults[0].abstractVal.value <= 256 &&
                (argResults.length === 1 ||
                  argResults[1].primitiveKind === "string" ||
                  argResults[1].primitiveKind === "undefined")
              ) {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "string",
                  abstractVal: UNKNOWN_VAL,
                };
              }
            }
            if (
              (method === "toLowerCase" || method === "toUpperCase" || method === "trim") &&
              argResults.length === 0
            ) {
              const strRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (strRes.pure && strRes.primitiveKind === "string") {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "string",
                  abstractVal: { tag: "anyString" },
                };
              }
            }
            if (method === "indexOf" && argResults.length >= 1 && argResults.length <= 2) {
              const strRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (
                strRes.pure &&
                strRes.primitiveKind === "string" &&
                argResults[0].primitiveKind === "string" &&
                (argResults.length === 1 ||
                  argResults[1].primitiveKind === "number" ||
                  argResults[1].primitiveKind === "undefined")
              ) {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "number",
                  abstractVal: UNKNOWN_VAL,
                };
              }
            }
            // Array.prototype.slice.call(arguments)
            if (method === "call" && argResults.length === 1) {
              const fnExpr = unwrapExpr(callee.expression);
              if (
                ts.isPropertyAccessExpression(fnExpr) &&
                fnExpr.name.text === "slice" &&
                ts.isPropertyAccessExpression(fnExpr.expression) &&
                fnExpr.expression.name.text === "prototype" &&
                ts.isIdentifier(fnExpr.expression.expression) &&
                fnExpr.expression.expression.text === "Array" &&
                !ast.declToStmts.has("Array") &&
                !ast.imports.has("Array") &&
                argResults[0].plainObj
              ) {
                return { pure: true, fresh: true, plainObj: false, abstractVal: UNKNOWN_VAL };
              }
            }
            // Fresh Map.set(k, v) / fresh Set.add(v) / WeakSet.add(freshObj) / WeakMap.set(freshObj, v)
            if (method === "set" && argResults.length === 2) {
              const recvRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (recvRes.pure && recvRes.builtinKind === "Map" && recvRes.fresh) {
                return recvRes;
              }
              if (
                recvRes.pure &&
                recvRes.builtinKind === "WeakMap" &&
                argResults[0].fresh &&
                (argResults[0].plainObj || argResults[0].abstractVal.tag === "fn")
              ) {
                return recvRes;
              }
            }
            if (method === "add" && argResults.length === 1) {
              const recvRes = evalExpr(fileIdx, callee.expression, stmtIdx, env, depth + 1);
              if (recvRes.pure && recvRes.builtinKind === "Set" && recvRes.fresh) {
                return recvRes;
              }
              if (
                recvRes.pure &&
                recvRes.builtinKind === "WeakSet" &&
                argResults[0].fresh &&
                (argResults[0].plainObj || argResults[0].abstractVal.tag === "fn")
              ) {
                return recvRes;
              }
            }
          }
          if (
            ts.isIdentifier(callee) &&
            !ast.declToStmts.has(callee.text) &&
            !ast.imports.has(callee.text)
          ) {
            if (callee.text === "Symbol") {
              if (
                argResults.length === 0 ||
                (argResults.length === 1 &&
                  (argResults[0].primitiveKind === "string" ||
                    argResults[0].primitiveKind === "number" ||
                    argResults[0].primitiveKind === "undefined"))
              ) {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "symbol",
                  abstractVal: UNKNOWN_VAL,
                };
              }
              return IMPURE;
            }
            if (callee.text === "BigInt" && argResults.length === 1) {
              const a = argResults[0].abstractVal;
              if (a.tag === "number" && Number.isInteger(a.value)) {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "bigint",
                  abstractVal: UNKNOWN_VAL,
                };
              }
              if (
                a.tag === "string" &&
                /^-?(?:0|[1-9]\d*|0x[0-9a-fA-F]+|0b[01]+|0o[0-7]+)$/.test(a.value.trim())
              ) {
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "bigint",
                  abstractVal: UNKNOWN_VAL,
                };
              }
              return IMPURE;
            }
            if (
              callee.text === "isNaN" &&
              argResults.length === 1 &&
              argResults[0].primitiveKind === "number"
            ) {
              const b =
                argResults[0].abstractVal.tag === "number"
                  ? Number.isNaN(argResults[0].abstractVal.value)
                  : undefined;
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "boolean",
                abstractVal: b === undefined ? UNKNOWN_VAL : { tag: "boolean", value: b },
              };
            }
            if (
              callee.text === "isFinite" &&
              argResults.length === 1 &&
              argResults[0].primitiveKind === "number"
            ) {
              const b =
                argResults[0].abstractVal.tag === "number"
                  ? Number.isFinite(argResults[0].abstractVal.value)
                  : undefined;
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "boolean",
                abstractVal: b === undefined ? UNKNOWN_VAL : { tag: "boolean", value: b },
              };
            }
          }

          if (
            ts.isPropertyAccessExpression(callee) &&
            ts.isIdentifier(callee.expression) &&
            !ast.declToStmts.has(callee.expression.text) &&
            !ast.imports.has(callee.expression.text)
          ) {
            const recv = callee.expression.text;
            const method = callee.name.text;
            if (
              recv === "String" &&
              method === "fromCharCode" &&
              argResults.every((a) => a.primitiveKind === "number")
            ) {
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "string",
                abstractVal: UNKNOWN_VAL,
              };
            }
            if (
              (recv === "Array" || recv === "Uint8Array") &&
              method === "from" &&
              argResults.length === 2
            ) {
              const src = argResults[0].abstractVal;
              const mapper = argResults[1].returnedFn;
              if (mapper !== undefined) {
                if (src.tag === "plainObj") {
                  const lenAv = src.props.get("length");
                  if (
                    lenAv !== undefined &&
                    lenAv.tag === "number" &&
                    Number.isInteger(lenAv.value) &&
                    lenAv.value >= 0 &&
                    lenAv.value <= 4096
                  ) {
                    const testRes = evalUserCall(
                      mapper,
                      [
                        {
                          pure: true,
                          fresh: false,
                          plainObj: false,
                          primitiveKind: "undefined",
                          abstractVal: { tag: "undefined" },
                        },
                        {
                          pure: true,
                          fresh: false,
                          plainObj: false,
                          primitiveKind: "number",
                          abstractVal: { tag: "anyNumber" },
                        },
                      ],
                      false,
                      depth + 1,
                    );
                    if (testRes.pure) {
                      return {
                        pure: true,
                        fresh: true,
                        plainObj: false,
                        isObject: true,
                        abstractVal: UNKNOWN_VAL,
                      };
                    }
                  }
                } else if (src.tag === "string" && src.value.length <= 4096) {
                  const testRes = evalUserCall(
                    mapper,
                    [
                      {
                        pure: true,
                        fresh: false,
                        plainObj: false,
                        primitiveKind: "string",
                        abstractVal: { tag: "anyString" },
                      },
                      {
                        pure: true,
                        fresh: false,
                        plainObj: false,
                        primitiveKind: "number",
                        abstractVal: { tag: "anyNumber" },
                      },
                    ],
                    false,
                    depth + 1,
                  );
                  if (testRes.pure) {
                    return {
                      pure: true,
                      fresh: true,
                      plainObj: false,
                      isObject: true,
                      abstractVal: UNKNOWN_VAL,
                    };
                  }
                }
              }
            }
            if (
              recv === "Symbol" &&
              method === "for" &&
              argResults.length === 1 &&
              argResults[0].primitiveKind === "string"
            ) {
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "symbol",
                abstractVal: UNKNOWN_VAL,
              };
            }
            if (
              recv === "Number" &&
              (method === "isInteger" ||
                method === "isNaN" ||
                method === "isFinite" ||
                method === "isSafeInteger") &&
              argResults.length === 1
            ) {
              const av = argResults[0].abstractVal;
              let b: boolean | undefined;
              if (av.tag === "number") {
                b =
                  method === "isInteger"
                    ? Number.isInteger(av.value)
                    : method === "isNaN"
                      ? Number.isNaN(av.value)
                      : method === "isFinite"
                        ? Number.isFinite(av.value)
                        : Number.isSafeInteger(av.value);
              } else if (av.tag !== "unknown") {
                b = false;
              }
              return {
                pure: true,
                fresh: false,
                plainObj: false,
                primitiveKind: "boolean",
                abstractVal: b === undefined ? UNKNOWN_VAL : { tag: "boolean", value: b },
              };
            }
            if (recv === "Object") {
              if (method === "create" && (argResults.length === 1 || argResults.length === 2)) {
                const descOk =
                  argResults.length === 1 ||
                  argResults[1].primitiveKind === "undefined" ||
                  argResults[1].plainObj ||
                  argResults[1].isObject;
                if (
                  descOk &&
                  (argResults[0].primitiveKind === "null" ||
                    argResults[0].plainObj ||
                    argResults[0].isObject ||
                    argResults[0].fresh)
                ) {
                  const protoAv = argResults[0].abstractVal;
                  const props =
                    protoAv.tag === "plainObj"
                      ? new Map(protoAv.props)
                      : new Map<string, AbstractVal>();
                  const methods =
                    protoAv.tag === "plainObj" && protoAv.methods !== undefined
                      ? new Map(protoAv.methods)
                      : undefined;
                  return {
                    pure: true,
                    fresh: true,
                    plainObj: argResults[0].primitiveKind === "null" || argResults[0].plainObj,
                    isObject: true,
                    abstractVal: { tag: "plainObj", props, methods },
                  };
                }
              }
              if (method === "freeze" && argResults.length === 1 && argResults[0].fresh) {
                return argResults[0];
              }
              if (
                method === "assign" &&
                argResults.length >= 1 &&
                argResults[0].fresh &&
                argResults[0].plainObj
              ) {
                let allPlain = true;
                const mergedProps = new Map<string, AbstractVal>();
                const mergedMethods = new Map<string, unknown>();
                if (argResults[0].abstractVal.tag === "plainObj") {
                  for (const [k, v] of argResults[0].abstractVal.props) mergedProps.set(k, v);
                  if (argResults[0].abstractVal.methods !== undefined) {
                    for (const [k, m] of argResults[0].abstractVal.methods) mergedMethods.set(k, m);
                  }
                }
                for (let i = 1; i < argResults.length; i++) {
                  if (
                    !argResults[i].plainObj &&
                    argResults[i].primitiveKind !== "null" &&
                    argResults[i].primitiveKind !== "undefined"
                  ) {
                    allPlain = false;
                    break;
                  }
                  const av = argResults[i].abstractVal;
                  if (av.tag === "plainObj") {
                    for (const [k, v] of av.props) mergedProps.set(k, v);
                    if (av.methods !== undefined) {
                      for (const [k, m] of av.methods) mergedMethods.set(k, m);
                    }
                  }
                }
                if (allPlain) {
                  return {
                    pure: true,
                    fresh: true,
                    plainObj: true,
                    abstractVal: {
                      tag: "plainObj",
                      props: mergedProps,
                      methods: mergedMethods.size > 0 ? mergedMethods : undefined,
                    },
                  };
                }
              }
              if (method === "is" && argResults.length === 2) {
                let b: boolean | undefined;
                const la = argResults[0].abstractVal;
                const ra = argResults[1].abstractVal;
                if (la.tag === "number" && ra.tag === "number") b = Object.is(la.value, ra.value);
                else if (la.tag === "string" && ra.tag === "string") b = la.value === ra.value;
                else if (la.tag === "boolean" && ra.tag === "boolean") b = la.value === ra.value;
                return {
                  pure: true,
                  fresh: false,
                  plainObj: false,
                  primitiveKind: "boolean",
                  abstractVal: b === undefined ? UNKNOWN_VAL : { tag: "boolean", value: b },
                };
              }
              if (
                method === "getOwnPropertyDescriptor" &&
                argResults.length === 2 &&
                (argResults[0].plainObj ||
                  argResults[0].fresh ||
                  argResults[0].isObject ||
                  argResults[0].abstractVal.tag === "fn" ||
                  (ts.isIdentifier(unwrapExpr(rawArgs[0])) &&
                    KNOWN_PURE_GLOBALS.has((unwrapExpr(rawArgs[0]) as ts.Identifier).text) &&
                    !ast.declToStmts.has((unwrapExpr(rawArgs[0]) as ts.Identifier).text) &&
                    !ast.imports.has((unwrapExpr(rawArgs[0]) as ts.Identifier).text))) &&
                (argResults[1].primitiveKind === "string" ||
                  argResults[1].primitiveKind === "number" ||
                  argResults[1].primitiveKind === "symbol")
              ) {
                return { pure: true, fresh: true, plainObj: true, abstractVal: UNKNOWN_VAL };
              }
              if (
                method === "defineProperty" &&
                argResults.length === 3 &&
                argResults[0].fresh &&
                (argResults[1].primitiveKind === "string" ||
                  argResults[1].primitiveKind === "number" ||
                  argResults[1].primitiveKind === "symbol") &&
                (argResults[2].plainObj || argResults[2].fresh)
              ) {
                return argResults[0];
              }
              if (
                method === "setPrototypeOf" &&
                argResults.length === 2 &&
                argResults[0].fresh &&
                (argResults[1].primitiveKind === "null" ||
                  argResults[1].plainObj ||
                  argResults[1].fresh)
              ) {
                const protoVal = argResults[1].abstractVal;
                if (
                  env !== undefined &&
                  protoVal.tag === "plainObj" &&
                  protoVal.methods !== undefined &&
                  argResults[0].abstractVal.tag === "fn"
                ) {
                  const targetArg = unwrapExpr(rawArgs[0]);
                  if (ts.isIdentifier(targetArg) && env.fresh.has(targetArg.text)) {
                    env.vals.set(targetArg.text, { tag: "fn", protoMethods: protoVal.methods });
                  }
                }
                return argResults[0];
              }
            }
          }
        }

        // super(...) inside a subclass constructor
        if (callee.kind === SK.SuperKeyword && env?.superClass !== undefined) {
          const sr = evalNewClass(
            env.superClass.fileIdx,
            env.superClass.cls,
            argResults,
            depth + 1,
          );
          return sr.pure
            ? { pure: true, fresh: true, plainObj: true, isObject: true, abstractVal: UNKNOWN_VAL }
            : IMPURE;
        }

        // Unified user function call: handles IIFE, local fn, closure-returned fn (dual/Service/makePrimitive),
        // module-level fn, namespace `ns.fn`, and chained `foo(...)(...)`!
        const calleeRes = evalExpr(fileIdx, callee, stmtIdx, env, depth + 1);
        if (calleeRes.pure && calleeRes.returnedFn !== undefined) {
          return evalUserCall(calleeRes.returnedFn, argResults, false, depth + 1);
        }

        return IMPURE;
      }

      default:
        return IMPURE;
    }
  };

  const evalTopLevelBinding = (
    fileIdx: number,
    name: string,
    binding: Extract<TopLevelBinding, { kind: "var" }>,
    _depth: number,
  ): PureEvalResult => {
    const key = `${fileIdx}\0${name}`;
    const cached = bindingEvalCache.get(key);
    if (cached !== undefined) return cached;
    if (bindingEvalActive.has(key)) return PURE_UNKNOWN;
    if (binding.init === undefined) return PURE_UNKNOWN;
    bindingEvalActive.add(key);
    const res = evalExpr(fileIdx, binding.init, binding.stmtIdx, undefined, 0);
    bindingEvalActive.delete(key);
    const stored: PureEvalResult = res.pure
      ? {
          pure: true,
          fresh: false,
          plainObj: res.plainObj,
          isObject: res.isObject,
          primitiveKind: res.primitiveKind,
          builtinKind: res.builtinKind,
          abstractVal: res.abstractVal,
          returnedFn: res.returnedFn,
        }
      : PURE_UNKNOWN;
    bindingEvalCache.set(key, stored);
    return stored;
  };

  const evalClassPure = (
    fileIdx: number,
    cls: ts.ClassLikeDeclaration,
    stmtIdx: number,
    env: CallEnv | undefined,
    depth: number,
  ): PureEvalResult => {
    if (cls.heritageClauses !== undefined) {
      for (let i = 0; i < cls.heritageClauses.length; i++) {
        const hc = cls.heritageClauses[i];
        if (hc.token !== SK.ExtendsKeyword) continue;
        for (let j = 0; j < hc.types.length; j++) {
          const baseRes = evalExpr(fileIdx, hc.types[j].expression, stmtIdx, env, depth + 1);
          if (!baseRes.pure) return IMPURE;
          if (baseRes.abstractVal.tag !== "fn" && baseRes.abstractVal.tag !== "null") {
            const baseExpr = unwrapExpr(hc.types[j].expression);
            const isBuiltinClass =
              !anyMutatesBuiltins &&
              ts.isIdentifier(baseExpr) &&
              KNOWN_PURE_GLOBALS.has(baseExpr.text) &&
              !asts[fileIdx]?.declToStmts.has(baseExpr.text) &&
              !asts[fileIdx]?.imports.has(baseExpr.text);
            if (!isBuiltinClass) return IMPURE;
          }
        }
      }
    }
    for (let i = 0; i < cls.members.length; i++) {
      const m = cls.members[i];
      if (ts.isClassStaticBlockDeclaration(m)) return IMPURE;
      if (m.name !== undefined && ts.isComputedPropertyName(m.name)) {
        const kr = evalExpr(fileIdx, m.name.expression, stmtIdx, env, depth + 1);
        if (!kr.pure) return IMPURE;
        if (
          kr.primitiveKind !== "string" &&
          kr.primitiveKind !== "number" &&
          kr.primitiveKind !== "symbol"
        ) {
          return IMPURE;
        }
      }
      if (ts.isPropertyDeclaration(m) && ts.canHaveModifiers(m)) {
        const mods = ts.getModifiers(m);
        const isStatic = mods !== undefined && mods.some((mod) => mod.kind === SK.StaticKeyword);
        if (isStatic && m.initializer !== undefined) {
          const ir = evalExpr(fileIdx, m.initializer, stmtIdx, env, depth + 1);
          if (!ir.pure) return IMPURE;
        }
      }
    }
    return { pure: true, fresh: true, plainObj: false, abstractVal: { tag: "fn" } };
  };

  const evalNewClass = (
    fileIdx: number,
    cls: ts.ClassDeclaration,
    argResults: readonly PureEvalResult[],
    depth: number,
  ): PureEvalResult => {
    if (depth > 18) return IMPURE;
    let superClass: { readonly fileIdx: number; readonly cls: ts.ClassDeclaration } | undefined;
    if (cls.heritageClauses !== undefined && cls.heritageClauses.length > 0) {
      for (let i = 0; i < cls.heritageClauses.length; i++) {
        const hc = cls.heritageClauses[i];
        if (hc.token !== SK.ExtendsKeyword) continue;
        if (hc.types.length !== 1) return IMPURE;
        const base = resolveBindingExpr(fileIdx, hc.types[0].expression, -1);
        if (base === undefined || base.binding.kind !== "class") return IMPURE;
        superClass = { fileIdx: base.fileIdx, cls: base.binding.node };
      }
    }
    let ctor: ts.ConstructorDeclaration | undefined;
    const thisEnv: CallEnv = {
      fresh: new Set(["this"]),
      plainObjs: new Set(["this"]),
      vals: new Map(),
      fns: new Map(),
    };
    for (let i = 0; i < cls.members.length; i++) {
      const m = cls.members[i];
      if (ts.isConstructorDeclaration(m)) {
        ctor = m;
      } else if (ts.isPropertyDeclaration(m)) {
        const mods = ts.canHaveModifiers(m) ? ts.getModifiers(m) : undefined;
        const isStatic = mods !== undefined && mods.some((mod) => mod.kind === SK.StaticKeyword);
        if (!isStatic && m.initializer !== undefined) {
          const ir = evalExpr(fileIdx, m.initializer, -1, thisEnv, depth + 1);
          if (!ir.pure) return IMPURE;
        }
      }
    }
    if (ctor === undefined) {
      if (superClass !== undefined) {
        const sr = evalNewClass(superClass.fileIdx, superClass.cls, argResults, depth + 1);
        if (!sr.pure) return IMPURE;
      }
      return { pure: true, fresh: true, plainObj: true, isObject: true, abstractVal: UNKNOWN_VAL };
    }
    const res = evalUserCall({ fileIdx, node: ctor }, argResults, true, depth + 1, superClass);
    return res.pure
      ? { pure: true, fresh: true, plainObj: true, isObject: true, abstractVal: UNKNOWN_VAL }
      : IMPURE;
  };

  const evalUserCall = (
    target: ReturnedFn,
    argResults: readonly PureEvalResult[],
    isNew: boolean,
    depth: number,
    superClass?: { readonly fileIdx: number; readonly cls: ts.ClassDeclaration },
  ): PureEvalResult => {
    if (depth > 18) return IMPURE;
    const { fileIdx, node: fnNode, closureEnv } = target;
    const body = fnNode.body;
    if (body === undefined) return IMPURE;

    const callEnv: CallEnv = {
      fresh: closureEnv !== undefined ? new Set(closureEnv.fresh) : new Set(),
      plainObjs: closureEnv !== undefined ? new Set(closureEnv.plainObjs) : new Set(),
      vals: closureEnv !== undefined ? new Map(closureEnv.vals) : new Map(),
      fns: closureEnv !== undefined ? new Map(closureEnv.fns) : new Map(),
      superClass,
    };

    if (isNew) {
      callEnv.fresh.add("this");
      callEnv.plainObjs.add("this");
    }

    if (!ts.isArrowFunction(fnNode)) {
      callEnv.vals.set("arguments.length", { tag: "number", value: argResults.length });
      for (let i = 0; i < argResults.length; i++) {
        callEnv.vals.set(`arguments.${i}`, argResults[i].abstractVal);
      }
    }

    for (let i = 0; i < fnNode.parameters.length; i++) {
      const param = fnNode.parameters[i];
      if (!ts.isIdentifier(param.name)) return IMPURE;
      const pName = param.name.text;
      // Clear any shadowed closure entry for this parameter
      callEnv.fresh.delete(pName);
      callEnv.plainObjs.delete(pName);
      callEnv.fns.delete(pName);
      if (param.dotDotDotToken !== undefined) {
        const restProps = new Map<string, AbstractVal>();
        const count = Math.max(0, argResults.length - i);
        restProps.set("length", { tag: "number", value: count });
        for (let r = 0; r < count; r++) {
          restProps.set(String(r), argResults[i + r].abstractVal);
        }
        callEnv.fresh.add(pName);
        callEnv.plainObjs.add(pName);
        callEnv.vals.set(pName, { tag: "plainObj", props: restProps });
        break;
      }
      if (i < argResults.length) {
        const ar = argResults[i];
        callEnv.vals.set(pName, ar.abstractVal);
        if (ar.fresh) callEnv.fresh.add(pName);
        if (ar.plainObj) callEnv.plainObjs.add(pName);
        if (ar.returnedFn !== undefined) callEnv.fns.set(pName, ar.returnedFn);
      } else if (param.initializer !== undefined) {
        const ir = evalExpr(fileIdx, param.initializer, -1, callEnv, depth + 1);
        if (!ir.pure) return IMPURE;
        callEnv.vals.set(pName, ir.abstractVal);
        if (ir.fresh) callEnv.fresh.add(pName);
        if (ir.plainObj) callEnv.plainObjs.add(pName);
        if (ir.returnedFn !== undefined) callEnv.fns.set(pName, ir.returnedFn);
      } else {
        callEnv.vals.set(pName, { tag: "undefined" });
      }
    }

    if (!ts.isBlock(body)) {
      return evalExpr(fileIdx, body, -1, callEnv, depth + 1);
    }

    interface StmtResult {
      readonly pure: boolean;
      readonly returned: boolean;
      readonly retVal?: PureEvalResult;
    }
    const STMT_IMPURE: StmtResult = { pure: false, returned: false };
    const STMT_OK: StmtResult = { pure: true, returned: false };

    const evalLocalExpr = (e: ts.Expression): PureEvalResult =>
      evalExpr(fileIdx, e, -1, callEnv, depth + 1);

    const evalStmtList = (list: readonly ts.Statement[]): StmtResult => {
      let mergedRet: PureEvalResult | undefined;
      for (let i = 0; i < list.length; i++) {
        const sr = evalStmt(list[i]);
        if (!sr.pure) return STMT_IMPURE;
        if (sr.retVal !== undefined) {
          mergedRet =
            mergedRet === undefined
              ? sr.retVal
              : {
                  pure: true,
                  fresh: mergedRet.fresh && sr.retVal.fresh,
                  plainObj: mergedRet.plainObj && sr.retVal.plainObj,
                  abstractVal: UNKNOWN_VAL,
                };
        }
        if (sr.returned) {
          return { pure: true, returned: true, retVal: mergedRet };
        }
      }
      return { pure: true, returned: false, retVal: mergedRet };
    };

    const evalStmt = (s: ts.Statement): StmtResult => {
      if (ts.isEmptyStatement(s)) return STMT_OK;
      if (ts.isBlock(s)) return evalStmtList(s.statements);

      if (ts.isFunctionDeclaration(s)) {
        if (s.name !== undefined) {
          callEnv.fresh.add(s.name.text);
          callEnv.vals.set(s.name.text, { tag: "fn" });
          callEnv.fns.set(s.name.text, { fileIdx, node: s, closureEnv: snapshotEnv(callEnv) });
        }
        return STMT_OK;
      }

      if (ts.isClassDeclaration(s)) {
        const cr = evalClassPure(fileIdx, s, -1, callEnv, depth + 1);
        if (!cr.pure) return STMT_IMPURE;
        if (s.name !== undefined) {
          callEnv.fresh.add(s.name.text);
          callEnv.vals.set(s.name.text, { tag: "fn" });
        }
        return STMT_OK;
      }

      if (ts.isVariableStatement(s)) {
        for (let i = 0; i < s.declarationList.declarations.length; i++) {
          const d = s.declarationList.declarations[i];
          if (!ts.isIdentifier(d.name)) return STMT_IMPURE;
          const vName = d.name.text;
          if (d.initializer === undefined) {
            callEnv.vals.set(vName, { tag: "undefined" });
            continue;
          }
          const ir = evalLocalExpr(d.initializer);
          if (!ir.pure) return STMT_IMPURE;
          callEnv.vals.set(vName, ir.abstractVal);
          if (ir.fresh) callEnv.fresh.add(vName);
          if (ir.plainObj) callEnv.plainObjs.add(vName);
          if (ir.returnedFn !== undefined) callEnv.fns.set(vName, ir.returnedFn);
        }
        return STMT_OK;
      }

      if (ts.isReturnStatement(s)) {
        if (s.expression === undefined) {
          return {
            pure: true,
            returned: true,
            retVal: {
              pure: true,
              fresh: false,
              plainObj: false,
              primitiveKind: "undefined",
              abstractVal: { tag: "undefined" },
            },
          };
        }
        const rr = evalLocalExpr(s.expression);
        if (!rr.pure) return STMT_IMPURE;
        return { pure: true, returned: true, retVal: rr };
      }

      if (ts.isExpressionStatement(s)) {
        const e = unwrapExpr(s.expression);
        if (ts.isBinaryExpression(e) && e.operatorToken.kind === SK.EqualsToken) {
          const lhs = unwrapExpr(e.left);
          if (ts.isIdentifier(lhs) && callEnv.vals.has(lhs.text)) {
            const rhs = evalLocalExpr(e.right);
            if (!rhs.pure) return STMT_IMPURE;
            callEnv.vals.set(lhs.text, rhs.abstractVal);
            if (rhs.fresh) callEnv.fresh.add(lhs.text);
            else callEnv.fresh.delete(lhs.text);
            if (rhs.plainObj) callEnv.plainObjs.add(lhs.text);
            else callEnv.plainObjs.delete(lhs.text);
            if (rhs.returnedFn !== undefined) callEnv.fns.set(lhs.text, rhs.returnedFn);
            else callEnv.fns.delete(lhs.text);
            return STMT_OK;
          }
          if (ts.isPropertyAccessExpression(lhs)) {
            const obj = unwrapExpr(lhs.expression);
            const objName =
              obj.kind === SK.ThisKeyword ? "this" : ts.isIdentifier(obj) ? obj.text : undefined;
            if (objName !== undefined && callEnv.fresh.has(objName)) {
              const rhs = evalLocalExpr(e.right);
              return rhs.pure ? STMT_OK : STMT_IMPURE;
            }
            if (ts.isPropertyAccessExpression(obj) && obj.name.text === "prototype") {
              const ownerObj = unwrapExpr(obj.expression);
              if (ts.isIdentifier(ownerObj) && callEnv.fresh.has(ownerObj.text)) {
                const rhs = evalLocalExpr(e.right);
                return rhs.pure ? STMT_OK : STMT_IMPURE;
              }
            }
          } else if (ts.isElementAccessExpression(lhs)) {
            const obj = unwrapExpr(lhs.expression);
            const objName =
              obj.kind === SK.ThisKeyword ? "this" : ts.isIdentifier(obj) ? obj.text : undefined;
            if (objName !== undefined && callEnv.fresh.has(objName)) {
              const kr = evalLocalExpr(lhs.argumentExpression);
              if (
                kr.pure &&
                (kr.primitiveKind === "string" ||
                  kr.primitiveKind === "number" ||
                  kr.primitiveKind === "symbol")
              ) {
                const rhs = evalLocalExpr(e.right);
                return rhs.pure ? STMT_OK : STMT_IMPURE;
              }
            }
          }
          return STMT_IMPURE;
        }
        const er = evalLocalExpr(e);
        return er.pure ? STMT_OK : STMT_IMPURE;
      }

      if (ts.isIfStatement(s)) {
        const cr = evalLocalExpr(s.expression);
        if (!cr.pure) return STMT_IMPURE;
        const truth = isTruthyAbstract(cr.abstractVal);
        if (truth === true) return evalStmt(s.thenStatement);
        if (truth === false)
          return s.elseStatement !== undefined ? evalStmt(s.elseStatement) : STMT_OK;
        const tr = evalStmt(s.thenStatement);
        if (!tr.pure) return STMT_IMPURE;
        const er = s.elseStatement !== undefined ? evalStmt(s.elseStatement) : STMT_OK;
        if (!er.pure) return STMT_IMPURE;
        const merged =
          tr.retVal !== undefined && er.retVal !== undefined
            ? {
                pure: true,
                fresh: tr.retVal.fresh && er.retVal.fresh,
                plainObj: tr.retVal.plainObj && er.retVal.plainObj,
                abstractVal: UNKNOWN_VAL,
              }
            : (tr.retVal ?? er.retVal);
        return { pure: true, returned: tr.returned && er.returned, retVal: merged };
      }

      if (ts.isSwitchStatement(s)) {
        const disc = evalLocalExpr(s.expression);
        if (!disc.pure) return STMT_IMPURE;
        const clauses = s.caseBlock.clauses;

        if (disc.abstractVal.tag !== "unknown") {
          let matchIdx = -1;
          let defaultIdx = -1;
          let allCasesKnown = true;
          for (let i = 0; i < clauses.length; i++) {
            const cl = clauses[i];
            if (ts.isDefaultClause(cl)) {
              defaultIdx = i;
              continue;
            }
            const cv = evalLocalExpr(cl.expression);
            if (!cv.pure || cv.abstractVal.tag === "unknown") {
              allCasesKnown = false;
              break;
            }
            const eq =
              disc.abstractVal.tag === cv.abstractVal.tag &&
              ((disc.abstractVal.tag === "number" &&
                cv.abstractVal.tag === "number" &&
                disc.abstractVal.value === cv.abstractVal.value) ||
                (disc.abstractVal.tag === "string" &&
                  cv.abstractVal.tag === "string" &&
                  disc.abstractVal.value === cv.abstractVal.value) ||
                (disc.abstractVal.tag === "boolean" &&
                  cv.abstractVal.tag === "boolean" &&
                  disc.abstractVal.value === cv.abstractVal.value) ||
                disc.abstractVal.tag === "null" ||
                disc.abstractVal.tag === "undefined");
            if (eq) {
              matchIdx = i;
              break;
            }
          }
          if (allCasesKnown) {
            const startIdx = matchIdx !== -1 ? matchIdx : defaultIdx;
            if (startIdx === -1) return STMT_OK;
            let mergedRet: PureEvalResult | undefined;
            for (let i = startIdx; i < clauses.length; i++) {
              const stmts = clauses[i].statements;
              for (let j = 0; j < stmts.length; j++) {
                const st = stmts[j];
                if (ts.isBreakStatement(st) && st.label === undefined) {
                  return { pure: true, returned: false, retVal: mergedRet };
                }
                const sr = evalStmt(st);
                if (!sr.pure) return STMT_IMPURE;
                if (sr.retVal !== undefined) mergedRet = sr.retVal;
                if (sr.returned) return { pure: true, returned: true, retVal: mergedRet };
              }
            }
            return { pure: true, returned: false, retVal: mergedRet };
          }
        }
        return STMT_IMPURE;
      }

      if (ts.isWhileStatement(s)) {
        let steps = 0;
        let mergedRet: PureEvalResult | undefined;
        while (steps < 64) {
          const cr = evalLocalExpr(s.expression);
          if (!cr.pure) return STMT_IMPURE;
          const truth = isTruthyAbstract(cr.abstractVal);
          if (truth === undefined) return STMT_IMPURE;
          if (!truth) return { pure: true, returned: false, retVal: mergedRet };
          const br = evalStmt(s.statement);
          if (!br.pure) return STMT_IMPURE;
          if (br.retVal !== undefined) mergedRet = br.retVal;
          if (br.returned) return { pure: true, returned: true, retVal: mergedRet };
          steps++;
        }
        return STMT_IMPURE;
      }

      return STMT_IMPURE;
    };

    const res = evalStmtList(body.statements);
    if (!res.pure) return IMPURE;
    if (res.retVal !== undefined) return res.retVal;
    return isNew
      ? { pure: true, fresh: true, plainObj: true, abstractVal: UNKNOWN_VAL }
      : PURE_UNKNOWN;
  };

  // Evaluate purity of every top-level statement in every ES module (with cross-compile SCC memoization).
  const stmtIsPure: Uint8Array[] = new Array(n);
  const hasOwnImpureStmt = new Uint8Array(n);

  const evalFilePurity = (fileIdx: number) => {
    const ast = ensureParsed(fileIdx);
    const file = files[fileIdx];
    if (ast === undefined) {
      hasOwnImpureStmt[fileIdx] = 1;
      return;
    }
    const stmts = file.sourceFile.statements;
    const pureArr = new Uint8Array(stmts.length);
    stmtIsPure[fileIdx] = pureArr;

    if (ast.hasTopLevelAwait) {
      hasOwnImpureStmt[fileIdx] = 1;
    }

    for (let i = 0; i < stmts.length; i++) {
      const s = stmts[i];
      if (
        ts.isImportDeclaration(s) ||
        ts.isExportDeclaration(s) ||
        ts.isEmptyStatement(s) ||
        ts.isTypeAliasDeclaration(s) ||
        ts.isInterfaceDeclaration(s)
      ) {
        pureArr[i] = 1;
        continue;
      }
      if (ts.isFunctionDeclaration(s)) {
        pureArr[i] = 1;
        continue;
      }
      if (ts.isClassDeclaration(s)) {
        const cr = evalClassPure(fileIdx, s, i, undefined, 0);
        if (cr.pure) pureArr[i] = 1;
        else hasOwnImpureStmt[fileIdx] = 1;
        continue;
      }
      if (ts.isVariableStatement(s)) {
        let allPure = true;
        for (let j = 0; j < s.declarationList.declarations.length; j++) {
          const d = s.declarationList.declarations[j];
          if (!ts.isIdentifier(d.name)) {
            allPure = false;
            break;
          }
          if (d.initializer !== undefined) {
            const r = evalExpr(fileIdx, d.initializer, i, undefined, 0);
            if (!r.pure) {
              allPure = false;
              break;
            }
          }
        }
        if (allPure) pureArr[i] = 1;
        else hasOwnImpureStmt[fileIdx] = 1;
        continue;
      }
      if (ts.isExportAssignment(s)) {
        const r = evalExpr(fileIdx, s.expression, i, undefined, 0);
        if (r.pure) pureArr[i] = 1;
        else hasOwnImpureStmt[fileIdx] = 1;
        continue;
      }
      // Owner-attached statement (e.g. `LocalFn.prototype = pureProto`, `Object.defineProperty(LocalObj, ...)`)
      const owner = ast.stmtOwnerAttach[i];
      if (owner !== undefined) {
        const ownerBinding = ast.bindings.get(owner);
        const ownerIsFresh =
          ownerBinding !== undefined &&
          (ownerBinding.kind === "function" ||
            ownerBinding.kind === "class" ||
            (ownerBinding.kind === "var" &&
              ownerBinding.isConst &&
              !ownerBinding.isReassigned &&
              ownerBinding.init !== undefined &&
              evalExpr(fileIdx, ownerBinding.init, ownerBinding.stmtIdx, undefined, 0).fresh));
        if (ownerIsFresh && ts.isExpressionStatement(s)) {
          const expr = unwrapExpr(s.expression);
          let attachPure = false;
          if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === SK.EqualsToken) {
            const rhs = evalExpr(fileIdx, expr.right, i, undefined, 0);
            attachPure = rhs.pure;
          } else if (ts.isCallExpression(expr) && !anyMutatesBuiltins) {
            const callee = unwrapExpr(expr.expression);
            const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : "";
            let argsOk = true;
            const argVals: PureEvalResult[] = [];
            for (let a = 1; a < expr.arguments.length; a++) {
              if (ts.isSpreadElement(expr.arguments[a])) {
                argsOk = false;
                break;
              }
              const ar = evalExpr(fileIdx, expr.arguments[a], i, undefined, 0);
              if (!ar.pure) {
                argsOk = false;
                break;
              }
              argVals.push(ar);
            }
            if (argsOk) {
              if (method === "defineProperty") {
                attachPure =
                  argVals.length >= 2 &&
                  (argVals[0].primitiveKind === "string" ||
                    argVals[0].primitiveKind === "number" ||
                    argVals[0].primitiveKind === "symbol") &&
                  (argVals[1].plainObj || argVals[1].fresh);
              } else if (method === "defineProperties") {
                attachPure = argVals.length >= 1 && (argVals[0].plainObj || argVals[0].fresh);
              } else if (method === "setPrototypeOf") {
                attachPure =
                  argVals.length >= 1 &&
                  (argVals[0].primitiveKind === "null" || argVals[0].plainObj || argVals[0].fresh);
              }
            }
          }
          if (attachPure) {
            pureArr[i] = 1;
            continue;
          }
        }
      }
      hasOwnImpureStmt[fileIdx] = 1;
    }
  };

  // Tarjan assigns sccMembers in exact bottom-up topological order (dependencies first).
  const sccConeHash: (string | undefined)[] = new Array(sccMembers.length);
  for (let c = 0; c < sccMembers.length; c++) {
    const members = sccMembers[c];
    let cacheable = true;
    for (let mi = 0; mi < members.length; mi++) {
      const m = members[mi];
      if (m === 0 || asts[m] === undefined) {
        cacheable = false;
        break;
      }
    }
    let coneKey: string | undefined;
    let allHaveRawHash = cacheable;
    if (cacheable) {
      const getFileCacheId = (idx: number): string => {
        const rh = files[idx].rawTextHash;
        if (rh !== undefined) return rh;
        allHaveRawHash = false;
        return `#${getSourceFileId(files[idx].sourceFile)}`;
      };
      const fileCacheIds = new Map<number, string>();
      for (let mi = 0; mi < members.length; mi++) {
        fileCacheIds.set(members[mi], getFileCacheId(members[mi]));
      }
      // Sort members by content hash (or sourceFileId) for a canonical SCC key independent of file traversal order.
      const ordered =
        members.length === 1
          ? members
          : members.slice().sort((a, b) => {
              const ka = fileCacheIds.get(a)!;
              const kb = fileCacheIds.get(b)!;
              return ka < kb ? -1 : ka > kb ? 1 : 0;
            });
      const localPos = new Map<number, number>();
      if (ordered.length > 1) {
        for (let mi = 0; mi < ordered.length; mi++) localPos.set(ordered[mi], mi);
      }
      const keyParts: string[] = [anyMutatesBuiltins ? "1" : "0"];
      for (let mi = 0; mi < ordered.length; mi++) {
        const m = ordered[mi];
        const ast = asts[m]!;
        keyParts.push(`#${fileCacheIds.get(m)!}`);
        const targets = files[m].targets;
        for (let si = 0; si < ast.allStaticSpecifiers.length; si++) {
          const spec = ast.allStaticSpecifiers[si];
          const t = targets.get(spec);
          if (t === undefined || t <= 0 || t > n) {
            keyParts.push(`${spec}=0`);
            continue;
          }
          const w = t - 1;
          const wScc = sccId[w];
          if (wScc === c) {
            keyParts.push(`${spec}=@${localPos.get(w) ?? 0}`);
          } else {
            const depHash = sccConeHash[wScc];
            if (depHash === undefined) {
              cacheable = false;
              break;
            }
            keyParts.push(`${spec}=${depHash}:${getFileCacheId(w)}`);
          }
        }
        if (!cacheable) break;
      }
      if (cacheable) {
        coneKey = hashFnv1a(keyParts.join("\0"));
        sccConeHash[c] = coneKey;
        let cached = sccPurityCache.get(coneKey);
        if (cached === undefined && allHaveRawHash) {
          const disk = loadCachedSccPurity(coneKey);
          if (disk !== undefined && disk.stmtIsPure.length === ordered.length) {
            cached = {
              stmtIsPure: disk.stmtIsPure.map((arr) => Uint8Array.from(arr)),
              hasOwnImpure: Uint8Array.from(disk.hasOwnImpure),
            };
            if (sccPurityCache.size >= MAX_SCC_PURITY_CACHE) {
              const oldest = sccPurityCache.keys().next().value;
              if (oldest !== undefined) sccPurityCache.delete(oldest);
            }
            sccPurityCache.set(coneKey, cached);
          }
        }
        if (cached !== undefined && cached.stmtIsPure.length === ordered.length) {
          sccPurityCache.delete(coneKey);
          sccPurityCache.set(coneKey, cached);
          for (let mi = 0; mi < ordered.length; mi++) {
            const m = ordered[mi];
            stmtIsPure[m] = cached.stmtIsPure[mi];
            hasOwnImpureStmt[m] = cached.hasOwnImpure[mi];
          }
          continue;
        }
        for (let mi = 0; mi < ordered.length; mi++) evalFilePurity(ordered[mi]);
        const cachedStmts: Uint8Array[] = new Array(ordered.length);
        const cachedImpure = new Uint8Array(ordered.length);
        for (let mi = 0; mi < ordered.length; mi++) {
          const m = ordered[mi];
          cachedStmts[mi] = stmtIsPure[m];
          cachedImpure[mi] = hasOwnImpureStmt[m];
        }
        if (sccPurityCache.size >= MAX_SCC_PURITY_CACHE) {
          const oldest = sccPurityCache.keys().next().value;
          if (oldest !== undefined) sccPurityCache.delete(oldest);
        }
        sccPurityCache.set(coneKey, { stmtIsPure: cachedStmts, hasOwnImpure: cachedImpure });
        if (allHaveRawHash) {
          saveCachedSccPurity(coneKey, {
            stmtIsPure: cachedStmts.map((arr) => Array.from(arr)),
            hasOwnImpure: Array.from(cachedImpure),
          });
        }
        continue;
      }
    }
    for (let mi = 0; mi < members.length; mi++) evalFilePurity(members[mi]);
  }

  // Step 4: Compute treeHasSideEffect[i] (whether module i or ANY transitive static dependency has an impure top-level statement).
  const treeHasSideEffect = new Uint8Array(hasOwnImpureStmt);
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0; i < n; i++) {
      if (treeHasSideEffect[i] !== 0) continue;
      const ast = asts[i];
      if (ast === undefined) {
        treeHasSideEffect[i] = 1;
        changed = true;
        continue;
      }
      const targets = files[i].targets;
      for (let j = 0; j < ast.allStaticSpecifiers.length; j++) {
        const t = targets.get(ast.allStaticSpecifiers[j]);
        if (t !== undefined && t > 0 && treeHasSideEffect[t - 1] !== 0) {
          treeHasSideEffect[i] = 1;
          changed = true;
          break;
        }
      }
    }
  }

  // Build owner -> attached statement indices map per file
  const ownerAttachStmts: (Map<string, number[]> | undefined)[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const ast = asts[i];
    if (ast === undefined) continue;
    let map: Map<string, number[]> | undefined;
    for (let s = 0; s < ast.stmtOwnerAttach.length; s++) {
      const owner = ast.stmtOwnerAttach[s];
      if (owner === undefined || stmtIsPure[i][s] === 0) continue;
      if (map === undefined) map = new Map();
      let list = map.get(owner);
      if (list === undefined) {
        list = [s];
        map.set(owner, list);
      } else {
        list.push(s);
      }
    }
    ownerAttachStmts[i] = map;
  }

  // Step 5: Liveness fixed-point propagation (with exact ECMAScript InnerModuleEvaluation side-effect order verification).
  const anyTopLevelAwait = asts.some((a) => a?.hasTopLevelAwait === true);
  const canElidePureWrappers = !anyTopLevelAwait;

  // Exact ECMAScript InnerModuleEvaluation DFS (without TLA): tracks Tarjan SCC stack so cyclic graphs
  // evaluate modules in exact spec order (popping SCC members on root completion).
  const computeImpureEvalOrder = (
    edgeFilter?: (fromIdx: number, spec: string, toIdx: number) => boolean,
  ): number[] => {
    const dfsIdx = new Int32Array(n).fill(-1);
    const dfsLow = new Int32Array(n);
    const onStack = new Uint8Array(n);
    const stack: number[] = [];
    const order: number[] = [];
    let nextIdx = 0;
    const dfs = (v: number) => {
      dfsIdx[v] = nextIdx;
      dfsLow[v] = nextIdx;
      nextIdx++;
      stack.push(v);
      onStack[v] = 1;
      const ast = asts[v];
      if (ast !== undefined) {
        const targets = files[v].targets;
        for (let i = 0; i < ast.allStaticSpecifiers.length; i++) {
          const spec = ast.allStaticSpecifiers[i];
          const t = targets.get(spec);
          if (t === undefined || t <= 0 || t > n) continue;
          const w = t - 1;
          if (edgeFilter !== undefined && !edgeFilter(v, spec, w)) continue;
          if (dfsIdx[w] === -1) {
            dfs(w);
            if (dfsLow[w] < dfsLow[v]) dfsLow[v] = dfsLow[w];
          } else if (onStack[w] !== 0) {
            if (dfsIdx[w] < dfsLow[v]) dfsLow[v] = dfsIdx[w];
          }
        }
      } else {
        for (const t of files[v].targets.values()) {
          if (t > 0 && t <= n) {
            const w = t - 1;
            if (dfsIdx[w] === -1) {
              dfs(w);
              if (dfsLow[w] < dfsLow[v]) dfsLow[v] = dfsLow[w];
            } else if (onStack[w] !== 0) {
              if (dfsIdx[w] < dfsLow[v]) dfsLow[v] = dfsIdx[w];
            }
          }
        }
      }
      if (dfsLow[v] === dfsIdx[v]) {
        // ES spec InnerModuleEvaluation executes synchronous SCC members in LIFO pop order
        // (dependencies pushed later execute before the cycle root v).
        let rootPos = stack.length - 1;
        while (rootPos >= 0 && stack[rootPos] !== v) rootPos--;
        for (let k = stack.length - 1; k >= rootPos; k--) {
          const w = stack[k];
          onStack[w] = 0;
          if (hasOwnImpureStmt[w] !== 0) order.push(w);
        }
        stack.length = rootPos;
      }
    };
    dfs(0);
    return order;
  };

  const origImpureOrder = canElidePureWrappers ? computeImpureEvalOrder() : undefined;

  const runLiveness = (
    useTreeSideEffect: boolean,
    seedLibExports?: ReadonlyMap<number, LibShakeEntry>,
  ) => {
    const sideEffectFlag = useTreeSideEffect ? treeHasSideEffect : hasOwnImpureStmt;
    const reachable = new Uint8Array(n);
    const liveStmts: (Uint8Array | undefined)[] = new Array(n);
    const liveExports: Set<string>[] = Array.from({ length: n }, () => new Set<string>());
    const allExportsLive = new Uint8Array(n);
    const usedImportLocals: Set<string>[] = Array.from({ length: n }, () => new Set<string>());

    for (let i = 0; i < n; i++) {
      if (asts[i] !== undefined) {
        liveStmts[i] = new Uint8Array(asts[i]!.stmtCount);
      }
    }

    const workStmtFile: number[] = [];
    const workStmtIdx: number[] = [];

    const markReachable = (fileIdx: number) => {
      if (reachable[fileIdx] !== 0) return;
      reachable[fileIdx] = 1;
      const ast = asts[fileIdx];
      if (ast === undefined) {
        for (const t of files[fileIdx].targets.values()) {
          if (t > 0) markExport(t - 1, "*");
        }
        if (files[fileIdx].facade !== undefined && files[fileIdx].facade! > 0) {
          markExport(files[fileIdx].facade! - 1, "*");
        }
        return;
      }
      const pureArr = stmtIsPure[fileIdx];
      for (let s = 0; s < pureArr.length; s++) {
        if (pureArr[s] === 0) markStmt(fileIdx, s);
      }
      const targets = files[fileIdx].targets;
      for (let j = 0; j < ast.allStaticSpecifiers.length; j++) {
        const t = targets.get(ast.allStaticSpecifiers[j]);
        if (t !== undefined && t > 0 && sideEffectFlag[t - 1] !== 0) {
          markReachable(t - 1);
        }
      }
      if (files[fileIdx].facade !== undefined && files[fileIdx].facade! > 0) {
        markExport(fileIdx, "*");
        markExport(files[fileIdx].facade! - 1, "*");
      }
    };

    const markStmt = (fileIdx: number, stmtIdx: number) => {
      markReachable(fileIdx);
      const arr = liveStmts[fileIdx];
      if (arr === undefined || arr[stmtIdx] !== 0) return;
      arr[stmtIdx] = 1;
      workStmtFile.push(fileIdx);
      workStmtIdx.push(stmtIdx);
    };

    const markExport = (fileIdx: number, exportName: string) => {
      markReachable(fileIdx);
      const ast = asts[fileIdx];
      if (ast === undefined) return;
      if (exportName === "*") {
        if (allExportsLive[fileIdx] !== 0) return;
        allExportsLive[fileIdx] = 1;
        for (const k of ast.localExports.keys()) markExport(fileIdx, k);
        for (const k of ast.reExports.keys()) markExport(fileIdx, k);
        const targets = files[fileIdx].targets;
        for (let i = 0; i < ast.starExports.length; i++) {
          const t = targets.get(ast.starExports[i].specifier);
          if (t !== undefined && t > 0) markExport(t - 1, "*");
        }
        return;
      }
      if (liveExports[fileIdx].has(exportName)) return;
      liveExports[fileIdx].add(exportName);

      const localExp = ast.localExports.get(exportName);
      if (localExp !== undefined) {
        if (localExp.localName !== undefined) {
          const stmts = ast.declToStmts.get(localExp.localName);
          if (stmts !== undefined) {
            for (let i = 0; i < stmts.length; i++) markStmt(fileIdx, stmts[i]);
          }
          const imp = ast.imports.get(localExp.localName);
          if (imp !== undefined) {
            usedImportLocals[fileIdx].add(localExp.localName);
            const t = files[fileIdx].targets.get(imp.specifier);
            if (t !== undefined && t > 0) markExport(t - 1, imp.importedName);
          }
        } else {
          markStmt(fileIdx, localExp.stmtIdx);
        }
        return;
      }

      const reExp = ast.reExports.get(exportName);
      if (reExp !== undefined) {
        const t = files[fileIdx].targets.get(reExp.specifier);
        if (t !== undefined && t > 0) markExport(t - 1, reExp.importedName);
        return;
      }

      const targets = files[fileIdx].targets;
      for (let i = 0; i < ast.starExports.length; i++) {
        const t = targets.get(ast.starExports[i].specifier);
        if (t !== undefined && t > 0 && moduleCanExport(t - 1, exportName)) {
          markExport(t - 1, exportName);
        }
      }
    };

    markReachable(0);
    if (asts[0] !== undefined) {
      const entryStmts = asts[0].stmtCount;
      for (let s = 0; s < entryStmts; s++) markStmt(0, s);
      markExport(0, "*");
      for (let i = 0; i < asts[0].allStaticSpecifiers.length; i++) {
        const t = files[0].targets.get(asts[0].allStaticSpecifiers[i]);
        if (t !== undefined && t > 0) markReachable(t - 1);
      }
      // Entry file statements are never rewritten, so every named/default import binding in
      // files[0] stays in its ModuleNode.imports and must remain exported by its target for
      // ES module linking to succeed.
      for (const [local, imp] of asts[0].imports) {
        if (imp.importedName !== "*") {
          usedImportLocals[0].add(local);
          const t = files[0].targets.get(imp.specifier);
          if (t !== undefined && t > 0) markExport(t - 1, imp.importedName);
        }
      }
      // Model harness steps (ModelCall / PathCall) can directly read any binding in entryBindings
      // from files[0]'s module environment (including namespace imports like `import * as Box`).
      if (entryBindings !== undefined) {
        for (let i = 0; i < entryBindings.length; i++) {
          const name = entryBindings[i];
          const imp = asts[0].imports.get(name);
          if (imp !== undefined) {
            usedImportLocals[0].add(name);
            const t = files[0].targets.get(imp.specifier);
            if (t !== undefined && t > 0) markExport(t - 1, imp.importedName);
          }
        }
      }
    }
    for (let i = 1; i < n; i++) {
      if (files[i].kind !== "module") {
        markReachable(i);
      } else if (
        files[i].facade !== undefined ||
        files[i].path.startsWith("node:") ||
        files[i].path.startsWith("tla-ts:")
      ) {
        markExport(i, "*");
      }
    }

    if (seedLibExports !== undefined) {
      for (const [fileIdx, entry] of seedLibExports) {
        if (entry.allExports) {
          markExport(fileIdx, "*");
        } else {
          for (const expName of entry.exports) markExport(fileIdx, expName);
        }
      }
    }

    while (workStmtFile.length > 0) {
      const fileIdx = workStmtFile.pop()!;
      const stmtIdx = workStmtIdx.pop()!;
      const ast = asts[fileIdx]!;
      const targets = files[fileIdx].targets;

      const attachMap = ownerAttachStmts[fileIdx];
      if (attachMap !== undefined) {
        const decls = ast.stmtDeclNames[stmtIdx];
        for (let i = 0; i < decls.length; i++) {
          const attached = attachMap.get(decls[i]);
          if (attached !== undefined) {
            for (let j = 0; j < attached.length; j++) markStmt(fileIdx, attached[j]);
          }
        }
      }

      const refs = ast.stmtRefs[stmtIdx];
      for (let i = 0; i < refs.length; i++) {
        const r = refs[i];
        const declStmts = ast.declToStmts.get(r);
        if (declStmts !== undefined) {
          for (let j = 0; j < declStmts.length; j++) markStmt(fileIdx, declStmts[j]);
        }
        const imp = ast.imports.get(r);
        if (imp !== undefined) {
          usedImportLocals[fileIdx].add(r);
          const t = targets.get(imp.specifier);
          if (t !== undefined && t > 0) markExport(t - 1, imp.importedName);
        }
      }

      const nsProps = ast.stmtNsProps[stmtIdx];
      for (let i = 0; i < nsProps.length; i++) {
        const [ns, prop] = nsProps[i];
        usedImportLocals[fileIdx].add(ns);
        const imp = ast.imports.get(ns);
        if (imp !== undefined) {
          const t = targets.get(imp.specifier);
          if (t !== undefined && t > 0) markExport(t - 1, prop);
        }
      }

      const nsEsc = ast.stmtNsEscaped[stmtIdx];
      for (let i = 0; i < nsEsc.length; i++) {
        const ns = nsEsc[i];
        usedImportLocals[fileIdx].add(ns);
        const imp = ast.imports.get(ns);
        if (imp !== undefined) {
          const t = targets.get(imp.specifier);
          if (t !== undefined && t > 0) markExport(t - 1, "*");
        }
      }
    }

    return { reachable, liveStmts, liveExports, allExportsLive, usedImportLocals, sideEffectFlag };
  };

  let usedTreeSideEffect = !canElidePureWrappers;
  let liveness = runLiveness(usedTreeSideEffect);
  const checkImpureOrderMatches = (cand: typeof liveness): boolean => {
    if (!canElidePureWrappers || origImpureOrder === undefined) return true;
    const keptEdge = (fromIdx: number, spec: string, toIdx: number): boolean => {
      if (cand.reachable[fromIdx] === 0 || cand.reachable[toIdx] === 0) return false;
      if (fromIdx === 0) return true;
      const ast = asts[fromIdx];
      if (ast === undefined) return true;
      if (hasOwnImpureStmt[toIdx] !== 0) return true;
      const usedLocals = cand.usedImportLocals[fromIdx];
      for (let i = 0; i < ast.importDecls.length; i++) {
        const imp = ast.importDecls[i];
        if (imp.specifier !== spec) continue;
        if (imp.defaultLocal !== undefined && usedLocals.has(imp.defaultLocal)) return true;
        if (imp.nsLocal !== undefined && usedLocals.has(imp.nsLocal)) return true;
        for (let j = 0; j < imp.named.length; j++) {
          if (usedLocals.has(imp.named[j].local)) return true;
        }
      }
      const allExps = cand.allExportsLive[fromIdx] !== 0;
      const liveExps = cand.liveExports[fromIdx];
      for (let i = 0; i < ast.exportDecls.length; i++) {
        const exp = ast.exportDecls[i];
        if (exp.specifier !== spec) continue;
        if (exp.isStar) {
          if (allExps) return true;
          for (const expName of liveExps) {
            if (
              !ast.localExports.has(expName) &&
              !ast.reExports.has(expName) &&
              moduleCanExport(toIdx, expName)
            ) {
              return true;
            }
          }
        } else if (exp.nsExportName !== undefined) {
          if (allExps || liveExps.has(exp.nsExportName)) return true;
        } else {
          for (let j = 0; j < exp.named.length; j++) {
            if (allExps || liveExps.has(exp.named[j].exportName)) return true;
          }
        }
      }
      return false;
    };
    const prunedImpureOrder = computeImpureEvalOrder(keptEdge);
    if (prunedImpureOrder.length !== origImpureOrder.length) return false;
    for (let i = 0; i < origImpureOrder.length; i++) {
      if (prunedImpureOrder[i] !== origImpureOrder[i]) return false;
    }
    return true;
  };
  if (canElidePureWrappers && origImpureOrder !== undefined && !checkImpureOrderMatches(liveness)) {
    usedTreeSideEffect = true;
    liveness = runLiveness(true);
  }

  // Reuse a previously-compiled /node_modules/ superset shake when current live exports are a subset,
  // so sibling entry points share identical library prunedHashes, specialize prefix, and RunModuleNode cache.
  {
    let libCount = 0;
    let totalLibExports = 0;
    let libPathToIdx: Map<string, number> | undefined;
    for (let i = 1; i < n; i++) {
      const f = files[i];
      if (f.kind === "module" && f.rawTextHash !== undefined && f.path.includes("/node_modules/")) {
        libPathToIdx ??= new Map();
        libPathToIdx.set(f.path, i);
        if (liveness.reachable[i] !== 0) {
          libCount++;
          totalLibExports += liveness.liveExports[i].size;
        }
      }
    }
    if (libCount >= 16 && libPathToIdx !== undefined) {
      let bestSnap: LibShakeSnapshot | undefined;
      let bestExtraExports = Infinity;
      let isExactCached = false;
      for (let si = 0; si < libShakeCache.length; si++) {
        const snap = libShakeCache[si];
        if (snap.files.size < libCount || snap.files.size > libCount + 2) continue;
        if (snap.totalExports < totalLibExports) continue;
        const extra = snap.totalExports - totalLibExports;
        if (extra >= bestExtraExports) continue;
        let ok = true;
        for (let i = 1; i < n; i++) {
          if (liveness.reachable[i] === 0) continue;
          const f = files[i];
          if (
            f.kind !== "module" ||
            f.rawTextHash === undefined ||
            !f.path.includes("/node_modules/")
          ) {
            continue;
          }
          const entry = snap.files.get(f.path);
          if (entry === undefined || entry.rawTextHash !== f.rawTextHash) {
            ok = false;
            break;
          }
          if (liveness.allExportsLive[i] !== 0 && !entry.allExports) {
            ok = false;
            break;
          }
          if (!entry.allExports) {
            for (const exp of liveness.liveExports[i]) {
              if (!entry.exports.has(exp)) {
                ok = false;
                break;
              }
            }
            if (!ok) break;
          }
        }
        if (!ok) continue;
        for (const [p, entry] of snap.files) {
          const idx = libPathToIdx.get(p);
          if (idx === undefined || files[idx].rawTextHash !== entry.rawTextHash) {
            ok = false;
            break;
          }
          if (liveness.reachable[idx] === 0 && hasOwnImpureStmt[idx] !== 0) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
        if (extra === 0 && snap.files.size === libCount) {
          isExactCached = true;
          bestSnap = undefined;
          break;
        }
        bestSnap = snap;
        bestExtraExports = extra;
      }
      if (!isExactCached && bestSnap !== undefined) {
        const seedMap = new Map<number, LibShakeEntry>();
        for (const [p, entry] of bestSnap.files) {
          const idx = libPathToIdx.get(p);
          if (idx !== undefined) seedMap.set(idx, entry);
        }
        const seeded = runLiveness(usedTreeSideEffect, seedMap);
        if (checkImpureOrderMatches(seeded)) {
          liveness = seeded;
        }
      } else if (!isExactCached) {
        const snapFiles = new Map<string, LibShakeEntry>();
        for (let i = 1; i < n; i++) {
          if (liveness.reachable[i] === 0) continue;
          const f = files[i];
          if (
            f.kind === "module" &&
            f.rawTextHash !== undefined &&
            f.path.includes("/node_modules/")
          ) {
            snapFiles.set(f.path, {
              rawTextHash: f.rawTextHash,
              allExports: liveness.allExportsLive[i] !== 0,
              exports: new Set(liveness.liveExports[i]),
            });
          }
        }
        if (libShakeCache.length >= MAX_LIB_SHAKE_CACHE) libShakeCache.shift();
        libShakeCache.push({ files: snapFiles, totalExports: totalLibExports });
      }
    }
  }

  const { reachable, liveStmts, liveExports, allExportsLive, usedImportLocals, sideEffectFlag } =
    liveness;

  // Step 6: Build remapped file list & prunedStatements for surviving modules.
  const oldToNew = new Int32Array(n).fill(-1);
  const survivingOldIndices: number[] = [];
  for (let i = 0; i < n; i++) {
    if (reachable[i] !== 0) {
      oldToNew[i] = survivingOldIndices.length;
      survivingOldIndices.push(i);
    }
  }

  const out: ProgramFile[] = new Array(survivingOldIndices.length);
  let anyPruned = survivingOldIndices.length < n;

  for (let newIdx = 0; newIdx < survivingOldIndices.length; newIdx++) {
    const oldIdx = survivingOldIndices[newIdx];
    const file = files[oldIdx];
    const ast = asts[oldIdx];

    if (oldIdx === 0 || ast === undefined) {
      // Entry file or non-module: keep all statements, remap targets & facade
      let remappedTargets = file.targets;
      if (survivingOldIndices.length < n) {
        const nextTargets = new Map<string, number>();
        for (const [spec, t] of file.targets) {
          if (t === 0) {
            nextTargets.set(spec, 0);
          } else {
            const mapped = oldToNew[t - 1];
            if (mapped >= 0) nextTargets.set(spec, mapped + 1);
          }
        }
        remappedTargets = nextTargets;
      }
      const nextFacade =
        file.facade === undefined
          ? undefined
          : file.facade === 0
            ? 0
            : oldToNew[file.facade - 1] + 1;
      out[newIdx] =
        remappedTargets === file.targets && nextFacade === file.facade
          ? file
          : { ...file, targets: remappedTargets, facade: nextFacade };
      continue;
    }

    // Pruned ES module (oldIdx >= 1)
    const liveArr = liveStmts[oldIdx]!;
    const usedLocals = usedImportLocals[oldIdx];
    const liveExps = liveExports[oldIdx];
    const allExps = allExportsLive[oldIdx] !== 0;

    const buildKeptStmts = (
      sf: ts.SourceFile,
      fullAst: FileShakeAst,
    ): {
      keptStmts: ts.Statement[];
      keptSpecifiers: Set<string>;
      hashParts: string[];
      modified: boolean;
    } => {
      const origStmts = sf.statements;
      const keptStmts: ts.Statement[] = [];
      const keptSpecifiers = new Set<string>();
      const hashParts: string[] = [];
      let modified = false;

      for (let s = 0; s < origStmts.length; s++) {
        const stmt = origStmts[s];

        const impInfo = fullAst.importDeclByStmt.get(s);
        if (impInfo !== undefined) {
          const origTarget = file.targets.get(impInfo.specifier);
          if (origTarget === undefined || origTarget === 0) {
            keptStmts.push(stmt);
            if (origTarget !== undefined) keptSpecifiers.add(impInfo.specifier);
            hashParts.push(`i${s}`);
            continue;
          }
          const targetIdx = origTarget - 1;
          if (reachable[targetIdx] === 0) {
            modified = true;
            continue;
          }
          const needSideEffect = sideEffectFlag[targetIdx] !== 0;
          const keepDefault =
            impInfo.defaultLocal !== undefined && usedLocals.has(impInfo.defaultLocal);
          const keepNs = impInfo.nsLocal !== undefined && usedLocals.has(impInfo.nsLocal);
          const keptNamed: ts.ImportSpecifier[] = [];
          for (let j = 0; j < impInfo.named.length; j++) {
            if (usedLocals.has(impInfo.named[j].local)) keptNamed.push(impInfo.named[j].node!);
          }
          const anyBindingKept = keepDefault || keepNs || keptNamed.length > 0;
          if (!anyBindingKept && !needSideEffect) {
            modified = true;
            continue;
          }
          keptSpecifiers.add(impInfo.specifier);
          const allBindingsKept =
            (impInfo.defaultLocal === undefined || keepDefault) &&
            (impInfo.nsLocal === undefined || keepNs) &&
            keptNamed.length === impInfo.named.length;
          if (allBindingsKept) {
            keptStmts.push(stmt);
            hashParts.push(`i${s}`);
          } else {
            modified = true;
            const origImp = stmt as ts.ImportDeclaration;
            let nextClause: ts.ImportClause | undefined;
            if (anyBindingKept && origImp.importClause !== undefined) {
              const origClause = origImp.importClause;
              const nextDefault = keepDefault ? origClause.name : undefined;
              let nextBindings: ts.NamedImportBindings | undefined;
              if (
                keepNs &&
                origClause.namedBindings !== undefined &&
                ts.isNamespaceImport(origClause.namedBindings)
              ) {
                nextBindings = origClause.namedBindings;
              } else if (
                keptNamed.length > 0 &&
                origClause.namedBindings !== undefined &&
                ts.isNamedImports(origClause.namedBindings)
              ) {
                nextBindings = setRangeAndParent(
                  ts.factory.createNamedImports(keptNamed),
                  origClause.namedBindings,
                );
              }
              nextClause = setRangeAndParent(
                ts.factory.createImportClause(origClause.phaseModifier, nextDefault, nextBindings),
                origClause,
              );
            }
            const nextImp = setRangeAndParent(
              ts.factory.createImportDeclaration(
                origImp.modifiers,
                nextClause,
                origImp.moduleSpecifier,
                origImp.attributes,
              ),
              origImp,
            );
            keptStmts.push(nextImp);
            hashParts.push(
              `it${s}:${keepDefault ? "d" : ""}${keepNs ? "*" : ""}${keptNamed.map((n) => n.name.text).join(",")}`,
            );
          }
          continue;
        }

        const expInfo = fullAst.exportDeclByStmt.get(s);
        if (expInfo !== undefined) {
          const origExp = stmt as ts.ExportDeclaration;
          if (expInfo.specifier === undefined) {
            const keptNamed: ts.ExportSpecifier[] = [];
            for (let j = 0; j < expInfo.named.length; j++) {
              if (allExps || liveExps.has(expInfo.named[j].exportName)) {
                keptNamed.push(expInfo.named[j].node!);
              }
            }
            if (keptNamed.length === 0) {
              modified = true;
              continue;
            }
            if (keptNamed.length === expInfo.named.length) {
              keptStmts.push(stmt);
              hashParts.push(`e${s}`);
            } else {
              modified = true;
              const nextClause = setRangeAndParent(
                ts.factory.createNamedExports(keptNamed),
                origExp.exportClause!,
              );
              const nextExp = setRangeAndParent(
                ts.factory.createExportDeclaration(
                  origExp.modifiers,
                  false,
                  nextClause,
                  undefined,
                  origExp.attributes,
                ),
                origExp,
              );
              keptStmts.push(nextExp);
              hashParts.push(`et${s}:${keptNamed.map((n) => n.name.text).join(",")}`);
            }
            continue;
          }

          const origTarget = file.targets.get(expInfo.specifier);
          if (origTarget === undefined || origTarget === 0) {
            keptStmts.push(stmt);
            if (origTarget !== undefined) keptSpecifiers.add(expInfo.specifier);
            hashParts.push(`e${s}`);
            continue;
          }
          const targetIdx = origTarget - 1;
          if (reachable[targetIdx] === 0) {
            modified = true;
            continue;
          }
          const needSideEffect = sideEffectFlag[targetIdx] !== 0;

          if (expInfo.isStar) {
            let needed = allExps || needSideEffect;
            if (!needed) {
              for (const expName of liveExps) {
                if (
                  !fullAst.localExports.has(expName) &&
                  !fullAst.reExports.has(expName) &&
                  moduleCanExport(targetIdx, expName)
                ) {
                  needed = true;
                  break;
                }
              }
            }
            if (needed) {
              keptStmts.push(stmt);
              keptSpecifiers.add(expInfo.specifier);
              hashParts.push(`e${s}`);
            } else {
              modified = true;
            }
            continue;
          }

          if (expInfo.nsExportName !== undefined) {
            if (allExps || liveExps.has(expInfo.nsExportName)) {
              keptStmts.push(stmt);
              keptSpecifiers.add(expInfo.specifier);
              hashParts.push(`e${s}`);
            } else if (needSideEffect) {
              modified = true;
              const emptyClause = setRangeAndParent(
                ts.factory.createNamedExports([]),
                origExp.exportClause!,
              );
              const nextExp = setRangeAndParent(
                ts.factory.createExportDeclaration(
                  origExp.modifiers,
                  false,
                  emptyClause,
                  origExp.moduleSpecifier,
                  origExp.attributes,
                ),
                origExp,
              );
              keptStmts.push(nextExp);
              keptSpecifiers.add(expInfo.specifier);
              hashParts.push(`eb${s}`);
            } else {
              modified = true;
            }
            continue;
          }

          const keptNamed: ts.ExportSpecifier[] = [];
          for (let j = 0; j < expInfo.named.length; j++) {
            if (allExps || liveExps.has(expInfo.named[j].exportName)) {
              keptNamed.push(expInfo.named[j].node!);
            }
          }
          if (keptNamed.length === 0 && !needSideEffect) {
            modified = true;
            continue;
          }
          keptSpecifiers.add(expInfo.specifier);
          if (keptNamed.length === expInfo.named.length) {
            keptStmts.push(stmt);
            hashParts.push(`e${s}`);
          } else {
            modified = true;
            const nextClause = setRangeAndParent(
              ts.factory.createNamedExports(keptNamed),
              origExp.exportClause!,
            );
            const nextExp = setRangeAndParent(
              ts.factory.createExportDeclaration(
                origExp.modifiers,
                false,
                nextClause,
                origExp.moduleSpecifier,
                origExp.attributes,
              ),
              origExp,
            );
            keptStmts.push(nextExp);
            hashParts.push(`et${s}:${keptNamed.map((n) => n.name.text).join(",")}`);
          }
          continue;
        }

        if (liveArr[s] !== 0) {
          keptStmts.push(stmt);
          hashParts.push(`s${s}`);
        } else {
          modified = true;
        }
      }
      return { keptStmts, keptSpecifiers, hashParts, modified };
    };

    let keptStmts: ts.Statement[] | undefined;
    const keptSpecifiers = new Set<string>();
    const hashParts: string[] = [];
    let modified = false;

    if (file.ensureSourceFile !== undefined) {
      // Compute exact prunedHash & keptSpecifiers directly from summary AST without parsing TypeScript!
      const stmtCount = ast.stmtCount;
      for (let s = 0; s < stmtCount; s++) {
        const impInfo = ast.importDeclByStmt.get(s);
        if (impInfo !== undefined) {
          const origTarget = file.targets.get(impInfo.specifier);
          if (origTarget === undefined || origTarget === 0) {
            if (origTarget !== undefined) keptSpecifiers.add(impInfo.specifier);
            hashParts.push(`i${s}`);
            continue;
          }
          const targetIdx = origTarget - 1;
          if (reachable[targetIdx] === 0) {
            modified = true;
            continue;
          }
          const needSideEffect = sideEffectFlag[targetIdx] !== 0;
          const keepDefault =
            impInfo.defaultLocal !== undefined && usedLocals.has(impInfo.defaultLocal);
          const keepNs = impInfo.nsLocal !== undefined && usedLocals.has(impInfo.nsLocal);
          const keptNamedTexts: string[] = [];
          for (let j = 0; j < impInfo.named.length; j++) {
            if (usedLocals.has(impInfo.named[j].local)) keptNamedTexts.push(impInfo.named[j].local);
          }
          const anyBindingKept = keepDefault || keepNs || keptNamedTexts.length > 0;
          if (!anyBindingKept && !needSideEffect) {
            modified = true;
            continue;
          }
          keptSpecifiers.add(impInfo.specifier);
          const allBindingsKept =
            (impInfo.defaultLocal === undefined || keepDefault) &&
            (impInfo.nsLocal === undefined || keepNs) &&
            keptNamedTexts.length === impInfo.named.length;
          if (allBindingsKept) {
            hashParts.push(`i${s}`);
          } else {
            modified = true;
            hashParts.push(
              `it${s}:${keepDefault ? "d" : ""}${keepNs ? "*" : ""}${keptNamedTexts.join(",")}`,
            );
          }
          continue;
        }

        const expInfo = ast.exportDeclByStmt.get(s);
        if (expInfo !== undefined) {
          if (expInfo.specifier === undefined) {
            const keptNamedTexts: string[] = [];
            for (let j = 0; j < expInfo.named.length; j++) {
              if (allExps || liveExps.has(expInfo.named[j].exportName)) {
                keptNamedTexts.push(expInfo.named[j].exportName);
              }
            }
            if (keptNamedTexts.length === 0) {
              modified = true;
              continue;
            }
            if (keptNamedTexts.length === expInfo.named.length) {
              hashParts.push(`e${s}`);
            } else {
              modified = true;
              hashParts.push(`et${s}:${keptNamedTexts.join(",")}`);
            }
            continue;
          }

          const origTarget = file.targets.get(expInfo.specifier);
          if (origTarget === undefined || origTarget === 0) {
            if (origTarget !== undefined) keptSpecifiers.add(expInfo.specifier);
            hashParts.push(`e${s}`);
            continue;
          }
          const targetIdx = origTarget - 1;
          if (reachable[targetIdx] === 0) {
            modified = true;
            continue;
          }
          const needSideEffect = sideEffectFlag[targetIdx] !== 0;

          if (expInfo.isStar) {
            let needed = allExps || needSideEffect;
            if (!needed) {
              for (const expName of liveExps) {
                if (
                  !ast.localExports.has(expName) &&
                  !ast.reExports.has(expName) &&
                  moduleCanExport(targetIdx, expName)
                ) {
                  needed = true;
                  break;
                }
              }
            }
            if (needed) {
              keptSpecifiers.add(expInfo.specifier);
              hashParts.push(`e${s}`);
            } else {
              modified = true;
            }
            continue;
          }

          if (expInfo.nsExportName !== undefined) {
            if (allExps || liveExps.has(expInfo.nsExportName)) {
              keptSpecifiers.add(expInfo.specifier);
              hashParts.push(`e${s}`);
            } else if (needSideEffect) {
              modified = true;
              keptSpecifiers.add(expInfo.specifier);
              hashParts.push(`eb${s}`);
            } else {
              modified = true;
            }
            continue;
          }

          const keptNamedTexts: string[] = [];
          for (let j = 0; j < expInfo.named.length; j++) {
            if (allExps || liveExps.has(expInfo.named[j].exportName)) {
              keptNamedTexts.push(expInfo.named[j].exportName);
            }
          }
          if (keptNamedTexts.length === 0 && !needSideEffect) {
            modified = true;
            continue;
          }
          keptSpecifiers.add(expInfo.specifier);
          if (keptNamedTexts.length === expInfo.named.length) {
            hashParts.push(`e${s}`);
          } else {
            modified = true;
            hashParts.push(`et${s}:${keptNamedTexts.join(",")}`);
          }
          continue;
        }

        if (liveArr[s] !== 0) {
          hashParts.push(`s${s}`);
        } else {
          modified = true;
        }
      }
    } else {
      const fullAst = ensureParsed(oldIdx)!;
      const built = buildKeptStmts(file.sourceFile, fullAst);
      keptStmts = built.keptStmts;
      for (const spec of built.keptSpecifiers) keptSpecifiers.add(spec);
      for (let i = 0; i < built.hashParts.length; i++) hashParts.push(built.hashParts[i]);
      modified = built.modified;
    }

    if (modified) anyPruned = true;

    const nextTargets = new Map<string, number>();
    for (const [spec, t] of file.targets) {
      if (modified && !keptSpecifiers.has(spec)) continue;
      if (t === 0) {
        nextTargets.set(spec, 0);
      } else {
        const mapped = oldToNew[t - 1];
        if (mapped >= 0) nextTargets.set(spec, mapped + 1);
      }
    }
    const nextFacade =
      file.facade === undefined ? undefined : file.facade === 0 ? 0 : oldToNew[file.facade - 1] + 1;

    if (modified) {
      if (keptStmts !== undefined) {
        out[newIdx] = {
          ...file,
          targets: nextTargets,
          facade: nextFacade,
          prunedStatements: keptStmts,
          prunedHash: hashFnv1a(hashParts.join("|")),
        };
      } else {
        const origEnsure = file.ensureSourceFile!;
        const outFile: ProgramFile = {
          ...file,
          targets: nextTargets,
          facade: nextFacade,
          prunedHash: hashFnv1a(hashParts.join("|")),
          ensureSourceFile: () => {
            const sf = origEnsure();
            outFile.sourceFile = sf;
            outFile.ensureSourceFile = undefined;
            const fullAst = analyzeSourceFile(sf);
            outFile.prunedStatements = buildKeptStmts(sf, fullAst).keptStmts;
            return sf;
          },
        };
        out[newIdx] = outFile;
      }
    } else {
      out[newIdx] =
        survivingOldIndices.length < n
          ? { ...file, targets: nextTargets, facade: nextFacade }
          : file;
    }
  }

  flushShakeDiskCache();
  return anyPruned ? out : files;
};
