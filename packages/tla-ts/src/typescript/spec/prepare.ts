import type { Definition, Module } from "../../ast";
import { type ModelConfig, parseConfig } from "../../config";
import { createEnvironment } from "../../environment";
import { natives } from "../../js-tla-native";
import { TlaError } from "../../errors";
import { evaluateStartupDefinitions, getStartupValue } from "../../evaluate";
import type { OperatorLevels } from "../../levels";
import { tokenize } from "../../lexer";
import { parse } from "../../parser";
import { createCheckEnvironment } from "../../search";
import { getUnitTexts, type PreparedModule } from "../../tlc/order";
import {
  buildUniqueStringIndex,
  getPlainValues,
  getRankedStrings,
  getValueHash,
  getValueOrder,
  type Value,
} from "../../values";
import {
  createPackedFactsMap,
  getPackedPreparedFacts,
  noteLetOwners,
  packPreparedFacts,
  type LetOwners,
} from "../../dependencies";
import {
  convertStreamToBinary,
  encodeGraph,
  lazyValue,
  type EncodedGraph,
} from "../../graph-codec";
import { getPresent } from "../../get-present";
import { createModuleView, getReadNames, getViewTables } from "../../module-view";
import { getLetInstanceExpansion } from "../../instances";
import { getDeferredBodyCheck } from "../../lazy-body";
import {
  assembleRuntime,
  createLibrary,
  type JsTlaFiles,
  getDependencies,
  getJsTlaTextsHash,
  HOOKS,
  foldNames,
  type Library,
  readJsTlaFiles,
  readJsTlaTexts,
} from "./library";
import { CANONICAL_MODULE } from "./canonical";
import { NATIVE_MODULE } from "./native-module";
import { getBufferMemoryDefinitions } from "./buffer-memory";
import { STATE_MARK_DEFINITIONS } from "./state-marks";
import { UTIL_SLOT_DEFINITIONS } from "./util-slots";
import { getClockDefinitions } from "./clock";
import type { WebLibrary } from "./compile";
import { getCounterDefinitions } from "./counter";
import { getRandomDefinitions } from "./random";
import {
  getOwnGlobals,
  getRealmQuery,
  getRuntimeRealmKey,
  type HostGlobal,
  type HostRealm,
  hasHostTemporalZonedDateTime,
  isRejectedZone,
  isReferenceNode,
  REFERENCE_NODE,
  type RuntimeRealm,
} from "./realm";
import {
  getHostDefinitions,
  getHostRealmText,
  getLocalDefinitions,
  getMessageDefinitions,
  getRealmDefinitions,
  INTERPRETER,
  RUNTIME_DEFINITIONS,
} from "./runtime";
import { getHostCalendars, getHostDateFormat, getHostTimeZones } from "./host-intl-data";
import { registerHostIntlData } from "./host-intl-loader";
import {
  AGENT_CONFIG,
  CONFIG,
  createJsTlaRuntime,
  DecodedMap,
  getAgentSteps,
  getGlobalNames,
  getSchedulingReason,
  getScriptSteps,
  OOB_TEXT_PREFIX,
  PREPARED_FILE,
  readBuiltRuntime,
  readPrepared,
  readPreparedHost,
  REALM_FILE,
  recordNodeRealm,
  ROOT,
  SCRIPT_STEPS,
  STREAMS_FILE,
  type BuiltRuntime,
  type Gate,
  type JsTlaRuntime,
  type LibraryParts,
  type WrittenPreparedHost,
  type PreparedHost,
  type RuntimeParts,
} from "./prepare-fast";

registerHostIntlData({ getHostCalendars, getHostDateFormat, getHostTimeZones });

export {
  AGENT_CONFIG,
  CONFIG,
  getAgentSteps,
  getSchedulingReason,
  getScriptSteps,
  ROOT,
  SCRIPT_STEPS,
  type Gate,
  type JsTlaRuntime,
};

export interface JsTlaHost {
  files: JsTlaFiles;
  realm: HostRealm;
  prepared?: PreparedHost;
}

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

const WEB_PROGRAM = EMPTY_PROGRAM.replace(
  "EXTENDS ESRuntime",
  "EXTENDS ESRuntime, ESDom, ESWorker",
);

const REALM_ROOTS = ["InitialState", "Intrinsics", "RealmProperties", "IntrinsicIndex"];

const prepare = (name: string, text: string): PreparedModule => {
  const tokens = tokenize(text);
  return {
    name,
    text,
    tokens,
    module: parse(text, "tlc", tokens),
    levels: undefined,
    texts: getUnitTexts(tokens),
  };
};

const files = {
  readFile: undefined,
  writeFile: undefined,
  appendFile: undefined,
  makeDirectory: undefined,
};

const getOverrides = (library: Library, realm: RuntimeRealm) => {
  const base = getBaseOverrides(library, realm);
  const messages = [...base, ...getMessageDefinitions(library, base)];
  const clocked = [...messages, ...getClockDefinitions(library, messages)];
  const buffered = [
    ...clocked,
    ...getBufferMemoryDefinitions(library, clocked),
    ...STATE_MARK_DEFINITIONS,
    ...UTIL_SLOT_DEFINITIONS,
  ];
  const overrides = [...buffered, ...getRandomDefinitions(library, buffered)];
  return [...overrides, ...getCounterDefinitions(library, overrides)];
};

const getBaseOverrides = (library: Library, realm: RuntimeRealm) => [
  ...RUNTIME_DEFINITIONS,
  ...getHostDefinitions(library),
  ...getLocalDefinitions(library),
  ...getRealmDefinitions(library, realm),
  {
    name: "InitialObjects",
    arity: 0,
    text: "InitialObjects == HeapOf(IntrinsicObjects(0, 1))",
  },
  {
    name: "InitialState",
    arity: 0,
    text: (library.definitions.get("InitialState")?.text ?? "")
      .replace("HeapOf(IntrinsicObjects(0, 1))", "InitialObjects")
      .replace(
        "jobs |-> <<>>,",
        'jobs |-> <<>>, tasks |-> <<>>, required |-> <<>>, hostHandler |-> Empty, written |-> FALSE, writeMark |-> [objects |-> 0, environments |-> 0], hostImport |-> Empty, frame |-> <<>>, task |-> [kind |-> "main"], contextFrame |-> Undefined, time |-> [nodes |-> <<>>, bounds |-> [i \\in 0..0 |-> [j \\in 0..0 |-> [c |-> [neg |-> FALSE, mag |-> <<>>], ns |-> TRUE]]], last |-> 0, forced |-> Empty, taken |-> <<>>],',
      ),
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

const getModuleTexts = (library: Library, realm: RuntimeRealm) => [
  ...library.modules,
  ["ESRuntime", assembleRuntime(library, getOverrides(library, realm), INTERPRETER)] as const,
];

const createStartup = (
  config: ModelConfig,
  preparedModules: PreparedModule[],
  loadModule = (_name: string): string | undefined => undefined,
) =>
  createCheckEnvironment(config, { source: ROOT, loadModule, preparedModules, natives }, () => {})
    .specification;

const prepareModules = (
  texts: readonly (readonly [string, string])[],
  extended: readonly PreparedModule[] = [],
  program = EMPTY_PROGRAM,
  overrides = "",
): PreparedModule[] => {
  const modules = texts.map((entry) => prepare(entry[0], entry[1]));
  const config = parseConfig(`${CONFIG}\n${overrides}`);
  const levels = new Map<Module, (OperatorLevels | undefined)[]>();
  let warning: string | undefined;
  const loadModule = (name: string) => (name === "ProgramCode" ? program : undefined);
  createEnvironment(config, {
    source: ROOT,
    loadModule,
    preparedModules: [...extended, ...modules],
    natives,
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
  const started = createStartup(config, [...extended, ...accepted], loadModule);
  const environment = started.environment;
  evaluateStartupDefinitions(started.startupModules, environment);
  const strings = getRankedStrings();
  const getFacts = (definitions: readonly Definition[]) =>
    createPackedFactsMap(packPreparedFacts(definitions, environment, environment.facts.words));
  const letOwners: LetOwners = new WeakMap();
  for (const prepared of accepted) {
    for (const definition of prepared.module.definitions) noteLetOwners(definition, letOwners);
  }
  const ready = accepted.map((prepared) => {
    const isRuntime = prepared.name === "ESRuntime";
    const isOrdering = isRuntime || prepared.name === "ESDom";
    const valued = {
      ...prepared,
      texts: isOrdering
        ? { parsed: strings, strings: [], parsedIndex: buildUniqueStringIndex(strings) }
        : prepared.texts,
      values: new Map(
        prepared.module.definitions.flatMap((definition): [Definition, Value][] => {
          const value = getStartupValue(definition, environment);
          return value === undefined ? [] : [[definition, value]];
        }),
      ),
    };
    const valueOrder = getValueOrder(valued.values.values());
    const viewTables = isRuntime ? getViewTables(valued) : undefined;
    const definitions = viewTables
      ? createModuleView({ ...valued, viewTables })(
          valued.module.definitions.map((definition) => definition.name),
        ).module.definitions
      : valued.module.definitions;
    return {
      ...valued,
      valueOrder,
      facts: getFacts(definitions),
      letOwners,
      hasLetInstances: getLetInstanceExpansion(valued.module, () => []) !== undefined,
      hasRuntimeVariables: /\b(?:TLCGet|Trace|CounterExample)\b/.test(valued.text),
      viewTables,
    };
  });
  // The evaluators that V8 keeps for the shared syntax trees hold this environment, and with it these modules.
  for (const prepared of [...modules, ...accepted]) prepared.tokens = [];
  return ready;
};

export interface WebRuntime {
  library: WebLibrary;
  text: string;
  modules: PreparedModule[];
}

export interface WebSources {
  dom: string;
  worker: string;
  /** What the worker module puts in the place of the DOM module's operators, as lines of a TLC config file. */
  workerConfig: string;
}

export const prepareWeb = (given: WebSources, runtime: JsTlaRuntime): WebRuntime => {
  const sources = [given.dom, given.worker].map((source) =>
    source
      .replace("MODULE DOM ", "MODULE ESDom ")
      .replace("MODULE Worker ", "MODULE ESWorker ")
      .replace("EXTENDS JS\n", "EXTENDS ESRuntime\n")
      .replace("EXTENDS DOM\n", "EXTENDS ESDom\n"),
  );
  const [dom, worker] = sources.map(foldNames);
  const text = `${dom}\n${worker}`;
  return {
    library: {
      families: [...text.matchAll(/^(Web\w+)Builtin\(s, f, m,/gm)].map((match) => match[1]),
      internalKeys: [
        ...new Set(
          sources.flatMap((source) =>
            [...source.matchAll(/\bSV\("([^"]+)"\)/g)].map((match) => match[1]),
          ),
        ),
      ],
      config: given.workerConfig.trim().split("\n"),
    },
    text,
    modules: prepareModules(
      [
        ["ESDom", dom],
        ["ESWorker", worker],
      ],
      runtime.whole,
      WEB_PROGRAM,
      given.workerConfig,
    ).map((prepared) => ({ ...prepared, tokens: [] })),
  };
};

const REALM_CONFIG = `INIT Init
NEXT Next
CONSTANTS None = None Empty = Empty Absent = Absent
`;

const REALM_READERS = new Set(["ContextPropertyList", "RealmProperties", "InitialState"]);

const startRealm = (parts: RuntimeParts, realm: RuntimeRealm): RuntimeParts => {
  const extended = parts.modules.slice(0, -1);
  const built = parts.modules[parts.modules.length - 1];
  const definitions = built.module.definitions;
  const values = getPresent(built.values);
  const tables = getPresent(built.viewTables);
  const lines = built.text.split("\n");
  const getUnit = (definition: Definition) => tables.lineUnits[definition.location.line - 1];
  const getLines = (definition: Definition) => {
    const unit = getUnit(definition);
    return lines.slice(tables.unitStarts[unit], tables.unitStarts[unit + 1]);
  };
  const hostRealm = getPresent(definitions.find((definition) => definition.name === "HostRealm"));
  const readers = definitions.filter((definition) => REALM_READERS.has(definition.name));
  const isStoodIn = tables.isStoodIn.slice();
  for (const definition of readers) isStoodIn[getUnit(definition)] = 0;
  const cells = new Map(
    definitions
      .filter((definition) => values.has(definition) && !readers.includes(definition))
      .map((definition) => [definition, { get: () => getPresent(values.get(definition)) }]),
  );
  const text = getHostRealmText(realm);
  const program = prepare(
    "ProgramCode",
    `---- MODULE ProgramCode ----
EXTENDS ESRuntime
Program${text}
VARIABLE programDone
Init == programDone = TRUE
Next == UNCHANGED programDone
====
`,
  );
  const started = createStartup(parseConfig(REALM_CONFIG), [
    ...extended,
    createModuleView({
      ...built,
      values: new DecodedMap(cells),
      facts: undefined,
      letOwners: undefined,
      viewTables: { ...tables, isStoodIn },
    })(getReadNames([text, ...readers.flatMap(getLines)].join("\n"))),
    program,
  ]);
  const environment = started.environment;
  const setCell = (definition: Definition, evaluated: Definition) => {
    const value = getPresent(getStartupValue(evaluated, environment));
    cells.set(definition, { get: () => value });
  };
  const programRealm = program.module.definitions[0];
  cells.set(hostRealm, { get: () => getPresent(getStartupValue(programRealm, environment)) });
  const programRealmFirst = started.startupModules.toReversed();
  evaluateStartupDefinitions(programRealmFirst, environment);
  setCell(hostRealm, programRealm);
  for (const definition of readers) setCell(definition, definition);
  const lineCount = getLines(hostRealm).length;
  lines.splice(
    hostRealm.location.line - 1,
    lineCount,
    text.replaceAll("\n", "") + "\n".repeat(lineCount - 1),
  );
  return {
    ...parts,
    modules: [...extended, { ...built, text: lines.join("\n"), values: new DecodedMap(cells) }],
  };
};

const encodePreparedModules = (modules: readonly PreparedModule[]) => {
  const entries = modules.map((prepared) => [...(prepared.values ?? [])]);
  const rawValues = entries.flat().map((entry) => entry[1]);
  for (let index = 0; index < rawValues.length; index++) getValueHash(rawValues[index]);
  const plain = getPlainValues(rawValues);
  let position = 0;
  const graph = {
    modules: modules.map((prepared, index) => ({
      name: prepared.name,
      text: prepared.text,
      module: prepared.module,
      levels: prepared.levels?.map((levels) => lazyValue(levels)),
      texts: prepared.texts,
      values: new Map(entries[index].map((entry) => [entry[0], lazyValue(plain[position++])])),
      valueOrder: prepared.valueOrder,
      facts: getPackedPreparedFacts(prepared.facts),
      hasLetInstances: prepared.hasLetInstances,
      hasRuntimeVariables: prepared.hasRuntimeVariables,
      viewTables: prepared.viewTables,
    })),
  };
  return encodeGraph(graph, getDeferredBodyCheck(modules));
};

const getLibraryParts = (
  library: Library,
  realm: RuntimeRealm,
  runtime: PreparedModule,
): LibraryParts => {
  const overridden = new Set(getOverrides(library, realm).map((override) => override.name));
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

const prepareLibrary = (library: Library, realm: RuntimeRealm): RuntimeParts => {
  const modules = prepareModules(getModuleTexts(library, realm));
  let extensions: PreparedModule[] | undefined;
  return {
    modules,
    getExtensions: () =>
      (extensions ??= prepareModules(EXTENSION_TEXTS, modules, EXTENSIONS_PROGRAM)),
    ...getLibraryParts(library, realm, modules[modules.length - 1]),
  };
};

const prepareDirectory = (directory: string, globals: readonly HostGlobal[]) => {
  const innerFiles = readJsTlaFiles(directory);
  const library = createLibrary(innerFiles);
  const realmQuery = getRealmQuery(library);
  const realm = recordNodeRealm(realmQuery, globals);
  return { files: innerFiles, realmQuery, realm, parts: prepareLibrary(library, realm) };
};

const getPreparedHost = (
  directory: string,
  prepared: ReturnType<typeof prepareDirectory>,
): PreparedHost => {
  const parts = prepared.parts;
  const graph = encodePreparedModules(parts.modules);
  const records = new Map(
    prepared.realm.moduleGlobals.map((global) => [global.name, global.record]),
  );
  return {
    textsHash: getJsTlaTextsHash(readJsTlaTexts(directory)),
    realmKey: getRuntimeRealmKey(prepared.realm),
    nodeVersion: globalThis.process?.versions.node,
    moduleGlobalRecords: Object.fromEntries(
      prepared.realm.moduleGlobalNames.map((name) => [name, records.get(name) ?? null]),
    ),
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
  if (!isReferenceNode()) {
    throw new TlaError(
      `tla-ts can't record the host on Node ${globalThis.process?.versions.node ?? ""}; it needs Node ${REFERENCE_NODE}`,
    );
  }
  const prepared = prepareDirectory(directory, getOwnGlobals());
  return {
    files: prepared.files,
    realm: prepared.realm,
    prepared: getPreparedHost(directory, prepared),
  };
};

const startRuntime = (built: BuiltRuntime) =>
  createJsTlaRuntime(
    built.isRealmRecorded ? built.parts : startRealm(built.parts, built.realm),
    built.realm,
  );

export const prepareHostRuntime = (host: JsTlaHost) => {
  const realm = {
    ...host.realm,
    isRejectedZone: hasHostTemporalZonedDateTime(globalThis)
      ? (name: string) => isRejectedZone(globalThis, name)
      : undefined,
  };
  return host.prepared === undefined
    ? createJsTlaRuntime(prepareLibrary(createLibrary(host.files), realm), realm)
    : startRuntime({
        parts: readPrepared(host.prepared),
        realm,
        isRealmRecorded: host.prepared.realmKey === getRuntimeRealmKey(realm),
      });
};

const OOB_TEXT_MIN_LENGTH = 4096;

export const writePreparedHost = (directory: string, host: Required<JsTlaHost>) => {
  const prepared = host.prepared;
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  const pushChunk = (bytes: Uint8Array): WrittenPreparedHost["binaryLayout"][number] => {
    const start = cursor;
    chunks.push(bytes);
    cursor += bytes.byteLength;
    return [start, bytes.byteLength];
  };
  const pushAlignedBytes = (text: string | undefined) => {
    const bytes =
      text === undefined || text.length === 0 ? new Uint8Array(0) : Buffer.from(text, "base64");
    if ((cursor & 3) !== 0) {
      const pad = 4 - (cursor & 3);
      chunks.push(new Uint8Array(pad));
      cursor += pad;
    }
    return pushChunk(bytes);
  };
  const graphBinary = convertStreamToBinary(
    prepared.graph.stream,
    prepared.graph.tables[3],
    prepared.graph.tables[5],
  );
  const extBinary = convertStreamToBinary(
    prepared.extensions.stream,
    prepared.extensions.tables[3],
    prepared.extensions.tables[5],
  );
  const encodeInt32Chunk = (
    values: number[] | undefined,
  ): WrittenPreparedHost["binaryLayout"][number] => {
    if (values === undefined || values.length === 0) return [0, 0];
    if ((cursor & 3) !== 0) {
      const pad = 4 - (cursor & 3);
      chunks.push(new Uint8Array(pad));
      cursor += pad;
    }
    const array = Int32Array.from(values);
    return pushChunk(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  };
  const encodeFloat64Chunk = (
    values: readonly number[] | Float64Array,
  ): WrittenPreparedHost["binaryLayout"][number] => {
    if (values.length === 0) return [0, 0];
    if ((cursor & 7) !== 0) {
      const pad = 8 - (cursor & 7);
      chunks.push(new Uint8Array(pad));
      cursor += pad;
    }
    const array = values instanceof Float64Array ? values : Float64Array.from(values);
    return pushChunk(new Uint8Array(array.buffer, array.byteOffset, array.byteLength));
  };
  const graphStrings = prepared.graph.tables[0].slice();
  const textSlices: WrittenPreparedHost["textSlices"] = [];
  for (let index = 0; index < graphStrings.length; index++) {
    const value = graphStrings[index];
    if (value.length >= OOB_TEXT_MIN_LENGTH) {
      const [offset, length] = pushChunk(Buffer.from(value, "utf8"));
      const sliceIndex = textSlices.length;
      textSlices.push([index, offset, length]);
      graphStrings[index] = `${OOB_TEXT_PREFIX}${sliceIndex}`;
    }
  }
  const extDeferred = prepared.extensions.tables[4];
  const extTables: EncodedGraph["tables"] =
    extDeferred !== undefined
      ? [
          prepared.extensions.tables[0],
          prepared.extensions.tables[1],
          prepared.extensions.tables[2],
          [],
          extDeferred,
        ]
      : [
          prepared.extensions.tables[0],
          prepared.extensions.tables[1],
          prepared.extensions.tables[2],
        ];
  const binaryLayout: WrittenPreparedHost["binaryLayout"] = [
    pushChunk(graphBinary.bytes),
    pushAlignedBytes(prepared.graph.bytes),
    pushChunk(extBinary.bytes),
    pushAlignedBytes(prepared.extensions.bytes),
    encodeInt32Chunk(graphBinary.starts),
    encodeInt32Chunk(graphBinary.lazyStarts),
    encodeInt32Chunk(extBinary.starts),
    encodeInt32Chunk(extBinary.lazyStarts),
    encodeFloat64Chunk(prepared.graph.tables[2]),
    pushChunk(Buffer.from(JSON.stringify(extTables), "utf8")),
  ];
  const graphDeferred = prepared.graph.tables[4];
  const graphTables: EncodedGraph["tables"] =
    graphDeferred !== undefined
      ? [graphStrings, prepared.graph.tables[1], [], [], graphDeferred]
      : [graphStrings, prepared.graph.tables[1], []];
  fileSystem.writeFileSync(
    path.join(directory, PREPARED_FILE),
    JSON.stringify({
      ...prepared,
      graph: { tables: graphTables },
      extensions: { tables: [[], [], []] },
      binaryLayout,
      binaryStream: true,
      textSlices,
    } satisfies WrittenPreparedHost),
  );
  fileSystem.writeFileSync(path.join(directory, STREAMS_FILE), Buffer.concat(chunks, cursor));
  fileSystem.writeFileSync(path.join(directory, REALM_FILE), JSON.stringify(host.realm));
};

export const prepareRuntime = (
  directory: string,
  globals: readonly HostGlobal[] = getOwnGlobals(),
  built = readBuiltRuntime(directory, globals),
) => {
  if (built !== undefined) return startRuntime(built);
  const live = prepareDirectory(directory, globals);
  return createJsTlaRuntime(live.parts, live.realm);
};

export const prepareDifferentialRuntime = (directory: string) => {
  const live = prepareDirectory(directory, getOwnGlobals());
  const built = readPreparedHost(true)?.prepared;
  const difference = Object.entries(getPreparedHost(directory, live)).find(
    (entry) => JSON.stringify(entry[1]) !== JSON.stringify(built && Reflect.get(built, entry[0])),
  );
  if (difference !== undefined) {
    throw new TlaError(
      `the runtime that the build prepared differs in its ${difference[0]} from the one prepared at run time`,
    );
  }
  return createJsTlaRuntime(live.parts, live.realm);
};
