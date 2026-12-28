import ts from "@typescript/typescript6";
import { TlaTypeScriptError } from "../errors";
import { getPresent } from "../get-present";
import type { SpecProgram } from "./program";
import {
  createUseReader,
  getFunctionNode,
  getRoot,
  getValueSymbol,
  getWrittenTargets,
  UNFOLLOWED_CHANGE,
} from "./subject";

const isFunctionWithBody = (node: ts.Node): node is ts.FunctionLikeDeclaration =>
  ts.isFunctionLike(node) && "body" in node && node.body !== undefined;

const isStatic = (node: ts.Node) =>
  ts.canHaveModifiers(node) &&
  ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword) === true;

const isLoadStatement = (statement: ts.Statement) =>
  !ts.isImportDeclaration(statement) &&
  !ts.isExportDeclaration(statement) &&
  !ts.isVariableStatement(statement) &&
  !ts.isFunctionDeclaration(statement) &&
  !ts.isClassDeclaration(statement) &&
  !ts.isInterfaceDeclaration(statement) &&
  !ts.isTypeAliasDeclaration(statement);

export const createEscapeGuard = (program: SpecProgram) => {
  const checker = program.checker;
  const declarations = new Map<ts.Symbol, ts.Node>();
  const functions = new Set<ts.Symbol>();
  const values = new Set<ts.Symbol>();
  const loadStatements = program.sourceFiles.flatMap((file) =>
    file.statements.filter(isLoadStatement),
  );
  const addBindings = (name: ts.BindingName, declaration: ts.VariableDeclaration): void => {
    if (!ts.isIdentifier(name)) {
      for (const element of name.elements) {
        if (ts.isBindingElement(element)) addBindings(element.name, declaration);
      }
      return;
    }
    const symbol = getPresent(getValueSymbol(checker, name));
    declarations.set(symbol, declaration);
    if (getFunctionNode(declaration.initializer) === undefined) values.add(symbol);
    else functions.add(symbol);
  };
  for (const file of program.sourceFiles) {
    for (const statement of file.statements) {
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          addBindings(declaration.name, declaration);
        }
      }
      if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name !== undefined
      ) {
        const symbol = getPresent(getValueSymbol(checker, statement.name));
        declarations.set(symbol, statement);
        if (ts.isFunctionDeclaration(statement)) functions.add(symbol);
      }
    }
  }
  const readUses = createUseReader(checker, values, functions);

  const isWritingReceiver = (node: ts.Node): boolean =>
    getWrittenTargets(node).some((target) => getRoot(target).kind === ts.SyntaxKind.ThisKeyword) ||
    (ts.forEachChild(node, isWritingReceiver) ?? false);

  const isWriting = (node: ts.FunctionLikeDeclaration, exportedClass: ts.Node | undefined) => {
    const read = readUses(node);
    return (
      read.isMutating ||
      [...read.uses.writes].some((symbol) => declarations.has(symbol)) ||
      (!ts.isConstructorDeclaration(node) &&
        (node.parent !== exportedClass || isStatic(node)) &&
        isWritingReceiver(node))
    );
  };

  const requireNoWriter = (starts: readonly ts.Node[], exportedClass?: ts.Node) => {
    const followed = new Set(starts);
    const visit = (node: ts.Node) => {
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
      if (isFunctionWithBody(node) && isWriting(node, exportedClass)) {
        throw new TlaTypeScriptError(UNFOLLOWED_CHANGE, node);
      }
      if (ts.isIdentifier(node)) {
        const symbol = getValueSymbol(checker, node);
        const declaration = symbol === undefined ? undefined : declarations.get(symbol);
        if (declaration !== undefined) followed.add(declaration);
      }
      ts.forEachChild(node, visit);
    };
    for (const node of followed) visit(node);
  };

  return {
    checkExport: (declaration: ts.Declaration) =>
      requireNoWriter(
        [declaration, ...loadStatements],
        ts.isClassDeclaration(declaration) ? declaration : undefined,
      ),
    checkResult: (node: ts.FunctionLikeDeclaration) =>
      requireNoWriter([...node.parameters, getPresent(node.body), ...loadStatements]),
    checkProperties: (exported: ReadonlySet<ts.Symbol>) => {
      const isProperty = (node: ts.Node): boolean =>
        getWrittenTargets(node).some((target) => {
          const symbol = getValueSymbol(checker, getRoot(target));
          return symbol !== undefined && functions.has(symbol) && exported.has(symbol);
        }) ||
        (ts.forEachChild(node, isProperty) ?? false);
      requireNoWriter(loadStatements.filter(isProperty));
    },
  };
};
