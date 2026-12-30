import { foldNames } from "./library";

export const IO_MODULE = "tla-ts:io";

export const IO_MODEL = `const open = [];
export const request = (label, effect) =>
  new Promise((resolve, reject) => {
    open.push({ label: String(label), effect, resolve, reject });
  });
export const complete = (index) => {
  const done = open.splice(index, 1)[0];
  try {
    done.resolve(done.effect());
  } catch (error) {
    done.reject(error);
  }
};
export const getLabels = () => open.map((pending) => pending.label);
`;

const SYNC_START = `  let returned;
  try {
    returned = Promise.resolve(entry(...args));
  } catch (error) {
    returned = Promise.reject(error);
  }
`;

export const IO_DRIVER = {
  start: "$tlaTsIoStart",
  complete: "$tlaTsIoComplete",
  labels: "$tlaTsIoLabels",
  returned: "$tlaTsIoReturned",
};

interface IoDriverOptions {
  entries: number;
  limit: number;
  /** Whether a sync export is a call, whose value or throw the driver turns into a promise. */
  hasSyncStarts: boolean;
}

export const getIoDriverCode = (
  options: IoDriverOptions,
) => `import { complete as ${IO_DRIVER.complete}, getLabels as ${IO_DRIVER.labels} } from ${JSON.stringify(IO_MODULE)};
const $tlaTsIoSlots = [${Array.from({ length: options.entries }, () => `[${Array.from({ length: options.limit }, () => "false").join(", ")}]`).join(", ")}];
const $tlaTsIoReturns = [];
const ${IO_DRIVER.start} = (index, entry, ...args) => {
  const slot = $tlaTsIoSlots[index].indexOf(false);
  if (slot === -1) return false;
  $tlaTsIoSlots[index][slot] = true;
${options.hasSyncStarts ? SYNC_START : ""}  ${options.hasSyncStarts ? "returned" : "entry(...args)"}.then(
    (value) => {
      $tlaTsIoSlots[index][slot] = false;
      $tlaTsIoReturns.push({ index, slot, args, isRejected: false, value });
    },
    (value) => {
      $tlaTsIoSlots[index][slot] = false;
      $tlaTsIoReturns.push({ index, slot, args, isRejected: true, value });
    },
  );
  return slot;
};
const ${IO_DRIVER.returned} = () => $tlaTsIoReturns.shift();`;

export const IO_LOAD = foldNames(String.raw`IoThrower(r) ==
  LET o == O(r.s, r.c.value)
      trace == o.slots.trace
      top == IF "at" \in DOMAIN trace THEN trace.at ELSE trace.callers.site
  IN IF top = <<>> THEN Empty ELSE HostFilePath(PositionFile(top))
IoLoad(s) ==
  LET r == ApplyTo(RunProgram, s)
      thrower == IF IsObject(r.c.value) /\ O(r.s, r.c.value).class = "error" /\ "trace" \in DOMAIN O(r.s, r.c.value).slots
                 THEN IoThrower(r) ELSE Empty
  IN IF r.c.type # "throw" THEN r.s
     ELSE IF thrower = Empty THEN Assert(FALSE, "tla-ts can't load the service: a module throws " \o OutcomeText(r))
     ELSE Assert(FALSE, "tla-ts can't load the service: " \o UnitsToString(thrower) \o " throws " \o OutcomeText(r))`);

export const IO_STEPS = foldNames(String.raw`IoStart(s, index, name, args) ==
  LET f == CalledValue(s, name)
      g == IF IsAbrupt(f) THEN f ELSE BindingValue(f.s, N("${IO_DRIVER.start}"))
  IN IF IsAbrupt(g) THEN g ELSE
  LET r == Call(g.s, Val(g), Undefined, <<IntV(index), Val(f)>> \o args) IN
  IF IsAbrupt(r) THEN r ELSE ModelSettle(r)
IoValueText(v) == CASE v = TsUndefined -> "undefined" [] v = TsNull -> "null" [] OTHER -> ToString(v)
IoIsText(units) == Range(units) \subseteq DOMAIN CharacterOf
RECURSIVE IoTextKind(_, _, _)
IoTextKind(s, v, depth) ==
  CASE IsHiddenNumber(v) \/ IsRandomValue(v) \/ depth > 64 -> "other"
    [] v.type \in {"undefined", "null", "boolean", "number"} -> "plain"
    [] v.type = "string" -> IF IoIsText(v.value) THEN "plain" ELSE "escaped"
    [] v.type = "object" /\ O(s, v).class \in {"array", "ordinary"} ->
         LET o == O(s, v)
             kind(k) ==
               LET held == o.props[PropBucket(k)][k].value
               IN IF ~IsString(k) \/ held = Absent THEN "other" ELSE IoTextKind(s, held, depth + 1)
             kinds == {kind(k) : k \in Range(OwnKeysOf(o))}
         IN IF "other" \in kinds THEN "other" ELSE IF "escaped" \in kinds THEN "escaped" ELSE "plain"
    [] OTHER -> "other"
IoText(s, v) == IF IoTextKind(s, v, 0) = "escaped" THEN InspectedText(s, v, {}) ELSE IoValueText(Shown(s, v, 0))
IoElements(s, list) ==
  [i \in 1..NumToInt(Val(Get(s, list, SV("length"))).value) |-> Val(Get(s, list, Str(NumToString(NumFromInt(i - 1)))))]
IoResultText(s, v) ==
  IF v.type # "number" \/ IsHiddenNumber(v) \/ IsRandomValue(v) THEN IoText(s, v)
  ELSE IF v.value = NegZero THEN "-0" ELSE UnitsToString(NumToString(v.value))
RECURSIVE IoJoined(_)
IoJoined(values) ==
  IF values = <<>> THEN "" ELSE Head(values) \o (IF Len(values) = 1 THEN "" ELSE ", " \o IoJoined(Tail(values)))
IoCallText(s, index, args) == IoNames[index + 1] \o "(" \o IoJoined([i \in DOMAIN args |-> IoText(s, args[i])]) \o ")"
IoIsCompared(o, k) ==
  /\ IsString(k)
  /\ o.props[PropBucket(k)][k].enumerable = True
  /\ LET v == o.props[PropBucket(k)][k].value IN
     /\ v # Absent
     /\ ~IsHiddenNumber(v)
     /\ ~IsRandomValue(v)
     /\ \/ v.type \in {"undefined", "null", "boolean", "string"}
        \/ v.type = "number" /\ v.value # NegZero /\ NumIsIntegral(v.value) /\ NumFitsInt(v.value)
IoNameText(units) ==
  IF ~IoIsText(units) THEN QuotedText(units) ELSE
  LET text == UnitsToString(units)
  IN IF units # <<>> /\ Range(units) \subseteq ({36} \cup 48..57 \cup 65..90 \cup {95} \cup 97..122) THEN text ELSE ToString(text)
IoThrownText(call, e) ==
  LET v == e.c.value IN
  IF ~IsObject(v) THEN "throws " \o IoResultText(e.s, v)
  ELSE IF O(e.s, v).class # "error" THEN Assert(FALSE, "tla-ts can't compare what " \o call \o " throws: it throws an object other than an error")
  ELSE IF IsHostMessage(e) THEN Assert(FALSE, "tla-ts can't compare what " \o call \o " throws: its " \o ThrownErrorName(e) \o " has the message that Node writes")
  ELSE LET o == O(e.s, v)
           message == Get(e.s, v, SV("message"))
           property(k) == o.props[PropBucket(k)][k]
           keys == SelectSeq(OwnKeysOf(o), LAMBDA k : k \notin {SV("message"), SV("stack")} \/ property(k).enumerable = True)
           others == SelectSeq(keys, LAMBDA k : ~IoIsCompared(o, k))
           values == [name \in {IoNameText(keys[i].value) : i \in DOMAIN keys} |->
                        property(keys[CHOOSE i \in DOMAIN keys : IoNameText(keys[i].value) = name]).value]
           names == SetToSeq(DOMAIN values)
           fieldsText ==
             IF \A i \in DOMAIN names : IoTextKind(e.s, values[names[i]], 0) # "escaped"
             THEN ToString([name \in DOMAIN values |-> Shown(e.s, values[name], 0)])
             ELSE "[" \o IoJoined([i \in DOMAIN names |-> names[i] \o " |-> " \o IoText(e.s, values[names[i]])]) \o "]"
  IN IF IsAbrupt(message) \/ ~IsString(Val(message)) \/ IsRandomValue(Val(message))
     THEN Assert(FALSE, "tla-ts can't compare what " \o call \o " throws: its " \o ThrownErrorName(e) \o " has a message that isn't a string")
     ELSE IF others # <<>>
     THEN Assert(FALSE, "tla-ts can't compare what " \o call \o " throws: its " \o ThrownErrorName(e) \o " has the property "
            \o UnitsToString(IF IsString(Head(others)) THEN Head(others).value ELSE SymbolDescriptiveString(e.s, Head(others)).value)
            \o ", and tla-ts compares only enumerable properties that hold a string, a boolean, an integer, null or undefined")
     ELSE "throws " \o IoNameText(ThrownNameUnits(ThrownName(e.s, v))) \o (IF keys = <<>> THEN "" ELSE " " \o fieldsText)
            \o (IF IoIsText(Val(message).value) THEN ": " \o UnitsToString(Val(message).value) ELSE " with the message " \o QuotedText(Val(message).value))
RECURSIVE IoReturns(_, _)
IoReturns(s, returns) ==
  LET f == Completed(ModelCall(s, N("${IO_DRIVER.returned}"), <<>>)) IN
  IF Val(f) = Undefined THEN [s |-> f.s, returns |-> returns] ELSE
  LET call == IoCallText(f.s, Shown(f.s, Val(Get(f.s, Val(f), SV("index"))), 0), IoElements(f.s, Val(Get(f.s, Val(f), SV("args")))))
      slot == Shown(f.s, Val(Get(f.s, Val(f), SV("slot"))), 0)
      v == Get(f.s, Val(f), SV("value"))
      e == Abrupt(v.s, Completion("throw", Val(v), Empty))
  IN IF Val(Get(f.s, Val(f), SV("isRejected"))) = True
     THEN IF IoStops(e) THEN [fault |-> OutcomeText(e)]
          ELSE IoReturns(v.s, Append(returns, [call |-> call, slot |-> slot, result |-> IoThrownText(call, e)]))
     ELSE IF IsObject(Val(v)) THEN Assert(FALSE, "tla-ts can't compare what " \o call \o " returns: it returns an object")
     ELSE IoReturns(v.s, Append(returns, [call |-> call, slot |-> slot, result |-> "returns " \o IoResultText(v.s, Val(v))]))
IoSettled(r, started) ==
  IF IsExiting(r.s) THEN Assert(FALSE, "tla-ts can't check a service that calls process.exit")
  ELSE IF r.c.type = "throw" THEN Assert(FALSE, OutcomeText(r))
  ELSE LET d == IoReturns(r.s, <<>>) IN
  IF "fault" \in DOMAIN d THEN {[fault |-> d.fault, s |-> Empty, started |-> <<>>, returns |-> <<>>]}
  ELSE IF d.s.written THEN {[fault |-> "", s |-> StepEnd(d.s), started |-> IF started = <<>> \/ Val(r) = False THEN <<>> ELSE <<[call |-> started[1], slot |-> Shown(r.s, Val(r), 0)]>>, returns |-> d.returns]} ELSE {}
IoLabels(s) == LET r == Completed(ModelCall(s, N("${IO_DRIVER.labels}"), <<>>)) IN
  LET labels == IoElements(r.s, Val(r)) IN [i \in DOMAIN labels |-> ShownValue(r.s, labels[i])]
IoComplete(a) == IoSettled(ModelCall(StepStart(a[1]), N("${IO_DRIVER.complete}"), <<IntV(a[2] - 1)>>), <<>>)
IoStepped(o) == IF o.fault = "" THEN TRUE ELSE Assert(FALSE, o.fault)`);

export const getIoCalls = (view: string | undefined) => String.raw`RECURSIVE IoRepeated(_, _)
IoRepeated(x, n) == IF n = 0 THEN <<>> ELSE <<x>> \o IoRepeated(x, n - 1)
RECURSIVE IoBagSeq(_, _)
IoBagSeq(bag, keys) == IF keys = <<>> THEN <<>> ELSE IoRepeated(Head(keys), bag[Head(keys)]) \o IoBagSeq(bag, Tail(keys))
IoSorted(seq) ==
  LET bag == [x \in {seq[i] : i \in DOMAIN seq} |-> Cardinality({i \in DOMAIN seq : seq[i] = x})]
  IN IoBagSeq(bag, SetToSeq(DOMAIN bag))
RECURSIVE IoRunning(_, _)
IoRunning(running, returns) ==
  IF returns = <<>> THEN running ELSE
  LET at == {i \in DOMAIN running : running[i] = [call |-> Head(returns).call, slot |-> Head(returns).slot]} IN
  IF at = {} THEN Assert(FALSE, "tla-ts can't tell which call returned: " \o Head(returns).call \o " changed its arguments as it ran")
  ELSE LET i == CHOOSE i \in at : TRUE IN IoRunning(SubSeq(running, 1, i - 1) \o SubSeq(running, i + 1, Len(running)), Tail(returns))
IoCalls(previous, o) ==
  LET running == IoSorted(IoRunning(previous.running \o o.started, o.returns))
      isIdle == running = <<>> /\ IoLabels(o.s) = <<>>
  IN [isIdle |-> isIdle, running |-> running, returned |-> o.returns${view === undefined ? "" : `, view |-> IF isIdle THEN <<ApplyTo(${view}, o.s)>> ELSE <<"running", o.s>>`}]`;
