import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vite-plus/test";
import { check } from "../../src";
import { natives } from "../../src/js-tla-native";
import { RUNTIME_DEFINITIONS } from "../../src/typescript/spec/runtime";

const ECMASCRIPT_DIRECTORY = join(import.meta.dirname, "../../ecmascript");

export const CONFIG = "CONSTANTS None = None\nEmpty = Empty\nAbsent = Absent\n";

const getRuntimeDefinition = (name: string) =>
  RUNTIME_DEFINITIONS.find((definition) => definition.name === name)?.text ?? "";

const RUNTIME_ADDITIONS = `${getRuntimeDefinition("RxSetPrefix")}
${getRuntimeDefinition("UnhandledRejection")}
NotDefined(s, name, pos) == ThrowError(s, "ReferenceError")
ThrowMessage(s, kind, units) == ThrowError(s, kind)
ThrowMessageAt(s, kind, units, pos) == ThrowError(s, kind)
BeforeInitialization(name) == name
RECURSIVE IdentifierValue(_, _, _, _, _)
${getRuntimeDefinition("IdentifierValue")}
RECURSIVE RunOfUnit(_, _, _, _)
${getRuntimeDefinition("RunOfUnit")}
${getRuntimeDefinition("CodeUnitsOfRuns")}
${getRuntimeDefinition("CharacterUnits")}
${getRuntimeDefinition("StringUnits")}
${getRuntimeDefinition("HexUnits")}`;

const loadModule = (name: string) => {
  const path = join(ECMASCRIPT_DIRECTORY, `${name === "ESRuntime" ? "JS" : name}.tla`);
  if (!existsSync(path)) return undefined;
  const text = readFileSync(path, "utf8");
  if (name !== "ESRuntime" && name !== "JS") return text;
  const runtime = text.replace(/\n====\s*$/, `\n${RUNTIME_ADDITIONS}\n====\n`);
  return name === "ESRuntime" ? runtime.replace("MODULE JS", "MODULE ESRuntime") : runtime;
};

const getUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_value, index) => text.charCodeAt(index)).join(", ")}>>`;

export const HEAP = "HeapOf([j \\in 1..600 |-> [id |-> j]])";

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

const KEYS = [
  ...Array.from({ length: 1200 }, (_value, index) => `Str(${getUnits(String(index))})`),
  ...Array.from({ length: 100 }, (_value, index) => `Str(${getUnits(String(index * 42_949_672))})`),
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

const NUMERIC_STRINGS = [
  ...Array.from({ length: 400 }, (_value, index) => String(index - 200)),
  ...Array.from({ length: 60 }, (_value, index) => String((index - 30) * 35_791_394)),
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

const getBucketOf = (keys: string) => `[k \\in {${keys}} |-> 1]`;
const getNumberKeys = (numbers: number[]) =>
  getBucketOf(numbers.map((number) => `Str(${getUnits(String(number))})`).join(", "));
const getNumbers = (first: number, last: number) =>
  Array.from({ length: last - first + 1 }, (_value, index) => first + index);

const BUCKET_CALLS = [
  `BucketIndexKeys(${getNumberKeys([])}, 0)`,
  `BucketIndexKeys(${getNumberKeys(getNumbers(0, 99))}, 0)`,
  `BucketIndexKeys(${getNumberKeys([10, 9, 0, 99, 7])}, 0)`,
  `BucketIndexKeys(${getNumberKeys(getNumbers(100, 199))}, 1)`,
  `BucketIndexKeys(${getNumberKeys([110, 100, 109, 199])}, 1)`,
  `BucketIndexKeys(${[10, 9, 99, 7, 0].map((number) => getNumberKeys([number])).join(" @@ ")}, 0)`,
  `BucketIndexKeys(${getNumberKeys(getNumbers(4_294_967_200, 4_294_967_295))}, 42949672)`,
  `BucketIndexKeys(${getNumberKeys([5, 105, 1005])}, 1)`,
  `BucketIndexKeys(${getNumberKeys([5, 105, 1005])}, 0)`,
  ...["01", "-0", "", "a", "1.0"].map(
    (text) => `BucketIndexKeys(${getBucketOf(`Str(${getUnits(text)}), Str(<<50>>)`)}, 0)`,
  ),
  `BucketIndexKeys(${getBucketOf("Sym(1), Str(<<50>>)")}, 0)`,
  `BucketIndexKeys(${getBucketOf(`Str(${getUnits("a")}), Str(${getUnits("-105")})`)}, NamedBucket)`,
  `BucketIndexKeys(${getBucketOf('[host |-> "random"] @@ Str(<<49>>), Str(<<50>>)')}, 0)`,
  `OwnKeysOf(WithDataProps(MakeObject(Null, "ordinary", <<>>), [j \\in 1..14 |-> <<${[
    "b",
    "12",
    "107",
    "5",
    "101",
    "8",
    "250",
    "4294967295",
    "4294967294",
    "01",
    "7",
    "100",
    "99",
    "-0",
  ]
    .map((text) => `<<Str(${getUnits(text)}), True>>`)
    .join(", ")}>>[j]]))`,
];

export const getChecks = () => [
  ...BUCKET_CALLS.map(
    (call) => `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`,
  ),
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
  ...[
    "HeapGet([pages |-> <<[i \\in 1..256 |-> IF i = 2 THEN CHOOSE x \\in {} : TRUE ELSE i]>>], 1)",
    "HeapGet([pages |-> <<<<5>>>>], Cardinality(DOMAIN [i \\in 1..1 |-> CHOOSE x \\in {} : TRUE]))",
  ].map((call) => `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`),
  `\\A i \\in 1..600 : HeapGet(${HEAP}, i) = Plain!HeapGet(${HEAP}, i) /\\ ToString(HeapGet(${HEAP}, i)) = ToString(Plain!HeapGet(${HEAP}, i))`,
  ...REJECTION_STATES.map((state) => {
    const call = `UnhandledRejection(${state})`;
    return `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`;
  }),
  ...[
    "<<97>>, <<1>>",
    "<<97, 128512, 65535, 1114110>>, <<5, 11, 12, 16>>",
    "<<55296, 65536, 120>>, <<3, 4, 9>>",
    "<<97, 98, 99>>, <<2, 4>>",
    "<<97, 98>>, <<2, 2>>",
    "<<97, 98>>, <<0, 2>>",
  ].map((args) => {
    const call = `CodeUnitsOfRuns(${args})`;
    return `${call} = Plain!${call} /\\ ToString(${call}) = ToString(Plain!${call})`;
  }),
];

export const getOutcomes = async (checks: string[]) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE RuntimeChecks ----\nEXTENDS ESRuntime\nPlain == INSTANCE JS\nASSUME PrintT(<<${checks.join(",\n")}>>)\n====`,
    config: CONFIG,
    loadModule,
    natives,
    onPrint: (text) => printed.push(text),
  });
  expect(result.status).toBe("success");
  return printed.join("\n").match(/TRUE|FALSE/g) ?? [];
};

export const getError = async (module: string, expression: string) =>
  (
    await check({
      source: `---- MODULE RuntimeError ----\nEXTENDS ${module}\nASSUME PrintT(${expression})\n====`,
      config: CONFIG,
      loadModule,
      natives: module === "ESRuntime" ? natives : undefined,
    })
  ).violation?.message?.replaceAll("module ESRuntime", "module JS");

export const getPrinted = async (module: string, body: string, config = CONFIG) => {
  const printed: string[] = [];
  const result = await check({
    source: `---- MODULE Twin ----\nEXTENDS ${module}\n${body}\n====`,
    config,
    loadModule,
    natives: module === "ESRuntime" ? natives : undefined,
    onPrint: (text) => printed.push(text),
  });
  return [
    result.status,
    result.violation?.message?.replaceAll("module ESRuntime", "module JS"),
    ...printed,
  ];
};

export const OWN_PROPERTIES = `Object(pairs) == WithDataProps(MakeObject(Null, "ordinary", <<>>), pairs)
Objects == <<Object(<<>>),
             Object([j \\in 1..120 |-> <<Str(IntToRadix(j * 7, 10)), Num(NumIntNum(j))>>]),
             Object(<<<<Sym(1), True>>, <<Str(<<97>>), False>>>>)>>
Keys == <<Str(<<97>>), Str(<<98>>), Sym(1), Sym(2), Str(<<>>)>> \\o [n \\in 1..900 |-> Str(IntToRadix(n - 1, 10))]
ASSUME PrintT([i \\in 1..Len(Objects) |-> [j \\in 1..Len(Keys) |->
  ToString(OrdinaryGetOwnProperty(Objects[i], Keys[j]))]])`;

export const BINDING_STATE = `Name(j) == <<97 + (j % 26)>> \\o IntToRadix(j, 10)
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

export const BINDINGS = `${BINDING_STATE}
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

export const NAMESPACE_STATE = `${BINDING_STATE}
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

export const NAMESPACE_GETS = `${NAMESPACE_STATE}
Gets == <<<<4, <<120>>>>, <<4, <<106>>>>, <<4, <<108>>>>, <<4, <<99>>>>, <<5, <<120>>>>, <<5, <<121>>>>,
          <<6, <<120>>>>, <<7, ${getUnits("default")}>>, <<9, <<120>>>>>>
ASSUME PrintT(<<
  [j \\in 1..Len(Gets) |-> ToString(NamespaceGet(NamespaceState, Obj(Gets[j][1]), Str(Gets[j][2])))],
  ToString(NamespaceGet(NamespaceState, Obj(8), CHOOSE x \\in {} : TRUE))
>>)`;

export const IDENTIFIER_STATE = `${NAMESPACE_STATE}
Chain == <<[kind |-> "declarative", outer |-> 6, b |-> <<121>> :> Binding(Num(NumIntNum(7)), TRUE, TRUE, FALSE, FALSE)],
           [kind |-> "function", outer |-> 11, b |-> <<122>> :> Binding(Undefined, TRUE, FALSE, FALSE, FALSE), this |-> Undefined, thisStatus |-> "lexical", fn |-> Obj(1), newTarget |-> Undefined],
           [kind |-> "declarative", outer |-> 3, b |-> <<>>],
           [kind |-> "declarative", outer |-> 7, b |-> <<>>],
           [kind |-> "declarative", outer |-> 10, b |-> <<>>],
           [kind |-> "module", outer |-> 0, module |-> 1,
            b |-> (<<106>> :> Binding([type |-> "import", module |-> 3, name |-> <<120>>], FALSE, TRUE, TRUE, FALSE)) @@
                  (<<107>> :> Binding([type |-> "import", module |-> 1, name |-> <<105>>], FALSE, TRUE, TRUE, FALSE))]>>
ChainState == [NamespaceState EXCEPT !.envs = HeapOf(Envs \\o Chain)]`;

export const IDENTIFIER_VALUES = `${IDENTIFIER_STATE}
Reads == <<<<12, <<121>>>>, <<12, <<120>>>>, <<12, <<105>>>>, <<12, <<122>>>>, <<13, Name(1)>>, <<13, <<120>>>>,
           <<13, <<121>>>>, <<13, <<99, 99>>>>, <<14, <<120>>>>, <<15, Name(41)>>, <<5, <<120>>>>, <<8, <<120>>>>,
           <<2, <<121>>>>, <<0, <<120>>>>, <<16, <<106>>>>, <<16, <<107>>>>>>
ASSUME PrintT(<<
  [j \\in 1..Len(Reads) |-> <<ToString(IdentifierValue(ChainState, Reads[j][1], Reads[j][2], TRUE, <<>>)),
                              ToString(IdentifierValue(ChainState, Reads[j][1], Reads[j][2], FALSE, <<1, 12, 5>>))>>],
  [j \\in {1, 6} |-> ToString(IdentifierValue(ChainState, Reads[j][1], Reads[j][2], CHOOSE x \\in {} : TRUE, <<>>))],
  ToString(GetBindingValue(ChainState, 6, <<105>>, TRUE)),
  ToString(GetBindingValue(ChainState, 16, <<107>>, TRUE))
>>)`;
