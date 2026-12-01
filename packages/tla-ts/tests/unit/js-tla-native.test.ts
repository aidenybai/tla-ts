import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { check } from "../../src";
import { RUNTIME_DEFINITIONS } from "../../src/typescript/spec/runtime";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");

const CONFIG = "CONSTANTS None = None\nEmpty = Empty\nAbsent = Absent\n";

const getRuntimeDefinition = (name: string) =>
  RUNTIME_DEFINITIONS.find((definition) => definition.name === name)?.text ?? "";

// A compiled spec's IdentifierValue, whose errors throw as ThrowError does, since their messages
// need the realm of a compiled spec.
const RUNTIME_ADDITIONS = `${getRuntimeDefinition("UnhandledRejection")}
NotDefined(s, name) == ThrowError(s, "ReferenceError")
ThrowMessage(s, kind, units) == ThrowError(s, kind)
BeforeInitialization(name) == name
RECURSIVE IdentifierValue(_, _, _, _)
${getRuntimeDefinition("IdentifierValue")}`;

// JS.tla's TLA+ with a compiled spec's UnhandledRejection and IdentifierValue, under the name of
// the runtime, whose operators that read a CONSTANT tla-ts runs natively, and under its own name,
// whose operators run as written.
const loadModule = (name: string) => {
  const path = join(ECMASCRIPT_DIRECTORY, `${name === "ESRuntime" ? "JS" : name}.tla`);
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  if (name !== "ESRuntime" && name !== "JS") return text;
  const runtime = text.replace(/\n====\s*$/, `\n${RUNTIME_ADDITIONS}\n====\n`);
  return name === "ESRuntime" ? runtime.replace("MODULE JS", "MODULE ESRuntime") : runtime;
};

const getUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)).join(", ")}>>`;

const HEAP = "HeapOf([j \\in 1..600 |-> [id |-> j]])";

// Heaps of 300 objects that UnhandledRejection tells apart: ordinary objects only, and promises on
// either side of a page's end that are pending, fulfilled, rejected and handled, or rejected with
// no handler, where the first one rejected with no handler wins.
const getPromiseState = (promises: string) =>
  `[objs |-> HeapOf([j \\in 1..300 |-> IF j \\in DOMAIN (${promises}) THEN MakeObject(Null, "promise", [state |-> (${promises})[j][1], result |-> IntV(j), isHandled |-> (${promises})[j][2]]) ELSE MakeObject(Null, "ordinary", <<>>)])]`;
const REJECTION_STATES = [
  "[objs |-> HeapOf(<<>>)]",
  getPromiseState("<<>>"),
  getPromiseState('(1 :> <<"pending", FALSE>>) @@ (256 :> <<"fulfilled", FALSE>>)'),
  getPromiseState('(257 :> <<"rejected", TRUE>>) @@ (300 :> <<"pending", TRUE>>)'),
  getPromiseState('(2 :> <<"fulfilled", TRUE>>) @@ (299 :> <<"rejected", FALSE>>)'),
  getPromiseState('(258 :> <<"rejected", FALSE>>) @@ (3 :> <<"rejected", FALSE>>)'),
];

// Keys of every kind that PropBucket and IsArrayIndex tell apart: indices in each bucket, the
// largest index and the integers past it, strings that aren't indices, and symbols and objects.
const KEYS = [
  ...Array.from({ length: 1200 }, (_, index) => `Str(${getUnits(String(index))})`),
  ...Array.from({ length: 100 }, (_, index) => `Str(${getUnits(String(index * 42_949_672))})`),
  ...[
    "4294967294",
    "4294967295",
    "4294967296",
    "4294967289",
    "4294967300",
    "9999999999",
    "10000000000",
    "00",
    "01",
    "-1",
    "+1",
    "1.0",
    "1a",
    "a",
    "",
    " 1",
    "\u0661",
    "1\uff10",
  ].map((text) => `Str(${getUnits(text)})`),
  "Sym(1)",
  "Obj(1)",
  '[type |-> "string", value |-> <<97, "a">>]',
];

// Strings that CanonicalNumericIndexString tells apart: the canonical strings of integers on
// either side of 0 and 2^30, of fractions, exponents, NaN and the infinities, strings that read as
// Numbers but aren't their canonical strings, and strings that no Number's string spells.
const NUMERIC_STRINGS = [
  ...Array.from({ length: 400 }, (_, index) => String(index - 200)),
  ...Array.from({ length: 60 }, (_, index) => String((index - 30) * 35_791_394)),
  "1073741823",
  "1073741824",
  "-1073741823",
  "-1073741824",
  "4294967295",
  "9007199254740993",
  "-0",
  "0",
  "00",
  "01",
  "-01",
  "+1",
  " 1",
  "1 ",
  "1.5",
  "-1.5",
  "0.5",
  ".5",
  "1e21",
  "1e+21",
  "1e-7",
  "1.5e-7",
  "NaN",
  "Infinity",
  "-Infinity",
  "+Infinity",
  "nan",
  "length",
  "foo",
  "",
  "-",
  "e",
  "0x10",
  "1_0",
  "\u0661",
  "1\uff10",
  "Infinityx",
];

// Lists and values of each kind KeyIndex meets: entries of every type, Empty, a value found twice,
// whose first index wins, -0 against +0 and NaN against NaN, which SameValueZero finds equal, a
// Number that isn't an integer, and entries it can't compare before and after the one it finds.
const KEY_LIST =
  "<<Str(<<97>>), IntV(1), Empty, Obj(1), Sym(1), True, Undefined, Null, Str(<<98>>), IntV(1), Num(NegZero), Num(NaN), Num(PosInf)>>";
const KEY_INDEX_CALLS = [
  ...[
    "Str(<<97>>)",
    "IntV(1)",
    "IntV(2)",
    "Obj(1)",
    "Obj(2)",
    "Sym(1)",
    "True",
    "False",
    "Undefined",
    "Null",
    "Str(<<98>>)",
    "Str(<<>>)",
    "Num(PosZero)",
    "Num(NegZero)",
    "Num(NaN)",
    "Num(PosInf)",
  ].map((value) => `KeyIndex(${KEY_LIST}, ${value})`),
  "KeyIndex(<<>>, IntV(1))",
  "KeyIndex(<<IntV(1), Str(<<97>>), Empty, IntV(1), Str(<<97>>)>>, IntV(1))",
  "KeyIndex(<<IntV(1), Str(<<97>>), Empty, IntV(1), Str(<<97>>)>>, Str(<<97>>))",
  "KeyIndex(<<Num(PosZero)>>, Num(NegZero))",
  "KeyIndex(<<Num(NaN), IntV(3)>>, IntV(3))",
  "KeyIndex(<<IntV(3), Num(NaN)>>, IntV(3))",
  "KeyIndex(<<Empty, Empty>>, IntV(3))",
];

const getChecks = () => [
  ...KEY_INDEX_CALLS.map(
    (call) => `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`,
  ),
  ...NUMERIC_STRINGS.map((text) => {
    const call = `CanonicalNumericIndexString(${getUnits(text)})`;
    return `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`;
  }),
  ...KEYS.flatMap((key) =>
    ["PropBucket", "IsArrayIndex"].map(
      (operator) =>
        `${operator}(${key}) = Plain!${operator}(${key}) /\\ ToString(${operator}(${key})) = ToString(Plain!${operator}(${key}))`,
    ),
  ),
  // HeapGet's TLA+ reads a heap and an index lazily, so neither the page's other records nor the
  // set whose size is the index is built.
  ...[
    "HeapGet([pages |-> <<[i \\in 1..256 |-> IF i = 2 THEN CHOOSE x \\in {} : TRUE ELSE i]>>], 1)",
    "HeapGet([pages |-> <<<<5>>>>], Cardinality(DOMAIN [i \\in 1..1 |-> CHOOSE x \\in {} : TRUE]))",
  ].map((call) => `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`),
  `\\A i \\in 1..600 : HeapGet(${HEAP}, i) = Plain!HeapGet(${HEAP}, i) /\\ ToString(HeapGet(${HEAP}, i)) = ToString(Plain!HeapGet(${HEAP}, i))`,
  ...REJECTION_STATES.map((state) => {
    const call = `UnhandledRejection(${state})`;
    return `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`;
  }),
];

// Whether each check holds, where the root module extends ESRuntime and instances JS.tla as Plain.
const getOutcomes = async (checks: string[]) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE RuntimeChecks ----\nEXTENDS ESRuntime\nPlain == INSTANCE JS\nASSUME PrintT(<<${checks.join(",\n")}>>)\n====`,
    config: CONFIG,
    loadModule,
    onPrint: (text) => printed.push(text),
  });
  expect(result.status).toBe("success");
  return printed.join("\n").match(/TRUE|FALSE/g) ?? [];
};

// The error that evaluating an expression in a module extending the given one stops with.
const getError = async (module: string, expression: string) =>
  (
    await check({
      source: `---- MODULE RuntimeError ----\nEXTENDS ${module}\nASSUME PrintT(${expression})\n====`,
      config: CONFIG,
      loadModule,
    })
  ).violation?.message?.replaceAll("module ESRuntime", "module JS");

// What a module that extends the runtime prints, under the name ESRuntime, whose operators that
// read a CONSTANT tla-ts runs natively, or under JS.tla, whose operators run as written. An INSTANCE
// such as Plain would run the TLA+ of both.
const getPrinted = async (module: string, body: string, config = CONFIG) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Twin ----\nEXTENDS ${module}\n${body}\n====`,
    config,
    loadModule,
    onPrint: (text) => printed.push(text),
  });
  return [
    result.status,
    result.violation?.message?.replaceAll("module ESRuntime", "module JS"),
    ...printed,
  ];
};

const OWN_PROPERTIES = `Object(pairs) == WithDataProps(MakeObject(Null, "ordinary", <<>>), pairs)
Objects == <<Object(<<>>),
             Object([j \\in 1..120 |-> <<Str(IntToRadix(j * 7, 10)), Num(NumIntNum(j))>>]),
             Object(<<<<Sym(1), True>>, <<Str(<<97>>), False>>>>)>>
Keys == <<Str(<<97>>), Str(<<98>>), Sym(1), Sym(2), Str(<<>>)>> \\o [n \\in 1..900 |-> Str(IntToRadix(n - 1, 10))]
ASSUME PrintT([i \\in 1..Len(Objects) |-> [j \\in 1..Len(Keys) |->
  ToString(OrdinaryGetOwnProperty(Objects[i], Keys[j]))]])`;

// A state's environments and objects, of each kind that HasBinding and GetBindingValue tell apart:
// an ordinary global object and a declarative part, with an initialized binding and one that
// isn't, function, module, and catch environments, an import, a with statement's object
// environment, an accessor, and a proxy, as the global environment's object and as an object
// environment's.
const BINDING_STATE = `Name(j) == <<97 + (j % 26)>> \\o IntToRadix(j, 10)
Desc(v) == DataDesc(v, TRUE, TRUE, TRUE)
GlobalObject == WithDataProps(MakeObject(Null, "ordinary", <<>>), [j \\in 1..40 |-> <<Str(Name(j)), Num(NumIntNum(j))>>])
AccessorObject == PutProp(WithDataProps(MakeObject(Null, "ordinary", <<>>), <<<<Str(<<100>>), True>>>>), Str(<<103>>), AccessorDesc(Undefined, Undefined, TRUE, TRUE))
ProxyObject == WithDataProps(MakeObject(Null, "proxy", [target |-> Obj(1), handler |-> Obj(1)]), <<<<Str(Name(41)), True>>>>)
Declarative == (<<120>> :> Binding(Num(NumIntNum(5)), TRUE, TRUE, FALSE, FALSE)) @@ (<<121>> :> Binding(Undefined, TRUE, FALSE, FALSE, FALSE))
Envs == <<[kind |-> "object", outer |-> 0, obj |-> Obj(1), withEnv |-> FALSE],
          [kind |-> "declarative", outer |-> 0, b |-> Declarative],
          [kind |-> "global", outer |-> 0, objRec |-> 1, declRec |-> 2],
          [kind |-> "object", outer |-> 0, obj |-> Obj(2), withEnv |-> FALSE],
          [kind |-> "function", outer |-> 0, b |-> Declarative, this |-> Undefined, thisStatus |-> "lexical", fn |-> Obj(1), newTarget |-> Undefined],
          [kind |-> "module", outer |-> 0, b |-> (<<105>> :> Binding([type |-> "import", module |-> 1, name |-> <<120>>], FALSE, TRUE, TRUE, FALSE)) @@ (<<120>> :> Binding(True, TRUE, TRUE, TRUE, FALSE)), module |-> 1],
          [kind |-> "object", outer |-> 0, obj |-> Obj(1), withEnv |-> TRUE],
          [kind |-> "catch", outer |-> 0, b |-> <<>>],
          [kind |-> "object", outer |-> 0, obj |-> Obj(3), withEnv |-> FALSE],
          [kind |-> "global", outer |-> 0, objRec |-> 9, declRec |-> 2]>>
State == [envs |-> HeapOf(Envs), objs |-> HeapOf(<<GlobalObject, AccessorObject, ProxyObject>>)]`;

const BINDINGS = `${BINDING_STATE}
Names == <<<<120>>, <<121>>, <<122, 122>>, <<100>>>> \\o [j \\in 1..45 |-> Name(j)]
ASSUME PrintT(<<
  [e \\in {1, 2, 3, 4, 5, 6, 8} |-> [j \\in 1..Len(Names) |-> ToString(HasBinding(State, e, Names[j]))]],
  [j \\in 1..41 |-> ToString(GetBindingValue(State, 1, Names[j + 4], FALSE))],
  [j \\in 1..40 |-> ToString(GetBindingValue(State, 3, Names[j + 4], TRUE))],
  [e \\in {2, 3, 5, 6} |-> ToString(GetBindingValue(State, e, <<120>>, CHOOSE x \\in {} : TRUE))],
  ToString(GetBindingValue(State, 1, <<122, 122>>, FALSE)),
  ToString(GetBindingValue(State, 4, <<100>>, FALSE)),
  ToString(GetBindingValue(State, 4, <<103>>, FALSE)),
  ToString(HasBinding(State, 9, Name(41))),
  ToString(HasBinding(State, 10, Name(41))),
  ToString(GetBindingValue(State, 10, Name(41), FALSE))
>>)`;

// Namespaces of a module's own exports, with a name exported twice, an import, a binding that isn't
// initialized and one its environment lacks, an indirect export, a module without an environment,
// a synthetic module, no exports, a name that isn't units, and a deferred namespace.
const NAMESPACE_STATE = `${BINDING_STATE}
Module(env, local, indirect) == [ModuleRecord("source", None, Undefined, <<>>, <<>>, FALSE, <<>>, local, indirect, <<>>) EXCEPT !.env = env, !.loaded = <<2>>]
Modules == <<Module(6, <<LocalExport(<<120>>, <<120>>), LocalExport(<<106>>, <<105>>), LocalExport(<<107>>, <<122>>)>>,
                    <<[exportName |-> <<108>>, request |-> 1, isNamespace |-> FALSE, isSource |-> FALSE, isDeferred |-> FALSE, importName |-> <<120>>]>>),
             Module(2, <<LocalExport(<<120>>, <<120>>), LocalExport(<<121>>, <<121>>), LocalExport(<<120>>, <<121>>)>>, <<>>),
             Module(0, <<LocalExport(<<120>>, <<120>>)>>, <<>>),
             [Module(0, <<>>, <<>>) EXCEPT !.kind = "synthetic"]>>
Namespace(m, exports, isDeferred) == MakeObject(Null, "namespace", [module |-> m, exports |-> exports, deferred |-> isDeferred])
NamespaceState == [envs |-> HeapOf(Envs), modules |-> Modules, realm |-> [ReferenceErrorPrototype |-> 1], envsHeld |-> 0,
  objs |-> HeapOf(<<GlobalObject, AccessorObject, ProxyObject,
                    Namespace(1, <<<<106>>, <<107>>, <<108>>, <<120>>>>, FALSE),
                    Namespace(2, <<<<120>>, <<121>>>>, FALSE),
                    Namespace(3, <<<<120>>>>, FALSE),
                    Namespace(4, <<${getUnits("default")}>>, FALSE),
                    Namespace(1, <<>>, FALSE),
                    Namespace(1, <<<<120>>, "x">>, FALSE),
                    Namespace(1, <<<<120>>>>, TRUE)>>)]`;

const NAMESPACE_GETS = `${NAMESPACE_STATE}
Gets == <<<<4, <<120>>>>, <<4, <<106>>>>, <<4, <<108>>>>, <<4, <<99>>>>, <<5, <<120>>>>, <<5, <<121>>>>,
          <<6, <<120>>>>, <<7, ${getUnits("default")}>>, <<9, <<120>>>>>>
ASSUME PrintT(<<
  [j \\in 1..Len(Gets) |-> ToString(NamespaceGet(NamespaceState, Obj(Gets[j][1]), Str(Gets[j][2])))],
  ToString(NamespaceGet(NamespaceState, Obj(8), CHOOSE x \\in {} : TRUE))
>>)`;

// Environments that IdentifierValue walks from: a function's and a block's to a module's, to the
// global one, to a with statement's, and to a global one whose object is a proxy, and a module's
// imports of a module without an environment and of another import.
const IDENTIFIER_STATE = `${NAMESPACE_STATE}
Chain == <<[kind |-> "declarative", outer |-> 6, b |-> <<121>> :> Binding(Num(NumIntNum(7)), TRUE, TRUE, FALSE, FALSE)],
           [kind |-> "function", outer |-> 11, b |-> <<122>> :> Binding(Undefined, TRUE, FALSE, FALSE, FALSE), this |-> Undefined, thisStatus |-> "lexical", fn |-> Obj(1), newTarget |-> Undefined],
           [kind |-> "declarative", outer |-> 3, b |-> <<>>],
           [kind |-> "declarative", outer |-> 7, b |-> <<>>],
           [kind |-> "declarative", outer |-> 10, b |-> <<>>],
           [kind |-> "module", outer |-> 0, module |-> 1,
            b |-> (<<106>> :> Binding([type |-> "import", module |-> 3, name |-> <<120>>], FALSE, TRUE, TRUE, FALSE)) @@
                  (<<107>> :> Binding([type |-> "import", module |-> 1, name |-> <<105>>], FALSE, TRUE, TRUE, FALSE))]>>
ChainState == [NamespaceState EXCEPT !.envs = HeapOf(Envs \\o Chain)]`;

const IDENTIFIER_VALUES = `${IDENTIFIER_STATE}
Reads == <<<<12, <<121>>>>, <<12, <<120>>>>, <<12, <<105>>>>, <<12, <<122>>>>, <<13, Name(1)>>, <<13, <<120>>>>,
           <<13, <<121>>>>, <<13, <<99, 99>>>>, <<14, <<120>>>>, <<15, Name(41)>>, <<5, <<120>>>>, <<8, <<120>>>>,
           <<2, <<121>>>>, <<0, <<120>>>>, <<16, <<106>>>>, <<16, <<107>>>>>>
ASSUME PrintT(<<
  [j \\in 1..Len(Reads) |-> <<ToString(IdentifierValue(ChainState, Reads[j][1], Reads[j][2], TRUE)),
                              ToString(IdentifierValue(ChainState, Reads[j][1], Reads[j][2], FALSE))>>],
  [j \\in {1, 6} |-> ToString(IdentifierValue(ChainState, Reads[j][1], Reads[j][2], CHOOSE x \\in {} : TRUE))],
  ToString(GetBindingValue(ChainState, 6, <<105>>, TRUE)),
  ToString(GetBindingValue(ChainState, 16, <<107>>, TRUE))
>>)`;

describe("runs JS.tla's native operators as their TLA+ does", () => {
  it("reads identifiers as the TLA+ does", { timeout: 180_000 }, async () => {
    const expected = await getPrinted("JS", IDENTIFIER_VALUES);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", IDENTIFIER_VALUES)).toEqual(expected);
  });

  it.each([
    ["a name that isn't units", 'IdentifierValue(ChainState, 12, "x", TRUE)'],
    [
      "a strict that fails where a global's reference reads it",
      "IdentifierValue(ChainState, 13, Name(1), CHOOSE x \\in {} : TRUE)",
    ],
    ["an environment past the heap", "IdentifierValue(ChainState, 30, <<120>>, TRUE)"],
  ])("reads identifiers as the TLA+ does on %s", { timeout: 180_000 }, async (_, expression) => {
    const body = `${IDENTIFIER_STATE}\nASSUME PrintT(ToString(${expression}))`;
    const expected = await getPrinted("JS", body);
    expect(expected[1]).toBeDefined();
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  it("gets a namespace's exports as the TLA+ does", { timeout: 180_000 }, async () => {
    const expected = await getPrinted("JS", NAMESPACE_GETS);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", NAMESPACE_GETS)).toEqual(expected);
  });

  it.each([
    ["a local name its environment lacks", "Obj(4), Str(<<107>>)"],
    ["an export name that isn't units", "Obj(9), Str(<<121>>)"],
    ["a key without a value", "Obj(4), Sym(1)"],
    ["a deferred namespace", "Obj(10), Str(<<120>>)"],
  ])("gets a namespace's export as the TLA+ does on %s", { timeout: 180_000 }, async (_, args) => {
    const body = `${NAMESPACE_STATE}\nASSUME PrintT(ToString(NamespaceGet(NamespaceState, ${args})))`;
    expect(await getPrinted("ESRuntime", body)).toEqual(await getPrinted("JS", body));
  });

  it("gives the values the TLA+ gives", { timeout: 300_000 }, async () => {
    const checks = getChecks();
    expect(await getOutcomes(checks)).toEqual(checks.map(() => "TRUE"));
  });

  it.each([
    ["the CONSTANTS the configuration gives", CONFIG],
    ["Empty bound to a value", "CONSTANTS None = None\nEmpty = 9\nAbsent = Absent\n"],
  ])("reads bindings as the TLA+ does under %s", { timeout: 180_000 }, async (_, config) => {
    const expected = await getPrinted("JS", BINDINGS, config);
    expect(expected[0]).toBe("success");
    expect(await getPrinted("ESRuntime", BINDINGS, config)).toEqual(expected);
  });

  it.each([
    ["an uninitialized binding", "GetBindingValue(State, 2, <<121>>, FALSE)"],
    ["a missing global in strict code", "GetBindingValue(State, 1, <<122, 122>>, TRUE)"],
    [
      "a strict that fails where it's read",
      "GetBindingValue(State, 1, <<122, 122>>, CHOOSE x \\in {} : TRUE)",
    ],
    ["an environment past the heap", "HasBinding(State, 11, CHOOSE x \\in {} : TRUE)"],
  ])("fails as the TLA+ fails on %s", { timeout: 180_000 }, async (_, expression) => {
    const body = `${BINDING_STATE}\nASSUME PrintT(${expression})`;
    const expected = await getPrinted("JS", body);
    expect(expected[1]).toBeDefined();
    expect(await getPrinted("ESRuntime", body)).toEqual(expected);
  });

  // The TLA+ compares a descriptor with Absent before its value, which fails where Absent is a
  // number.
  it(
    "fails as the TLA+ fails on a global's value where Absent is a number",
    { timeout: 180_000 },
    async () => {
      const body = `${BINDING_STATE}\nASSUME PrintT(GetBindingValue(State, 1, Name(1), FALSE))`;
      const config = "CONSTANTS None = None\nEmpty = Empty\nAbsent = 9\n";
      const expected = await getPrinted("JS", body, config);
      expect(expected[1]).toBeDefined();
      expect(await getPrinted("ESRuntime", body, config)).toEqual(expected);
    },
  );

  it.each([
    ["the CONSTANTS the configuration gives", CONFIG],
    ["Absent bound to a value", "CONSTANTS None = None\nEmpty = Empty\nAbsent = 8\n"],
  ])(
    "reads an object's own properties, and Absent, as the TLA+ does under %s",
    { timeout: 120_000 },
    async (_, config) => {
      const expected = await getPrinted("JS", OWN_PROPERTIES, config);
      expect(expected[0]).toBe("success");
      expect(await getPrinted("ESRuntime", OWN_PROPERTIES, config)).toEqual(expected);
    },
  );

  it.each([
    ["PropBucket of a key that isn't a record", "PropBucket(3)"],
    [
      "IsArrayIndex of a string whose units aren't integers",
      'IsArrayIndex([type |-> "string", value |-> <<49, "a">>])',
    ],
    ["HeapGet of an address past the heap", `HeapGet(${HEAP}, 601)`],
    [
      "CanonicalNumericIndexString of units that aren't integers",
      'CanonicalNumericIndexString(<<49, "a">>)',
    ],
    ["OrdinaryGetOwnProperty of an object without props", "OrdinaryGetOwnProperty(3, Str(<<97>>))"],
    [
      "OrdinaryGetOwnProperty of a bucket that isn't a function",
      "OrdinaryGetOwnProperty([props |-> (-1 :> 5)], Str(<<97>>))",
    ],
    [
      "CanonicalNumericIndexString of a lazy function",
      "CanonicalNumericIndexString([i \\in Nat |-> 49])",
    ],
    [
      "UnhandledRejection of an object without a class",
      "UnhandledRejection([objs |-> HeapOf(<<[slots |-> <<>>]>>)])",
    ],
    [
      "UnhandledRejection of a promise whose state isn't a string",
      'UnhandledRejection([objs |-> HeapOf(<<MakeObject(Null, "promise", [state |-> 3, isHandled |-> FALSE])>>)])',
    ],
    [
      "UnhandledRejection of a rejected promise whose isHandled isn't a Boolean",
      'UnhandledRejection([objs |-> HeapOf(<<MakeObject(Null, "promise", [state |-> "rejected", isHandled |-> 3])>>)])',
    ],
    [
      "UnhandledRejection of a heap whose size passes its pages",
      'UnhandledRejection([objs |-> [size |-> 2, pages |-> <<<<MakeObject(Null, "ordinary", <<>>)>>>>]])',
    ],
  ])("fails as the TLA+ fails on %s", { timeout: 120_000 }, async (_, expression) => {
    const error = await getError("JS", expression);
    expect(error).toBeDefined();
    expect(await getError("ESRuntime", expression)).toBe(error);
  });
});
