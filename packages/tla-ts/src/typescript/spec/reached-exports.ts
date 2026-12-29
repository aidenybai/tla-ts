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

export type ReachTest = (kind: SkippedKind, declarations: readonly ts.Node[]) => boolean;

const getTopLevelNames = (file: ts.SourceFile): string[] =>
  file.statements.flatMap((statement) => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.flatMap((declaration) =>
        getBoundNames(declaration.name).map((name) => name.text),
      );
    }
    if (ts.isFunctionDeclaration(statement)) return statement.name?.text ?? [];
    if (ts.isClassDeclaration(statement)) {
      return [statement, ...statement.members].flatMap((node) => node.name?.getText() ?? []);
    }
    if (!ts.isImportDeclaration(statement)) return [];
    const bindings = statement.importClause?.namedBindings;
    return [
      ...(statement.importClause?.name === undefined ? [] : [statement.importClause.name.text]),
      ...(bindings !== undefined && ts.isNamedImports(bindings)
        ? bindings.elements.map((element) => element.name.text)
        : []),
    ];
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
  if (ts.isIdentifier(node)) return [];
  return ts.isObjectLiteralExpression(node)
    ? node.properties.flatMap((property) =>
        ts.isPropertyAssignment(property)
          ? getLoadedValues(property.initializer)
          : ts.isSpreadAssignment(property)
            ? getLoadedValues(property.expression)
            : [],
      )
    : [node];
};

const getReachedDeclarations = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  files: ReadonlySet<ts.SourceFile>,
  names: ReadonlySet<string>,
  roots: readonly ReachRoot[],
): ReadonlySet<ts.Node> => {
  const reached = new Set<ts.Node>();
  const pending = [...roots];
  const getDeclarations = (name: ts.Node) => {
    const symbol = getSymbol(name);
    return (symbol && resolveAlias(checker, symbol).declarations) ?? [];
  };
  const reach = (declaration: ts.Node, isSkipped: (node: ts.Node) => boolean) => {
    if (reached.has(declaration)) return;
    reached.add(declaration);
    if (!files.has(declaration.getSourceFile())) return;
    pending.push({
      node: ts.isBindingElement(declaration)
        ? ts.walkUpBindingElementsAndPatterns(declaration)
        : declaration,
      isSkipped,
    });
  };
  for (let root = pending.pop(); root !== undefined; root = pending.pop()) {
    const isSkipped = root.isSkipped;
    const visit = (node: ts.Node): void => {
      if (isSkipped(node) || ts.isTypeNode(node)) return;
      if (ts.isIdentifier(node) && names.has(node.text) && !isAssignmentTarget(node)) {
        const user = node.parent;
        for (const declaration of getDeclarations(node)) {
          if (declaration === user) continue;
          const members = getObjectMembers(declaration);
          const used =
            members.length > 0 && ts.isPropertyAccessExpression(user) && user.expression === node
              ? getDeclarations(user.name).filter((member) => members.includes(member))
              : [];
          reach(declaration, (child) => members.includes(child));
          for (const member of used.length > 0 ? used : members) reach(member, () => false);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(root.node);
  }
  return reached;
};

export const createReachTest = (
  checker: ts.TypeChecker,
  getSymbol: (node: ts.Node) => ts.Symbol | undefined,
  kinds: ExportKinds,
  symbols: readonly ts.Symbol[],
  called: readonly CalledFunction[],
  memberNames: readonly string[],
): ReachTest => {
  const files = new Set(
    symbols
      .flatMap((symbol) => symbol.declarations ?? [])
      .map((declaration) => declaration.getSourceFile())
      .filter((file) => !file.isDeclarationFile),
  );
  const names = new Set([...[...files].flatMap(getTopLevelNames), ...memberNames]);
  const isBuilt = (type: ts.Type) => kinds.isEffect(type) || kinds.isLayer(type);
  const runners: ReachRoot[] = [];
  const callers: ReachRoot[] = [];
  for (const definition of called) {
    const parent = definition.declaration.parent;
    const node = ts.isClassLike(parent) ? parent : definition.declaration;
    if (definition.returned !== undefined && isBuilt(definition.returned)) {
      callers.push({ node, isSkipped: isGeneratorExpression });
    } else {
      runners.push({ node, isSkipped: () => false });
    }
  }
  const used = getReachedDeclarations(checker, getSymbol, files, names, runners);
  for (const statement of [...files].flatMap((file) => [...file.statements])) {
    if (!ts.isVariableStatement(statement) && !ts.isDeclarationStatement(statement)) {
      runners.push({ node: statement, isSkipped: isUncalledFunction });
      continue;
    }
    const values = ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.flatMap((node) => node.initializer ?? [])
      : ts.isExportAssignment(statement)
        ? [statement.expression]
        : [];
    for (const node of values.flatMap(getLoadedValues)) {
      const type = checker.getTypeAtLocation(node);
      if (
        isBuilt(type) ||
        getSignatures(type).some((signature) => isBuilt(signature.getReturnType()))
      ) {
        callers.push({ node, isSkipped: ts.isFunctionLike });
      } else {
        runners.push({ node, isSkipped: isUncalledFunction });
      }
    }
  }
  const run = getReachedDeclarations(checker, getSymbol, files, names, runners);
  const reached = getReachedDeclarations(checker, getSymbol, files, names, [
    ...runners,
    ...callers,
  ]);
  return (kind, declarations) => {
    const found = kind === "package" ? used : kind === "effect" || kind === "layer" ? run : reached;
    return declarations.some((node) => found.has(node));
  };
};
