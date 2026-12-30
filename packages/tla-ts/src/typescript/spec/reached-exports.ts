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
  postponed: readonly ts.Node[];
  isModulePassed: boolean;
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
    if (ts.isModuleDeclaration(statement)) return [statement.name.text];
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

const isModule = (declaration: ts.Node) =>
  ts.isSourceFile(declaration) || ts.isModuleDeclaration(declaration);

export const getReach = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  program: Program,
  roots: readonly ReachRoot[],
  previous?: Reach,
): Reach => {
  const names = new Set([...[...program.files].flatMap(getTopLevelNames), ...program.methods]);
  const reached = new Set(previous?.declarations);
  const postponed = [...(previous?.postponed ?? [])];
  const pending = [...roots];
  let isModulePassed = previous?.isModulePassed === true;
  const getDeclarations = (name: ts.Node) => {
    const user = name.parent;
    const symbol =
      ts.isIdentifier(name) &&
      ts.isBindingElement(user) &&
      ts.isObjectBindingPattern(user.parent) &&
      user.name === name &&
      user.propertyName === undefined
        ? checker.getPropertyOfType(checker.getTypeAtLocation(user.parent), name.text)
        : getSymbol(name);
    return (
      (symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
        ? checker.getAliasedSymbol(symbol)
        : symbol
      )?.declarations ?? []
    ).filter((declaration) => program.files.has(declaration.getSourceFile()));
  };
  const reach = (name: ts.Node) => {
    for (const declaration of getDeclarations(name)) {
      if (isModule(declaration) && isPassed(name)) isModulePassed = true;
      if (declaration === name.parent || reached.has(declaration) || ts.isSourceFile(declaration)) {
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
    !getDeclarations(getOwner(name.parent)).some(isModule);
  while (pending.length > 0 || (isModulePassed && postponed.length > 0)) {
    const root = pending.pop();
    if (root === undefined) {
      for (const name of postponed.splice(0)) reach(name);
      continue;
    }
    const visit = (node: ts.Node): void => {
      if (root.isSkipped(node) || ts.isTypeNode(node)) return;
      if (isUsedName(node) && names.has(node.text)) {
        if (canWait(node)) postponed.push(node);
        else reach(node);
      }
      if (node.kind === ts.SyntaxKind.ImportKeyword) isModulePassed = true;
      ts.forEachChild(node, visit);
    };
    visit(root.node);
  }
  return { declarations: reached, postponed, isModulePassed };
};
