import type { Definition, Expression, OperatorDefinition } from "./ast";
import type { PreparedModule } from "./tlc/order";

export const CODE_KINDS = {
  Number: 0,
  String: 1,
  Identifier: 2,
  ExceptAt: 3,
  Apply: 4,
  If: 5,
  Case: 6,
  Let: 7,
  Tuple: 8,
  SetEnumeration: 9,
  Record: 10,
  Except: 11,
  FunctionApplication: 12,
  FieldAccess: 13,
  FunctionConstruction: 14,
  Exists: 15,
  Definition: 16,
  Parameter: 17,
  Field: 18,
  Update: 19,
  FieldStep: 20,
  IndexStep: 21,
  Bound: 22,
  Units: 23,
} as const;

export interface StoredCodeView {
  readonly kinds: Uint8Array;
  readonly names: Int32Array;
  readonly firsts: Int32Array;
  readonly counts: Int32Array;
  readonly operands: Int32Array;
  readonly texts: readonly string[];
  readonly textIds?: ReadonlyMap<string, number>;
  readonly size: number;
}

export interface AcceptedResolver {
  readonly own: ReadonlySet<string>;
  readonly imported: ReadonlyMap<string, { readonly key: string }>;
  readonly getKey: (name: string) => string;
  readonly resolveDefinition: (definition: OperatorDefinition) => void;
}

export interface LazyStoredCode {
  readonly code: StoredCodeView;
  readonly definitionNodes: Int32Array;
  readonly bodyNodes: Int32Array;
  readonly definitions: readonly OperatorDefinition[];
  accepted?: AcceptedResolver;
}

export interface LazyBodies {
  build: (tree: number) => Expression;
  onBuilt: (definition: OperatorDefinition, names: number) => void;
  stored?: LazyStoredCode;
  built?: OperatorDefinition[];
}

interface LazyMeta {
  readonly bodies: LazyBodies;
  readonly tree: number;
  body: Expression | undefined;
  names: number;
}

const LAZY_META = Symbol("lazyMeta");

interface LazyShell extends OperatorDefinition {
  [LAZY_META]: LazyMeta;
}

const isLazyShell = (definition: Definition): definition is LazyShell => LAZY_META in definition;

const buildBody = (shell: LazyShell) => {
  const meta = shell[LAZY_META];
  const body = meta.bodies.build(meta.tree);
  meta.body = body;
  const accepted = meta.bodies.stored?.accepted;
  if (accepted !== undefined) accepted.resolveDefinition(shell);
  meta.bodies.onBuilt(shell, meta.names);
  (meta.bodies.built ??= []).push(shell);
  return body;
};

// V8 keeps a shell in fast mode only while one shared accessor defines its body; redefining the property as data turns it into a dictionary.
const LAZY_BODY: PropertyDescriptor = {
  get(this: LazyShell) {
    const meta = this[LAZY_META];
    return meta.body ?? buildBody(this);
  },
  set(this: LazyShell, value: Expression) {
    this[LAZY_META].body = value;
  },
  enumerable: true,
  configurable: true,
};

export const createLazyShell = (
  shell: Omit<OperatorDefinition, "body">,
  lazyBodies: LazyBodies,
  tree: number,
): OperatorDefinition => {
  const definition: LazyShell = Object.create(Object.prototype);
  definition.kind = shell.kind;
  definition.name = shell.name;
  definition.params = shell.params;
  definition.head = shell.head;
  Object.defineProperty(definition, "body", LAZY_BODY);
  definition.bodyRange = shell.bodyRange;
  definition.isLocal = shell.isLocal;
  definition.isRecursive = shell.isRecursive;
  definition.location = shell.location;
  Object.defineProperty(definition, LAZY_META, {
    value: { bodies: lazyBodies, tree, body: undefined, names: -1 },
    writable: true,
    enumerable: false,
    configurable: true,
  });
  return definition;
};

export const getDeferredBodyCheck = (modules: readonly PreparedModule[]) => {
  const definitions = new Set<object>();
  for (const prepared of modules) {
    for (const definition of prepared.module.definitions) definitions.add(definition);
  }
  return (holder: object, key: string) => key === "body" && definitions.has(holder);
};

export const getBuiltBody = (definition: Definition) =>
  isLazyShell(definition) ? definition[LAZY_META].body : definition.body;

export const getLazyBodies = (definition: Definition): LazyBodies | undefined =>
  isLazyShell(definition) ? definition[LAZY_META].bodies : undefined;

export const deferNames = (definition: Definition, start: number) => {
  if (!isLazyShell(definition)) return false;
  const meta = definition[LAZY_META];
  if (meta.body !== undefined) return false;
  meta.names = start;
  return true;
};

export const getBodyModule = (definition: Definition) => {
  if (isLazyShell(definition) && definition[LAZY_META].body === undefined) {
    return definition.bodyRange?.module;
  }
  return definition.body.location.range?.module;
};

export const getLazyStoredBody = (
  definition: Definition,
): { readonly stored: LazyStoredCode; readonly tree: number } | undefined => {
  if (!isLazyShell(definition)) return undefined;
  const meta = definition[LAZY_META];
  return meta.body === undefined && meta.bodies.stored !== undefined
    ? { stored: meta.bodies.stored, tree: meta.tree }
    : undefined;
};
