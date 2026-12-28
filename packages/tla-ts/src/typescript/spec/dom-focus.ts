import type ts from "@typescript/typescript6";
import { TlaError } from "../../errors";
import { findMemberNames } from "./dom-names";
import { DRIVER_CODE } from "./react";

export interface FocusUse {
  isSelectionRead: boolean;
}

const FOCUS_NAMES = [
  "activeElement",
  "autoFocus",
  "blur",
  "focus",
  "focusin",
  "focusout",
  "onBlur",
  "onBlurCapture",
  "onFocus",
  "onFocusCapture",
  "tabIndex",
];

const SELECTION_NAMES = ["selectionEnd", "selectionStart", "selectionchange"];

export const getFocusUse = (files: readonly ts.SourceFile[]): FocusUse | undefined =>
  findMemberNames(files, FOCUS_NAMES).length === 0
    ? undefined
    : { isSelectionRead: findMemberNames(files, SELECTION_NAMES).length > 0 };

const FOCUS_MOVES = `const SELECTED_TYPES = ["password", "search", "tel", "text", "textarea", "url"];

const getPath = (element) => (element === null ? [] : [element, ...getPath(element.parentElement)]);

const getSummary = (details) => details.childNodes.find((child) => child.tagName === "SUMMARY");

const isDisabled = (path) =>
  ["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(path[0].tagName) &&
  path.some(
    (node, index) =>
      node.hasAttribute("disabled") &&
      (index === 0 ||
        (node.tagName === "FIELDSET" &&
          node.childNodes.find((child) => child.tagName === "LEGEND") !== path[index - 1])),
  );

const isShown = (path) =>
  path.every(
    (node) =>
      !node.hasAttribute("hidden") &&
      !node.hasAttribute("inert") &&
      node.style[STYLE_VALUES].display !== "none" &&
      (node.tagName !== "DIALOG" || node.hasAttribute("open")),
  ) && !["collapse", "hidden"].includes(path.map((node) => node.style[STYLE_VALUES].visibility).find(Boolean));

const isEditing = (path) =>
  ["", "true", "plaintext-only"].includes(
    path
      .map((node) => node.getAttribute("contenteditable")?.toLowerCase())
      .find((value) => ["", "true", "plaintext-only", "false"].includes(value)),
  );

const isFocusable = (element) => {
  const tag = element.tagName;
  if (["AREA", "EMBED", "IFRAME", "OBJECT"].includes(tag)) return getMissing(element, "focus");
  const path = getPath(element);
  return (
    document.contains(element) &&
    isShown(path) &&
    !isDisabled(path) &&
    (tag !== "INPUT" || element.type !== "hidden") &&
    (["BUTTON", "INPUT", "SELECT", "TEXTAREA"].includes(tag) ||
      /^[\\t\\n\\f\\r ]*[+-]?\\d/.test(element.getAttribute("tabindex") ?? "") ||
      (tag === "A" && element.hasAttribute("href")) ||
      (["AUDIO", "VIDEO"].includes(tag) && element.hasAttribute("controls")) ||
      (tag === "SUMMARY" && path[1].tagName === "DETAILS" && getSummary(path[1]) === element) ||
      (isEditing(path.slice(0, 1)) && !isEditing(path.slice(1))))
  );
};

const isSelectIgnored = (fiber, field) => {
  if (
    typeof fiber.type === "string" &&
    (typeof fiber.memoizedProps.onSelect === "function" || typeof fiber.memoizedProps.onSelectCapture === "function")
  )
    return false;
  if (fiber.stateNode === field) return true;
  for (let child = fiber.child; child !== null; child = child.sibling) if (isSelectIgnored(child, field)) return true;
  return false;
};

const FOCUS = { cancelable: false, detail: 0, view: window };

const moveFocus = (target, run) => {
  const previous = focused;
  if (previous === target) return;
  let next = target;
  focused = null;
  if (previous !== null) {
    run(() => dispatch(previous, "blur", { ...FOCUS, bubbles: false, relatedTarget: next }));
    if (focused !== null) next = null;
    run(() => dispatch(previous, "focusout", { ...FOCUS, relatedTarget: next }));
  }
  if (focused !== null || next === null || !isFocusable(next)) return;
  focused = next;
  run(() => dispatch(next, "focus", { ...FOCUS, bubbles: false, relatedTarget: previous }));
  if (focused === next) run(() => dispatch(next, "focusin", { ...FOCUS, relatedTarget: previous }));
};

const renderFocus = (run) => {
  if (focused !== null && !isFocusable(focused)) moveFocus(null, run);
};

const getLabelled = (element) => {
  const label = getPath(element).find((node) => node.tagName === "LABEL");
  if (label === undefined || getActivated(element, label) !== null) return null;
  const isLabelable = (node) =>
    ["BUTTON", "INPUT", "METER", "OUTPUT", "PROGRESS", "SELECT", "TEXTAREA"].includes(node.tagName);
  const id = label.getAttribute("for");
  const control =
    id === null
      ? getElements(label).find((node) => isLabelable(node) && node.type !== "hidden")
      : getElements(document).find((node) => node.getAttribute("id") === id);
  return control !== undefined && isLabelable(control) && isFocusable(control) ? control : null;
};

const isPressable = (element) => document.contains(element) && isEnabled(element);

const press = (element, run) => {
  if (!run(() => dispatch(element, "mousedown", { ...CLICK, buttons: 1 }).defaultPrevented))
    moveFocus(getPath(element).find(isFocusable) ?? null, run);
  renderFocus(run);
  if (isPressable(element)) run(() => dispatch(element, "mouseup", CLICK));
};

const pressSubmitter = (form, run) => {
  const submitter = getSubmitter(form);
  if (submitter === null) return true;
  if (getEntry(form) === undefined) press(submitter, run);
  return isPressable(submitter) && !run(() => dispatch(submitter, "click").defaultPrevented) && isPressable(submitter);
};`;

const FOCUS_FIRE = `export const fire = (kind, label, value, run) => {
  const element = getPressed(label);
  renderFocus(run);
  if (kind === "blur") return moveFocus(null, run);
  if ((kind === "change" || kind === "focus") && isFocusable(element)) moveFocus(element, run);
  if (kind === "focus") return renderFocus(run);
  if (kind === "click") press(element, run);
  if ((kind !== "submit" || pressSubmitter(element, run)) && isPressable(element)) {
    const labelled = run(() => act(kind, element, value)) ?? null;
    if (labelled !== null) moveFocus(labelled, run);
  }
  renderFocus(run);
};`;

const SELECTION = ["selectionStart", "selectionEnd"]
  .map(
    (name) => `
  get ${name}() {
    return SELECTED_TYPES.includes(this.type) && roots.some((root) => isSelectIgnored(root._internalRoot.current, this))
      ? this.value.length
      : getMissing(this, "${name}");
  }
  set ${name}(value) {
    if (value !== this.${name}) setMissing(this, "${name}", value);
  }`,
  )
  .join("");

const getFocusEdits = (use: FocusUse): [string, string][] => [
  [
    "class Node {",
    `let focused = null;

const dropFocus = (removed) => {
  if (removed.contains(focused)) focused = null;
};

class Node {`,
  ],
  [
    "for (const child of this.childNodes) child.parentNode = null;",
    "for (const child of this.childNodes) (dropFocus(child), (child.parentNode = null));",
  ],
  [
    "  removeChild(child) {",
    `  contains(other) {
    for (let node = other ?? null; node !== null; node = node.parentNode) if (node === this) return true;
    return false;
  }
  removeChild(child) {
    dropFocus(child);`,
  ],
  [
    "  closest(selector) {",
    `  focus() {
    const isClosed = (node) =>
      node.tagName === "DETAILS" && !node.hasAttribute("open") && node !== this && !getSummary(node)?.contains(this);
    if (getPath(this).some(isClosed)) return getMissing(this, "focus");
    if (isFocusable(this)) moveFocus(this, (step) => step());
  }
  blur() {
    if (focused === this) moveFocus(null, (step) => step());
  }${use.isSelectionRead ? "" : SELECTION}
  closest(selector) {`,
  ],
  ["return this.body;", "return focused ?? this.body;"],
  [
    "export const createContainer = () => {",
    `const roots = [];

export const createContainer = (createRoot) => {`,
  ],
  [
    "  return container;",
    `  const root = createRoot(container);
  roots.push(root);
  return root;`,
  ],
  [
    `const getSubmitter = (form) => {
  const button = getElements(form).find((element) =>
    element.tagName === "BUTTON"
      ? !["button", "reset"].includes(element.getAttribute("type")?.toLowerCase())
      : element.tagName === "INPUT" && ["image", "submit"].includes(element.type),
  );
  return button === undefined || button.hasAttribute("disabled") ? null : button;
};

`,
    "",
  ],
  ["export const getEvents = () =>", "const getPresses = () =>"],
  [
    "const runListeners = ",
    `const isTabbable = (element) =>
  isFocusable(element) &&
  !/^[\\t\\n\\f\\r ]*-0*[1-9]/.test(element.getAttribute("tabindex") ?? "");

const isSubmitButton = (element) =>
  element.tagName === "BUTTON"
    ? !["button", "reset"].includes(element.getAttribute("type")?.toLowerCase())
    : element.tagName === "INPUT" && ["image", "submit"].includes(element.type);

const ENTERLESS = ["button", "color", "file", "image", "reset", "submit"];

const isPlainField = (element) =>
  element.tagName === "INPUT" &&
  !["checkbox", "hidden", "radio", ...UNLISTED, ...ENTERLESS].includes(element.type);

const isEnabled = (element) => !isDisabled(getPath(element));

const getEntry = (form) => {
  if (focused === null || !form.contains(focused)) return undefined;
  const buttons = getElements(form).filter(isSubmitButton);
  if (buttons.includes(focused)) return focused;
  if (focused.tagName !== "INPUT" || ENTERLESS.includes(focused.type)) return undefined;
  if (buttons.length === 0)
    return isPlainField(focused) && getElements(form).filter(isPlainField).length === 1 ? null : undefined;
  const button = isPlainField(focused) ? buttons[0] : buttons.find(isEnabled);
  return button !== undefined && isEnabled(button) ? button : undefined;
};

const getSubmitter = (form) =>
  getEntry(form) ?? getElements(form).find((element) => isSubmitButton(element) && isEnabled(element)) ?? null;

const getPressed = (label) => getRendered()[Number(label.slice(label.lastIndexOf(" ") + 1)) - 1];

export const getEvents = () =>
  getPresses()
    .filter((press) => {
      if (press[0] !== "submit") return true;
      const form = getPressed(press[1]);
      return getEntry(form) !== undefined || getSubmitter(form) !== null;
    })
    .concat(
    getRendered().flatMap((element, index) =>
      element === focused || isTabbable(element)
        ? [[element === focused ? "blur" : "focus", \`\${element.tagName.toLowerCase()} \${index + 1}\`, ""]]
        : [],
    ),
  );

const runListeners = `,
  ],
  [
    '  submit: getInterface("SubmitEvent"),',
    `  submit: getInterface("SubmitEvent"),
  mousedown: getInterface("MouseEvent"),
  mouseup: getInterface("MouseEvent"),
  blur: getInterface("FocusEvent"),
  focus: getInterface("FocusEvent"),
  focusin: getInterface("FocusEvent"),
  focusout: getInterface("FocusEvent"),`,
  ],
  ["const dispatch = (target, type) =>", "const dispatch = (target, type, fields) =>"],
  [
    `      this.defaultPrevented = true;
    },
    ...(type === "click" ? CLICK : type === "submit" ? { submitter: getSubmitter(target) } : {}),
  });
  return runListeners(event, false);
};

export const fire = (kind, label, value) => {
  const element = getRendered()[Number(label.slice(label.lastIndexOf(" ") + 1)) - 1];
`,
    `      if (this.cancelable) this.defaultPrevented = true;
    },
    ...(type === "click" ? CLICK : type === "submit" ? { submitter: getSubmitter(target) } : fields),
  });
  return runListeners(event, true);
};

${FOCUS_MOVES}

const act = (kind, element, value) => {
`,
  ],
  [
    "    if (!dispatch(element, kind).defaultPrevented && link !== null) followLink(link, isActivated);",
    `    if (dispatch(element, kind).defaultPrevented) return null;
    if (link !== null) followLink(link, isActivated);
    return getLabelled(element);`,
  ],
  [
    "const getText = ",
    `${FOCUS_FIRE}

const getText = `,
  ],
];

const applyEdits = (text: string, edits: [string, string][]) =>
  edits.reduce((edited, edit) => {
    if (!edited.includes(edit[0])) {
      throw new TlaError(`The DOM model no longer reads as the focus model edits it: ${edit[0]}`);
    }
    return edited.replace(edit[0], () => edit[1]);
  }, text);

export const addFocus = (model: string, use: FocusUse | undefined) =>
  use === undefined ? model : applyEdits(model, getFocusEdits(use));

export const getDriverCode = (use: FocusUse | undefined) =>
  use === undefined
    ? DRIVER_CODE
    : applyEdits(DRIVER_CODE, [
        [
          "const container = $tlaTsDomContainer();\n  const root = $tlaTsCreateRoot(container);",
          "const root = $tlaTsDomContainer($tlaTsCreateRoot);",
        ],
        [
          "$tlaTsFlushSync(() => $tlaTsDomFire(kind, label, value))",
          "$tlaTsDomFire(kind, label, value, $tlaTsFlushSync)",
        ],
      ]);
