import { TlaError } from "../../errors";
import { CHARACTERS, joinInHalves } from "./units";
import type { GeneratedDefinition, Library } from "./library";
import type { HostRealm } from "./realm";
import { CALENDAR_TABLES } from "../calendars";
import { DATE_FORMATS } from "../date-formats";
import { REJECTED_TIME_ZONES, TIME_ZONE_DATA, TIME_ZONES } from "../time-zones";

// JS.tla's operators that a compiled spec defines its own way, each a port of JS.tla's with
// what the parse node gave as a parameter: a function's code is the record [id, strict, kind,
// length, sourceText] that its function object holds as its body, and CallCode, which the
// compile generates, runs the body of the code with an id.
const DEFINITIONS = [
  // SetO and SetE, which record whether a write reached an object or an environment that existed
  // as a model's step started, below the state's writeMark, as written: a step that writes none
  // changes nothing, as JavaScript sees it, and a model takes no step there. A script's mark is 0.
  `SetO(s, v, o) == [s EXCEPT !.objs = HeapSet(@, v.id, o), !.written = @ \\/ v.id <= s.writeMark.objects]`,
  `SetE(s, e, env) == [s EXCEPT !.envs = HeapSet(@, e, env), !.written = @ \\/ e <= s.writeMark.environments]`,
  `CodeFunctionCreate(s, proto, code, isLexicalThis, env, priv) ==
  LET thisMode == IF isLexicalThis THEN "lexical" ELSE IF code.strict THEN "strict" ELSE "global"
      o == PutProp(MakeObject(proto, "function",
                              FunctionSlots(code.kind, <<>>, code, env, priv, thisMode, code.strict, code.sourceText, s.realmId)),
                   SV("length"), DataDesc(IntV(code.length), FALSE, FALSE, TRUE))
  IN Alloc(s, o)`,
  `OrdinaryCallEvaluateBody(s, f, ctx, args) == CallCode(s, f, ctx, args, O(s, f).slots.body.id)`,
  // A generator's body, whose slots hold the id of its code, which RunBody runs.
  `RunGeneratorBody(s, gen) ==
  LET slots == O(s, gen).slots IN RunBody(s, [slots.ctx EXCEPT !.gen = gen], slots.body)`,
  `UpdateValueThen(isIncrement, isPostfix, r) ==
  IF IsAbrupt(r) THEN r ELSE
  IF Val(r).type # "reference" THEN ThrowError(r.s, "ReferenceError") ELSE
  LET old == GetValue(r.s, Val(r)) IN
  IF IsAbrupt(old) THEN old ELSE
  LET num == IF IsNumber(Val(old)) /\\ Val(old) # HostTime THEN old ELSE ToNumeric(old.s, Val(old)) IN
  IF IsAbrupt(num) THEN num ELSE
  LET v == Val(num)
      new == IF IsNumber(v)
             THEN Num(IF isIncrement THEN NumAdd(v.value, NumFromInt(1)) ELSE NumSub(v.value, NumFromInt(1)))
             ELSE BigInt(IF isIncrement THEN BigIntAdd(v.value, BigIntFromInt(1)) ELSE BigIntSub(v.value, BigIntFromInt(1)))
      p == PutValue(num.s, Val(r), new)
  IN IF IsAbrupt(p) THEN p ELSE Ok(p.s, IF isPostfix THEN v ELSE new)`,
  // A call's function and this value, from the result r of evaluating its callee.
  `CalleeThen(r) ==
  IF IsAbrupt(r) THEN r ELSE
  LET f == GetValue(r.s, Val(r)) IN
  IF IsAbrupt(f) THEN f ELSE Ok(f.s, [f |-> Val(f), this |-> CallThisValue(f.s, Val(r))])`,
  // An array literal's element at key, from the result r of evaluating it.
  `ArrayElementResult(array, key, r) ==
  IF IsAbrupt(r) THEN r ELSE CreateDataPropertyOrThrow(r.s, array, key, Val(r))`,
  // The end of a program once its jobs ran: a throw of the reason of the first promise rejected
  // that nothing handles, as the host that runs the program reports it, which the completion's
  // target marks as a rejection.
  `UnhandledRejection(s) ==
  LET rejected == {i \\in 1..s.objs.size :
                     LET o == HeapGet(s.objs, i) IN
                     o.class = "promise" /\\ o.slots.state = "rejected" /\\ ~o.slots.isHandled}
  IN IF rejected = {} THEN Ok(s, Undefined)
     ELSE Abrupt(s, Completion("throw", HeapGet(s.objs, CHOOSE i \\in rejected : \\A j \\in rejected : i <= j).slots.result,
                               [kind |-> "rejection"]))`,
  // A throw of the reason of a rejected promise, which the host handles, as it throws it instead.
  `ThrowRejection(s, promise) ==
  ThrowValue(SetSlots(s, promise, [isHandled |-> TRUE]), Slots(s, promise).result)`,
  // The tasks that a program queued, each run as a task of its own after the jobs before it ran:
  // the timers it set, which Node runs of no delay on the Timeout that setTimeout gave a module,
  // its immediates, which Node runs on their Immediates, each a record of the callback that it
  // calls, on a receiver, of arguments, and the messages posted to a MessagePort, which Node
  // delivers once the port listens. Node runs the tasks of a kind in the order the program queued
  // them, a timer before an immediate where its clock says the timer is due, which its loop reads
  // anew each time it runs its timers, a message as its poll finds it among the others, and the
  // messages of two ports in an order of its own, so a run stops where two of those wait at once.
  `RunTasks(s) ==
  LET ready == SelectSeq(s.tasks, LAMBDA task : IsReadyTask(s, task)) IN
  IF ready = <<>> THEN Ok(s, Undefined)
  ELSE IF \\E i \\in DOMAIN ready : ready[i].kind # ready[1].kind
  THEN IF \\E i \\in DOMAIN ready : ready[i].kind = "message"
       THEN Assert(FALSE, "tla-ts can't tell when Node delivers a MessagePort's message among its timers and immediates")
       ELSE Assert(FALSE, "tla-ts can't tell whether Node runs a timer or an immediate first, which its clock decides")
  ELSE IF \\E i \\in DOMAIN ready : ready[1].kind = "message" /\\ ready[i].port # ready[1].port
  THEN Assert(FALSE, "tla-ts can't tell which of two MessagePorts Node delivers a message to first") ELSE
  LET first == CHOOSE i \\in DOMAIN s.tasks : IsReadyTask(s, s.tasks[i]) /\\ \\A j \\in 1..(i - 1) : ~IsReadyTask(s, s.tasks[j])
      task == s.tasks[first]
      r == RunTask([s EXCEPT !.tasks = SubSeq(@, 1, first - 1) \\o SubSeq(@, first + 1, Len(@)), !.task = [kind |-> "timer"]], task)
  IN IF IsAbrupt(r) THEN r ELSE
  LET j == RunJobs(r.s) IN IF IsAbrupt(j) THEN j ELSE
  LET u == UnhandledRejection(j.s) IN IF IsAbrupt(u) THEN u ELSE RunTasks(u.s)`,
  // Whether Node would run a task: any but a message to a MessagePort that doesn't listen yet.
  `IsReadyTask(s, task) == task.kind # "message" \\/ PortField(s, task.port, SV("started")) = True`,
  // A task's run: a call of a timer's or an immediate's callback, or of a port's onmessage on the
  // port, of a MessageEvent of the message's data, as Node's EventTarget dispatches it.
  `RunTask(s, task) ==
  IF task.kind # "message" THEN Call(s, task.callback, task.this, task.args) ELSE
  LET target == Alloc(s, MakeObject(Null, "ordinary", [hostName |-> N("MessageEvent")]))
      event == StoppingProxy(target.s, target.v, N("MessageEvent"), <<[trap |-> SV("get"), method |-> "messageEventGet", data |-> task.data]>>)
  IN Call(event.s, PortField(s, task.port, SV("onmessage")), task.port, <<Val(event)>>)`,
  // An error that JS.tla throws with V8's message, which, as V8's, is the error's own property.
  `ThrowMessage(s, kind, units) ==
  LET a == Alloc(s, MakeObject(Obj(s.realm[kind \\o "Prototype"]), "error", [data |-> Empty]))
      m == CreateMethodProperty(InstallStack(a.s, a.v), a.v, SV("message"), Str(units))
  IN ThrowValue(m.s, a.v)`,
  // A key as V8 writes it in a message, or Empty for one that V8 writes as its object.
  `MessageKey(s, k) ==
  CASE k.type = "symbol" -> SymbolDescriptiveString(s, k).value
    [] k.type \\in {"string", "number", "boolean", "undefined", "null"} /\\ k # HostTime -> PrimitiveToUnits(k)
    [] OTHER -> Empty`,
  // V8's object in a message: an array as [object Array], an object of Object.prototype as
  // #<Object>, and one of no prototype as [object Object], or Empty for another.
  `ObjectDisplay(s, o) ==
  CASE O(s, o).class = "array" /\\ O(s, o).proto = Intrinsic(s, "ArrayPrototype") -> N("[object Array]")
    [] O(s, o).class = "ordinary" /\\ O(s, o).proto = Intrinsic(s, "ObjectPrototype") -> N("#<Object>")
    [] O(s, o).class = "ordinary" /\\ O(s, o).proto = Null -> N("[object Object]")
    [] OTHER -> Empty`,
  // Whether no object on a prototype chain of plain objects and arrays holds the key k.
  `NoneOnChain(s, p, k) ==
  p = Null \\/ (O(s, p).class \\in {"ordinary", "array", "immutableProto"} /\\ OrdinaryGetOwnProperty(O(s, p), k) = Absent /\\ NoneOnChain(s, O(s, p).proto, k))`,
  // The TypeError of a strict write of k to o that [[Set]] refused, with V8's message where its
  // cause is the object's own: a read-only property, a getter without a setter, or an object
  // that takes no new property.
  `SetFailure(s, o, k) ==
  IF ~IsObject(o) \\/ O(s, o).class \\notin {"ordinary", "array"} \\/ MessageKey(s, k) = Empty THEN ThrowTypeError(s)
  ELSE LET own == OrdinaryGetOwnProperty(O(s, o), k)
           display == ObjectDisplay(s, o)
       IN CASE own = Absent /\\ ~O(s, o).ext /\\ NoneOnChain(s, O(s, o).proto, k) ->
                 ThrowMessage(s, "TypeError", N("Cannot add property ") \\o MessageKey(s, k) \\o N(", object is not extensible"))
            [] own # Absent /\\ own.writable = False /\\ display # Empty ->
                 ThrowMessage(s, "TypeError", N("Cannot assign to read only property '") \\o MessageKey(s, k) \\o N("' of object '") \\o display \\o N("'"))
            [] own # Absent /\\ IsAccessorDescriptor(own) /\\ own.set = Undefined /\\ display # Empty ->
                 ThrowMessage(s, "TypeError", N("Cannot set property ") \\o MessageKey(s, k) \\o N(" of ") \\o display \\o N(" which has only a getter"))
            [] OTHER -> ThrowTypeError(s)`,
  // The TypeError of Object.defineProperty that [[DefineOwnProperty]] refused on a plain object.
  `DefineFailure(s, o, k) ==
  IF ~IsObject(o) \\/ O(s, o).class # "ordinary" \\/ MessageKey(s, k) = Empty THEN ThrowTypeError(s)
  ELSE IF OrdinaryGetOwnProperty(O(s, o), k) = Absent
  THEN IF O(s, o).ext THEN ThrowTypeError(s) ELSE ThrowMessage(s, "TypeError", N("Cannot define property ") \\o MessageKey(s, k) \\o N(", object is not extensible"))
  ELSE ThrowMessage(s, "TypeError", N("Cannot redefine property: ") \\o MessageKey(s, k))`,
  // GetIterator of a value that V8 names by its text where it isn't iterable.
  `GetIteratorNamed(s, v, text) ==
  IF IsNullish(v) THEN ThrowMessage(s, "TypeError", text \\o N(" is not iterable"))
  ELSE LET f == GetValueProperty(s, v, SymIterator) IN
  IF IsAbrupt(f) THEN f
  ELSE IF ~IsCallable(f.s, Val(f)) THEN ThrowMessage(f.s, "TypeError", text \\o N(" is not iterable"))
  ELSE LET it == Call(f.s, Val(f), v, <<>>) IN
  IF IsAbrupt(it) THEN it
  ELSE IF ~IsObject(Val(it)) THEN ThrowMessage(it.s, "TypeError", N("Result of the Symbol.iterator method is not an object"))
  ELSE LET next == Get(it.s, Val(it), SV("next")) IN
       IF IsAbrupt(next) THEN next ELSE Ok(next.s, JsIterator(Val(it), Val(next)))`,
  // GetIterator of a call's spread argument, where V8 names no text but for a nullish value.
  `GetIteratorSpread(s, v) ==
  IF IsNullish(v) THEN GetIterator(s, v, "sync")
  ELSE LET f == GetValueProperty(s, v, SymIterator) IN
  IF IsAbrupt(f) THEN f
  ELSE IF ~IsCallable(f.s, Val(f)) THEN ThrowMessage(f.s, "TypeError", N("Spread syntax requires ...iterable[Symbol.iterator] to be a function"))
  ELSE GetIteratorFromMethod(f.s, v, Val(f))`,
  `IsIntegralNumber(v) == v.type = "number" /\\ v # HostTime /\\ NumIsFinite(v.value) /\\ NumIsIntegral(v.value)`,
  `BeforeInitialization(name) == N("Cannot access '") \\o name \\o N("' before initialization")`,
  // An error's own stack accessor, as V8 gives each error one, of the two functions that the realm
  // keeps in the slots of %Error.prototype%.
  `InstallStack(s, o) ==
  LET fns == O(s, Intrinsic(s, "ErrorPrototype")).slots
  IN SetO(s, o, PutProp(O(s, o), SV("stack"), AccessorDesc(fns.stackGet, fns.stackSet, FALSE, TRUE)))`,
  // A statement's result r in a statement list, whose value is last's where r has none.
  `StatementResult(r, last) ==
  IF IsAbrupt(r) THEN Abrupt(r.s, UpdateEmpty(r.c, last))
  ELSE Ok(r.s, IF Val(r) = Empty THEN last ELSE Val(r))`,
  `InitializeReferencedThen(ref, r) == IF IsAbrupt(r) THEN r ELSE InitializeReferencedBinding(r.s, ref, Val(r))`,
  `DefineElementOn(home, r, enumerable) ==
  IF IsAbrupt(r) \\/ Val(r).key.type = "private" THEN r ELSE
  LET e == Val(r)
      d == DefinePropertyOrThrow(r.s, home, e.key,
             CASE e.kind = "method" -> DataDesc(e.value, TRUE, enumerable, TRUE)
               [] e.kind = "getter" -> AccessorDesc(e.get, Absent, enumerable, TRUE)
               [] OTHER -> AccessorDesc(Absent, e.set, enumerable, TRUE))
  IN IF IsAbrupt(d) THEN d ELSE Ok(d.s, e)`,
  // DefineElementOn of each of a class's methods in order, in halves, so that thousands of them
  // nest log n deep rather than n.
  `DefineElementsOn(s, home, elements) ==
  CASE elements = <<>> -> Ok(s, Empty)
    [] Len(elements) = 1 -> DefineElementOn(home, Ok(s, elements[1]), FALSE)
    [] OTHER ->
         LET first == DefineElementsOn(s, home, SubSeq(elements, 1, Len(elements) \\div 2)) IN
         IF IsAbrupt(first) THEN first ELSE DefineElementsOn(first.s, home, SubSeq(elements, Len(elements) \\div 2 + 1, Len(elements)))`,
  `ClassParents(s, superclass) ==
  IF superclass = Null THEN Ok(s, [proto |-> Null, ctor |-> Intrinsic(s, "FunctionPrototype")])
  ELSE IF ~IsConstructor(s, superclass) THEN ThrowTypeError(s)
  ELSE LET p == Get(s, superclass, SV("prototype")) IN
       IF IsAbrupt(p) THEN p
       ELSE IF ~IsObject(Val(p)) /\\ Val(p) # Null THEN ThrowTypeError(p.s)
       ELSE Ok(p.s, [proto |-> Val(p), ctor |-> superclass])`,
  `CreateMappedArgumentsObjectOf(s, f, names, args, env) ==
  LET base == MakeObject(Intrinsic(s, "ObjectPrototype"), "arguments", [map |-> <<>>, env |-> env])
      withArgs == AddIndexProps(base, args, 1)
      withLength == PutProp(withArgs, SV("length"), DataDesc(IntV(Len(args)), TRUE, FALSE, TRUE))
      mapped == {i \\in 1..Len(names) : i <= Len(args) /\\ \\A j \\in (i + 1)..Len(names) : names[j] # names[i]}
      map == [k \\in {Str(NumToString(NumFromInt(i - 1))) : i \\in mapped} |->
                names[NumToSmallInt(StrToNum(k.value)) + 1]]
      withMap == [withLength EXCEPT !.slots.map = map]
      withIterator == PutProp(withMap, SymIterator,
                              DataDesc(Intrinsic(s, "ArrayProto_values"), TRUE, FALSE, TRUE))
      withCallee == PutProp(withIterator, SV("callee"), DataDesc(f, TRUE, FALSE, TRUE))
  IN Alloc(s, withCallee)`,
  // The realm's tables, folded in halves so that building the realm nests log n deep, not n, and
  // with each built-in's keys then in the order of the host's.
  `AddRealmProperties(s, ps) == OrderRealmKeys(AddRealmPropertiesIn(s, ps, 1, Len(ps)), 1)`,
  // V8 creates the properties of its built-ins in an order of its own, which their own keys give.
  // Each built-in that HostKeyOrders lists has the keys it lists first, in that order, and then
  // its others.
  `OrderRealmKeys(s, i) ==
  IF i > Len(HostKeyOrders) THEN s
  ELSE LET order == HostKeyOrders[i].keys
           v == Intrinsic(s, HostKeyOrders[i].name)
           keys == O(s, v).keys
       IN OrderRealmKeys(SetO(s, v, [O(s, v) EXCEPT !.keys = SelectSeq(order, LAMBDA k : k \\in Range(keys)) \\o
                                                        SelectSeq(keys, LAMBDA k : k \\notin Range(order))]), i + 1)`,
  `AddRealmPropertiesIn(s, ps, lo, hi) ==
  IF lo > hi THEN s
  ELSE IF lo = hi THEN AddRealmProperty(s, ps[lo])
  ELSE LET mid == (lo + hi) \\div 2 IN AddRealmPropertiesIn(AddRealmPropertiesIn(s, ps, lo, mid), ps, mid + 1, hi)`,
  // The globals of a new V8 context that JS.tla lacks, console and WebAssembly, each a value that
  // stops at each use, writable and configurable as V8's, in the order of the host's keys.
  `HostContextGlobal(s) == LET d == DefineContextStops(s, <<N("console"), N("WebAssembly")>>) IN IF IsAbrupt(d) THEN d ELSE Ok(OrderRealmKeys(d.s, 1), Empty)`,
  `DefineContextStops(s, names) ==
  IF names = <<>> THEN Ok(s, Empty) ELSE
  LET target == OrdinaryObjectCreate(s, Null)
      value == StoppingProxy(target.s, Val(target), Head(names), <<>>)
      d == DefinePropertyOrThrow(value.s, Intrinsic(s, "GlobalObject"), Str(Head(names)), DataDesc(Val(value), TRUE, FALSE, TRUE))
  IN IF IsAbrupt(d) THEN d ELSE DefineContextStops(d.s, Tail(names))`,
  `HeapAppendFrom(h, seq, i) == HeapAppendIn(h, seq, i, Len(seq))`,
  `HeapAppendIn(h, seq, lo, hi) ==
  IF lo > hi THEN h
  ELSE IF lo = hi THEN HeapAppend(h, seq[lo])
  ELSE LET mid == (lo + hi) \\div 2 IN HeapAppendIn(HeapAppendIn(h, seq, lo, mid), seq, mid + 1, hi)`,
  // HoistFunctions for a script, whose lexical and var environments are the global one, with
  // each function a record [name, site] rather than its node.
  `HoistGlobalFunctions(s, env, fns, declared) ==
  IF fns = <<>> THEN Ok(s, Empty) ELSE
  LET name == Head(fns).name IN
  IF HasLexicalDeclaration(s, env, name) THEN HoistGlobalFunctions(s, env, Tail(fns), declared) ELSE
  LET definable == CanDeclareGlobalVar(s, env, name) IN
  IF IsAbrupt(definable) THEN definable
  ELSE IF Val(definable) = False THEN HoistGlobalFunctions(definable.s, env, Tail(fns), declared) ELSE
  LET created == IF name \\in declared THEN Ok(definable.s, Empty) ELSE CreateGlobalVarBinding(definable.s, env, name, FALSE) IN
  IF IsAbrupt(created) THEN created
  ELSE HoistGlobalFunctions(HoldEnvs([created.s EXCEPT !.hoisted = @ \\cup {<<env, Head(fns).site>>}]),
                            env, Tail(fns), declared \\cup {name})`,
  // FunctionDeclarationInstantiation (§10.2.11) of a function whose parameters are distinct names
  // without initializers and whose body declares nothing and needs no arguments object: the state
  // and the context its body runs in.
  `PlainInstantiation(s, ctx, names, args, strict) ==
  LET bound == BindArguments(CreateBindings(s, ctx.lex, names, strict, FALSE), ctx.lex, names, args, 1)
      le == NewDeclarativeEnvironment(bound, ctx.lex)
  IN IF strict THEN [s |-> bound, ctx |-> [ctx EXCEPT !.var = ctx.lex]]
     ELSE [s |-> le.s, ctx |-> [ctx EXCEPT !.lex = le.e, !.var = ctx.lex]]`,
  `BindArguments(s, env, names, args, i) ==
  IF i > Len(names) THEN s
  ELSE BindArguments(InitializeBinding(s, env, names[i], Arg(args, i)).s, env, names, args, i + 1)`,
  // GetValue of the reference that GetIdentifierReference (§9.1.2.1) gives for name from the
  // environment e: a declarative binding's value, or that of a global environment's declarative
  // part, as GetBindingValue reads it, and any other through the reference.
  `IdentifierValue(s, e, name, strict) ==
  IF e = 0 THEN NotDefined(s, name) ELSE
  LET env == E(s, e) IN
  IF IsDeclarativeKind(env.kind) /\\ name \\notin DOMAIN env.b THEN IdentifierValue(s, env.outer, name, strict)
  ELSE LET binding == env.b[name] IN
  IF env.kind \\in {"declarative", "catch", "function"} \\/ (env.kind = "module" /\\ binding.value.type # "import") THEN
    IF binding.init THEN Ok(s, binding.value) ELSE ThrowMessage(s, "ReferenceError", BeforeInitialization(name))
  ELSE IF env.kind = "global" /\\ name \\in DOMAIN E(s, env.declRec).b THEN
    LET declared == E(s, env.declRec).b[name] IN
    IF declared.init THEN Ok(s, declared.value) ELSE ThrowMessage(s, "ReferenceError", BeforeInitialization(name))
  ELSE GetValueThen(GetIdentifierReference(s, e, name, strict))`,
  // A compiled module's code gives the entries and requests that ParseModule (§16.2.1.7.1) reads
  // of the module's parse node, which ModuleNode gives the program's modules as.
  `ImportEntries(node) == node.imports`,
  `ExportEntries(node) == node.exports`,
  `ModuleRequests(node) == node.requests`,
  `ModuleRequestPhases(node) == node.phases`,
  // HostLoadImportedModule (§16.2.1.10) for a program's host, which loads the module of the file
  // that the referrer's request names, made the first time the host loads it in the realm.
  // Node loads a JSON file only for a request of type json, and loads no other file for one, which
  // it rejects with a TypeError.
  `HostLoadModuleFrom(s, referrer, request) ==
  LET node == ModuleNode(ModuleAt(s, referrer).node.targets[request.specifier])
      type == IF N("type") \\in DOMAIN request.attributes THEN request.attributes[N("type")] ELSE <<>>
  IN IF (node.kind = "json") # (type = N("json")) \\/ type \\notin {<<>>, N("json")} THEN ThrowTypeError(s)
     ELSE LoadModuleNode(s, node)`,
  // The exports of a JSON file, which Node's CommonJS loader and its ESM loader share: the value of
  // its JSON, the first time either loads it, made a loaded module of the CommonJS cache.
  `JsonExports(s, node) ==
  IF node.file \\in DOMAIN s.required THEN Get(s, s.required[node.file].module, SV("exports"))
  ELSE IF ~node.isValid THEN Assert(FALSE, "tla-ts can't load a JSON file that JSON.parse rejects, whose error Node names the file in")
  ELSE LET v == JSONParse(s, Str(node.text), Undefined) IN
  IF IsAbrupt(v) THEN v ELSE
  LET module == OrdinaryObjectCreate(v.s, Intrinsic(v.s, "ObjectPrototype"))
      made == CreateDataProperty(module.s, Val(module), SV("exports"), Val(v))
  IN Ok([made.s EXCEPT !.required = (node.file :> [module |-> Val(module), loaded |-> TRUE]) @@ @], Val(v))`,
  // A CommonJS module that an ES module imports is a Synthetic Module Record whose default export
  // is the module's exports, as Node's ModuleWrap for it gives them. An ES module with an early
  // error throws a SyntaxError, as Node's parse of it does.
  `LoadModuleNode(s, node) ==
  IF <<s.realmId, node.file>> \\in DOMAIN s.moduleIds THEN Ok(s, s.moduleIds[<<s.realmId, node.file>>])
  ELSE IF node.kind = "rejected" THEN ThrowError(s, "SyntaxError")
  ELSE IF node.kind = "json" THEN
    LET exports == JsonExports(s, node) IN
    IF IsAbrupt(exports) THEN exports ELSE
    LET m == Len(exports.s.modules) + 1
        record == ModuleRecord("synthetic", None, Val(exports), <<>>, <<>>, FALSE, <<>>, <<>>, <<>>, <<>>)
    IN Ok([exports.s EXCEPT !.modules = Append(@, record), !.moduleIds = (<<s.realmId, node.file>> :> m) @@ @], m)
  ELSE LET m == Len(s.modules) + 1
           record == IF node.kind = "commonjs"
                     THEN ModuleRecord("synthetic", node, Undefined, <<>>, <<>>, FALSE, <<>>, <<>>, <<>>, <<>>)
                     ELSE SourceTextModule(node)
       IN Ok([s EXCEPT !.modules = Append(@, record), !.moduleIds = (<<s.realmId, node.file>> :> m) @@ @], m)`,
  // The evaluation of a Synthetic Module Record in InnerModuleEvaluation, with the result value
  // given. A CommonJS module's runs its code, as Node's ModuleWrap does once, and sets its default
  // export to the exports, and evaluates to the error it threw from then on.
  `SyntheticEvaluateThen(s, m, value) ==
  LET rec == ModuleAt(s, m) IN
  CASE rec.node = None -> Ok(SyntheticEvaluate(s, m), value)
    [] rec.status = "evaluated" -> IF rec.error = Empty THEN Ok(s, value) ELSE ThrowValue(s, rec.error)
    [] OTHER ->
         LET r == RequireFile(s, rec.node.file, 0)
             set == IF IsAbrupt(r) THEN r ELSE SetCommonJsExports(r.s, rec.env, Val(r), rec.node.exportNames)
         IN IF IsAbrupt(set) THEN Abrupt(SetModule(set.s, m, [status |-> "evaluated", error |-> set.c.value]), set.c)
            ELSE Ok(SetModule(set.s, m, [status |-> "evaluated"]), value)`,
  // The evaluation steps of Node's ModuleWrap of a CommonJS module (createCJSModuleWrap in
  // lib/internal/modules/esm/translators.js): each name its lexer found that the exports have as
  // their own, bound to its value, or undefined where reading it throws, then default and
  // module.exports bound to the exports.
  `SetCommonJsExports(s, env, exports, names) ==
  IF names = <<>> THEN Ok(s, Empty) ELSE
  LET name == Head(names) IN
  IF name \\in {N("default"), N("module.exports")}
  THEN SetCommonJsExports(SetMutableBinding(s, env, name, exports, TRUE).s, env, exports, Tail(names))
  ELSE LET o == ToObject(s, exports) IN
       IF IsAbrupt(o) THEN o ELSE
       LET own == HasOwnProperty(o.s, Val(o), Str(name)) IN
       IF IsAbrupt(own) THEN own
       ELSE IF Val(own) = False THEN SetCommonJsExports(own.s, env, exports, Tail(names)) ELSE
       LET v == Get(own.s, Val(o), Str(name))
           bound == IF IsAbrupt(v) THEN SetMutableBinding(v.s, env, name, Undefined, TRUE)
                    ELSE SetMutableBinding(v.s, env, name, Val(v), TRUE)
       IN SetCommonJsExports(bound.s, env, exports, Tail(names))`,
  // The bindings of a Synthetic Module Record's export names, undefined until it evaluates.
  `BindExportNames(s, env, names) ==
  IF names = <<>> THEN s ELSE
  BindExportNames(InitializeBinding(CreateMutableBinding(s, env, Head(names), FALSE).s, env, Head(names), Undefined).s, env, Tail(names))`,
  // The names that a Synthetic Module Record exports: a CommonJS module's, which Node's lexer finds,
  // and default.
  `SyntheticExportNames(rec) == IF rec.node = None THEN <<N("default")>> ELSE rec.node.exportNames`,
  // RunModule for a program whose code is a module, as the host runs its entry: the module loaded,
  // linked, and evaluated, with the promise of its evaluation as the result's value.
  `RunModuleNode(s, node) ==
  LET loaded == LoadModuleNode(s, node)
      loading == LoadRequestedModules(loaded.s, Val(loaded))
  IN IF Slots(loading.s, Val(loading)).state = "rejected" THEN ThrowRejection(loading.s, Val(loading)) ELSE
     LET link == ModuleLink(loading.s, Val(loaded)) IN
     IF IsAbrupt(link) THEN link ELSE ModuleEvaluate(link.s, Val(loaded))`,
  // Module._load of Node's CommonJS loader (lib/internal/modules/cjs/loader.js) for a file of the
  // program, which require calls: the exports of the module, whose code runs the first time, in
  // the function Node wraps it in, with this as its exports; and, for a module whose code still
  // runs, its exports so far. The state's required holds each module object, whether its code ran,
  // and the file that first required it, parent, or 0 for none, and forgets a module whose code
  // threw. A module with an early error throws a SyntaxError,
  // as Node's compile of it does. Node's require is a function that new constructs
  // too, which the proxy of it stops at.
  `RequireFile(s, id, parent) ==
  IF id \\in DOMAIN s.required THEN
    LET exports == Get(s, s.required[id].module, SV("exports")) IN
    IF IsAbrupt(exports) \\/ s.required[id].loaded THEN exports
    ELSE IF ModuleNode(id).kind = "module" THEN Assert(FALSE, "tla-ts can't require an ES module in a cycle, where Node throws")
    ELSE CircularExports(exports.s, Val(exports))
  ELSE LET node == ModuleNode(id) IN
  IF node.kind = "json" THEN JsonExports(s, node) ELSE
  IF node.kind = "rejected" \\/ (node.kind = "commonjs" /\\ node.code = None) THEN ThrowError(s, "SyntaxError") ELSE
  IF node.kind = "module" THEN
    LET module == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
        r == RequireEsm([module.s EXCEPT !.required = (id :> [module |-> Val(module), loaded |-> FALSE, parent |-> parent]) @@ @], node)
        made == IF IsAbrupt(r) THEN r ELSE CreateDataProperty(r.s, Val(module), SV("exports"), Val(r))
    IN IF IsAbrupt(made) THEN Abrupt([made.s EXCEPT !.required = [i \\in DOMAIN @ \\ {id} |-> @[i]]], made.c)
       ELSE Ok([made.s EXCEPT !.required[id].loaded = TRUE], Val(r))
  ELSE
  LET exports == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      module == OrdinaryObjectCreate(exports.s, Intrinsic(exports.s, "ObjectPrototype"))
      made == CreateDataProperty(module.s, Val(module), SV("exports"), Val(exports))
      require == LET a == Alloc(made.s, BuiltinObject(Intrinsic(made.s, "FunctionPrototype"), <<"Module", "require">>, 1,
                                                       N("require"), TRUE, id, made.s.realmId))
                 IN Ok(a.s, a.v)
      moduleProxy == StoppingProxy(require.s, Val(module), N("module"), <<[trap |-> SV("get"), method |-> "moduleExportsGet"],
                                                              [trap |-> SV("set"), method |-> "moduleExportsSet"]>>)
      requireProxy == StoppingProxy(moduleProxy.s, Val(require), N("require"), <<[trap |-> SV("apply"), method |-> "requireApply"]>>)
      f == CodeFunctionCreate(requireProxy.s, Intrinsic(requireProxy.s, "FunctionPrototype"), node.code, FALSE, s.globalEnv, NoPrivateEnvironment)
      r == Call([f.s EXCEPT !.required = (id :> [module |-> Val(module), loaded |-> FALSE, parent |-> parent]) @@ @], f.v, Val(exports),
                <<Val(exports), Val(requireProxy), Val(moduleProxy), Str(node.filename), Str(node.dirname)>>)
  IN IF IsAbrupt(r) THEN Abrupt([r.s EXCEPT !.required = [i \\in DOMAIN @ \\ {id} |-> @[i]]], r.c)
     ELSE Get([r.s EXCEPT !.required[id].loaded = TRUE], Val(module), SV("exports"))`,
  // require of an ES module, as Node's loaders run it (loadESMFromCJS, importSyncForRequire and
  // populateCJSExportsFromESM): the module loaded, linked, and evaluated at once, which a graph that
  // awaits at its top level can't be, where Node throws, and its exports: its export named
  // module.exports, or its namespace, or, where it exports a default and no __esModule, the
  // namespace of its facade, which exports its names, its default, and __esModule as true.
  `RequireEsm(s, node) ==
  LET loaded == LoadModuleNode(s, node) IN
  IF IsAbrupt(loaded) THEN loaded ELSE
  LET m == Val(loaded) IN
  IF ModuleAt(loaded.s, m).status \\in {"evaluating", "evaluating-async"}
  THEN Assert(FALSE, "tla-ts can't require an ES module in a cycle, where Node throws") ELSE
  LET evaluated == EvaluateNow(loaded.s, m) IN
  IF IsAbrupt(evaluated) THEN evaluated ELSE
  LET ns == GetModuleNamespace(evaluated.s, m, FALSE)
      whole == HasOwnProperty(ns.s, Val(ns), SV("module.exports"))
      default == IF IsAbrupt(whole) THEN whole ELSE HasOwnProperty(whole.s, Val(ns), SV("default"))
      esModule == IF IsAbrupt(default) THEN default ELSE HasOwnProperty(default.s, Val(ns), SV("__esModule"))
  IN CASE IsAbrupt(esModule) -> esModule
       [] Val(whole) = True -> Get(esModule.s, Val(ns), SV("module.exports"))
       [] Val(default) = False \\/ Val(esModule) = True -> Ok(esModule.s, Val(ns))
       [] node.facade = 0 -> Assert(FALSE, "tla-ts can't make the facade of an ES module that Node gives a require of it")
       [] OTHER ->
            LET facade == LoadModuleNode(esModule.s, ModuleNode(node.facade))
                done == IF IsAbrupt(facade) THEN facade ELSE EvaluateNow(facade.s, Val(facade))
            IN IF IsAbrupt(done) THEN done ELSE GetModuleNamespace(done.s, Val(facade), FALSE)`,
  // A module loaded, linked, and evaluated at once, as Node's ModuleJobSync runs it for a require,
  // which throws what the evaluation threw. A graph that awaits at its top level stops, where Node
  // throws.
  `EvaluateNow(s, m) ==
  LET loading == LoadRequestedModules(s, m) IN
  IF Slots(loading.s, Val(loading)).state = "rejected" THEN ThrowRejection(loading.s, Val(loading)) ELSE
  LET link == ModuleLink(loading.s, m) IN
  IF IsAbrupt(link) THEN link
  ELSE IF IsAsyncGraph(link.s, <<m>>, {}) THEN Assert(FALSE, "tla-ts can't require an ES module that awaits at its top level, where Node throws") ELSE
  LET promise == ModuleEvaluate(link.s, m) IN
  IF Slots(promise.s, Val(promise)).state = "rejected" THEN ThrowRejection(promise.s, Val(promise))
  ELSE Ok(promise.s, Empty)`,
  // Whether a module or one that it requests, of the modules given and those they request, awaits at
  // its top level (IsGraphAsync of V8's modules).
  `IsAsyncGraph(s, modules, seen) ==
  IF modules = <<>> THEN FALSE ELSE
  LET m == Head(modules) rec == ModuleAt(s, m) IN
  IF m \\in seen \\/ rec.kind # "source" THEN IsAsyncGraph(s, Tail(modules), seen \\cup {m})
  ELSE rec.hasTLA \\/ IsAsyncGraph(s, Tail(modules) \\o MapSeq(rec.requests, LAMBDA r : rec.loaded[r]), seen \\cup {m})`,
  // The host's code for import(), NODE_IMPORT's function, called with the host's functions that it
  // takes, whose result the state keeps as the function that import() calls.
  `SetupHostImport(s, id) ==
  LET f == CodeFunctionCreate(s, Intrinsic(s, "FunctionPrototype"), ModuleNode(id).code, FALSE, s.globalEnv, NoPrivateEnvironment)
      fns == HostImportFunctions(f.s, <<"hostLoad", "hostDependencies", "hostIsInstantiated", "hostInstantiate", "hostEvaluate", "hostNamespace", "hostFailure", "hostUntrace">>, <<>>)
      r == Call(fns.s, f.v, Undefined, fns.v)
  IN IF IsAbrupt(r) THEN r ELSE Ok([r.s EXCEPT !.hostImport = Val(r)], Empty)`,
  `HostImportFunctions(s, methods, acc) ==
  IF methods = <<>> THEN [s |-> s, v |-> acc] ELSE
  LET f == CreateBuiltinFunction(s, <<"Module", Head(methods)>>, 0, <<>>, Empty) IN
  HostImportFunctions(f.s, Tail(methods), Append(acc, Val(f)))`,
  // EvaluateImportCall (§13.3.10.2) as V8 runs it, once the call's specifier and options are
  // evaluated: the specifier as a string and the options' attributes, a throw of either rejecting
  // the call's promise, then the call's promise resolved with the promise of the host's code for
  // import(), with the file of the code that calls it, so that it settles a job after the host's,
  // as the order of Node's jobs shows.
  `HostImportCall(s, file, specifier, options) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      str == ToStr(cap.s, specifier)
      attributes == IF IsAbrupt(str) THEN str ELSE NodeImportAttributes(str.s, options)
  IN IF IsAbrupt(attributes) THEN RejectWith(attributes, Val(cap)) ELSE
  LET host == Call(attributes.s, s.hostImport, Undefined,
                   <<Val(str), IntV(file), IF N("type") \\in DOMAIN Val(attributes) THEN Str(Val(attributes)[N("type")]) ELSE Undefined>>)
      resolved == IF IsAbrupt(host) THEN host ELSE Call(host.s, Val(cap).resolve, Undefined, <<Val(host)>>)
  IN IF IsAbrupt(resolved) THEN resolved ELSE Ok(resolved.s, Val(cap).promise)`,
  // EvaluateImportCall of an import.source() call, as HostImportCall runs it until the host loads
  // the module: a throw of the specifier's string rejects the call's promise, and Node has the
  // source of none of the modules it loads.
  `HostImportSourceCall(s, specifier) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      str == ToStr(cap.s, specifier)
  IN IF IsAbrupt(str) THEN RejectWith(str, Val(cap))
     ELSE Assert(FALSE, "tla-ts can't import a module's source, which Node rejects")`,
  // The attributes of import()'s options, as V8 reads them, where each is type, which Node's loader
  // supports and rejects others of later.
  `NodeImportAttributes(s, options) ==
  IF options = Undefined THEN Ok(s, NoAttributes)
  ELSE IF ~IsObject(options) THEN ThrowTypeError(s) ELSE
  LET with == Get(s, options, SV("with")) IN
  IF IsAbrupt(with) \\/ Val(with) = Undefined THEN IF IsAbrupt(with) THEN with ELSE Ok(with.s, NoAttributes)
  ELSE IF ~IsObject(Val(with)) THEN ThrowTypeError(with.s) ELSE
  LET entries == EnumerableOwnProperties(with.s, Val(with), "pair")
      pairs == Range(Val(entries))
  IN IF IsAbrupt(entries) THEN entries
     ELSE IF \\E pair \\in pairs : ~IsString(pair[2]) THEN ThrowTypeError(entries.s)
     ELSE IF \\E pair \\in pairs : pair[1].value # N("type") THEN Assert(FALSE, "tla-ts can't import a module with an attribute other than type, which Node rejects later")
     ELSE Ok(entries.s, [key \\in {pair[1].value : pair \\in pairs} |-> (CHOOSE pair \\in pairs : pair[1].value = key)[2].value])`,
  // getExportsForCircularRequire of Node's CommonJS loader, which gives the exports of a module
  // whose code still runs a prototype that warns of each property that it lacks, where they are
  // an object of Object.prototype that doesn't mark itself an ES module's.
  `CircularExports(s, exports) ==
  IF ~IsObject(exports) \\/ O(s, exports).class = "proxy" \\/ O(s, exports).proto # Intrinsic(s, "ObjectPrototype") THEN Ok(s, exports) ELSE
  LET esModule == Get(s, exports, SV("__esModule")) IN
  IF IsAbrupt(esModule) \\/ ToBooleanValue(Val(esModule)) THEN IF IsAbrupt(esModule) THEN esModule ELSE Ok(esModule.s, exports)
  ELSE Assert(FALSE, "tla-ts can't give the exports of a CommonJS module in a cycle the prototype that Node gives them")`,
  // What of Node a program reaches that the runtime has only part of, such as a CommonJS module's
  // module and require: a proxy whose handler stops at every operation but its allowed traps,
  // which reach only what the runtime has, such as module.exports and a call of require.
  `StoppingProxy(s, target, name, allowed) ==
  LET handler == OrdinaryObjectCreate(s, Null)
      stop == CreateBuiltinFunction(handler.s, <<"Module", "hostStop">>, 0, <<>>, name)
  IN ProxyCreate(AllowTraps(DefineTraps(stop.s, Val(handler), Val(stop), CommonJsTraps), Val(handler), allowed),
                 target, Val(handler))`,
  `CommonJsTraps ==
  <<SV("getPrototypeOf"), SV("setPrototypeOf"), SV("isExtensible"), SV("preventExtensions"), SV("getOwnPropertyDescriptor"),
    SV("defineProperty"), SV("has"), SV("get"), SV("set"), SV("deleteProperty"), SV("ownKeys"), SV("apply"), SV("construct")>>`,
  `DefineTraps(s, handler, trap, names) ==
  IF names = <<>> THEN s ELSE DefineTraps(CreateDataProperty(s, handler, Head(names), trap).s, handler, trap, Tail(names))`,
  `AllowTraps(s, handler, allowed) ==
  IF allowed = <<>> THEN s ELSE
  LET f == CreateBuiltinFunction(s, <<"Module", Head(allowed).method>>, 0, <<>>, IF "data" \\in DOMAIN Head(allowed) THEN Head(allowed).data ELSE Empty) IN
  AllowTraps(CreateDataProperty(f.s, handler, Head(allowed).trap, Val(f)).s, handler, Tail(allowed))`,
  // The host's globals and built-ins' properties that a module program names and JS.tla's realm
  // lacks, on the global object and the intrinsics as the host's own context has them, where a
  // module runs. One whose value is a primitive has the host's value. One whose value is a function
  // or an object is a proxy whose handler stops at every operation, whose target is a function
  // where the host's value is one, and a constructor where it's one, so that a new of it reaches
  // the handler. A new of a constructor that makes an object quietly, which runs nothing a program
  // sees but its arguments' conversions until it uses the object, as TextEncoder's, makes a proxy
  // that stops at every operation. One that the host gives a getter has a getter that gives the
  // proxy, or undefined where the host's gives undefined, and a setter that stops. Any other
  // accessor stops where it's read or written.
  `DefineHost(s, properties) ==
  LET handler == OrdinaryObjectCreate(s, Null)
      trap == CreateBuiltinFunction(handler.s, <<"Module", "hostTrap">>, 0, <<>>, Empty)
      construct == CreateBuiltinFunction(trap.s, <<"Module", "hostConstruct">>, 0, <<>>, Empty)
      traps == AllowTraps(DefineTraps(construct.s, Val(handler), Val(trap), CommonJsTraps), Val(handler),
                          <<[trap |-> SV("construct"), method |-> "hostConstruct"]>>)
  IN DefineHostWith([traps EXCEPT !.hostHandler = Val(handler)], Val(handler), properties)`,
  `DefineHostWith(s, handler, properties) ==
  IF properties = <<>> THEN Ok(s, Empty) ELSE
  LET p == Head(properties)
      stop == LET a == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"),
                                              <<"Module", IF p.isQuiet THEN "hostQuietConstructor" ELSE "hostStop">>, 0, <<>>,
                                              p.isConstructor, p.name, s.realmId))
              IN Ok(a.s, a.v)
      target == CASE p.kind = "function" -> stop
                  [] p.kind = "console" -> ConsoleObject(stop.s)
                  [] p.kind = "process" -> ProcessObject(stop.s)
                  [] p.kind = "performance" -> PerformanceObject(stop.s)
                  [] OTHER -> LET a == Alloc(stop.s, MakeObject(Null, "ordinary", [hostName |-> p.name])) IN Ok(a.s, a.v)
      value == CASE p.kind = "value" -> Ok(target.s, p.value)
                 [] p.kind \\in {"undefined", "accessor"} -> Ok(target.s, Undefined)
                 [] p.kind = "console" -> StoppingProxy(target.s, Val(target), p.name, <<[trap |-> SV("get"), method |-> "consoleGet"]>>)
                 [] p.kind = "process" -> StoppingProxy(target.s, Val(target), p.name, <<[trap |-> SV("get"), method |-> "processGet"]>>)
                 [] p.kind \\in {"queueMicrotask", "setImmediate", "clearImmediate"} -> HostMethod(target.s, p.name, 1, TRUE, p.name, p.kind, Empty)
                 [] p.kind = "MessageChannel" -> MessageChannelConstructor(target.s)
                 [] p.kind = "performance" ->
                      StoppingProxy(target.s, Val(target), p.name, <<[trap |-> SV("get"), method |-> "performanceGet"],
                                                                     [trap |-> SV("set"), method |-> "performanceSet"]>>)
                 [] OTHER -> ProxyCreate(target.s, Val(target), handler)
      getter == IF p.kind = "accessor" THEN Ok(value.s, Val(stop))
                ELSE CreateBuiltinFunction(value.s, <<"Module", "hostGlobal">>, 0, <<>>, Val(value))
      d == IF p.kind = "performance" THEN ReplaceableAccessor(value.s, Intrinsic(s, p.owner), p.name, Val(value))
           ELSE IF p.isAccessor
           THEN DefinePropertyOrThrow(getter.s, Intrinsic(s, p.owner), Str(p.name), AccessorDesc(Val(getter), Val(stop), p.enumerable, p.configurable))
           ELSE DefinePropertyOrThrow(value.s, Intrinsic(s, p.owner), Str(p.name), DataDesc(Val(value), p.writable, p.enumerable, p.configurable))
  IN IF IsAbrupt(d) THEN d ELSE DefineHostWith(d.s, handler, Tail(properties))`,
  // An accessor of the host that a program may replace the value of, as Node's
  // defineReplaceableLazyAttribute defines performance on the global object (lib/internal/util.js):
  // its getter gives the host's value until its setter, which ignores its receiver, keeps another,
  // which each later read gives. Both are functions of Node's code, whose names and lengths a
  // program may read.
  `ReplaceableAccessor(s, owner, name, value) ==
  LET cell == Alloc(s, MakeObject(Null, "cell", [value |-> value]))
      get == HostMethod(cell.s, N("get ") \\o name, 0, TRUE, name, "replaceableGet", cell.v)
      set == HostMethod(get.s, N("set ") \\o name, 1, TRUE, name, "replaceableSet", cell.v)
  IN DefinePropertyOrThrow(set.s, owner, Str(name), AccessorDesc(Val(get), Val(set), TRUE, TRUE))`,
  // import.meta of module m, as Node gives it: an object without a prototype whose dirname,
  // filename, and url are where the host loaded m from, whose resolve, which the runtime leaves
  // out, stops, and whose main tells whether m is the entry, the module the host loaded first. Of a
  // module the host gives no file of, the properties but main are accessors that stop.
  `ImportMeta(s, m) ==
  LET o == OrdinaryObjectCreate(s, Null)
      file == ModuleAt(s, m).node.file
      path == HostFilePath(file)
      url == HostFileLocation(file)
      slash == {i \\in DOMAIN path : path[i] = 47 /\\ \\A j \\in DOMAIN path : path[j] = 47 => j <= i}
      directory == IF slash = {} THEN N(".") ELSE LET i == CHOOSE i \\in slash : TRUE IN IF i = 1 THEN N("/") ELSE SubSeq(path, 1, i - 1)
  IN IF path = Empty \\/ url = Empty THEN
       LET stop == CreateBuiltinFunction(o.s, <<"Module", "hostStop">>, 0, <<>>, N("import.meta"))
           d == DefineMetaProperties(stop.s, Val(o), Val(stop), <<N("dirname"), N("filename"), N("main"), N("resolve"), N("url")>>, m = 1)
       IN IF IsAbrupt(d) THEN d ELSE Ok(d.s, Val(o))
     ELSE
       LET resolve == CreateBuiltinFunction(o.s, <<"Module", "hostStop">>, 1, N("resolve"), N("import.meta.resolve"))
           d == DefineDataProperties(resolve.s, Val(o),
                  <<<<N("dirname"), Str(directory)>>, <<N("filename"), Str(path)>>, <<N("main"), Bool(m = 1)>>,
                    <<N("resolve"), Val(resolve)>>, <<N("url"), Str(url)>>>>)
       IN IF IsAbrupt(d) THEN d ELSE Ok(d.s, Val(o))`,
  `DefineDataProperties(s, o, pairs) ==
  IF pairs = <<>> THEN Ok(s, Empty) ELSE
  LET d == DefinePropertyOrThrow(s, o, Str(Head(pairs)[1]), DataDesc(Head(pairs)[2], TRUE, TRUE, TRUE))
  IN IF IsAbrupt(d) THEN d ELSE DefineDataProperties(d.s, o, Tail(pairs))`,
  `DefineMetaProperties(s, o, stop, names, isMain) ==
  IF names = <<>> THEN Ok(s, Empty) ELSE
  LET d == DefinePropertyOrThrow(s, o, Str(Head(names)),
             IF Head(names) = N("main") THEN DataDesc(Bool(isMain), TRUE, TRUE, TRUE) ELSE AccessorDesc(stop, stop, TRUE, TRUE))
  IN IF IsAbrupt(d) THEN d ELSE DefineMetaProperties(d.s, o, stop, Tail(names), isMain)`,
  // The steps of a constructor of the host that makes its object quietly, from the arguments it
  // converts: TextEncoder's and AbortController's, which convert none, and TextDecoder's, as Node's
  // runs them
  // (lib/internal/encoding.js), of a label of UTF-8, and of options that it reads fatal and ignoreBOM
  // of, then ignoreBOM and fatal again. A label of another encoding, which the host's table of labels
  // decides, stops.
  `QuietConstruct(s, name, args) ==
  IF name \\in {N("TextEncoder"), N("AbortController")} THEN Ok(s, Empty) ELSE
  LET label == IF Arg(args, 1) = Undefined THEN Ok(s, Str(N("utf-8"))) ELSE ToStr(s, Arg(args, 1))
      options == Arg(args, 2)
  IN IF IsAbrupt(label) THEN label
     ELSE IF options \\notin {Undefined, Null} /\\ ~IsObject(options) THEN HostStop(name)
     ELSE IF Val(label).value \\notin {N("utf-8"), N("utf8"), N("unicode-1-1-utf-8"), N("unicode11utf8"), N("unicode20utf8"), N("x-unicode20utf8")}
     THEN HostStop(name)
     ELSE IF options \\in {Undefined, Null} THEN Ok(label.s, Empty)
     ELSE ReadOptions(label.s, options, <<SV("fatal"), SV("ignoreBOM"), SV("ignoreBOM"), SV("fatal")>>)`,
  `ReadOptions(s, options, keys) ==
  IF keys = <<>> THEN Ok(s, Empty) ELSE
  LET r == Get(s, options, Head(keys)) IN IF IsAbrupt(r) THEN r ELSE ReadOptions(r.s, options, Tail(keys))`,
  // A stop at what of the host that JS.tla leaves out a program uses, by its name's code units.
  `HostStop(name) == Assert(FALSE, "tla-ts can't run the host's " \\o UnitsText(name) \\o ", which JS.tla leaves out")`,
  // The TLA+ string of code units that a TLA+ string can hold.
  `UnitsText(units) ==
  IF units = <<>> THEN "" ELSE (CHOOSE c \\in DOMAIN CharacterUnits : CharacterUnits[c] = Head(units)) \\o UnitsText(Tail(units))`,
  // TextEncoder's encode, as Node's runs it: the UTF-8 bytes of the string of input, where a lone
  // surrogate is U+FFFD, in a new Uint8Array.
  `TextEncode(s, input) ==
  LET str == ToStr(s, input) IN
  IF IsAbrupt(str) THEN str ELSE
  LET bytes == Utf8Bytes(Val(str).value, 1, <<>>)
      array == CreateArrayFromList(str.s, [i \\in 1..Len(bytes) |-> IntV(bytes[i])])
  IN IF IsAbrupt(array) THEN array
     ELSE Construct(array.s, Intrinsic(array.s, "Uint8Array"), <<Val(array)>>, Intrinsic(array.s, "Uint8Array"))`,
  `Utf8Bytes(u, k, acc) ==
  IF k > Len(u) THEN acc ELSE
  IF u[k] >= 55296 /\\ u[k] <= 56319 /\\ k < Len(u) /\\ u[k + 1] >= 56320 /\\ u[k + 1] <= 57343
  THEN Utf8Bytes(u, k + 2, acc \\o UTF8Encode((u[k] - 55296) * 1024 + u[k + 1] - 56320 + 65536))
  ELSE Utf8Bytes(u, k + 1, acc \\o UTF8Encode(IF u[k] >= 55296 /\\ u[k] <= 57343 THEN 65533 ELSE u[k]))`,
  // Whether a value is the proxy that DefineHost made of the host's constructor of a name, the one
  // proxy whose target is that constructor, which a program can't reach.
  `IsHostConstructor(s, v, name) ==
  /\\ IsObject(v) /\\ O(s, v).class = "proxy"
  /\\ IsObject(O(s, v).slots.target) /\\ "id" \\in DOMAIN O(s, O(s, v).slots.target).slots
  /\\ O(s, O(s, v).slots.target).slots.id = <<"Module", "hostQuietConstructor">>
  /\\ O(s, O(s, v).slots.target).slots.data = name`,
  // Whether a value is a proxy that stands for an object of the host of a name, such as a Timeout,
  // which stops at every operation.
  `IsHostObject(s, v, name) ==
  /\\ IsObject(v) /\\ O(s, v).class = "proxy" /\\ IsObject(O(s, v).slots.target)
  /\\ O(s, O(s, v).slots.target).slots = [hostName |-> name]`,
  // Node's AbortController, of which a program reads only its signal, the same AbortSignal at each
  // read, of which it reads only aborted, which is false until abort, which stops, aborts it, as
  // React's caches read it.
  `AbortControllerObject(s, instance) ==
  LET target == Alloc(s, MakeObject(Null, "ordinary", [hostName |-> N("AbortSignal")]))
      signal == StoppingProxy(target.s, target.v, N("AbortSignal"), <<[trap |-> SV("get"), method |-> "abortSignalGet"]>>)
  IN StoppingProxy(signal.s, instance, N("AbortController"), <<[trap |-> SV("get"), method |-> "abortControllerGet", data |-> Val(signal)]>>)`,
  // Node's MessageChannel, a constructor of no arguments that a program may only call with new,
  // whose ports' postMessage and close are the same functions on each port, as Node's
  // MessagePort.prototype has them.
  `MessageChannelConstructor(s) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, 0, N("MessageChannel"), TRUE, N("MessageChannel"), s.realmId))
      post == HostMethod(f.s, N("postMessage"), 0, TRUE, N("MessagePort"), "portPostMessage", Empty)
      close == HostMethod(post.s, N("close"), 1, TRUE, N("MessagePort"), "portClose", Empty)
      methods == OrdinaryObjectCreate(close.s, Null)
      withPost == CreateDataProperty(methods.s, Val(methods), SV("postMessage"), Val(post))
      withClose == CreateDataProperty(withPost.s, Val(methods), SV("close"), Val(close))
  IN StoppingProxy(withClose.s, f.v, N("MessageChannel"),
                   <<[trap |-> SV("get"), method |-> "hostMethodGet", data |-> N("MessageChannel")],
                     [trap |-> SV("construct"), method |-> "messageChannelConstruct", data |-> Val(methods)]>>)`,
  // A MessageChannel, of which a program reads only port1 and port2, two ports that each post to
  // the other. A port's target holds what Node's keeps: its onmessage, the port it posts to,
  // whether it listens, which it does once a program sets its onmessage, and whether the channel
  // closed.
  `MessageChannelObject(s, methods) ==
  LET t1 == Alloc(s, MakeObject(Null, "ordinary", [hostName |-> N("MessagePort")]))
      t2 == Alloc(t1.s, MakeObject(Null, "ordinary", [hostName |-> N("MessagePort")]))
      traps == <<[trap |-> SV("get"), method |-> "messagePortGet", data |-> methods], [trap |-> SV("set"), method |-> "messagePortSet"]>>
      p1 == StoppingProxy(t2.s, t1.v, N("MessagePort"), traps)
      p2 == StoppingProxy(p1.s, t2.v, N("MessagePort"), traps)
      ports == SetPortFields(SetPortFields(p2.s, t1.v, Val(p2)), t2.v, Val(p1))
      c == Alloc(ports, MakeObject(Null, "ordinary", [hostName |-> N("MessageChannel")]))
      withPort1 == CreateDataProperty(c.s, c.v, SV("port1"), Val(p1))
      withPort2 == CreateDataProperty(withPort1.s, c.v, SV("port2"), Val(p2))
  IN StoppingProxy(withPort2.s, c.v, N("MessageChannel"), <<[trap |-> SV("get"), method |-> "messageChannelGet"]>>)`,
  `SetPortFields(s, target, peer) ==
  LET a == CreateDataProperty(s, target, SV("onmessage"), Null)
      b == CreateDataProperty(a.s, target, SV("peer"), peer)
      c == CreateDataProperty(b.s, target, SV("started"), False)
  IN CreateDataProperty(c.s, target, SV("closed"), False).s`,
  // What a port's target holds of key, of the port.
  `PortField(s, port, key) == OrdinaryGetOwnProperty(O(s, O(s, port).slots.target), key).value`,
  `SetPortField(s, port, key, value) == CreateDataProperty(s, O(s, port).slots.target, key, value).s`,
  // Whether a MessagePort of the heap listens and its channel is open, which keeps Node running.
  `IsPortListening(s) ==
  \\E i \\in 1..s.objs.size :
    LET o == HeapGet(s.objs, i) IN
    /\\ o.class = "ordinary" /\\ o.slots = [hostName |-> N("MessagePort")]
    /\\ OrdinaryGetOwnProperty(o, SV("started")).value = True /\\ OrdinaryGetOwnProperty(o, SV("closed")).value = False`,
  // Whether a receiver is the proxy of a target, which a getter of the host's object reads as the
  // object, where another receiver's brand check would throw.
  `IsHostView(s, receiver, target) ==
  IsObject(receiver) /\\ O(s, receiver).class = "proxy" /\\ O(s, receiver).slots.target = target`,
  // Whether an object is a function of the host's code, which the runtime makes as a built-in of
  // its module.
  `IsHostCode(s, o) == O(s, o).class = "builtin" /\\ O(s, o).slots.id[1] = "Module"`,
  // A function of the host, as a proxy that stops at every operation but typeof.
  `HostFunction(s, name) ==
  LET stop == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, 0, <<>>, FALSE, name, s.realmId))
  IN ProxyCreate(stop.s, stop.v, s.hostHandler)`,
  // Node's process, of which a program reads only hrtime, whose bigint it may only read, and
  // getBuiltinModule, of async_hooks, of which it reads only AsyncResource, whose name and length
  // it may read and whose objects, which it makes with new and nothing else, run a function in
  // their scope and emit their destroy, as Node's do (lib/async_hooks.js) where no hook
  // of async_hooks observes them, which a program would make by reading more of async_hooks, and
  // AsyncLocalStorage, which makes an object of no arguments, at whose every use the program stops,
  // as its store follows the async context that JS.tla's jobs don't carry. A program reads
  // process.env as the compile gives it.
  `ProcessObject(s) ==
  LET bigint == HostFunction(s, N("process.hrtime.bigint"))
      hrtimeTarget == Alloc(bigint.s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, 0, <<>>, FALSE,
                                                    N("process.hrtime"), s.realmId))
      hrtime == StoppingProxy(hrtimeTarget.s, hrtimeTarget.v, N("process.hrtime"),
                              <<[trap |-> SV("get"), method |-> "hrtimeGet", data |-> Val(bigint)]>>)
      o == OrdinaryObjectCreate(hrtime.s, Intrinsic(s, "ObjectPrototype"))
      withHrtime == CreateDataProperty(o.s, Val(o), SV("hrtime"), Val(hrtime))
      load == HostMethod(withHrtime.s, N("getBuiltinModule"), 1, TRUE, N("getBuiltinModule"), "getBuiltinModule", Empty)
      made == CreateDataProperty(load.s, Val(o), SV("getBuiltinModule"), Val(load))
  IN Ok(made.s, Val(o))`,
  // Node's async_hooks, the one object that process.getBuiltinModule and require give, which the
  // state's required holds under the file number 0, the first time either asks for it.
  `AsyncHooksModule(s) ==
  IF 0 \\in DOMAIN s.required THEN Get(s, s.required[0].module, SV("exports")) ELSE
  LET run == HostMethod(s, N("runInAsyncScope"), 2, FALSE, N("AsyncResource"), "asyncRun", Empty)
      destroy == HostMethod(run.s, N("emitDestroy"), 0, FALSE, N("AsyncResource"), "asyncDestroy", Empty)
      resource == Alloc(destroy.s, BuiltinObject(Intrinsic(destroy.s, "FunctionPrototype"), <<"Module", "asyncResource">>, 1,
                                                 N("AsyncResource"), TRUE, [run |-> Val(run), destroy |-> Val(destroy)], destroy.s.realmId))
      resourceProxy == StoppingProxy(resource.s, resource.v, N("AsyncResource"),
                                     <<[trap |-> SV("get"), method |-> "asyncResourceClassGet"],
                                       [trap |-> SV("construct"), method |-> "asyncResourceConstruct"]>>)
      hooks == OrdinaryObjectCreate(resourceProxy.s, Null)
      withResource == CreateDataProperty(hooks.s, Val(hooks), SV("AsyncResource"), Val(resourceProxy))
      storage == Alloc(withResource.s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, 0, <<>>, TRUE,
                                                     N("AsyncLocalStorage"), s.realmId))
      storageProxy == StoppingProxy(storage.s, storage.v, N("AsyncLocalStorage"),
                                    <<[trap |-> SV("construct"), method |-> "asyncLocalStorageConstruct"]>>)
      withStorage == CreateDataProperty(storageProxy.s, Val(hooks), SV("AsyncLocalStorage"), Val(storageProxy))
      hooksProxy == StoppingProxy(withStorage.s, Val(hooks), N("async_hooks"), <<[trap |-> SV("get"), method |-> "asyncHooksGet"]>>)
  IN HoldModule(hooksProxy.s, 0, Val(hooksProxy))`,
  // A built-in module of Node that JS.tla has none of, the one object that each require of it
  // gives, which the state's required holds under the number k: a proxy that stops at every
  // operation but its allowed traps, such as util's read of TextEncoder, whose target is a function
  // where Node's module is one, such as stream's Stream, so that typeof gives what Node's does.
  `BuiltinModule(s, k, name, allowed, isFunction) ==
  IF k \\in DOMAIN s.required THEN Get(s, s.required[k].module, SV("exports")) ELSE
  LET target == IF isFunction
                THEN LET a == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, 0, <<>>, TRUE, name, s.realmId))
                     IN Ok(a.s, a.v)
                ELSE OrdinaryObjectCreate(s, Null)
      proxy == StoppingProxy(target.s, Val(target), name, allowed)
  IN HoldModule(proxy.s, k, Val(proxy))`,
  // A built-in module of Node, whose exports the state's required holds under the number k, so
  // that each require of it gives the same object.
  `HoldModule(s, k, exports) ==
  LET module == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      made == CreateDataProperty(module.s, Val(module), SV("exports"), exports)
  IN Ok([made.s EXCEPT !.required = (k :> [module |-> Val(module), loaded |-> TRUE]) @@ @], exports)`,
  // Node's performance, of which a program reads only now, which it calls on performance, whose
  // time each run reads anew, so it gives HostTime, at whose reading a compiled spec stops.
  `PerformanceObject(s) ==
  LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      now == HostMethod(o.s, N("now"), 0, FALSE, N("performance.now"), "performanceNow", Val(o))
  IN Ok(CreateDataProperty(now.s, Val(o), SV("now"), Val(now)).s, Val(o))`,
  // A method of the host, as a proxy of a function of its name and length, which a program may
  // read, and whose call runs the method's steps, which a program may only call: every other
  // operation stops, as the function's source text, which Node's has, does, and a new of it, where
  // Node's is a constructor, which a new of a function that isn't one would throw.
  `HostMethod(s, name, length, isConstructor, stopName, method, data) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, length, name, isConstructor, stopName, s.realmId))
  IN StoppingProxy(f.s, f.v, stopName, <<[trap |-> SV("get"), method |-> "hostMethodGet", data |-> stopName],
                                           [trap |-> SV("apply"), method |-> method, data |-> data]>>)`,
  // Node's console, of which a program reads only the methods that write what they're given, V8's
  // timeStamp, which marks the inspector's timeline, the methods that group what the others write,
  // and createTask: each but createTask writes nothing that the program reads, where the values
  // it's given are primitives, which no code of the program runs to format.
  `ConsoleObject(s) ==
  LET o == OrdinaryObjectCreate(s, Intrinsic(s, "ObjectPrototype"))
      run == HostMethod(o.s, N("run"), 0, TRUE, N("console task's run"), "taskRun", Empty)
      createTask == CreateBuiltinFunction(run.s, <<"Module", "createTask">>, 0, N("createTask"), Val(run))
      made == CreateDataProperty(createTask.s, Val(o), SV("createTask"), Val(createTask))
  IN Ok(ConsoleMethods(made.s, Val(o), <<N("log"), N("info"), N("debug"), N("warn"), N("error"), N("timeStamp"),
                                         N("group"), N("groupCollapsed"), N("groupEnd")>>), Val(o))`,
  `ConsoleMethods(s, o, names) ==
  IF names = <<>> THEN s ELSE
  LET f == CreateBuiltinFunction(s, <<"Module", "consoleWrite">>, 0, Head(names), Empty) IN
  ConsoleMethods(CreateDataProperty(f.s, o, Str(Head(names)), Val(f)).s, o, Tail(names))`,
  // Module.prototype.require of Node's CommonJS loader for the module of the file referrer, which
  // loads the file of a specifier that its code requires.
  `Require(s, referrer, id) ==
  IF id \\in {SV("node:async_hooks"), SV("async_hooks")} THEN AsyncHooksModule(s)
  ELSE IF id \\in {SV("node:util"), SV("util")} THEN BuiltinModule(s, -1, N("util"), <<[trap |-> SV("get"), method |-> "utilGet"]>>, FALSE)
  ELSE IF id \\in {SV("node:crypto"), SV("crypto")} THEN BuiltinModule(s, -2, N("crypto"), <<>>, FALSE)
  ELSE IF id \\in {SV("node:stream"), SV("stream")} THEN BuiltinModule(s, -3, N("stream"), <<>>, TRUE)
  ELSE IF ~IsString(id) THEN Assert(FALSE, "tla-ts can't require a module other than a file that a string names")
  ELSE IF id.value \\in ModuleNode(referrer).missing THEN RequireNotFound(s, referrer, id.value)
  ELSE IF id.value \\notin DOMAIN ModuleNode(referrer).targets
  THEN Assert(FALSE, "tla-ts can't load the module " \\o UnitsText(id.value))
  ELSE RequireFile(s, ModuleNode(referrer).targets[id.value], referrer)`,
  // The error that Node's require throws where it finds no module for the request of the file
  // referrer (Module._resolveFilename of lib/internal/modules/cjs/loader.js): an Error whose message
  // names the request and the stack of the files that required one another, each the file that
  // first required the one before, to one that no file required, which its requireStack lists.
  `RequireNotFound(s, referrer, request) ==
  LET stackFiles == RequireStack(s, referrer)
      a == Alloc(s, MakeObject(Obj(s.realm["ErrorPrototype"]), "error", [data |-> Empty]))
      m == CreateMethodProperty(InstallStack(a.s, a.v), a.v, SV("message"),
             Str(N("Cannot find module '") \\o request \\o <<39, 10>> \\o N("Require stack:") \\o RequireStackText(stackFiles)))
      coded == CreateDataProperty(m.s, a.v, SV("code"), SV("MODULE_NOT_FOUND"))
      listed == CreateArrayFromList(coded.s, MapSeq(stackFiles, LAMBDA u : Str(u)))
      withStack == CreateDataProperty(listed.s, a.v, SV("requireStack"), Val(listed))
  IN ThrowValue(withStack.s, a.v)`,
  `RequireStack(s, id) ==
  IF id = 0 \\/ id \\notin DOMAIN s.required THEN <<>>
  ELSE <<ModuleNode(id).filename>> \\o RequireStack(s, s.required[id].parent)`,
  `RequireStackText(files) == IF files = <<>> THEN <<>> ELSE <<10>> \\o N("- ") \\o Head(files) \\o RequireStackText(Tail(files))`,
  // A part of ECMAScript that JS.tla leaves out, by the reason that JS.tla gives after
  // "Unsupported: ", or none.
  `Unsupported(s, what) ==
  Assert(FALSE, IF Len(what) <= 13 THEN "tla-ts can't run a part of ECMAScript that JS.tla leaves out"
                ELSE "tla-ts can't model " \\o UnitsText(SubSeq(what, 14, Len(what))))`,
];

// V8's stack traces as Node 26 writes them: each call's frame records the position of the call in
// the frame below, an error constructor captures the frames of the state's calls, and the error's
// stack accessor writes their text when a program first reads it.
const STACK_DEFINITIONS = [
  // A call that a program's code makes, from the position <<file, line, column>> that V8 gives it,
  // which the call's frame keeps.
  `CallArgumentsAt(site, f, this, r) ==
  IF IsAbrupt(r) THEN r
  ELSE IF ~IsCallable(r.s, f) THEN ThrowTypeError(r.s)
  ELSE CallObjectAt(r.s, f, this, Val(r), site)`,
  // A call or a new whose callee V8 names by its text where it isn't callable or a constructor.
  `CallNamedAt(site, f, this, r, text) ==
  IF IsAbrupt(r) THEN r
  ELSE IF ~IsCallable(r.s, f) THEN ThrowMessage(r.s, "TypeError", text \\o N(" is not a function"))
  ELSE CallObjectAt(r.s, f, this, Val(r), site)`,
  `NewNamedAt(site, constructor, r, text) ==
  IF IsAbrupt(r) THEN r
  ELSE IF ~IsConstructor(r.s, constructor) THEN ThrowMessage(r.s, "TypeError", text \\o N(" is not a constructor"))
  ELSE ConstructObjectAt(r.s, constructor, Val(r), constructor, site)`,
  `NewArgumentsAt(site, constructor, r) ==
  IF IsAbrupt(r) THEN r
  ELSE IF ~IsConstructor(r.s, constructor) THEN ThrowTypeError(r.s)
  ELSE ConstructObjectAt(r.s, constructor, Val(r), constructor, site)`,
  // SuperCallThen, from the position of the super call.
  `SuperCallAt(site, thisEnv, func, newTarget, args) ==
  IF IsAbrupt(args) THEN args
  ELSE IF ~IsConstructor(args.s, func) THEN ThrowTypeError(args.s)
  ELSE LET result == ConstructObjectAt(args.s, func, Val(args), newTarget, site) IN
     IF IsAbrupt(result) THEN result ELSE
     LET b == BindThisValue(result.s, thisEnv, Val(result)) IN
     IF IsAbrupt(b) THEN b ELSE
     LET i == InitializeInstanceElements(b.s, Val(result), E(b.s, thisEnv).fn) IN
     IF IsAbrupt(i) THEN i ELSE Ok(i.s, Val(result))`,
  // CallObject and ConstructObject of a function that a call of a program's code reaches, whose
  // frame keeps the call's position; a proxy's or a wrapped function's, of which V8 has no frame,
  // drops it.
  `CallObjectAt(s, f, this, args, site) ==
  LET o == O(s, f) IN
  CASE o.class = "builtin" -> InCallerRealm(s, CallBuiltin(EnterRealm(PushFrame(s, f, this, args, FALSE, site), o.slots.realm), f, o.slots.id, this, args, Undefined))
    [] o.class = "bound" -> CallObjectAt(s, o.slots.target, o.slots.this, o.slots.args \\o args, site)
    [] o.class = "function" -> InCallerRealm(s, OrdinaryCall(EnterRealm(PushFrame(s, f, this, args, FALSE, site), o.slots.realm), f, this, args))
    [] OTHER -> CallObject(s, f, this, args)`,
  `ConstructObjectAt(s, f, args, newTarget, site) ==
  LET o == O(s, f) IN
  CASE o.class = "builtin" -> InCallerRealm(s, CallBuiltin(EnterRealm(PushFrame(s, f, newTarget, args, TRUE, site), o.slots.realm), f, o.slots.id, Undefined, args, newTarget))
    [] o.class = "bound" ->
         ConstructObjectAt(s, o.slots.target, o.slots.args \\o args, IF SameValue(f, newTarget) THEN o.slots.target ELSE newTarget, site)
    [] o.class = "function" -> InCallerRealm(s, OrdinaryConstruct(PushFrame(s, f, newTarget, args, TRUE, site), f, args, newTarget))
    [] OTHER -> ConstructObject(s, f, args, newTarget)`,
  // The frame of a call of f, a built-in or ECMAScript function, with its this value, or new.target
  // where new made it, and the position in the frame below of the call, or <<>> where the call is
  // JS.tla's own, as V8 records each frame of a stack.
  `PushFrame(s, f, this, args, isNew, site) ==
  [s EXCEPT !.callers = [f |-> f, args |-> args, this |-> this, isNew |-> isNew, site |-> site, next |-> s.callers]]`,
  // The value of a data property of an object or the objects it inherits from, Undefined for an
  // accessor or past a proxy, and Absent where none has it (JSReceiver::GetDataProperty).
  `DataOnChain(s, o, k) ==
  IF o = Null THEN Absent
  ELSE IF O(s, o).class = "proxy" THEN Undefined
  ELSE LET d == OrdinaryGetOwnProperty(O(s, o), k) IN
       IF d = Absent THEN DataOnChain(s, O(s, o).proto, k)
       ELSE IF IsDataDescriptor(d) THEN d.value ELSE Undefined`,
  // Error.stackTraceLimit as V8 reads it when it makes an error (Isolate::GetStackTraceLimit): a
  // number clamped to 0..2^31-1, or -1 for no stack at all. Its key is the host's, which a module
  // program's realm has and a script's lacks, where Node's is 10.
  `StackTraceLimit(s) ==
  LET v == DataOnChain(s, Intrinsic(s, "Error"), Str(N("stackTraceLimit"))) IN
  IF v = Absent THEN HostDefaultStackTraceLimit(1) ELSE
  IF ~IsNumber(v) THEN -1 ELSE
  LET n == NumToIntegerOrInfinity(v.value) IN
  IF ~NumLess(n, NumFromInt(2147483647)) THEN 2147483647
  ELSE IF NumLess(n, NumFromInt(0)) THEN 0
  ELSE NumToInt(n)`,
  // The error constructors, whose frame V8 skips at the top of an error's stack.
  `IsErrorConstructor(s, f) ==
  O(s, f).class = "builtin" /\\
  (O(s, f).slots.id \\in {<<"Error", "constructor">>, <<"AggregateError", "constructor">>} \\/ O(s, f).slots.id[1] = "NativeError")`,
  // The stack that an error constructor captures of the frames that called it, which the error's
  // stack reads as text (ErrorUtils::Construct): its frames from those of the calls of the state,
  // to skip until new.target's, or the first, the limit, and the task that runs. An error whose
  // new.target is its constructor is one V8 made for the constructor itself, as madeBy marks.
  `CaptureStack(s, o, newTarget) ==
  IF s.callers = Null \\/ ~IsErrorConstructor(s, s.callers.f) THEN s ELSE
  LET target == IF IsObject(newTarget) /\\ O(s, newTarget).class \\in {"function", "builtin"} THEN newTarget ELSE Empty
      trace == [callers |-> s.callers, target |-> target, limit |-> StackTraceLimit(s), task |-> s.task, realm |-> s.realmId]
  IN SetO(s, o, [O(s, o) EXCEPT !.slots = (IF SameValue(newTarget, s.callers.f) THEN [trace |-> trace, madeBy |-> newTarget] ELSE [trace |-> trace]) @@ @])`,
  // An error's stack as Node writes it, once, when a program first reads it: Node's
  // prepareStackTraceCallback, which defers to a program's Error.prepareStackTrace, and otherwise
  // writes the header of Error.prototype.toString, which reads the error's name and message, and
  // the frames V8 captured.
  `FormatStack(s, error, t) ==
  LET header == StackHeader(s, error, t) IN IF IsAbrupt(header) THEN header ELSE
  Ok(header.s, Str(Val(header).value \\o JoinFrames(WalkFrames(header.s, t, t.callers, <<>>, NoFrames).lines)))`,
  // The walk of a stack's frames before it counts one: their lines, where it writes them, and
  // their positions.
  `NoFrames == [skipping |-> TRUE, count |-> 0, isText |-> TRUE, lines |-> <<>>, positions |-> <<>>]`,
  // The header of an error's stack as Node writes it, Error.prototype.toString's, where no
  // Error.prepareStackTrace of a program writes it instead.
  `StackHeader(s, error, t) ==
  IF t.realm # 1 \\/ s.realmId # 1 THEN Assert(FALSE, "tla-ts can't read the stack of an error of another realm as Node writes it") ELSE
  LET e == Get(s, Intrinsic(s, "GlobalObject"), SV("Error")) IN IF IsAbrupt(e) THEN e ELSE
  LET p == CASE IsNullish(Val(e)) -> Ok(e.s, Undefined)
              [] IsObject(Val(e)) -> Get(e.s, Val(e), SV("prepareStackTrace"))
              [] OTHER -> Assert(FALSE, "tla-ts can't read prepareStackTrace of a global Error that isn't an object") IN
  IF IsAbrupt(p) THEN p ELSE
  LET q == Get(p.s, Intrinsic(p.s, "Error"), SV("prepareStackTrace")) IN IF IsAbrupt(q) THEN q ELSE
  IF IsCallable(q.s, Val(p)) \\/ IsCallable(q.s, Val(q)) THEN Assert(FALSE, "tla-ts can't run a program's Error.prepareStackTrace") ELSE
  IF ProxyOnChain(q.s, error) THEN Assert(FALSE, "tla-ts can't ask a proxy whether an error is one of Node's") ELSE
  ErrorBuiltin(q.s, Undefined, "toString", error, <<>>, Undefined)`,
  `ProxyOnChain(s, o) == o # Null /\\ (O(s, o).class = "proxy" \\/ ProxyOnChain(s, O(s, o).proto))`,
  `JoinFrames(lines) == IF lines = <<>> THEN <<>> ELSE <<10>> \\o N("    at ") \\o Head(lines) \\o JoinFrames(Tail(lines))`,
  // The built-ins that run a function with no frame of their own on V8's stack, and those whose
  // frame V8 shows, as Node 26 does.
  `HiddenBuiltins == {<<"Function", "call">>, <<"Function", "apply">>, <<"Reflect", "apply">>, <<"Reflect", "construct">>}`,
  `ShownBuiltins ==
  {<<"Error", "constructor">>, <<"AggregateError", "constructor">>} \\cup {<<"NativeError", e>> : e \\in Range(NativeErrors)} \\cup
  {<<"Array", m>> : m \\in {"map", "forEach", "filter", "some", "every", "find", "findIndex", "findLast", "findLastIndex",
                            "flatMap", "reduce", "reduceRight", "sort", "toSorted", "join", "from"}} \\cup
  {<<"String", "replace">>, <<"String", "replaceAll">>, <<"String", "constructor">>, <<"Number", "constructor">>,
   <<"JSON", "parse">>, <<"JSON", "stringify">>, <<"Promise", "constructor">>, <<"Promise", "resolve">>,
   <<"Map", "forEach">>, <<"Set", "forEach">>, <<"Map", "groupBy">>,
   <<"Object", "assign">>, <<"Object", "keys">>, <<"Object", "fromEntries">>, <<"Object", "groupBy">>}`,
  // The methods of a generator that run its body, whose frame V8 shows above theirs.
  `GeneratorResumes == {<<"Generator", "next">>, <<"Generator", "return">>, <<"Generator", "throw">>}`,
  // The frames of a stack, from the frame of the call e, whose position is pos, down
  // (CallSiteBuilder): a frame of a built-in that V8 hides counts for nothing, as a class's default
  // constructor that a derived class's super calls, which V8 skips; and one that tla-ts can't tell
  // stops, but where V8 skips it anyway. The walk gives the lines of the frames it counts, and
  // their positions.
  `WalkFrames(s, t, e, pos, r) ==
  IF r.count >= t.limit THEN r
  ELSE IF e = Null THEN BottomFrames(s, t, pos, r)
  ELSE LET o == O(s, e.f)
           frame == [kind |-> o.class, f |-> e.f, this |-> e.this, isNew |-> e.isNew, pos |-> pos]
       IN CASE o.class = "function" -> WalkFrames(s, t, e.next, e.site, VisitFrame(s, t, frame, r))
            [] o.class = "builtin" /\\ o.slots.id \\in HiddenBuiltins -> WalkFrames(s, t, e.next, e.site, r)
            [] o.class = "builtin" /\\ o.slots.id \\in GeneratorResumes ->
                 WalkFrames(s, t, e.next, e.site, VisitFrame(s, t, frame, VisitFrame(s, t, GeneratorFrame(s, e.this, pos), r)))
            [] o.class = "builtin" /\\ o.slots.id \\in ShownBuiltins -> WalkFrames(s, t, e.next, e.site, VisitFrame(s, t, frame, r))
            [] o.class = "builtin" /\\ o.slots.id = <<"Class", "default">> ->
                 IF SameValue(e.this, e.f) THEN WalkFrames(s, t, e.next, e.site, VisitFrame(s, t, [frame EXCEPT !.kind = "default"], r))
                 ELSE WalkFrames(s, t, e.next, e.site, r)
            [] r.skipping /\\ t.target # Empty /\\ ~SameValue(e.f, t.target) -> WalkFrames(s, t, e.next, e.site, r)
            \\* An await's resumption, of which V8 shows the resumed code's frame, at its position.
            [] ~r.isText /\\ o.class = "builtin" /\\ o.slots.id \\in {<<"Await", "fulfilled">>, <<"Await", "rejected">>} ->
                 WalkFrames(s, t, e.next, e.site, VisitFrame(s, t, [kind |-> "top", pos |-> pos], r))
            [] OTHER -> Assert(FALSE, "tla-ts can't tell whether Node shows this frame of a stack")`,
  // The frame of a generator's body, which its function has, with its this value.
  `GeneratorFrame(s, gen, pos) ==
  LET ctx == O(s, gen).slots.ctx IN
  [kind |-> "function", f |-> ctx.fn, this |-> E(s, GetThisEnvironment(s, ctx.lex)).this, isNew |-> FALSE, pos |-> pos]`,
  // A frame that V8 counts, past those it skips until new.target's function, or the first
  // (CallSiteBuilder::ShouldIncludeFrame).
  `VisitFrame(s, t, frame, r) ==
  IF r.count >= t.limit THEN r
  ELSE IF r.skipping THEN
    IF t.target = Empty \\/ (frame.kind \\in {"function", "builtin", "default"} /\\ SameValue(frame.f, t.target)) THEN [r EXCEPT !.skipping = FALSE] ELSE r
  ELSE [r EXCEPT !.count = @ + 1, !.lines = IF r.isText THEN Append(@, FrameText(s, frame)) ELSE @,
                 !.positions = Append(@, IF frame.kind = "host" THEN <<>> ELSE frame.pos)]`,
  // The frames below a program's: the top level of an entry module and the host's frames that run
  // it, nothing below a promise job's function but async frames, which stop, and in a job, code at
  // the top level, which a resumed async body or module is, stops, but for a walk of positions
  // alone, which takes its position.
  `BottomFrames(s, t, pos, r) ==
  CASE t.task.kind = "main" ->
         LET top == VisitFrame(s, t, [kind |-> "top", pos |-> pos], r) IN
         IF top.count >= t.limit THEN top
         ELSE IF HostEntryFrames(1) = Empty THEN Assert(FALSE, "tla-ts can't tell the frames that Node runs this program from")
         ELSE VisitHostFrames(s, t, HostEntryFrames(1), top)
    [] t.task.kind = "reaction" /\\ pos = <<>> ->
         IF t.task.promise # Empty /\\ O(s, t.task.promise).slots.state = "pending" /\\
            Len(O(s, t.task.promise).slots.fulfillReactions) = 1 /\\
            O(s, t.task.promise).slots.fulfillReactions[1].handler # Empty /\\
            O(s, O(s, t.task.promise).slots.fulfillReactions[1].handler).class = "builtin"
         THEN Assert(FALSE, "tla-ts can't write the async frames of a stack as Node does")
         ELSE r
    [] ~r.isText /\\ pos # <<>> -> VisitFrame(s, t, [kind |-> "top", pos |-> pos], r)
    [] OTHER -> Assert(FALSE, "tla-ts can't tell the frames below this job's as Node writes them")`,
  `VisitHostFrames(s, t, lines, r) ==
  IF lines = <<>> THEN r ELSE VisitHostFrames(s, t, Tail(lines), VisitFrame(s, t, [kind |-> "host", text |-> Head(lines)], r))`,
  // A frame's text (SerializeJSStackFrame), where a built-in's location is <anonymous>, and a
  // class's default constructor's is the class's.
  `FrameText(s, frame) ==
  CASE frame.kind = "host" -> frame.text
    [] frame.kind = "top" -> Location(frame.pos)
    [] frame.kind = "builtin" -> CallText(s, frame, N("<anonymous>"))
    [] frame.kind = "default" -> CallText(s, frame, Location(O(s, frame.f).slots.data))
    [] OTHER -> CallText(s, frame, Location(frame.pos))`,
  // Where a frame is, as Node gives its file and V8 its line and column.
  `Location(pos) ==
  IF pos = <<>> THEN Assert(FALSE, "tla-ts can't tell the position V8 gives this frame") ELSE
  IF HostFileLocation(pos[1]) = Empty THEN Assert(FALSE, "tla-ts can't tell the location Node gives this file") ELSE
  HostFileLocation(pos[1]) \\o <<58>> \\o NumToString(NumFromInt(pos[2])) \\o <<58>> \\o NumToString(NumFromInt(pos[3]))`,
  `CallText(s, frame, location) ==
  LET name == FunctionName(s, frame.f) IN
  IF ~frame.isNew /\\ ~IsToplevel(s, frame.this) THEN MethodCallText(s, frame, name) \\o N(" (") \\o location \\o N(")")
  ELSE IF frame.isNew THEN N("new ") \\o (IF name = <<>> THEN N("<anonymous>") ELSE name) \\o N(" (") \\o location \\o N(")")
  ELSE IF name # <<>> THEN name \\o N(" (") \\o location \\o N(")")
  ELSE location`,
  // A frame's receiver that makes it no method call: none, or the global object.
  `IsToplevel(s, v) == IsNullish(v) \\/ SameValue(v, Intrinsic(s, "GlobalObject"))`,
  // AppendMethodCall.
  `MethodCallText(s, frame, name) ==
  IF name # <<>> THEN
    (IF IsIdentifierUnits(name) /\\ TypeName(s, frame.this) # <<>> /\\ TypeName(s, frame.this) # name
     THEN TypeName(s, frame.this) \\o <<46>> ELSE <<>>) \\o name \\o
    (IF MethodName(s, frame.f, frame.this) # <<>> /\\ ~EndsWithMethodName(name, MethodName(s, frame.f, frame.this))
     THEN N(" [as ") \\o MethodName(s, frame.f, frame.this) \\o N("]") ELSE <<>>)
  ELSE (IF TypeName(s, frame.this) # <<>> THEN TypeName(s, frame.this) \\o <<46>> ELSE <<>>) \\o
       (IF MethodName(s, frame.f, frame.this) # <<>> THEN MethodName(s, frame.f, frame.this) ELSE N("<anonymous>"))`,
  // Whether a name is subject or ends in it after a . or a space.
  `EndsWithMethodName(subject, pattern) ==
  \\/ subject = pattern
  \\/ /\\ Len(subject) > Len(pattern)
     /\\ SubSeq(subject, Len(subject) - Len(pattern) + 1, Len(subject)) = pattern
     /\\ subject[Len(subject) - Len(pattern)] \\in {32, 46}`,
  // String::IsIdentifier, by code unit.
  `IsIdentifierUnits(u) ==
  u # <<>> /\\ IdentifierUnit(u[1], TRUE) /\\ \\A i \\in 2..Len(u) : IdentifierUnit(u[i], FALSE)`,
  `IdentifierUnit(c, isStart) ==
  \\/ (c >= 65 /\\ c <= 90) \\/ (c >= 97 /\\ c <= 122) \\/ c = 36 \\/ c = 95
  \\/ (~isStart /\\ c >= 48 /\\ c <= 57)
  \\/ (c >= 128 /\\ RxIsIdentifierChar(c, isStart))`,
  // The name of a function that a frame shows (JSFunction::GetDebugName): its name property where
  // it's a String that V8 holds as one, which a function a computed key names does, and otherwise
  // the name its literal has or V8 infers; a class's initializers have names of their own.
  `FunctionName(s, f) ==
  LET o == O(s, f)
      d == OrdinaryGetOwnProperty(o, SV("name"))
      isString == d # Absent /\\ IsDataDescriptor(d) /\\ IsString(d.value)
  IN CASE o.class = "builtin" -> IF isString THEN d.value.value ELSE o.slots.initialName
       [] o.class = "function" /\\ "naming" \\in DOMAIN o.slots.body ->
            IF o.slots.body.naming.naming \\in {"instanceInit", "staticInit"} THEN o.slots.body.naming.sfi
            ELSE IF isString /\\ (d.value.value # <<>> \\/ o.slots.body.naming.naming # "anonymous") THEN d.value.value
            ELSE LiteralName(o.slots.body.naming)
       [] OTHER -> Assert(FALSE, "tla-ts can't tell the name V8 gives this function")`,
  // The name of a function's literal, or the name V8 infers for it (SharedFunctionInfo::DebugName).
  `LiteralName(naming) ==
  IF naming.sfi # <<>> THEN naming.sfi
  ELSE IF naming.inferred = Empty THEN Assert(FALSE, "tla-ts can't tell the name V8 infers for this function")
  ELSE naming.inferred`,
  `SfiNameOf(s, f) ==
  CASE O(s, f).class = "builtin" -> O(s, f).slots.initialName
    [] O(s, f).class = "function" /\\ "naming" \\in DOMAIN O(s, f).slots.body -> LiteralName(O(s, f).slots.body.naming)
    [] OTHER -> Assert(FALSE, "tla-ts can't tell the name V8 gives this function")`,
  // The type of a frame's receiver (CallSiteInfo::GetTypeName).
  `TypeName(s, v) ==
  CASE IsNumber(v) -> N("Number")
    [] IsString(v) -> N("String")
    [] IsBoolean(v) -> N("Boolean")
    [] IsSymbol(v) -> N("Symbol")
    [] IsBigInt(v) -> N("BigInt")
    [] O(s, v).class = "proxy" -> N("Proxy")
    [] O(s, v).class \\in {"function", "builtin"} /\\ FunctionName(s, v) # <<>> -> FunctionName(s, v)
    [] OTHER -> ConstructorName(s, v)`,
  // The name of the constructor of each kind of object that a built-in constructor makes.
  `NaturalNames ==
  [map |-> N("Map"), set |-> N("Set"), weakMap |-> N("WeakMap"), weakSet |-> N("WeakSet"), weakRef |-> N("WeakRef"),
   promise |-> N("Promise"), date |-> N("Date"), regexp |-> N("RegExp"), boolean |-> N("Boolean"),
   number |-> N("Number"), dataView |-> N("DataView"), array |-> N("Array"), function |-> N("Function"),
   builtin |-> N("Function"), bound |-> N("Function")]`,
  // JSReceiver::GetConstructorName: the name of the constructor of V8's map of the object where V8
  // made it for that constructor and it's no prototype, and otherwise that of its
  ``,
  // toStringTag or of the constructor of what it inherits from. tla-ts knows the first only where
  // the object records its maker, and stops where the two differ.
  `ConstructorName(s, o) ==
  LET a == ChainConstructorName(s, o, o)
      b == MapConstructorName(s, o)
  IN IF b = <<>> \\/ b = a THEN a ELSE Assert(FALSE, "tla-ts can't tell the constructor name V8 gives this object")`,
  `MapConstructorName(s, o) ==
  LET obj == O(s, o) IN
  CASE "madeBy" \\in DOMAIN obj.slots -> IF SfiNameOf(s, obj.slots.madeBy) = N("Object") THEN <<>> ELSE SfiNameOf(s, obj.slots.madeBy)
    [] obj.class \\in {"ordinary", "error"} -> <<>>
    [] obj.class = "generator" -> IF SfiNameOf(s, obj.slots.ctx.fn) = N("Object") THEN <<>> ELSE SfiNameOf(s, obj.slots.ctx.fn)
    [] obj.class \\in DOMAIN NaturalNames -> NaturalNames[obj.class]
    [] OTHER -> Assert(FALSE, "tla-ts can't tell the constructor name V8 gives this object")`,
  `ChainConstructorName(s, receiver, cur) ==
  IF cur = Null \\/ O(s, cur).class = "proxy" THEN ClassName(s, receiver) ELSE
  LET tag == OwnDataValue(O(s, cur), SymToStringTag)
      c == IF SameValue(cur, receiver) THEN Absent ELSE OwnDataValue(O(s, cur), SV("constructor"))
  IN IF tag # Absent /\\ IsString(tag) THEN tag.value
     ELSE IF c # Absent /\\ IsObject(c) /\\ O(s, c).class \\in {"function", "builtin"} /\\ SfiNameOf(s, c) \\notin {<<>>, N("Object")}
     THEN SfiNameOf(s, c)
     ELSE ChainConstructorName(s, receiver, O(s, cur).proto)`,
  `OwnDataValue(obj, k) ==
  LET d == OrdinaryGetOwnProperty(obj, k) IN IF d = Absent \\/ ~IsDataDescriptor(d) THEN Absent ELSE d.value`,
  // JSReceiver::class_name.
  `ClassName(s, o) ==
  CASE O(s, o).class = "ordinary" -> N("Object")
    [] O(s, o).class = "error" -> N("Error")
    [] O(s, o).class \\in DOMAIN NaturalNames -> NaturalNames[O(s, o).class]
    [] OTHER -> Assert(FALSE, "tla-ts can't tell the class name V8 gives this object")`,
  // The key a frame's function is called by on its receiver (CallSiteInfo::GetMethodName): the name
  // of its literal, without get or set, or after the last . of the name V8 infers, where the
  // receiver or what it inherits holds the function there, and otherwise the one enumerable key
  // that holds it. Where tla-ts can't tell the name V8 infers, the key that holds the function,
  // where there is no other, is the one.
  `MethodName(s, f, v) ==
  IF O(s, f).class = "function" /\\ "naming" \\in DOMAIN O(s, f).slots.body /\\
     O(s, f).slots.body.naming.naming \\in {"instanceInit", "staticInit"} THEN <<>> ELSE
  LET start == ReceiverStart(s, v)
      literal == IF O(s, f).class = "builtin" THEN O(s, f).slots.initialName
                 ELSE IF "naming" \\in DOMAIN O(s, f).slots.body THEN O(s, f).slots.body.naming.sfi
                 ELSE Assert(FALSE, "tla-ts can't tell the name V8 gives this function")
      isPrefixed == Len(literal) > 4 /\\ SubSeq(literal, 1, 4) \\in {N("get "), N("set ")}
  IN IF isPrefixed THEN LookupMethodName(s, start, start, f, SubSeq(literal, 5, Len(literal)))
     ELSE IF literal # <<>> THEN LookupMethodName(s, start, start, f, literal)
     ELSE IF O(s, f).class = "builtin" THEN InferMethodName(s, start, f, [n |-> 0, key |-> <<>>])
     ELSE IF O(s, f).slots.body.naming.inferred # Empty THEN LookupMethodName(s, start, start, f, AfterLastDot(O(s, f).slots.body.naming.inferred))
     ELSE LET inferred == InferMethodName(s, start, f, [n |-> 0, key |-> <<>>]) IN
          IF KeysHolding(s, start, f) \\subseteq {inferred} THEN inferred
          ELSE Assert(FALSE, "tla-ts can't tell the name V8 infers for this function")`,
  // The object a lookup on a receiver starts at: the receiver, or a primitive's prototype, which
  // holds what its wrapper would.
  `ReceiverStart(s, v) ==
  CASE IsNumber(v) -> Intrinsic(s, "NumberPrototype")
    [] IsString(v) -> Intrinsic(s, "StringPrototype")
    [] IsBoolean(v) -> Intrinsic(s, "BooleanPrototype")
    [] IsSymbol(v) -> Intrinsic(s, "SymbolPrototype")
    [] IsBigInt(v) -> Intrinsic(s, "BigIntPrototype")
    [] OTHER -> v`,
  `AfterLastDot(u) == IF \\E i \\in DOMAIN u : u[i] = 46 THEN SubSeq(u, (CHOOSE i \\in DOMAIN u : u[i] = 46 /\\ \\A j \\in DOMAIN u : u[j] = 46 => j <= i) + 1, Len(u)) ELSE u`,
  // Whether a descriptor holds f.
  `HoldsFunction(d, f) == IF IsDataDescriptor(d) THEN SameValue(d.value, f) ELSE d.get = f \\/ d.set = f`,
  // The name where the first object of the chain from start that has it holds f there, and
  // otherwise InferMethodName.
  `LookupMethodName(s, start, o, f, name) ==
  IF name = <<>> \\/ o = Null \\/ O(s, o).class = "proxy" THEN InferMethodName(s, start, f, [n |-> 0, key |-> <<>>])
  ELSE LET d == OrdinaryGetOwnProperty(O(s, o), Str(name)) IN
       IF d = Absent THEN LookupMethodName(s, start, O(s, o).proto, f, name)
       ELSE IF HoldsFunction(d, f) THEN name ELSE InferMethodName(s, start, f, [n |-> 0, key |-> <<>>])`,
  // InferMethodName: the one enumerable String key, but for an index, of the chain from o that
  // holds f, or none where there are more.
  `InferMethodName(s, o, f, acc) ==
  IF o = Null \\/ O(s, o).class = "proxy" THEN (IF acc.n = 1 THEN acc.key ELSE <<>>)
  ELSE InferMethodName(s, O(s, o).proto, f, InferKeys(O(s, o), SelectSeq(O(s, o).keys, IsString), f, acc))`,
  `InferKeys(obj, keys, f, acc) ==
  IF keys = <<>> THEN acc
  ELSE LET d == OrdinaryGetOwnProperty(obj, Head(keys))
           matches == d # Absent /\\ d.enumerable = True /\\ HoldsFunction(d, f)
       IN InferKeys(obj, Tail(keys), f,
                    IF ~matches THEN acc
                    ELSE IF acc.n = 0 THEN [n |-> 1, key |-> Head(keys).value]
                    ELSE IF acc.key = Head(keys).value THEN acc ELSE [n |-> 2, key |-> <<>>])`,
  // Every key of the chain from o, past a proxy, that holds f.
  `KeysHolding(s, o, f) ==
  IF o = Null \\/ O(s, o).class = "proxy" THEN {}
  ELSE {k.value : k \\in {k \\in Range(OwnKeysOf(O(s, o))) : IsString(k) /\\ HoldsFunction(OrdinaryGetOwnProperty(O(s, o), k), f)}} \\cup
       KeysHolding(s, O(s, o).proto, f)`,
];

export const RUNTIME_DEFINITIONS: GeneratedDefinition[] = [
  ...DEFINITIONS,
  ...STACK_DEFINITIONS,
  // The code units of a TLA+ string's characters.
  `StringUnits(t) == [i \\in 1..Len(t) |-> CharacterUnits[SubSeq(t, i, i)]]`,
  // The code units of runs of consecutive code points, the ith from starts[i] to the code unit
  // ends[i], each code point below 65536 one code unit and each from there a surrogate pair.
  `CodeUnitsOfRuns(starts, ends) ==
  [k \\in 1..ends[Len(ends)] |->
     LET i == RunOfUnit(ends, k, 1, Len(ends))
         offset == k - 1 - (IF i = 1 THEN 0 ELSE ends[i - 1])
     IN IF starts[i] < 65536 THEN starts[i] + offset
        ELSE LET c == starts[i] + (offset \\div 2) - 65536 IN
             IF (offset % 2) = 0 THEN 55296 + (c \\div 1024) ELSE 56320 + (c % 1024)]`,
  // The run of ends that holds the code unit k: the first that ends at or after it.
  `RunOfUnit(ends, k, lo, hi) ==
  IF lo = hi THEN lo
  ELSE LET mid == (lo + hi) \\div 2 IN
       IF ends[mid] >= k THEN RunOfUnit(ends, k, lo, mid) ELSE RunOfUnit(ends, k, mid + 1, hi)`,
  // The code unit of each character that a TLA+ string can hold.
  `CharacterUnits ==
  LET characters == <<${[...CHARACTERS.values()].map((character) => `"${character}"`).join(", ")}>>
      units == <<${[...CHARACTERS.keys()].join(", ")}>>
  IN [c \\in {characters[i] : i \\in 1..Len(characters)} |-> units[CHOOSE i \\in 1..Len(characters) : characters[i] = c]]`,
].map((text) => {
  const header = /^([A-Z][A-Za-z0-9_]*)(?:\((.*?)\))?\s*==/.exec(text);
  return {
    name: header?.[1] ?? "",
    arity: header?.[2] === undefined ? 0 : header[2].split(",").length,
    text,
  };
});

// JS.tla's interpreter, which a compiled spec never runs: its evaluation of parse nodes, and eval
// and the Function constructor, which make code at run time.
export const INTERPRETER = new Set([
  "Evaluate",
  "EvaluateValue",
  "EvaluateStatement",
  "EvaluateStatementList",
  "EvaluateBlock",
  "EvaluateDisposing",
  "NamedEvaluation",
  "EvaluateNamed",
  "FunctionDeclarationInstantiation",
  "InstantiateFunctionObject",
  "InstantiateFunctionExpression",
  "InstantiateArrowFunctionExpression",
  "ClassDefinitionEvaluation",
  "BindingInitialization",
  "IteratorBindingInitializationList",
  "DestructuringAssignmentEvaluation",
  "GlobalDeclarationInstantiation",
  "ScriptEvaluation",
  "PerformEval",
  "CreateDynamicFunction",
  "EvaluateGeneratorBody",
  "EvaluateAsyncFunctionBody",
  "EvaluateAsyncGeneratorBody",
  "EvaluateFieldInitializer",
]);

// Where JS.tla, which has no Intl, as engine262 has none, and a host with ICU, as Node, answer
// differently, a compiled spec stops: at a named time zone that the host's recorded table leaves
// out, and at a date string in none of the formats that ECMA-262 defines, which a host may still
// read. The method names CallBuiltin stops at are the locale-sensitive built-ins'.
export const LOCALE_METHODS = [
  "toLocaleString",
  "toLocaleDateString",
  "toLocaleTimeString",
  "localeCompare",
];

// The languages whose case mappings ICU tailors, where a host's toLocaleLowerCase and
// toLocaleUpperCase differ from toLowerCase and toUpperCase.
const TAILORED_CASING = new Set(["az", "el", "hy", "lt", "tr"]);

// The host's local time is UTC's where its default time zone is UTC, whose name V8 writes after a
// date's offset in the host's default locale. In another time zone a compiled spec stops at local
// time, which JS.tla keeps as UTC's. The runtime reads these facts of the host's realm through
// HostRealmFact, which each program's code defines, so that the runtime, and the graph that a build
// prepares of it, is the same in every time zone and locale.
const LOCAL_TIME_STOP = `Assert(FALSE, "tla-ts can't tell the host's local time, whose time zone isn't UTC")`;
export const getHostRealmFacts = (realm: HostRealm) =>
  `HostRealmFact(name) ==
  CASE name = "isUtc" -> ${realm.timeZone === "UTC" ? "TRUE" : "FALSE"}
    [] name = "zoneName" -> <<${Array.from(realm.zoneName, (character) => character.charCodeAt(0)).join(", ")}>>
    [] name = "tailorsCase" -> ${TAILORED_CASING.has(new Intl.Locale(realm.locale).language) ? "TRUE" : "FALSE"}`;
const CLOCK_STOP = `Assert(FALSE, "tla-ts can't read the host's clock, whose time each run reads anew")`;
// What Date.now gives, and the time value of a Date that new Date() makes: a Number without a
// value, HostTime, which a program may store, pass, and return, as its outcome is then the same at
// every time, and at whose first reading a compiled spec stops. These operations read a Number's
// value, each from the values that it takes: the conversions, comparisons, and arithmetic, and
// the built-ins that read a Number argument without converting it.
const HOST_TIME_READERS = [
  ["ToBooleanValue", "<<v>>"],
  ["PrimitiveToNumber", "<<v>>"],
  ["PrimitiveToUnits", "<<v>>"],
  ["SameValue", "<<x, y>>"],
  ["SameValueZero", "<<x, y>>"],
  ["IsStrictlyEqual", "<<x, y>>"],
  ["IsLooselyEqual", "<<x, y>>"],
  ["IsLessThanPrimitive", "<<px, py>>"],
  ["ApplyStringOrNumericBinaryOperator", "<<lval, rval>>"],
  ["NumericBinary", "<<lval, rval>>"],
  ["RelationalRightThen", "<<lv, Val(r)>>"],
  ["ThisNumberValue", "<<v>>"],
  ["CanonicalizeKeyedCollectionKey", "<<key>>"],
  ["JSONStringify", "<<space>>"],
  ["IncludesMethod", "<<search, skipped>>"],
  ["NumberBuiltin", "args"],
  ["ArrayConstructor", "args"],
  ["TypedArrayCreateFromConstructor", "argList"],
  ["CreateHelper", "args"],
  ["BigIntBuiltin", "args"],
];

// The patches that the runtime makes of JS.tla for a host's realm.
const HOST_PATCHES = [
  { name: "ParseDate", from: "ParseDate(u) ==", to: "ParseSpecDate(u) ==" },
  {
    name: "LocalTime",
    from: "LocalTime(t) == t",
    to: `LocalTime(t) == IF HostRealmFact("isUtc") THEN t ELSE ${LOCAL_TIME_STOP}`,
  },
  {
    name: "UTC",
    from: "UTC(t) == IF NumIsFinite(t) THEN t ELSE NaN",
    to: `UTC(t) == IF ~HostRealmFact("isUtc") THEN ${LOCAL_TIME_STOP} ELSE IF NumIsFinite(t) THEN t ELSE NaN`,
  },
  {
    name: "TimeZoneString",
    from: `N("+0000")`,
    to: `N("+0000") \\o HostRealmFact("zoneName")`,
  },
  {
    name: "TemporalNowBuiltin",
    from: `CASE m = "timeZoneId" -> Ok(s, Str(UTCTimeZone.id))`,
    to: `CASE m = "timeZoneId" -> IF HostRealmFact("isUtc") THEN Ok(s, Str(UTCTimeZone.id)) ELSE ${LOCAL_TIME_STOP}`,
  },
  // What the host picks at random or reads from its clock differs from run to run, so a compiled
  // spec stops where a program reads it: Math.random, the time that Date.now gives and a Date that
  // new Date() makes holds, Date called as a function, and Temporal.Now's clock.
  {
    name: "MathBuiltin",
    from: `[] m = "random" -> MathRandom(s)`,
    to: `[] m = "random" -> Assert(FALSE, "tla-ts can't run Math.random, whose value the host picks at random")`,
  },
  {
    name: "DateConstructor",
    from: `IF nt = Undefined THEN Ok(Tick(s), Str(ToDateString(SystemTime(s))))
  ELSE
    LET tv ==
          CASE Len(args) = 0 -> Ok(Tick(s), Num(SystemTime(s)))`,
    to: `IF nt = Undefined THEN ${CLOCK_STOP}
  ELSE
    LET tv ==
          CASE Len(args) = 0 \\/ (Len(args) = 1 /\\ args[1] = HostTime) -> Ok(s, HostTime)`,
  },
  {
    name: "ThisTimeValue",
    from: `THEN Ok(s, O(s, v).slots.data)`,
    to: `THEN IF O(s, v).slots.data = HostTime THEN ${CLOCK_STOP} ELSE Ok(s, O(s, v).slots.data)`,
  },
  {
    name: "DateBuiltin",
    from: `[] m = "now" -> Ok(Tick(s), Num(SystemTime(s)))`,
    to: `[] m = "now" -> Ok(s, HostTime)`,
  },
  {
    name: "SystemUTCEpochNanoseconds",
    from: "TIMul(TI(s.clock), TI(1000000))",
    to: CLOCK_STOP,
  },
  // JSON.stringify writes a Number that it serializes by its value.
  {
    name: "SerializeJSONProperty",
    from: "[] IsNumber(v) -> Ok(t,",
    to: `[] v = HostTime -> ${CLOCK_STOP}
       [] IsNumber(v) -> Ok(t,`,
  },
  // A WeakRef keeps its target through the job that made or last dereferenced it, the main job for
  // a compiled spec, after which the host may collect a target that nothing else reaches, and run
  // a registry's callback for a target it collects, at a time no run fixes.
  {
    name: "WeakRefBuiltin",
    from: `ELSE Ok(s, O(s, this).slots.weakRefTarget)`,
    to: `ELSE IF s.task.kind # "main" THEN Assert(FALSE, "tla-ts can't tell whether the host collected a WeakRef's target after the job that kept it")
                  ELSE Ok(s, O(s, this).slots.weakRefTarget)`,
  },
  {
    name: "FinalizationRegistryBuiltin",
    from: `ELSE Ok(SetO(s, this, [O(s, this) EXCEPT !.slots.cells =
                   Append(@, [target |-> a1, heldValue |-> Arg(args, 2),
                              unregisterToken |-> IF token = Undefined THEN Empty ELSE token])]), Undefined)`,
    to: `ELSE Assert(FALSE, "tla-ts can't tell when the host collects a registered target, which runs the registry's callback")`,
  },
  // Node resolves the promise of an Atomics.waitAsync that a notify wakes in a task of its own,
  // after the jobs, at no fixed place among its timers, where JS.tla's notify resolves it at once.
  // It times a wait out on V8's clock, apart from its timers, and exits without timing it out where
  // nothing else keeps it running, so a compiled spec stops where a timeout would run the
  // promise's reactions, or where the host's timers wait too.
  {
    name: "NotifyWaiters",
    from: `  IN [s |-> ResolveWaiters(`,
    to: `  IN IF woken # <<>> THEN Assert(FALSE, "tla-ts can't tell when the host resolves a wait that a notify wakes, which it does in a task of its own") ELSE
     [s |-> ResolveWaiters(`,
  },
  {
    name: "TimeOutWaiter",
    from: `  IN ResolveWaiters(`,
    to: `  IN IF s.tasks # <<>> \\/ O(s, w.capability.promise).slots.fulfillReactions # <<>>
     THEN Assert(FALSE, "tla-ts can't tell whether the host times out this wait, which it may leave as it exits")
     ELSE ResolveWaiters(`,
  },
  // A match writes RegExp's legacy static properties into %RegExp%'s data slot, which a model's
  // write count leaves out: a model stops where its code reads or sets them (see ModelCallBuiltin),
  // so a call that only matches changes nothing that the model's code reads.
  {
    name: "UpdateLegacyRegExpStatics",
    from: "ELSE SetO(s, C, [O(s, C) EXCEPT !.slots.data =",
    to: "ELSE [s EXCEPT !.objs = HeapSet(@, C.id, [O(s, C) EXCEPT !.slots.data =",
  },
  {
    name: "UpdateLegacyRegExpStatics",
    from: "parens |-> [i \\in 1..9 |-> Capture(i)]]])",
    to: "parens |-> [i \\in 1..9 |-> Capture(i)]]])]",
  },
  // V8 keeps RegExp's legacy static properties as strings, empty ones before any match, for any
  // receiver and after a subclass's match too, where the legacy RegExp features proposal, as
  // JS.tla has it, throws.
  {
    name: "RegExpBuiltin",
    from: `IF ~SameValue(this, Intrinsic(s, "RegExp")) \\/ value = Empty THEN ThrowTypeError(s) ELSE Ok(s, Str(value))`,
    to: `IF ~SameValue(this, Intrinsic(s, "RegExp")) \\/ value = Empty THEN Assert(FALSE, "tla-ts can't read a legacy static property of RegExp where V8 keeps a value that JS.tla leaves out") ELSE Ok(s, Str(value))`,
  },
  {
    name: "RegExpBuiltin",
    from: `[] m = "legacySetInput" ->
         IF ~SameValue(this, Intrinsic(s, "RegExp")) THEN ThrowTypeError(s) ELSE`,
    to: `[] m = "legacySetInput" ->
         IF ~SameValue(this, Intrinsic(s, "RegExp")) THEN Assert(FALSE, "tla-ts can't set RegExp.input on another receiver, as V8 does") ELSE`,
  },
  // JS.tla runs toLocaleLowerCase and toLocaleUpperCase as toLowerCase and toUpperCase, which the
  // host does too in its default locale, unless that locale tailors case, and in the locales given
  // as HostIntl answers.
  {
    name: "StringProperties",
    from: `SV("toLocaleLowerCase"), "String", "toLowerCase", 0),\n     M("StringPrototype", SV("toLocaleUpperCase"), "String", "toUpperCase", 0)`,
    to: `SV("toLocaleLowerCase"), "String", "toLocaleLowerCase", 0),\n     M("StringPrototype", SV("toLocaleUpperCase"), "String", "toLocaleUpperCase", 0)`,
  },
  {
    name: "StringMethod",
    from: `    [] m = "toLowerCase" ->`,
    to: `    [] m \\in {"toLocaleLowerCase", "toLocaleUpperCase"} ->
         LET isTailored == HostRealmFact("tailorsCase") IN
         IF Arg(args, 1) # Undefined THEN IntlTransformCase(s, m, units, Arg(args, 1), isTailored)
         ELSE IF isTailored THEN Unsupported(s, <<>>)
         ELSE Ok(s, Str(IF m = "toLocaleLowerCase" THEN ToLowercase(units) ELSE ToUppercase(units)))
    [] m = "toLowerCase" ->`,
  },
  // setTimeout, of a callback and no delay, or a delay that Node runs as none, a Number from 0 to 1,
  // which Node's timers make 1 without a warning (lib/internal/timers.js), whose callback RunTasks
  // calls of the arguments after the delay once the jobs ran. In a module program, which runs in the host's own context, it gives a Timeout, as
  // Node does, which stops at any use, and on which Node calls the callback, and a script may only
  // call it as a statement.
  {
    name: "GlobalBuiltin",
    from: `    [] m = "gc" ->`,
    to: `    [] m = "setTimeout" ->
         IF ~IsCallable(s, Arg(args, 1)) THEN Unsupported(s, <<>>)
         ELSE IF ~(Arg(args, 2) = Undefined \\/ (IsNumber(Arg(args, 2)) /\\ Arg(args, 2) # HostTime /\\ ~NumIsNaN(Arg(args, 2).value)
                                                /\\ ~NumLess(Arg(args, 2).value, NumFromInt(0)) /\\ ~NumLess(NumFromInt(1), Arg(args, 2).value)))
         THEN Assert(FALSE, "tla-ts can't run a timer of a delay, which Node's clock times")
         ELSE IF s.hostHandler = Empty
         THEN Ok([s EXCEPT !.tasks = Append(@, [kind |-> "timer", callback |-> Arg(args, 1), this |-> Undefined, args |-> Rest(args, 3)])], Undefined)
         ELSE LET target == Alloc(s, MakeObject(Null, "ordinary", [hostName |-> N("Timeout")]))
                  timeout == ProxyCreate(target.s, target.v, s.hostHandler)
              IN Ok([timeout.s EXCEPT !.tasks = Append(@, [kind |-> "timer", callback |-> Arg(args, 1), this |-> Val(timeout), args |-> Rest(args, 3)])],
                    Val(timeout))
    [] m = "gc" ->`,
  },
  // An error's stack: V8's accessor, whose getter and setter are nameless functions shared by every
  // error. The text it reads is the host's, which JS.tla can't write, so reading it stops, but for a
  // value a program set.
  {
    name: "AddRealmProperty",
    from: `    [] p.t = "g" ->`,
    to: `    [] p.t = "g" /\\ p.o = "ErrorPrototype" /\\ p.k = SV("stack") ->
         LET g == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), p.get, 0, <<>>, FALSE, Empty, s.realmId))
             st == Alloc(g.s, BuiltinObject(Intrinsic(g.s, "FunctionPrototype"), p.set, 1, <<>>, FALSE, Empty, g.s.realmId))
         IN SetO(st.s, owner, [O(st.s, owner) EXCEPT !.slots = [stackGet |-> g.v, stackSet |-> st.v]])
    [] p.t = "g" ->`,
  },
  {
    name: "ErrorBuiltin",
    from: `    [] m = "getStack" ->
         IF ~IsObject(this) THEN ThrowTypeError(s) ELSE Ok(s, IF O(s, this).class = "error" THEN EmptyStr ELSE Undefined)
    [] m = "setStack" ->
         IF ~IsObject(this) \\/ ~IsString(Arg(args, 1)) THEN ThrowTypeError(s)
         ELSE LET r == SetterThatIgnoresPrototypeProperties(s, this, Intrinsic(s, "ErrorPrototype"), SV("stack"), Arg(args, 1)) IN
              IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)`,
    to: `    [] m = "getStack" ->
         IF ~IsObject(this) \\/ O(s, this).class # "error" THEN Ok(s, Undefined)
         ELSE IF "stack" \\in DOMAIN O(s, this).slots THEN Ok(s, O(s, this).slots.stack)
         ELSE IF "trace" \\notin DOMAIN O(s, this).slots THEN Assert(FALSE, "tla-ts can't read an error's stack as Node writes it")
         ELSE IF "dropped" \\in DOMAIN O(s, this).slots.trace THEN Assert(FALSE, "tla-ts can't read the stack of an error that a model's earlier step made")
         ELSE IF O(s, this).slots.trace.limit < 0 THEN Ok(s, Undefined)
         ELSE LET text == FormatStack(s, this, O(s, this).slots.trace) IN
              IF IsAbrupt(text) THEN text ELSE Ok(SetO(text.s, this, [O(text.s, this) EXCEPT !.slots = [stack |-> Val(text)] @@ @]), Val(text))
    [] m = "setStack" ->
         IF ~IsObject(this) \\/ O(s, this).class # "error" THEN Ok(s, Undefined)
         ELSE Ok(SetO(s, this, [O(s, this) EXCEPT !.slots = [stack |-> Arg(args, 1)] @@ @]), Undefined)`,
  },
  {
    name: "ErrorConstructor",
    from: `LET msg == IF message = Undefined THEN Ok(o.s, Empty) ELSE ToStr(o.s, message) IN
  IF IsAbrupt(msg) THEN msg ELSE
  LET m == IF Val(msg) = Empty THEN Ok(msg.s, Empty) ELSE CreateMethodProperty(msg.s, Val(o), SV("message"), Val(msg)) IN
  LET c == InstallErrorCause(m.s, Val(o), options) IN
  IF IsAbrupt(c) THEN c ELSE Ok(c.s, Val(o))`,
    to: `LET withStack == InstallStack(o.s, Val(o))
      msg == IF message = Undefined THEN Ok(withStack, Empty) ELSE ToStr(withStack, message) IN
  IF IsAbrupt(msg) THEN msg ELSE
  LET m == IF Val(msg) = Empty THEN Ok(msg.s, Empty) ELSE CreateMethodProperty(msg.s, Val(o), SV("message"), Val(msg)) IN
  LET c == InstallErrorCause(m.s, Val(o), options) IN
  IF IsAbrupt(c) THEN c ELSE Ok(CaptureStack(c.s, Val(o), newTarget), Val(o))`,
  },
  // Each call's frame records its this value and whether new made it.
  {
    name: "CallObject",
    from: `  CASE o.class = "builtin" -> InCallerRealm(s, CallBuiltin(EnterRealm(PushCaller(s, f, args), o.slots.realm), f, o.slots.id, this, args, Undefined))
    [] o.class = "bound" -> Call(s, o.slots.target, o.slots.this, o.slots.args \\o args)
    [] o.class = "proxy" -> ProxyCall(s, f, this, args)
    [] o.class = "wrapped" -> InCallerRealm(s, OrdinaryWrappedFunctionCall(EnterRealm(s, o.slots.realm), f, this, args))
    [] OTHER -> InCallerRealm(s, OrdinaryCall(EnterRealm(PushCaller(s, f, args), o.slots.realm), f, this, args))`,
    to: `  CASE o.class = "builtin" -> InCallerRealm(s, CallBuiltin(EnterRealm(PushFrame(s, f, this, args, FALSE, <<>>), o.slots.realm), f, o.slots.id, this, args, Undefined))
    [] o.class = "bound" -> Call(s, o.slots.target, o.slots.this, o.slots.args \\o args)
    [] o.class = "proxy" -> ProxyCall(s, f, this, args)
    [] o.class = "wrapped" -> InCallerRealm(s, OrdinaryWrappedFunctionCall(EnterRealm(s, o.slots.realm), f, this, args))
    [] OTHER -> InCallerRealm(s, OrdinaryCall(EnterRealm(PushFrame(s, f, this, args, FALSE, <<>>), o.slots.realm), f, this, args))`,
  },
  {
    name: "ConstructObject",
    from: `  CASE o.class = "builtin" -> InCallerRealm(s, CallBuiltin(EnterRealm(PushCaller(s, f, args), o.slots.realm), f, o.slots.id, Undefined, args, newTarget))
    [] o.class = "bound" ->
         Construct(s, o.slots.target, o.slots.args \\o args,
                   IF SameValue(f, newTarget) THEN o.slots.target ELSE newTarget)
    [] o.class = "proxy" -> ProxyConstruct(s, f, args, newTarget)
    [] OTHER -> InCallerRealm(s, OrdinaryConstruct(PushCaller(s, f, args), f, args, newTarget))`,
    to: `  CASE o.class = "builtin" -> InCallerRealm(s, CallBuiltin(EnterRealm(PushFrame(s, f, newTarget, args, TRUE, <<>>), o.slots.realm), f, o.slots.id, Undefined, args, newTarget))
    [] o.class = "bound" ->
         Construct(s, o.slots.target, o.slots.args \\o args,
                   IF SameValue(f, newTarget) THEN o.slots.target ELSE newTarget)
    [] o.class = "proxy" -> ProxyConstruct(s, f, args, newTarget)
    [] OTHER -> InCallerRealm(s, OrdinaryConstruct(PushFrame(s, f, newTarget, args, TRUE, <<>>), f, args, newTarget))`,
  },
  // An object that a base constructor makes for itself, whose map V8 makes for that constructor,
  // which names the object's type in a stack trace.
  {
    name: "DefaultConstructorCall",
    from: `ELSE OrdinaryCreateFromConstructor(s, newTarget, "ObjectPrototype", "ordinary", [none |-> TRUE])`,
    to: `ELSE OrdinaryCreateFromConstructor(s, newTarget, "ObjectPrototype", "ordinary", IF SameValue(f, newTarget) THEN [none |-> TRUE, madeBy |-> f] ELSE [none |-> TRUE])`,
  },
  {
    name: "OrdinaryConstruct",
    from: `OrdinaryCreateFromConstructor(s, newTarget, "ObjectPrototype", "ordinary", [none |-> TRUE])`,
    to: `OrdinaryCreateFromConstructor(s, newTarget, "ObjectPrototype", "ordinary", IF SameValue(f, newTarget) THEN [none |-> TRUE, madeBy |-> f] ELSE [none |-> TRUE])`,
  },
  // A job's task, below whose function V8 has no frames, but async ones of the promise a reaction
  // job settles.
  // queueMicrotask's job, which calls its callback of no arguments and reports what it throws as
  // an uncaught exception, as Node's runMicrotask does (lib/internal/process/task_queues.js).
  {
    name: "RunJob",
    from: `  IF job.kind = "thenable" THEN`,
    to: `  IF job.kind = "microtask" THEN Call([s EXCEPT !.task = [kind |-> "microtask"]], job.callback, Undefined, <<>>)
  ELSE IF job.kind = "thenable" THEN`,
  },
  {
    name: "RunJob",
    from: `        r == Call(fns.s, job.then, job.thenable, <<fns.resolve, fns.reject>>)
    IN IF IsAbrupt(r) THEN Call(r.s, fns.reject, Undefined, <<r.c.value>>) ELSE r
  ELSE
    LET reaction == job.reaction
        result == CASE reaction.handler # Empty -> Call(s, reaction.handler, Undefined, <<job.argument>>)`,
    to: `        r == Call([fns.s EXCEPT !.task = [kind |-> "thenable"]], job.then, job.thenable, <<fns.resolve, fns.reject>>)
    IN IF IsAbrupt(r) THEN Call(r.s, fns.reject, Undefined, <<r.c.value>>) ELSE r
  ELSE
    LET reaction == job.reaction
        task == [kind |-> "reaction", promise |-> IF reaction.capability = Empty THEN Empty ELSE reaction.capability.promise]
        result == CASE reaction.handler # Empty -> Call([s EXCEPT !.task = task], reaction.handler, Undefined, <<job.argument>>)`,
  },
  // An error that JS.tla throws itself, whose message Node writes as host text. It holds the mark
  // hostMessage, at which reading its message or listing its own keys stops.
  {
    name: "ThrowError",
    from: `LET a == Alloc(s, MakeObject(Obj(s.realm[kind \\o "Prototype"]), "error", [data |-> Empty])) IN
  ThrowValue(a.s, a.v)`,
    to: `LET a == Alloc(s, MakeObject(Obj(s.realm[kind \\o "Prototype"]), "error", [data |-> Empty, hostMessage |-> TRUE])) IN
  ThrowValue(InstallStack(a.s, a.v), a.v)`,
  },
  {
    name: "GetOwnProperty",
    from: `    [] OTHER -> Ok(s, OrdinaryGetOwnProperty(o, k))`,
    to: `    [] o.class = "error" /\\ k = SV("message") /\\ "hostMessage" \\in DOMAIN o.slots ->
         Assert(FALSE, "tla-ts can't read the message that Node writes for an error it throws")
    [] OTHER -> Ok(s, OrdinaryGetOwnProperty(o, k))`,
  },
  {
    name: "OwnPropertyKeys",
    from: `    [] OTHER -> Ok(s, OwnKeysOf(o))`,
    to: `    [] o.class = "error" /\\ "hostMessage" \\in DOMAIN o.slots ->
         Assert(FALSE, "tla-ts can't read the message that Node writes for an error it throws")
    [] OTHER -> Ok(s, OwnKeysOf(o))`,
  },
  {
    name: "CombinatorElementDone",
    from: `d == DefinePropertyOrThrow(error.s, error.v, SV("errors"), DataDesc(Val(values), TRUE, FALSE, TRUE))`,
    to: `d == DefinePropertyOrThrow(InstallStack(error.s, error.v), error.v, SV("errors"), DataDesc(Val(values), TRUE, FALSE, TRUE))`,
  },
  // A frame of a program's code, whose step is "Code" and whose arguments start with the id of the
  // operator that resumes it, which ResumeCode runs.
  {
    name: "ResumeFrame",
    from: "ResumeFrame(frame, r) ==\n  CASE ",
    to: 'ResumeFrame(frame, r) ==\n  CASE frame.step = "Code" -> ResumeCode(frame.args, r)\n    [] ',
  },
  // A program's module loads the files of its requests, links the declarations that its code
  // instantiates, and runs its body as the code gives it.
  {
    name: "LoadRequests",
    from: "HostLoadModule(s, request)",
    to: "HostLoadModuleFrom(s, m, request)",
  },
  {
    name: "InitializeEnvironment",
    from: `LET vars == CreateVarBindings(imported.s, env.e, Dedupe(ConcatMap(VarScopedDeclarations(rec.node), BoundNames)), env.e, FALSE, {})
      lexicals == LexicallyScopedDeclarations(rec.node)
  IN Ok(InitializeModuleFunctions(CreateLexicalBindings(vars, env.e, lexicals), ModuleContext(env.e), env.e,
                                  SelectSeq(lexicals, LAMBDA d : d.type \\in FunctionDeclarationTypes)),
        Empty)`,
    to: "ModuleDeclarations(imported.s, ModuleContext(env.e), rec.node)",
  },
  {
    name: "ExecuteModule",
    from: "EvaluateDisposing(s, ModuleContext(ModuleAt(s, m).env), ModuleItems(ModuleAt(s, m).node))",
    to: "RunBody(s, ModuleContext(ModuleAt(s, m).env), ModuleAt(s, m).node.body)",
  },
  {
    name: "ExecuteAsyncModule",
    from: "EvaluateDisposing(then.s, ModuleContext(ModuleAt(s, m).env), ModuleItems(ModuleAt(s, m).node))",
    to: "RunBody(then.s, ModuleContext(ModuleAt(s, m).env), ModuleAt(s, m).node.body)",
  },
  // A Synthetic Module Record that import() evaluates as the root of its graph evaluates as one
  // that a graph does, and throws what its evaluation threw the first time, as V8's
  // Module::Evaluate does, which gives a promise rejected with it after that.
  {
    name: "ModuleEvaluate",
    from: `LET cap == NewPromiseCapability(SyntheticEvaluate(s, m0), Intrinsic(s, "Promise"))
           resolved == Call(cap.s, Val(cap).resolve, Undefined, <<Undefined>>)
       IN Ok(resolved.s, Val(cap).promise)`,
    to: `LET evaluated == SyntheticEvaluateThen(s, m0, Empty)
           cap == NewPromiseCapability(evaluated.s, Intrinsic(evaluated.s, "Promise"))
           settled == IF IsAbrupt(evaluated) THEN Call(cap.s, Val(cap).reject, Undefined, <<evaluated.c.value>>)
                      ELSE Call(cap.s, Val(cap).resolve, Undefined, <<Undefined>>)
       IN IF IsAbrupt(evaluated) /\\ rec0.status # "evaluated" THEN evaluated ELSE Ok(settled.s, Val(cap).promise)`,
  },
  // A Synthetic Module Record links once, as Node's does, so that a CommonJS module that a later
  // link reaches keeps its exports.
  {
    name: "SyntheticLink",
    from: `SyntheticLink(s, m) ==
  LET env == NewModuleEnvironment(s, s.globalEnv, m)
      created == CreateMutableBinding(env.s, env.e, N("default"), FALSE)
  IN SetModule(InitializeBinding(created.s, env.e, N("default"), Undefined).s, m, [env |-> env.e])`,
    to: `SyntheticLink(s, m) ==
  IF ModuleAt(s, m).env # 0 THEN s ELSE
  LET env == NewModuleEnvironment(s, s.globalEnv, m)
  IN SetModule(BindExportNames(env.s, env.e, SyntheticExportNames(ModuleAt(s, m))), m, [env |-> env.e])`,
  },
  {
    name: "GetExportedNames",
    from: `CASE rec.kind = "synthetic" -> [names |-> <<N("default")>>, set |-> starSet]`,
    to: `CASE rec.kind = "synthetic" -> [names |-> SyntheticExportNames(rec), set |-> starSet]`,
  },
  {
    name: "ResolveExport",
    from: `[result |-> IF name = N("default") THEN Resolved(m, name, FALSE, FALSE) ELSE NoResolution, set |-> resolveSet]`,
    to: `[result |-> IF name \\in Range(SyntheticExportNames(rec)) THEN Resolved(m, name, FALSE, FALSE) ELSE NoResolution, set |-> resolveSet]`,
  },
  {
    name: "InnerModuleEvaluation",
    from: `CASE rec.kind = "synthetic" -> Ok(SyntheticEvaluate(s, m), [stack |-> stack, index |-> index])`,
    to: `CASE rec.kind = "synthetic" -> SyntheticEvaluateThen(s, m, [stack |-> stack, index |-> index])`,
  },
  // import.meta of a module, with the properties that Node gives it (HostGetImportMetaProperties).
  {
    name: "EvaluateImportMeta",
    from: "LET meta == OrdinaryObjectCreate(s, Null) IN",
    to: "LET meta == ImportMeta(s, m) IN",
  },
  // The require that a CommonJS module's code calls.
  {
    name: "ModuleBuiltin",
    from: `    [] m = "importEvaluated" -> ResolveImport(s, data)`,
    to: `    [] m = "importEvaluated" -> ResolveImport(s, data)
    [] m = "require" -> Require(s, data, Arg(args, 1))
    [] m = "moduleExportsGet" ->
         IF Arg(args, 2) # SV("exports") THEN Assert(FALSE, "tla-ts can't use a CommonJS module's module other than for module.exports")
         ELSE Get(s, Arg(args, 1), SV("exports"))
    [] m = "moduleExportsSet" ->
         IF Arg(args, 2) # SV("exports") THEN Assert(FALSE, "tla-ts can't use a CommonJS module's module other than for module.exports")
         ELSE ResultThen(True, Set(s, Arg(args, 1), SV("exports"), Arg(args, 3), TRUE))
    [] m = "requireApply" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list ELSE Call(list.s, Arg(args, 1), Arg(args, 2), Val(list))
    [] m = "hostGlobal" -> Ok(s, data)
    [] m = "performanceGet" ->
         IF Arg(args, 2) # SV("now") THEN HostStop(N("performance")) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "performanceSet" ->
         IF Arg(args, 2) # SV("now") \\/ ~IsObject(Arg(args, 4)) \\/ O(s, Arg(args, 4)).class # "proxy" \\/ O(s, Arg(args, 4)).slots.target # Arg(args, 1)
         THEN HostStop(N("performance"))
         ELSE ResultThen(True, CreateDataProperty(s, Arg(args, 1), SV("now"), Arg(args, 3)))
    [] m = "queueMicrotask" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list
         ELSE IF ~IsCallable(list.s, Arg(Val(list), 1)) THEN HostStop(N("queueMicrotask"))
         ELSE Ok(EnqueueJob(list.s, [kind |-> "microtask", callback |-> Arg(Val(list), 1)]), Undefined)
    [] m = "setImmediate" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list
         ELSE IF ~IsCallable(list.s, Arg(Val(list), 1)) THEN HostStop(N("setImmediate")) ELSE
         LET target == Alloc(list.s, MakeObject(Null, "ordinary", [hostName |-> N("Immediate")]))
             immediate == ProxyCreate(target.s, target.v, s.hostHandler)
         IN Ok([immediate.s EXCEPT !.tasks = Append(@, [kind |-> "immediate", callback |-> Arg(Val(list), 1), this |-> Val(immediate),
                                                        args |-> Rest(Val(list), 2)])], Val(immediate))
    [] m = "clearImmediate" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all")
             immediate == Arg(Val(list), 1)
         IN IF IsAbrupt(list) THEN list
            ELSE IF ~ToBooleanValue(immediate) THEN Ok(list.s, Undefined)
            ELSE IF ~IsHostObject(list.s, immediate, N("Immediate")) THEN HostStop(N("clearImmediate"))
            ELSE Ok([list.s EXCEPT !.tasks = SelectSeq(@, LAMBDA task : task.this # immediate)], Undefined)
    [] m = "replaceableGet" -> Ok(s, O(s, data).slots.value)
    [] m = "replaceableSet" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list ELSE Ok(SetO(list.s, data, [O(list.s, data) EXCEPT !.slots.value = Arg(Val(list), 1)]), Undefined)
    [] m = "hostMethodGet" -> IF Arg(args, 2) \\notin {SV("name"), SV("length")} THEN HostStop(data) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "performanceNow" ->
         IF ~IsObject(Arg(args, 2)) \\/ O(s, Arg(args, 2)).class # "proxy" \\/ O(s, Arg(args, 2)).slots.target # data
         THEN HostStop(N("performance.now")) ELSE Ok(s, HostTime)
    [] m = "consoleGet" ->
         IF Arg(args, 2) \\notin {SV("log"), SV("info"), SV("debug"), SV("warn"), SV("error"), SV("timeStamp"),
                                  SV("group"), SV("groupCollapsed"), SV("groupEnd"), SV("createTask")}
         THEN Assert(FALSE, "tla-ts can't use the host's console other than to write primitives and createTask")
         ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "messageChannelConstruct" ->
         IF ~IsHostView(s, Arg(args, 3), Arg(args, 1)) THEN HostStop(N("MessageChannel")) ELSE MessageChannelObject(s, data)
    [] m = "messageChannelGet" ->
         IF Arg(args, 2) \\notin {SV("port1"), SV("port2")} THEN HostStop(N("MessageChannel")) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "messagePortGet" ->
         CASE Arg(args, 2) = SV("onmessage") /\\ IsHostView(s, Arg(args, 3), Arg(args, 1)) -> Get(s, Arg(args, 1), SV("onmessage"))
           [] Arg(args, 2) \\in {SV("postMessage"), SV("close")} -> Get(s, data, Arg(args, 2))
           [] OTHER -> HostStop(N("MessagePort"))
    [] m = "messagePortSet" ->
         IF Arg(args, 2) # SV("onmessage") \\/ ~IsHostView(s, Arg(args, 4), Arg(args, 1)) \\/ ~IsCallable(s, Arg(args, 3))
         THEN HostStop(N("MessagePort"))
         ELSE Ok(SetPortField(SetPortField(s, Arg(args, 4), SV("onmessage"), Arg(args, 3)), Arg(args, 4), SV("started"), True), True)
    [] m = "portPostMessage" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all")
             port == Arg(args, 2)
         IN IF IsAbrupt(list) THEN list
            ELSE IF ~IsHostObject(list.s, port, N("MessagePort")) \\/ Len(Val(list)) # 1 \\/ IsObject(Arg(Val(list), 1))
                    \\/ Arg(Val(list), 1).type = "symbol" \\/ PortField(list.s, port, SV("closed")) = True
            THEN HostStop(N("MessagePort"))
            ELSE Ok([list.s EXCEPT !.tasks = Append(@, [kind |-> "message", port |-> PortField(list.s, port, SV("peer")), data |-> Arg(Val(list), 1)])],
                    Undefined)
    [] m = "portClose" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all")
             port == Arg(args, 2)
         IN IF IsAbrupt(list) THEN list
            ELSE IF ~IsHostObject(list.s, port, N("MessagePort")) \\/ Val(list) # <<>>
                    \\/ \\E i \\in DOMAIN list.s.tasks : list.s.tasks[i].kind = "message" /\\ list.s.tasks[i].port \\in {port, PortField(list.s, port, SV("peer"))}
            THEN HostStop(N("MessagePort"))
            ELSE Ok(SetPortField(SetPortField(list.s, port, SV("closed"), True), PortField(list.s, port, SV("peer")), SV("closed"), True), Undefined)
    [] m = "messageEventGet" ->
         IF Arg(args, 2) # SV("data") \\/ ~IsHostView(s, Arg(args, 3), Arg(args, 1)) THEN HostStop(N("MessageEvent")) ELSE Ok(s, data)
    [] m = "abortControllerGet" ->
         IF Arg(args, 2) # SV("signal") \\/ ~IsHostView(s, Arg(args, 3), Arg(args, 1)) THEN HostStop(N("AbortController")) ELSE Ok(s, data)
    [] m = "abortSignalGet" ->
         IF Arg(args, 2) # SV("aborted") \\/ ~IsHostView(s, Arg(args, 3), Arg(args, 1)) THEN HostStop(N("AbortSignal")) ELSE Ok(s, False)
    [] m = "textEncoderGet" ->
         CASE Arg(args, 2) = SV("encode") -> Ok(s, data)
           [] Arg(args, 2) = SV("encoding") -> Ok(s, SV("utf-8"))
           [] OTHER -> HostStop(N("TextEncoder"))
    [] m = "textEncode" ->
         IF ~IsObject(this) \\/ O(s, this).class # "proxy" \\/ O(s, O(s, this).slots.target).slots # [hostName |-> N("TextEncoder")]
         THEN HostStop(N("TextEncoder"))
         ELSE TextEncode(s, IF Arg(args, 1) = Undefined THEN EmptyStr ELSE Arg(args, 1))
    [] m = "hostLoad" ->
         LET referrer == ModuleNode(NumToSmallInt(Arg(args, 1).value))
             specifier == Arg(args, 2).value
             name == SubSeq(specifier, 3, Len(specifier))
         IN IF specifier \\notin DOMAIN referrer.targets /\\
               ~(/\\ referrer.names # {} /\\ Len(specifier) > 2 /\\ specifier[1] = 46 /\\ specifier[2] = 47
                 /\\ name \\notin referrer.names \\cup {<<46>>, <<46, 46>>}
                 /\\ \\A i \\in DOMAIN name : name[i] \\in 33..126 \\ {35, 37, 47, 63, 92})
            THEN Assert(FALSE, "tla-ts can't import a module other than a file that a string names")
         ELSE IF specifier \\notin DOMAIN referrer.targets \\/ referrer.targets[specifier] = 0 THEN
           LET target == OrdinaryObjectCreate(s, Null)
               error == StoppingProxy(target.s, Val(target), N("error of an import that it finds no module for"), <<>>)
           IN ThrowValue(error.s, Val(error))
         ELSE
         LET node == ModuleNode(referrer.targets[specifier]) IN
         IF (node.kind = "json") # (Arg(args, 3) = SV("json")) \\/ Arg(args, 3) \\notin {Undefined, SV("json")}
         THEN Assert(FALSE, "tla-ts can't import a module of another type than its attributes', where Node's error names it") ELSE
         LET loaded == LoadModuleNode(s, node) IN
         IF IsAbrupt(loaded) THEN loaded ELSE
         LET loading == LoadRequestedModules(loaded.s, Val(loaded)) IN
         IF Slots(loading.s, Val(loading)).state = "rejected" THEN ThrowRejection(loading.s, Val(loading))
         ELSE Ok(loading.s, IntV(Val(loaded)))
    \\* The class, code, message, and url, or undefined, of the error that Node's resolution throws
    \\* for a specifier of the referrer, where the files alone decide it, or undefined.
    [] m = "hostFailure" ->
         LET referrer == ModuleNode(NumToSmallInt(Arg(args, 1).value))
             specifier == Arg(args, 2).value
         IN IF specifier \\notin DOMAIN referrer.failures THEN Ok(s, Undefined) ELSE
            LET failure == referrer.failures[specifier] IN
            CreateArrayFromList(s, <<Str(failure.name), Str(failure.code), Str(failure.message), IF failure.hasUrl THEN Str(failure.url) ELSE Undefined>>)
    \\* An error without the frames that its constructor captured, whose stack V8 writes with Node's.
    [] m = "hostUntrace" ->
         Ok(SetO(s, Arg(args, 1), [O(s, Arg(args, 1)) EXCEPT !.slots = [k \\in DOMAIN @ \\ {"trace"} |-> @[k]]]), Arg(args, 1))
    [] m = "hostDependencies" ->
         LET rec == ModuleAt(s, NumToSmallInt(Arg(args, 1).value)) IN
         CreateArrayFromList(s, IF rec.kind = "source" THEN MapSeq(rec.requests, LAMBDA r : IntV(rec.loaded[r])) ELSE <<>>)
    [] m = "hostIsInstantiated" ->
         LET rec == ModuleAt(s, NumToSmallInt(Arg(args, 1).value)) IN
         Ok(s, Bool(IF rec.kind = "source" THEN rec.status \\in {"linked", "evaluating", "evaluating-async", "evaluated"} ELSE rec.env # 0))
    [] m = "hostInstantiate" -> ResultThen(Undefined, ModuleLink(s, NumToSmallInt(Arg(args, 1).value)))
    [] m = "hostEvaluate" -> ModuleEvaluate(s, NumToSmallInt(Arg(args, 1).value))
    [] m = "hostNamespace" -> GetModuleNamespace(s, NumToSmallInt(Arg(args, 1).value), FALSE)
    [] m = "processGet" ->
         IF Arg(args, 2) \\notin {SV("getBuiltinModule"), SV("hrtime")} THEN HostStop(N("process")) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "getBuiltinModule" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list
         ELSE IF Arg(Val(list), 1) \\notin {SV("node:async_hooks"), SV("async_hooks")} THEN HostStop(N("getBuiltinModule")) ELSE AsyncHooksModule(list.s)
    [] m = "asyncHooksGet" ->
         IF Arg(args, 2) \\notin {SV("AsyncResource"), SV("AsyncLocalStorage")} THEN HostStop(N("async_hooks")) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "asyncLocalStorageConstruct" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 2), "all") IN
         IF IsAbrupt(list) THEN list
         ELSE IF Val(list) # <<>> \\/ ~IsObject(Arg(args, 3)) \\/ O(list.s, Arg(args, 3)).class # "proxy" \\/ O(list.s, Arg(args, 3)).slots.target # Arg(args, 1)
         THEN HostStop(N("AsyncLocalStorage")) ELSE
         LET instance == Alloc(list.s, MakeObject(Null, "ordinary", [hostName |-> N("AsyncLocalStorage")])) IN
         StoppingProxy(instance.s, instance.v, N("AsyncLocalStorage"), <<>>)
    [] m = "utilGet" ->
         LET own == OrdinaryGetOwnProperty(O(s, Intrinsic(s, "GlobalObject")), SV("TextEncoder")) IN
         IF Arg(args, 2) # SV("TextEncoder") \\/ own = Absent \\/ ~IsDataDescriptor(own) \\/ ~IsHostConstructor(s, own.value, N("TextEncoder"))
         THEN HostStop(N("util")) ELSE Ok(s, own.value)
    [] m = "asyncResourceClassGet" ->
         IF Arg(args, 2) \\notin {SV("name"), SV("length")} THEN HostStop(N("AsyncResource")) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "asyncResourceConstruct" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 2), "all") IN
         IF IsAbrupt(list) THEN list
         ELSE IF ~IsObject(Arg(args, 3)) \\/ O(list.s, Arg(args, 3)).class # "proxy" \\/ O(list.s, Arg(args, 3)).slots.target # Arg(args, 1)
         THEN HostStop(N("AsyncResource"))
         ELSE Construct(list.s, Arg(args, 1), Val(list), Arg(args, 1))
    [] m = "asyncResource" ->
         IF nt # f \\/ ~IsString(Arg(args, 1)) \\/ (Arg(args, 2) # Undefined /\\ ~IsObject(Arg(args, 2))) THEN HostStop(N("AsyncResource")) ELSE
         LET trigger == IF Arg(args, 2) = Undefined THEN Ok(s, Undefined) ELSE Get(s, Arg(args, 2), SV("triggerAsyncId")) IN
         IF IsAbrupt(trigger) THEN trigger ELSE IF Val(trigger) # Undefined THEN HostStop(N("AsyncResource")) ELSE
         LET manual == IF Arg(args, 2) = Undefined THEN Ok(trigger.s, Undefined) ELSE Get(trigger.s, Arg(args, 2), SV("requireManualDestroy")) IN
         IF IsAbrupt(manual) THEN manual ELSE
         LET instance == Alloc(manual.s, MakeObject(Null, "ordinary", [asyncResource |-> TRUE])) IN
         StoppingProxy(instance.s, instance.v, N("AsyncResource"), <<[trap |-> SV("get"), method |-> "asyncResourceGet", data |-> data]>>)
    [] m = "asyncResourceGet" ->
         CASE Arg(args, 2) = SV("runInAsyncScope") -> Ok(s, data.run)
           [] Arg(args, 2) = SV("emitDestroy") -> Ok(s, data.destroy)
           [] OTHER -> HostStop(N("AsyncResource"))
    [] m \\in {"asyncRun", "asyncDestroy"} ->
         LET resource == Arg(args, 2)
             list == CreateListFromArrayLike(s, Arg(args, 3), "all")
         IN IF IsAbrupt(list) THEN list
            ELSE IF ~IsObject(resource) \\/ O(s, resource).class # "proxy" \\/ ~IsObject(O(s, resource).slots.target)
                    \\/ "asyncResource" \\notin DOMAIN O(s, O(s, resource).slots.target).slots
            THEN HostStop(N("AsyncResource"))
            ELSE IF m = "asyncDestroy" THEN Ok(list.s, resource)
            ELSE Call(list.s, Arg(Val(list), 1), Arg(Val(list), 2), Rest(Val(list), 3))
    [] m = "consoleWrite" ->
         IF \\E i \\in DOMAIN args : IsObject(args[i])
         THEN Assert(FALSE, "tla-ts can't write an object to the host's console, which formats it")
         ELSE Ok(s, Undefined)
    [] m = "createTask" ->
         IF ~IsString(Arg(args, 1)) \\/ Arg(args, 1).value = <<>> THEN Assert(FALSE, "tla-ts can't make a task of the host's console without a name")
         ELSE LET task == Alloc(s, MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [consoleTask |-> TRUE])) IN
              ResultThen(task.v, CreateDataProperty(task.s, task.v, SV("run"), data))
    [] m = "taskRun" ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list
         ELSE IF ~IsObject(Arg(args, 2)) \\/ "consoleTask" \\notin DOMAIN O(list.s, Arg(args, 2)).slots \\/ ~IsCallable(list.s, Arg(Val(list), 1))
         THEN Assert(FALSE, "tla-ts can't run a task of the host's console other than a function")
         ELSE Call(list.s, Arg(Val(list), 1), Undefined, <<>>)
    [] m \\in {"hostStop", "hostQuietConstructor"} -> HostStop(data)
    [] m = "hostConstruct" ->
         LET target == Arg(args, 1)
             list == CreateListFromArrayLike(s, Arg(args, 2), "all")
         IN IF IsAbrupt(list) THEN list
            ELSE IF O(s, target).slots.id[2] # "hostQuietConstructor" \\/ O(s, Arg(args, 3)).class # "proxy" \\/
                    O(s, Arg(args, 3)).slots.target # target
            THEN HostStop(O(s, target).slots.data) ELSE
            LET quiet == QuietConstruct(list.s, O(s, target).slots.data, Val(list)) IN
            IF IsAbrupt(quiet) THEN quiet ELSE
            LET name == O(s, target).slots.data
                instance == Alloc(quiet.s, MakeObject(Null, "ordinary", [hostName |-> name]))
                encode == CreateBuiltinFunction(instance.s, <<"Module", "textEncode">>, 0, N("encode"), Empty)
            IN CASE name = N("TextEncoder") ->
                      StoppingProxy(encode.s, instance.v, name, <<[trap |-> SV("get"), method |-> "textEncoderGet", data |-> Val(encode)]>>)
                 [] name = N("AbortController") -> AbortControllerObject(instance.s, instance.v)
                 [] OTHER -> ProxyCreate(instance.s, instance.v, s.hostHandler)
    [] m = "hostTrap" ->
         HostStop(IF "hostName" \\in DOMAIN O(s, Arg(args, 1)).slots THEN O(s, Arg(args, 1)).slots.hostName ELSE O(s, Arg(args, 1)).slots.data)
    [] m = "hrtimeGet" -> IF Arg(args, 2) # SV("bigint") THEN HostStop(N("process.hrtime")) ELSE Ok(s, data)`,
  },
  // The source text of a function of the host, or of a proxy that stands for one, which Node gives
  // as its own code has it, stops.
  {
    name: "FunctionBuiltin",
    from: "ELSE LET slots == O(s, this).slots IN",
    to: `ELSE IF IsHostCode(s, this) \\/ (O(s, this).class = "proxy" /\\ IsObject(O(s, this).slots.target) /\\ IsHostCode(s, O(s, this).slots.target))
              THEN Assert(FALSE, "tla-ts can't give the source text of the host's function, which Node gives as its code has it")
              ELSE LET slots == O(s, this).slots IN`,
  },
  // A program's functions hold their source text as the program's code gives it, which
  // SourceUnits makes code units of when a program reads it.
  {
    name: "FunctionBuiltin",
    from: "Ok(s, Str(slots.sourceText))",
    to: "Ok(s, Str(SourceUnits(slots.sourceText)))",
  },
];

export const getHostDefinitions = (library: Library): GeneratedDefinition[] =>
  [
    `HostTime == [type |-> "number", host |-> "clock"]`,
    `HostTimeIn(values) == \\E i \\in DOMAIN values : values[i] = HostTime`,
    ...HOST_TIME_READERS.map((reader) => {
      const definition = library.definitions.get(reader[0]);
      if (definition === undefined || !definition.text.startsWith(`${reader[0]}(`)) {
        throw new TlaError(`JS.tla's ${reader[0]} no longer reads as the compiled spec patches it`);
      }
      return `${definition.text.replace(" ==", ` ==\n  IF HostTimeIn(${reader[1]}) THEN ${CLOCK_STOP} ELSE`)}`;
    }),
  ]
    .map((text) => {
      const header = /^([A-Z][A-Za-z0-9_]*)(?:\((.*?)\))?\s*==/.exec(text);
      return {
        name: header?.[1] ?? "",
        arity: header?.[2] === undefined ? 0 : header[2].split(",").length,
        text,
      };
    })
    .concat([
      // Each definition with its patches applied in turn.
      ...[...Map.groupBy(HOST_PATCHES, (patch) => patch.name)].map((entry) => {
        const definition = library.definitions.get(entry[0]);
        const text = entry[1].reduce((current, patch) => {
          if (!current.includes(patch.from)) {
            throw new TlaError(
              `JS.tla's ${entry[0]} no longer reads as the compiled spec patches it`,
            );
          }
          return current.replace(patch.from, patch.to);
        }, definition?.text ?? "");
        return {
          name: entry[0] === "ParseDate" ? "ParseSpecDate" : entry[0],
          arity: definition?.arity ?? 0,
          text,
        };
      }),
      {
        name: "ParseDate",
        arity: 1,
        text: `ParseDate(u) ==
  LET t == ParseSpecDate(u) IN
  IF t # NaN THEN t ELSE
  LET h == HostParseDate(u) IN
  IF h.found THEN h.time ELSE Assert(FALSE, "tla-ts can't tell whether the host reads this date string")`,
      },
    ]);

const getReadError = (base: string, key: string) =>
  `ThrowMessage(s, "TypeError", N("Cannot read properties of ") \\o PrimitiveToUnits(${base}) \\o N(" (reading '") \\o MessageKey(s, ${key}) \\o N("')"))`;

// V8's message for an error that JS.tla throws itself, where V8's template and what it inserts
// are exact: each patch puts ThrowMessage, which throws the error with that message as its own
// property, in place of JS.tla's throw, which leaves the message to the host. JS.tla's other
// throws keep the host's message, at whose reading a compiled spec stops.
const MESSAGE_PATCHES: { name: string; from: string; to: string; isEvery?: boolean }[] = [
  {
    name: "GetValue",
    from: `ELSE IF IsUnresolvableReference(v) THEN ThrowError(s, "ReferenceError")
  ELSE IF IsPropertyReference(v) THEN`,
    to: `ELSE IF IsUnresolvableReference(v) THEN NotDefined(s, v.name.value)
  ELSE IF IsPropertyReference(v) /\\ IsNullish(v.base) /\\ MessageKey(s, v.name) # Empty
  THEN ${getReadError("v.base", "v.name")}
  ELSE IF IsPropertyReference(v) THEN`,
  },
  {
    name: "PropertyValue",
    from: `ELSE GetValueProperty(s, v, k)`,
    to: `ELSE IF IsNullish(v) /\\ MessageKey(s, k) # Empty THEN ${getReadError("v", "k")}
  ELSE GetValueProperty(s, v, k)`,
  },
  {
    name: "GetValue",
    from: `ELSE IF v.base.type = "local" THEN LocalValue(s, v.base.slot)`,
    to: `ELSE IF v.base.type = "local" THEN LocalValue(s, v.base.slot, v.name.value)`,
  },
  {
    name: "PutValue",
    from: `IF s.frame[v.base.slot] = Empty THEN ThrowError(s, "ReferenceError")
    ELSE IF v.base.constant THEN ThrowTypeError(s)`,
    to: `IF s.frame[v.base.slot] = Empty THEN ThrowMessage(s, "ReferenceError", BeforeInitialization(v.name.value))
    ELSE IF v.base.constant THEN ThrowMessage(s, "TypeError", N("Assignment to constant variable."))`,
  },
  {
    name: "PutValue",
    from: `IF v.strict THEN ThrowError(s, "ReferenceError")`,
    to: `IF v.strict THEN NotDefined(s, v.name.value)`,
  },
  {
    name: "PutValue",
    from: `  ELSE IF IsPropertyReference(v) THEN
    LET base == ToObject(s, v.base) IN`,
    to: `  ELSE IF IsPropertyReference(v) /\\ IsNullish(v.base) /\\ MessageKey(s, v.name) # Empty
  THEN ThrowMessage(s, "TypeError", N("Cannot set properties of ") \\o PrimitiveToUnits(v.base) \\o N(" (setting '") \\o MessageKey(s, v.name) \\o N("')"))
  ELSE IF IsPropertyReference(v) THEN
    LET base == ToObject(s, v.base) IN`,
  },
  {
    name: "GetBindingValue",
    from: `IF ~env.b[name].init THEN ThrowError(s, "ReferenceError")`,
    to: `IF ~env.b[name].init THEN ThrowMessage(s, "ReferenceError", BeforeInitialization(name))`,
  },
  {
    name: "SetMutableBinding",
    from: `IF ~bind.init THEN ThrowError(s, "ReferenceError")`,
    to: `IF ~bind.init THEN ThrowMessage(s, "ReferenceError", BeforeInitialization(name))`,
  },
  {
    name: "SetMutableBinding",
    from: `ELSE IF strict \\/ bind.strict THEN ThrowTypeError(s)`,
    to: `ELSE IF strict \\/ bind.strict THEN ThrowMessage(s, "TypeError", N("Assignment to constant variable."))`,
  },
  {
    name: "ToNumber",
    from: `[] v.type \\in {"symbol", "bigint"} -> ThrowTypeError(s)`,
    to: `[] v.type \\in {"symbol", "bigint"} -> ThrowMessage(s, "TypeError", IF v.type = "symbol" THEN N("Cannot convert a Symbol value to a number") ELSE N("Cannot convert a BigInt value to a number"))`,
  },
  {
    name: "ToStr",
    from: `[] v.type = "symbol" -> ThrowTypeError(s)`,
    to: `[] v.type = "symbol" -> ThrowMessage(s, "TypeError", N("Cannot convert a Symbol value to a string"))`,
  },
  {
    name: "NumericBinary",
    from: `IN IF a.type # b.type THEN ThrowTypeError(rn.s)`,
    to: `IN IF a.type # b.type THEN ThrowMessage(rn.s, "TypeError", N("Cannot mix BigInt and other types, use explicit conversions"))`,
  },
  {
    name: "BigIntOperationResult",
    from: `CASE op \\in {"/", "%"} /\\ BigIntIsZero(b) -> ThrowError(s, "RangeError")
    [] op = "**" /\\ b.neg -> ThrowError(s, "RangeError")`,
    to: `CASE op \\in {"/", "%"} /\\ BigIntIsZero(b) -> ThrowMessage(s, "RangeError", N("Division by zero"))
    [] op = "**" /\\ b.neg -> ThrowMessage(s, "RangeError", N("Exponent must be positive"))`,
  },
  {
    name: "StringBuiltin",
    from: `    [] OTHER ->
         LET o == RequireObjectCoercible(s, this) IN`,
    to: `    [] OTHER ->
         IF IsNullish(this) THEN ThrowMessage(s, "TypeError", N("String.prototype") \\o (IF m = "iterator" THEN N("[Symbol.iterator]") ELSE N(".") \\o StringUnits(m)) \\o N(" called on null or undefined")) ELSE
         LET o == RequireObjectCoercible(s, this) IN`,
  },
  {
    name: "StringBuiltin",
    from: `         LET o == RequireObjectCoercible(s, this) IN IF IsAbrupt(o) THEN o ELSE StringRegExpMethod(o.s, this, m, args)`,
    to: `         IF IsNullish(this) THEN ThrowMessage(s, "TypeError", N("String.prototype.") \\o StringUnits(m) \\o N(" called on null or undefined"))
         ELSE LET o == RequireObjectCoercible(s, this) IN IF IsAbrupt(o) THEN o ELSE StringRegExpMethod(o.s, this, m, args)`,
  },
  {
    name: "StringMethod",
    from: `ELSE IF NumLess(Val(n).value, PosZero) \\/ Val(n).value = PosInf THEN ThrowError(n.s, "RangeError")`,
    to: `ELSE IF (NumLess(Val(n).value, PosZero) \\/ Val(n).value = PosInf) /\\ a1.type \\in {"number", "string", "boolean", "undefined", "null"} /\\ a1 # HostTime
         THEN ThrowMessage(n.s, "RangeError", N("Invalid count value: ") \\o NumToString(PrimitiveToNumber(a1).value))
         ELSE IF NumLess(Val(n).value, PosZero) \\/ Val(n).value = PosInf THEN ThrowError(n.s, "RangeError")`,
  },
  {
    name: "StringFromCodePoint",
    from: `IF ~NumIsFinite(x) \\/ ~NumIsIntegral(x) THEN ThrowError(n.s, "RangeError")
       ELSE IF NumLess(x, PosZero) \\/ NumLess(NumFromInt(1114111), x) THEN ThrowError(n.s, "RangeError")`,
    to: `IF ~NumIsFinite(x) \\/ ~NumIsIntegral(x) \\/ NumLess(x, PosZero) \\/ NumLess(NumFromInt(1114111), x)
       THEN ThrowMessage(n.s, "RangeError", N("Invalid code point ") \\o NumToString(x))`,
  },
  {
    name: "ArrayMethod",
    from: `ELSE IF NumIsZero(len) /\\ Len(args) < 2 THEN ThrowTypeError(s)`,
    to: `ELSE IF NumIsZero(len) /\\ Len(args) < 2 THEN ThrowMessage(s, "TypeError", N("Reduce of empty array with no initial value"))`,
  },
  {
    name: "ArrayMethod",
    from: `ELSE IF ~Val(init).stop THEN ThrowTypeError(init.s)`,
    to: `ELSE IF ~Val(init).stop THEN ThrowMessage(init.s, "TypeError", N("Reduce of empty array with no initial value"))`,
  },
  {
    name: "ObjectBuiltin",
    from: `LET o == ToObject(s, a1) IN IF IsAbrupt(o) THEN o ELSE`,
    to: `IF IsNullish(a1) THEN ThrowMessage(s, "TypeError", N("Cannot convert undefined or null to object")) ELSE
         LET o == ToObject(s, a1) IN IF IsAbrupt(o) THEN o ELSE`,
    isEvery: true,
  },
  {
    name: "ObjectBuiltin",
    from: `[] m = "setPrototypeOf" ->
         IF IsNullish(a1) THEN ThrowTypeError(s)`,
    to: `[] m = "setPrototypeOf" ->
         IF IsNullish(a1) THEN ThrowMessage(s, "TypeError", N("Object.setPrototypeOf called on null or undefined"))`,
  },
  {
    name: "PutValue",
    from: `ELSE IF Val(r) = False /\\ v.strict THEN ThrowTypeError(r.s)`,
    to: `ELSE IF Val(r) = False /\\ v.strict THEN SetFailure(r.s, Val(base), Val(k))`,
  },
  {
    name: "Set",
    from: `ELSE IF Val(r) = False /\\ throw THEN ThrowTypeError(r.s)`,
    to: `ELSE IF Val(r) = False /\\ throw THEN SetFailure(r.s, v, k)`,
  },
  {
    name: "ObjectBuiltin",
    from: `LET r == DefinePropertyOrThrow(d.s, a1, Val(k), Val(d)) IN`,
    to: `LET r == LET defined == DefineOwnProperty(d.s, a1, Val(k), Val(d)) IN
                   IF IsAbrupt(defined) \\/ Val(defined) = True THEN defined ELSE DefineFailure(defined.s, a1, Val(k)) IN`,
  },
  {
    name: "ForInOfHeadThen",
    from: `  ELSE LET it == GetIterator(r.s, Val(r), IF loop.iterationKind = "async-iterate" THEN "async" ELSE "sync") IN`,
    to: `  ELSE LET it == IF loop.iterationKind = "iterate" /\\ "text" \\in DOMAIN loop /\\ loop.text # Empty
                 THEN GetIteratorNamed(r.s, Val(r), loop.text)
                 ELSE GetIterator(r.s, Val(r), IF loop.iterationKind = "async-iterate" THEN "async" ELSE "sync") IN`,
  },
  {
    name: "InitializeTypedArrayFromArrayBuffer",
    from: `  IN IF IsAbrupt(off) THEN off
     ELSE IF ~NumIsZero(NumRemainder(Val(off).value, NumFromInt(size))) THEN ThrowError(off.s, "RangeError")`,
    to: `  IN IF IsAbrupt(off) /\\ IsIntegralNumber(byteOffset) THEN ThrowMessage(s, "RangeError", N("Start offset ") \\o NumToString(byteOffset.value) \\o N(" is outside the bounds of the buffer"))
     ELSE IF IsAbrupt(off) THEN off
     ELSE IF ~NumIsZero(NumRemainder(Val(off).value, NumFromInt(size))) THEN ThrowMessage(off.s, "RangeError", N("start offset of ") \\o TypedArrayNameUnits(O(s, ta).slots.name) \\o N(" should be a multiple of ") \\o IntUnits(size))`,
  },
  {
    name: "InitializeTypedArrayFromArrayBuffer",
    from: `     IF IsAbrupt(newLength) THEN newLength`,
    to: `     IF IsAbrupt(newLength) /\\ IsIntegralNumber(length) THEN ThrowMessage(off.s, "RangeError", N("Invalid typed array length: ") \\o NumToString(length.value))
     ELSE IF IsAbrupt(newLength) THEN newLength`,
  },
  {
    name: "InitializeTypedArrayFromArrayBuffer",
    from: `          IN IF NumLess(NumFromInt(bufferByteLength), offset) THEN ThrowError(t, "RangeError")`,
    to: `          IN IF NumLess(NumFromInt(bufferByteLength), offset) THEN ThrowMessage(t, "RangeError", N("Start offset ") \\o NumToString(offset) \\o N(" is outside the bounds of the buffer"))`,
  },
  {
    name: "InitializeTypedArrayFromArrayBuffer",
    from: `               IF bufferByteLength % size # 0 THEN ThrowError(t, "RangeError")`,
    to: `               IF bufferByteLength % size # 0 THEN ThrowMessage(t, "RangeError", N("byte length of ") \\o TypedArrayNameUnits(O(s, ta).slots.name) \\o N(" should be a multiple of ") \\o IntUnits(size))`,
  },
  {
    name: "InitializeTypedArrayFromArrayBuffer",
    from: `                     NumToSmallInt(offset) + NumToSmallInt(Val(newLength).value) * size > bufferByteLength
             THEN ThrowError(t, "RangeError")`,
    to: `                     NumToSmallInt(offset) + NumToSmallInt(Val(newLength).value) * size > bufferByteLength
             THEN ThrowMessage(t, "RangeError", N("Invalid typed array length: ") \\o NumToString(Val(newLength).value))`,
  },
  {
    name: "TypedArrayConstruct",
    from: `  ELSE LET n == ToIndex(s, args[1]) IN IF IsAbrupt(n) THEN n ELSE`,
    to: `  ELSE LET n == ToIndex(s, args[1]) IN
       IF IsAbrupt(n) /\\ IsIntegralNumber(args[1]) THEN ThrowMessage(s, "RangeError", N("Invalid typed array length: ") \\o NumToString(args[1].value))
       ELSE IF IsAbrupt(n) THEN n ELSE`,
  },
  {
    name: "TypedArrayBuiltin",
    from: `         ELSE IF NumLess(Val(offset).value, PosZero) THEN ThrowError(offset.s, "RangeError")`,
    to: `         ELSE IF NumLess(Val(offset).value, PosZero) THEN ThrowMessage(offset.s, "RangeError", N("offset is out of bounds"))`,
  },
  {
    name: "SetTypedArrayFromTypedArray",
    from: `  THEN ThrowError(sourceLength.s, "RangeError")`,
    to: `  THEN ThrowMessage(sourceLength.s, "RangeError", N("offset is out of bounds"))`,
  },
  {
    name: "SetTypedArrayFromArrayLike",
    from: `  THEN ThrowError(sourceLength.s, "RangeError")`,
    to: `  THEN ThrowMessage(sourceLength.s, "RangeError", N("offset is out of bounds"))`,
  },
];

// JS.tla's definitions with V8's messages in place, each from the text that the runtime's other
// overrides give it, or else JS.tla's.
export const getMessageDefinitions = (
  library: Library,
  overrides: readonly GeneratedDefinition[],
  realm: HostRealm,
): GeneratedDefinition[] => {
  const patched = new Map(overrides.map((definition) => [definition.name, definition]));
  const changed = new Map<string, GeneratedDefinition>();
  for (const patch of MESSAGE_PATCHES) {
    const definition =
      changed.get(patch.name) ?? patched.get(patch.name) ?? library.definitions.get(patch.name);
    if (definition === undefined || !definition.text.includes(patch.from)) {
      throw new TlaError(`JS.tla's ${patch.name} no longer reads as the compiled spec patches it`);
    }
    changed.set(patch.name, {
      ...definition,
      text:
        patch.isEvery === true
          ? definition.text.replaceAll(patch.from, patch.to)
          : definition.text.replace(patch.from, patch.to),
    });
  }
  // A name that Node's own context or a CommonJS module's wrapper binds, which a script's new
  // context lacks, so that the error of reading it is one that Node's run of the file may not
  // throw, keeps the host's message.
  const hostNames = [
    ...realm.moduleGlobals.map((global) => global.name),
    "require",
    "module",
    "exports",
    "__filename",
    "__dirname",
  ];
  return [
    ...changed.values(),
    {
      name: "NotDefined",
      arity: 2,
      text: `NotDefined(s, name) ==
  IF name \\in {${hostNames.map(getUnitsOf).join(", ")}} THEN ThrowError(s, "ReferenceError")
  ELSE ThrowMessage(s, "ReferenceError", name \\o N(" is not defined"))`,
    },
  ];
};

// JS.tla's operators that a compiled function's frame changes (see locals.ts): those on Reference
// Records, which take a reference whose base is a local, the slot of the frame that holds a binding
// that only its function's own code reaches, and the call of a code that needs no environment. A
// local behaves as the declarative binding it stands for: it has no value before its declaration
// runs, and a const's throws at an assignment.
const LOCAL_PATCHES = [
  {
    name: "GetValue",
    from: `IF v.type # "reference" THEN Ok(s, v)`,
    to: `IF v.type # "reference" THEN Ok(s, v)
  ELSE IF v.base.type = "local" THEN LocalValue(s, v.base.slot)
  ELSE LET o == O(s, v.base) IN IF v.base.type = "object" /\\ OwnNamedData(o, v.name, GetClasses) THEN Ok(s, o.props[NamedBucket][v.name].value)`,
  },
  {
    name: "PutValue",
    from: `IF v.type # "reference" THEN ThrowError(s, "ReferenceError")`,
    to: `IF v.type # "reference" THEN ThrowError(s, "ReferenceError")
  ELSE IF v.base.type = "local" THEN
    IF s.frame[v.base.slot] = Empty THEN ThrowError(s, "ReferenceError")
    ELSE IF v.base.constant THEN ThrowTypeError(s)
    ELSE LocalInitialize(s, v.base.slot, w)
  ELSE LET o == O(s, v.base) IN IF v.base.type = "object" /\\ v.this = Empty /\\ OwnNamedData(o, v.name, SetClasses) /\\ o.props[NamedBucket][v.name].writable = True
  THEN Ok(SetO(s, v.base, [o EXCEPT !.props[NamedBucket][v.name].value = w]), Empty)`,
  },
  {
    name: "InitializeReferencedBinding",
    from: "== InitializeBinding(",
    to: `== IF v.base.type = "local" THEN LocalInitialize(s, v.base.slot, w) ELSE InitializeBinding(`,
  },
  {
    name: "CallThisValue",
    from: `IF ref.type # "reference" THEN Undefined`,
    to: `IF ref.type # "reference" \\/ ref.base.type = "local" THEN Undefined`,
  },
  // A bare code's call makes no environment and binds no this, which nothing it runs can observe.
  {
    name: "OrdinaryCallRun",
    from: `IF O(s, f).slots.classCtor THEN ThrowTypeError(s)
  ELSE
    LET p == PrepareForOrdinaryCall(s, f, Undefined)
        b == OrdinaryCallBindThis(p.s, f, p.ctx, this)`,
    to: `LET fo == O(s, f) IN IF fo.slots.classCtor THEN ThrowTypeError(s)
  ELSE
    LET p == IF fo.slots.body.bare THEN [s |-> s, ctx |-> Context(fo.slots.env, fo.slots.env, fo.slots.priv, f)]
             ELSE PrepareForOrdinaryCall(s, f, Undefined)
        b == IF fo.slots.body.bare THEN Ok(p.s, Undefined) ELSE OrdinaryCallBindThis(p.s, f, p.ctx, this)`,
  },
  {
    name: "IsPropertyReference",
    from: `{"env", "unresolvable"}`,
    to: `{"env", "unresolvable", "local"}`,
  },
];

export const getLocalDefinitions = (library: Library): GeneratedDefinition[] => [
  ...LOCAL_PATCHES.map((patch) => {
    const definition = library.definitions.get(patch.name);
    if (definition === undefined || !definition.text.includes(patch.from)) {
      throw new TlaError(`JS.tla's ${patch.name} no longer reads as the compiled spec patches it`);
    }
    return {
      name: patch.name,
      arity: definition.arity,
      text: definition.text.replace(patch.from, patch.to),
    };
  }),
  // An object's own data property of a key that names no array index, which an object of a class
  // other than these holds as an ordinary object does: [[Get]] gives its value, and [[Set]] with the
  // object as the receiver, where the property is writable, replaces its value and nothing else.
  {
    name: "GetClasses",
    arity: 0,
    text: `GetClasses == {"proxy", "arguments", "typedArray", "namespace", "string"}`,
  },
  {
    name: "SetClasses",
    arity: 0,
    text: `SetClasses == GetClasses \\cup {"array"}`,
  },
  {
    name: "OwnNamedData",
    arity: 3,
    text: `OwnNamedData(o, k, exotic) ==
  /\\ o.class \\notin exotic
  /\\ k.type = "string"
  /\\ NamedBucket \\in DOMAIN o.props
  /\\ k \\in DOMAIN o.props[NamedBucket]
  /\\ IsDataDescriptor(o.props[NamedBucket][k])`,
  },
  {
    name: "PropertyValue",
    arity: 3,
    text: `PropertyValue(s, v, k) ==
  LET o == O(s, v) IN IF v.type = "object" /\\ OwnNamedData(o, k, GetClasses) THEN Ok(s, o.props[NamedBucket][k].value)
  ELSE GetValueProperty(s, v, k)`,
  },
  {
    name: "LocalReference",
    arity: 4,
    text: `LocalReference(slot, constant, name, strict) ==
  Reference([type |-> "local", slot |-> slot, constant |-> constant], Str(name), strict, Empty)`,
  },
  {
    name: "LocalValue",
    arity: 3,
    text: `LocalValue(s, slot, name) == LET value == s.frame[slot] IN IF value = Empty THEN ThrowMessage(s, "ReferenceError", BeforeInitialization(name)) ELSE Ok(s, value)`,
  },
  {
    name: "LocalInitialize",
    arity: 3,
    text: `LocalInitialize(s, slot, v) == Ok([s EXCEPT !.frame[slot] = v], Empty)`,
  },
  // The lexical bindings of a scope's declarations, from the ith of entries, in their order. Its call
  // of itself is in its tail, with the state the argument itself, so it runs as a loop.
  {
    name: "CreateLexicalDeclarations",
    arity: 4,
    text: `CreateLexicalDeclarations(s, env, entries, i) ==
  IF i > Len(entries) THEN s
  ELSE CreateLexicalDeclarations(CreateLexicalNames(s, env, entries[i].names, entries[i].isConst), env, entries, i + 1)`,
  },
  // The function declarations of a scope, from the ith of entries, each instantiated by its code
  // (InstantiateCode) and bound by its mode, in their order: in a frame's slot, as a var's mutable
  // binding, or as a lexical one that a script or module initializes. Its call of itself is in its
  // tail, with the state the argument itself, which the call evaluates rather than chains, so it
  // runs as a loop however many declarations a scope has. The tail loop binds an argument that is a
  // name, such as a LET's, to that name's lazy value, so a state passed as a LET's name would chain
  // each turn's state on the last one's, and overflow the stack as the last one is read: keep the
  // state's expression in the call.
  {
    name: "InstantiateDeclarations",
    arity: 5,
    text: `InstantiateDeclarations(s, ctx, env, entries, i) ==
  IF i > Len(entries) THEN s ELSE
  LET entry == entries[i]
      fo == InstantiateCode(s, ctx, entry.code)
  IN InstantiateDeclarations(
       CASE entry.mode = "local" -> LocalInitialize(fo.s, entry.slot, Val(fo)).s
         [] entry.mode = "mutable" -> SetMutableBinding(fo.s, env, entry.name, Val(fo), FALSE).s
         [] OTHER -> InitializeBinding(fo.s, env, entry.name, Val(fo)).s,
       ctx, env, entries, i + 1)`,
  },
];

export const getRealmDefinitions = (library: Library, realm: HostRealm): GeneratedDefinition[] => {
  const all = library.definitions.get("RealmProperties")?.text ?? "";
  // Node has no Error.prototype.stack: each error has its own stack accessor, whose functions the
  // realm makes in its place (InstallStack).
  const missing = realm.missingProperties
    .filter((property) => property.owner !== "ErrorPrototype" || property.key !== "stack")
    .map((property) => `<<"${property.owner}", Str(${getUnitsOf(property.key)})>>`);
  return [
    {
      name: "HostKeyOrders",
      arity: 0,
      text: `HostKeyOrders == <<${realm.keyOrders
        .map(
          (order) =>
            `[name |-> "${order.owner}", keys |-> <<${order.keys.map((key) => (typeof key === "string" ? `Str(${getUnitsOf(key)})` : `Sym(${key})`)).join(", ")}>>]`,
        )
        .join(",\n  ")}>>`,
    },
    {
      name: "HostRealmProperties",
      arity: 0,
      text: all.replace("RealmProperties ==", "HostRealmProperties =="),
    },
    // A new vm context's realm, which has none of Node's globals, and Node's realm, which has
    // setTimeout.
    {
      name: "ContextPropertyList",
      arity: 0,
      text: `ContextPropertyList == SelectSeq(HostRealmProperties, LAMBDA p : <<p.o, p.k>> \\notin {${missing.join(", ")}})`,
    },
    {
      name: "RealmProperties",
      arity: 0,
      text: `RealmProperties == ContextPropertyList \\o <<M("GlobalObject", Str(${getUnitsOf("setTimeout")}), "Global", "setTimeout", 2)>>`,
    },
  ];
};

// The time zone names a program writes in strings, as test262's recorder finds them: each string,
// and the annotations in brackets of a date-time string.
const getZoneNames = (text: string) =>
  [...text.matchAll(/["'`]([^"'`\n]{1,60})["'`]/g)].flatMap((match) => [
    match[1],
    ...[...match[1].matchAll(/\[!?([^\]=]+)\]/g)].map((annotation) => annotation[1]),
  ]);

// The program's HostTimeZone: the recorded table's entries of the time zones its strings name, of
// each zone whose name a string of it starts with where the string ends at a "/", a "-", or a "+",
// as a name a program joins of parts may, and of every zone where it asks Intl for the zones the host
// supports, and for the other names in them that the host rejects, and the recorded names of such a
// prefix and up to three digits that it rejects, "rejected". Any other name may be one that the host
// has and the table leaves out.
export const getHostTimeZone = (text: string, realm: HostRealm) => {
  const names = [...new Set(getZoneNames(text).map((name) => name.toLowerCase()))];
  const prefixes = names.filter((name) => /[/+-]$/.test(name));
  // A host whose realm was recorded answers none of Intl's questions.
  const supported =
    /\bsupportedValuesOf\b/.test(text) && realm.getLocale !== undefined
      ? Intl.supportedValuesOf("timeZone").map((zone) => zone.toLowerCase())
      : [];
  const keys = [
    ...new Set([
      ...names,
      ...supported,
      ...Object.keys(TIME_ZONES).filter((key) => prefixes.some((prefix) => key.startsWith(prefix))),
    ]),
  ].sort();
  const entries = keys.filter((key) => Object.hasOwn(TIME_ZONES, key));
  const rejected = [
    ...names.filter(
      (key) => !Object.hasOwn(TIME_ZONES, key) && realm.isRejectedZone?.(key) === true,
    ),
    ...REJECTED_TIME_ZONES.filter((name) => prefixes.some((prefix) => name.startsWith(prefix))),
  ];
  const getEntry = (key: string) => {
    const table = { ...TIME_ZONES[key], ...TIME_ZONE_DATA[TIME_ZONES[key].data] };
    const days = table.times.map((time) => Math.floor(time / 86400));
    return `[found |-> "zone", id |-> ${getUnitsOf(table.id)}, primary |-> ${getUnitsOf(table.primary)}, offsets |-> <<${table.offsets.join(", ")}>>, days |-> <<${days.join(", ")}>>, seconds |-> <<${table.times.map((time, index) => time - days[index] * 86400).join(", ")}>>, isFinal |-> ${table.isFinal ? "TRUE" : "FALSE"}, rule |-> <<${table.rule.join(", ")}>>]`;
  };
  const arms = [
    ...entries.map((key) => `key = ${getUnitsOf(key)} -> ${getEntry(key)}`),
    ...(rejected.length === 0
      ? []
      : [`key \\in {${rejected.map(getUnitsOf).join(", ")}} -> [found |-> "rejected"]`]),
  ];
  return arms.length === 0
    ? `HostTimeZone(key) == [found |-> "unknown"]`
    : `HostTimeZone(key) ==\n  CASE ${arms.join("\n    [] ")}\n    [] OTHER -> [found |-> "unknown"]`;
};

// The program's HostDateFormat: the English patterns of Temporal's toLocaleString that Node 26
// recorded (date-formats.ts) for the kinds of object the program names or converts another to, as
// toPlainYearMonth does, where it formats a Temporal object, and of an Intl.DateTimeFormat's
// format, where it formats with one, and the host's default locale and time zone are the table's,
// English and UTC. Any other key may be one that the host formats and the table leaves out.
export const getHostDateFormat = (words: ReadonlySet<string>, realm: HostRealm) => {
  const isTemporal = words.has("Temporal") && words.has("toLocaleString");
  const isFormat = words.has("DateTimeFormat") && words.has("format");
  const entries =
    realm.locale === "en-US" && realm.timeZone === "UTC"
      ? Object.entries(DATE_FORMATS).filter(([key]) => {
          const kind = key.slice(0, key.indexOf("|"));
          return kind.startsWith("DateTimeFormat")
            ? isFormat && (kind === "DateTimeFormat" || words.has("Temporal"))
            : isTemporal && (words.has(kind) || words.has(`to${kind}`));
        })
      : [];
  const getEntry = (format: (typeof DATE_FORMATS)[string]) =>
    format.error === undefined
      ? `[found |-> "format", fields |-> <<${(format.fields ?? []).map((field) => `"${field}"`).join(", ")}>>, styles |-> <<${(format.styles ?? []).map((style, index) => (format.fields?.[index] === "literal" ? getUnitsOf(style) : `"${style}"`)).join(", ")}>>, isZoned |-> ${format.isZoned === true ? "TRUE" : "FALSE"}]`
      : `[found |-> "error", error |-> "${format.error}"]`;
  return entries.length === 0
    ? `HostDateFormat(key) == [found |-> "unknown"]`
    : `HostDateFormat(key) ==\n  LET table == ${joinInHalves(
        entries.map(([key, format]) => `("${key}" :> ${getEntry(format)})`),
        (left, right) => `(${left}\n    @@ ${right})`,
      )}\n  IN IF key \\in DOMAIN table THEN table[key] ELSE [found |-> "unknown"]`;
};

// The program's HostCalendarYear and HostCalendarMonthDay: the recorded tables (calendars.ts) of
// the Chinese and Dangi calendars that its text names, where it names Temporal. Each run of
// consecutive years, and each calendar's month-days, is a definition of its own, which a check
// reads once. Any other year stops, which the host computes astronomically.
export const getHostCalendars = (text: string, words: ReadonlySet<string>) => {
  const names = words.has("Temporal")
    ? Object.keys(CALENDAR_TABLES).filter((name) => new RegExp(name, "i").test(text))
    : [];
  const tables = names.map((name, index) => {
    const years = [...CALENDAR_TABLES[name].years].sort((left, right) => left[0] - right[0]);
    const runs = years.reduce<number[][][]>((grouped, year) => {
      const run = grouped.at(-1);
      if (run !== undefined && run[run.length - 1][0] === year[0] - 1) run.push(year);
      else grouped.push([year]);
      return grouped;
    }, []);
    const monthDays = CALENDAR_TABLES[name].monthDays.flatMap((row, code) =>
      row.map((entry, day) => ({
        days: entry[0],
        isKept: entry[1] === (code >> 1) + 1 && entry[2] === code % 2 && entry[3] === day + 1,
      })),
    );
    return {
      units: getUnitsOf(name),
      runs: runs.map((run, position) => ({
        name: `CalendarYears${index + 1}x${position + 1}`,
        first: run[0][0],
        last: run[run.length - 1][0],
        text: `<<${run.map((year) => `[found |-> "year", start |-> ${year[1]}, leap |-> ${year[2]}, long |-> ${year[3]}]`).join(", ")}>>`,
      })),
      monthDays: {
        name: `CalendarMonthDays${index + 1}`,
        kept: `CalendarMonthDaysKept${index + 1}`,
        days: `<<${monthDays.map((entry) => entry.days).join(", ")}>>`,
        isKept: `<<${monthDays.map((entry) => (entry.isKept ? "TRUE" : "FALSE")).join(", ")}>>`,
      },
    };
  });
  const yearArms = tables.flatMap((table) =>
    table.runs.map(
      (run) =>
        `key[1] = ${table.units} /\\ key[2] >= ${run.first} /\\ key[2] <= ${run.last} -> ${run.name}[key[2] - (${run.first - 1})]`,
    ),
  );
  const monthDayArms = tables.map(
    (table) =>
      `key[1] = ${table.units} -> [found |-> "monthDay", days |-> ${table.monthDays.name}[index], isKept |-> ${table.monthDays.kept}[index]]`,
  );
  return [
    ...tables.flatMap((table) => [
      ...table.runs.map((run) => ({
        name: run.name,
        arity: 0,
        text: `${run.name} == ${run.text}`,
      })),
      {
        name: table.monthDays.name,
        arity: 0,
        text: `${table.monthDays.name} == ${table.monthDays.days}`,
      },
      {
        name: table.monthDays.kept,
        arity: 0,
        text: `${table.monthDays.kept} == ${table.monthDays.isKept}`,
      },
    ]),
    {
      name: "HostCalendarYear",
      arity: 1,
      text:
        yearArms.length === 0
          ? `HostCalendarYear(key) == [found |-> "unknown"]`
          : `HostCalendarYear(key) ==\n  CASE ${yearArms.join("\n    [] ")}\n    [] OTHER -> [found |-> "unknown"]`,
    },
    {
      name: "HostCalendarMonthDay",
      arity: 1,
      text:
        monthDayArms.length === 0
          ? `HostCalendarMonthDay(key) == [found |-> "unknown"]`
          : `HostCalendarMonthDay(key) ==\n  LET index == ((key[2] - 1) * 2 + (IF key[3] THEN 1 ELSE 0)) * 30 + key[4] IN\n  CASE ~(key[2] \\in 1..12 /\\ key[4] \\in 1..30) -> [found |-> "unknown"]\n    [] ${monthDayArms.join("\n    [] ")}\n    [] OTHER -> [found |-> "unknown"]`,
    },
  ];
};

// The program's HostLocale: for each string it writes that may be a locale tag, the host's default
// locale, and each string of the host's Intl answers (answers), which the program may pass back,
// and each one's canonical form, what the host's Intl gives of it, where the program names Intl or a
// method that reads it, as the host answers it, or a recorded realm recorded it for its tags. Any
// other tag stops, which the host may hold data of.
export const getHostLocale = (
  text: string,
  words: ReadonlySet<string>,
  answers: ReadonlySet<string>,
  literals: ReadonlySet<string>,
  realm: HostRealm,
) => {
  if (
    !["Intl", "toLocaleString", "localeCompare", "toLocaleLowerCase", "toLocaleUpperCase"].some(
      (word) => words.has(word),
    )
  )
    return `HostLocale(tag) == [found |-> "unknown"]`;
  const recorded = new Map(realm.recordedLocales.map((entry) => [entry.tag, entry]));
  const tags = [
    ...new Set([
      ...[...text.matchAll(/["'`]([A-Za-z0-9_-]{1,60})["'`]/g)].map((match) => match[1]),
      // A string the program writes that isn't a structurally valid tag, such as "" or "en-ß",
      // which a program may pass to find out.
      ...[...literals].filter((literal) => literal.length <= 60),
      realm.locale,
      ...[...answers].filter((answer) => /^[A-Za-z0-9-]{2,60}$/.test(answer)),
    ]),
  ].filter((tag) => realm.getLocale !== undefined || recorded.has(tag));
  const entries = new Map<string, string>();
  for (const tag of tags) {
    const locale = realm.getLocale === undefined ? recorded.get(tag)?.locale : realm.getLocale(tag);
    if (locale === undefined) {
      entries.set(tag, `[found |-> "invalid"]`);
      continue;
    }
    const getSet = (services: string[]) =>
      `{${services.map((service) => `"${service}"`).join(", ")}}`;
    const entry = `[found |-> "locale", canonical |-> ${getUnitsOf(locale.canonical)}, lookup |-> ${getSet(locale.lookup)}, bestFit |-> ${getSet(locale.bestFit)}, differs |-> ${getSet(locale.differs)}]`;
    entries.set(tag, entry);
    if (!entries.has(locale.canonical)) entries.set(locale.canonical, entry);
  }
  return entries.size === 0
    ? `HostLocale(tag) == [found |-> "unknown"]`
    : `HostLocale(tag) ==\n  CASE ${[...entries].map(([tag, entry]) => `tag = ${getUnitsOf(tag)} -> ${entry}`).join("\n    [] ")}\n    [] OTHER -> [found |-> "unknown"]`;
};

export const getUnitsOf = (text: string) =>
  `<<${Array.from({ length: text.length }, (_, index) => text.charCodeAt(index)).join(", ")}>>`;
