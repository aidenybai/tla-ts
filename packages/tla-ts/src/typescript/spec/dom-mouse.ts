import type ts from "@typescript/typescript6";
import { findMemberNames } from "./dom-names";
import { FOCUS_PRESS, type FocusUse, getFocusEdits, getFocusUse } from "./dom-focus";
import { COORDINATES, editDomModel, getDomModel } from "./react";

export const MOUSE_HANDLERS = ["onPointerDown", "onMouseDown", "onPointerUp", "onMouseUp"];

export const MOUSE_EVENTS = ["pointerdown", "mousedown", "pointerup", "mouseup"];

export const MOUSE_NAMES = [
  ...MOUSE_EVENTS,
  ...MOUSE_HANDLERS.flatMap((name) => [name, `${name}Capture`]),
];

const UNREAD = ["width", "height", "pressure", "tangentialPressure", "tiltX", "tiltY", "twist"];

const getPress = (
  isFocusUsed: boolean,
) => `const POINTER = { ...CLICK, pointerId: 1, pointerType: "mouse", isPrimary: true };
for (const name of ${JSON.stringify(UNREAD)})
  POINTER[name] = new Proxy({}, { get: () => INTERFACES.pointerdown[name] });

const HANDLERS = ${JSON.stringify(Object.fromEntries(MOUSE_EVENTS.map((event, index) => [event, MOUSE_HANDLERS[index]])))};

const isAttached = (element) => getElements(document).includes(element);

const isPressable = (element) => {
  for (let node = element; node !== null; node = node.parentElement) if (isDisabled(node)) return false;
  return isAttached(element);
};

const isHeard = (types) => {
  const listening = roots.map((root) => root._internalRoot.containerInfo);
  const isHandled = (first) => {
    for (let fiber = first; fiber !== null; fiber = fiber.sibling) {
      const props = typeof fiber.type === "string" ? fiber.memoizedProps : {};
      if (types.some((type) => ["", "Capture"].some((phase) => typeof props[HANDLERS[type] + phase] === "function")))
        return true;
      if (fiber.tag === 4) listening.push(fiber.stateNode.containerInfo);
      if (isHandled(fiber.child)) return true;
    }
    return false;
  };
  return (
    roots.some((root) => isHandled(root._internalRoot.current.child)) ||
    [window, document, ...getElements(document)].some((node) =>
      types.some((type) => (node.listeners[type]?.length ?? 0) > (listening.includes(node) ? 2 : 0)),
    )${isFocusUsed ? ' ||\n    (types.includes("mousedown") && getElements(document).some(isFocusable))' : ""}
  );
};

const press = (element) => {
  const types = ${JSON.stringify(MOUSE_EVENTS)};
  while (types.length > 0) {
    if (!isAttached(element)) return isHeard(types) ? getMissing(document, "elementFromPoint") : undefined;
    const type = types.shift();
    const isMouse = type.startsWith("mouse");${isFocusUsed ? "\n    const path = getPath(element);" : ""}
    const event =
      (!isMouse || isPressable(element)) &&
      dispatch(element, type, { ...(isMouse ? CLICK : POINTER), buttons: type.endsWith("down") ? 1 : 0 });
    if (type === "pointerdown" && event.defaultPrevented) types.splice(0, 3, "pointerup");${isFocusUsed ? '\n    if (type === "mousedown" && !event.defaultPrevented) moveFocus(path.find(isFocusable) ?? null);\n    renderFocus();' : ""}
  }
};
`;

const getMouseEdits = (isFocusUsed: boolean): [string, string][] => [
  [
    '  click: getInterface("PointerEvent"),',
    `  click: getInterface("PointerEvent"),
  pointerdown: getInterface("PointerEvent"),
  pointerup: getInterface("PointerEvent"),${isFocusUsed ? "" : '\n  mousedown: getInterface("MouseEvent"),\n  mouseup: getInterface("MouseEvent"),'}`,
  ],
  ...(isFocusUsed
    ? ([[FOCUS_PRESS, getPress(true)]] satisfies [string, string][])
    : ([
        [
          "const fireEvents = ",
          `${getPress(false)}
const fireEvents = `,
        ],
        [
          "  const control = getControl(act(kind, element, value) ?? null);",
          `  if (kind === "click") press(element);
  if (kind === "click" && !isPressable(element)) return;
  const control = getControl(act(kind, element, value) ?? null);`,
        ],
      ] satisfies [string, string][])),
];

const ROOT_EDITS: [string, string][] = [
  ["export const createContainer = ", "const roots = [];\n\nexport const createContainer = "],
  [
    "  return createRoot(container);",
    `  const root = createRoot(container);
  roots.push(root);
  return root;`,
  ],
];

export interface PackageUse {
  coordinates: readonly string[];
  isMouseNamed: boolean;
}

export interface DomUse extends PackageUse {
  focusUse: FocusUse | undefined;
}

export const getDomUse = (files: readonly ts.SourceFile[]): DomUse => ({
  coordinates: findMemberNames(files, COORDINATES),
  focusUse: getFocusUse(files),
  isMouseNamed: findMemberNames(files, MOUSE_NAMES).length > 0,
});

export const getUsedDomModel = (own: DomUse, named: PackageUse) => {
  const isMouseNamed = own.isMouseNamed || named.isMouseNamed;
  const isFocusUsed = own.focusUse !== undefined;
  return editDomModel(getDomModel([...own.coordinates, ...named.coordinates]), [
    ...(isFocusUsed || isMouseNamed ? ROOT_EDITS : []),
    ...(own.focusUse === undefined ? [] : getFocusEdits(own.focusUse)),
    ...(isMouseNamed ? getMouseEdits(isFocusUsed) : []),
  ]);
};
