import ts from "@typescript/typescript6";
import { getBoundNames, isAssignmentTarget } from "../context";

export interface ReachRoot {
  node: ts.Node;
  isSkipped: (node: ts.Node) => boolean;
}

interface Program {
  files: ReadonlySet<ts.SourceFile>;
  methods: ReadonlySet<string>;
}

export interface Reach {
  declarations: ReadonlySet<ts.Node>;
  postponed: readonly (ts.Identifier | ts.StringLiteralLike)[];
  passedNames: ReadonlySet<string>;
}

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

export const getReach = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  program: Program,
  roots: readonly ReachRoot[],
  previous?: Reach,
): Reach => {
  const names = new Set([...[...program.files].flatMap(getTopLevelNames), ...program.methods]);
  const reached = new Set(previous?.declarations);
  let postponed = [...(previous?.postponed ?? [])];
  const pending = [...roots];
  const passedNames = new Set(previous?.passedNames);
  const resolveAlias = (symbol: ts.Symbol) =>
    (symbol.flags & ts.SymbolFlags.Alias) === 0 ? symbol : checker.getAliasedSymbol(symbol);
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
    return symbol && resolveAlias(symbol);
  };
  const passModule = (passed: ts.Symbol | undefined) => {
    const modules = new Set([passed]);
    for (const module of modules) {
      if (module === undefined || !hasReadableExports(module)) {
        for (const name of names) passedNames.add(name);
        return;
      }
      for (const exported of checker.getExportsOfModule(module)) {
        const target = resolveAlias(exported);
        passedNames.add(exported.name);
        if (isModule(target) || target.declarations === undefined) modules.add(target);
      }
    }
  };
  const reach = (name: ts.Node) => {
    const symbol = resolveName(name);
    if (symbol === undefined) return;
    const isUnresolved =
      symbol.declarations === undefined &&
      ((getSymbol(name)?.flags ?? 0) & ts.SymbolFlags.Alias) !== 0;
    if (isPassed(name) && (isModule(symbol) || isUnresolved)) passModule(symbol);
    for (const declaration of symbol.declarations ?? []) {
      if (
        declaration === name.parent ||
        reached.has(declaration) ||
        ts.isSourceFile(declaration) ||
        !program.files.has(declaration.getSourceFile())
      ) {
        continue;
      }
      reached.add(declaration);
      pending.push({
        node: ts.isBindingElement(declaration)
          ? ts.walkUpBindingElementsAndPatterns(declaration)
          : declaration,
        isSkipped: () => false,
      });
    }
  };
  const canWait = (name: ts.Identifier | ts.StringLiteralLike) =>
    isMember(name) &&
    !program.methods.has(name.text) &&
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
