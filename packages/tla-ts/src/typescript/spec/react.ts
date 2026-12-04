import ts from "@typescript/typescript6";
import { resolveImport } from "../common-js";
import { isTypeReference, skipCasts } from "../context";
import type { ProgramSystem } from "../system";

export interface ReactProject {
  isReactJsx: boolean;
  isMountable: boolean;
}

export const DOM_MODULE = "tla-ts:dom";

export const DRIVER = {
  render: "$tlaTsRender",
  renderHook: "$tlaTsRenderHook",
  mount: "$tlaTsMount",
  events: "$tlaTsEvents",
  fire: "$tlaTsFire",
  view: "$tlaTsView",
  timed: "$tlaTsTimed",
};

export const DOM_MODEL = `class Node {
  constructor(nodeType, nodeName, ownerDocument, nodeValue) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
    this.nodeValue = nodeValue;
    this.childNodes = [];
    this.parentNode = null;
    this.listeners = [];
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling() {
    const siblings = this.parentNode === null ? [] : this.parentNode.childNodes;
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get textContent() {
    return this.nodeType === 3 || this.nodeType === 8
      ? this.nodeValue
      : this.childNodes.map((child) => (child.nodeType === 8 ? "" : child.textContent)).join("");
  }
  set textContent(text) {
    if (this.nodeType === 3 || this.nodeType === 8) this.nodeValue = text;
    else {
      for (const child of this.childNodes) child.parentNode = null;
      this.childNodes = [];
      if (text !== "") this.appendChild(this.ownerDocument.createTextNode(text));
    }
  }
  get data() {
    return this.nodeValue;
  }
  set data(text) {
    this.nodeValue = text;
  }
  appendChild(child) {
    return this.insertBefore(child, null);
  }
  insertBefore(child, before) {
    if (child.parentNode !== null) child.parentNode.removeChild(child);
    const index = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  addEventListener(type, listener, options) {
    const capture = options === true || (typeof options === "object" && options.capture === true);
    this.listeners.push({ type, listener, capture });
  }
  removeEventListener(type, listener, options) {
    const capture = options === true || (typeof options === "object" && options.capture === true);
    this.listeners = this.listeners.filter(
      (entry) => entry.type !== type || entry.listener !== listener || entry.capture !== capture,
    );
  }
}

class Element extends Node {
  constructor(tagName, ownerDocument, namespaceURI) {
    super(1, tagName.toUpperCase(), ownerDocument, null);
    this.tagName = tagName.toUpperCase();
    this.namespaceURI = namespaceURI;
    this.attributes = new Map();
    this.style = {};
    if (this.tagName === "INPUT") Object.assign(this, { type: "text", value: "", checked: false });
    if (this.tagName === "TEXTAREA" || this.tagName === "SELECT") this.value = "";
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
}

class Document extends Node {
  constructor() {
    super(9, "#document", null, null);
    this.oninput = null;
    this.defaultView = {
      document: this,
      event: undefined,
      HTMLIFrameElement: class HTMLIFrameElement {},
      addEventListener() {},
      removeEventListener() {},
    };
    this.documentElement = this.createElement("html");
    this.appendChild(this.documentElement);
    this.body = this.createElement("body");
    this.documentElement.appendChild(this.body);
  }
  get activeElement() {
    return this.body;
  }
  createElement(tagName) {
    return new Element(tagName, this, "http://www.w3.org/1999/xhtml");
  }
  createElementNS(namespaceURI, tagName) {
    return new Element(tagName, this, namespaceURI);
  }
  createTextNode(text) {
    return new Node(3, "#text", this, text);
  }
  createComment(text) {
    return new Node(8, "#comment", this, text);
  }
}

const document = new Document();
const window = document.defaultView;
const reported = [];
Object.assign(globalThis, {
  window,
  document,
  reportError: (error) => {
    reported.push(error);
  },
});

let isTimed = false;
for (const name of ["setTimeout", "setInterval"]) {
  globalThis[name] = new Proxy(globalThis[name], {
    apply(target, self, args) {
      isTimed = true;
      return Reflect.apply(target, self, args);
    },
  });
}

export const takeTimed = () => {
  const wasTimed = isTimed;
  isTimed = false;
  return wasTimed;
};

export const rethrow = () => {
  if (reported.length === 0) return;
  const error = reported[0];
  reported.length = 0;
  throw error;
};

const getElements = (node) =>
  node.childNodes.flatMap((child) => (child.nodeType === 1 ? [child, ...getElements(child)] : []));

const getRendered = () => document.body.childNodes.flatMap(getElements);

const isInLink = (node) =>
  node.nodeType === 1 && ((node.tagName === "A" && node.hasAttribute("href")) || isInLink(node.parentNode));

const CHANGED = ["", "a", "b"];

export const getEvents = () =>
  getRendered().flatMap((element, index) => {
    const label = \`\${element.tagName.toLowerCase()} \${index + 1}\`;
    if (element.hasAttribute("disabled") || isInLink(element)) return [];
    const isTyped =
      element.tagName === "TEXTAREA" ||
      (element.tagName === "INPUT" &&
        !["button", "checkbox", "radio", "reset", "submit"].includes(element.type));
    const values =
      element.tagName === "SELECT"
        ? getElements(element).flatMap((option) =>
            option.tagName === "OPTION" ? [option.value ?? option.getAttribute("value") ?? option.textContent] : [],
          )
        : isTyped
          ? CHANGED
          : [];
    return [
      ["click", label, ""],
      ...(element.tagName === "FORM" ? [["submit", label, ""]] : []),
      ...values.flatMap((value) => (value === element.value ? [] : [["change", label, value]])),
    ];
  });

const dispatch = (target, type) => {
  const path = [];
  for (let node = target; node !== null; node = node.parentNode) path.push(node);
  const event = {
    type,
    target,
    srcElement: target,
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    isPropagationStopped: false,
    timeStamp: 0,
    isTrusted: true,
    eventPhase: 0,
    currentTarget: null,
    stopPropagation() {
      this.isPropagationStopped = true;
    },
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  const run = (node, phase, isCapture) => {
    event.currentTarget = node;
    event.eventPhase = phase;
    for (const entry of node.listeners) {
      if (entry.type === type && entry.capture === isCapture) entry.listener(event);
    }
  };
  window.event = event;
  for (let index = path.length - 1; index > 0 && !event.isPropagationStopped; index -= 1)
    run(path[index], 1, true);
  if (!event.isPropagationStopped) run(target, 2, true);
  if (!event.isPropagationStopped) run(target, 2, false);
  for (let index = 1; index < path.length && !event.isPropagationStopped; index += 1)
    run(path[index], 3, false);
  window.event = undefined;
  return event;
};

export const fire = (kind, label, value) => {
  const element = getRendered()[Number(label.slice(label.lastIndexOf(" ") + 1)) - 1];
  const type = element.type;
  if (kind === "change") {
    element.value = value;
    dispatch(element, element.tagName === "SELECT" ? "change" : "input");
  } else if (kind === "click" && element.tagName === "INPUT" && (type === "checkbox" || type === "radio")) {
    const wasChecked = element.checked === true;
    element.checked = type === "radio" || !wasChecked;
    if (dispatch(element, "click").defaultPrevented) element.checked = wasChecked;
  } else dispatch(element, kind);
};

const getText = (text) =>
  text.replace(/[^ -~]/g, (character) => \`\\\\u\${character.charCodeAt(0).toString(16).padStart(4, "0")}\`);

const getHtml = (node) =>
  node.nodeType === 3
    ? getText(node.nodeValue)
    : node.nodeType === 1
      ? \`<\${node.tagName.toLowerCase()}>\${node.childNodes.map(getHtml).join("")}</\${node.tagName.toLowerCase()}>\`
      : "";

export const getRenderedHtml = () => document.body.childNodes.map((container) => container.childNodes.map(getHtml).join("")).join("");
`;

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
  return {
    isReactJsx:
      runtimes.every((runtime) => REACT_RUNTIMES.has(runtime)) &&
      (runtimes.length > 0 || !/\.[cm]?[jt]sx$/.test(fileName)),
    isMountable:
      !isCommonJs &&
      ["react", "react-dom", "react-dom/client", "react-dom/server"].every(
        (specifier) => resolveImport(system, specifier, fileName) !== undefined,
      ),
  };
};

export const DRIVER_IMPORT = `import { fire as $tlaTsDomFire, getEvents as $tlaTsDomEvents, getRenderedHtml as $tlaTsDomHtml, rethrow as $tlaTsRethrow, takeTimed as $tlaTsTakeTimed } from ${JSON.stringify(DOM_MODULE)}; `;

export const DRIVER_CODE = `import { createElement as $tlaTsCreateElement } from "react";
import { flushSync as $tlaTsFlushSync } from "react-dom";
import { createRoot as $tlaTsCreateRoot } from "react-dom/client";
import { renderToString as $tlaTsRenderToString } from "react-dom/server";
const ${DRIVER.render} = (component, props) => $tlaTsRenderToString($tlaTsCreateElement(component, props));
const ${DRIVER.renderHook} = (hook, ...args) => {
  let result;
  $tlaTsRenderToString(
    $tlaTsCreateElement(() => {
      result = hook(...args);
      return null;
    }),
  );
  return result;
};
let $tlaTsEvent = "";
const $tlaTsShow = (value) => {
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
};
const ${DRIVER.mount} = (component, props) => {
  $tlaTsEvent = \`mount \${component.name}\${props === undefined ? "" : \` \${$tlaTsShow(props)}\`}\`;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = $tlaTsCreateRoot(container);
  $tlaTsFlushSync(() => root.render($tlaTsCreateElement(component, props)));
  $tlaTsRethrow();
  return $tlaTsTakeTimed();
};
const ${DRIVER.events} = () => $tlaTsDomEvents();
const ${DRIVER.fire} = (kind, label, value) => {
  $tlaTsEvent = kind === "change" ? \`change \${label} \${JSON.stringify(value)}\` : \`\${kind} \${label}\`;
  $tlaTsFlushSync(() => $tlaTsDomFire(kind, label, value));
  $tlaTsRethrow();
  return $tlaTsTakeTimed();
};
const ${DRIVER.view} = () => [$tlaTsEvent, $tlaTsDomHtml()];
const ${DRIVER.timed} = () => $tlaTsTakeTimed();`;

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
