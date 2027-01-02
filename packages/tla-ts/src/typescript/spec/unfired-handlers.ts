import ts from "@typescript/typescript6";
import { type DomUse, MOUSE_EVENTS, MOUSE_HANDLERS } from "./dom-mouse";

const FIRED = ["onChange", "onClick", "onInput", "onSubmit"];

const FIRED_WITH_FOCUS = ["onBlur", "onFocus", "onMouseDown", "onMouseUp"];

const EVENTS = ["click", "submit", "input"];

const EVENTS_WITH_FOCUS = ["focus", "focusin", "blur", "focusout", "mousedown", "mouseup"];

interface UnfiredEvents {
  handlers: string[];
  listeners: string[];
  unnamedListeners: string[];
}

const isInProgram = (node: ts.Node) => !node.getSourceFile().isDeclarationFile;

const isDomHandler = (node: ts.Node) =>
  ts.isInterfaceDeclaration(node.parent) &&
  node.parent.name.text.endsWith("Attributes") &&
  node.getSourceFile().fileName.includes("/node_modules/@types/react/");

export const getUnfiredEvents = (
  checker: ts.TypeChecker,
  component: ts.Node,
  use: DomUse,
): UnfiredEvents => {
  const isFocusUsed = use.focusUse !== undefined;
  const fired = [
    ...FIRED,
    ...(isFocusUsed ? FIRED_WITH_FOCUS : []),
    ...(use.isMouseNamed ? MOUSE_HANDLERS : []),
  ];
  const events = [
    ...EVENTS,
    ...(isFocusUsed ? EVENTS_WITH_FOCUS : []),
    ...(use.isMouseNamed ? MOUSE_EVENTS : []),
  ];
  const handlers = new Set<string>();
  const listeners = new Set<string>();
  const unnamedListeners = new Set<string>();
  const addListeners = (target: ts.Expression, given: ts.NodeArray<ts.Expression>) => {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(target));
    const isWindow = type.getProperty("document") !== undefined;
    if (given.length < 2 || (!isWindow && type.getProperty("nodeType") === undefined)) return;
    const isSelect = type.symbol?.name === "HTMLSelectElement";
    const nameType = checker.getTypeAtLocation(given[0]);
    for (const member of nameType.isUnion() ? nameType.types : [nameType]) {
      if (!member.isStringLiteral()) {
        unnamedListeners.add(given[0].getText());
        continue;
      }
      const name = member.value;
      const isFired =
        name === "change"
          ? isSelect
          : name === "focus" || name === "blur"
            ? events.includes(name) && (!isWindow || given.length > 2)
            : events.includes(name);
      if (!isFired) listeners.add(name);
    }
  };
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
    } else if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === "addEventListener"
    ) {
      addListeners(node.expression.expression, node.arguments);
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
  return {
    handlers: [...handlers],
    listeners: [...listeners],
    unnamedListeners: [...unnamedListeners],
  };
};
