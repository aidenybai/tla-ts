import ts from "@typescript/typescript6";
import type { Bound, Definition, Expression, OperatorDefinition } from "../../ast";
import { parseConfig } from "../../config";
import { TlaTypeScriptError } from "../../errors";
import { printDefinition } from "../../printer";
import { findUnnamedCommonJsExport, getCommonJsExports, getCommonJsFunctions } from "../context";
import { getJsxText, parseFile, type Library } from "../program";
import { CANONICAL_MODULE } from "./canonical";
import { getLoweredBindings, LOWERED_DEFINITIONS } from "./lowered";
import { getNativeFunctions, isIndexKey } from "./native";
import { NATIVE_MODULE } from "./native-module";
import { compileToJsTla, type JsTlaSpec } from "./compile";
import { frameModel, type StateVariable } from "./frame";
import { foldNames } from "./library";
import type { JsTlaRuntime } from "./prepare";
import { getModuleFormat } from "./resolve";
import { getHostSystem } from "../system";

export interface JsTlaModel extends JsTlaSpec {
  isScript: false;
  variables: StateVariable[];
  notes: string[];
  // The model's frame, as a spec of its own and its config.
  frame: string;
}

// The steps within which the search checks the states of a model whose actions count without end.
const ENDLESS_STEPS = 20;

// A module whose exported functions the model calls none of, which runs as a script does.
export interface JsTlaScript {
  isScript: true;
  notes: string[];
  isAugmented: boolean;
}

// The note of a file whose types another file of its run could change, which a program of its own
// reads, as a run of the file alone does.
export const getAugmentedNote = (fileName: string) =>
  `tla-ts reads the types of ${fileName.slice(fileName.lastIndexOf("/") + 1)} in a program of its own [augmented]: another file of its run augments what they read`;

// The definitions every model's steps read: how a step calls a function that the module binds,
// what a check shows of a JavaScript value, and the message of what a step throws.
const MODEL_DEFINITIONS =
  foldNames(String.raw`CharacterOf == [u \in {CharacterUnits[c] : c \in DOMAIN CharacterUnits} |-> CHOOSE c \in DOMAIN CharacterUnits : CharacterUnits[c] = u]
RECURSIVE UnitsToString(_)
UnitsToString(units) ==
  IF units = <<>> THEN ""
  ELSE IF Head(units) \notin DOMAIN CharacterOf THEN Assert(FALSE, "tla-ts can't show a string of a character TLA+ strings lack")
  ELSE CharacterOf[Head(units)] \o UnitsToString(Tail(units))
\* The value that the module binds to name.
BindingValue(s, name) == GetValue(s, Val(ResolveBinding(s, ModelContext(s), name, TRUE)))
\* The function that a call of name calls: the one that the module binds to name, or, where name
\* is module.exports. and a key, the one that module.exports holds at the key in the call's state,
\* as a program that requires the module reads it there.
CalledValue(s, name) ==
  IF Len(name) <= 15 \/ SubSeq(name, 1, 15) # N("module.exports.") THEN BindingValue(s, name) ELSE
  IF 1 \notin DOMAIN s.required THEN Assert(FALSE, "tla-ts can't call " \o UnitsToString(name) \o " in a file that Node runs as no CommonJS module") ELSE
  LET exports == Get(s, s.required[1].module, SV("exports")) IN
  IF IsAbrupt(exports) THEN exports ELSE
  LET f == Get(exports.s, Val(exports), Str(SubSeq(name, 16, Len(name)))) IN
  IF IsAbrupt(f) \/ IsCallable(f.s, Val(f)) THEN f
  ELSE Assert(FALSE, "tla-ts can't call " \o UnitsToString(name) \o ", which holds no function as the call reads it")
\* A call of the function that name names, and the jobs and tasks it leaves.
ModelCall(s, name, args) ==
  LET f == CalledValue(s, name) IN
  IF IsAbrupt(f) THEN f ELSE
  LET r == Call(f.s, Val(f), Undefined, args) IN
  IF IsAbrupt(r) THEN r ELSE ModelSettle(r)
\* The text of what a step threw: an error's message, as Node prints it, or the value as a string.
ThrownText(r) ==
  LET v == r.c.value
      m == IF IsObject(v) THEN Get(r.s, v, SV("message")) ELSE Ok(r.s, Undefined)
      t == IF ~IsAbrupt(m) /\ IsString(Val(m)) THEN m ELSE ToStr(r.s, v)
  IN IF ~IsAbrupt(t) /\ IsString(Val(t)) THEN UnitsToString(Val(t).value) ELSE "a value that isn't a string"
Completed(r) == IF r.c.type = "throw" THEN Assert(FALSE, ThrownText(r)) ELSE r
\* A step's state, which starts counting the writes to what exists.
StepStart(s) == [s EXCEPT !.written = FALSE, !.writeMark = [objects |-> s.objs.size, environments |-> s.envs.size]]
\* Whether the records of heap h up to mark are those of before, or Kept of them.
HeapKept(before, h, mark, Kept(_, _)) ==
  /\ h.size >= mark
  /\ \A p \in 1..((mark + HeapPageSize - 1) \div HeapPageSize) :
       h.pages[p] = before.pages[p]
       \/ \A i \in 1..(IF p * HeapPageSize > mark THEN mark - (p - 1) * HeapPageSize ELSE HeapPageSize) : Kept(before.pages[p][i], h.pages[p][i])
\* Whether a check's call left the object o, which existed before it, as it was, or only added
\* entries to a WeakMap or a WeakSet under keys that it made, objects above mark.
WeakKept(o, after, mark) ==
  \/ o = after
  \/ /\ o.class = "weakMap"
     /\ [after EXCEPT !.slots.weakMapData = o.slots.weakMapData] = o
     /\ \A k \in DOMAIN o.slots.weakMapData : k \in DOMAIN after.slots.weakMapData /\ after.slots.weakMapData[k] = o.slots.weakMapData[k]
     /\ \A k \in DOMAIN after.slots.weakMapData \ DOMAIN o.slots.weakMapData : IsObject(k) /\ k.id > mark
  \/ /\ o.class = "weakSet"
     /\ [after EXCEPT !.slots.weakSetData = o.slots.weakSetData] = o
     /\ o.slots.weakSetData \subseteq after.slots.weakSetData
     /\ \A k \in after.slots.weakSetData \ o.slots.weakSetData : IsObject(k) /\ k.id > mark
\* Whether a check's call, from s to t, left every object, environment and other part of the state
\* that existed as it started as it was, but for the entries WeakKept allows: what it made is then
\* reachable from nothing that existed, so no check or later call can read what it wrote.
CheckKept(s, t) ==
  /\ [t EXCEPT !.objs = s.objs, !.envs = s.envs, !.envsHeld = s.envsHeld, !.written = s.written, !.out = s.out] = s
  /\ HeapKept(s.envs, t.envs, s.writeMark.environments, LAMBDA e, after : e = after)
  /\ HeapKept(s.objs, t.objs, s.writeMark.objects, LAMBDA o, after : WeakKept(o, after, s.writeMark.objects))
\* Whether a check's call r, from s, changed what existed as it started, where CheckKept can't
\* show that nothing reads the change.
IsChanged(s, r) == r.s.written /\ ~CheckKept(s, r.s)
ChangedStop(name) ==
  Assert(FALSE, "tla-ts can't check " \o UnitsToString(name) \o " as a function that changes nothing: its call changes the program's state")
\* A call of name that an assumption checks: what it throws, as data rather than a failure, <<>>
\* where it returns and the call's result where it throws, whose text ThrownText gives, and
\* whether it returns and changes what existed.
AssumedOf(s, name, args) ==
  LET r == ModelCall(s, name, args) IN
  [thrown |-> IF r.c.type = "throw" THEN <<r>> ELSE <<>>, changed |-> r.c.type # "throw" /\ IsChanged(s, r)]
\* AssumedOf of the arguments that c converts, [s, args], with them, which the later checks of
\* functions of the same parameters' domains call with rather than converting them again.
ConvertedAssumedOf(c, name) ==
  LET outcome == AssumedOf(c.s, name, c.args) IN
  [thrown |-> outcome.thrown, changed |-> outcome.changed, converted |-> c]
\* A call of name that a check makes, which stops where it changes what existed as the check
\* started, as only a step may change the state: the frame reads a function as a check where it
\* sees no change.
CheckCall(s, name, args) ==
  LET r == ModelCall(s, name, args) IN IF IsChanged(s, r) THEN ChangedStop(name) ELSE r
\* Whether a call of name returns true.
HoldsOf(s, name, args) == Val(Completed(CheckCall(s, name, args))) = True
\* Whether a call of name returns, for a check that only calls it.
ReturnsOf(s, name, args) == Completed(CheckCall(s, name, args)).c.type = "normal"
UnsettledText(name) ==
  "tla-ts can't tell whether " \o UnitsToString(name) \o " is an invariant: it returns false, and its return type may be a boolean but needn't be. Give it the return type boolean to check that it holds, or another type to check that it returns"
\* Whether a call of name returns, for a check whose return type may be a boolean but needn't be,
\* which stops where it returns false, as there it fails as an invariant and holds as a check.
SettledOf(s, name, args) ==
  IF Val(Completed(CheckCall(s, name, args))) = False THEN Assert(FALSE, UnsettledText(name)) ELSE TRUE
\* What a check shows of a value: TLA+'s values of today's compiler's model, where a number is an
\* integer, a string a string, an array a sequence, a Set a set, a Map a function, and another
\* object a record of its enumerable own data properties.
RECURSIVE Shown(_, _, _)
ShownKey(k) == IF IsArrayIndex(k) THEN NumToInt(StrToNum(k.value)) ELSE UnitsToString(k.value)
Shown(s, v, depth) ==
  IF depth > 64 THEN Assert(FALSE, "tla-ts can't show an object that holds itself") ELSE
  CASE v.type = "undefined" -> TsUndefined
    [] v.type = "null" -> TsNull
    [] v.type = "boolean" -> v.value
    [] v.type = "number" ->
         IF NumIsIntegral(v.value) /\ NumFitsInt(v.value) THEN NumToInt(v.value) ELSE UnitsToString(NumToString(v.value))
    [] v.type = "string" -> UnitsToString(v.value)
    [] v.type = "object" ->
         LET o == O(s, v)
             data(k) == o.props[PropBucket(k)][k].value
             shown(k) == IF data(k) = Absent THEN Assert(FALSE, "tla-ts can't show an accessor") ELSE Shown(s, data(k), depth + 1)
         IN CASE o.class = "array" ->
                   LET length == NumToInt(data(SV("length")).value)
                       key(i) == Str(NumToString(NumFromInt(i - 1)))
                   IN [i \in 1..length |-> IF HasProp(o, key(i)) THEN shown(key(i)) ELSE TsUndefined]
              [] o.class = "set" -> {Shown(s, e, depth + 1) : e \in Range(SelectSeq(o.slots.setData, LAMBDA e : e # Empty))}
              [] o.class = "map" ->
                   LET entries == SelectSeq(o.slots.mapData, LAMBDA e : e # Empty)
                       keys == {Shown(s, entries[i].key, depth + 1) : i \in DOMAIN entries}
                   IN [k \in keys |-> Shown(s, entries[CHOOSE i \in DOMAIN entries : Shown(s, entries[i].key, depth + 1) = k].value, depth + 1)]
              [] o.class \in {"function", "builtin", "bound"} -> [function |-> UnitsToString(Val(ToStr(s, data(SV("name")))).value)]
              [] OTHER ->
                   LET keys == SelectSeq(OwnKeysOf(o), LAMBDA k : IsString(k) /\ o.props[PropBucket(k)][k].enumerable = True)
                   IN [k \in {ShownKey(keys[i]) : i \in DOMAIN keys} |-> shown(keys[CHOOSE i \in DOMAIN keys : ShownKey(keys[i]) = k])]
    [] OTHER -> Assert(FALSE, "tla-ts can't show a symbol or a BigInt yet")
ShownBinding(s, name) == LET v == BindingValue(s, name) IN IF IsAbrupt(v) THEN TsUndefined ELSE Shown(v.s, Val(v), 0)
\* The elements of the Set that a call returns, which a guard chooses a parameter from.
GuardElements(s, name, args) ==
  LET r == Completed(ModelCall(s, name, args)) IN
  IF ~IsObject(Val(r)) \/ O(r.s, Val(r)).class # "set" THEN Assert(FALSE, "tla-ts can't choose a parameter from a value other than a Set")
  ELSE [state |-> r.s, elements |-> Range(SelectSeq(O(r.s, Val(r)).slots.setData, LAMBDA e : e # Empty))]
\* The built-in methods that change the collection or array they're called on, as today's compiler
\* reads a step's changes: a step that calls one on what existed before it changes the state, as
\* one that writes does, even where the collection stays as it was.
Mutators ==
  {<<"Array", m>> : m \in {"copyWithin", "fill", "pop", "push", "reverse", "shift", "sort", "splice", "unshift"}}
  \cup {<<"Map", m>> : m \in {"clear", "delete", "set"}} \cup {<<"Set", m>> : m \in {"add", "clear", "delete"}}
  \cup {<<"WeakMap", m>> : m \in {"delete", "set"}} \cup {<<"WeakSet", m>> : m \in {"add", "delete"}}
\* The accessors of RegExp's legacy static properties, whose values a model's write count leaves
\* out, so a model stops where its code reads or sets one.
LegacyRegExpAccessors ==
  {<<"RegExp", m>> : m \in {"legacyInput", "legacySetInput", "legacyLastMatch", "legacyLastParen", "legacyLeftContext",
                            "legacyRightContext", "legacyParen1", "legacyParen2", "legacyParen3", "legacyParen4",
                            "legacyParen5", "legacyParen6", "legacyParen7", "legacyParen8", "legacyParen9"}}
ModelCallBuiltin(s, f, id, this, args, nt) ==
  IF id \in LegacyRegExpAccessors THEN Assert(FALSE, "tla-ts can't read or set a legacy static property of RegExp in a model, whose state leaves out what a match writes there") ELSE
  ProgramCallBuiltin(IF id \in Mutators /\ IsObject(this) /\ this.id <= s.writeMark.objects THEN [s EXCEPT !.written = TRUE] ELSE s,
                     f, id, this, args, nt)
RECURSIVE SetToSeq(_)
SetToSeq(set) == IF set = {} THEN <<>> ELSE LET x == CHOOSE x \in set : TRUE IN <<x>> \o SetToSeq(set \ {x})
NewArray(s, values) == LET a == CreateArrayFromList(s, values) IN [s |-> a.s, v |-> Val(a)]
NewRecord(s, pairs) ==
  LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      object == WithDataProps(O(o.s, Val(o)), pairs)
  IN [s |-> SetO(o.s, Val(o), object), v |-> Val(o)]
NewSet(s, values) ==
  LET o == OrdinaryCreateFromConstructor(s, Intrinsic(s, "Set"), "SetPrototype", "set", [setData |-> values])
  IN [s |-> o.s, v |-> Val(o)]
NewMap(s, entries) ==
  LET o == OrdinaryCreateFromConstructor(s, Intrinsic(s, "Map"), "MapPrototype", "map", [mapData |-> entries])
  IN [s |-> o.s, v |-> Val(o)]
\* A copy, in the state s, of the value v of the state from, which a check of a step reads as the
\* state before it: [s, v].
RECURSIVE CopyIn(_, _, _, _)
RECURSIVE CopyList(_, _, _, _)
CopyList(s, from, list, depth) ==
  IF list = <<>> THEN [s |-> s, args |-> <<>>]
  ELSE LET head == CopyIn(s, from, Head(list), depth)
           rest == CopyList(head.s, from, Tail(list), depth)
       IN [s |-> rest.s, args |-> <<head.v>> \o rest.args]
CopyIn(s, from, v, depth) ==
  IF depth > 64 THEN Assert(FALSE, "tla-ts can't copy an object that holds itself") ELSE
  IF ~IsObject(v) THEN [s |-> s, v |-> v] ELSE
  LET o == O(from, v)
      data(k) == o.props[PropBucket(k)][k].value
  IN CASE o.class = "array" ->
            LET length == NumToInt(data(Str(<<108, 101, 110, 103, 116, 104>>)).value)
                key(i) == Str(NumToString(NumFromInt(i - 1)))
                e == CopyList(s, from, [i \in 1..length |-> IF HasProp(o, key(i)) THEN data(key(i)) ELSE Undefined], depth + 1)
            IN NewArray(e.s, e.args)
       [] o.class = "set" ->
            LET e == CopyList(s, from, SelectSeq(o.slots.setData, LAMBDA x : x # Empty), depth + 1) IN NewSet(e.s, e.args)
       [] o.class = "map" ->
            LET entries == SelectSeq(o.slots.mapData, LAMBDA x : x # Empty)
                k == CopyList(s, from, [i \in DOMAIN entries |-> entries[i].key], depth + 1)
                e == CopyList(k.s, from, [i \in DOMAIN entries |-> entries[i].value], depth + 1)
            IN NewMap(e.s, [i \in DOMAIN entries |-> [key |-> k.args[i], value |-> e.args[i]]])
       [] o.class = "ordinary" /\ \A k \in Range(OwnKeysOf(o)) : data(k) # Absent ->
            LET keys == OwnKeysOf(o)
                e == CopyList(s, from, [i \in DOMAIN keys |-> data(keys[i])], depth + 1)
            IN NewRecord(e.s, [i \in DOMAIN keys |-> <<keys[i], e.args[i]>>])
       [] OTHER -> Assert(FALSE, "tla-ts can't copy this object of the state before a step yet")
\* The object of the state variables' values in from, the state before a step, made in s.
BeforeOf(s, from, names) ==
  LET values == CopyList(s, from, [i \in DOMAIN names |-> Val(BindingValue(from, names[i]))], 0)
  IN NewRecord(values.s, [i \in DOMAIN names |-> <<Str(names[i]), values.args[i]>>])`);

// The definitions of a model that read nothing of its file, the substitute for CallBuiltin among
// them, which the program of files that share it holds in place of each file's model, so that the
// modules they share call none of a file's.
export const SHARED_MODEL_DEFINITIONS = MODEL_DEFINITIONS.slice(
  MODEL_DEFINITIONS.indexOf("Mutators =="),
  MODEL_DEFINITIONS.indexOf("RECURSIVE SetToSeq(_)"),
);

const getUnits = (text: string) =>
  `<<${Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)).join(", ")}>>`;

const printText = (definition: Definition) => printDefinition(definition).join("\n");

const printExpression = (expression: Expression) =>
  printText({
    kind: "Operator",
    name: "X",
    params: [],
    body: expression,
    isLocal: false,
    isRecursive: false,
    location: expression.location,
  }).replace(/^X ==\s*/, "");

// The model value that stands for the value at index of the symmetric type set.
const getSymmetricName = (set: number, index: number) => `TsSymmetric${set + 1}v${index + 1}`;

// A lowered model's symmetric values: the model value of each value of a @symmetric type, which
// its lowered state holds in place of the string, and the permutations of each type's values,
// which TLC's SYMMETRY takes. A model without one has none.
const getSymmetricDefinitions = (symmetric: string[][]) => {
  const entries = symmetric.flatMap((values, set) =>
    values.map((value, index) => ({ name: getSymmetricName(set, index), units: getUnits(value) })),
  );
  return entries.length === 0
    ? ["SymmetricOf(u) == Empty", "SymmetricUnits(m) == <<>>", "SymmetricOrder == <<>>"]
    : [
        `CONSTANTS ${entries.map((entry) => entry.name).join(", ")}`,
        `SymmetricOf(u) ==\n  CASE ${entries.map((entry) => `u = ${entry.units} -> ${entry.name}`).join("\n    [] ")}\n    [] OTHER -> Empty`,
        `SymmetricUnits(m) ==\n  CASE ${entries.map((entry) => `m = ${entry.name} -> ${entry.units}`).join("\n    [] ")}`,
        `SymmetricOrder == <<${entries.map((entry) => entry.name).join(", ")}>>`,
        `SymmetricPerms == ${symmetric.map((values, set) => `Permutations({${values.map((_, index) => getSymmetricName(set, index)).join(", ")}})`).join(" \\cup ")}`,
      ];
};

// A lowered model's definitions of its bindings: the state the module's top level leaves, its
// declarative environment, ModelBase, and how a step's state materializes and lowers the bindings.
const getLoweredSteps = (names: string[]) => {
  const reset = (env: string) =>
    `[${env} EXCEPT ${names.map((name) => `!.b[${getUnits(name)}].value = Undefined`).join(", ")}]`;
  return [
    LOWERED_DEFINITIONS,
    "ModelRun == ApplyTo(ModelStart, InitialState)",
    "ModelEnv == E(ModelRun, ModelRun.globalEnv).declRec",
    `ModelBase == CanonicalState([ModelRun EXCEPT !.envs = HeapSet(@, ModelEnv, ${reset("E(ModelRun, ModelEnv)")}), !.written = FALSE, !.writeMark = [objects |-> 0, environments |-> 0]])`,
    `ModelInitial == [${names.map((name) => `${name} |-> LowerValue(ModelRun, E(ModelRun, ModelEnv).b[${getUnits(name)}].value, 0).v`).join(", ")}]`,
    `ModelState(m) ==\n  LET ${names.map((name, index) => `v${index + 1} == MaterializeValue(${index === 0 ? "ModelBase" : `v${index}.s`}, m.${name})`).join("\n      ")}\n  IN [v${names.length}.s EXCEPT !.envs = HeapSet(@, ModelEnv, [E(v${names.length}.s, ModelEnv) EXCEPT ${names.map((name, index) => `!.b[${getUnits(name)}].value = v${index + 1}.v`).join(", ")}])]`,
    `LowerModel(s) ==\n  LET env == E(s, ModelEnv)\n      ${names.map((name, index) => `l${index + 1} == LowerValue(s, env.b[${getUnits(name)}].value, 0)`).join("\n      ")}\n      ids == ${names.map((_, index) => `l${index + 1}.ids`).join(" \\o ")}\n  IN IF Cardinality(Range(ids)) # Len(ids) THEN LowerStop("an object that two places hold")\n     ELSE IF ~BaseKept(ModelBase, ModelEnv, s, ${reset("env")}) THEN LowerStop("a change outside the module's bindings")\n     ELSE [${names.map((name, index) => `${name} |-> l${index + 1}.v`).join(", ")}]`,
    "StepEnd(s) == LowerModel(s)",
    "StartState(s) == ModelStart(s)",
  ];
};

// A step that calls name with the arguments that convert makes, from the state s: no state where
// the call writes nothing that existed before it, and otherwise the state StepEnd makes of the
// state it ends in.
const STEP_OF = String.raw`StepOf(s, name, converted) ==
  LET r == Completed(ModelCall(converted.s, name, converted.args)) IN
  IF r.s.written THEN {StepEnd(r.s)} ELSE {}
\* The state that a check's call r, from s, leaves as a step, which a driver that calls the check
\* reaches whatever it returns: none where the call changes nothing that a later call may read.
ChangedOf(s, r) == IF IsChanged(s, r) THEN {StepEnd(r.s)} ELSE {}
\* A call of name that a check makes as a step, which stops where it throws, as the check does.
CheckStepOf(s, name, args) == ChangedOf(s, Completed(ModelCall(s, name, args)))
\* A call as a step of a check whose return type may be a boolean, which stops where it returns
\* false, as SettledOf does.
SettledStepOf(s, name, args) ==
  LET r == Completed(ModelCall(s, name, args)) IN
  IF Val(r) = False THEN Assert(FALSE, UnsettledText(name)) ELSE ChangedOf(s, r)`;

// How a check calls its function: whether the call returns true, or returns, or returns other than
// false, each of which stops where the call changes the state, or the states that the call leaves
// as a step, or, for an assumption, what it throws and the states it leaves.
type CheckKind =
  | "HoldsOf"
  | "ReturnsOf"
  | "SettledOf"
  | "CheckStepOf"
  | "SettledStepOf"
  | "AssumedOf";

// What a check of the kind gives of the native call n of the function name from the lowered state
// a[1], where the call doesn't bail. A lowered state holds only the module's bindings, so a call
// changes it where it leaves them other than they were.
const getNativeOutcome = (kind: CheckKind, name: string) => {
  const changed = String.raw`IF n.w /\ n.m # a[1] THEN {n.m} ELSE {}`;
  const settled = (rest: string) =>
    `IF n.v = False THEN Assert(FALSE, UnsettledText(${name})) ELSE ${rest}`;
  const outcomes: Record<CheckKind, string> = {
    HoldsOf: "n.v = True",
    ReturnsOf: "TRUE",
    SettledOf: settled("TRUE"),
    CheckStepOf: changed,
    SettledStepOf: settled(changed),
    AssumedOf: String.raw`[thrown |-> <<>>, changed |-> n.w /\ n.m # a[1]]`,
  };
  return outcomes[kind];
};

// The names that the model's steps bind in a LET, as a parameter, or as a bound after an export's
// definition, which no export may take as its definition's name, as TLA+ allows no LET to define
// one again: an export named x takes another.
const LOCAL_NAMES = new Set(
  (
    "listHead listRest listValues keyOrder choiceList converted constructed before s0 ka va ts " +
    "a e f g i j k m n r s t v x"
  ).split(" "),
);

// The function that the module gets appended that makes a callback of its table's keys and values.
const TABLE = "$tlaTsTable";

// Whether a domain is the set of records of one field, which a frame tags a set's values with, as
// [bigint |-> i] is a BigInt and [callback |-> t] a callback of the table t.
const isTagged = (domain: Expression, field: string) =>
  domain.kind === "SetMap" &&
  domain.expression.kind === "Record" &&
  domain.expression.fields.length === 1 &&
  domain.expression.fields[0].name === field;

// The constructor and the bounds of its arguments of a domain of the values that a constructor
// makes, [constructed |-> [name |-> args]]: a set of one, or the set of each list of arguments.
const getConstructed = (domain: Expression) => {
  const record =
    domain.kind === "SetMap"
      ? domain.expression
      : domain.kind === "SetEnumeration" && domain.elements.length === 1
        ? domain.elements[0]
        : undefined;
  const inner =
    record?.kind === "Record" &&
    record.fields.length === 1 &&
    record.fields[0].name === "constructed"
      ? record.fields[0].value
      : undefined;
  return inner?.kind === "Record" && inner.fields.length === 1
    ? { name: inner.fields[0].name, bounds: domain.kind === "SetMap" ? domain.bounds : [] }
    : undefined;
};

// Whether a domain's values hold a callback or a constructed value anywhere, which only JS.tla
// makes.
const holdsFunction = (node: unknown): boolean =>
  typeof node === "object" &&
  node !== null &&
  (("kind" in node &&
    (isTagged(node as Expression, "callback") ||
      getConstructed(node as Expression) !== undefined)) ||
    Object.values(node).some(holdsFunction));

// The global that holds the values the initial state chose for the state variables without an
// initializer, as the module's top level runs.
const INITIAL = "$tlaTsInitial";

// Today's names of the values that JavaScript has one of each of, as the model's constants.
const MODEL_VALUES = new Map([
  ["Null", "TsNull"],
  ["Undefined", "TsUndefined"],
]);

// An expression with each of today's model values by the model's name for it.
const renameModelValues = (expression: Expression): Expression =>
  JSON.parse(JSON.stringify(expression), (key, value: unknown) =>
    key === "name" && typeof value === "string" && MODEL_VALUES.has(value)
      ? MODEL_VALUES.get(value)
      : value,
  );

const getNames = (node: unknown, names = new Set<string>()): Set<string> => {
  if (Array.isArray(node)) node.forEach((inner) => getNames(inner, names));
  else if (typeof node === "object" && node !== null) {
    const record = node as Record<string, unknown>;
    if (record.kind === "Identifier" && typeof record.name === "string") names.add(record.name);
    if (record.kind === "Apply" && typeof record.operator === "string") names.add(record.operator);
    Object.values(record).forEach((inner) => getNames(inner, names));
  }
  return names;
};

const getDomainKey = (domain: Expression) => {
  const bound = new Map<string, number>();
  const addBound = (name: unknown) => {
    if (typeof name === "string" && !bound.has(name)) bound.set(name, bound.size);
  };
  JSON.stringify(domain, (key, value: unknown) => {
    if (key === "pattern" && typeof value === "object" && value !== null) {
      if ("name" in value) addBound(value.name);
      if ("names" in value && Array.isArray(value.names)) value.names.forEach(addBound);
    }
    return value;
  });
  return JSON.stringify(domain, (key, value: unknown) =>
    typeof value === "object" &&
    value !== null &&
    !("kind" in value) &&
    ("line" in value || "start" in value)
      ? undefined
      : (key === "name" || key === "operator") && typeof value === "string"
        ? (bound.get(value) ?? value)
        : key === "names" && Array.isArray(value)
          ? value.map((name: unknown) =>
              typeof name === "string" ? (bound.get(name) ?? name) : name,
            )
          : value,
  );
};

interface Application {
  name: string;
  args: string[];
}

interface Guard {
  // The function the module gets appended that gives the set a guard chooses a parameter from.
  name: string;
  // The parameters of the action that the guard reads, which the function takes in order.
  parameters: string[];
  // The native operator that gives the set, if the lowered model has one.
  native: string | undefined;
}

interface Converter {
  // The definition of an operator of a state and a TLA+ value of the domain, which gives the state
  // and the JavaScript value that the value stands for.
  name: string;
  // The definition of an operator of a TLA+ value of the domain, Lower<name>, which gives the
  // lowered value of the JavaScript value that name makes, where it makes one that lowers.
  lowered: string | undefined;
}

// A model's code and its steps, which a spec checks once a program of its code compiles: the
// program of its file, or a program shared with other files, where the model's file is the one
// numbered file.
export interface ModelPlan {
  isScript: false;
  code: string;
  isModule: boolean;
  entries: ReadonlySet<string>;
  reads: string;
  isShareable: boolean;
  isAugmented: boolean;
  getSteps: (file: number) => string;
  // The modules besides the runtime that the model's code extends, and its assumptions, which a
  // program of its own compiles into its code.
  extensions: readonly string[];
  assumptions: readonly string[];
  finish: (compiled: JsTlaSpec, shared?: number) => JsTlaModel;
}

// The model of a TypeScript module, checked on JS.tla: one variable holds JS.tla's state after the
// module's top level, as model, the module's bindings lowered out of JS.tla's heap (see
// lowered.ts), where the module lets it, or else as heap, the canonical state. Each exported
// function that today's compiler makes an action calls the function through JS.tla with the
// arguments that today's compiler chooses, natively where it can (see native.ts). Invariants,
// properties, and the other checks call the functions they name. A trace shows each state
// variable as today's compiler does.
export const planModel = (
  source: string,
  fileName: string,
  runtime: JsTlaRuntime,
  library?: Library,
  // Whether the state may lower out of JS.tla's heap, which a test turns off to check the heap.
  isLowerable = true,
  // The most values that TLC puts in a set, as its -maxSetSize sets it.
  setBound?: number,
  system = getHostSystem(),
): ModelPlan | JsTlaScript => {
  // The module's text with its JSX the calls it compiles to, which the steps run.
  const text = getJsxText(fileName, source, system);
  const file = parseFile(fileName, text);
  // A model that imports files runs as the ES module it is, whose frame TypeScript's checker gives.
  // The names that the file's code reads, of which a host's global may be one.
  const identifiers = new Set<string>();
  const collect = (node: ts.Node): void => {
    if (ts.isIdentifier(node)) identifiers.add(node.text);
    ts.forEachChild(node, collect);
  };
  collect(file);
  // An ES module of Node's that reads a global of the host's, such as console or queueMicrotask,
  // which a script's realm lacks, runs as the module it is too.
  const hostGlobals = [
    ...runtime.realm.scriptGlobals,
    ...runtime.realm.moduleGlobals.map((global) => global.name),
  ];
  const isModule =
    file.statements.some(
      (statement) =>
        (ts.isImportDeclaration(statement) && statement.importClause?.isTypeOnly !== true) ||
        (ts.isExportDeclaration(statement) &&
          statement.moduleSpecifier !== undefined &&
          !statement.isTypeOnly),
    ) ||
    (getModuleFormat(fileName, text, system) === "module" &&
      hostGlobals.some((name) => identifiers.has(name)));
  // A CommonJS file whose exports name its functions, as exports.name = local does, runs as the
  // CommonJS module that Node loads, in Node's wrapper, whose scope its functions close over.
  const commonJsExports = getCommonJsExports(file);
  const commonJsFunctions = getCommonJsFunctions(file);
  const isCommonJs =
    (commonJsExports.size > 0 || commonJsFunctions.length > 0) &&
    getModuleFormat(fileName, text, system) === "commonjs";
  // The frame calls the functions that bindings name, and the plain ones that module.exports holds
  // without one, but no other.
  const unnamed =
    getModuleFormat(fileName, text, system) === "commonjs"
      ? findUnnamedCommonJsExport(file)
      : undefined;
  if (unnamed !== undefined) {
    throw new TlaTypeScriptError(
      `tla-ts can't check a function that ${unnamed.getText()} sets without a binding that names it, as exports.name = name names one`,
      unnamed,
    );
  }
  const today = frameModel(source, fileName, library, runtime.names, setBound, LOCAL_NAMES, system);
  if (today.isScript) {
    return { isScript: true, notes: today.notes, isAugmented: today.isAugmented };
  }
  const module = today.source;
  const config = parseConfig(today.config);
  // The binding of the function that each of the spec's names calls.
  const bindings = today.bindings;
  // A function that no binding names a step calls through module.exports, at its key there.
  const getBinding = (name: string) =>
    getUnits(`${today.properties.has(name) ? "module.exports." : ""}${bindings.get(name) ?? name}`);
  const definitions = new Map<string, Definition>(
    module.definitions.map((definition) => [definition.name, definition]),
  );
  const variables = new Set(module.variables.map((variable) => variable.name));
  // The module's exported functions, by name, with their parameters and tags.
  const exported = new Map<
    string,
    {
      parameters: string[];
      types: (ts.TypeNode | undefined)[];
      tags: Map<string, string>;
      node: ts.FunctionLikeDeclaration | ts.SignatureDeclaration;
    }
  >();
  // A function that a declaration's initializer gives, through parentheses and casts.
  const getFunction = (node: ts.Node | undefined): ts.FunctionLikeDeclaration | undefined =>
    node === undefined
      ? undefined
      : ts.isArrowFunction(node) || ts.isFunctionExpression(node)
        ? node
        : ts.isParenthesizedExpression(node) ||
            ts.isAsExpression(node) ||
            ts.isSatisfiesExpression(node) ||
            ts.isNonNullExpression(node)
          ? getFunction(node.expression)
          : undefined;
  // The local names that the module exports in a list of its own, or by name as CommonJS does.
  const listed = new Set([
    ...commonJsExports.values(),
    ...file.statements.flatMap((statement) =>
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map(
            (element) => element.propertyName?.getText() ?? element.name.text,
          )
        : [],
    ),
  ]);
  const getTags = (node: ts.Node) =>
    new Map(
      ts
        .getJSDocTags(node)
        .map((tag) => [
          tag.tagName.text,
          typeof tag.comment === "string" ? tag.comment.trim() : "",
        ]),
    );
  for (const statement of file.statements) {
    const isExported =
      ts.canHaveModifiers(statement) &&
      (ts.getModifiers(statement) ?? []).some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      );
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name !== undefined &&
      (isExported || listed.has(statement.name.text))
    ) {
      exported.set(statement.name.text, {
        parameters: statement.parameters.map((parameter) => parameter.name.getText()),
        types: statement.parameters.map((parameter) => parameter.type),
        tags: getTags(statement),
        node: statement,
      });
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        // A const whose type names a function that its initializer gives from elsewhere, or whose
        // type has the call signature that the frame calls.
        const fn =
          getFunction(declaration.initializer) ??
          (declaration.initializer !== undefined &&
          declaration.type !== undefined &&
          ts.isFunctionTypeNode(declaration.type)
            ? declaration.type
            : ts.isIdentifier(declaration.name)
              ? today.signatures.get(declaration.name.text)
              : undefined);
        if (
          fn !== undefined &&
          ts.isIdentifier(declaration.name) &&
          (isExported || listed.has(declaration.name.text))
        ) {
          exported.set(declaration.name.text, {
            parameters: fn.parameters.map((parameter) => parameter.name.getText()),
            types: fn.parameters.map((parameter) => parameter.type),
            tags: getTags(statement),
            node: fn,
          });
        }
      }
    }
  }
  // The name that a CommonJS module exports one of its functions as, whose scope is the module's:
  // a function that a binding names, or else one that no name of its own encloses.
  const commonJsExported =
    [...commonJsExports].find((entry) => exported.has(entry[1]))?.[0] ??
    commonJsFunctions.find(
      (commonJsFunction) =>
        !ts.isFunctionExpression(commonJsFunction.node) || commonJsFunction.node.name === undefined,
    )?.name ??
    "";
  today.properties.forEach((name) => {
    const found = commonJsFunctions.find(
      (commonJsFunction) => commonJsFunction.name === (bindings.get(name) ?? name),
    );
    if (found === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't find the exported function ${name}`);
    }
    exported.set(name, {
      parameters: found.node.parameters.map((parameter) => parameter.name.getText()),
      types: found.node.parameters.map((parameter) => parameter.type),
      tags: getTags(found.tagged),
      node: found.node,
    });
  });
  bindings.forEach((binding, name) => {
    if (today.variables.some((stateVariable) => stateVariable.name === name)) return;
    if (today.properties.has(name)) return;
    const found = exported.get(binding);
    if (found === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't find the exported function ${binding}`);
    }
    exported.set(name, found);
  });
  const steps: string[] = [];
  const appended: string[] = [];
  const entries = new Set<string>();
  let count = 0;
  const define = (prefix: string, text: (name: string) => string) => {
    count += 1;
    const name = `${prefix}${count}`;
    steps.push(text(name));
    return name;
  };
  // Today's definitions that a domain reads, which read no state, under names of their own.
  const copied = new Map<string, string>();
  const copyDefinitions = (expression: Expression): Expression => {
    for (const name of getNames(expression)) {
      const definition = definitions.get(name);
      if (definition === undefined || copied.has(name) || definition.kind !== "Operator") continue;
      copied.set(name, `Today${name}`);
      const body = copyDefinitions(definition.body);
      steps.push(printText({ ...definition, name: `Today${name}`, body: renameModelValues(body) }));
    }
    return JSON.parse(JSON.stringify(expression), (key, value: unknown) =>
      (key === "name" || key === "operator") && typeof value === "string" && copied.has(value)
        ? copied.get(value)
        : value,
    );
  };
  const isStateful = (expression: Expression, seen = new Set<string>()): boolean =>
    [...getNames(expression)].some((name) => {
      if (variables.has(name)) return true;
      const definition = definitions.get(name);
      if (definition === undefined || seen.has(name)) return false;
      seen.add(name);
      return isStateful(definition.body, seen);
    });
  // Whether an expression applies a definition of today's with parameters, today's TLA+ of a
  // function of the module, itself or through definitions it reads.
  const isComputed = (expression: Expression, seen = new Set<string>()): boolean =>
    [...getNames(expression)].some((name) => {
      const definition = definitions.get(name);
      if (definition?.kind !== "Operator" || seen.has(name)) return false;
      seen.add(name);
      return definition.params.length > 0 || isComputed(definition.body, seen);
    });
  // The converter of the values of a domain: TLA+'s values of today's model as JavaScript's.
  const converters = new Map<string, Converter>();
  // A parameter's type, where today's domain of it is an expression of no shape the converters
  // know, such as a helper's set of numbers, converts its values: a number, a string, or a
  // boolean.
  const PRIMITIVE_TYPES = new Map([
    [ts.SyntaxKind.NumberKeyword, "IntV(x)"],
    [ts.SyntaxKind.StringKeyword, "Str(StringUnits(x))"],
    [ts.SyntaxKind.BooleanKeyword, "Bool(x)"],
  ]);
  const getConverter = (domain: Expression, type?: ts.TypeNode): Converter => {
    const key = JSON.stringify(domain, (field, value: unknown) =>
      field === "location" ? undefined : value,
    );
    const known = converters.get(key);
    if (known !== undefined) return known;
    const name = createConverter(domain, type);
    const converter = { name, lowered: lowerings.get(name) };
    converters.set(key, converter);
    if (holdsFunction(domain)) opaque.add(name);
    return converter;
  };
  // The definitions of a constructor's call in a state with the arguments of the value x of a
  // domain of constructed values, whose completion r is.
  const getConstructedCall = (domain: Expression, state: string) => {
    const constructed = getConstructed(domain);
    const parts = (constructed?.bounds ?? []).map((bound) => getConverter(bound.set).name);
    entries.add(constructed?.name ?? "");
    return `${parts.map((part, index) => `e${index + 1} == ${part}(${index === 0 ? state : `e${index}.s`}, x.constructed.${constructed?.name}[${index + 1}])\n      `).join("")}r == ModelCall(${parts.length === 0 ? state : `e${parts.length}.s`}, ${getUnits(constructed?.name ?? "")}, <<${parts.map((_, index) => `e${index + 1}.v`).join(", ")}>>)`;
  };
  // An expression whose sets of constructed values hold only those that their constructors make,
  // in the state that the module's top level leaves: a list of arguments whose call throws makes
  // none.
  const filterConstructed = (expression: Expression): Expression =>
    JSON.parse(JSON.stringify(expression), (_, value: unknown) => {
      if (typeof value !== "object" || value === null || !("kind" in value)) return value;
      const set = value as Expression;
      if (getConstructed(set) === undefined) return value;
      const state = lowered === undefined ? "ModelStartState" : "ModelState(ModelInitial)";
      const operator = define(
        "Constructs",
        (name) => `${name}(x) ==\n  LET ${getConstructedCall(set, state)}\n  IN r.c.type # "throw"`,
      );
      const location = set.location;
      return {
        kind: "SetFilter",
        bound: { pattern: { kind: "Name", name: "constructed" }, set },
        predicate: {
          kind: "Apply",
          operator,
          args: [{ kind: "Identifier", name: "constructed", location }],
          location,
        },
        location,
      };
    });
  // The converters whose values hold a function, which no native call takes.
  const opaque = new Set<string>();
  // The lowered converter of each converter, by name, where the values it makes lower: its
  // lowered value, which LowerValue gives of the objects that the converter makes, built
  // directly, as a TLA+ value of its own.
  const lowerings = new Map<string, string | undefined>();
  const lowerAs = (name: string, text: string | undefined) => {
    lowerings.set(name, text === undefined ? undefined : `Lower${name}`);
    if (text !== undefined) steps.push(`Lower${name}(x) == ${text}`);
    return name;
  };
  const unsupported = (domain: Expression, type?: ts.TypeNode): string => {
    const primitive = type === undefined ? undefined : PRIMITIVE_TYPES.get(type.kind);
    if (primitive === undefined) {
      throw new TlaTypeScriptError(
        `tla-ts can't pass a value of ${printExpression(domain)} to a JS.tla model yet`,
      );
    }
    return lowerAs(
      define("Convert", (name) => `${name}(s, x) == [s |-> s, v |-> ${primitive}]`),
      primitive,
    );
  };
  const getUnion = (expression: Expression): Expression[] =>
    expression.kind === "Apply" && expression.operator === "\\cup"
      ? expression.args.flatMap(getUnion)
      : [expression];
  // The domain of the elements of a set of tuples: {<<>>}, {<<e>> : e \in D}, or D \X D, by its
  // text, or "" for the set of the empty tuple.
  const getTupleElements = (set: Expression): string | undefined =>
    set.kind === "SetEnumeration" &&
    set.elements.length === 1 &&
    set.elements[0].kind === "Tuple" &&
    set.elements[0].elements.length === 0
      ? ""
      : set.kind === "SetMap" &&
          set.expression.kind === "Tuple" &&
          set.expression.elements.length === 1 &&
          set.bounds.length === 1
        ? printExpression(set.bounds[0].set)
        : set.kind === "Product" &&
            set.factors.every(
              (factor) => printExpression(factor) === printExpression(set.factors[0]),
            )
          ? printExpression(set.factors[0])
          : undefined;
  // How the elements of a domain convert: "number", "string", "boolean", or the operator that
  // converts them.
  const getPrimitive = (element: Expression): string | undefined =>
    element.kind === "Number" ||
    (element.kind === "Apply" && element.operator === "-." && element.args[0].kind === "Number")
      ? "IntV(x)"
      : element.kind === "String"
        ? "Str(StringUnits(x))"
        : element.kind === "Identifier" && (element.name === "TRUE" || element.name === "FALSE")
          ? "Bool(x)"
          : undefined;
  // A list of TLA+ values as JavaScript values, each converted in turn.
  const defineList = (element: string) =>
    define(
      "ConvertList",
      (name) =>
        `RECURSIVE ${name}(_, _)\n${name}(s, listValues) ==\n  IF listValues = <<>> THEN [s |-> s, args |-> <<>>]\n  ELSE LET listHead == ${element}(s, Head(listValues))\n           listRest == ${name}(listHead.s, Tail(listValues))\n       IN [s |-> listRest.s, args |-> <<listHead.v>> \\o listRest.args]`,
    );
  const createConverter = (domain: Expression, type?: ts.TypeNode): string => {
    const plain = (body: string) =>
      lowerAs(
        define("Convert", (name) => `${name}(s, x) == [s |-> s, v |-> ${body}]`),
        body,
      );
    // The lowered text of converters whose lowered converters exist, or undefined.
    const lowered = (parts: Converter[], text: (names: string[]) => string) =>
      parts.every((part) => part.lowered !== undefined)
        ? text(parts.map((part) => part.lowered ?? ""))
        : undefined;
    if (domain.kind === "Identifier" && domain.name === "BOOLEAN") return plain("Bool(x)");
    if (domain.kind === "Apply" && domain.operator === "..") return plain("IntV(x)");
    if (isTagged(domain, "bigint")) return plain("BigInt(BigIntFromInt(x.bigint))");
    // A value that a constructor of the module makes: the constructor's call with its arguments,
    // which the domain's filter keeps to those that return.
    if (getConstructed(domain) !== undefined) {
      return lowerAs(
        define(
          "Convert",
          (name) =>
            `${name}(s, x) ==\n  LET ${getConstructedCall(domain, "s")}\n  IN IF r.c.type = "throw" THEN Assert(FALSE, "tla-ts can't construct a value whose constructor throws: " \\o ThrownText(r)) ELSE [s |-> r.s, v |-> Val(r)]`,
        ),
        undefined,
      );
    }
    // A callback, the record of its table: the function that the module gets appended makes it of
    // the table's keys and values, and returns the value at the key that its first argument is.
    if (isTagged(domain, "callback")) {
      const table = domain.kind === "SetMap" ? domain.bounds[0].set : domain;
      if (table.kind !== "FunctionSet") return unsupported(domain, type);
      const keys = getConverter(table.domain);
      const values = getConverter(table.range);
      if (!entries.has(TABLE)) {
        appended.push(
          `const ${TABLE} = (keys, values) => (key) => {\n  for (let index = 0; index < keys.length; index += 1) if (keys[index] === key) return values[index];\n  return undefined;\n};`,
        );
        entries.add(TABLE);
      }
      return lowerAs(
        define(
          "Convert",
          (name) =>
            `${name}(s, x) ==\n  LET keyOrder == SetToSeq(DOMAIN x.callback)\n      k == ${defineList(keys.name)}(s, keyOrder)\n      e == ${defineList(values.name)}(k.s, [i \\in DOMAIN keyOrder |-> x.callback[keyOrder[i]]])\n      ka == NewArray(e.s, k.args)\n      va == NewArray(ka.s, e.args)\n      r == Completed(ModelCall(va.s, ${getUnits(TABLE)}, <<ka.v, va.v>>))\n  IN [s |-> r.s, v |-> Val(r)]`,
        ),
        undefined,
      );
    }
    if (domain.kind === "Identifier") {
      const definition = definitions.get(domain.name);
      return definition?.kind === "Operator" && definition.params.length === 0
        ? createConverter(definition.body)
        : unsupported(domain, type);
    }
    // The empty object, as the empty function stands for it, which a domain of an object whose
    // fields are all optional holds.
    if (
      domain.kind === "SetEnumeration" &&
      domain.elements.length === 1 &&
      domain.elements[0].kind === "FunctionConstruction"
    ) {
      return lowerAs(
        define("Convert", (name) => `${name}(s, x) == NewRecord(s, <<>>)`),
        `[type |-> "lobject", keys |-> <<>>, vals |-> <<>>]`,
      );
    }
    if (domain.kind === "SetEnumeration") {
      const primitives = domain.elements.flatMap((element) =>
        element.kind === "Identifier" && MODEL_VALUES.has(element.name)
          ? []
          : [getPrimitive(element)],
      );
      const kinds = new Set(primitives);
      if (kinds.size > 1 || kinds.has(undefined)) return unsupported(domain, type);
      const names = new Set(
        domain.elements.flatMap((element) => (element.kind === "Identifier" ? [element.name] : [])),
      );
      const primitive = [...kinds][0] ?? "Undefined";
      return plain(
        `${names.has("Null") ? "IF x = TsNull THEN Null ELSE " : ""}${names.has("Undefined") ? "IF x = TsUndefined THEN Undefined ELSE " : ""}${primitive}`,
      );
    }
    if (domain.kind === "Product") {
      const factors = domain.factors.map((factor) => getConverter(factor));
      return lowerAs(
        define(
          "Convert",
          (name) =>
            `${name}(s, x) ==\n  LET ${factors.map((factor, index) => `e${index + 1} == ${factor.name}(${index === 0 ? "s" : `e${index}.s`}, x[${index + 1}])`).join("\n      ")}\n  IN NewArray(e${factors.length}.s, <<${factors.map((_, index) => `e${index + 1}.v`).join(", ")}>>)`,
        ),
        lowered(
          factors,
          (names) =>
            `[type |-> "larray", elems |-> <<${names.map((name, index) => `${name}(x[${index + 1}])`).join(", ")}>>]`,
        ),
      );
    }
    if (domain.kind === "RecordSet") {
      const fields = domain.fields.map((field) => ({
        name: field.name,
        converter: getConverter(field.value),
      }));
      // An object's keys come in the order NewRecord adds them, as no field names an index.
      return lowerAs(
        define(
          "Convert",
          (name) =>
            `${name}(s, x) ==\n  LET ${fields.map((field, index) => `e${index + 1} == ${field.converter.name}(${index === 0 ? "s" : `e${index}.s`}, x.${field.name})`).join("\n      ")}\n  IN NewRecord(e${fields.length}.s, <<${fields.map((field, index) => `<<Str(${getUnits(field.name)}), e${index + 1}.v>>`).join(", ")}>>)`,
        ),
        fields.some((field) => isIndexKey(field.name))
          ? undefined
          : lowered(
              fields.map((field) => field.converter),
              (names) =>
                `[type |-> "lobject", keys |-> <<${fields.map((field) => getUnits(field.name)).join(", ")}>>, vals |-> ${fields.length === 0 ? "<<>>" : fields.map((field, index) => `(${getUnits(field.name)} :> ${names[index]}(x.${field.name}))`).join(" @@ ")}]`,
            ),
      );
    }
    // Arrays up to a length: UNION {[1 .. length -> D] : length \in L}.
    if (
      domain.kind === "Apply" &&
      domain.operator === "UNION" &&
      domain.args[0].kind === "SetMap" &&
      domain.args[0].expression.kind === "FunctionSet"
    ) {
      const set = domain.args[0].expression;
      const range = getConverter(set.range);
      const isArray = set.domain.kind === "Apply" && set.domain.operator === "..";
      // Maps: UNION {[keys -> V] : keys \in SUBSET K}.
      const bound = domain.args[0].bounds[0];
      const keys =
        !isArray && bound.set.kind === "Apply" && bound.set.operator === "SUBSET"
          ? getConverter(bound.set.args[0])
          : undefined;
      if (!isArray && keys === undefined) return unsupported(domain, type);
      return lowerAs(
        define("Convert", (name) =>
          keys === undefined
            ? `${name}(s, x) ==\n  LET e == ${defineList(range.name)}(s, x) IN NewArray(e.s, e.args)`
            : `${name}(s, x) ==\n  LET keyOrder == SetToSeq(DOMAIN x)\n      k == ${defineList(keys.name)}(s, keyOrder)\n      e == ${defineList(range.name)}(k.s, [i \\in DOMAIN keyOrder |-> x[keyOrder[i]]])\n  IN NewMap(e.s, [i \\in DOMAIN keyOrder |-> [key |-> k.args[i], value |-> e.args[i]]])`,
        ),
        keys === undefined
          ? lowered(
              [range],
              (names) => `[type |-> "larray", elems |-> [i \\in DOMAIN x |-> ${names[0]}(x[i])]]`,
            )
          : lowered(
              [keys, range],
              (names) =>
                `LET keyOrder == SetToSeq(DOMAIN x) IN [type |-> "lmap", keys |-> [i \\in DOMAIN keyOrder |-> ${names[0]}(keyOrder[i])], vals |-> [i \\in DOMAIN keyOrder |-> ${names[1]}(x[keyOrder[i]])]]`,
            ),
      );
    }
    // Arrays up to a length of one element type, as a union of sets of tuples.
    const union = getUnion(domain);
    const tuples = union.map(getTupleElements);
    const elements = new Set(tuples.filter((element) => element !== ""));
    if (
      union.length > 1 &&
      tuples.every((element) => element !== undefined) &&
      elements.size === 1
    ) {
      const part = union.find((inner) => getTupleElements(inner) !== "");
      const elementDomain =
        part?.kind === "SetMap"
          ? part.bounds[0].set
          : part?.kind === "Product"
            ? part.factors[0]
            : undefined;
      if (elementDomain !== undefined) {
        const element = getConverter(elementDomain);
        return lowerAs(
          define(
            "Convert",
            (name) =>
              `${name}(s, x) ==\n  LET e == ${defineList(element.name)}(s, x) IN NewArray(e.s, e.args)`,
          ),
          lowered(
            [element],
            (names) => `[type |-> "larray", elems |-> [i \\in DOMAIN x |-> ${names[0]}(x[i])]]`,
          ),
        );
      }
    }
    // A union, such as a discriminated union of record sets or a literal's set with undefined:
    // each value by the set it's in, which TLC compares it with, as today's domain is of values
    // it can compare.
    if (domain.kind === "Apply" && domain.operator === "\\cup") {
      const parts = getUnion(domain).map((arg) => ({
        set: printExpression(renameModelValues(arg)),
        converter: getConverter(arg),
      }));
      // TLC evaluates each set once as a constant. They share a line, keeping ProgramCode's lines.
      const union = define("Convert", (name) => {
        const sets = parts
          .slice(0, -1)
          .map((part, index) => `${name}In${index + 1} == ${part.set}`);
        return `${sets.join(" ")}\n${name}(s, x) == ${parts.map((part, index) => (index === parts.length - 1 ? `${part.converter.name}(s, x)` : `IF x \\in ${name}In${index + 1} THEN ${part.converter.name}(s, x) ELSE `)).join("")}`;
      });
      return lowerAs(
        union,
        lowered(
          parts.map((part) => part.converter),
          (names) =>
            names
              .map((name, index) =>
                index === names.length - 1
                  ? `${name}(x)`
                  : `IF x \\in ${union}In${index + 1} THEN ${name}(x) ELSE `,
              )
              .join(""),
        ),
      );
    }
    if (domain.kind === "Apply" && domain.operator === "SUBSET") {
      const element = getConverter(domain.args[0]);
      return lowerAs(
        define(
          "Convert",
          (name) =>
            `${name}(s, x) ==\n  LET e == ${defineList(element.name)}(s, SetToSeq(x)) IN NewSet(e.s, e.args)`,
        ),
        lowered(
          [element],
          (names) =>
            `LET keyOrder == SetToSeq(x) IN [type |-> "lset", elems |-> [i \\in DOMAIN keyOrder |-> ${names[0]}(keyOrder[i])]]`,
        ),
      );
    }
    return unsupported(domain, type);
  };

  const notes = [...today.notes];
  // The guards that choose a parameter from a set, by action and parameter: the function the
  // module gets appended, which returns the set from the parameters its guard reads.
  const getGuard = (action: string, parameter: string) => {
    const definition = exported.get(action);
    const body =
      definition === undefined || !("body" in definition.node) ? undefined : definition.node.body;
    const statement =
      body !== undefined && ts.isBlock(body)
        ? body.statements.find(
            (candidate) =>
              ts.isIfStatement(candidate) &&
              ts.isPrefixUnaryExpression(candidate.expression) &&
              candidate.expression.operator === ts.SyntaxKind.ExclamationToken &&
              (() => {
                const operand = ts.isParenthesizedExpression(candidate.expression.operand)
                  ? candidate.expression.operand.expression
                  : candidate.expression.operand;
                return (
                  ts.isCallExpression(operand) &&
                  ts.isPropertyAccessExpression(operand.expression) &&
                  operand.expression.name.text === "has" &&
                  operand.arguments.length === 1 &&
                  operand.arguments[0].getText() === parameter
                );
              })(),
          )
        : undefined;
    if (statement === undefined || definition === undefined || !ts.isIfStatement(statement)) {
      throw new TlaTypeScriptError(
        `tla-ts can't find the guard that chooses ${action}'s parameter ${parameter}`,
      );
    }
    const condition = statement.expression;
    const operand =
      ts.isPrefixUnaryExpression(condition) && ts.isParenthesizedExpression(condition.operand)
        ? condition.operand.expression
        : ts.isPrefixUnaryExpression(condition)
          ? condition.operand
          : condition;
    const set =
      ts.isCallExpression(operand) && ts.isPropertyAccessExpression(operand.expression)
        ? operand.expression.expression
        : operand;
    const read = new Set<string>();
    const visit = (node: ts.Node): void => {
      if (ts.isIdentifier(node)) read.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(set);
    const parameters = definition.parameters.filter((name) => read.has(name));
    const name = `$tlaTsGuard${appended.length}`;
    appended.push(`const ${name} = (${parameters.join(", ")}) => ${set.getText()};`);
    entries.add(name);
    // A lowered model evaluates the set natively, as the function does, where it can.
    return { name, parameters, native: native?.getExpressionOperator(set, parameters) };
  };
  // The native call of an action's guard in the lowered state model, with the parameters it reads
  // of the values given, converted and lowered, or undefined.
  const getNativeGuardCall = (
    action: string,
    guard: Guard,
    model: string,
    values: (index: number) => string,
  ) => {
    const parameters = exported.get(action)?.parameters ?? [];
    const args = guard.parameters.map((name) => {
      const index = parameters.indexOf(name);
      const converter = boundConverters.get(`${action} ${index}`);
      const lowering = converter === undefined ? undefined : lowerings.get(converter);
      return lowering === undefined ? undefined : `${lowering}(${values(index)})`;
    });
    return guard.native === undefined || args.some((arg) => arg === undefined)
      ? undefined
      : `${guard.native}(${[model, "FALSE", ...args].join(", ")})`;
  };
  // An expression of today's spec with the parts that read today's state variables in their
  // place: the set a guard chooses a parameter from, which the module's function gives. The names
  // of the model's own definitions stay, which the model defines its own way.
  const KEPT = new Set(["Init", "Next", "vars", "Spec"]);
  const isKept = (name: string) => KEPT.has(name) || exported.has(name);
  const rewriteGuards = (expression: Expression, application?: Application): Expression => {
    switch (expression.kind) {
      case "Or":
      case "And":
        return {
          ...expression,
          operands: expression.operands.map((operand) => rewriteGuards(operand, application)),
        };
      case "Exists":
      case "Forall": {
        const inner = application ?? getApplication(expression.body);
        return {
          ...expression,
          bounds: expression.bounds.map((bound) => rewriteBound(bound, inner)),
          body: rewriteGuards(expression.body, inner),
        };
      }
      case "WeakFairness":
      case "StrongFairness":
        return {
          ...expression,
          action: rewriteGuards(
            expression.action,
            application ?? getApplication(expression.action),
          ),
        };
      case "BoxAction":
      case "AngleAction":
        return { ...expression, action: rewriteGuards(expression.action, application) };
      case "Always":
      case "Eventually":
      case "Unchanged":
        return { ...expression, expression: rewriteGuards(expression.expression, application) };
      case "Identifier":
        if (isKept(expression.name)) return expression;
        break;
      case "Apply":
        if (isKept(expression.operator)) {
          return {
            ...expression,
            args: expression.args.map((arg) => rewriteGuards(arg, application)),
          };
        }
        // A fairness condition that a guard checks: proc \in set.
        if (
          expression.operator === "\\in" &&
          application !== undefined &&
          expression.args[0].kind === "Identifier" &&
          isStateful(expression.args[1])
        ) {
          return {
            ...expression,
            args: [expression.args[0], getGuardDomain(application, expression.args[0].name)],
          };
        }
        break;
      default:
        break;
    }
    if (isStateful(expression)) {
      throw new TlaTypeScriptError(
        `tla-ts can't read today's state in ${printExpression(expression)} on JS.tla yet`,
      );
    }
    return filterConstructed(copyDefinitions(renameModelValues(expression)));
  };
  // The exported function that an action or a fairness condition applies, with the names it
  // passes as arguments.
  const getApplication = (expression: Expression): Application | undefined =>
    expression.kind === "Apply" && exported.has(expression.operator)
      ? {
          name: expression.operator,
          args: expression.args.map((arg) => (arg.kind === "Identifier" ? arg.name : "")),
        }
      : expression.kind === "Identifier" && exported.has(expression.name)
        ? { name: expression.name, args: [] }
        : expression.kind === "And"
          ? expression.operands.map(getApplication).find((found) => found !== undefined)
          : expression.kind === "Exists" || expression.kind === "Forall"
            ? getApplication(expression.body)
            : expression.kind === "WeakFairness" || expression.kind === "StrongFairness"
              ? getApplication(expression.action)
              : undefined;
  // The names today's action binds its parameters to, by the module's parameter names.
  const actionParameters = new Map<string, string[]>();
  const getGuardDomain = (application: Application, bound: string): Expression => {
    const action = application.name;
    const parameters = application.args;
    const position = parameters.indexOf(bound);
    const parameter = exported.get(action)?.parameters[position];
    if (parameter === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't tell which parameter of ${action} ${bound} is`);
    }
    const guard = getGuard(action, parameter);
    // A parameter that the guard reads converts from its domain, or, where an earlier guard that
    // reads no parameter chose it, is the element of that guard's set that shows as its value.
    const read = guard.parameters.map((name) => {
      const index = exported.get(action)?.parameters.indexOf(name) ?? -1;
      const choice = guardChoices.get(`${action} ${index}`);
      return {
        bound: parameters[index],
        converter: boundConverters.get(`${action} ${index}`),
        choice: choice?.parameters.length === 0 ? choice : undefined,
      };
    });
    if (read.some((entry) => entry.converter === undefined && entry.choice === undefined)) {
      throw new TlaTypeScriptError(
        `tla-ts can't pass the parameters that ${action}'s guard reads to JS.tla yet`,
      );
    }
    const getRead = (entry: (typeof read)[number], index: number) => {
      const previous = index === 0 ? getState("a[1]") : `e${index}.s`;
      return entry.choice === undefined
        ? `e${index + 1} == ${entry.converter}(${previous}, a[${index + 2}])`
        : `c${index + 1} == GuardElements(${previous}, ${getUnits(entry.choice.name)}, <<>>)\n      e${index + 1} == [s |-> c${index + 1}.state, v |-> CHOOSE e \\in c${index + 1}.elements : Shown(c${index + 1}.state, e, 0) = a[${index + 2}]]`;
    };
    const jsTla = define(
      "GuardDomain",
      (name) =>
        `${name}(a) ==\n  LET ${read.map(getRead).join("\n      ")}${read.length === 0 ? "" : "\n     "} g == GuardElements(${read.length === 0 ? getState("a[1]") : `e${read.length}.s`}, ${getUnits(guard.name)}, <<${read.map((_, index) => `e${index + 1}.v`).join(", ")}>>)\n  IN {Shown(g.state, e, 0) : e \\in g.elements}`,
    );
    // A Set of primitives that the guard gives natively shows its elements as JS.tla's do, which
    // no state's objects decide.
    const nativeGuard = getNativeGuardCall(action, guard, "a[1]", (index) => {
      const at = guard.parameters.indexOf(exported.get(action)?.parameters[index] ?? "");
      return `a[${at + 2}]`;
    });
    const operator =
      nativeGuard === undefined
        ? jsTla
        : define(
            "NativeGuardDomain",
            (name) =>
              `${name}(a) ==\n  LET n == ${nativeGuard} IN\n  IF n.type # "bail" /\\ n.v.type = "lset" /\\ LPrimitives(n.v) THEN {Shown(ModelBase, e, 0) : e \\in Range(n.v.elems)} ELSE ${jsTla}(a)`,
          );
    guardChoices.set(`${action} ${position}`, guard);
    return {
      kind: "Apply",
      operator: "ApplyTo",
      args: [
        { kind: "Identifier", name: operator, location: module.location },
        {
          kind: "Tuple",
          elements: [
            { kind: "Identifier", name: variable, location: module.location },
            ...read.map((entry) => ({
              kind: "Identifier" as const,
              name: entry.bound,
              location: module.location,
            })),
          ],
          location: module.location,
        },
      ],
      location: module.location,
    };
  };
  // The converter of each action's parameter by "action position", from the domain today's Next
  // chooses it from, and the guards that choose a parameter from a set instead.
  const boundConverters = new Map<string, string>();
  const guardChoices = new Map<string, Guard>();
  const rewriteBound = (bound: Bound, application: Application | undefined): Bound => {
    if (bound.pattern.kind !== "Name" || application === undefined) {
      throw new TlaTypeScriptError("tla-ts can't bind these parameters on JS.tla yet");
    }
    const name = bound.pattern.name;
    const position = application.args.indexOf(name);
    // A set that today's state or a function of the module gives is the set that the action's
    // guard gives, as JS.tla evaluates the module's code, rather than today's TLA+ of it.
    if (isStateful(bound.set) || isComputed(bound.set)) {
      return { ...bound, set: getGuardDomain(application, name) };
    }
    if (position >= 0) {
      boundConverters.set(
        `${application.name} ${position}`,
        getConverter(bound.set, exported.get(application.name)?.types[position]).name,
      );
    }
    return { ...bound, set: rewriteGuards(bound.set, application) };
  };

  // The actions: each of today's definitions that Next applies, by its parameters.
  const next = definitions.get("Next");
  const terminating = [...exported]
    .filter((entry) => entry[1].tags.has("terminating"))
    .map((entry) => entry[0]);
  const findApplied = (expression: Expression): void => {
    if (expression.kind === "Identifier" && terminating.includes(expression.name)) return;
    if (expression.kind === "Apply" && exported.has(expression.operator)) {
      actionParameters.set(
        expression.operator,
        expression.args.map((arg) => (arg.kind === "Identifier" ? arg.name : "")),
      );
    } else if (expression.kind === "Identifier" && exported.has(expression.name)) {
      actionParameters.set(expression.name, []);
    } else if (expression.kind === "Or" || expression.kind === "And") {
      expression.operands.forEach(findApplied);
    } else if (expression.kind === "Exists") findApplied(expression.body);
  };
  if (next?.kind === "Operator") findApplied(next.body);
  const actions = [...actionParameters];
  // The state variables that start at every value of their type, and the predicates the initial
  // states satisfy.
  const init = definitions.get("Init");
  const conjuncts =
    init?.kind !== "Operator" ? [] : init.body.kind === "And" ? init.body.operands : [init.body];
  const choices = conjuncts.flatMap((conjunct) =>
    conjunct.kind === "Apply" &&
    conjunct.operator === "\\in" &&
    conjunct.args[0].kind === "Identifier" &&
    variables.has(conjunct.args[0].name)
      ? [{ name: conjunct.args[0].name, domain: conjunct.args[1] }]
      : [],
  );
  // A model without state variables or actions checks its functions in the state its module's top
  // level leaves, which no step compares with another, so it keeps it as it is, and has states only
  // where a call of one changes what existed.
  const isStateless = module.variables.length === 0 && actions.length === 0;
  const isAsync = /\b(?:async|Promise|then|setTimeout)\b/.test(text);
  // The bindings that the state lowers out of JS.tla's heap, where the module lets it (see
  // lowered.ts), whose variable model holds them, and otherwise the variable heap holds JS.tla's
  // state. A step's or a check's JS.tla state is what the variable's value gives.
  // A state variable that TLA+ names otherwise than its binding keeps its state on the heap, whose
  // steps read it by the binding's name.
  const isRenamed = today.variables.some((stateVariable) => bindings.has(stateVariable.name));
  const lowered =
    isAsync || isModule || isCommonJs || !isLowerable || isRenamed
      ? undefined
      : getLoweredBindings(file, new Set(choices.map((choice) => choice.name)));
  const variable = lowered === undefined ? "heap" : "model";
  const getState = (state: string) => (lowered === undefined ? state : `ModelState(${state})`);
  // A symmetric model's states hold its symmetric values as model values, which only its lowered
  // state does, and which its functions' native calls don't read. A symmetry can hide a temporal
  // property's violation, as TLC warns.
  const symmetric = today.symmetric;
  if (symmetric.length > 0 && lowered === undefined) {
    throw new TlaTypeScriptError(
      "tla-ts can't check a symmetric model whose state JS.tla keeps on its heap yet",
    );
  }
  if (symmetric.length > 0 && config.properties.length > 0) {
    throw new TlaTypeScriptError("tla-ts can't check a symmetric model's temporal properties");
  }
  // A lowered model's functions run natively where they can, and on JS.tla where that bails.
  const native =
    lowered === undefined || symmetric.length > 0 ? undefined : getNativeFunctions(file, lowered);
  // The native call of a function in the lowered state model, with the arguments of the values
  // given, converted and lowered, or undefined where the function runs on JS.tla only.
  // A call of one function with another's arguments, as a property's target takes its own.
  const getNativeCall = (
    name: string,
    model: string,
    values: (index: number) => string,
    argumentsOf = name,
  ) => {
    const operator = native?.getOperator(name);
    const parameters = exported.get(argumentsOf)?.parameters ?? [];
    // A parameter that a guard chooses is the element of the guard's native Set that shows as the
    // value given, and the call bails where the guard bails or no element does.
    const args = parameters.map((_, index) => {
      const guard = guardChoices.get(`${argumentsOf} ${index}`);
      const converter = boundConverters.get(`${argumentsOf} ${index}`);
      if (guard !== undefined) {
        const call = getNativeGuardCall(argumentsOf, guard, model, values);
        return call === undefined
          ? undefined
          : `LET g == ${call} IN IF g.type = "bail" \\/ g.v.type # "lset" \\/ ~LPrimitives(g.v) \\/ ~\\E e \\in Range(g.v.elems) : Shown(ModelBase, e, 0) = ${values(index)} THEN LBail ELSE CHOOSE e \\in Range(g.v.elems) : Shown(ModelBase, e, 0) = ${values(index)}`;
      }
      return converter === undefined || opaque.has(converter)
        ? undefined
        : lowerings.get(converter) !== undefined
          ? `${lowerings.get(converter)}(${values(index)})`
          : `LowerConverted(${converter}(ModelBase, ${values(index)}))`;
    });
    if (operator === undefined || args.some((arg) => arg === undefined)) return undefined;
    const names = args.map((_, index) => `nva${index + 1}`);
    const call = `${operator}(${[model, "FALSE", ...names].join(", ")})`;
    return args.length === 0
      ? call
      : `(LET ${args.map((arg, index) => `${names[index]} == ${arg}`).join("\n      ")}\n  IN IF ${names.map((name) => `${name}.type = "bail"`).join(" \\/ ")} THEN LBail ELSE ${call})`;
  };
  // A step's or a check's arguments, converted in turn from a[1], the state, with the
  // parameters' values from a[2] on.
  const getArguments = (action: string, state: string, values: (position: number) => string) => {
    const parameters = exported.get(action)?.parameters ?? [];
    return parameters.length === 0
      ? `[s |-> ${state}, args |-> <<>>]`
      : `LET ${parameters
          .map((_, index) => {
            const choice = guardChoices.get(`${action} ${index}`);
            const converter = boundConverters.get(`${action} ${index}`);
            const previous = index === 0 ? state : `e${index}.s`;
            return choice !== undefined
              ? `g${index + 1} == GuardElements(${previous}, ${getUnits(choice.name)}, <<${choice.parameters.map((name) => `e${parameters.indexOf(name) + 1}.v`).join(", ")}>>)\n      e${index + 1} == [s |-> ${previous}, v |-> CHOOSE e \\in g${index + 1}.elements : Shown(g${index + 1}.state, e, 0) = ${values(index)}]`
              : converter === undefined
                ? (() => {
                    throw new TlaTypeScriptError(
                      `tla-ts can't tell the domain of ${action}'s parameter ${parameters[index]}`,
                    );
                  })()
                : `e${index + 1} == ${converter}(${previous}, ${values(index)})`;
          })
          .join(
            "\n      ",
          )}\n  IN [s |-> e${parameters.length}.s, args |-> <<${parameters.map((_, index) => `e${index + 1}.v`).join(", ")}>>]`;
  };
  const rewrittenNext = next?.kind === "Operator" ? rewriteGuards(next.body) : undefined;
  for (const [action, bounds] of actions) {
    entries.add(bindings.get(action) ?? action);
    const step = define(
      "Step",
      (name) =>
        `${name}(a) ==\n  LET s == StepStart(${getState("a[1]")})\n      converted == ${getArguments(action, "s", (index) => `a[${index + 2}]`).replaceAll("\n", "\n      ")}\n  IN StepOf(s, ${getBinding(action)}, converted)`,
    );
    const nativeCall = getNativeCall(action, "a[1]", (index) => `a[${index + 2}]`);
    const run =
      nativeCall === undefined
        ? step
        : define(
            "NativeStep",
            (name) =>
              `${name}(a) ==\n  LET n == ${nativeCall} IN\n  IF n.type = "bail" THEN ${step}(a) ELSE IF n.w THEN {n.m} ELSE {}`,
          );
    steps.push(
      `${action}${bounds.length === 0 ? "" : `(${bounds.join(", ")})`} == ${variable}' \\in ApplyTo(${run}, <<${variable}${bounds.map((bound) => `, ${bound}`).join("")}>>)`,
    );
  }
  const addCheckedFunction = (name: string, bounds: Bound[]) => {
    entries.add(bindings.get(name) ?? name);
    const names = bounds.map((bound) => (bound.pattern.kind === "Name" ? bound.pattern.name : ""));
    const converters = bounds.map((bound) => getConverter(bound.set).name);
    converters.forEach((converter, index) => boundConverters.set(`${name} ${index}`, converter));
    actionParameters.set(name, names);
    return converters;
  };
  // A check of a function's result at a state: whether it holds, or only that it returns, or the
  // states that its call leaves as a step.
  const defineCheck = (name: string, kind: CheckKind, bounds: Bound[]) => {
    addCheckedFunction(name, bounds);
    const operator = define(
      "Check",
      (operatorName) =>
        `${operatorName}(a) ==\n  LET converted == ${getArguments(name, `StepStart(${getState("a[1]")})`, (index) => `a[${index + 2}]`).replaceAll("\n", "\n      ")}\n  IN ${kind}(converted.s, ${getBinding(name)}, converted.args)`,
    );
    const nativeCall = getNativeCall(name, "a[1]", (index) => `a[${index + 2}]`);
    const checked =
      nativeCall === undefined
        ? operator
        : define(
            "NativeCheck",
            (operatorName) =>
              `${operatorName}(a) ==\n  LET n == ${nativeCall} IN\n  IF n.type = "bail" THEN ${operator}(a) ELSE ${getNativeOutcome(kind, getBinding(name))}`,
          );
    return (state: string, values: string[]) =>
      `ApplyTo(${checked}, <<${[state, ...values].join(", ")}>>)`;
  };
  // The bounds that today's check of a function quantifies its parameters over, the first ones
  // of its \A, as many as the function's parameters.
  const findBounds = (name: string, expression: Expression | undefined) => {
    const count = exported.get(name)?.parameters.length ?? 0;
    const collect = (inner: Expression | undefined, found: Bound[]): Bound[] =>
      found.length >= count || inner?.kind !== "Forall"
        ? found
        : collect(inner.body, [...found, ...inner.bounds]);
    const bounds = collect(expression, []);
    return bounds.length < count ? undefined : bounds.slice(0, count);
  };
  const getBounds = (name: string, expression: Expression | undefined): Bound[] => {
    const bounds = findBounds(name, expression);
    if (bounds === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't find the domains of ${name}'s parameters`);
    }
    return bounds;
  };
  const quantify = (bounds: Bound[], body: string) =>
    bounds.length === 0
      ? body
      : `\\A ${bounds.map((bound) => `${bound.pattern.kind === "Name" ? bound.pattern.name : ""} \\in ${printExpression(rewriteGuards(bound.set))}`).join(", ")} : ${body}`;
  const boundNames = (bounds: Bound[]) =>
    bounds.map((bound) => (bound.pattern.kind === "Name" ? bound.pattern.name : ""));
  // Invariants, and the checks that only call a function, which today's spec defines as
  // \A bounds : LET result == ... IN result = result, or result_2 where the body names result.
  const isCallCheck = (expression: Expression | undefined): boolean =>
    expression?.kind === "Forall"
      ? isCallCheck(expression.body)
      : expression?.kind === "Let" &&
        expression.body.kind === "Apply" &&
        expression.body.operator === "=" &&
        expression.definitions.some((definition) => /^result(_\d+)?$/.test(definition.name));
  // The state the module's top level leaves, lowered where the module lets it, in which a model
  // without state checks its functions as it starts, and any model its assumptions.
  const started = lowered === undefined ? "ModelStartState" : "ModelInitial";
  const defined = new Set<string>();
  // The definition that the ASSUME of each check names, where the check's own name names another:
  // a model without state checks its functions again in each state that a call of one leaves, in
  // an invariant or a step of the check's name.
  const assumedNames = new Map<string, string>();
  const defineAssumed = (name: string, body: string) => {
    if (!isStateless) {
      steps.push(`${name} == ${body}`);
      return;
    }
    assumedNames.set(
      name,
      define("Assumed", (operatorName) => `${operatorName} == ${body}`),
    );
  };
  // The invariants of a model without state that check its assumptions in each state after it starts.
  const laterInvariants: string[] = [];
  // The disjuncts of Next that the checks that only call a function add: Node's driver calls a
  // check whatever state it changes, and a call that changes what existed is a step, whatever it
  // returns.
  const checkSteps: Expression[] = [];
  const defineCheckStep = (
    name: string,
    kind: "CheckStepOf" | "SettledStepOf",
    bounds: Bound[],
  ) => {
    const names = boundNames(bounds);
    const step = defineCheck(name, kind, bounds);
    steps.push(
      `${name}${names.length === 0 ? "" : `(${names.join(", ")})`} == ${variable}' \\in ${step(variable, names)}`,
    );
    const location = module.location;
    const applied: Expression =
      names.length === 0
        ? { kind: "Identifier", name, location }
        : {
            kind: "Apply",
            operator: name,
            args: names.map((bound) => ({ kind: "Identifier", name: bound, location })),
            location,
          };
    checkSteps.push(
      bounds.length === 0
        ? applied
        : {
            kind: "Exists",
            bounds: bounds.map((bound) => ({ ...bound, set: rewriteGuards(bound.set) })),
            body: applied,
            location,
          },
    );
  };
  // The invariants that only call a function, which are steps instead, as a call that throws stops
  // a step as it stops an invariant. An @assume holds in the initial states alone, and a
  // constraint, a postcondition or an end state checks more than that the call returns.
  const checkStepNames = new Set(
    config.invariants.filter((name) => {
      const definition = definitions.get(name);
      return (
        rewrittenNext !== undefined &&
        definition?.kind === "Operator" &&
        isCallCheck(definition.body) &&
        exported.get(name)?.tags.has("assume") !== true &&
        ![...config.constraints, ...config.postconditions, ...terminating].includes(name)
      );
    }),
  );
  const defineInvariant = (name: string) => {
    if (defined.has(name)) return;
    defined.add(name);
    const definition = definitions.get(name);
    const body = definition?.kind === "Operator" ? definition.body : undefined;
    const bounds = getBounds(name, body);
    const names = boundNames(bounds);
    const isSettled = today.unsettled.has(name);
    const kind = isCallCheck(body) ? (isSettled ? "SettledOf" : "ReturnsOf") : "HoldsOf";
    if (checkStepNames.has(name)) {
      if (isStateless) {
        defineAssumed(name, quantify(bounds, defineCheck(name, kind, bounds)(started, names)));
      }
      defineCheckStep(name, isSettled ? "SettledStepOf" : "CheckStepOf", bounds);
      return;
    }
    const check = defineCheck(name, kind, bounds);
    if (isStateless && config.invariants.includes(name)) {
      defineAssumed(name, quantify(bounds, check(started, names)));
    }
    const holds = quantify(bounds, check(variable, names));
    // An @assume that reads state holds in the initial states, as today's invariant checks it.
    steps.push(
      `${name} == ${exported.get(name)?.tags.has("assume") === true ? `TLCGet("level") > 1 \\/ ${holds}` : holds}`,
    );
  };
  config.invariants.forEach(defineInvariant);
  config.constraints.forEach(defineInvariant);
  config.postconditions.forEach(defineInvariant);
  // Each call that an ASSUME checks gives what it throws as a value, for each list of arguments,
  // so that its ASSUME prints the first one it throws and holds, and one last ASSUME fails with
  // the first export's, as TLC stops at the first ASSUME that fails: each export's outcome is
  // reported, rather than the first that throws stopping the rest.
  const thrown: string[] = [];
  // Whether the calls that a model without state's ASSUMEs check change what existed, after which
  // its checks run as steps and invariants, from the state its module's top level leaves.
  const changes: string[] = [];
  const argumentDomains = new Map<string, string>();
  const getArgumentDomain = (set: Expression) => {
    const key = getDomainKey(set);
    const known = argumentDomains.get(key);
    if (known !== undefined) return known;
    const domain = define(
      "ArgumentDomain",
      (operatorName) => `${operatorName} == ${printExpression(rewriteGuards(set))}`,
    );
    argumentDomains.set(key, domain);
    return domain;
  };
  const convertedTables = new Map<string, string>();
  const getConvertedTable = (set: Expression, converter: string) => {
    const key = getDomainKey(set);
    const known = convertedTables.get(key);
    if (known !== undefined) return known;
    const domain = getArgumentDomain(set);
    const convert = define(
      "ConvertedAtStart",
      (operatorName) => `${operatorName}(x) == ${converter}(StepStart(${getState(started)}), x)`,
    );
    // TLC evaluates a function constructor's body at each application; TLCEval makes a table.
    const table = define(
      "ConvertedTable",
      (operatorName) => `${operatorName} == TLCEval([x \\in ${domain} |-> ApplyTo(${convert}, x)])`,
    );
    convertedTables.set(key, table);
    return table;
  };
  const getDomainsKey = (bounds: Bound[]) =>
    bounds.map((bound) => getDomainKey(bound.set)).join("\n");
  const domainCounts = new Map<string, number>();
  module.assumptions.forEach((assumption) => {
    if (assumption.expression.kind !== "Identifier") return;
    const definition = definitions.get(assumption.expression.name);
    const body = definition?.kind === "Operator" ? definition.body : undefined;
    const bounds = findBounds(assumption.expression.name, body);
    if (!isCallCheck(body) || bounds === undefined || bounds.length < 2) return;
    const key = getDomainsKey(bounds);
    domainCounts.set(key, (domainCounts.get(key) ?? 0) + 1);
  });
  const convertingCalls = new Map<string, string>();
  // The table of each list of arguments' AssumedOf, in the state the module's top level leaves, a
  // constant, which TLC evaluates once for the ASSUMEs and Init. The first table of a list of two
  // or more domains that another check's parameters share keeps the arguments it converts, in the
  // order it converts and calls them, and the later tables of those domains call with them.
  const defineCalls = (name: string, bounds: Bound[]) => {
    const defineTable = (domain: string, call: string) =>
      define(
        "Calls",
        (operatorName) => `${operatorName} == TLCEval([v \\in ${domain} |-> ${call}])`,
      );
    if (
      bounds.length > 0 &&
      native === undefined &&
      bounds.every((_bound, index) => !guardChoices.has(`${name} ${index}`))
    ) {
      const converters = addCheckedFunction(name, bounds);
      const domains = bounds.map((bound) => getArgumentDomain(bound.set)).join(" \\X ");
      const table = getConvertedTable(bounds[0].set, converters[0]);
      const key = getDomainsKey(bounds);
      const converting = convertingCalls.get(key);
      if (converting !== undefined) {
        const check = define(
          "Check",
          (operatorName) =>
            `${operatorName}(a) == AssumedOf(a[1].s, ${getBinding(name)}, a[1].args)`,
        );
        return defineTable(domains, `ApplyTo(${check}, <<${converting}[v].converted>>)`);
      }
      const converted = converters.map((converter, index) =>
        index === 0 ? "e1 == a[1]" : `e${index + 1} == ${converter}(e${index}.s, a[${index + 1}])`,
      );
      const args = `<<${bounds.map((_bound, index) => `e${index + 1}.v`).join(", ")}>>`;
      const isShared = (domainCounts.get(key) ?? 0) > 1;
      const check = define(
        "Check",
        (operatorName) =>
          `${operatorName}(a) ==\n  LET ${converted.join("\n      ")}\n  IN ${isShared ? `ConvertedAssumedOf([s |-> e${bounds.length}.s, args |-> ${args}], ${getBinding(name)})` : `AssumedOf(e${bounds.length}.s, ${getBinding(name)}, ${args})`}`,
      );
      const values =
        bounds.length === 1
          ? [`${table}[v]`]
          : bounds.map((_bound, index) => (index === 0 ? `${table}[v[1]]` : `v[${index + 1}]`));
      const calls = defineTable(domains, `ApplyTo(${check}, <<${values.join(", ")}>>)`);
      if (isShared) convertingCalls.set(key, calls);
      return calls;
    }
    const check = defineCheck(name, "AssumedOf", bounds);
    if (bounds.length === 0) return defineTable("{<<>>}", check(started, []));
    const sets = bounds.map((bound) => `(${printExpression(rewriteGuards(bound.set))})`);
    return defineTable(
      sets.join(" \\X "),
      check(started, sets.length === 1 ? ["v"] : sets.map((_, index) => `v[${index + 1}]`)),
    );
  };
  module.assumptions.forEach((assumption) => {
    if (assumption.expression.kind === "Identifier") {
      const name = assumption.expression.name;
      const definition = definitions.get(name);
      const body = definition?.kind === "Operator" ? definition.body : undefined;
      const bounds = getBounds(name, body);
      const names = boundNames(bounds);
      defined.add(name);
      if (!isCallCheck(body) || bounds.some((bound) => bound.pattern.kind !== "Name")) {
        const check = defineCheck(
          name,
          isCallCheck(body) ? (today.unsettled.has(name) ? "SettledOf" : "ReturnsOf") : "HoldsOf",
          bounds,
        );
        defineAssumed(name, quantify(bounds, check(started, names)));
        if (isStateless) {
          steps.push(`${name} == ${quantify(bounds, check(variable, names))}`);
          laterInvariants.push(name);
        }
        return;
      }
      const calls = defineCalls(name, bounds);
      const outcome = define(
        "Thrown",
        (operatorName) =>
          `${operatorName} ==\n  LET t == {v \\in DOMAIN ${calls} : ${calls}[v].thrown # <<>>}\n  IN IF t = {} THEN <<>> ELSE <<ThrownText(${calls}[CHOOSE v \\in t : TRUE].thrown[1])>>`,
      );
      thrown.push(outcome);
      const changed = `(\\E v \\in DOMAIN ${calls} : ${calls}[v].changed)`;
      const printed = `IF ${outcome} = <<>> THEN TRUE ELSE PrintT(${JSON.stringify(`${bindings.get(name) ?? name} throws: `)} \\o ${outcome}[1])`;
      // A model with state checks its assumptions as it starts alone, so a call that changes what
      // existed stops as a check's does.
      if (isStateless) {
        changes.push(changed);
        defineCheckStep(name, "CheckStepOf", bounds);
      }
      defineAssumed(
        name,
        isStateless
          ? printed
          : `IF ${changed} THEN ChangedStop(${getBinding(name)}) ELSE ${printed}`,
      );
    }
  });
  const returned =
    thrown.length === 0
      ? undefined
      : define(
          "Returned",
          (operatorName) =>
            `${operatorName} ==\n  LET ts == <<${thrown.join(", ")}>> IN\n  IF \\A i \\in DOMAIN ts : ts[i] = <<>> THEN TRUE\n  ELSE Assert(FALSE, ts[CHOOSE i \\in DOMAIN ts : ts[i] # <<>> /\\ \\A j \\in 1..(i - 1) : ts[j] = <<>>][1])`,
        );
  // The temporal properties, from the tags of the functions that today's properties name.
  // A check of a step, of a function of before, the state before the step, which the function
  // reads as an object of the state variables' values, copied into the state after the step.
  const shownNames = today.variables.map((variable) => variable.name);
  const defineStepCheck = (name: string) => {
    entries.add(name);
    defined.add(name);
    const operator = define(
      "StepCheck",
      (operatorName) =>
        `${operatorName}(a) ==\n  LET before == ${lowered === undefined ? `BeforeOf(a[2], a[1], <<${shownNames.map(getBinding).join(", ")}>>)` : `MaterializeValue(ModelState(a[2]), LObj(<<${shownNames.map(getUnits).join(", ")}>>, <<${shownNames.map((shownName) => `a[1].${shownName}`).join(", ")}>>))`}\n  IN HoldsOf(before.s, ${getUnits(name)}, <<before.v>>)`,
    );
    // A function of no parameters, which ignores the state before, runs on the state after alone.
    const arity = exported.get(name)?.parameters.length;
    const nativeOperator = arity === 0 || arity === 1 ? native?.getOperator(name) : undefined;
    const checked =
      nativeOperator === undefined
        ? operator
        : define(
            "NativeStepCheck",
            (operatorName) =>
              `${operatorName}(a) ==\n  LET n == ${nativeOperator}(a[2], FALSE${arity === 0 ? "" : `, LObj(<<${shownNames.map(getUnits).join(", ")}>>, <<${shownNames.map((shownName) => `a[1].${shownName}`).join(", ")}>>)`}) IN\n  IF n.type = "bail" THEN ${operator}(a) ELSE n.v = True`,
          );
    return `ApplyTo(${checked}, <<${variable}, ${variable}'>>)`;
  };
  for (const name of config.properties) {
    const definition = definitions.get(name);
    const tags = exported.get(name)?.tags;
    const body = definition?.kind === "Operator" ? definition.body : undefined;
    if (tags === undefined) {
      throw new TlaTypeScriptError(`tla-ts can't find the function of the property ${name}`);
    }
    if (tags.has("always")) {
      steps.push(`${name} == [][${defineStepCheck(name)}]_vars`);
      continue;
    }
    const bounds = getBounds(name, body);
    const names = boundNames(bounds);
    const predicate = defineCheck(name, "HoldsOf", bounds)(variable, names);
    defined.add(name);
    if (tags.has("eventually")) steps.push(`${name} == ${quantify(bounds, `<>(${predicate})`)}`);
    else if (tags.has("alwaysEventually"))
      steps.push(`${name} == ${quantify(bounds, `[]<>(${predicate})`)}`);
    else if (tags.has("eventuallyAlways"))
      steps.push(`${name} == ${quantify(bounds, `<>[](${predicate})`)}`);
    else if (tags.has("leadsTo")) {
      const target = tags.get("leadsTo")?.split(/\s/)[0] ?? "";
      entries.add(target);
      const jsTla = define(
        "Target",
        (operatorName) =>
          `${operatorName}(a) ==\n  LET converted == ${getArguments(name, getState("a[1]"), (index) => `a[${index + 2}]`).replaceAll("\n", "\n      ")}\n  IN HoldsOf(converted.s, ${getUnits(target)}, converted.args)`,
      );
      const targetCall = getNativeCall(target, "a[1]", (index) => `a[${index + 2}]`, name);
      const operator =
        targetCall === undefined
          ? jsTla
          : define(
              "NativeTarget",
              (operatorName) =>
                `${operatorName}(a) ==\n  LET n == ${targetCall} IN\n  IF n.type = "bail" THEN ${jsTla}(a) ELSE n.v = True`,
            );
      steps.push(
        `${name} == ${quantify(bounds, `(${predicate}) ~> ApplyTo(${operator}, <<${variable}${names.map((bound) => `, ${bound}`).join("")}>>)`)}`,
      );
    } else {
      throw new TlaTypeScriptError(`tla-ts can't check the property ${name} on JS.tla yet`);
    }
  }
  config.actionConstraints.forEach((name) => steps.push(`${name} == ${defineStepCheck(name)}`));
  const initially = [...exported]
    .filter((entry) => entry[1].tags.has("initially"))
    .map((entry) => entry[0]);
  initially.forEach((name) => entries.add(name));
  const view = config.view;
  if (view !== undefined) entries.add(view);
  const choose = choices.map((choice, index) => ({
    ...choice,
    bound: `v${index + 1}`,
    converter: getConverter(choice.domain).name,
    lowered: getConverter(choice.domain).lowered,
    set: printExpression(rewriteGuards(choice.domain)),
  }));
  // As compileToJsTla runs a script's jobs and tasks, a step runs the ones a call leaves.
  const settle =
    "ModelSettle(r) == LET t == SettleJobs(r.s) IN IF IsAbrupt(t) THEN t ELSE [t EXCEPT !.c = r.c]";
  // The module's top level reads each state variable that starts at every value of its type, at
  // its declaration, from the global $tlaTsInitial, which the initial state's choice holds before
  // the module runs, and which the module deletes as it ends.
  // A lowered model's initial states each convert the choice's values in ModelBase and lower
  // them, with the values that ModelBase's module gave the other bindings.
  const isChoiceLowered = choose.every((choice) => choice.lowered !== undefined);
  // The lowered initial states are the set of each choice's lowered state, which TLC and tla-ts make
  // and sort at once, filtered by the @initially checks.
  const loweredInitialSteps = [
    `InitialModel(a) ==\n  LET s0 == ModelBase${choose
      .map((choice, index) =>
        isChoiceLowered
          ? `\n      l${index + 1} == [v |-> ${choice.lowered}(a[${index + 2}])]`
          : `\n      c${index + 1} == ${choice.converter}(${index === 0 ? "s0" : `c${index}.s`}, a[${index + 2}])\n      l${index + 1} == LowerValue(c${index + 1}.s, c${index + 1}.v, 0)`,
      )
      .join(
        "",
      )}\n      m == ${choose.length === 0 ? "ModelInitial" : `[ModelInitial EXCEPT ${choose.map((choice, index) => `!.${choice.name} = l${index + 1}.v`).join(", ")}]`}\n  IN m`,
    `InitialHolds(m) ==\n  ${
      initially.length === 0
        ? "TRUE"
        : initially
            .map((name) => {
              const call = getNativeCall(name, "m", () => "");
              return call === undefined
                ? `HoldsOf(ModelState(m), ${getUnits(name)}, <<>>)`
                : `(LET n == ${call} IN IF n.type = "bail" THEN HoldsOf(ModelState(m), ${getUnits(name)}, <<>>) ELSE n.v = True)`;
            })
            .join(" /\\ ")
    }`,
    `InitialStates(s) ==\n  {m \\in {ApplyTo(InitialModel, <<s${choose.map((choice) => `, ${choice.bound}`).join("")}>>) : ${choose.length === 0 ? "x \\in {0}" : choose.map((choice) => `${choice.bound} \\in ${choice.set}`).join(", ")}} : ApplyTo(InitialHolds, m)}`,
  ];
  const initialSteps = [
    `InitialChoice(a) ==\n  LET s0 == a[1]${choose
      .map(
        (choice, index) =>
          `\n      c${index + 1} == ${choice.converter}(${index === 0 ? "s0" : `c${index}.s`}, a[${index + 2}])`,
      )
      .join("")}${
      choose.length === 0
        ? "\n      s == ModelStart(s0)"
        : `\n      choiceList == NewArray(c${choose.length}.s, <<${choose.map((_, index) => `c${index + 1}.v`).join(", ")}>>)\n      g == Completed(CreateDataPropertyOrThrow(choiceList.s, Intrinsic(choiceList.s, "GlobalObject"), Str(${getUnits(INITIAL)}), choiceList.v))\n      s == ModelStart(g.s)`
    }\n  IN IF ${initially.length === 0 ? "TRUE" : initially.map((name) => `HoldsOf(s, ${getUnits(name)}, <<>>)`).join(" /\\ ")} THEN {StepEnd(s)} ELSE {}`,
    `InitialStates(s) ==\n  UNION {ApplyTo(InitialChoice, <<s${choose.map((choice) => `, ${choice.bound}`).join("")}>>) : ${choose.length === 0 ? "x \\in {0}" : choose.map((choice) => `${choice.bound} \\in ${choice.set}`).join(", ")}}`,
    // The initial states are a constant, which TLC and tla-ts evaluate once, as they start.
    "InitialSet == ApplyTo(InitialStates, InitialState)",
    `Init == ${variable} \\in InitialSet`,
  ];
  steps.push(
    ...(isStateless
      ? [
          `Init == ${variable} \\in ${changes.length === 0 ? "{}" : `IF ${changes.join(" \\/ ")} THEN {${started}} ELSE {}`}`,
          "ModuleRuns == ModelStartState.objs.size > 0",
          "ASSUME ModuleRuns",
        ]
      : lowered === undefined
        ? initialSteps
        : [...loweredInitialSteps, ...initialSteps.slice(2)]),
  );
  if (rewrittenNext !== undefined) {
    // A @terminating function's state, where Next stutters, which isn't a deadlock.
    terminating.forEach(defineInvariant);
    steps.push(
      printText({
        ...(next as OperatorDefinition),
        body:
          checkSteps.length === 0
            ? rewrittenNext
            : {
                kind: "Or",
                operands: [rewrittenNext, ...checkSteps],
                isBulleted: true,
                location: module.location,
              },
      }),
    );
  }
  const spec = definitions.get("Spec");
  if (spec?.kind === "Operator") {
    steps.push(printText({ ...spec, body: rewriteGuards(spec.body) }));
  }
  if (view !== undefined) {
    const operator = define(
      "View",
      (name) =>
        `${name}(s) == LET r == Completed(ModelCall(${getState("s")}, ${getUnits(view)}, <<>>)) IN Shown(r.s, Val(r), 0)`,
    );
    steps.push(`${view} == ApplyTo(${operator}, ${variable})`);
  }
  // A trace shows each state variable by its binding's name, as a function of the names where TLA+
  // can't spell one as a record's field, whose fields TLC shows in the order of its domain.
  const shown = today.variables.map((variable) => bindings.get(variable.name) ?? variable.name);
  const isSpelled = shown.every((shownName) => /^\w*[A-Za-z]\w*$/.test(shownName));
  const alias = define(
    "Shown",
    (name) =>
      `${name}(m) == LET s == ${getState("m")} IN ${
        shown.length === 0
          ? "[heap |-> s.objs.size]"
          : isSpelled
            ? `[${shown.map((shownName) => `${shownName} |-> ShownBinding(s, ${getUnits(shownName)})`).join(", ")}]`
            : shown
                .map(
                  (shownName) =>
                    `(${JSON.stringify(shownName)} :> ShownBinding(s, ${getUnits(shownName)}))`,
                )
                .join(" @@ ")
      }`,
  );
  // The declarations of the state variables that start at every value of their type, which read
  // their values from $tlaTsInitial.
  const declarations = file.statements.flatMap((statement) =>
    ts.isVariableStatement(statement) ? statement.declarationList.declarations : [],
  );
  // A module that imports none runs as a strict script, whose top-level declarations the steps
  // read by name, so its declarations lose their export keywords and its export lists go.
  const exports = file.statements.flatMap((statement) =>
    isModule
      ? []
      : ts.isExportDeclaration(statement) && statement.moduleSpecifier === undefined
        ? [{ start: statement.getStart(), end: statement.getEnd(), text: "" }]
        : ts.canHaveModifiers(statement)
          ? (ts.getModifiers(statement) ?? []).flatMap((modifier) =>
              modifier.kind === ts.SyntaxKind.ExportKeyword
                ? [{ start: modifier.getStart(), end: modifier.getEnd(), text: "" }]
                : [],
            )
          : [],
  );
  const replaced = (lowered === undefined ? choose : [])
    .map((choice, index) => {
      const declaration = declarations.find(
        (candidate) =>
          ts.isIdentifier(candidate.name) &&
          candidate.name.text === (bindings.get(choice.name) ?? choice.name) &&
          candidate.initializer === undefined,
      );
      if (declaration === undefined) {
        throw new TlaTypeScriptError(`tla-ts can't find the declaration of ${choice.name}`);
      }
      return {
        start: declaration.getStart(),
        end: declaration.getEnd(),
        text: `${bindings.get(choice.name) ?? choice.name} = ${INITIAL}[${index}]`,
      };
    })
    .concat(exports)
    .sort((left, right) => right.start - left.start)
    .reduce(
      (changed, change) => changed.slice(0, change.start) + change.text + changed.slice(change.end),
      text,
    );
  const augmented = [
    replaced,
    ...appended,
    ...(choose.length === 0 || lowered !== undefined
      ? []
      : [`delete (globalThis as { ${INITIAL}?: unknown }).${INITIAL};`]),
    "",
  ].join("\n");
  // Where the actions count a state variable on without end, the search checks every state within
  // ENDLESS_STEPS steps, then stops where a state takes more, as the states never end.
  if (today.endlessCount !== undefined) {
    steps.push(
      `EndlessCount == TLCGet("level") <= ${ENDLESS_STEPS + 1} \\/ Assert(FALSE, ${JSON.stringify(`tla-ts can't check a model whose states never end: an action counts ${today.endlessCount} on at each step, and the check stopped after every state within ${ENDLESS_STEPS} steps`)})`,
    );
  }
  const getModelSteps = (file: number, start: string) =>
    [
      "CONSTANTS TsNull, TsUndefined",
      `VARIABLE ${variable}`,
      `vars == <<${variable}>>`,
      "CanonicalState(s) == CanonicalStateOf(s, InitialState)",
      settle,
      // The scope that a step reads the module's bindings in: the script's, the module's own, or the
      // one of Node's wrapper of a CommonJS module, which the function it exports first closes over.
      isModule
        ? `ModelContext(s) == ModuleContext(ModuleAt(s, s.moduleIds[<<s.realmId, ${file}>>]).env)`
        : isCommonJs
          ? `ModelContext(s) ==\n  LET f == Val(Get(s, Val(Get(s, s.required[1].module, Str(${getUnits("exports")}))), Str(${getUnits(commonJsExported)}))) IN\n  IF ~IsObject(f) \\/ O(s, f).class # "function" THEN Assert(FALSE, ${JSON.stringify(`tla-ts can't find the module's scope, where module.exports.${commonJsExported} holds no function of it`)})\n  ELSE ModuleContext(O(s, f).slots.env)`
          : "ModelContext(s) == ScriptContext(s)",
      MODEL_DEFINITIONS,
      `ModelStart(s) == ${start}`,
      ...(lowered === undefined
        ? [
            "StepEnd(s) == CanonicalState([s EXCEPT !.written = FALSE, !.writeMark = [objects |-> 0, environments |-> 0]])",
            "StartState(s) == StepEnd(ModelStart(s))",
          ]
        : [
            ...getSymmetricDefinitions(symmetric),
            ...getLoweredSteps(lowered),
            // The lowered value of a converter's [s, v], an argument of a native call.
            "LowerConverted(c) == LowerValue(c.s, c.v, 0).v",
            ...(native?.definitions ?? []),
          ]),
      // The state the module's top level leaves, a constant, which a check evaluates once, as TLC
      // evaluates a constant definition once as it starts, rather than at each value of a call.
      "ModelStartState == ApplyTo(StartState, InitialState)",
      STEP_OF,
      ...steps,
      `ModelAlias == ApplyTo(${alias}, ${variable})`,
    ].join("\n");
  const assumptions = [
    ...module.assumptions.flatMap((assumption) =>
      assumption.expression.kind === "Identifier"
        ? [`ASSUME ${assumedNames.get(assumption.expression.name) ?? assumption.expression.name}`]
        : [],
    ),
    ...(returned === undefined ? [] : [`ASSUME ${returned}`]),
    ...(isStateless
      ? config.invariants.map((name) => `ASSUME ${assumedNames.get(name) ?? name}`)
      : []),
  ];
  const assumed = `${assumptions.join("\n")}${assumptions.length === 0 ? "" : "\n"}====\n`;
  // The model's spec of the compiled program: its steps in the program's own module, or, in a
  // program shared with other files, in a module of their own that extends it.
  const finish = (compiled: JsTlaSpec, shared?: number): JsTlaModel => {
    const configLines = [
      ...getModelConstants(compiled.config),
      config.specification === undefined
        ? "INIT Init\nNEXT Next"
        : `SPECIFICATION ${config.specification}`,
      // A model without state checks its boolean exports once, as ASSUMEs, which TLC recommends
      // for constant-level invariants: an invariant that TLC evaluates as it starts and that
      // throws is left unevaluated, where a spec without state has no initial state to check it in.
      ...[...config.invariants, ...laterInvariants]
        .filter((name) => !checkStepNames.has(name))
        .map((name) => `INVARIANT ${name}`),
      ...config.properties.map((name) => `PROPERTY ${name}`),
      ...config.constraints.map((name) => `CONSTRAINT ${name}`),
      ...(today.endlessCount === undefined ? [] : ["CONSTRAINT EndlessCount"]),
      ...config.actionConstraints.map((name) => `ACTION_CONSTRAINT ${name}`),
      ...config.postconditions.map((name) => `POSTCONDITION ${name}`),
      ...(view === undefined ? [] : [`VIEW ${view}`]),
      ...symmetric.flatMap((values, set) =>
        values.map(
          (_, index) =>
            `CONSTANT ${getSymmetricName(set, index)} = ${getSymmetricName(set, index)}`,
        ),
      ),
      ...(symmetric.length === 0 ? [] : ["SYMMETRY SymmetricPerms"]),
      // A model without actions takes no step, so its every state is a deadlock that tells nothing,
      // and TLC checks none, as it checks none where a spec has no variables. A model with actions
      // keeps the check, even where none is ever enabled, as a deadlock there is a finding.
      ...(config.checkDeadlock && actions.length > 0 ? [] : ["CHECK_DEADLOCK FALSE"]),
      "ALIAS ModelAlias",
      "",
    ];
    // A program shared with other files has its model in a module of its own; a program of its
    // own compiles with the model's extensions and assumptions in its code.
    const modelCode =
      shared === undefined
        ? undefined
        : `---- MODULE ProgramModel ----\nEXTENDS ProgramCode, ESCanonical\n${getModelSteps(shared, "Completed(SharedRun).s").replace(SHARED_MODEL_DEFINITIONS, "")}\n${assumed}`;
    return {
      ...compiled,
      source:
        shared === undefined
          ? compiled.source
          : compiled.source.replace(
              ", ProgramCode\n",
              ", ProgramCode, ESCanonical, ProgramModel\n",
            ),
      config: configLines.join("\n"),
      preparedModules: [
        ...compiled.preparedModules,
        ...["ESCanonical", ...(lowered === undefined ? [] : ["ESNative"])].flatMap(
          (name) => runtime.getExtension(name) ?? [],
        ),
      ],
      loadModule: (name) =>
        name === "ProgramModel" && modelCode !== undefined
          ? modelCode
          : name === "ESCanonical"
            ? CANONICAL_MODULE
            : name === "ESNative" && lowered !== undefined
              ? NATIVE_MODULE
              : compiled.loadModule(name),
      isScript: false,
      variables: today.variables,
      notes,
      frame: `${today.text}\n${today.config}`,
    };
  };
  return {
    isScript: false,
    // The module runs as an ES module does, in strict mode.
    code: isModule || isCommonJs ? augmented : `"use strict";\n${augmented}`,
    isModule: isModule || isCommonJs,
    entries,
    reads: lowered === undefined ? CANONICAL_MODULE : `${CANONICAL_MODULE}\n${NATIVE_MODULE}`,
    // A module whose model keeps its code as it is and starts from the one state its top level
    // leaves reads that state the same in a program of other files that import it.
    isShareable: isModule && lowered === undefined && choose.length === 0 && appended.length === 0,
    isAugmented: today.isAugmented,
    getSteps: (file: number) => getModelSteps(file, "Completed(ApplyTo(RunProgram, s)).s"),
    extensions: lowered === undefined ? ["ESCanonical"] : ["ESCanonical", "ESNative"],
    assumptions,
    finish,
  };
};

// The CONSTANT lines of the config of a model of a program whose config is given: the program's,
// with the model's substitute for CallBuiltin, then the model's own.
export const getModelConstants = (config: string) => [
  ...config
    .trimEnd()
    .split("\n")
    .filter((line) => !/^(INIT|NEXT) /.test(line))
    .map((line) =>
      line === "CONSTANT CallBuiltin <- ProgramCallBuiltin"
        ? "CONSTANT CallBuiltin <- ModelCallBuiltin"
        : line,
    ),
  "CONSTANTS TsNull = Null TsUndefined = Undefined",
];

export const compileModelToJsTla = (
  source: string,
  fileName: string,
  runtime: JsTlaRuntime,
  library?: Library,
  isLowerable = true,
  setBound?: number,
  system = getHostSystem(),
): JsTlaModel | JsTlaScript => {
  const plan = planModel(source, fileName, runtime, library, isLowerable, setBound, system);
  const augmented = plan.isAugmented ? [getAugmentedNote(fileName)] : [];
  if (plan.isScript) return { ...plan, notes: [...augmented, ...plan.notes] };
  const model = plan.finish(
    compileToJsTla(
      plan.code,
      fileName,
      runtime,
      plan.isModule,
      {
        steps: plan.getSteps(1),
        entries: [...plan.entries],
        reads: plan.reads,
        extensions: plan.extensions,
        assumptions: plan.assumptions,
      },
      system,
    ),
  );
  return { ...model, notes: [...augmented, ...model.notes] };
};
