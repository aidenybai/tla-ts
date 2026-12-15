import {
  getModuleUnitLocation,
  type Definition,
  type Expression,
  type Module,
  type ModuleUnit,
  type SourceLocation,
} from "./ast";
import type { Token } from "./lexer";
import { parseModule } from "./parser";
import { getParsedTexts, type ModuleTexts, type PreparedModule } from "./tlc/order";
import type { Value } from "./values";

const STAND_IN_BODY = parseModule(
  "---- MODULE StandIn ----\nStandIn == CHOOSE value \\in {} : TRUE\n====",
).definitions[0].body;

const withBody = (definition: Definition, body: Expression): Definition =>
  Object.create(Object.prototype, {
    body: { value: body, writable: true, enumerable: true, configurable: true },
    ...Object.fromEntries(
      Object.entries(Object.getOwnPropertyDescriptors(definition)).filter(
        (entry) => entry[0] !== "body",
      ),
    ),
  });

// Characters and operators whose presence in a definition changes how TLC fingerprints strings.
const WIDE_TOKEN = /[\u0100-\uffff]|^(?:nd)?JsonDeserialize$/;

const getReadNames = (text: string) => text.match(/\b[A-Z]\w*\b/g) ?? [];

const getUnitNames = (unit: ModuleUnit) =>
  unit.kind === "Definition"
    ? [unit.definition.name]
    : unit.kind === "Recursive"
      ? unit.declarations.map((declaration) => declaration.name)
      : [];

const getModuleView = (module: Module, isKept: (location: SourceLocation) => boolean): Module => ({
  ...module,
  modules: module.modules.filter((nested) => isKept(nested.location)),
  constants: module.constants.filter((constant) => isKept(constant.location)),
  variables: module.variables.filter((variable) => isKept(variable.location)),
  definitions: module.definitions.filter((definition) => isKept(definition.location)),
  instances: module.instances.filter((instance) => isKept(instance.location)),
  assumptions: module.assumptions.filter((assumption) => isKept(assumption.location)),
  theorems: module.theorems.filter((theorem) => isKept(theorem.location)),
  uses: module.uses.filter((use) => isKept(use.location)),
  units: module.units.filter((unit) => isKept(getModuleUnitLocation(unit))),
});

const packIntArrays = (lists: readonly number[][]) => {
  const offsets = new Int32Array(lists.length + 1);
  let total = 0;
  for (let index = 0; index < lists.length; index++) {
    offsets[index] = total;
    total += lists[index].length;
  }
  offsets[lists.length] = total;
  const data = new Int32Array(total);
  for (let index = 0; index < lists.length; index++) {
    data.set(lists[index], offsets[index]);
  }
  return { offsets, data };
};

export interface ViewTables {
  nameIds: Map<string, number>;
  nameUnitOffsets: Int32Array;
  nameUnitData: Int32Array;
  unitNameOffsets: Int32Array;
  unitNameData: Int32Array;
  unitReadOffsets: Int32Array;
  unitReadData: Int32Array;
  rootReadIds: Int32Array;
  lineUnits: Int32Array;
  unitStarts: Int32Array;
  unitTextsInOrder?: ModuleTexts[];
  unitTokenStarts: Int32Array;
  isStoodIn: Uint8Array;
}

class ViewValues extends Map<Definition, Value> {
  readonly #originals: ReadonlyMap<Definition, Definition>;
  readonly #source: ReadonlyMap<Definition, Value>;

  constructor(
    originals: ReadonlyMap<Definition, Definition>,
    source: ReadonlyMap<Definition, Value>,
  ) {
    super();
    this.#originals = originals;
    this.#source = source;
  }

  override get size() {
    return this.#originals.size;
  }

  override has(definition: Definition) {
    return this.#originals.has(definition);
  }

  override get(definition: Definition) {
    const original = this.#originals.get(definition);
    return original === undefined ? undefined : this.#source.get(original);
  }

  #getAll() {
    const all = new Map<Definition, Value>();
    for (const [definition, original] of this.#originals) {
      const value = this.#source.get(original);
      if (value !== undefined) all.set(definition, value);
    }
    return all;
  }

  override forEach(
    callback: (value: Value, definition: Definition, map: Map<Definition, Value>) => void,
  ) {
    for (const [definition, value] of this.#getAll()) callback(value, definition, this);
  }

  override entries() {
    return this.#getAll().entries();
  }

  override keys() {
    return this.#originals.keys();
  }

  override values() {
    return this.#getAll().values();
  }

  override [Symbol.iterator]() {
    return this.entries();
  }
}

export const getViewTables = (prepared: PreparedModule): ViewTables => {
  const moduleLines = prepared.text.split("\n");
  const firstColumns = new Int32Array(moduleLines.length).fill(-1);
  for (let index = prepared.tokens.length - 1; index >= 0; index--) {
    firstColumns[prepared.tokens[index].line - 1] = prepared.tokens[index].column;
  }
  const isCleanStart = (line: number) =>
    moduleLines[line].slice(0, firstColumns[line] - 1).trim() === "";
  const unitStartNames = new Map<number, string[]>([[0, []]]);
  let lastStart = 0;
  const addUnitStart = (line: number, names: string[]) => {
    const start = isCleanStart(line) ? line : lastStart;
    lastStart = Math.max(lastStart, start);
    const existing = unitStartNames.get(start);
    if (existing === undefined) {
      unitStartNames.set(start, names);
      return;
    }
    for (const name of names) existing.push(name);
  };
  for (const unit of prepared.module.units)
    addUnitStart(getModuleUnitLocation(unit).line - 1, getUnitNames(unit));
  addUnitStart(prepared.tokens[prepared.tokens.length - 1].line - 1, []);
  const units = [...unitStartNames].sort((left, right) => left[0] - right[0]);
  const unitStarts = Int32Array.from(units, (entry) => entry[0]);
  const unitNames = units.map((entry) => entry[1]);
  const nameIds = new Map<string, number>();
  const nameUnits: number[][] = [];
  for (let position = 0; position < unitNames.length; position++) {
    for (const name of unitNames[position]) {
      const id = nameIds.get(name);
      if (id === undefined) {
        nameIds.set(name, nameUnits.length);
        nameUnits.push([position]);
      } else nameUnits[id].push(position);
    }
  }
  const seen = new Uint8Array(nameIds.size);
  const getNameIds = (names: string[]) => {
    const ids: number[] = [];
    for (const name of names) {
      const id = nameIds.get(name);
      if (id === undefined || seen[id] === 1) continue;
      seen[id] = 1;
      ids.push(id);
    }
    for (const id of ids) seen[id] = 0;
    return ids;
  };
  const unitNameIds = unitNames.map(getNameIds);
  const unitReadIds: number[][] = [];
  unitReadIds.length = unitStarts.length;
  const rootReadIds: number[] = [];
  const isRootRead = new Uint8Array(nameIds.size);
  const lineUnits = new Int32Array(moduleLines.length);
  const unitTokenStarts = new Int32Array(unitStarts.length + 1);
  let tokenIndex = 0;
  for (let position = 0; position < unitStarts.length; position++) {
    const start = unitStarts[position];
    const end = unitStarts[position + 1] ?? moduleLines.length;
    lineUnits.fill(position, start, end);
    const reads = moduleLines[start].startsWith("RECURSIVE ")
      ? []
      : getNameIds(getReadNames(moduleLines.slice(start, end).join("\n")));
    unitReadIds[position] = reads;
    if (unitNames[position].length === 0) {
      for (const id of reads) {
        if (isRootRead[id] === 1) continue;
        isRootRead[id] = 1;
        rootReadIds.push(id);
      }
    }
    while (tokenIndex < prepared.tokens.length && prepared.tokens[tokenIndex].line <= end)
      tokenIndex++;
    unitTokenStarts[position + 1] = tokenIndex;
  }
  const values = prepared.values ?? new Map();
  // The texts each unit adds to TLC's order of strings, each once in the order it first comes.
  // When values and precomputed texts are both present, views always use allTexts directly.
  const unitTextsInOrder =
    values.size > 0 && prepared.texts !== undefined
      ? undefined
      : unitNames.map((_names, unit) => {
          const tokens = prepared.tokens.slice(unitTokenStarts[unit], unitTokenStarts[unit + 1]);
          return {
            parsed: [...new Set(getParsedTexts(tokens))],
            strings: [
              ...new Set(tokens.flatMap((token) => (token.kind === "String" ? [token.text] : []))),
            ],
          };
        });
  const definitions = new Map(
    prepared.module.definitions.map((definition) => [definition.name, definition]),
  );
  const isStoodIn = Uint8Array.from(unitNames, (names, position) =>
    names.length > 0 &&
    names.every((name) => {
      const definition = definitions.get(name);
      return (
        definition?.kind === "Operator" && definition.params.length === 0 && values.has(definition)
      );
    }) &&
    !prepared.tokens
      .slice(unitTokenStarts[position], unitTokenStarts[position + 1])
      .some((token) => WIDE_TOKEN.test(token.text))
      ? 1
      : 0,
  );
  for (let unit = 0; unit < isStoodIn.length; unit++) {
    if (isStoodIn[unit] === 1) unitReadIds[unit] = [];
  }
  const packedNameUnits = packIntArrays(nameUnits);
  const packedUnitNames = packIntArrays(unitNameIds);
  const packedUnitReads = packIntArrays(unitReadIds);
  return {
    nameIds,
    nameUnitOffsets: packedNameUnits.offsets,
    nameUnitData: packedNameUnits.data,
    unitNameOffsets: packedUnitNames.offsets,
    unitNameData: packedUnitNames.data,
    unitReadOffsets: packedUnitReads.offsets,
    unitReadData: packedUnitReads.data,
    rootReadIds: Int32Array.from(rootReadIds),
    lineUnits,
    unitStarts,
    ...(unitTextsInOrder === undefined ? {} : { unitTextsInOrder }),
    unitTokenStarts,
    isStoodIn,
  };
};

const readModule = (prepared: PreparedModule) => {
  const tables = prepared.viewTables ?? getViewTables(prepared);
  const isStoodIn = tables.isStoodIn;
  const lineUnits = tables.lineUnits;
  const standIns = new Map<Definition, Definition>(
    prepared.module.definitions.flatMap((definition) =>
      definition.kind === "Operator" && isStoodIn[lineUnits[definition.location.line - 1]] === 1
        ? [[definition, withBody(definition, STAND_IN_BODY)]]
        : [],
    ),
  );
  const getStandIn = (definition: Definition) => standIns.get(definition) ?? definition;
  const module: Module = {
    ...prepared.module,
    definitions: prepared.module.definitions.map(getStandIn),
    units: prepared.module.units.map((unit) =>
      unit.kind === "Definition" ? { ...unit, definition: getStandIn(unit.definition) } : unit,
    ),
  };
  const unitTextsInOrder = tables.unitTextsInOrder;
  const allTexts = prepared.texts ?? {
    parsed: (unitTextsInOrder ?? []).flatMap((texts) => texts.parsed),
    strings: (unitTextsInOrder ?? []).flatMap((texts) => texts.strings),
  };
  const values = prepared.values ?? new Map<Definition, Value>();
  const unitTokenStarts = tables.unitTokenStarts;
  const getUnitTokens = (unit: number) =>
    isStoodIn[unit] === 1
      ? []
      : prepared.tokens.slice(unitTokenStarts[unit], unitTokenStarts[unit + 1]);
  let splitUnits: { unitTexts: string[]; unitBlanks: string[] } | undefined;
  const getSplitUnits = () => {
    if (splitUnits !== undefined) return splitUnits;
    const moduleLines = prepared.text.split("\n");
    const unitCount = tables.unitStarts.length;
    const unitTexts: string[] = [];
    const unitBlanks: string[] = [];
    for (let unit = 0; unit < unitCount; unit++) {
      const start = tables.unitStarts[unit];
      const end = unit + 1 < unitCount ? tables.unitStarts[unit + 1] : moduleLines.length;
      unitTexts.push(moduleLines.slice(start, end).join("\n"));
      unitBlanks.push("\n".repeat(end - start - 1));
    }
    splitUnits = { unitTexts, unitBlanks };
    return splitUnits;
  };
  const valueDefinitions: Definition[] = [];
  for (const definition of prepared.module.definitions) {
    if (values.has(definition)) valueDefinitions.push(definition);
  }
  return {
    nameIds: tables.nameIds,
    nameUnitOffsets: tables.nameUnitOffsets,
    nameUnitData: tables.nameUnitData,
    unitNameOffsets: tables.unitNameOffsets,
    unitNameData: tables.unitNameData,
    unitReadOffsets: tables.unitReadOffsets,
    unitReadData: tables.unitReadData,
    rootReadIds: tables.rootReadIds,
    lineUnits,
    buildText: (keptUnits: Uint8Array) => {
      const { unitTexts, unitBlanks } = getSplitUnits();
      const parts: string[] = [];
      for (let unit = 0; unit < unitTexts.length; unit++) {
        parts.push(keptUnits[unit] === 1 ? unitTexts[unit] : unitBlanks[unit]);
      }
      return parts.join("\n");
    },
    unitTextsInOrder,
    getUnitTokens,
    module,
    getValues: (isKept: (location: SourceLocation) => boolean) => {
      const originals = new Map<Definition, Definition>();
      for (let index = 0; index < valueDefinitions.length; index++) {
        const definition = valueDefinitions[index];
        if (isKept(definition.location)) originals.set(getStandIn(definition), definition);
      }
      return new ViewValues(originals, values);
    },
    facts: prepared.facts,
    letOwners: prepared.letOwners,
    allTexts,
    hasValues: values.size > 0,
    hasTokens: prepared.tokens.length > 0,
    name: prepared.name,
    levels: prepared.levels,
    hasLetInstances: prepared.hasLetInstances,
    hasRuntimeVariables: prepared.hasRuntimeVariables,
  };
};

export const createModuleView = (prepared: PreparedModule) => {
  const tables = readModule(prepared);
  return (names: readonly string[], leaves: readonly string[] = []): PreparedModule => {
    const isLeaf = new Uint8Array(tables.nameIds.size);
    for (let index = 0; index < leaves.length; index++) {
      const id = tables.nameIds.get(leaves[index]);
      if (id !== undefined) isLeaf[id] = 1;
    }
    const keptNames = new Uint8Array(tables.nameIds.size);
    const pending: number[] = [];
    for (let index = 0; index < names.length; index++) {
      const id = tables.nameIds.get(names[index]);
      if (id !== undefined) pending.push(id);
    }
    for (let index = 0; index < tables.rootReadIds.length; index++) {
      pending.push(tables.rootReadIds[index]);
    }
    const { nameUnitOffsets, nameUnitData, unitReadOffsets, unitReadData } = tables;
    while (pending.length > 0) {
      const name = pending.pop() ?? 0;
      if (keptNames[name] === 1) continue;
      keptNames[name] = 1;
      if (isLeaf[name] === 1) continue;
      const unitStart = nameUnitOffsets[name];
      const unitEnd = nameUnitOffsets[name + 1];
      for (let unitPos = unitStart; unitPos < unitEnd; unitPos++) {
        const unit = nameUnitData[unitPos];
        const readStart = unitReadOffsets[unit];
        const readEnd = unitReadOffsets[unit + 1];
        for (let readPos = readStart; readPos < readEnd; readPos++) {
          pending.push(unitReadData[readPos]);
        }
      }
    }
    const { unitNameOffsets, unitNameData } = tables;
    const unitCount = unitNameOffsets.length - 1;
    const keptUnits = new Uint8Array(unitCount);
    for (let unit = 0; unit < unitCount; unit++) {
      const start = unitNameOffsets[unit];
      const end = unitNameOffsets[unit + 1];
      if (start === end) {
        keptUnits[unit] = 1;
        continue;
      }
      for (let pos = start; pos < end; pos++) {
        if (keptNames[unitNameData[pos]] === 1) {
          keptUnits[unit] = 1;
          break;
        }
      }
    }
    const isKept = (location: SourceLocation) =>
      keptUnits[tables.lineUnits[location.line - 1]] === 1;
    const tokens: Token[] = [];
    if (tables.hasTokens) {
      for (let unit = 0; unit < unitCount; unit++) {
        if (keptUnits[unit] === 0) continue;
        for (const token of tables.getUnitTokens(unit)) tokens.push(token);
      }
    }
    const result: PreparedModule = {
      name: tables.name,
      text: "",
      tokens,
      module: getModuleView(tables.module, isKept),
      texts: tables.hasValues
        ? tables.allTexts
        : {
            parsed: (tables.unitTextsInOrder ?? []).flatMap((texts, unit) =>
              keptUnits[unit] === 1 ? texts.parsed : [],
            ),
            strings: (tables.unitTextsInOrder ?? []).flatMap((texts, unit) =>
              keptUnits[unit] === 1 ? texts.strings : [],
            ),
          },
      levels:
        tables.levels &&
        tables.module.definitions.flatMap((definition, position) =>
          isKept(definition.location) ? [tables.levels?.[position]] : [],
        ),
      values: tables.getValues(isKept),
      facts: tables.facts,
      letOwners: tables.letOwners,
      hasLetInstances: tables.hasLetInstances,
      hasRuntimeVariables: tables.hasRuntimeVariables,
    };
    let builtText: string | undefined;
    Object.defineProperty(result, "text", {
      enumerable: true,
      configurable: true,
      get: () => (builtText ??= tables.buildText(keptUnits)),
    });
    return result;
  };
};
