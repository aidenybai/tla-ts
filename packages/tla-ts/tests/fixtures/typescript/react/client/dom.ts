// A document of just what React DOM's client reads and writes: elements, text, attributes and
// listeners.
class FakeNode {
  childNodes: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  listeners = new Map<string, ((event: unknown) => void)[]>();
  nodeType: number;
  nodeName: string;
  ownerDocument: FakeDocument | null;
  nodeValue: string | null;
  constructor(
    nodeType: number,
    nodeName: string,
    ownerDocument: FakeDocument | null,
    nodeValue: string | null = null,
  ) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
    this.nodeValue = nodeValue;
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get lastChild() {
    return this.childNodes.at(-1) ?? null;
  }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    return this.nodeType === 3
      ? (this.nodeValue ?? "")
      : this.childNodes.map((child) => child.textContent).join("");
  }
  set textContent(text: string) {
    if (this.nodeType === 3) this.nodeValue = text;
    else {
      this.childNodes = [];
      if (text !== "") this.appendChild(this.ownerDocument!.createTextNode(text));
    }
  }
  get data() {
    return this.nodeValue ?? "";
  }
  set data(text: string) {
    this.nodeValue = text;
  }
  appendChild(child: FakeNode) {
    return this.insertBefore(child, null);
  }
  insertBefore(child: FakeNode, before: FakeNode | null) {
    child.parentNode?.removeChild(child);
    const index = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    this.childNodes.splice(index, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild(child: FakeNode) {
    this.childNodes.splice(this.childNodes.indexOf(child), 1);
    child.parentNode = null;
    return child;
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener() {}
}

class FakeElement extends FakeNode {
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  namespaceURI = "http://www.w3.org/1999/xhtml";
  tagName: string;
  constructor(tagName: string, ownerDocument: FakeDocument) {
    super(1, tagName.toUpperCase(), ownerDocument);
    this.tagName = tagName.toUpperCase();
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  getAttribute(name: string) {
    return this.attributes.get(name) ?? null;
  }
}

class FakeIFrame {}

class FakeDocument extends FakeNode {
  defaultView: Record<string, unknown>;
  constructor() {
    super(9, "#document", null);
    this.defaultView = {
      document: this,
      event: undefined,
      HTMLIFrameElement: FakeIFrame,
      addEventListener() {},
      removeEventListener() {},
    };
  }
  get activeElement() {
    return this.documentElement;
  }
  get body() {
    return this.documentElement;
  }
  createElement(tag: string) {
    return new FakeElement(tag, this);
  }
  createTextNode(text: string) {
    return new FakeNode(3, "#text", this, text);
  }
  get documentElement() {
    return this.childNodes[0] ?? null;
  }
}

export const document = new FakeDocument();
Object.assign(globalThis, { window: document.defaultView, document });
export const createContainer = () => {
  const html = document.createElement("html");
  document.appendChild(html);
  const container = document.createElement("div");
  html.appendChild(container);
  return container;
};

// A click on a node: its event reaches the listeners of each node from the root down, as React
// registers its own on the root.
export const click = (target: FakeNode) => {
  const path: FakeNode[] = [];
  for (let node: FakeNode | null = target; node !== null; node = node.parentNode) path.push(node);
  const event = {
    type: "click",
    target,
    srcElement: target,
    bubbles: true,
    cancelable: true,
    defaultPrevented: false,
    timeStamp: 0,
    isTrusted: true,
    eventPhase: 0,
    currentTarget: null as FakeNode | null,
    stopPropagation() {},
    preventDefault() {
      this.defaultPrevented = true;
    },
  };
  for (const node of path.toReversed()) {
    event.currentTarget = node;
    (node.listeners.get("click") ?? []).forEach((listener) => listener(event));
  }
};
