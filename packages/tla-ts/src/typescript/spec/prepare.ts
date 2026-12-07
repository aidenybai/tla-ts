import type { Definition, Module } from "../../ast";
import { parseConfig } from "../../config";
import { createEnvironment } from "../../environment";
import { TlaGraphError, TlaError } from "../../errors";
import { evaluateStartupDefinitions, getStartupValue } from "../../evaluate";
import type { OperatorLevels } from "../../levels";
import { tokenize } from "../../lexer";
import { parseModuleTokens } from "../../parser";
import { createCheckEnvironment } from "../../search";
import { getParsedTexts, type PreparedModule } from "../../tlc/order";
import { getPlainValues, getRankedStrings, PLAIN_VALUE_REVIVER, type Value } from "../../values";
import { getPreparedFacts, noteLetOwners, type LetOwners } from "../../dependencies";
import { decodeGraph, encodeGraph, type EncodedGraph } from "../../graph-codec";
import { createModuleView, getViewTables } from "../../module-view";
import { getLetInstanceExpansion } from "../../instances";
import {
  assembleRuntime,
  createLibrary,
  type JsTlaFiles,
  type Family,
  getDependencies,
  getJsTlaTextsHash,
  HOOKS,
  type Library,
  readJsTlaFiles,
  readJsTlaTexts,
} from "./library";
import { CANONICAL_MODULE } from "./canonical";
import { NATIVE_MODULE } from "./native-module";
import { getClockDefinitions, getClockRuns } from "./clock";
import { forEachTextName } from "./code-tree";
import { getRandomDefinitions } from "./random";
import {
  getRealmQuery,
  getRuntimeRealmKey,
  type HostRealm,
  isRejectedZone,
  type RealmQuery,
  recordHostRealm,
  type RuntimeRealm,
} from "./realm";
import type { JsTlaSpec } from "./compile";
import {
  getHostDefinitions,
  getHostModule,
  getLocalDefinitions,
  getMessageDefinitions,
  getRealmDefinitions,
  INTERPRETER,
  RUNTIME_DEFINITIONS,
} from "./runtime";

interface Stub {
  name: string;
  arity: number;
}

export interface Gate {
  group: string;
  triggers: readonly string[];
  stubs: Stub[];
  reached: string[];
}

export interface JsTlaRuntime {
  modules: PreparedModule[];
  getView: (names: readonly string[], leaves: readonly string[]) => PreparedModule;
  names: ReadonlySet<string>;
  families: Family[];
  gates: Gate[];
  internalKeys: ReadonlySet<string>;
  resumableSteps: ReadonlySet<string>;
  globals: ReadonlySet<string>;
  realm: HostRealm;
  getExtension: (name: string) => PreparedModule | undefined;
}

interface PreparedHost {
  textsHash: string;
  realmKey: string;
  realmQuery: RealmQuery;
  families: Family[];
  gates: Gate[];
  internalKeys: string[];
  resumableSteps: string[];
  graph: EncodedGraph;
  extensions: EncodedGraph;
}

export interface JsTlaHost {
  files: JsTlaFiles;
  realm: HostRealm;
  prepared?: PreparedHost;
}

// TLC compares a record's fields in the rank of their names, so RootOrder ranks type first.
export const ROOT = `---- MODULE Program ----
EXTENDS Naturals, Integers, Sequences, FiniteSets, TLC, ESBigNat, ESNumber, ESRuntime, ESHost, ProgramCode
RootOrder(r) == r.c.type = "throw"
====
`;

export const SCRIPT_STEPS = `VARIABLE programDone
${getClockRuns("ApplyTo(RunProgram, t)")}
Init ==
  /\\ \\A r \\in ClockRuns(<<>>, InitialState) :
       IF r.c.type = "throw" THEN ClockTrace(r.s) /\\ PrintT(ApplyTo(DescribeResult, r)) /\\ Assert(FALSE, "the script threw an exception") ELSE TRUE
  /\\ programDone = TRUE
Next == UNCHANGED programDone`;

export const CONFIG = `INIT Init
NEXT Next
CONSTANTS None = None Empty = Empty Absent = Absent
CONSTANT HostRealm <- RecordedRealm
CONSTANT HostState <- RecordedState
${[...HOOKS.keys()].map((hook) => `CONSTANT ${hook} <- Program${hook}`).join("\n")}
`;

const EMPTY_PROGRAM = [
  "---- MODULE ProgramCode ----",
  "EXTENDS ESRuntime",
  ...[...HOOKS].map(
    (hook) => `Program${hook[0]}(${hook[1]}) == Assert(FALSE, "a program without code")`,
  ),
  "RunProgram(s) == Ok(s, Undefined)",
  SCRIPT_STEPS,
  "====",
  "",
].join("\n");

const EXTENSIONS_PROGRAM = EMPTY_PROGRAM.replace(
  "EXTENDS ESRuntime",
  "EXTENDS ESRuntime, ESCanonical, ESNative",
);
const EXTENSION_TEXTS = [
  ["ESCanonical", CANONICAL_MODULE],
  ["ESNative", NATIVE_MODULE],
] as const;

const UNRECORDED_HOST = `---- MODULE ESHost ----
EXTENDS ESRuntime
RecordedRealm(name) == Assert(FALSE, "tla-ts can't read a realm it hasn't recorded")
RecordedState(name) == Assert(FALSE, "tla-ts can't start a realm it hasn't recorded")
====
`;

const REALM_ROOTS = [
  "InitialStateBase",
  "AddRealmProperties",
  "HostRealmProperties",
  "Intrinsics",
  "RealmProperties",
  "IntrinsicIndex",
];

const prepare = (name: string, text: string): PreparedModule => {
  const tokens = tokenize(text);
  return {
    name,
    text,
    tokens,
    module: parseModuleTokens(text, tokens),
    levels: undefined,
    texts: {
      parsed: [...new Set(getParsedTexts(tokens))],
      strings: [
        ...new Set(tokens.flatMap((token) => (token.kind === "String" ? [token.text] : []))),
      ],
    },
  };
};

const files = { readFile: undefined, writeFile: undefined, makeDirectory: undefined };

const getOverrides = (library: Library) => {
  const base = getBaseOverrides(library);
  const messages = [...base, ...getMessageDefinitions(library, base)];
  const overrides = [...messages, ...getClockDefinitions(library, messages)];
  return [...overrides, ...getRandomDefinitions(library, overrides)];
};

const getBaseOverrides = (library: Library) => [
  ...RUNTIME_DEFINITIONS,
  ...getHostDefinitions(library),
  ...getLocalDefinitions(library),
  ...getRealmDefinitions(library),
  {
    name: "InitialObjects",
    arity: 0,
    text: "InitialObjects == HeapOf(IntrinsicObjects(0, 1))",
  },
  {
    name: "InitialStateBase",
    arity: 0,
    text: (library.definitions.get("InitialState")?.text ?? "")
      .replace("InitialState ==", "InitialStateBase ==")
      .replace("IN AddRealmProperties(s0, RealmProperties)", "IN s0")
      .replace("HeapOf(IntrinsicObjects(0, 1))", "InitialObjects")
      .replace(
        "jobs |-> <<>>,",
        'jobs |-> <<>>, tasks |-> <<>>, required |-> <<>>, hostHandler |-> Empty, written |-> FALSE, writeMark |-> [objects |-> 0, environments |-> 0], hostImport |-> Empty, frame |-> <<>>, task |-> [kind |-> "main"], time |-> [nodes |-> <<>>, bounds |-> [i \\in 0..0 |-> [j \\in 0..0 |-> [c |-> [neg |-> FALSE, mag |-> <<>>], ns |-> TRUE]]], last |-> 0, forced |-> Empty, taken |-> <<>>],',
      ),
  },
  {
    name: "InitialState",
    arity: 0,
    text: `InitialState == HostState("initial")`,
  },
  {
    name: "DescribeResult",
    arity: 1,
    text: `DescribeResult(r) ==
  IF IsObject(r.c.value) /\\ O(r.s, r.c.value).class = "error" /\\ "hostMessage" \\in DOMAIN O(r.s, r.c.value).slots
  THEN [name |-> ThrownNameUnits(ThrownName(r.s, r.c.value)), message |-> <<>>]
  ELSE DescribeThrown(r.s, r.c.value)`,
  },
];

const getModuleTexts = (library: Library) => [
  ...library.modules,
  ["ESRuntime", assembleRuntime(library, getOverrides(library), INTERPRETER)] as const,
  ["ESHost", UNRECORDED_HOST] as const,
];

const prepareModules = (
  texts: readonly (readonly [string, string])[],
  extended: readonly PreparedModule[] = [],
  program = EMPTY_PROGRAM,
): PreparedModule[] => {
  const modules = texts.map((entry) => prepare(entry[0], entry[1]));
  const config = parseConfig(CONFIG);
  const levels = new Map<Module, (OperatorLevels | undefined)[]>();
  let warning: string | undefined;
  createEnvironment(config, {
    source: ROOT,
    loadModule: (name) => (name === "ProgramCode" ? program : undefined),
    preparedModules: [...extended, ...modules],
    onModuleLevels: (module, moduleLevels) => levels.set(module, moduleLevels),
    print: (text) => {
      warning ??= text;
    },
    files,
  });
  if (warning !== undefined)
    throw new TlaError(`SANY's checks warn of JS.tla's runtime: ${warning}`);
  const accepted = modules.map((prepared) => ({
    ...prepared,
    levels: levels.get(prepared.module),
  }));
  const started = createCheckEnvironment(
    config,
    {
      source: ROOT,
      loadModule: (name) => (name === "ProgramCode" ? program : undefined),
      preparedModules: [...extended, ...accepted],
    },
    () => {},
  ).specification;
  evaluateStartupDefinitions(started.startupModules, started.environment);
  const strings = getRankedStrings();
  const getFacts = (definitions: readonly Definition[]) =>
    new Map(
      definitions.map((definition) => [
        definition.name,
        getPreparedFacts(definition, started.environment, started.environment.facts.words),
      ]),
    );
  const letOwners: LetOwners = new WeakMap();
  for (const prepared of accepted) {
    for (const definition of prepared.module.definitions) noteLetOwners(definition, letOwners);
  }
  return accepted.map((prepared) => {
    const isRuntime = prepared.name === "ESRuntime";
    const isViewed = isRuntime || prepared.name === "ESHost";
    const valued = {
      ...prepared,
      texts: isRuntime ? { parsed: strings, strings: [] } : prepared.texts,
      values: new Map(
        prepared.module.definitions.flatMap((definition): [Definition, Value][] => {
          const value = getStartupValue(definition, started.environment);
          return value === undefined ? [] : [[definition, value]];
        }),
      ),
    };
    const definitions = isViewed
      ? createModuleView(valued)(valued.module.definitions.map((definition) => definition.name))
          .module.definitions
      : valued.module.definitions;
    return {
      ...valued,
      facts: getFacts(definitions),
      letOwners,
      hasLetInstances: getLetInstanceExpansion(valued.module, () => []) !== undefined,
      viewTables: isViewed ? getViewTables(valued) : undefined,
    };
  });
};

export const prepareProgram = (
  spec: Pick<JsTlaSpec, "config" | "loadModule" | "preparedModules">,
): PreparedModule => {
  const prepared = prepare("ProgramCode", spec.loadModule("ProgramCode") ?? "");
  const levels = new Map<Module, (OperatorLevels | undefined)[]>();
  let warning: string | undefined;
  createEnvironment(parseConfig(spec.config), {
    source: ROOT,
    loadModule: () => undefined,
    preparedModules: [...spec.preparedModules, prepared],
    onModuleLevels: (module, moduleLevels) => levels.set(module, moduleLevels),
    print: (text) => {
      warning ??= text;
    },
    files,
  });
  if (warning !== undefined) throw new TlaError(`SANY's checks warn of a program: ${warning}`);
  return { ...prepared, tokens: [], levels: levels.get(prepared.module) };
};

interface LevelsHolder {
  levels: OperatorLevels | undefined;
}

interface ValueHolder<Plain> {
  value: Plain;
}

interface PreparedGraph<Plain = Value> {
  modules: (Omit<PreparedModule, "tokens" | "levels" | "values" | "letOwners"> & {
    levels: LevelsHolder[] | undefined;
    values: Map<Definition, ValueHolder<Plain>>;
  })[];
}

const encodePreparedModules = (modules: readonly PreparedModule[]) => {
  const entries = modules.map((prepared) => [...(prepared.values ?? [])]);
  const plain = getPlainValues(entries.flat().map((entry) => entry[1]));
  let position = 0;
  const holders = new Set<object>();
  const hold = <Holder extends object>(holder: Holder) => {
    holders.add(holder);
    return holder;
  };
  const graph: PreparedGraph<unknown> = {
    modules: modules.map((prepared, index) => ({
      name: prepared.name,
      text: prepared.text,
      module: prepared.module,
      levels: prepared.levels?.map((levels) => hold({ levels })),
      texts: prepared.texts,
      values: new Map(
        entries[index].map((entry) => [entry[0], hold({ value: plain[position++] })]),
      ),
      facts: prepared.facts,
      hasLetInstances: prepared.hasLetInstances,
      viewTables: prepared.viewTables,
    })),
  };
  const definitions = new Set<object>(modules.flatMap((prepared) => prepared.module.definitions));
  return encodeGraph(
    graph,
    (holder, key) =>
      (key === "body" && definitions.has(holder)) ||
      ((key === "levels" || key === "value") && holders.has(holder)),
  );
};

class DecodedValues extends Map<Definition, Value> {
  readonly #holders: ReadonlyMap<Definition, ValueHolder<Value>>;

  constructor(holders: ReadonlyMap<Definition, ValueHolder<Value>>) {
    super();
    this.#holders = holders;
  }

  override get size() {
    return this.#holders.size;
  }

  override has(definition: Definition) {
    return this.#holders.has(definition);
  }

  override get(definition: Definition) {
    return this.#holders.get(definition)?.value;
  }

  #getAll() {
    const all = new Map<Definition, Value>();
    for (const [definition, holder] of this.#holders) all.set(definition, holder.value);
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
    return this.#holders.keys();
  }

  override values() {
    return this.#getAll().values();
  }

  override [Symbol.iterator]() {
    return this.entries();
  }
}

const isPreparedGraph = (graph: unknown): graph is PreparedGraph =>
  typeof graph === "object" && graph !== null && "modules" in graph && Array.isArray(graph.modules);

const readPreparedModules = (encoded: EncodedGraph): PreparedModule[] => {
  const graph = decodeGraph(encoded, PLAIN_VALUE_REVIVER);
  if (!isPreparedGraph(graph)) throw new TlaGraphError("A bundled graph holds no modules");
  const letOwners: LetOwners = new WeakMap();
  for (const prepared of graph.modules) {
    for (const definition of prepared.module.definitions) {
      const read = Object.getOwnPropertyDescriptor(definition, "body")?.get;
      if (read === undefined) {
        noteLetOwners(definition, letOwners);
        continue;
      }
      Object.defineProperty(definition, "body", {
        configurable: true,
        enumerable: true,
        get: () => {
          Object.defineProperty(definition, "body", {
            configurable: true,
            enumerable: true,
            writable: true,
            value: read.call(definition),
          });
          noteLetOwners(definition, letOwners);
          return definition.body;
        },
        set: (body: Definition["body"]) => {
          Object.defineProperty(definition, "body", {
            configurable: true,
            enumerable: true,
            writable: true,
            value: body,
          });
        },
      });
    }
  }
  return graph.modules.map((prepared) => {
    const holders = prepared.levels;
    const levels =
      holders &&
      Object.defineProperties<(OperatorLevels | undefined)[]>(
        [],
        Object.fromEntries(
          holders.map((holder, index) => [
            index,
            { get: () => holder.levels, enumerable: true, configurable: true },
          ]),
        ),
      );
    const values = new DecodedValues(prepared.values);
    return prepared.viewTables === undefined
      ? {
          ...prepared,
          letOwners,
          tokens: tokenize(prepared.text),
          levels,
          values: new Map(values),
        }
      : { ...prepared, letOwners, tokens: [], levels, values };
  });
};

interface LibraryParts {
  families: Family[];
  gates: Gate[];
  internalKeys: string[];
  resumableSteps: string[];
  globals: string[];
}

const getGlobalNames = (properties: RealmQuery["properties"]) =>
  properties
    .filter((property) => property.owner === "GlobalObject")
    .map((property) => property.key);

interface RuntimeParts extends LibraryParts {
  modules: PreparedModule[];
  getExtensions: () => PreparedModule[];
}

const getLibraryParts = (library: Library, runtime: PreparedModule): LibraryParts => {
  const overridden = new Set(getOverrides(library).map((override) => override.name));
  const realmNames = new Set(
    createModuleView(runtime)(REALM_ROOTS).module.definitions.map((definition) => definition.name),
  );
  const stubs = [...library.definitions.values()].filter(
    (definition) =>
      library.triggers.has(definition.group) &&
      definition.isStateful &&
      !/^(?:Is|Has)[A-Z]/.test(definition.name) &&
      !realmNames.has(definition.name),
  );
  const stubGroups = new Map(stubs.map((stub) => [stub.name, stub.group]));
  const dependencies = new Map(
    [...library.definitions.values()].map((definition) => [
      definition.name,
      getDependencies(definition.text),
    ]),
  );
  const getReachedStubs = (group: string) => {
    const visited = new Set<string>();
    const visit = (name: string): void => {
      if (visited.has(name)) return;
      visited.add(name);
      for (const item of dependencies.get(name) ?? []) visit(item);
    };
    for (const definition of [...library.definitions.values()].filter(
      (innerDefinition) => innerDefinition.group === group,
    ))
      visit(definition.name);
    return [...visited].filter((name) => {
      const stubGroup = stubGroups.get(name);
      return stubGroup !== undefined && stubGroup !== group;
    });
  };
  return {
    families: library.families,
    internalKeys: [...library.internalKeys],
    globals: getGlobalNames(library.properties),
    resumableSteps: [
      ...(library.definitions.get("ResumeFrame")?.text ?? "").matchAll(/frame\.step = "(\w+)"/g),
    ]
      .map((match) => match[1])
      .filter((name) => !overridden.has(name)),
    gates: [...library.triggers].map((entry) => ({
      group: entry[0],
      triggers: [...entry[1]],
      stubs: stubs
        .filter((stub) => stub.group === entry[0])
        .map((stub) => ({ name: stub.name, arity: stub.arity })),
      reached: getReachedStubs(entry[0]),
    })),
  };
};

const prepareLibrary = (library: Library): RuntimeParts => {
  const prepared = prepareModules(getModuleTexts(library));
  const modules = prepared.slice(0, -1);
  let extensions: PreparedModule[] | undefined;
  return {
    modules,
    getExtensions: () =>
      (extensions ??= prepareModules(EXTENSION_TEXTS, prepared, EXTENSIONS_PROGRAM)),
    ...getLibraryParts(library, modules[modules.length - 1]),
  };
};

const getCodeNames = (text: string) => {
  const names: string[] = [];
  forEachTextName(text, (name, isInString) => {
    if (!isInString) names.push(name);
  });
  return names;
};

const HOST_PROGRAM = EMPTY_PROGRAM.replace(
  SCRIPT_STEPS,
  "VARIABLE programDone\nInit == programDone = TRUE\nNext == UNCHANGED programDone",
);

const prepareHost = (modules: readonly PreparedModule[], realm: RuntimeRealm) => {
  const text = getHostModule(realm);
  const view = createModuleView(modules[modules.length - 1])(
    getCodeNames(`${text}\n${HOST_PROGRAM}\n${ROOT}\n${CONFIG}`),
  );
  return prepareModules([["ESHost", text]], [...modules.slice(0, -1), view], HOST_PROGRAM)[0];
};

const readPrepared = (prepared: PreparedHost, modules: PreparedModule[]): RuntimeParts => ({
  modules,
  getExtensions: () => readPreparedModules(prepared.extensions),
  families: prepared.families,
  gates: prepared.gates,
  internalKeys: prepared.internalKeys,
  resumableSteps: prepared.resumableSteps,
  globals: getGlobalNames(prepared.realmQuery.properties),
});

const createJsTlaRuntime = (
  parts: RuntimeParts,
  host: PreparedModule,
  realm: HostRealm,
): JsTlaRuntime => {
  let extensions: ReadonlyMap<string, PreparedModule> | undefined;
  const getView = createModuleView(parts.modules[parts.modules.length - 1]);
  const hostLines = host.text.split("\n");
  const hostNames = getCodeNames(
    host.module.definitions
      .filter((definition) => !host.values?.has(definition))
      .map((definition) =>
        hostLines
          .slice(definition.location.line - 1, definition.location.range?.end.line)
          .join("\n"),
      )
      .join("\n"),
  );
  return {
    modules: [
      ...parts.modules.slice(0, -1),
      createModuleView(host)(host.module.definitions.map((definition) => definition.name)),
    ],
    getView: (names, leaves) => ({
      ...getView([...names, ...hostNames], leaves),
      view: { names, leaves },
    }),
    names: new Set(
      [...parts.modules, host].flatMap((prepared) =>
        [
          ...prepared.module.constants,
          ...prepared.module.variables,
          ...prepared.module.definitions,
        ].map((declared) => declared.name),
      ),
    ),
    families: parts.families,
    internalKeys: new Set(parts.internalKeys),
    resumableSteps: new Set(parts.resumableSteps),
    globals: new Set(parts.globals),
    gates: parts.gates,
    realm,
    getExtension: (name) => {
      extensions ??= new Map(parts.getExtensions().map((extension) => [extension.name, extension]));
      return extensions.get(name);
    },
  };
};

// The Node whose realm a recorded host holds, the project's reference, which .node-version pins.
const REFERENCE_NODE = "26";

// Bun gives itself Node's version but has its own globals, so only Node records a realm.
const recordNodeRealm = (query: RealmQuery) => {
  const bun = globalThis.process?.versions.bun;
  if (bun !== undefined) throw new TlaError(`tla-ts can't record the host on Bun ${bun}`);
  return recordHostRealm(query);
};

const prepareDirectory = (directory: string) => {
  const innerFiles = readJsTlaFiles(directory);
  const library = createLibrary(innerFiles);
  const realmQuery = getRealmQuery(library);
  const realm = recordNodeRealm(realmQuery);
  const parts = prepareLibrary(library);
  return { files: innerFiles, realmQuery, realm, parts, host: prepareHost(parts.modules, realm) };
};

const getPreparedHost = (
  directory: string,
  prepared: ReturnType<typeof prepareDirectory>,
): PreparedHost => {
  const parts = prepared.parts;
  const graph = encodePreparedModules([...parts.modules, prepared.host]);
  return {
    textsHash: getJsTlaTextsHash(readJsTlaTexts(directory)),
    realmKey: getRuntimeRealmKey(prepared.realm),
    realmQuery: prepared.realmQuery,
    families: parts.families,
    gates: parts.gates,
    internalKeys: parts.internalKeys,
    resumableSteps: parts.resumableSteps,
    graph,
    extensions: encodePreparedModules(parts.getExtensions()),
  };
};

export const recordJsTlaHost = (directory: string): Required<JsTlaHost> => {
  const version = globalThis.process?.versions.node ?? "";
  if (version.split(".")[0] !== REFERENCE_NODE) {
    throw new TlaError(
      `tla-ts can't record the host on Node ${version}; it needs Node ${REFERENCE_NODE}`,
    );
  }
  const prepared = prepareDirectory(directory);
  return {
    files: prepared.files,
    realm: prepared.realm,
    prepared: getPreparedHost(directory, prepared),
  };
};

const readRuntime = (prepared: PreparedHost, realm: HostRealm) => {
  const modules = readPreparedModules(prepared.graph);
  const parts = readPrepared(prepared, modules.slice(0, -1));
  return createJsTlaRuntime(
    parts,
    getRuntimeRealmKey(realm) === prepared.realmKey
      ? modules[modules.length - 1]
      : prepareHost(parts.modules, realm),
    realm,
  );
};

export const prepareHostRuntime = (host: JsTlaHost) => {
  const realm = {
    ...host.realm,
    isRejectedZone: (name: string) => isRejectedZone(globalThis, name),
  };
  if (host.prepared !== undefined) return readRuntime(host.prepared, realm);
  const parts = prepareLibrary(createLibrary(host.files));
  return createJsTlaRuntime(parts, prepareHost(parts.modules, realm), realm);
};

const PREPARED_FILE = "js-tla-runtime.json";
const STREAMS_FILE = "js-tla-runtime.streams";

export const writePreparedHost = (directory: string, prepared: PreparedHost) => {
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const texts = [prepared.graph, prepared.extensions].flatMap((graph) => [
    graph.stream,
    graph.bytes ?? "",
  ]);
  fileSystem.writeFileSync(
    path.join(directory, PREPARED_FILE),
    JSON.stringify({
      ...prepared,
      graph: { tables: prepared.graph.tables },
      extensions: { tables: prepared.extensions.tables },
      lengths: texts.map((text) => text.length),
    }),
  );
  fileSystem.writeFileSync(path.join(directory, STREAMS_FILE), texts.join(""), "latin1");
};

const readPreparedHost = (): PreparedHost | undefined => {
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const getPath = (name: string) => path.join(import.meta.dirname, name);
  if (!fileSystem.existsSync(getPath(PREPARED_FILE))) return undefined;
  const written: PreparedHost & { lengths: number[] } = JSON.parse(
    fileSystem.readFileSync(getPath(PREPARED_FILE), "utf8"),
  );
  const streams = fileSystem.readFileSync(getPath(STREAMS_FILE), "latin1");
  const starts = written.lengths.map((_length, index) =>
    written.lengths.slice(0, index).reduce((sum, length) => sum + length, 0),
  );
  const getText = (index: number) =>
    written.lengths[index] === 0
      ? undefined
      : streams.slice(starts[index], starts[index] + written.lengths[index]);
  return {
    ...written,
    graph: { tables: written.graph.tables, stream: getText(0) ?? "", bytes: getText(1) },
    extensions: {
      tables: written.extensions.tables,
      stream: getText(2) ?? "",
      bytes: getText(3),
    },
  };
};

export const prepareRuntime = (directory: string) => {
  const prepared = readPreparedHost();
  if (prepared?.textsHash === getJsTlaTextsHash(readJsTlaTexts(directory))) {
    return readRuntime(prepared, recordNodeRealm(prepared.realmQuery));
  }
  const live = prepareDirectory(directory);
  return createJsTlaRuntime(live.parts, live.host, live.realm);
};

export const prepareDifferentialRuntime = (directory: string) => {
  const live = prepareDirectory(directory);
  const built = readPreparedHost();
  const difference = Object.entries(getPreparedHost(directory, live)).find(
    (entry) => JSON.stringify(entry[1]) !== JSON.stringify(built && Reflect.get(built, entry[0])),
  );
  if (difference !== undefined) {
    throw new TlaError(
      `the runtime that the build prepared differs in its ${difference[0]} from the one prepared at run time`,
    );
  }
  return createJsTlaRuntime(live.parts, live.host, live.realm);
};
