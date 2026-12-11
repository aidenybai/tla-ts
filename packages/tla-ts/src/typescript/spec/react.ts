import ts from "@typescript/typescript6";
import { resolveImport } from "../common-js";
import { isTypeReference, skipCasts } from "../context";
import type { ProgramSystem } from "../system";
import { getUnitsOf } from "./units";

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

const NAMESPACES = [
  {
    uri: "http://www.w3.org/1999/xhtml",
    element: "HTMLElement",
    tagMaps: ["HTMLElementTagNameMap", "HTMLElementDeprecatedTagNameMap"],
  },
  { uri: "http://www.w3.org/2000/svg", element: "SVGElement", tagMaps: ["SVGElementTagNameMap"] },
  {
    uri: "http://www.w3.org/1998/Math/MathML",
    element: "MathMLElement",
    tagMaps: ["MathMLElementTagNameMap"],
  },
];

export const getDomDefinitions = (declarations: ts.SourceFile) => {
  const interfaces = new Map<string, ts.InterfaceDeclaration[]>();
  const globals = new Set<string>();
  for (const statement of declarations.statements) {
    if (ts.isInterfaceDeclaration(statement)) {
      interfaces.set(statement.name.text, [
        ...(interfaces.get(statement.name.text) ?? []),
        statement,
      ]);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) globals.add(declaration.name.text);
      }
    } else if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      globals.add(statement.name.text);
    }
  }
  const getMembers = (name: string) =>
    (interfaces.get(name) ?? []).flatMap((declaration) => [...declaration.members]);
  const getMemberNames = (name: string) =>
    new Set(
      getMembers(name).flatMap((member) =>
        member.name !== undefined &&
        (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
          ? [member.name.text]
          : [],
      ),
    );
  const getAncestors = (name: string) => {
    const found = new Set<string>();
    const pending = [name];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      if (found.has(next)) continue;
      found.add(next);
      for (const declaration of interfaces.get(next) ?? []) {
        for (const clause of declaration.heritageClauses ?? []) {
          for (const type of clause.types) {
            if (ts.isIdentifier(type.expression)) pending.push(type.expression.text);
          }
        }
      }
    }
    return found;
  };
  const getTags = (tagMap: string) =>
    getMembers(tagMap).flatMap((member) =>
      ts.isPropertySignature(member) &&
      ts.isStringLiteral(member.name) &&
      member.type !== undefined &&
      ts.isTypeReferenceNode(member.type) &&
      ts.isIdentifier(member.type.typeName)
        ? [[member.name.text, member.type.typeName.text] as const]
        : [],
    );
  const nodeKinds = new Map<string, Set<string>>([
    ["#text", getAncestors("Text")],
    ["#comment", getAncestors("Comment")],
    ["#document", getAncestors("Document")],
    ["", getAncestors("Element")],
    ...NAMESPACES.flatMap((namespace) => [
      [namespace.uri, getAncestors(namespace.element)] as const,
      ...namespace.tagMaps.flatMap((tagMap) =>
        getTags(tagMap).map((tag) => [`${namespace.uri} ${tag[0]}`, getAncestors(tag[1])] as const),
      ),
    ]),
  ]);
  const kinds = new Map([
    ...nodeKinds,
    ["#node", new Set([...nodeKinds.values()].flatMap((names) => [...names]))],
    ["window", new Set([...getAncestors("Window"), "window"])],
    ["Event", getAncestors("Event")],
    ["ErrorEvent", getAncestors("ErrorEvent")],
  ]);
  const members = new Map(
    [...new Set([...kinds.values()].flatMap((names) => [...names]))].map((owner) => [
      owner,
      owner === "window" ? globals : getMemberNames(owner),
    ]),
  );
  const optional = new Set(
    [...members.keys()].flatMap((owner) =>
      getMembers(owner).flatMap((member) =>
        member.questionToken !== undefined &&
        member.name !== undefined &&
        (ts.isIdentifier(member.name) || ts.isStringLiteral(member.name))
          ? [member.name.text]
          : [],
      ),
    ),
  );
  return [
    {
      name: "HostDomMembers",
      arity: 0,
      text: `HostDomMembers == [${[...members].map((entry) => `${entry[0]} |-> {${[...entry[1]].map(getUnitsOf).join(", ")}}`).join(",\n  ")}]`,
    },
    {
      name: "HostDomKinds",
      arity: 0,
      text: `HostDomKinds == ${[...kinds].map((kind) => `(${getUnitsOf(kind[0])} :> {${[...kind[1]].map((name) => JSON.stringify(name)).join(", ")}})`).join("\n  @@ ")}`,
    },
    {
      name: "HostDomInitials",
      arity: 0,
      text: `HostDomInitials == {${[...new Set([...members.values()].flatMap((names) => [...names].map((name) => name.charCodeAt(0))))].join(", ")}}`,
    },
    {
      name: "HostDomOptional",
      arity: 0,
      text: `HostDomOptional == {${[...optional].map(getUnitsOf).join(", ")}}`,
    },
    {
      name: "HostDomOwners",
      arity: 3,
      text: `HostDomOwners(kind, fallback, key) ==
  LET owners == IF kind \\in DOMAIN HostDomKinds THEN HostDomKinds[kind]
                ELSE IF fallback \\in DOMAIN HostDomKinds THEN HostDomKinds[fallback]
                ELSE HostDomKinds[<<>>]
      found == {owner \\in owners :
                  IF IsRandomString(key)
                  THEN (LeadUnits(key) = <<>> \\/ Head(LeadUnits(key)) \\in HostDomInitials) /\\
                       \\E member \\in HostDomMembers[owner] : ~RandomKeyDistinct(Str(member), key)
                  ELSE key.value \\in HostDomMembers[owner]}
  IN {[name |-> owner, isOptional |-> key.value \\in HostDomOptional] : owner \\in found}`,
    },
  ];
};

export const DOM_MODEL = `const setOwn = (object, fields) => {
  for (const key of Object.keys(fields)) {
    Reflect.defineProperty(object, key, { value: fields[key], writable: true, enumerable: true, configurable: true });
  }
};

class Node {
  constructor(nodeType, nodeName, ownerDocument, nodeValue) {
    setOwn(this, { nodeType, nodeName, ownerDocument, nodeValue, childNodes: [], parentNode: null, listeners: [] });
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
  getRootNode(options) {
    if (options !== undefined) return getMissing(this, "getRootNode");
    return this.parentNode === null ? this : this.parentNode.getRootNode();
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
  dispatchEvent(event) {
    if (event === null || typeof event !== "object" || event.isInitialized !== true) return getMissing(this, "dispatchEvent");
    setOwn(event, { target: this, srcElement: this });
    return !runListeners(event, true).defaultPrevented;
  }
}

const nodeMissing = process.getBuiltinModule("tla-ts:dom", "node") ?? Object.prototype;
Object.setPrototypeOf(Node.prototype, nodeMissing);
const getMissing = (node, key) => Reflect.get(nodeMissing, key, node);
const setMissing = (node, key, value) => Reflect.set(nodeMissing, key, value, node);

const HTML = "http://www.w3.org/1999/xhtml";

const getAttributeName = (element, name) =>
  element.namespaceURI === HTML ? name.replace(/[A-Z]/g, (letter) => letter.toLowerCase()) : name;

class Element extends Node {
  constructor(tagName, ownerDocument, namespaceURI) {
    super(1, tagName.toUpperCase(), ownerDocument, null);
    setOwn(this, { tagName: tagName.toUpperCase(), localName: tagName, namespaceURI, attributes: new Map(), style: {} });
    if (this.tagName === "INPUT") setOwn(this, { type: "text", value: "", checked: false });
    if (this.tagName === "TEXTAREA") setOwn(this, { type: "textarea", rawValue: "", isDirty: false });
    if (this.tagName === "SELECT") setOwn(this, { value: "" });
  }
  setAttribute(name, value) {
    this.attributes.set(getAttributeName(this, name), String(value));
  }
  removeAttribute(name) {
    this.attributes.delete(getAttributeName(this, name));
  }
  getAttribute(name) {
    return this.attributes.get(getAttributeName(this, name)) ?? null;
  }
  hasAttribute(name) {
    return this.attributes.has(getAttributeName(this, name));
  }
  get contentEditable() {
    if (this.namespaceURI !== HTML) return getMissing(this, "contentEditable");
    const value = this.getAttribute("contenteditable")?.toLowerCase();
    return value === "" || value === "true" ? "true" : value === "false" || value === "plaintext-only" ? value : "inherit";
  }
  set contentEditable(value) {
    setMissing(this, "contentEditable", value);
  }
  get value() {
    if (this.tagName !== "TEXTAREA") return getMissing(this, "value");
    return (this.isDirty ? this.rawValue : this.textContent).replace(/\\r\\n?/g, "\\n");
  }
  set value(value) {
    if (this.tagName !== "TEXTAREA") setMissing(this, "value", value);
    else setOwn(this, { rawValue: value === null ? "" : String(value), isDirty: true });
  }
  get defaultValue() {
    return this.tagName === "INPUT"
      ? (this.getAttribute("value") ?? "")
      : this.tagName === "TEXTAREA"
        ? this.textContent
        : getMissing(this, "defaultValue");
  }
  set defaultValue(value) {
    if (this.tagName === "TEXTAREA") this.textContent = String(value);
    else if (this.tagName !== "INPUT" || String(value) !== this.value) setMissing(this, "defaultValue", value);
    else this.setAttribute("value", value);
  }
  get defaultChecked() {
    return this.tagName === "INPUT" ? this.hasAttribute("checked") : getMissing(this, "defaultChecked");
  }
  set defaultChecked(value) {
    if (this.tagName !== "INPUT" || Boolean(value) !== this.checked) setMissing(this, "defaultChecked", value);
    else if (value) this.setAttribute("checked", "");
    else this.removeAttribute("checked");
  }
  get name() {
    return this.tagName === "INPUT" ? (this.getAttribute("name") ?? "") : getMissing(this, "name");
  }
  set name(value) {
    if (this.tagName === "INPUT") this.setAttribute("name", value);
    else setMissing(this, "name", value);
  }
  get onclick() {
    return this.listeners.find((entry) => "handler" in entry)?.handler ?? null;
  }
  set onclick(value) {
    const entry = this.listeners.find((other) => "handler" in other);
    if (value === null || (typeof value !== "object" && typeof value !== "function")) {
      this.listeners = this.listeners.filter((other) => other !== entry);
    } else if (entry !== undefined) entry.handler = value;
    else {
      const added = {
        type: "click",
        capture: false,
        handler: value,
        listener: (event) => {
          if (typeof added.handler === "function" && added.handler.call(this, event) === false) event.preventDefault();
        },
      };
      this.listeners.push(added);
    }
  }
}

const windowMissing = process.getBuiltinModule("tla-ts:dom", "window") ?? Object.prototype;
const frames = {
  requestAnimationFrame(_callback) {
    return windowMissing.requestAnimationFrame;
  },
  cancelAnimationFrame(_handle) {
    return windowMissing.cancelAnimationFrame;
  },
};

class Document extends Node {
  constructor() {
    super(9, "#document", null, null);
    const view = {
      document: this,
      event: undefined,
      HTMLIFrameElement: class HTMLIFrameElement {},
      listeners: [],
      addEventListener: Node.prototype.addEventListener,
      removeEventListener: Node.prototype.removeEventListener,
      dispatchEvent: Node.prototype.dispatchEvent,
      ...frames,
      get self() {
        return view;
      },
      set self(value) {
        Reflect.set(windowMissing, "self", value, view);
      },
      get top() {
        return view;
      },
    };
    Object.setPrototypeOf(view, windowMissing);
    setOwn(this, {
      oninput: null,
      defaultView: view,
      documentElement: this.createElement("html"),
      body: this.createElement("body"),
    });
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
  }
  get activeElement() {
    return this.body;
  }
  createElement(tagName) {
    return new Element(tagName.toLowerCase(), this, HTML);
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
  createEvent(name) {
    if (!["event", "events", "htmlevents"].includes(String(name).toLowerCase())) return getMissing(this, "createEvent");
    const event = Object.create(eventMissing);
    setOwn(event, {
      type: "",
      bubbles: false,
      cancelable: false,
      defaultPrevented: false,
      isPropagationStopped: false,
      isInitialized: false,
      isTrusted: false,
      target: null,
      srcElement: null,
      currentTarget: null,
      eventPhase: 0,
      initEvent(type, bubbles = false, cancelable = false) {
        setOwn(this, { type: String(type), bubbles: Boolean(bubbles), cancelable: Boolean(cancelable), isInitialized: true });
      },
      stopPropagation() {
        this.isPropagationStopped = true;
      },
      preventDefault() {
        if (this.cancelable) this.defaultPrevented = true;
      },
    });
    return event;
  }
}

const eventMissing = process.getBuiltinModule("tla-ts:dom", "Event") ?? Object.prototype;
const errorEventMissing = process.getBuiltinModule("tla-ts:dom", "ErrorEvent") ?? Object.prototype;

const document = new Document();
const window = document.defaultView;
const reported = [];
const reportException = (error) => {
  const event = Object.create(errorEventMissing);
  setOwn(event, {
    type: "error",
    error,
    bubbles: false,
    cancelable: true,
    defaultPrevented: false,
    isPropagationStopped: false,
    isTrusted: true,
    target: window,
    srcElement: window,
    currentTarget: null,
    eventPhase: 0,
    stopPropagation() {
      this.isPropagationStopped = true;
    },
    preventDefault() {
      this.defaultPrevented = true;
    },
  });
  if (!runListeners(event, false).defaultPrevented) reported.push(error);
};
Object.assign(globalThis, {
  ...frames,
  window,
  document,
  reportError: reportException,
});
Object.setPrototypeOf(globalThis, windowMissing);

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
            option.tagName === "OPTION"
              ? [option.getAttribute("value") ?? option.textContent.replace(/[\\t\\n\\f\\r ]+/g, " ").replace(/^ | $/g, "")]
              : [],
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

const runListeners = (event, isReported) => {
  const path = [];
  for (let node = event.target; node !== null && node !== undefined; node = node.parentNode) path.push(node);
  const run = (node, phase, isCapture) => {
    event.currentTarget = node;
    event.eventPhase = phase;
    for (const entry of node.listeners) {
      if (entry.type !== event.type || entry.capture !== isCapture) continue;
      if (!isReported) entry.listener(event);
      else {
        try {
          entry.listener(event);
        } catch (error) {
          reportException(error);
        }
      }
    }
  };
  const previous = window.event;
  window.event = event;
  for (let index = path.length - 1; index > 0 && !event.isPropagationStopped; index -= 1)
    run(path[index], 1, true);
  if (!event.isPropagationStopped) run(event.target, 2, true);
  if (!event.isPropagationStopped) run(event.target, 2, false);
  for (let index = 1; index < path.length && event.bubbles && !event.isPropagationStopped; index += 1)
    run(path[index], 3, false);
  window.event = previous;
  return event;
};

const dispatch = (target, type) =>
  runListeners({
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
  }, false);

export const fire = (kind, label, value) => {
  const element = getRendered()[Number(label.slice(label.lastIndexOf(" ") + 1)) - 1];
  if (kind === "change") {
    if (element.tagName === "TEXTAREA") Reflect.set(Element.prototype, "value", value, element);
    else element.value = value;
    dispatch(element, element.tagName === "SELECT" ? "change" : "input");
  } else if (kind === "click" && element.tagName === "INPUT" && (element.type === "checkbox" || element.type === "radio")) {
    const wasChecked = element.checked === true;
    element.checked = element.type === "radio" || !wasChecked;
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
  try {
    $tlaTsFlushSync(() => root.render($tlaTsCreateElement(component, props)));
  } finally {
    $tlaTsRethrow();
  }
  return $tlaTsTakeTimed();
};
const ${DRIVER.events} = () => $tlaTsDomEvents();
const ${DRIVER.fire} = (kind, label, value) => {
  $tlaTsEvent = kind === "change" ? \`change \${label} \${JSON.stringify(value)}\` : \`\${kind} \${label}\`;
  try {
    $tlaTsFlushSync(() => $tlaTsDomFire(kind, label, value));
  } finally {
    $tlaTsRethrow();
  }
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
    type.isUnion() || type.isIntersection()
      ? type.types.every(isProps)
      : (type.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) !== 0 ||
        ((type.flags & ts.TypeFlags.Object) !== 0 &&
          !checker.isArrayType(type) &&
          !checker.isTupleType(type) &&
          type.getCallSignatures().length === 0);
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
