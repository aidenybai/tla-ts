import type { Definition, Expression, OperatorDefinition } from "./ast";
import type { PreparedModule } from "./tlc/order";

export interface LazyBodies {
  build: (tree: number) => Expression;
  onBuilt: (definition: OperatorDefinition, names: number) => void;
}

interface LazyShell extends OperatorDefinition {
  lazyBodies: LazyBodies;
  lazyTree: number;
  lazyBody: Expression | undefined;
  lazyNames: number;
}

const buildBody = (shell: LazyShell) => {
  const body = shell.lazyBodies.build(shell.lazyTree);
  shell.lazyBody = body;
  shell.lazyBodies.onBuilt(shell, shell.lazyNames);
  return body;
};

// V8 keeps a shell in fast mode only while one shared accessor defines its body; redefining the property as data turns it into a dictionary.
const LAZY_BODY: PropertyDescriptor = {
  get(this: LazyShell) {
    return this.lazyBody ?? buildBody(this);
  },
  set(this: LazyShell, value: Expression) {
    this.lazyBody = value;
  },
  enumerable: true,
  configurable: true,
};

const HIDDEN = { writable: true, enumerable: false, configurable: true };

const getData = (value: unknown) => ({
  value,
  writable: true,
  enumerable: true,
  configurable: true,
});

export const createLazyShell = (
  shell: Omit<OperatorDefinition, "body">,
  lazyBodies: LazyBodies,
  tree: number,
): OperatorDefinition =>
  Object.create(Object.prototype, {
    kind: getData(shell.kind),
    name: getData(shell.name),
    params: getData(shell.params),
    head: getData(shell.head),
    body: LAZY_BODY,
    bodyRange: getData(shell.bodyRange),
    isLocal: getData(shell.isLocal),
    isRecursive: getData(shell.isRecursive),
    location: getData(shell.location),
    lazyBodies: { ...HIDDEN, value: lazyBodies },
    lazyTree: { ...HIDDEN, value: tree },
    lazyBody: { ...HIDDEN, value: undefined },
    lazyNames: { ...HIDDEN, value: -1 },
  });

const isLazyShell = (definition: Definition): definition is LazyShell => "lazyTree" in definition;

export const getDeferredBodyCheck = (modules: readonly PreparedModule[]) => {
  const definitions = new Set<object>();
  for (const prepared of modules) {
    for (const definition of prepared.module.definitions) definitions.add(definition);
  }
  return (holder: object, key: string) => key === "body" && definitions.has(holder);
};

export const getBuiltBody = (definition: Definition) =>
  isLazyShell(definition) && definition.lazyBody === undefined ? undefined : definition.body;

export const deferNames = (definition: Definition, start: number) => {
  if (!isLazyShell(definition) || definition.lazyBody !== undefined) return false;
  definition.lazyNames = start;
  return true;
};

export const getBodyModule = (definition: Definition) =>
  isLazyShell(definition) && definition.lazyBody === undefined
    ? definition.bodyRange?.module
    : definition.body.location.range?.module;
