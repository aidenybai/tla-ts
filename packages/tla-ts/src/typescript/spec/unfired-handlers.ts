import ts from "@typescript/typescript6";

const FIRED = ["onChange", "onClick", "onInput", "onSubmit"];

const FIRED_WITH_FOCUS = [...FIRED, "onBlur", "onFocus", "onMouseDown", "onMouseUp"];

const isInProgram = (node: ts.Node) => !node.getSourceFile().isDeclarationFile;

const isDomHandler = (node: ts.Node) =>
  ts.isInterfaceDeclaration(node.parent) &&
  node.parent.name.text.endsWith("Attributes") &&
  node.getSourceFile().fileName.includes("/node_modules/@types/react/");

export const getUnfiredHandlers = (
  checker: ts.TypeChecker,
  component: ts.Node,
  isFocusUsed: boolean,
): string[] => {
  const fired = isFocusUsed ? FIRED_WITH_FOCUS : FIRED;
  const handlers = new Set<string>();
  const addHandlers = (props: ts.Expression, names: readonly string[]) => {
    const unfired = names.filter(
      (name) => /^on[A-Z]/.test(name) && !fired.includes(name.replace(/Capture$/, "")),
    );
    if (unfired.length === 0) return;
    const type = checker.getContextualType(props);
    const isUntypedElement =
      ts.isJsxAttributes(props) &&
      ts.isIdentifier(props.parent.tagName) &&
      /^[a-z]/.test(props.parent.tagName.text) &&
      type !== undefined &&
      (type.flags & ts.TypeFlags.Any) !== 0;
    for (const name of unfired) {
      if (isUntypedElement || type?.getProperty(name)?.declarations?.every(isDomHandler) === true) {
        handlers.add(name);
      }
    }
  };
  const visited = new Set<ts.Node>();
  const visit = (node: ts.Node): void => {
    if (visited.has(node) || ts.isTypeNode(node)) return;
    visited.add(node);
    if (ts.isJsxAttributes(node)) {
      addHandlers(
        node,
        node.properties.flatMap((property) =>
          ts.isJsxAttribute(property)
            ? [property.name.getText()]
            : checker
                .getPropertiesOfType(checker.getTypeAtLocation(property.expression))
                .flatMap((member) =>
                  member.declarations?.some(ts.isPropertyAssignment) ? [member.name] : [],
                ),
        ),
      );
    } else if (ts.isObjectLiteralExpression(node)) {
      addHandlers(
        node,
        node.properties.flatMap((property) =>
          property.name !== undefined &&
          (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))
            ? [property.name.text]
            : [],
        ),
      );
    } else if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      const target =
        symbol !== undefined && (symbol.flags & ts.SymbolFlags.Alias) !== 0
          ? checker.getAliasedSymbol(symbol)
          : symbol;
      for (const declaration of target?.declarations ?? []) {
        if (
          isInProgram(declaration) &&
          (ts.isFunctionDeclaration(declaration) ||
            ts.isVariableDeclaration(declaration) ||
            ts.isClassDeclaration(declaration))
        ) {
          visit(declaration);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(component);
  return [...handlers];
};
