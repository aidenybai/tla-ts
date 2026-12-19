import type {
  Definition,
  Expression,
  OperatorDefinition,
  OperatorParam,
  SourceLocation,
  SourceRange,
} from "./ast";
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
  readonly simpleCheckFlags?: number;
  readonly size: number;
}

export interface AcceptedResolver {
  readonly own: Pick<ReadonlySet<string>, "has">;
  readonly ownTextIds?: Uint8Array;
  readonly extraOwn?: ReadonlySet<string>;
  readonly imported: ReadonlyMap<string, { readonly key: string }>;
  readonly getKey: (name: string) => string;
  readonly resolveDefinition: (definition: OperatorDefinition) => void;
}

export interface LazyStoredCode {
  readonly code: StoredCodeView;
  readonly definitionNodes: Int32Array;
  readonly bodyNodes: Int32Array;
  readonly definitions: readonly OperatorDefinition[];
  readonly cacheKey?: string;
  accepted?: AcceptedResolver;
  resolvedKeys?: (string | undefined)[];
}

export interface DeferredBodyGroup {
  built?: Definition[];
}

export interface LazyBodies extends DeferredBodyGroup {
  build: (tree: number) => Expression;
  onBuilt: (definition: OperatorDefinition, names: number) => void;
  stored?: LazyStoredCode;
  built?: OperatorDefinition[];
  moduleName?: string;
}

const DEFERRED_BODY_GROUP = Symbol("deferredBodyGroup");

const isDeferredBodyGroup = (value: unknown): value is DeferredBodyGroup =>
  typeof value === "object" && value !== null;

const getOwnDeferredGroup = (definition: object): DeferredBodyGroup | undefined => {
  const found: unknown = Reflect.get(definition, DEFERRED_BODY_GROUP);
  return isDeferredBodyGroup(found) ? found : undefined;
};

export const registerDeferredBody = (definition: Definition, group: DeferredBodyGroup) => {
  Object.defineProperty(definition, DEFERRED_BODY_GROUP, {
    value: group,
    writable: true,
    configurable: true,
  });
};

export const markDeferredBodyBuilt = (definition: Definition) => {
  const group = getOwnDeferredGroup(definition);
  if (group !== undefined) {
    Reflect.deleteProperty(definition, DEFERRED_BODY_GROUP);
    (group.built ??= []).push(definition);
  }
};

export const EMPTY_LAZY_PARAMS: OperatorParam[] = [];

const hashDefName = (name: string): number => {
  const len = name.length;
  let h = (2166136261 ^ len) | 0;
  if (len <= 16) {
    for (let i = 0; i < len; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  } else {
    for (let i = 0; i < 8; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
    for (let i = len - 8; i < len; i++) h = Math.imul(h ^ name.charCodeAt(i), 16777619);
  }
  return h;
};

export class LazyDefinitionNameTable {
  readonly definitions: readonly Definition[];
  readonly #slots: Int32Array;
  readonly #mask: number;
  readonly uniqueCount: number;
  readonly hasLocal: boolean;
  readonly hasNonIdentifierName: boolean;
  readonly hasBang: boolean;

  constructor(definitions: readonly Definition[]) {
    this.definitions = definitions;
    const len = definitions.length;
    let cap = 16;
    const needed = len * 2;
    while (cap < needed) cap <<= 1;
    const mask = cap - 1;
    const slots = new Int32Array(cap);
    let uniqueCount = 0;
    let hasLocal = false;
    let hasNonIdentifierName = false;
    let hasBang = false;
    for (let index = 0; index < len; index++) {
      const def = definitions[index];
      if (def.isLocal) hasLocal = true;
      const name = def.name;
      if (name.length === 0) {
        hasNonIdentifierName = true;
      } else {
        const first = name.charCodeAt(0);
        if (!((first >= 65 && first <= 90) || (first >= 97 && first <= 122) || first === 95)) {
          hasNonIdentifierName = true;
        }
        if (!hasBang && name.indexOf("!") !== -1) hasBang = true;
      }
      let slot = hashDefName(name) & mask;
      for (;;) {
        const entry = slots[slot];
        if (entry === 0) {
          slots[slot] = index + 1;
          uniqueCount++;
          break;
        }
        if (definitions[entry - 1].name === name) {
          slots[slot] = index + 1;
          break;
        }
        slot = (slot + 1) & mask;
      }
    }
    this.#slots = slots;
    this.#mask = mask;
    this.uniqueCount = uniqueCount;
    this.hasLocal = hasLocal;
    this.hasNonIdentifierName = hasNonIdentifierName;
    this.hasBang = hasBang;
  }

  getIndex(name: string): number {
    const slots = this.#slots;
    const mask = this.#mask;
    const defs = this.definitions;
    let slot = hashDefName(name) & mask;
    for (;;) {
      const entry = slots[slot];
      if (entry === 0) return -1;
      if (defs[entry - 1].name === name) return entry - 1;
      slot = (slot + 1) & mask;
    }
  }

  get(name: string): Definition | undefined {
    const index = this.getIndex(name);
    return index === -1 ? undefined : this.definitions[index];
  }
}

const definitionNameTables = new WeakMap<readonly Definition[], LazyDefinitionNameTable>();

export const getDefinitionNameTable = (
  definitions: readonly Definition[],
): LazyDefinitionNameTable => {
  let table = definitionNameTables.get(definitions);
  if (table === undefined) {
    table = new LazyDefinitionNameTable(definitions);
    definitionNameTables.set(definitions, table);
  }
  return table;
};

class LazyOperatorDefinition implements OperatorDefinition {
  readonly kind = "Operator" as const;
  declare name: string;
  declare params: OperatorParam[];
  declare head: SourceRange | undefined;
  declare body: Expression;
  declare bodyRange: SourceRange | undefined;
  declare isLocal: boolean;
  declare isRecursive: boolean;
  declare location: SourceLocation;
  #bodies: LazyBodies;
  #tree: number;
  #body: Expression | undefined = undefined;
  #names = -1;

  static #bodyDescriptor: PropertyDescriptor = {
    get(this: LazyOperatorDefinition): Expression {
      if (this.#body !== undefined) return this.#body;
      const body = this.#bodies.build(this.#tree);
      this.#body = body;
      const accepted = this.#bodies.stored?.accepted;
      if (accepted !== undefined) accepted.resolveDefinition(this);
      this.#bodies.onBuilt(this, this.#names);
      (this.#bodies.built ??= []).push(this);
      return body;
    },
    set(this: LazyOperatorDefinition, value: Expression) {
      this.#body = value;
    },
    enumerable: true,
    configurable: true,
  };

  constructor(
    name: string,
    params: OperatorParam[],
    head: SourceRange | undefined,
    bodyRange: SourceRange | undefined,
    isLocal: boolean,
    isRecursive: boolean,
    location: SourceLocation,
    lazyBodies: LazyBodies,
    tree: number,
  ) {
    this.name = name;
    this.params = params;
    this.head = head;
    Object.defineProperty(this, "body", LazyOperatorDefinition.#bodyDescriptor);
    this.bodyRange = bodyRange;
    this.isLocal = isLocal;
    this.isRecursive = isRecursive;
    this.location = location;
    this.#bodies = lazyBodies;
    this.#tree = tree;
  }

  static getLazyGroup(definition: Definition): LazyBodies | undefined {
    return definition instanceof LazyOperatorDefinition ? definition.#bodies : undefined;
  }

  static getLazyTree(definition: Definition, group: LazyBodies): number {
    return definition instanceof LazyOperatorDefinition && definition.#bodies === group
      ? definition.#tree
      : -1;
  }

  static getBuilt(definition: Definition): Expression | undefined {
    if (definition instanceof LazyOperatorDefinition) return definition.#body;
    if (getOwnDeferredGroup(definition) !== undefined) return undefined;
    return definition.body;
  }

  static getDeferredGroup(definition: Definition): DeferredBodyGroup | undefined {
    return definition instanceof LazyOperatorDefinition
      ? definition.#bodies
      : getOwnDeferredGroup(definition);
  }

  static deferNames(definition: Definition, start: number): boolean {
    if (!(definition instanceof LazyOperatorDefinition) || definition.#body !== undefined) {
      return false;
    }
    definition.#names = start;
    return true;
  }

  static getBodyModule(definition: Definition): string | undefined {
    if (definition instanceof LazyOperatorDefinition && definition.#body === undefined) {
      return definition.#bodies.moduleName ?? definition.bodyRange?.module;
    }
    if (getOwnDeferredGroup(definition) !== undefined) {
      return (
        ("bodyRange" in definition ? definition.bodyRange?.module : undefined) ??
        definition.location.range?.module
      );
    }
    return definition.body.location.range?.module;
  }

  static getLazyStored(
    definition: Definition,
  ): { readonly stored: LazyStoredCode; readonly tree: number } | undefined {
    if (!(definition instanceof LazyOperatorDefinition)) return undefined;
    return definition.#body === undefined && definition.#bodies.stored !== undefined
      ? { stored: definition.#bodies.stored, tree: definition.#tree }
      : undefined;
  }

  static getStored(
    definition: Definition,
  ): { readonly stored: LazyStoredCode; readonly tree: number } | undefined {
    if (!(definition instanceof LazyOperatorDefinition)) return undefined;
    return definition.#bodies.stored !== undefined
      ? { stored: definition.#bodies.stored, tree: definition.#tree }
      : undefined;
  }
}

export const createLazyShell = (
  shell: Omit<OperatorDefinition, "body">,
  lazyBodies: LazyBodies,
  tree: number,
): OperatorDefinition =>
  new LazyOperatorDefinition(
    shell.name,
    shell.params,
    shell.head,
    shell.bodyRange,
    shell.isLocal,
    shell.isRecursive,
    shell.location,
    lazyBodies,
    tree,
  );

export const createLazyStoredShell = (
  name: string,
  params: OperatorParam[],
  head: SourceRange,
  bodyRange: SourceRange,
  location: SourceLocation,
  lazyBodies: LazyBodies,
  tree: number,
): OperatorDefinition =>
  new LazyOperatorDefinition(
    name,
    params,
    head,
    bodyRange,
    false,
    false,
    location,
    lazyBodies,
    tree,
  );

export const getLazyBodiesGroup = (definition: Definition): LazyBodies | undefined =>
  LazyOperatorDefinition.getLazyGroup(definition);

export const getLazyBodiesTree = (definition: Definition, group: LazyBodies): number =>
  LazyOperatorDefinition.getLazyTree(definition, group);

export const getDeferredBodyCheck = (modules: readonly PreparedModule[]) => {
  const definitions = new Set<object>();
  for (const prepared of modules) {
    for (const definition of prepared.module.definitions) definitions.add(definition);
  }
  return (holder: object, key: string) => key === "body" && definitions.has(holder);
};

export const getBuiltBody = (definition: Definition) => LazyOperatorDefinition.getBuilt(definition);

export const getDeferredBodyGroup = (definition: Definition): DeferredBodyGroup | undefined =>
  LazyOperatorDefinition.getDeferredGroup(definition);

export const deferNames = (definition: Definition, start: number) =>
  LazyOperatorDefinition.deferNames(definition, start);

export const getBodyModule = (definition: Definition) =>
  LazyOperatorDefinition.getBodyModule(definition);

export const getLazyStoredBody = (
  definition: Definition,
): { readonly stored: LazyStoredCode; readonly tree: number } | undefined =>
  LazyOperatorDefinition.getLazyStored(definition);

export const getStoredBody = (
  definition: Definition,
): { readonly stored: LazyStoredCode; readonly tree: number } | undefined =>
  LazyOperatorDefinition.getStored(definition);
