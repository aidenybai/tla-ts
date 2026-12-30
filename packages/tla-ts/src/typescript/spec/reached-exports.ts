import ts from "@typescript/typescript6";
import { getBoundNames, isAssignmentTarget, skipCasts } from "../context";
import {
  getSignatures,
  getWritten,
  resolveAlias,
  type ExportKinds,
  type SkippedKind,
} from "./export-kinds";

export interface CalledFunction {
  name: string;
  declaration: ts.Node;
  returned: ts.Type | undefined;
}

interface ReachRoot {
  node: ts.Node;
  isSkipped: (node: ts.Node) => boolean;
}

interface Program {
  files: ReadonlySet<ts.SourceFile>;
  members: ReadonlySet<string>;
}

interface Reach {
  declarations: ReadonlySet<ts.Node>;
  postponed: readonly (ts.Identifier | ts.StringLiteralLike)[];
  passedNames: ReadonlySet<string>;
}

export type ReachTest = (kind: SkippedKind, declarations: readonly ts.Node[]) => boolean;

const getTopLevelNames = (file: ts.SourceFile): string[] =>
  file.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        getBoundNames(declaration.name).map((name) => name.text),
      );
    }
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
      return statement.name?.text ?? [];
    }
    if (ts.isExportAssignment(statement)) return ["default"];
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      return clause !== undefined && ts.isNamedExports(clause)
        ? clause.elements.map((element) => element.name.text)
        : [];
    }
    if (!ts.isImportDeclaration(statement)) return [];
    const bindings = statement.importClause?.namedBindings;
    return [
      ...(statement.importClause?.name === undefined ? [] : [statement.importClause.name]),
      ...(bindings === undefined
        ? []
        : ts.isNamedImports(bindings)
          ? bindings.elements.map((element) => element.name)
          : [bindings.name]),
    ].map((name) => name.text);
  });

const isUncalledFunction = (node: ts.Node) => {
  if (!ts.isFunctionLike(node)) return false;
  const user = ts.findAncestor(node.parent, (parent) => !ts.isParenthesizedExpression(parent));
  return user === undefined || !ts.isCallOrNewExpression(user);
};

const isGeneratorExpression = (node: ts.Node) =>
  ts.isFunctionExpression(node) && node.asteriskToken !== undefined;

const getObjectMembers = (declaration: ts.Node): readonly ts.Node[] => {
  const written = getWritten(declaration);
  const value = written && skipCasts(written);
  return value !== undefined && ts.isObjectLiteralExpression(value) ? value.properties : [];
};

const getLoadedValues = (written: ts.Expression): ts.Expression[] => {
  const node = skipCasts(written);
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap(getLoadedValues);
  if (ts.isSpreadElement(node)) return getLoadedValues(node.expression);
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.flatMap((property) =>
      ts.isPropertyAssignment(property)
        ? getLoadedValues(property.initializer)
        : ts.isSpreadAssignment(property)
          ? getLoadedValues(property.expression)
          : [],
    );
  }
  return ts.isIdentifier(node) || ts.isFunctionLike(node) ? [] : [node];
};

const isUsedName = (node: ts.Node): node is ts.Identifier | ts.StringLiteralLike =>
  ts.isStringLiteralLike(node)
    ? ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node
    : ts.isIdentifier(node) && !isAssignmentTarget(node);

const isMember = (name: ts.Node) => {
  const user = name.parent;
  return ts.isBindingElement(user)
    ? ts.isObjectBindingPattern(user.parent) && (user.propertyName ?? user.name) === name
    : ts.isStringLiteralLike(name) || (ts.isPropertyAccessExpression(user) && user.name === name);
};

const getOwner = (node: ts.Node): ts.Node =>
  ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)
    ? getOwner(node.expression)
    : node;

const isPassed = (name: ts.Node) =>
  !ts.isTypeOfExpression(name.parent) && getOwner(name.parent) !== name;

const isModule = (symbol: ts.Symbol | undefined) =>
  symbol?.declarations?.some(ts.isSourceFile) === true;

const hasReadableExports = (module: ts.Symbol) =>
  module.exports?.has(ts.InternalSymbolName.ExportEquals) !== true &&
  module.declarations?.some(
    (file) =>
      ts.isSourceFile(file) && !file.isDeclarationFile && /\.[cm]?tsx?$/.test(file.fileName),
  ) === true;

const getReach = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  program: Program,
  roots: readonly ReachRoot[],
  previous?: Reach,
): Reach => {
  const names = new Set([...[...program.files].flatMap(getTopLevelNames), ...program.members]);
  const reached = new Set(previous?.declarations);
  let postponed = [...(previous?.postponed ?? [])];
  const pending = [...roots];
  const passedNames = new Set(previous?.passedNames);
  const resolveName = (name: ts.Node) => {
    const user = name.parent;
    const symbol =
      ts.isIdentifier(name) &&
      ts.isBindingElement(user) &&
      ts.isObjectBindingPattern(user.parent) &&
      user.name === name &&
      user.propertyName === undefined
        ? checker.getPropertyOfType(checker.getTypeAtLocation(user.parent), name.text)
        : getSymbol(name);
    return symbol && resolveAlias(checker, symbol);
  };
  const passModule = (passed: ts.Symbol | undefined) => {
    const modules = new Set([passed]);
    for (const module of modules) {
      if (module === undefined || !hasReadableExports(module)) {
        for (const name of names) passedNames.add(name);
        return;
      }
      for (const exported of checker.getExportsOfModule(module)) {
        const target = resolveAlias(checker, exported);
        passedNames.add(exported.name);
        if (isModule(target) || target.declarations === undefined) modules.add(target);
      }
    }
  };
  const reachDeclaration = (declaration: ts.Node, isSkipped: ReachRoot["isSkipped"]) => {
    if (reached.has(declaration)) return;
    reached.add(declaration);
    pending.push({
      node: ts.isBindingElement(declaration)
        ? ts.walkUpBindingElementsAndPatterns(declaration)
        : declaration,
      isSkipped,
    });
  };
  const reach = (name: ts.Node) => {
    const symbol = resolveName(name);
    if (symbol === undefined) return;
    const isUnresolved =
      symbol.declarations === undefined &&
      ((getSymbol(name)?.flags ?? 0) & ts.SymbolFlags.Alias) !== 0;
    if (isPassed(name) && (isModule(symbol) || isUnresolved)) passModule(symbol);
    const user = name.parent;
    for (const declaration of symbol.declarations ?? []) {
      const file = declaration.getSourceFile();
      if (file.isDeclarationFile) reached.add(declaration).add(file);
      if (declaration === user || ts.isSourceFile(declaration) || !program.files.has(file))
        continue;
      const members = getObjectMembers(declaration);
      const used =
        members.length > 0 && ts.isPropertyAccessExpression(user) && user.expression === name
          ? (resolveName(user.name)?.declarations ?? []).filter((member) =>
              members.includes(member),
            )
          : [];
      reachDeclaration(declaration, (child) => members.includes(child));
      for (const member of used.length > 0 ? used : members) reachDeclaration(member, () => false);
    }
  };
  const canWait = (name: ts.Identifier | ts.StringLiteralLike) =>
    isMember(name) &&
    !program.members.has(name.text) &&
    !passedNames.has(name.text) &&
    !isModule(resolveName(getOwner(name.parent)));
  const visitPending = () => {
    for (let root = pending.pop(); root !== undefined; root = pending.pop()) {
      const isSkipped = root.isSkipped;
      const visit = (node: ts.Node): void => {
        if (isSkipped(node) || ts.isTypeNode(node)) return;
        if (isUsedName(node) && names.has(node.text)) {
          if (canWait(node)) postponed.push(node);
          else reach(node);
        }
        if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          passModule(checker.getSymbolAtLocation(node.arguments[0]));
        }
        ts.forEachChild(node, visit);
      };
      visit(root.node);
    }
  };
  const takeReady = () => {
    const ready = postponed.filter((name) => passedNames.has(name.text));
    postponed = postponed.filter((name) => !passedNames.has(name.text));
    return ready;
  };
  visitPending();
  for (let ready = takeReady(); ready.length > 0; ready = takeReady()) {
    for (const name of ready) reach(name);
    visitPending();
  }
  return { declarations: reached, postponed, passedNames };
};

export const createReachTest = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  kinds: ExportKinds,
  symbols: readonly ts.Symbol[],
  called: readonly CalledFunction[],
  memberNames: readonly string[],
): ReachTest => {
  const walk = () => {
    const files = new Set(
      symbols
        .flatMap((symbol) => symbol.declarations ?? [])
        .map((declaration) => declaration.getSourceFile())
        .filter((file) => !file.isDeclarationFile),
    );
    const isBuilt = (type: ts.Type) => kinds.isEffect(type) || kinds.isLayer(type);
    const buildsEffect = (type: ts.Type) =>
      isBuilt(type) || getSignatures(type).some((signature) => isBuilt(signature.getReturnType()));
    const isBuilder = (node: ts.Node) => {
      const type = checker.getTypeAtLocation(node);
      if (buildsEffect(type)) return true;
      const hidden = getSignatures(type).length === 0 ? kinds.getHiddenType(node) : undefined;
      return hidden !== undefined && buildsEffect(hidden);
    };
    const methodNames = called.flatMap((definition) => {
      const name = ts.isClassElement(definition.declaration)
        ? definition.declaration.name
        : undefined;
      return name !== undefined &&
        "text" in name &&
        definition.returned !== undefined &&
        isBuilt(definition.returned)
        ? name.text
        : [];
    });
    const program = { files, members: new Set([...memberNames, ...methodNames]) };
    const users: ReachRoot[] = [];
    const runners: ReachRoot[] = [];
    const callers: ReachRoot[] = [];
    for (const definition of called) {
      const parent = definition.declaration.parent;
      const node = ts.isClassLike(parent) ? parent : definition.declaration;
      if (definition.returned !== undefined && isBuilt(definition.returned)) {
        callers.push({ node, isSkipped: isGeneratorExpression });
      } else {
        users.push({ node, isSkipped: () => false });
      }
    }
    for (const statement of [...files].flatMap((file) => [...file.statements])) {
      if (!ts.isVariableStatement(statement) && !ts.isDeclarationStatement(statement)) {
        runners.push({ node: statement, isSkipped: isUncalledFunction });
        continue;
      }
      const declarations = ts.isVariableStatement(statement)
        ? statement.declarationList.declarations
        : ts.isExportAssignment(statement)
          ? [statement]
          : [];
      for (const declaration of declarations) {
        const written = ts.isExportAssignment(declaration)
          ? declaration.expression
          : declaration.initializer;
        if (written === undefined) continue;
        for (const node of getLoadedValues(written)) {
          const isWhole =
            skipCasts(written) === node &&
            ts.isVariableDeclaration(declaration) &&
            ts.isIdentifier(declaration.name);
          if (isBuilder(isWhole ? declaration : node)) {
            callers.push({ node, isSkipped: ts.isFunctionLike });
          } else {
            runners.push({ node, isSkipped: isUncalledFunction });
          }
        }
      }
    }
    const used = getReach(checker, getSymbol, program, users);
    const run = getReach(checker, getSymbol, program, runners, used);
    const reached = getReach(checker, getSymbol, program, callers, run);
    return {
      package: used,
      effect: run,
      layer: run,
      "effect function": reached,
      function: reached,
      any: reached,
    };
  };
  let found: ReturnType<typeof walk> | undefined;
  return (kind, declarations) => {
    found ??= walk();
    const declared = found[kind].declarations;
    return declarations.some((node) => declared.has(node));
  };
};
