import type { Definition, Expression, Module, ModuleUnit, SourceLocation } from "./ast";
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

const getReadNames = (text: string) => [...(text.match(/\b[A-Z]\w*\b/g) ?? [])];

const getUnitLocation = (unit: ModuleUnit): SourceLocation => {
  switch (unit.kind) {
    case "Definition":
      return unit.definition.location;
    case "Instance":
      return unit.instance.location;
    case "Assumption":
      return unit.assumption.location;
    case "Theorem":
      return unit.theorem.location;
    case "Use":
      return unit.use.location;
    case "Module":
      return unit.module.location;
    default:
      return unit.location;
  }
};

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
  units: module.units.filter((unit) => isKept(getUnitLocation(unit))),
});

const getNameIds = (nameIds: ReadonlyMap<string, number>, names: string[]) =>
  Int32Array.from(new Set(names.flatMap((name) => nameIds.get(name) ?? [])));

export interface ViewTables {
  nameIds: Map<string, number>;
  nameUnits: number[][];
  unitNameIds: Int32Array[];
  unitReadIds: Int32Array[];
  rootReadIds: Int32Array;
  lineUnits: Int32Array;
  unitStarts: Int32Array;
  unitTextsInOrder: ModuleTexts[];
  unitTokenStarts: Int32Array;
  isStoodIn: Uint8Array;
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
  const addUnitStart = (line: number, names: string[]) => {
    const start = isCleanStart(line) ? line : Math.max(...unitStartNames.keys());
    unitStartNames.set(start, [...(unitStartNames.get(start) ?? []), ...names]);
  };
  for (const unit of prepared.module.units)
    addUnitStart(getUnitLocation(unit).line - 1, getUnitNames(unit));
  addUnitStart(prepared.tokens[prepared.tokens.length - 1].line - 1, []);
  const unitStarts = [...unitStartNames.keys()].sort((left, right) => left - right);
  const moduleUnits = unitStarts.map((start, position) => {
    const lines = moduleLines.slice(start, unitStarts[position + 1]);
    return {
      lines,
      names: unitStartNames.get(start) ?? [],
      reads: lines[0].startsWith("RECURSIVE ") ? [] : getReadNames(lines.join("\n")),
    };
  });
  const nameIds = new Map<string, number>();
  for (const unit of moduleUnits) {
    for (const name of unit.names) nameIds.set(name, nameIds.get(name) ?? nameIds.size);
  }
  const nameUnits = Array.from({ length: nameIds.size }, (): number[] => []);
  for (let position = 0; position < moduleUnits.length; position++) {
    const unit = moduleUnits[position];
    {
      for (const name of unit.names) nameUnits[nameIds.get(name) ?? 0].push(position);
    }
  }
  const unitNameIds = moduleUnits.map((unit) => getNameIds(nameIds, unit.names));
  const unitReadIds = moduleUnits.map((unit) => getNameIds(nameIds, unit.reads));
  const rootReadIds = getNameIds(
    nameIds,
    moduleUnits.filter((unit) => unit.names.length === 0).flatMap((unit) => unit.reads),
  );
  const lineUnits = new Int32Array(moduleLines.length);
  for (let position = 0; position < unitStarts.length; position++) {
    const start = unitStarts[position];
    lineUnits.fill(position, start, start + moduleUnits[position].lines.length);
  }
  const unitTokenStarts = new Int32Array(moduleUnits.length + 1);
  for (let index = 0, unit = 0; index <= prepared.tokens.length; index++) {
    const line =
      index < prepared.tokens.length ? prepared.tokens[index].line - 1 : moduleLines.length;
    while (unit < moduleUnits.length && line >= unitStarts[unit] + moduleUnits[unit].lines.length) {
      unitTokenStarts[++unit] = index;
    }
  }
  // The texts each unit adds to TLC's order of strings, each once in the order it first comes.
  const unitTextsInOrder = moduleUnits.map((_unit, unit) => {
    const tokens = prepared.tokens.slice(unitTokenStarts[unit], unitTokenStarts[unit + 1]);
    return {
      parsed: [...new Set(getParsedTexts(tokens))],
      strings: [
        ...new Set(tokens.flatMap((token) => (token.kind === "String" ? [token.text] : []))),
      ],
    };
  });
  const values = prepared.values ?? new Map();
  const definitions = new Map(
    prepared.module.definitions.map((definition) => [definition.name, definition]),
  );
  const isStoodIn = Uint8Array.from(moduleUnits, (unit, position) =>
    unit.names.length > 0 &&
    unit.names.every((name) => {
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
    const isUnitStoodIn = isStoodIn[unit];

    if (isUnitStoodIn === 1) unitReadIds[unit] = new Int32Array(0);
  }
  return {
    nameIds,
    nameUnits,
    unitNameIds,
    unitReadIds,
    rootReadIds,
    lineUnits,
    unitStarts: Int32Array.from(unitStarts),
    unitTextsInOrder,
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
  const allTexts = prepared.texts ?? {
    parsed: tables.unitTextsInOrder.flatMap((texts) => texts.parsed),
    strings: tables.unitTextsInOrder.flatMap((texts) => texts.strings),
  };
  const values = prepared.values ?? new Map<Definition, Value>();
  const unitTokenStarts = tables.unitTokenStarts;
  const getUnitTokens = (unit: number) =>
    isStoodIn[unit] === 1
      ? []
      : prepared.tokens.slice(unitTokenStarts[unit], unitTokenStarts[unit + 1]);
  const moduleLines = prepared.text.split("\n");
  const unitLines = Array.from(tables.unitStarts, (start, unit) =>
    moduleLines.slice(start, tables.unitStarts[unit + 1]),
  );
  return {
    nameIds: tables.nameIds,
    nameUnits: tables.nameUnits,
    unitNameIds: tables.unitNameIds,
    unitReadIds: tables.unitReadIds,
    rootReadIds: tables.rootReadIds,
    lineUnits,
    unitTexts: unitLines.map((lines) => lines.join("\n")),
    unitBlanks: unitLines.map((lines) => "\n".repeat(lines.length - 1)),
    get unitTextsInOrder() {
      return tables.unitTextsInOrder;
    },
    getUnitTokens,
    module,
    getValues: (isKept: (location: SourceLocation) => boolean) =>
      new Map(
        prepared.module.definitions.flatMap((definition): [Definition, Value][] => {
          const value = isKept(definition.location) ? values.get(definition) : undefined;
          return value === undefined ? [] : [[getStandIn(definition), value]];
        }),
      ),
    facts: prepared.facts,
    letOwners: prepared.letOwners,
    allTexts,
    hasValues: values.size > 0,
    name: prepared.name,
    levels: prepared.levels,
    hasLetInstances: prepared.hasLetInstances,
  };
};

export const createModuleView = (prepared: PreparedModule) => {
  const tables = readModule(prepared);
  return (names: readonly string[], leaves: readonly string[] = []): PreparedModule => {
    const isLeaf = new Uint8Array(tables.nameIds.size);
    for (const name of getNameIds(tables.nameIds, [...leaves])) {
      isLeaf[name] = 1;
    }
    const keptNames = new Uint8Array(tables.nameIds.size);
    const pending = [...getNameIds(tables.nameIds, [...names]), ...tables.rootReadIds];
    while (pending.length > 0) {
      const name = pending.pop() ?? 0;
      if (keptNames[name] === 1) continue;
      keptNames[name] = 1;
      if (isLeaf[name] === 1) continue;
      for (const unit of tables.nameUnits[name]) pending.push(...tables.unitReadIds[unit]);
    }
    const keptUnits = Uint8Array.from(tables.unitNameIds, (innerNames) =>
      innerNames.length === 0 || innerNames.some((name) => keptNames[name] === 1) ? 1 : 0,
    );
    const isKept = (location: SourceLocation) =>
      keptUnits[tables.lineUnits[location.line - 1]] === 1;
    const tokens: Token[] = [];
    for (let unit = 0; unit < keptUnits.length; unit++) {
      const isUnitKept = keptUnits[unit];

      if (isUnitKept === 0) continue;
      for (const token of tables.getUnitTokens(unit)) tokens.push(token);
    }
    return {
      name: tables.name,
      text: tables.unitTexts
        .map((unitText, unit) => (keptUnits[unit] === 1 ? unitText : tables.unitBlanks[unit]))
        .join("\n"),
      tokens,
      module: getModuleView(tables.module, isKept),
      texts: tables.hasValues
        ? tables.allTexts
        : {
            parsed: tables.unitTextsInOrder.flatMap((texts, unit) =>
              keptUnits[unit] === 1 ? texts.parsed : [],
            ),
            strings: tables.unitTextsInOrder.flatMap((texts, unit) =>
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
    };
  };
};
