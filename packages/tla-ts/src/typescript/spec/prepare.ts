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
import { getPlainValues, getRankedStrings, readPlainValues, type Value } from "../../values";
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
  HOOKS,
  type Library,
  readJsTlaFiles,
} from "./library";
import { CANONICAL_MODULE } from "./canonical";
import { NATIVE_MODULE } from "./native-module";
import { type HostRealm, recordHostRealm } from "./realm";
import type { JsTlaSpec } from "./compile";
import {
  getHostDefinitions,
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
  triggers: ReadonlySet<string>;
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
  realm: HostRealm;
  getExtension: (name: string) => PreparedModule | undefined;
}

export interface JsTlaHost {
  files: JsTlaFiles;
  realm: HostRealm;
  graph?: EncodedGraph;
  extensions?: EncodedGraph;
}

// TLC compares a record's fields in the rank of their names, so RootOrder ranks type first.
export const ROOT = `---- MODULE Program ----
EXTENDS Naturals, Integers, Sequences, FiniteSets, TLC, ESBigNat, ESNumber, ESRuntime, ProgramCode
RootOrder(r) == r.c.type = "throw"
====
`;

export const SCRIPT_STEPS = `VARIABLE programDone
Init ==
  LET r == ApplyTo(RunProgram, InitialState) IN
  /\\ IF r.c.type = "throw" THEN PrintT(ApplyTo(DescribeResult, r)) /\\ Assert(FALSE, "the script threw an exception") ELSE TRUE
  /\\ programDone = TRUE
Next == UNCHANGED programDone`;

export const CONFIG = `INIT Init
NEXT Next
CONSTANTS None = None Empty = Empty Absent = Absent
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

const REALM_ROOTS = ["InitialState", "Intrinsics", "RealmProperties", "IntrinsicIndex"];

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

const getOverrides = (library: Library, realm: HostRealm) => {
  const overrides = getBaseOverrides(library, realm);
  return [...overrides, ...getMessageDefinitions(library, overrides, realm)];
};

const getBaseOverrides = (library: Library, realm: HostRealm) => [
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
        'jobs |-> <<>>, tasks |-> <<>>, required |-> <<>>, hostHandler |-> Empty, written |-> FALSE, writeMark |-> [objects |-> 0, environments |-> 0], hostImport |-> Empty, frame |-> <<>>, task |-> [kind |-> "main"],',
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

const getModuleTexts = (library: Library, realm: HostRealm) => [
  ...library.modules,
  ["ESRuntime", assembleRuntime(library, getOverrides(library, realm), INTERPRETER)] as const,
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
    const definitions = isRuntime
      ? createModuleView(valued)(valued.module.definitions.map((definition) => definition.name))
          .module.definitions
      : valued.module.definitions;
    return {
      ...valued,
      facts: getFacts(definitions),
      letOwners,
      hasLetInstances: getLetInstanceExpansion(valued.module, () => []) !== undefined,
      viewTables: isRuntime ? getViewTables(valued) : undefined,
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

interface PreparedGraph<Plain = Value> {
  modules: (Omit<PreparedModule, "tokens" | "values" | "letOwners"> & {
    values: Map<Definition, Plain>;
  })[];
}

const encodePreparedModules = (modules: readonly PreparedModule[]) => {
  const entries = modules.map((prepared) => [...(prepared.values ?? [])]);
  const plain = getPlainValues(entries.flat().map((entry) => entry[1]));
  let position = 0;
  const graph: PreparedGraph<unknown> = {
    modules: modules.map((prepared, index) => ({
      name: prepared.name,
      text: prepared.text,
      module: prepared.module,
      levels: prepared.levels,
      texts: prepared.texts,
      values: new Map(entries[index].map((entry) => [entry[0], plain[position++]])),
      facts: prepared.facts,
      hasLetInstances: prepared.hasLetInstances,
      viewTables: prepared.viewTables,
    })),
  };
  const definitions = new Set<object>(modules.flatMap((prepared) => prepared.module.definitions));
  return encodeGraph(graph, (holder, key) => key === "body" && definitions.has(holder));
};

const getGraphs = (library: Library, realm: HostRealm) => {
  const runtime = prepareModules(getModuleTexts(library, realm));
  return {
    runtime: encodePreparedModules(runtime),
    extensions: encodePreparedModules(prepareModules(EXTENSION_TEXTS, runtime, EXTENSIONS_PROGRAM)),
  };
};

// The Node whose realm a recorded host holds, the project's reference, which .node-version pins.
const REFERENCE_NODE = "26";

// Bun gives itself Node's version but has its own globals, so only Node records a realm.
const recordNodeRealm = (library: Library) => {
  const bun = globalThis.process?.versions.bun;
  if (bun !== undefined) throw new TlaError(`tla-ts can't record the host on Bun ${bun}`);
  return recordHostRealm(library);
};

const recordReferenceRealm = (library: Library) => {
  const version = globalThis.process?.versions.node ?? "";
  if (version.split(".")[0] !== REFERENCE_NODE) {
    throw new TlaError(
      `tla-ts can't record the host on Node ${version}; it needs Node ${REFERENCE_NODE}`,
    );
  }
  return recordNodeRealm(library);
};

export const getRuntimeGraphs = (directory: string) => {
  const library = createLibrary(readJsTlaFiles(directory));
  return getGraphs(library, recordReferenceRealm(library));
};

export const recordJsTlaHost = (directory: string): JsTlaHost => {
  const innerFiles = readJsTlaFiles(directory);
  const library = createLibrary(innerFiles);
  const realm = recordReferenceRealm(library);
  const graphs = getGraphs(library, realm);
  return { files: innerFiles, realm, graph: graphs.runtime, extensions: graphs.extensions };
};

const RUNTIME_TABLES = '"tla-ts:js-tla-tables"';
const RUNTIME_STREAM = "tla-ts:js-tla-stream";
const EXTENSIONS_TABLES = '"tla-ts:js-tla-extensions-tables"';
const EXTENSIONS_STREAM = "tla-ts:js-tla-extensions-stream";

const isGraphTables = (tables: unknown): tables is EncodedGraph["tables"] => Array.isArray(tables);

const isPreparedGraph = (graph: unknown): graph is PreparedGraph =>
  typeof graph === "object" && graph !== null && "modules" in graph && Array.isArray(graph.modules);

const readBundledGraph = (text: string, stream: string): EncodedGraph | undefined => {
  const tables: unknown = JSON.parse(text);
  return isGraphTables(tables) ? { tables, stream } : undefined;
};

const readPreparedModules = (
  texts: readonly string[],
  encoded: EncodedGraph | undefined,
): PreparedModule[] | undefined => {
  if (encoded === undefined) return undefined;
  const graph = decodeGraph(encoded);
  if (!isPreparedGraph(graph)) throw new TlaGraphError("A bundled graph holds no modules");
  if (
    graph.modules.length !== texts.length ||
    graph.modules.some((prepared, index) => prepared.text !== texts[index])
  ) {
    return undefined;
  }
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
  const entries = graph.modules.map((prepared) => [...prepared.values]);
  const values = readPlainValues(entries.flat().map((entry) => entry[1]));
  let position = 0;
  return graph.modules.map((prepared, index) => ({
    ...prepared,
    letOwners,
    tokens: prepared.viewTables === undefined ? tokenize(prepared.text) : [],
    values: new Map(entries[index].map((entry) => [entry[0], values[position++]])),
  }));
};

const prepareLibraryRuntime = (
  library: Library,
  hostRealm: HostRealm,
  graph: EncodedGraph | undefined,
  extensionsGraph: EncodedGraph | undefined,
): JsTlaRuntime => {
  const texts = getModuleTexts(library, hostRealm);
  const modules =
    readPreparedModules(
      texts.map((entry) => entry[1]),
      graph,
    ) ?? prepareModules(texts);
  let extensions: ReadonlyMap<string, PreparedModule> | undefined;
  const getExtensions = () => {
    extensions ??= new Map(
      (
        readPreparedModules(
          EXTENSION_TEXTS.map((entry) => entry[1]),
          extensionsGraph,
        ) ?? prepareModules(EXTENSION_TEXTS, modules, EXTENSIONS_PROGRAM)
      ).map((extension) => [extension.name, extension]),
    );
    return extensions;
  };
  const runtime = modules[modules.length - 1];
  const overridden = new Set(getOverrides(library, hostRealm).map((override) => override.name));
  const getView = createModuleView(runtime);
  const realm = new Set(
    getView(REALM_ROOTS).module.definitions.map((definition) => definition.name),
  );
  const stubs = [...library.definitions.values()].filter(
    (definition) =>
      library.triggers.has(definition.group) &&
      definition.isStateful &&
      !/^(?:Is|Has)[A-Z]/.test(definition.name) &&
      !realm.has(definition.name),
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
    modules: modules.slice(0, -1),
    getView,
    names: new Set(
      modules.flatMap((prepared) =>
        [
          ...prepared.module.constants,
          ...prepared.module.variables,
          ...prepared.module.definitions,
        ].map((declared) => declared.name),
      ),
    ),
    families: library.families,
    internalKeys: library.internalKeys,
    resumableSteps: new Set(
      [...(library.definitions.get("ResumeFrame")?.text ?? "").matchAll(/frame\.step = "(\w+)"/g)]
        .map((match) => match[1])
        .filter((name) => !overridden.has(name)),
    ),
    gates: [...library.triggers].map((entry) => ({
      group: entry[0],
      triggers: entry[1],
      stubs: stubs
        .filter((stub) => stub.group === entry[0])
        .map((stub) => ({ name: stub.name, arity: stub.arity })),
      reached: getReachedStubs(entry[0]),
    })),
    realm: hostRealm,
    getExtension: (name) => getExtensions().get(name),
  };
};

export const prepareHostRuntime = (host: JsTlaHost) =>
  prepareLibraryRuntime(createLibrary(host.files), host.realm, host.graph, host.extensions);

export const prepareRuntime = (directory: string) => {
  const library = createLibrary(readJsTlaFiles(directory));
  return prepareLibraryRuntime(
    library,
    recordNodeRealm(library),
    readBundledGraph(RUNTIME_TABLES, RUNTIME_STREAM),
    readBundledGraph(EXTENSIONS_TABLES, EXTENSIONS_STREAM),
  );
};
