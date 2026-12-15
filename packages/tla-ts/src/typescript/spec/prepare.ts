import type { Definition, Module } from "../../ast";
import { parseConfig } from "../../config";
import { createEnvironment } from "../../environment";
import { natives } from "../../js-tla-native";
import { TlaGraphError, TlaError } from "../../errors";
import { evaluateStartupDefinitions, getStartupValue } from "../../evaluate";
import type { OperatorLevels } from "../../levels";
import { tokenize } from "../../lexer";
import { parse } from "../../parser";
import { createCheckEnvironment } from "../../search";
import { getParsedTexts, type PreparedModule } from "../../tlc/order";
import { getPlainValues, getRankedStrings, PLAIN_VALUE_REVIVER, type Value } from "../../values";
import {
  getPreparedFacts,
  noteLetOwners,
  type LetOwners,
  type PreparedFacts,
} from "../../dependencies";
import {
  decodeGraph,
  encodeGraph,
  lazyValue,
  type EncodedGraph,
  type LazyBox,
  type LazyCell,
} from "../../graph-codec";
import { createModuleView, getViewTables } from "../../module-view";
import { getLetInstanceExpansion } from "../../instances";
import {
  assembleRuntime,
  createLibrary,
  foldNames,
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
import { CLOCK_STOP, getClockDefinitions, getClockRuns } from "./clock";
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
  note?: string;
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
EXTENDS Naturals, Integers, Sequences, FiniteSets, TLC, ESBigNat, ESNumber, ESRuntime, ProgramCode
RootOrder(r) == r.c.type = "throw"
====
`;

export const getScriptSteps = (ended: string) => `VARIABLE programDone
${getClockRuns("ApplyTo(RunProgram, t)")}
Init ==
  /\\ \\A r \\in ClockRuns(<<>>, InitialState) :
       IF r.c.type = "throw" THEN ClockTrace(r.s) /\\ PrintT(ApplyTo(DescribeResult, r)) /\\ Assert(FALSE, "the script threw an exception") ELSE ${ended}
  /\\ programDone = TRUE
Next == UNCHANGED programDone`;

export const SCRIPT_STEPS = getScriptSteps("TRUE");

interface AgentCheck {
  kind: "check";
  ended: string;
}

interface AgentSearch {
  kind: "search";
  sought: string;
}

type AgentStepsOptions = AgentCheck | AgentSearch;

const AGENT_STOPS = {
  thrown: String.raw`Assert(FALSE, "tla-ts can't tell what the host does with an exception that one of test262's agents throws")`,
  queued: String.raw`Assert(FALSE, "tla-ts can't run the jobs, tasks and asynchronous waits of test262's agents")`,
  hosted: String.raw`Assert(FALSE, "tla-ts can't suspend test262's agent in a call that the host makes")`,
  shared: String.raw`Assert(FALSE, "tla-ts can't run asynchronous waits on memory that test262's agents share")`,
};

export const getAgentSteps = (options: AgentStepsOptions) =>
  foldNames(String.raw`VARIABLES agents, memory
AgentVars == <<agents, memory>>
${getClockRuns("ApplyTo(RunProgram, t)")}
AgentLimit == 2
AgentFrames(frames) ==
  LET kept == SelectSeq(frames, LAMBDA frame : frame.step # "LoopRunThen")
  IN [i \in DOMAIN kept |-> IF kept[i].step = "LoopFromThen" THEN [kept[i] EXCEPT !.args[2] = 0] ELSE kept[i]]
AgentIsShared(w) == "agent" \in DOMAIN w \/ "block" \in DOMAIN w.buffer
AgentWith(s) == [s EXCEPT !.blocks = memory.blocks, !.waiters = @ \o memory.waiters]
AgentEnter(i, c) == AgentWith([EnterRealm(agents[i].heap, c.value.realmId) EXCEPT !.callers = c.value.callers])
AgentStart(i) == AgentWith([EnterRealm(agents[i].heap, agents[i].realm) EXCEPT !.callers = Null])
AgentHeap(s) == [EnterRealm(s, 1) EXCEPT !.callers = Null, !.blocks = <<>>, !.waiters = SelectSeq(@, LAMBDA w : ~AgentIsShared(w))]
AgentSave(i, s, ags) ==
  [agents |-> [ags EXCEPT ![i].heap = AgentHeap(s)],
   memory |-> [blocks |-> s.blocks, waiters |-> SelectSeq(s.waiters, AgentIsShared)]]
AgentMainEnd(r) ==
  ${
    options.kind === "search"
      ? String.raw`IF r.c.type \notin {"normal", "throw"} THEN Assert(FALSE, "the script ended in an abrupt completion that isn't a throw")
  ELSE [kind |-> IF ${options.sought} THEN "sought" ELSE "ended"]`
      : String.raw`IF r.c.type = "throw" THEN ClockTrace(r.s) /\ PrintT(ApplyTo(DescribeResult, r)) /\ Assert(FALSE, "the script threw an exception")
  ELSE IF r.c.type # "normal" THEN Assert(FALSE, "the script ended in an abrupt completion that isn't a throw")
  ELSE IF ${options.ended} THEN [kind |-> "ended"] ELSE Assert(FALSE, "the script didn't end")`
  }
AgentSettle(i, r, ags) ==
  LET state == IF IsSuspended(r) THEN [kind |-> "suspended", c |-> [r.c EXCEPT !.frames = AgentFrames(@)]]
               ELSE IF i = 1 THEN AgentMainEnd(r)
               ELSE IF r.c.type # "normal" THEN ${AGENT_STOPS.thrown}
               ELSE [kind |-> "idle"]
  IN IF \E w \in Range(r.s.waiters) : "agent" \notin DOMAIN w /\ "block" \in DOMAIN w.buffer THEN ${AGENT_STOPS.shared}
     ELSE IF i > 1 /\ (r.s.jobs # <<>> \/ r.s.tasks # <<>> \/ \E w \in Range(r.s.waiters) : ~AgentIsShared(w))
     THEN ${AGENT_STOPS.queued}
     ELSE AgentSave(i, r.s, [ags EXCEPT ![i].state = state])
AgentContinue(i, ags, c, r) ==
  IF IsSuspended(r) THEN ${AGENT_STOPS.hosted} ELSE AgentSettle(i, AgentResumeFrames(c.frames, r), ags)
AgentWoken(s) ==
  LET lists == {s.tasks[k].waiters : k \in {j \in DOMAIN s.tasks : s.tasks[j].kind = "waiters"}}
  IN {w.agent : w \in {x \in UNION {Range(list) : list \in lists} : "agent" \in DOMAIN x}}
AgentUnwoken(s) ==
  LET kept == [k \in DOMAIN s.tasks |-> IF s.tasks[k].kind = "waiters"
                                         THEN [s.tasks[k] EXCEPT !.waiters = SelectSeq(@, LAMBDA w : "agent" \notin DOMAIN w)]
                                         ELSE s.tasks[k]]
  IN [s EXCEPT !.tasks = SelectSeq(kept, LAMBDA task : task.kind # "waiters" \/ task.waiters # <<>>)]
AgentAtomics(i, c, r) ==
  IF ~IsAbrupt(r) /\ Val(r).type = "agentBlocked"
  THEN AgentSave(i, [r.s EXCEPT !.waiters = Append(@, [buffer |-> IF "block" \in DOMAIN Val(r).buffer THEN Val(r).buffer
                                                                ELSE [agent |-> i, local |-> Val(r).buffer],
                                                       byteIndex |-> Val(r).byteIndex, capability |-> Empty,
                                                       deadline |-> Empty, agent |-> i])],
                 [agents EXCEPT ![i].state = [kind |-> "blocked", c |-> c, canTimeOut |-> Val(r).canTimeOut]])
  ELSE LET woken == AgentWoken(r.s)
       IN AgentContinue(i, [j \in DOMAIN agents |-> IF j \in woken THEN [agents[j] EXCEPT !.state = [kind |-> "ready", c |-> @.c, value |-> SV("ok")]]
                                                    ELSE agents[j]],
                        c, [r EXCEPT !.s = AgentUnwoken(@)])
AgentShare(s, b) ==
  IF "owner" \in DOMAIN O(s, b).slots THEN s
  ELSE [SetO(s, b, [O(s, b) EXCEPT !.slots = [@ EXCEPT !.data = ZeroBlock(0)] @@ [owner |-> Len(s.blocks) + 1]])
        EXCEPT !.blocks = Append(@, O(s, b).slots.data)]
RECURSIVE AgentDeliver(_, _, _, _)
AgentDeliver(ags, j, slots, id) ==
  IF j > Len(ags) THEN ags
  ELSE LET t == EnterRealm(ags[j].heap, ags[j].realm)
           copy == Alloc(t, MakeObject(Intrinsic(t, "SharedArrayBufferPrototype"), "arrayBuffer", slots))
       IN AgentDeliver([ags EXCEPT ![j].heap = AgentHeap(copy.s), ![j].inbox = Append(@, [buffer |-> copy.v, id |-> id])], j + 1, slots, id)
AgentPerform(i, c) ==
  LET s == AgentEnter(i, c)
      m == c.value.method
      a1 == Arg(c.value.args, 1)
      a2 == Arg(c.value.args, 2)
      reporters == {j \in DOMAIN agents : agents[j].reports # <<>>}
  IN CASE m = "atomics" -> AgentAtomics(i, c, AtomicsOperation(s, a1, a2))
       [] m = "agentGetReport" /\ reporters = {} -> AgentContinue(i, agents, c, Ok(s, Null))
       [] m = "agentGetReport" /\ reporters # {} ->
            LET j == CHOOSE j \in reporters : \A k \in reporters : j <= k
            IN AgentContinue(i, [agents EXCEPT ![j].reports = Tail(@)], c, Ok(s, Head(agents[j].reports)))
       [] m \in {"agentSleep", "agentLeaving"} -> AgentContinue(i, agents, c, Ok(s, Undefined))
       [] m = "agentReceiveBroadcast" -> AgentContinue(i, [agents EXCEPT ![i].callback = a1], c, Ok(s, Undefined))
       [] m = "agentReport" ->
            LET r == Call(s, Intrinsic(s, "String"), Undefined, <<a1>>)
            IN IF IsAbrupt(r) THEN AgentContinue(i, agents, c, r)
               ELSE AgentContinue(i, [agents EXCEPT ![i].reports = Append(@, Val(r))], c, Ok(r.s, Undefined))
       [] m = "agentStart" ->
            IF ~IsString(a1) THEN Assert(FALSE, "tla-ts can't start one of test262's agents from a value that isn't a string")
            ELSE IF Len(agents) = AgentLimit THEN Assert(FALSE, "tla-ts can't yet explore the orders of more than one of test262's agents")
            ELSE LET r == CreateAgentRealm(InitialState @@ [agentsStarted |-> TRUE, blocks |-> <<>>])
                 IN AgentContinue(i, Append(agents, [state |-> [kind |-> "script", source |-> a1.value], heap |-> AgentHeap(r.s),
                                                     realm |-> Val(r), callback |-> Undefined, inbox |-> <<>>, reports |-> <<>>]),
                                  c, Ok([s EXCEPT !.agentsStarted = TRUE], Undefined))
       [] m = "agentBroadcast" ->
            IF ~IsObject(a1) \/ O(s, a1).class # "arrayBuffer" \/ ~O(s, a1).slots.shared \/ IsObject(a2)
            THEN Assert(FALSE, "tla-ts can't broadcast to test262's agents other than a SharedArrayBuffer and a primitive")
            ELSE IF \E w \in Range(s.waiters) : w.buffer = a1 THEN ${AGENT_STOPS.shared}
            ELSE LET t == AgentShare(s, a1)
                 IN AgentSave(i, t, [AgentDeliver(agents, 2, O(t, a1).slots, a2)
                                     EXCEPT ![i].state = [kind |-> "broadcast", c |-> c]])
       [] m = "agentMonotonicNow" -> ${CLOCK_STOP}
AgentGo(next) == agents' = next.agents /\ memory' = next.memory
AgentStep(i) ==
  /\ i \in DOMAIN agents
  /\ LET a == agents[i]
         state == a.state
     IN CASE state.kind = "suspended" -> AgentGo(AgentPerform(i, state.c))
          [] state.kind = "ready" -> AgentGo(AgentContinue(i, agents, state.c, Ok(AgentEnter(i, state.c), state.value)))
          [] state.kind = "broadcast" ->
               /\ \A j \in DOMAIN agents : agents[j].inbox = <<>>
               /\ AgentGo(AgentContinue(i, agents, state.c, Ok(AgentEnter(i, state.c), Undefined)))
          [] state.kind = "blocked" ->
               LET s == [AgentEnter(i, state.c) EXCEPT !.waiters = SelectSeq(@, LAMBDA w : "agent" \notin DOMAIN w \/ w.agent # i)]
               IN state.canTimeOut /\ AgentGo(AgentContinue(i, agents, state.c, Ok(s, SV("timed-out"))))
          [] state.kind = "script" -> AgentGo(AgentSettle(i, AgentScript(AgentStart(i), state.source), agents))
          [] state.kind = "idle" ->
               /\ a.inbox # <<>>
               /\ AgentGo(AgentSettle(i, AgentCallArgumentsAt(<<0, 0>>, a.callback, Undefined,
                                                              Ok(AgentStart(i), <<Head(a.inbox).buffer, Head(a.inbox).id>>)),
                                      [agents EXCEPT ![i].inbox = Tail(@)]))
          [] OTHER -> FALSE
AgentLive == agents[1].state.kind \in {"suspended", "ready", "broadcast", "blocked"}
Init ==
  \E r \in ClockRuns(<<>>, InitialState @@ [agentsStarted |-> FALSE, blocks |-> <<>>]) :
    LET next == AgentSettle(1, r, <<[state |-> Empty, heap |-> Empty, realm |-> 1, callback |-> Undefined, inbox |-> <<>>, reports |-> <<>>]>>)
    IN agents = next.agents /\ memory = next.memory
AgentCanStep(a) ==
  \/ a.state.kind \in {"suspended", "ready", "script"}
  \/ a.state.kind = "broadcast" /\ \A j \in DOMAIN agents : agents[j].inbox = <<>>
  \/ a.state.kind = "blocked" /\ a.state.canTimeOut
  \/ a.state.kind = "idle" /\ a.inbox # <<>>
Next ==
  \/ AgentLive /\ \E i \in DOMAIN agents : AgentStep(i)
  \/ (~AgentLive \/ \A i \in DOMAIN agents : ~AgentCanStep(agents[i])) /\ UNCHANGED AgentVars
AgentSpec == Init /\ [][Next]_AgentVars /\ \A i \in 1..AgentLimit : WF_AgentVars(AgentLive /\ AgentStep(i))
AgentEnds == ${options.kind === "search" ? `[](agents[1].state.kind # "sought")` : `<>(agents[1].state.kind = "ended")`}`);

export const getSchedulingReason = (
  status: string,
  message: string | undefined,
  prints: readonly string[],
) => {
  const fields = /^\[\s*name \|->\s*<<([^>]*)>>,\s*message \|->\s*<<([^>]*)>>/.exec(
    prints.at(-1) ?? "",
  );
  const getText = (units = "") => String.fromCharCode(...(units.match(/\d+/g) ?? []).map(Number));
  const outcome =
    status === "liveness-violation"
      ? "the main agent ends"
      : message?.includes("the script threw an exception") === true
        ? `the test throws ${getText(fields?.[2]) || getText(fields?.[1])}`
        : `the test fails with "${message ?? status}"`;
  return `tla-ts can't tell whether ${outcome}, which the host's scheduling decides`;
};

export const CONFIG = `INIT Init
NEXT Next
CONSTANTS None = None Empty = Empty Absent = Absent
${[...HOOKS.keys()].map((hook) => `CONSTANT ${hook} <- Program${hook}`).join("\n")}
`;

export const AGENT_CONFIG = CONFIG.replace(
  "INIT Init\nNEXT Next",
  [
    "SPECIFICATION AgentSpec",
    "PROPERTY AgentEnds",
    "CONSTANT HostAgentSuspend <- AgentSuspend",
    "CONSTANT AtomicsBuiltin <- AgentAtomicsBuiltin",
    "CONSTANT BlockWaiter <- AgentBlockWaiter",
    "CONSTANT WaiterBuffer <- AgentWaiterBuffer",
    "CONSTANT BufferBlock <- AgentBlock",
    "CONSTANT SetBufferBlock <- AgentSetBlock",
  ].join("\n"),
);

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
    module: parse(text, "tlc", tokens),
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

const getOverrides = (library: Library, realm: RuntimeRealm) => {
  const base = getBaseOverrides(library, realm);
  const messages = [...base, ...getMessageDefinitions(library, base, realm)];
  const overrides = [...messages, ...getClockDefinitions(library, messages)];
  return [...overrides, ...getRandomDefinitions(library, overrides)];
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
        'jobs |-> <<>>, tasks |-> <<>>, required |-> <<>>, hostHandler |-> Empty, written |-> FALSE, writeMark |-> [objects |-> 0, environments |-> 0], hostImport |-> Empty, frame |-> <<>>, task |-> [kind |-> "main"], time |-> [nodes |-> <<>>, bounds |-> [i \\in 0..0 |-> [j \\in 0..0 |-> [c |-> [neg |-> FALSE, mag |-> <<>>], ns |-> TRUE]]], last |-> 0, forced |-> Empty, taken |-> <<>>],',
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
  const started = createCheckEnvironment(
    config,
    {
      source: ROOT,
      loadModule: (name) => (name === "ProgramCode" ? program : undefined),
      preparedModules: [...extended, ...accepted],
      natives,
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
      hasRuntimeVariables: /\b(?:TLCGet|Trace|CounterExample)\b/.test(valued.text),
      viewTables: isRuntime ? getViewTables(valued) : undefined,
    };
  });
};

interface PreparedGraph<Plain = Value> {
  modules: (Omit<PreparedModule, "tokens" | "levels" | "values" | "facts" | "letOwners"> & {
    levels:
      | (LazyBox<OperatorLevels | undefined> | LazyCell<OperatorLevels | undefined>)[]
      | undefined;
    values: Map<Definition, LazyBox<Plain> | LazyCell<Plain>>;
    facts: Map<string, LazyBox<PreparedFacts> | LazyCell<PreparedFacts>> | undefined;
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
      levels: prepared.levels?.map((levels) => lazyValue(levels)),
      texts: prepared.texts,
      values: new Map(entries[index].map((entry) => [entry[0], lazyValue(plain[position++])])),
      facts:
        prepared.facts === undefined
          ? undefined
          : new Map([...prepared.facts].map(([name, facts]) => [name, lazyValue(facts)])),
      hasLetInstances: prepared.hasLetInstances,
      hasRuntimeVariables: prepared.hasRuntimeVariables,
      viewTables: prepared.viewTables,
    })),
  };
  const definitions = new Set<object>(modules.flatMap((prepared) => prepared.module.definitions));
  return encodeGraph(graph, (holder, key) => key === "body" && definitions.has(holder));
};

class DecodedFacts extends Map<string, PreparedFacts> {
  readonly #holders: ReadonlyMap<string, LazyCell<PreparedFacts>>;

  constructor(holders: ReadonlyMap<string, LazyCell<PreparedFacts>>) {
    super();
    this.#holders = holders;
  }

  override get size() {
    return this.#holders.size;
  }

  override has(name: string) {
    return this.#holders.has(name);
  }

  override get(name: string) {
    return this.#holders.get(name)?.get();
  }

  #getAll() {
    const all = new Map<string, PreparedFacts>();
    for (const [name, holder] of this.#holders) all.set(name, holder.get());
    return all;
  }

  override forEach(
    callback: (value: PreparedFacts, key: string, map: Map<string, PreparedFacts>) => void,
  ) {
    for (const [name, facts] of this.#getAll()) callback(facts, name, this);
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

class DecodedValues extends Map<Definition, Value> {
  readonly #holders: ReadonlyMap<Definition, LazyCell<Value>>;

  constructor(holders: ReadonlyMap<Definition, LazyCell<Value>>) {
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
    return this.#holders.get(definition)?.get();
  }

  #getAll() {
    const all = new Map<Definition, Value>();
    for (const [definition, holder] of this.#holders) all.set(definition, holder.get());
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

const OOB_TEXT_PREFIX = "\u0000OOB:";

const createLazyLevels = (
  cells: readonly LazyCell<OperatorLevels | undefined>[],
): (OperatorLevels | undefined)[] =>
  new Proxy(cells as unknown as (OperatorLevels | undefined)[], {
    get(target, property, receiver) {
      if (typeof property === "string") {
        const index = Number(property);
        if (Number.isInteger(index) && index >= 0 && index < target.length) {
          return (target[index] as unknown as LazyCell<OperatorLevels | undefined>).get();
        }
      }
      return Reflect.get(target, property, receiver);
    },
  });

const readPreparedModules = (
  encoded: EncodedGraph,
  oobTexts?: readonly (() => string)[],
): PreparedModule[] => {
  const letOwners: LetOwners = new WeakMap();
  const deferredObjects = new Set<object>();
  const graph = decodeGraph(encoded, PLAIN_VALUE_REVIVER, {
    onDeferred: (object, key) => {
      if (key === "body") noteLetOwners(object as Definition, letOwners);
    },
    deferredObjects,
  });
  if (!isPreparedGraph(graph)) throw new TlaGraphError("A bundled graph holds no modules");
  for (const prepared of graph.modules) {
    for (const definition of prepared.module.definitions) {
      if (!deferredObjects.has(definition)) noteLetOwners(definition, letOwners);
    }
  }
  return graph.modules.map((prepared) => {
    const holders = prepared.levels as LazyCell<OperatorLevels | undefined>[] | undefined;
    const levels = holders && createLazyLevels(holders);
    const values = new DecodedValues(prepared.values as ReadonlyMap<Definition, LazyCell<Value>>);
    const facts =
      prepared.facts === undefined
        ? undefined
        : new DecodedFacts(prepared.facts as ReadonlyMap<string, LazyCell<PreparedFacts>>);
    const module: PreparedModule = { ...prepared, letOwners, tokens: [], levels, values, facts };
    if (oobTexts !== undefined && prepared.text.startsWith(OOB_TEXT_PREFIX)) {
      const sliceIndex = Number(prepared.text.slice(OOB_TEXT_PREFIX.length));
      const readText = oobTexts[sliceIndex];
      let cachedText: string | undefined;
      Object.defineProperty(module, "text", {
        enumerable: true,
        configurable: true,
        get: () => (cachedText ??= readText()),
      });
    }
    return module;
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

const readPrepared = (
  prepared: PreparedHost,
  oobTexts?: readonly (() => string)[],
): RuntimeParts => ({
  modules: readPreparedModules(prepared.graph, oobTexts),
  getExtensions: () => readPreparedModules(prepared.extensions),
  families: prepared.families,
  gates: prepared.gates,
  internalKeys: prepared.internalKeys,
  resumableSteps: prepared.resumableSteps,
  globals: getGlobalNames(prepared.realmQuery.properties),
});

const createJsTlaRuntime = (parts: RuntimeParts, realm: HostRealm): JsTlaRuntime => {
  let extensions: ReadonlyMap<string, PreparedModule> | undefined;
  const getView = createModuleView(parts.modules[parts.modules.length - 1]);
  return {
    modules: parts.modules.slice(0, -1),
    getView: (names, leaves) => {
      const viewed = getView(names, leaves);
      viewed.view = { names, leaves };
      return viewed;
    },
    names: new Set(
      parts.modules.flatMap((prepared) =>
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

export const getRuntimeNote = (version: string, preparedRealmKey: string, realmKey: string) =>
  realmKey === preparedRealmKey
    ? undefined
    : `tla-ts prepares JS.tla for this Node's realm on Node ${version}, which takes several seconds; the prebuilt runtime holds another realm`;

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
  return { files: innerFiles, realmQuery, realm, parts: prepareLibrary(library, realm) };
};

const getPreparedHost = (
  directory: string,
  prepared: ReturnType<typeof prepareDirectory>,
): PreparedHost => {
  const parts = prepared.parts;
  const graph = encodePreparedModules(parts.modules);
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

export const prepareHostRuntime = (host: JsTlaHost) => {
  const realm = {
    ...host.realm,
    isRejectedZone: (name: string) => isRejectedZone(globalThis, name),
  };
  return host.prepared !== undefined && host.prepared.realmKey === getRuntimeRealmKey(realm)
    ? createJsTlaRuntime(readPrepared(host.prepared), realm)
    : createJsTlaRuntime(prepareLibrary(createLibrary(host.files), realm), realm);
};

const PREPARED_FILE = "js-tla-runtime.json";
const STREAMS_FILE = "js-tla-runtime.streams";
const OOB_TEXT_MIN_LENGTH = 4096;

interface WrittenPreparedHost extends PreparedHost {
  binaryLayout: [offset: number, length: number][];
  textSlices: [stringIndex: number, offset: number, length: number][];
}

export const writePreparedHost = (directory: string, prepared: PreparedHost) => {
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const chunks: Uint8Array[] = [];
  let cursor = 0;
  const pushChunk = (bytes: Uint8Array, align4: boolean): [number, number] => {
    if (align4 && (cursor & 3) !== 0) {
      const pad = 4 - (cursor & 3);
      chunks.push(new Uint8Array(pad));
      cursor += pad;
    }
    const start = cursor;
    chunks.push(bytes);
    cursor += bytes.byteLength;
    return [start, bytes.byteLength];
  };
  const decodeBase64 = (text: string | undefined): Uint8Array =>
    text === undefined || text.length === 0 ? new Uint8Array(0) : Buffer.from(text, "base64");
  const binaryLayout: [number, number][] = [
    pushChunk(Buffer.from(prepared.graph.stream, "latin1"), false),
    pushChunk(decodeBase64(prepared.graph.bytes), true),
    pushChunk(Buffer.from(prepared.extensions.stream, "latin1"), false),
    pushChunk(decodeBase64(prepared.extensions.bytes), true),
  ];
  const graphStrings = prepared.graph.tables[0].slice();
  const textSlices: [number, number, number][] = [];
  for (let index = 0; index < graphStrings.length; index++) {
    const value = graphStrings[index];
    if (value.length >= OOB_TEXT_MIN_LENGTH) {
      const [offset, length] = pushChunk(Buffer.from(value, "utf8"), false);
      const sliceIndex = textSlices.length;
      textSlices.push([index, offset, length]);
      graphStrings[index] = `${OOB_TEXT_PREFIX}${sliceIndex}`;
    }
  }
  const graphTables: EncodedGraph["tables"] = [
    graphStrings,
    prepared.graph.tables[1],
    prepared.graph.tables[2],
    ...(prepared.graph.tables[3] !== undefined ? [prepared.graph.tables[3]] : []),
    ...(prepared.graph.tables[4] !== undefined ? [prepared.graph.tables[4]] : []),
  ] as EncodedGraph["tables"];
  fileSystem.writeFileSync(
    path.join(directory, PREPARED_FILE),
    JSON.stringify({
      ...prepared,
      graph: { tables: graphTables },
      extensions: { tables: prepared.extensions.tables },
      binaryLayout,
      textSlices,
    }),
  );
  fileSystem.writeFileSync(path.join(directory, STREAMS_FILE), Buffer.concat(chunks, cursor));
};

const readPreparedHost = (
  forDifferential = false,
): { prepared: PreparedHost; oobTexts: (() => string)[] } | undefined => {
  const fileSystem = process.getBuiltinModule("node:fs");
  const path = process.getBuiltinModule("node:path");
  const getPath = (name: string) => path.join(import.meta.dirname, name);
  if (!fileSystem.existsSync(getPath(PREPARED_FILE))) return undefined;
  const written: WrittenPreparedHost = JSON.parse(
    fileSystem.readFileSync(getPath(PREPARED_FILE), "utf8"),
  );
  const buffer = fileSystem.readFileSync(getPath(STREAMS_FILE));
  const layout = written.binaryLayout;
  const textSlices = written.textSlices ?? [];
  const sliceBytes = (index: number): Uint8Array | undefined => {
    const [offset, length] = layout[index];
    if (length === 0) return undefined;
    const view = buffer.subarray(offset, offset + length);
    return (view.byteOffset & 3) === 0 ? view : Uint8Array.from(view);
  };
  if (forDifferential) {
    const graphStrings = written.graph.tables[0].slice();
    for (const [stringIndex, offset, length] of textSlices) {
      graphStrings[stringIndex] = buffer.toString("utf8", offset, offset + length);
    }
    const readLatin1 = (index: number) => {
      const [offset, length] = layout[index];
      return length === 0 ? "" : buffer.toString("latin1", offset, offset + length);
    };
    const readBase64 = (index: number) => {
      const [offset, length] = layout[index];
      return length === 0 ? undefined : buffer.subarray(offset, offset + length).toString("base64");
    };
    const graphBytes = readBase64(1);
    const extBytes = readBase64(3);
    const { binaryLayout: _b, textSlices: _t, ...rest } = written;
    return {
      prepared: {
        ...rest,
        graph: {
          tables: [graphStrings, ...written.graph.tables.slice(1)] as EncodedGraph["tables"],
          stream: readLatin1(0),
          ...(graphBytes === undefined ? {} : { bytes: graphBytes }),
        },
        extensions: {
          tables: written.extensions.tables,
          stream: readLatin1(2),
          ...(extBytes === undefined ? {} : { bytes: extBytes }),
        },
      },
      oobTexts: [],
    };
  }
  const oobTexts = textSlices.map(
    ([_stringIndex, offset, length]) =>
      () =>
        buffer.toString("utf8", offset, offset + length),
  );
  const [gStreamOff, gStreamLen] = layout[0];
  const [eStreamOff, eStreamLen] = layout[2];
  return {
    prepared: {
      ...written,
      graph: {
        tables: written.graph.tables,
        stream: "",
        streamBytes: buffer.subarray(gStreamOff, gStreamOff + gStreamLen),
        rawBytes: sliceBytes(1),
      },
      extensions: {
        tables: written.extensions.tables,
        stream: "",
        streamBytes: buffer.subarray(eStreamOff, eStreamOff + eStreamLen),
        rawBytes: sliceBytes(3),
      },
    },
    oobTexts,
  };
};

export const prepareRuntime = (directory: string) => {
  const loaded = readPreparedHost(false);
  const prepared = loaded?.prepared;
  if (prepared?.textsHash === getJsTlaTextsHash(readJsTlaTexts(directory))) {
    const realm = recordNodeRealm(prepared.realmQuery);
    const realmKey = getRuntimeRealmKey(realm);
    if (realmKey === prepared.realmKey) {
      return createJsTlaRuntime(readPrepared(prepared, loaded?.oobTexts), realm);
    }
    const live = prepareDirectory(directory);
    return {
      ...createJsTlaRuntime(live.parts, live.realm),
      note: getRuntimeNote(globalThis.process.versions.node, prepared.realmKey, realmKey),
    };
  }
  const live = prepareDirectory(directory);
  return createJsTlaRuntime(live.parts, live.realm);
};

export const prepareDifferentialRuntime = (directory: string) => {
  const live = prepareDirectory(directory);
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
