import ts from "@typescript/typescript6";
import { resolveImport, resolveRequire } from "../common-js";
import { isTypeReference, skipCasts } from "../context";
import type { ProgramSystem } from "../system";

export interface ReactProject {
  isReactJsx: boolean;
  hasReactServer: boolean;
}

export const RENDER = "$tlaTsRender";

const REACT_RUNTIMES = new Set(["react/jsx-runtime", "react/jsx-dev-runtime"]);

const getSpecifiers = (statement: ts.Statement) =>
  ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)
    ? [statement.moduleSpecifier.text]
    : ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.flatMap((declaration) => {
          const initializer =
            declaration.initializer === undefined ? undefined : skipCasts(declaration.initializer);
          return initializer !== undefined &&
            ts.isCallExpression(initializer) &&
            ts.isIdentifier(initializer.expression) &&
            initializer.expression.text === "require" &&
            initializer.arguments.length === 1 &&
            ts.isStringLiteral(initializer.arguments[0])
            ? [initializer.arguments[0].text]
            : [];
        })
      : [];

export const getReactProject = (
  compiled: ts.SourceFile,
  fileName: string,
  isCommonJs: boolean,
  system: ProgramSystem,
): ReactProject => {
  const runtimes = compiled.statements
    .flatMap(getSpecifiers)
    .filter((specifier) => /\/jsx(?:-dev)?-runtime$/.test(specifier));
  const resolve = isCommonJs ? resolveRequire : resolveImport;
  return {
    isReactJsx:
      runtimes.every((runtime) => REACT_RUNTIMES.has(runtime)) &&
      (runtimes.length > 0 || !/\.[cm]?[jt]sx$/.test(fileName)),
    hasReactServer: ["react", "react-dom/server"].every(
      (specifier) => resolve(system, specifier, fileName) !== undefined,
    ),
  };
};

export const getRenderHelper = (isCommonJs: boolean) =>
  isCommonJs
    ? `const ${RENDER} = (component, props) => require("react-dom/server").renderToString(require("react").createElement(component, props));`
    : `import { createElement as $tlaTsCreateElement } from "react";\nimport { renderToString as $tlaTsRenderToString } from "react-dom/server";\nconst ${RENDER} = (component, props) => $tlaTsRenderToString($tlaTsCreateElement(component, props));`;

const getReturned = (body: ts.ConciseBody): ts.Expression[] => {
  if (!ts.isBlock(body)) return [body];
  const returned: ts.Expression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isReturnStatement(node) && node.expression !== undefined) returned.push(node.expression);
    else if (!ts.isFunctionLike(node)) ts.forEachChild(node, visit);
  };
  visit(body);
  return returned;
};

const isJsx = (node: ts.Expression): boolean => {
  const inner = skipCasts(node);
  return (
    ts.isJsxElement(inner) ||
    ts.isJsxSelfClosingElement(inner) ||
    ts.isJsxFragment(inner) ||
    (ts.isConditionalExpression(inner) && (isJsx(inner.whenTrue) || isJsx(inner.whenFalse))) ||
    (ts.isBinaryExpression(inner) &&
      [
        ts.SyntaxKind.AmpersandAmpersandToken,
        ts.SyntaxKind.BarBarToken,
        ts.SyntaxKind.QuestionQuestionToken,
      ].includes(inner.operatorToken.kind) &&
      (isJsx(inner.left) || isJsx(inner.right)))
  );
};

const getExported = (checker: ts.TypeChecker, symbol: ts.Symbol | undefined, name: string) =>
  symbol === undefined
    ? undefined
    : checker.getExportsOfModule(symbol).find((member) => member.name === name);

export const createComponentReader = (checker: ts.TypeChecker, sourceFile: ts.SourceFile) => {
  const found = checker.resolveName("React", sourceFile, ts.SymbolFlags.Namespace, false);
  const react =
    found !== undefined && found.flags & ts.SymbolFlags.Alias
      ? checker.getAliasedSymbol(found)
      : found;
  const node = getExported(checker, react, "ReactNode");
  const element = getExported(checker, getExported(checker, react, "JSX"), "Element");
  const types =
    node === undefined || element === undefined
      ? undefined
      : {
          node: checker.getDeclaredTypeOfSymbol(node),
          element: checker.getDeclaredTypeOfSymbol(element),
        };
  const isProps = (type: ts.Type): boolean =>
    type.isUnion()
      ? type.types.every(isProps)
      : (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0 ||
        ((type.flags & ts.TypeFlags.Object) !== 0 &&
          !checker.isArrayType(type) &&
          !checker.isTupleType(type) &&
          type.getCallSignatures().length === 0 &&
          type.getProperty("key") === undefined);
  const holdsElement = (type: ts.Type): boolean =>
    types !== undefined &&
    (type.isUnion()
      ? type.types.some(holdsElement)
      : (type.flags & ts.TypeFlags.Any) === 0 &&
        (checker.isTypeAssignableTo(type, types.element) ||
          ((checker.isArrayType(type) || checker.isTupleType(type)) &&
            isTypeReference(type) &&
            checker.getTypeArguments(type).some(holdsElement))));
  return (parameters: readonly ts.Type[], returned: ts.Type, body: ts.ConciseBody) =>
    parameters.length <= 1 &&
    parameters.every(isProps) &&
    (types === undefined
      ? (returned.flags & ts.TypeFlags.Any) !== 0 && getReturned(body).some(isJsx)
      : (returned.flags & ts.TypeFlags.Any) === 0 &&
        checker.isTypeAssignableTo(returned, types.node) &&
        holdsElement(returned));
};
