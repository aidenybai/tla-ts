\* The WebAssembly JavaScript Interface. An object's slot address is the place of what it stands for in the agent's store, whose objects has the
\* object that stands for each <<kind, address>>. A Module's slot module is what WasmRead gave, and its builtins and strings are its options.
WasmThrow(s, kind, units) == LET r == ThrowError(s, kind) IN ThrowValue(CreateMethodProperty(DropSlot(r.s, r.c.value, "hostMessage"), r.c.value, SV("message"), Str(units)).s, r.c.value)
WasmIsRefused(type) == type = 123 \/ (IF WasmIsRef(type) THEN WasmHeap(type) \in {105, 116} ELSE FALSE)
WasmAdd(store, list, row) == [store EXCEPT ![list] = HeapAppend(@, row)]
WasmFuncId(types, params, results) == LET added == WasmAddGroup(types, <<WasmFuncRow(params, results)>>) IN [types |-> added.types, id |-> added.base + 1]
WasmAddTag(store, params) == LET type == WasmFuncId(store.types, params, <<>>) IN WasmAdd([store EXCEPT !.types = type.types], "tags", type.id)
\* The store once it has the JavaScript exception tag.
WasmWithScriptTag(store) == IF store.scriptTag # 0 THEN store ELSE LET added == WasmAddTag(store, <<WasmExternRef>>) IN [added EXCEPT !.scriptTag = added.tags.size]
WasmRemember(s, kind, address, object) == LET store == WasmStoreOf(s) IN WasmKeep(s, [store EXCEPT !.objects = (<<kind, address>> :> object) @@ @])
\* The object of an address, which the first use makes.
WasmObject(s, kind, address) ==
  LET store == WasmStoreOf(s)
      made == CASE kind = "function" -> WasmExportFunction(s, store, address)
                [] kind \in {"struct", "array"} -> Alloc(s, [MakeObject(Null, "exotic", [wasm |-> WasmRefTo(kind, address)]) EXCEPT !.ext = FALSE])
                [] OTHER -> WebAlloc(s, WasmInterfaces[kind], [address |-> address])
  IN IF <<kind, address>> \in DOMAIN store.objects THEN [s |-> s, v |-> store.objects[<<kind, address>>]]
     ELSE [s |-> WasmRemember(made.s, kind, address, made.v), v |-> made.v]
WasmInterfaces == [memory |-> "Memory", table |-> "Table", global |-> "Global", tag |-> "Tag", exception |-> "Exception"]
\* The internal methods of an Exported GC Object.
WasmExotic(s, m) ==
  CASE m \in {"set", "delete"} -> ThrowTypeError(s)
    [] m = "getOwn" -> Ok(s, Absent)
    [] m = "proto" -> Ok(s, Null)
    [] m = "keys" -> Ok(s, <<>>)
    [] m = "unreadable" -> Ok(s, Undefined)
    [] OTHER -> Ok(s, False)

\* ToJSValue, for a value of a type.
WasmToScript(s, value, type) ==
  CASE type = 127 -> [s |-> s, v |-> IntV(value)]
    [] type = 126 -> [s |-> s, v |-> BigInt(BigIntFromBits64(value))]
    [] type = 125 -> [s |-> s, v |-> Num(WasmNum32(value))]
    [] type = 124 -> [s |-> s, v |-> Num(WasmNum64(value))]
    [] OTHER ->
         CASE value.k = "null" -> [s |-> s, v |-> Null]
           [] value.k = "i31" -> [s |-> s, v |-> IntV(value.a)]
           [] value.k = "host" -> [s |-> s, v |-> value.a]
           [] value.k = "extern" -> WasmToScript(s, value.a, WasmAnyRef)
           [] value.k = "func" -> WasmObject(s, "function", value.a)
           [] OTHER -> WasmObject(s, value.k, value.a)
WasmToScripts(s, values, types, i, list) ==
  IF i > Len(types) THEN [s |-> s, v |-> list]
  ELSE LET made == WasmToScript(s, values[i], types[i]) IN WasmToScripts(made.s, values, types, i + 1, Append(list, made.v))
WasmFunctionId == <<"WebWasm", "function">>
WasmIsFunction(s, v) == IsObject(v) /\ (IF O(s, v).class = "builtin" THEN O(s, v).slots.id = WasmFunctionId ELSE FALSE)
WasmAnyOf(s, v) ==
  LET isSmall == IF IsNumber(v) THEN v.value.k = "int" /\ (IF v.value.k = "int" THEN v.value.i < 1073741824 /\ v.value.i >= 0 - 1073741824 ELSE FALSE) ELSE FALSE
      isObject == IsObject(v) /\ (IF IsObject(v) THEN "wasm" \in DOMAIN O(s, v).slots ELSE FALSE)
  IN IF isSmall THEN WasmRefTo("i31", v.value.i) ELSE IF isObject THEN O(s, v).slots.wasm ELSE WasmRefTo("host", v)
WasmExternOf(s, v) == IF v = Null THEN WasmNull ELSE LET any == WasmAnyOf(s, v) IN IF any.k = "host" THEN any ELSE WasmRefTo("extern", any)
\* ToWebAssemblyValue.
WasmFromScript(s, v, type) ==
  LET store == WasmStoreOf(s)
      number == ToNumber(s, v)
      whole == ToInt32(s, v)
      big == ToBigInt(s, v)
      isFunction == WasmIsFunction(s, v) /\ WasmSub(store.types, type, WasmFuncRef)
      ref == CASE v = Null -> WasmNull
               [] WasmSub(store.types, type, WasmExternRef) -> WasmExternOf(s, v)
               [] isFunction -> WasmRefTo("func", O(s, v).slots.data)
               [] OTHER -> WasmAnyOf(s, v)
  IN CASE type = 127 -> IF IsAbrupt(whole) THEN whole ELSE Ok(whole.s, NumToInt32(Val(whole).value))
       [] type = 126 -> IF IsAbrupt(big) THEN big ELSE Ok(big.s, BigInt64Bits(Val(big).value))
       [] type = 125 -> IF IsAbrupt(number) THEN number ELSE Ok(number.s, WasmBits32(MathFround(Val(number).value)))
       [] type = 124 -> IF IsAbrupt(number) THEN number ELSE Ok(number.s, WasmBits64(Val(number).value))
       [] OTHER -> IF WasmIsOf(store, ref, type) THEN Ok(s, ref) ELSE WasmThrow(s, "TypeError", N("type incompatibility when transforming from/to JS"))
WasmFromScripts(s, values, types, i, list) ==
  IF i > Len(types) THEN Ok(s, list)
  ELSE LET made == WasmFromScript(s, IF i > Len(values) THEN Undefined ELSE values[i], types[i]) IN IF IsAbrupt(made) THEN made ELSE WasmFromScripts(made.s, values, types, i + 1, Append(list, Val(made)))
WasmStart(type) == IF type = WasmExternRef THEN WasmRefTo("host", Undefined) ELSE WasmDefault(type)
WasmFromOptional(s, v, type) == IF v = Absent THEN Ok(s, WasmStart(type)) ELSE WasmFromScript(s, v, type)
\* AddressValueToU64 and U64ToAddressValue.
WasmAddressOf(s, v, is64) ==
  LET big == ToBigInt(s, v)
      number == ToNumber(s, v)
      whole == MathTrunc(Val(number).value)
      isWrong == Val(number).value.k \in {"nan", "inf"} \/ NumLess(whole, PosZero) \/ NumLess(NumSub(NumFromBigNat(FALSE, <<1>>, 32), OneNum), whole)
  IN IF is64 THEN IF IsAbrupt(big) THEN big ELSE IF (Val(big).value.neg /\ Val(big).value.mag # <<>>) \/ BNBitLength(Val(big).value.mag) > 64 THEN ThrowTypeError(big.s) ELSE Ok(big.s, Val(big).value.mag)
     ELSE IF IsAbrupt(number) THEN number
     ELSE IF isWrong THEN ThrowTypeError(number.s)
     ELSE Ok(number.s, WasmNatOf(NumToInt32(whole)))
WasmAddressValue(size, is64) == IF is64 THEN BigInt(BigIntOf(FALSE, BNFromInt(size))) ELSE IntV(size)
WasmSmall(nat) == IF BNFits(nat) THEN BNToInt(nat) ELSE 0 - 1

\* Exported Functions, whose data is their address.
WasmExportFunction(s, store, address) ==
  LET row == HeapGet(store.funcs, address)
      index == IF row.kind = "wasm" THEN row.code.index - 1 ELSE row.index
      made == CreateBuiltinFunction(s, WasmFunctionId, Len(store.types.rows[row.type].params), IntUnits(index), address)
  IN [s |-> made.s, v |-> Val(made)]
\* What a machine that has ended gives a script: a completion with the values that it has left.
WasmOutcome(m) ==
  LET s == WasmFlush(m)
      exception == HeapGet(m.w.exceptions, m.out)
      thrown == IF exception.tag = m.w.scriptTag THEN WasmToScript(s, exception.values[1], WasmExternRef) ELSE WasmObject(s, "exception", m.out)
  IN CASE m.state = "done" -> Ok(s, m.stack)
       [] m.state = "trap" -> WasmThrow(s, "RuntimeError", m.out)
       [] m.state = "deep" -> WasmThrow(s, "RangeError", N("Maximum call stack size exceeded"))
       [] m.state = "throw" -> ThrowValue(thrown.s, thrown.v)
       [] m.state = "stop" -> [m.out EXCEPT !.s = s]
WebWasmBuiltin(s, f, m, this, args, nt) ==
  LET address == O(s, f).slots.data
      store == WasmStoreOf(s)
      row == HeapGet(store.funcs, address)
      type == store.types.rows[row.type]
      given == WasmFromScripts(s, args, type.params, 1, <<>>)
      done == WasmOutcome(WasmInvoke(WasmMachine(given.s), address, Val(given)))
      values == WasmToScripts(done.s, Val(done), type.results, 1, <<>>)
  IN IF \E x \in Range(type.params \o type.results) : WasmIsRefused(x) THEN WasmThrow(s, "TypeError", N("type incompatibility when transforming from/to JS"))
     ELSE IF IsAbrupt(given) THEN given
     ELSE IF IsAbrupt(done) THEN done
     ELSE CASE type.results = <<>> -> Ok(done.s, Undefined)
            [] Len(type.results) = 1 -> Ok(values.s, values.v[1])
            [] OTHER -> CreateArrayFromList(values.s, values.v)
\* Runs a host function: a completion with WebAssembly values.
WasmRunHost(s, function, args) ==
  LET type == WasmStoreOf(s).types.rows[function.type]
      given == WasmToScripts(s, args, type.params, 1, <<>>)
      done == Call(given.s, function.f, Undefined, given.v)
      one == WasmFromScript(done.s, Val(done), type.results[1])
      method == GetMethod(done.s, Val(done), SymIterator)
      iterator == GetIteratorFromMethod(method.s, Val(done), Val(method))
      list == IteratorToList(iterator.s, Val(iterator), <<>>)
  IN CASE function.kind = "builtin" -> WasmRunBuiltin(given.s, function.name, given.v, args)
       [] \E x \in Range(type.params \o type.results) : WasmIsRefused(x) -> WasmThrow(s, "TypeError", N("type incompatibility when transforming from/to JS"))
       [] IsAbrupt(done) -> done
       [] type.results = <<>> -> Ok(done.s, <<>>)
       [] Len(type.results) = 1 -> IF IsAbrupt(one) THEN one ELSE Ok(one.s, <<Val(one)>>)
       [] IsAbrupt(method) -> method
       [] Val(method) = Undefined -> WasmThrow(method.s, "TypeError", N("multi-return value must be iterable"))
       [] IsAbrupt(iterator) -> iterator
       [] IsAbrupt(list) -> list
       [] Len(Val(list)) # Len(type.results) -> WasmThrow(list.s, "TypeError", N("multi-return length mismatch"))
       [] OTHER -> WasmFromScripts(list.s, Val(list), type.results, 1, <<>>)
\* The exception of what a host function threw: the state and the exception's address.
WasmThrown(s, completion) ==
  LET v == completion.value
      store == WasmWithScriptTag(WasmStoreOf(s))
      added == WasmAddException(store, store.scriptTag, <<WasmExternOf(s, v)>>)
  IN IF WebIs(s, v, "Exception") THEN [s |-> s, v |-> Slots(s, v).address] ELSE [s |-> WasmKeep(s, added), v |-> added.exceptions.size]

\* String builtins (§Builtins). Their types are <<parameters, results>>, where 1 stands for (ref null (array (mut i16))).
WasmBuiltinSets == {N("js/string"), N("js-string")}
WasmString == WasmRef(111, FALSE)
WasmBuiltinTypes ==
  [cast |-> <<<<WasmExternRef>>, WasmString>>, test |-> <<<<WasmExternRef>>, 127>>, fromCharCodeArray |-> <<<<1, 127, 127>>, WasmString>>, intoCharCodeArray |-> <<<<WasmExternRef, 1, 127>>, 127>>,
   fromCharCode |-> <<<<127>>, WasmString>>, fromCodePoint |-> <<<<127>>, WasmString>>, charCodeAt |-> <<<<WasmExternRef, 127>>, 127>>, codePointAt |-> <<<<WasmExternRef, 127>>, 127>>,
   length |-> <<<<WasmExternRef>>, 127>>, concat |-> <<<<WasmExternRef, WasmExternRef>>, WasmString>>, substring |-> <<<<WasmExternRef, 127, 127>>, WasmString>>,
   equals |-> <<<<WasmExternRef, WasmExternRef>>, 127>>, compare |-> <<<<WasmExternRef, WasmExternRef>>, 127>>]
WasmBuiltinNames ==
  (N("cast") :> "cast") @@ (N("test") :> "test") @@ (N("fromCharCodeArray") :> "fromCharCodeArray") @@ (N("intoCharCodeArray") :> "intoCharCodeArray") @@ (N("fromCharCode") :> "fromCharCode")
  @@ (N("fromCodePoint") :> "fromCodePoint") @@ (N("charCodeAt") :> "charCodeAt") @@ (N("codePointAt") :> "codePointAt") @@ (N("length") :> "length") @@ (N("concat") :> "concat")
  @@ (N("substring") :> "substring") @@ (N("equals") :> "equals") @@ (N("compare") :> "compare")
WasmBuiltinTrap(name, args) ==
  CASE name \in {"charCodeAt", "codePointAt", "intoCharCodeArray"} /\ ~(args[1].k = "host" /\ (IF args[1].k = "host" THEN IsString(args[1].a) ELSE FALSE)) -> N("illegal cast")
    [] name \in {"cast", "test", "length", "concat", "equals", "compare", "substring"} -> N("illegal cast")
    [] name = "fromCodePoint" -> N("Invalid code point")
    [] name \in {"charCodeAt", "codePointAt"} -> N("string offset out of bounds")
    [] OTHER -> WasmArrayOutside
\* The builtin that an import names, or "".
WasmBuiltinOf(builtins, import) ==
  IF import.name \in DOMAIN WasmBuiltinNames /\ (\E set \in Range(builtins) \cap WasmBuiltinSets : import.module = N("wasm:") \o set) THEN WasmBuiltinNames[import.name] ELSE ""
WasmBuiltinId(types, name) ==
  LET array == WasmAddGroup(types, <<[kind |-> "array", params |-> <<>>, results |-> <<>>, fields |-> <<<<119, TRUE>>>>, isFinal |-> TRUE, super |-> 0]>>)
      type == WasmBuiltinTypes[name]
  IN WasmFuncId(array.types, [i \in DOMAIN type[1] |-> IF type[1][i] = 1 THEN WasmTypeRef(array.base + 1, TRUE) ELSE type[1][i]] \o <<>>, <<type[2]>>)
WasmRunBuiltin(s, name, given, args) ==
  LET one == given[1]
      two == given[2]
      Unsigned(i) == IF args[i] < 0 THEN 2147483647 ELSE args[i]
      fail == ThrowValue(s, Undefined)
      Text(units) == Ok(s, <<WasmRefTo("host", Str(units))>>)
      units == one.value
      size == Len(units)
      store == WasmStoreOf(s)
      row(ref) == HeapGet(store.arrays, ref.a)
      isText == IsString(one)
      Point(at) == IF at + 1 < Len(units) /\ units[at + 1] \in 55296..56319 /\ (IF at + 1 < Len(units) THEN units[at + 2] \in 56320..57343 ELSE FALSE) THEN (units[at + 1] - 55296) * 1024 + units[at + 2] - 56320 + 65536 ELSE units[at + 1]
      point == args[1]
      IsTextOrNull(v) == v = Null \/ IsString(v)
      first == Unsigned(2)
      last == IF Unsigned(3) > size THEN size ELSE Unsigned(3)
  IN CASE name = "cast" -> IF isText THEN Ok(s, args) ELSE fail
       [] name = "test" -> Ok(s, <<WasmBool(isText)>>)
       [] name = "fromCharCodeArray" ->
            IF one = Null THEN fail ELSE IF Unsigned(2) > Unsigned(3) \/ Unsigned(3) > row(args[1]).block.size THEN fail ELSE Text(BlockBytes(row(args[1]).block, Unsigned(2), Unsigned(3) - Unsigned(2)))
       [] name = "intoCharCodeArray" ->
            IF two = Null \/ ~isText THEN fail
            ELSE IF Unsigned(3) > row(args[2]).block.size - size THEN fail
            ELSE Ok(WasmKeep(s, [store EXCEPT !.arrays = HeapSet(@, args[2].a, [row(args[2]) EXCEPT !.block = BlockStore(@, args[3], units)])]), <<size>>)
       [] name = "fromCharCode" -> Text(<<args[1] % 65536>>)
       [] name = "fromCodePoint" -> IF point < 0 \/ point > 1114111 THEN fail ELSE Text(CodePointsToUnits(<<point>>))
       [] name \in {"charCodeAt", "codePointAt"} -> IF ~isText THEN fail ELSE IF Unsigned(2) >= size THEN fail ELSE Ok(s, <<IF name = "charCodeAt" THEN units[args[2] + 1] ELSE Point(args[2])>>)
       [] name = "length" -> IF isText THEN Ok(s, <<size>>) ELSE fail
       [] name = "concat" -> IF isText /\ IsString(two) THEN Text(units \o two.value) ELSE fail
       [] name = "substring" -> IF ~isText THEN fail ELSE IF first > Unsigned(3) \/ first > size THEN Text(<<>>) ELSE Text(SubSeq(units, first + 1, last))
       [] name = "equals" -> IF IsTextOrNull(one) /\ IsTextOrNull(two) THEN Ok(s, <<WasmBool(one = two)>>) ELSE fail
       [] name = "compare" -> IF isText /\ IsString(two) THEN Ok(s, <<IF one = two THEN 0 ELSE IF LexLess(units, two.value) THEN 0 - 1 ELSE 1>>) ELSE fail

\* Compiles octets with a builtins option (a sequence of texts) and a strings option (a text or Null): a completion with a Module's slots.
WasmOptions(options) == [builtins |-> [i \in DOMAIN options["builtins"] |-> options["builtins"][i].value] \o <<>>, strings |-> options["importedStringConstants"]]
WasmImportFits(types, options, import) ==
  LET name == WasmBuiltinOf(options.builtins, import)
      type == WasmBuiltinId(types, name)
      isText == IF options.strings = Null THEN FALSE ELSE import.module = options.strings.value
  IN CASE isText -> IF import.kind # "global" THEN FALSE ELSE WasmFieldSub(types, <<WasmString, FALSE>>, <<import.type.value, import.type.isMutable>>)
       [] name # "" -> IF import.kind # "function" THEN FALSE ELSE WasmHeapSub(type.types, 128 + type.id, 128 + import.type)
       [] OTHER -> TRUE
WasmCompile(s, octets, options, where) ==
  LET checked == CspCompileWasm(s) IN
  IF checked.isBlocked THEN WasmThrow(checked.s, "CompileError", where \o N(": Wasm code generation disallowed by embedder")) ELSE WasmCompileAllowed(checked.s, octets, options, where)
WasmCompileAllowed(s, octets, options, where) ==
  LET store == WasmStoreOf(s)
      module == WasmRead(octets, store.types)
      isGood == /\ Cardinality(Range(options.builtins)) = Len(options.builtins)
                /\ \A i \in DOMAIN module.imports : WasmImportFits(module.types, options, module.imports[i])
  IN IF module.at = 0 THEN WasmThrow(s, "CompileError", where \o N(": ") \o module.fault)
     ELSE IF ~isGood THEN WasmThrow(s, "CompileError", where \o N(": an import doesn't match its builtin"))
     ELSE Ok(WasmKeep(s, [store EXCEPT !.types = module.types]), [module |-> [module EXCEPT !.types = WasmNoTypes, !.names = {}], builtins |-> options.builtins, strings |-> options.strings])
WebAssembly_validate(s, this, a) ==
  LET done == WasmCompileAllowed(s, WebSourceBytes(s, a[1]), WasmOptions(a[2]), <<>>) IN IF IsAbrupt(done) THEN Ok(s, False) ELSE Ok(done.s, True)
Module_new(s, this, a) ==
  LET done == WasmCompile(s, WebSourceBytes(s, a[1]), WasmOptions(a[2]), N("WebAssembly.Module()")) IN IF IsAbrupt(done) THEN done ELSE Ok(SetSlots(done.s, this, Val(done)), this)
WasmKindUnits(kind) == CASE kind = "function" -> N("function") [] kind = "table" -> N("table") [] kind = "memory" -> N("memory") [] kind = "global" -> N("global") [] kind = "tag" -> N("tag")
WasmListed(s, items, Pairs(_)) ==
  LET Add(acc, item) == LET made == Alloc(acc.s, WithDataProps(MakeObject(Intrinsic(acc.s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), Pairs(item))) IN [s |-> made.s, list |-> Append(acc.list, made.v)]
      done == WebFold(Add, [s |-> s, list |-> <<>>], items)
  IN CreateArrayFromList(done.s, done.list)
Module_exports(s, this, a) ==
  WasmListed(s, Slots(s, a[1]).module.exports, LAMBDA item : <<<<SV("kind"), Str(WasmKindUnits(item.kind))>>, <<SV("name"), Str(item.name)>>>>)
Module_imports(s, this, a) ==
  LET slots == Slots(s, a[1])
      IsShown(import) == WasmBuiltinOf(slots.builtins, import) = "" /\ (IF slots.strings = Null THEN TRUE ELSE import.module # slots.strings.value)
  IN WasmListed(s, SelectSeq(slots.module.imports, IsShown), LAMBDA item : <<<<SV("kind"), Str(WasmKindUnits(item.kind))>>, <<SV("module"), Str(item.module)>>, <<SV("name"), Str(item.name)>>>>)
Module_customSections(s, this, a) ==
  LET module == Slots(s, a[1]).module
      Add(acc, section) == LET made == StreamBufferOf(acc.s, SubSeq(module.bytes, section.from, section.to)) IN [s |-> made.s, list |-> Append(acc.list, made.v)]
      done == WebFold(Add, [s |-> s, list |-> <<>>], SelectSeq(module.customs, LAMBDA section : section.name = a[2].value))
  IN CreateArrayFromList(done.s, done.list)

\* Reads the imports: a completion with their addresses. The fault of the i-th import has its place and names, as V8's does.
WasmImportFault(where, import, i, text) == where \o N(": Import #") \o IntUnits(i - 1) \o N(" \"") \o import.module \o N("\"") \o (IF text[1] = 58 THEN <<>> ELSE N(" \"") \o import.name \o N("\"")) \o (IF text[1] = 58 THEN text ELSE N(": ") \o text)
WasmImported(s, from, where, import, i) ==
  LET holder == Get(s, from, Str(import.module)) IN
  IF "module" \in DOMAIN from THEN WasmResolved(s, from.module, where, import, i)
  ELSE IF IsAbrupt(holder) THEN holder
  ELSE IF ~IsObject(Val(holder)) THEN WasmThrow(holder.s, "TypeError", WasmImportFault(where, import, i, N(": module is not an object or function")))
  ELSE Get(holder.s, Val(holder), Str(import.name))
WasmReadImports(s, slots, from, where, i, list, count) ==
  LET module == slots.module
      import == module.imports[i]
      builtin == WasmBuiltinOf(slots.builtins, import)
      isText == IF slots.strings = Null THEN FALSE ELSE import.module = slots.strings.value
      got == IF isText THEN Ok(s, Str(import.name)) ELSE WasmImported(s, from, where, import, i)
      v == Val(got)
      store == WasmStoreOf(IF builtin = "" THEN got.s ELSE s)
      type == import.type
      made == WasmBuiltinId(store.types, builtin)
      Row(kind, id, f, name) == [kind |-> kind, type |-> id, instance |-> 1, code |-> Empty, f |-> f, index |-> count, name |-> name]
      Next(state, address) == WasmReadImports(state, slots, from, where, i + 1, Append(list, address), IF import.kind = "function" THEN count + 1 ELSE count)
      Add(kept, kind, row) == LET added == WasmAdd(kept, kind, row) IN Next(WasmKeep(got.s, added), added[kind].size)
      Fail(text) == WasmThrow(got.s, "LinkError", WasmImportFault(where, import, i, text))
      converted == WasmFromScript(got.s, v, type.value)
      isPlain == CASE type.value = 126 -> v.type = "bigint" [] type.value \in {127, 125, 124} -> IsNumber(v) [] type.value = 123 -> FALSE [] OTHER -> TRUE
      cell == [type |-> [value |-> type.value, isMutable |-> FALSE], value |-> Val(converted)]
  IN CASE i > Len(module.imports) -> Ok(s, list)
       [] builtin # "" -> LET added == WasmAdd([store EXCEPT !.types = made.types], "funcs", Row("builtin", made.id, Empty, builtin)) IN Next(WasmKeep(s, added), added.funcs.size)
       [] IsAbrupt(got) -> got
       [] import.kind = "function" ->
            IF ~IsCallable(got.s, v) THEN Fail(N("function import requires a callable"))
            ELSE IF WasmIsFunction(got.s, v) THEN Next(got.s, O(got.s, v).slots.data)
            ELSE Add(store, "funcs", Row("host", type, v, ""))
       [] import.kind = "global" ->
            IF WebIs(got.s, v, "Global") THEN Next(got.s, Slots(got.s, v).address)
            ELSE IF ~isPlain THEN Fail(N("global import must be a number, valid Wasm reference, or WebAssembly.Global object"))
            ELSE IF IsAbrupt(converted) THEN IF converted.c.type = "throw" THEN Fail(N("type incompatibility when transforming from/to JS")) ELSE converted
            ELSE Add(WasmStoreOf(converted.s), "globals", cell)
       [] import.kind = "memory" -> IF WebIs(got.s, v, "Memory") THEN Next(got.s, Slots(got.s, v).address) ELSE Fail(N("memory import must be a WebAssembly.Memory object"))
       [] import.kind = "table" -> IF WebIs(got.s, v, "Table") THEN Next(got.s, Slots(got.s, v).address) ELSE Fail(N("table import requires a WebAssembly.Table"))
       [] import.kind = "tag" -> IF WebIs(got.s, v, "Tag") THEN Next(got.s, Slots(got.s, v).address) ELSE Fail(N("tag import requires a WebAssembly.Tag"))
WasmHasImport(store, import, address) ==
  LET kind == import.kind
      row == HeapGet(store[WasmLists[kind]], address)
  IN WasmExternSub(store.types, kind, IF kind = "tag" THEN row ELSE row.type, import.type)

\* Instantiates the core of a module (WebAssembly 3.0 §4.7.3) in a machine whose here grows to the new instance.
WasmGrowHere(m, kind, row) == [m EXCEPT !.w[kind] = HeapAppend(@, row), !.here[kind] = Append(@, m.w[kind].size + 1)]
WasmAddMemory(m, type) ==
  LET address == m.w.memories.size + 1
      size == WasmSmall(type.min) * 65536
      block == ZeroBlock(size)
      buffer == WasmBuffer(m.s, address, block, Empty, type.isShared)
      added == WasmGrowHere([m EXCEPT !.s = buffer.s], "memories", [type |-> type, buffer |-> buffer.v])
  IN IF m.state # "run" THEN m
     ELSE IF BNCompare(type.min, BNFromInt(WasmHostPages)) > 0 THEN [m EXCEPT !.state = "memory"]
     ELSE [added EXCEPT !.blocks = (address :> block) @@ @]
\* A constant's value is on the stack of the machine that worked it out, whose here is the instance as it is so far.
WasmWorkedOut(m, code) == IF m.state # "run" THEN m ELSE LET done == WasmEvaluate(m, m.here, code) IN IF done.state = "done" THEN [done EXCEPT !.state = "run", !.here = m.here] ELSE done
WasmAddGlobal(m, type, code) == LET done == WasmWorkedOut(m, code) IN IF done.state # "run" THEN done ELSE WasmGrowHere(done, "globals", [type |-> type, value |-> done.stack[1]])
WasmAddTable(m, type, code) ==
  LET done == IF code = Empty THEN m ELSE WasmWorkedOut(m, code)
      value == IF code = Empty THEN WasmNull ELSE done.stack[1]
  IN IF done.state # "run" THEN done
     ELSE WasmGrowHere(done, "tables", [type |-> [is64 |-> type.is64, min |-> type.min, max |-> type.max, element |-> type.element], block |-> WasmFilled(value, BNToInt(type.min))])
WasmItemsFrom(m, codes, i, list) ==
  IF m.state # "run" \/ i > Len(codes) THEN [m |-> m, list |-> list]
  ELSE LET done == WasmWorkedOut(m, codes[i]) IN WasmItemsFrom(done, codes, i + 1, IF done.state = "run" THEN Append(list, done.stack[1]) ELSE list)
WasmAddElement(m, element) ==
  LET made == WasmItemsFrom(m, element.items, 1, <<>>)
      items == [i \in DOMAIN element.items |-> WasmRefTo("func", m.here.funcs[element.items[i]])] \o <<>>
  IN IF element.hasCodes THEN WasmGrowHere(made.m, "elements", made.list) ELSE WasmGrowHere(m, "elements", items)
\* Puts an active segment in its place and drops it, as a declared one is dropped.
WasmPlaceElement(m, element, i) ==
  LET done == WasmWorkedOut(m, element.place)
      address == m.here.tables[element.table]
      row == HeapGet(done.w.tables, address)
      items == HeapGet(done.w.elements, m.here.elements[i])
      at == WasmIndexOf(done.stack[1], row.type.is64)
      dropped == [done EXCEPT !.w.elements = HeapSet(@, m.here.elements[i], <<>>)]
  IN IF m.state # "run" \/ element.mode = "passive" THEN m
     ELSE IF element.mode = "declared" THEN [m EXCEPT !.w.elements = HeapSet(@, m.here.elements[i], <<>>)]
     ELSE IF done.state # "run" THEN done
     ELSE IF ~WasmIsWithin(at, Len(items), row.block.size) THEN WasmTrap(done, WasmTableOutside)
     ELSE [dropped EXCEPT !.w.tables = HeapSet(@, address, [row EXCEPT !.block = BlockStore(@, at, items)])]
WasmPlaceData(m, data, i) ==
  LET done == WasmWorkedOut(m, data.place)
      address == m.here.memories[data.memory]
      octets == HeapGet(done.w.datas, m.here.datas[i])
      loaded == WasmLoad(done, address)
      at == WasmIndexOf(done.stack[1], HeapGet(done.w.memories, address).type.is64)
  IN IF m.state # "run" \/ ~data.isActive THEN m
     ELSE IF done.state # "run" THEN done
     ELSE IF ~WasmIsWithin(at, Len(octets), loaded.blocks[address].size) THEN WasmTrap(done, N("data segment is out of bounds"))
     ELSE [loaded EXCEPT !.blocks[address] = BlockStore(@, at, octets), !.w.datas = HeapSet(@, m.here.datas[i], <<>>)]
WasmBuild(s, module, addresses) ==
  LET store == WasmStoreOf(s)
      instance == store.instances.size + 1
      kept == Len(SelectSeq(module.imports, LAMBDA import : import.kind = "global"))
      Imported(kind) == LET places == SelectSeq([i \in DOMAIN module.imports |-> i] \o <<>>, LAMBDA i : module.imports[i].kind = kind) IN [i \in DOMAIN places |-> addresses[places[i]]] \o <<>>
      Own(kind, list) == SubSeq(list, Len(Imported(kind)) + 1, Len(list))
      start == [WasmMachine(s) EXCEPT !.here = [WasmNowhere EXCEPT !.funcs = Imported("function"), !.tables = Imported("table"), !.memories = Imported("memory"), !.globals = Imported("global"), !.tags = Imported("tag")],
                                      !.w.instances = HeapAppend(@, WasmNowhere)]
      m1 == WebFold(LAMBDA m, code : WasmGrowHere(m, "funcs", [kind |-> "wasm", type |-> code.id, instance |-> instance, code |-> code, f |-> Empty, index |-> 0, name |-> ""]), start, module.codes)
      m2 == WebFold(LAMBDA m, id : WasmGrowHere(m, "tags", id), m1, Own("tag", module.tags))
      m3 == WebFold(WasmAddMemory, m2, Own("memory", module.memories))
      globals == Own("global", module.globals)
      m4 == WebFold(LAMBDA m, i : WasmAddGlobal(m, globals[i], module.globalStarts[i]), m3, [i \in DOMAIN globals |-> i] \o <<>>)
      tables == Own("table", module.tables)
      m5 == WebFold(LAMBDA m, i : WasmAddTable(m, tables[i], module.tableStarts[i]), m4, [i \in DOMAIN tables |-> i] \o <<>>)
      m6 == WebFold(WasmAddElement, m5, module.elements)
      m7 == WebFold(LAMBDA m, data : WasmGrowHere(m, "datas", SubSeq(module.bytes, data.from, data.to)), m6, module.datas)
      m8 == [m7 EXCEPT !.w.instances = HeapSet(@, instance, m7.here)]
      m9 == WebFold(LAMBDA m, i : WasmPlaceElement(m, module.elements[i], i), m8, [i \in DOMAIN module.elements |-> i] \o <<>>)
      m10 == WebFold(LAMBDA m, i : WasmPlaceData(m, module.datas[i], i), m9, [i \in DOMAIN module.datas |-> i] \o <<>>)
  IN [m |-> IF m10.state # "run" THEN m10 ELSE IF module.start = 0 THEN [m10 EXCEPT !.state = "done"] ELSE WasmInvoke(m10, m7.here.funcs[module.start], <<>>), here |-> m7.here]
\* A completion with an Instance's exports.
WasmInstantiate(s, slots, addresses, where) ==
  LET module == slots.module
      store == WasmStoreOf(s)
      wrong == SelectSeq([i \in DOMAIN module.imports |-> i] \o <<>>, LAMBDA i : ~WasmHasImport(store, module.imports[i], addresses[i]))
      Reason(kind) == CASE kind = "function" -> N("imported function does not match the expected type") [] kind = "tag" -> N("imported tag does not match the expected type")
                        [] kind = "global" -> N("imported global does not match the expected type") [] kind = "table" -> N("imported table does not match the expected type")
                        [] kind = "memory" -> N("imported memory does not match the expected type")
      built == WasmBuild(s, module, addresses)
      done == WasmOutcome(built.m)
      Add(acc, item) == LET made == WasmObject(acc.s, item.kind, built.here[WasmLists[item.kind]][item.index]) IN [s |-> made.s, list |-> Append(acc.list, <<Str(item.name), made.v>>)]
      listed == WebFold(Add, [s |-> done.s, list |-> <<>>], module.exports)
      exports == Alloc(listed.s, WithDataProps(MakeObject(Null, "ordinary", [none |-> TRUE]), listed.list))
  IN IF wrong # <<>> THEN WasmThrow(s, "LinkError", WasmImportFault(where, module.imports[wrong[1]], wrong[1], Reason(module.imports[wrong[1]].kind)))
     ELSE IF built.m.state = "memory" THEN WasmThrow(s, "RangeError", where \o N(": Out of memory: Cannot allocate Wasm memory for new instance"))
     ELSE IF IsAbrupt(done) THEN done
     ELSE Ok(SetIntegrityLevel(exports.s, exports.v, "frozen").s, exports.v)
WasmLink(s, slots, from, where) ==
  IF slots.module.imports # <<>> /\ from = Absent THEN WasmThrow(s, "TypeError", where \o N(": Imports argument must be present and must be an object"))
  ELSE WasmReadImports(s, slots, from, where, 1, <<>>, 0)
WebSlots_Instance == {"exports"}
Instance_new(s, this, a) ==
  LET slots == Slots(s, a[1])
      where == N("WebAssembly.Instance()")
      linked == WasmLink(s, slots, a[2], where)
      made == WasmInstantiate(linked.s, slots, Val(linked), where)
  IN IF IsAbrupt(linked) THEN linked ELSE IF IsAbrupt(made) THEN made ELSE Ok(SetSlots(made.s, this, [exports |-> Val(made)]), this)

\* The asynchronous methods, whose work is a task.
WasmCompileLater(s, octets, options, where) ==
  LET promise == StreamNewPromise(s) IN
  [s |-> WebAddTimer(promise.s, NumFromInt(0), [kind |-> "wasm", step |-> "compile", octets |-> octets, options |-> options, where |-> where, promise |-> promise.v]).s, v |-> promise.v]
WasmInstantiateLater(s, object, from) ==
  LET slots == Slots(s, object)
      where == N("WebAssembly.instantiate()")
      linked == WasmLink(s, slots, from, where)
      promise == StreamNewPromise(linked.s)
      rejected == StreamRejected(linked.s, linked.c.value)
  IN IF ~IsAbrupt(linked)
     THEN [s |-> WebAddTimer(promise.s, NumFromInt(0), [kind |-> "wasm", step |-> "instantiate", slots |-> slots, addresses |-> Val(linked), where |-> where, promise |-> promise.v]).s, v |-> promise.v]
     ELSE rejected
WasmRunTask(s, task) ==
  LET compiled == WasmCompile(s, task.octets, task.options, task.where)
      module == WebAlloc(compiled.s, "Module", Val(compiled))
      made == WasmInstantiate(s, task.slots, task.addresses, task.where)
      instance == WebAlloc(made.s, "Instance", [exports |-> Val(made)])
      r == IF task.step = "compile" THEN compiled ELSE made
      object == IF task.step = "compile" THEN module ELSE instance
  IN IF IsAbrupt(r) THEN IF r.c.type = "throw" THEN StreamReject(r.s, task.promise, r.c.value) ELSE r.s ELSE StreamResolve(object.s, task.promise, object.v)
\* Instantiates the module that a promise gets, as a promise of both.
WasmInstantiateWhen(s, compiled, from) ==
  LET promise == StreamNewPromise(s) IN Ok(StreamUpon(promise.s, compiled, "wasmModule", "wasmFail", [promise |-> promise.v, imports |-> from]), promise.v)
WasmWhenStep(s, m, data, v) ==
  LET later == WasmInstantiateLater(s, v, data.imports)
      both == Alloc(s, WithDataProps(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), <<<<SV("module"), data.module>>, <<SV("instance"), v>>>>))
  IN CASE m = "wasmModule" -> Ok(StreamUpon(later.s, later.v, "wasmInstance", "wasmFail", [promise |-> data.promise, module |-> v]), Undefined)
       [] m = "wasmInstance" -> Ok(StreamResolve(both.s, data.promise, both.v), Undefined)
       [] m = "wasmFail" -> Ok(StreamReject(s, data.promise, v), Undefined)
       [] m = "wasmDone" -> Ok(StreamResolve(s, data.promise, v), Undefined)
       [] m = "wasmBytes" -> LET compiled == WasmCompileLater(s, WebSourceBytes(s, v), data.options, data.where) IN Ok(StreamUpon(compiled.s, compiled.v, "wasmDone", "wasmFail", data), Undefined)
       [] m = "wasmResponse" ->
            LET mime == FetchGet(FetchList(s, Slots(s, v).headers), N("content-type"))
                body == Body_arrayBuffer(s, v, <<>>)
                error == ThrowTypeError(s)
                isResponse == WebIs(s, v, "Response")
                isRight == IF ~isResponse THEN FALSE ELSE IF mime = Absent THEN FALSE ELSE WebLower(WebStrip(mime)) = N("application/wasm") /\ Slots(s, v).kind.value \in {N("basic"), N("cors"), N("default")} /\ Slots(s, v).status \in 200..299
            IN Ok(IF isRight THEN StreamUpon(body.s, Val(body), "wasmBytes", "wasmFail", data) ELSE StreamReject(error.s, data.promise, error.c.value), Undefined)
WebAssembly_compile(s, this, a) == LET later == WasmCompileLater(s, WebSourceBytes(s, a[1]), WasmOptions(a[2]), N("WebAssembly.compile()")) IN Ok(later.s, later.v)
WebAssembly_instantiate(s, this, a) ==
  LET later == WasmInstantiateLater(s, a[1], a[2])
      compiled == WasmCompileLater(s, WebSourceBytes(s, a[1]), WasmOptions(a[3]), N("WebAssembly.instantiate()"))
  IN IF WebIs(s, a[1], "Module") THEN Ok(later.s, later.v) ELSE WasmInstantiateWhen(compiled.s, compiled.v, a[2])
\* The streaming methods (WebAssembly Web API §2).
WasmStream(s, source, options, where) ==
  LET promise == StreamNewPromise(s) IN [s |-> StreamUpon(promise.s, source, "wasmResponse", "wasmFail", [promise |-> promise.v, options |-> WasmOptions(options), where |-> where]), v |-> promise.v]
WebAssembly_compileStreaming(s, this, a) == LET compiled == WasmStream(s, a[1], a[2], N("WebAssembly.compileStreaming()")) IN Ok(compiled.s, compiled.v)
WebAssembly_instantiateStreaming(s, this, a) == LET compiled == WasmStream(s, a[1], a[3], N("WebAssembly.instantiateStreaming()")) IN WasmInstantiateWhen(compiled.s, compiled.v, a[2])
WebAssembly_get_JSTag(s, this) ==
  LET store == WasmWithScriptTag(WasmStoreOf(s))
      tag == WasmObject(WasmKeep(s, store), "tag", store.scriptTag)
  IN Ok(tag.s, tag.v)

\* The type of a descriptor's name.
WasmTypeNamed(units) ==
  CASE units = N("i32") -> 127 [] units = N("i64") -> 126 [] units = N("f32") -> 125 [] units = N("f64") -> 124 [] units = N("v128") -> 123 [] units = N("anyfunc") -> WasmFuncRef [] units = N("externref") -> WasmExternRef
WasmDescribed(s, descriptor) ==
  LET is64 == IF "address" \in DOMAIN descriptor THEN descriptor["address"].value = N("i64") ELSE FALSE
      least == WasmAddressOf(s, descriptor["initial"], is64)
      most == IF "maximum" \in DOMAIN descriptor THEN WasmAddressOf(least.s, descriptor["maximum"], is64) ELSE Ok(least.s, Empty)
  IN IF IsAbrupt(least) THEN least ELSE IF IsAbrupt(most) THEN most ELSE Ok(most.s, [is64 |-> is64, min |-> Val(least), max |-> Val(most), isShared |-> WebFieldOr(descriptor, "shared", False) = True])
WasmIsLimits(type, most) ==
  BNCompare(type.min, most) <= 0 /\ (IF type.max = Empty THEN TRUE ELSE BNCompare(type.max, most) <= 0 /\ BNCompare(type.min, type.max) <= 0)
Memory_new(s, this, a) ==
  LET read == WasmDescribed(s, a[1])
      type == Val(read)
      made == WasmAddMemory(WasmMachine(read.s), type)
      address == made.w.memories.size
  IN IF IsAbrupt(read) THEN read
     ELSE IF ~WasmIsLimits(type, IF type.is64 THEN WasmMostPages64 ELSE WasmMostPages32) THEN WasmThrow(read.s, "RangeError", N("WebAssembly.Memory(): invalid limits"))
     ELSE IF type.isShared /\ type.max = Empty THEN WasmThrow(read.s, "TypeError", N("WebAssembly.Memory(): If shared is true, maximum property should be specified."))
     ELSE IF made.state # "run" THEN WasmThrow(read.s, "RangeError", N("WebAssembly.Memory(): could not allocate memory"))
     ELSE Ok(WasmRemember(SetSlots(WasmFlush(made), this, [address |-> address]), "memory", address, this), this)
WasmMemoryRow(s, this) == HeapGet(WasmStoreOf(s).memories, Slots(s, this).address)
Memory_get_buffer(s, this) == Ok(s, WasmMemoryRow(s, this).buffer)
Memory_grow(s, this, a) ==
  LET address == Slots(s, this).address
      is64 == WasmMemoryRow(s, this).type.is64
      delta == WasmAddressOf(s, a[1], is64)
      m == WasmLoad(WasmMachine(delta.s), address)
      done == WasmGrow(m, address, WasmSmall(Val(delta)))
  IN IF IsAbrupt(delta) THEN delta
     ELSE IF ~done.isGrown THEN WasmThrow(delta.s, "RangeError", N("WebAssembly.Memory.grow(): Unable to grow instance memory"))
     ELSE Ok(WasmFlush(done.m), WasmAddressValue(m.blocks[address].size \div 65536, is64))
\* Gives a memory a buffer of the other kind in place of the one that it has.
WasmChangeBuffer(s, this, max) ==
  LET address == Slots(s, this).address
      row == WasmMemoryRow(s, this)
      made == WasmBuffer(WasmLeaveBuffer(s, row.buffer), address, BufferBlock(s, row.buffer), max, row.type.isShared)
      store == WasmStoreOf(s)
  IN Ok(WasmKeep(made.s, [store EXCEPT !.memories = HeapSet(@, address, [row EXCEPT !.buffer = made.v])]), made.v)
Memory_toFixedLengthBuffer(s, this, a) == LET buffer == WasmMemoryRow(s, this).buffer IN IF O(s, buffer).slots.max = Empty THEN Ok(s, buffer) ELSE WasmChangeBuffer(s, this, Empty)
Memory_toResizableBuffer(s, this, a) ==
  LET row == WasmMemoryRow(s, this)
      most == IF BNCompare(row.type.max, BNPow2(37)) >= 0 THEN BNSub(BNPow2(37), <<1>>) ELSE row.type.max
  IN IF row.type.max = Empty THEN WasmThrow(s, "TypeError", N("WebAssembly.Memory.toResizableBuffer(): Memory must have a maximum"))
     ELSE IF O(s, row.buffer).slots.max # Empty THEN Ok(s, row.buffer)
     ELSE WasmChangeBuffer(s, this, NumFromBigNat(FALSE, BNShiftLeft(most, 16), 0))
\* HostResizeArrayBuffer for a buffer of a memory.
WasmResize(s, buffer, size) ==
  LET address == O(s, buffer).slots.memory
      m == WasmLoad(WasmMachine(s), address)
      more == size - m.blocks[address].size
      done == WasmGrow(m, address, more \div 65536)
  IN IF "memory" \notin DOMAIN O(s, buffer).slots THEN Ok(s, Empty)
     ELSE IF more < 0 \/ more % 65536 # 0 THEN ThrowError(s, "RangeError")
     ELSE IF ~done.isGrown THEN ThrowError(s, "RangeError")
     ELSE Ok(WasmFlush(done.m), Undefined)

WasmTableRow(s, this) == HeapGet(WasmStoreOf(s).tables, Slots(s, this).address)
Table_new(s, this, a) ==
  LET element == WasmTypeNamed(a[1]["element"].value)
      read == WasmDescribed(s, a[1])
      type == Val(read)
      value == WasmFromOptional(read.s, a[2], element)
      store == WasmAdd(WasmStoreOf(value.s), "tables", [type |-> [is64 |-> type.is64, min |-> type.min, max |-> type.max, element |-> element], block |-> WasmFilled(Val(value), WasmSmall(type.min))])
  IN IF IsAbrupt(read) THEN read
     ELSE IF ~WasmIsLimits(type, IF type.is64 THEN WasmMostEntries64 ELSE WasmMostEntries32) THEN WasmThrow(read.s, "RangeError", N("WebAssembly.Table(): invalid limits"))
     ELSE IF IsAbrupt(value) THEN value
     ELSE IF BNCompare(type.min, BNFromInt(WasmMostRows)) > 0 THEN WasmThrow(value.s, "RangeError", N("WebAssembly.Table(): could not allocate table"))
     ELSE Ok(WasmRemember(SetSlots(WasmKeep(value.s, store), this, [address |-> store.tables.size]), "table", store.tables.size, this), this)
Table_get_length(s, this) == LET row == WasmTableRow(s, this) IN Ok(s, WasmAddressValue(row.block.size, row.type.is64))
WasmTableValue(s, v, type) == IF v = Absent /\ ~WasmHasDefault(type) THEN WasmThrow(s, "TypeError", N("Argument 1 must be specified for non-nullable element type")) ELSE WasmFromOptional(s, v, type)
Table_grow(s, this, a) ==
  LET row == WasmTableRow(s, this)
      delta == WasmAddressOf(s, a[1], row.type.is64)
      value == WasmTableValue(delta.s, a[2], row.type.element)
      grown == WasmGrowTable(WasmStoreOf(value.s), Slots(s, this).address, WasmSmall(Val(delta)), Val(value))
  IN IF IsAbrupt(delta) THEN delta
     ELSE IF IsAbrupt(value) THEN value
     ELSE IF grown = Empty THEN WasmThrow(value.s, "RangeError", N("WebAssembly.Table.grow(): failed to grow table"))
     ELSE Ok(WasmKeep(value.s, grown), WasmAddressValue(row.block.size, row.type.is64))
Table_get(s, this, a) ==
  LET row == WasmTableRow(s, this)
      index == WasmAddressOf(s, a[1], row.type.is64)
      at == WasmSmall(Val(index))
      now == WasmTableRow(index.s, this)
      made == WasmToScript(index.s, BlockBytes(now.block, at, 1)[1], row.type.element)
  IN IF WasmIsRefused(row.type.element) THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(index) THEN index
     ELSE IF at < 0 \/ at >= now.block.size THEN WasmThrow(index.s, "RangeError", N("WebAssembly.Table.get(): invalid address in table"))
     ELSE Ok(made.s, made.v)
Table_set(s, this, a) ==
  LET address == Slots(s, this).address
      row == WasmTableRow(s, this)
      index == WasmAddressOf(s, a[1], row.type.is64)
      value == WasmTableValue(index.s, a[2], row.type.element)
      at == WasmSmall(Val(index))
      store == WasmStoreOf(value.s)
      now == HeapGet(store.tables, address)
  IN IF WasmIsRefused(row.type.element) THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(index) THEN index
     ELSE IF IsAbrupt(value) THEN value
     ELSE IF at < 0 \/ at >= now.block.size THEN WasmThrow(value.s, "RangeError", N("WebAssembly.Table.set(): invalid address in table"))
     ELSE Ok(WasmKeep(value.s, [store EXCEPT !.tables = HeapSet(@, address, [now EXCEPT !.block = BlockStore(@, at, <<Val(value)>>)])]), Undefined)

Global_new(s, this, a) ==
  LET type == WasmTypeNamed(a[1]["value"].value)
      value == WasmFromOptional(s, a[2], type)
      store == WasmAdd(WasmStoreOf(value.s), "globals", [type |-> [value |-> type, isMutable |-> a[1]["mutable"] = True], value |-> Val(value)])
  IN IF type = 123 THEN WasmThrow(s, "TypeError", N("WebAssembly.Global(): a v128 can't be read or set"))
     ELSE IF IsAbrupt(value) THEN value
     ELSE Ok(WasmRemember(SetSlots(WasmKeep(value.s, store), this, [address |-> store.globals.size]), "global", store.globals.size, this), this)
Global_get_value(s, this) ==
  LET row == HeapGet(WasmStoreOf(s).globals, Slots(s, this).address)
      made == WasmToScript(s, row.value, row.type.value)
  IN IF WasmIsRefused(row.type.value) THEN ThrowTypeError(s) ELSE Ok(made.s, made.v)
Global_valueOf(s, this, a) == Global_get_value(s, this)
Global_set_value(s, this, v) ==
  LET address == Slots(s, this).address
      row == HeapGet(WasmStoreOf(s).globals, address)
      value == WasmFromScript(s, v, row.type.value)
      store == WasmStoreOf(value.s)
      changed == [store EXCEPT !.globals = HeapSet(@, address, [row EXCEPT !.value = Val(value)])]
  IN IF WasmIsRefused(row.type.value) THEN ThrowTypeError(s)
     ELSE IF ~row.type.isMutable THEN WasmThrow(s, "TypeError", N("set WebAssembly.Global.value: Can't set the value of an immutable global."))
     ELSE IF IsAbrupt(value) THEN value
     ELSE Ok(WasmKeep(WasmBind(value.s, changed), changed), Undefined)

Tag_new(s, this, a) ==
  LET types == a[1]["parameters"]
      store == WasmAddTag(WasmStoreOf(s), [i \in DOMAIN types |-> WasmTypeNamed(types[i].value)] \o <<>>)
  IN Ok(WasmRemember(SetSlots(WasmKeep(s, store), this, [address |-> store.tags.size]), "tag", store.tags.size, this), this)
WasmTagTypes(s, address) == LET store == WasmStoreOf(s) IN store.types.rows[HeapGet(store.tags, address)].params
Exception_new(s, this, a) ==
  LET tag == Slots(s, a[1]).address
      types == WasmTagTypes(s, tag)
      values == WasmFromScripts(s, a[2], types, 1, <<>>)
      store == WasmAddException(WasmStoreOf(values.s), tag, Val(values))
  IN IF tag = WasmStoreOf(s).scriptTag \/ Len(types) # Len(a[2]) THEN ThrowTypeError(s)
     ELSE IF \E x \in Range(types) : WasmIsRefused(x) THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(values) THEN values
     ELSE Ok(WasmRemember(SetSlots(WasmKeep(values.s, store), this, [address |-> store.exceptions.size]), "exception", store.exceptions.size, this), this)
WasmExceptionRow(s, this) == HeapGet(WasmStoreOf(s).exceptions, Slots(s, this).address)
Exception_is(s, this, a) == Ok(s, Bool(WasmExceptionRow(s, this).tag = Slots(s, a[1]).address))
Exception_getArg(s, this, a) ==
  LET row == WasmExceptionRow(s, this)
      types == WasmTagTypes(s, row.tag)
      at == IF a[2].value.k = "int" THEN a[2].value.i + 1 ELSE Len(types) + 1
      made == WasmToScript(s, row.values[at], types[at])
  IN IF row.tag # Slots(s, a[1]).address THEN ThrowTypeError(s)
     ELSE IF at > Len(types) THEN ThrowError(s, "RangeError")
     ELSE IF WasmIsRefused(types[at]) THEN ThrowTypeError(s)
     ELSE Ok(made.s, made.v)
Exception_get_stack(s, this) == Ok(s, Undefined)

\* Integration with ECMAScript modules (WebAssembly JavaScript Interface: ESM Integration). The store's modules holds the exports of each
\* module record that has run, and its bound the bindings that show a mutable global, as [address, env, name].
WasmRequest(import) == [specifier |-> import.module, attributes |-> NoAttributes]
WasmExternal(slots) == SelectSeq(slots.module.imports, LAMBDA import : WasmBuiltinOf(slots.builtins, import) = "" /\ import.module # slots.strings.value)
\* Parses a WebAssembly module as a module script, as [s, entry].
WasmModule(s, octets, host, ready) ==
  LET compiled == WasmCompileAllowed(s, octets, [builtins |-> <<N("js-string"), N("js/string")>>, strings |-> SV("wasm:js/string-constants")], N("WebAssembly.compile()"))
      external == WasmExternal(Val(compiled))
      exports == Val(compiled).module.exports
      IsKept(units) == FetchFind(units, N("wasm-js:"), 1) = 1
      IsReserved(units) == IsKept(units) \/ FetchFind(units, N("wasm:"), 1) = 1
      isWrong == (\E i \in DOMAIN external : IsKept(external[i].module) \/ IsReserved(external[i].name)) \/ \E i \in DOMAIN exports : IsReserved(exports[i].name)
      checked == IF IsAbrupt(compiled) THEN compiled ELSE IF isWrong THEN WasmThrow(compiled.s, "LinkError", N("WebAssembly.compile(): a name is reserved")) ELSE compiled
      object == WebAlloc(checked.s, "Module", Val(compiled))
      requests == Dedupe([i \in DOMAIN external |-> WasmRequest(external[i])] \o <<>>)
      record == ModuleRecord("host", None, Undefined, requests, [i \in DOMAIN requests |-> [request |-> requests[i], phase |-> "evaluation"]] \o <<>>, FALSE, <<>>,
                             [i \in DOMAIN exports |-> [exportName |-> exports[i].name, localName |-> exports[i].name]] \o <<>>, <<>>, <<>>)
      made == ScriptAdd(object.s, [record EXCEPT !.moduleSource = object.v], host, ready)
  IN IF IsAbrupt(checked) THEN [s |-> checked.s, entry |-> [m |-> 0, error |-> checked.c.value, ready |-> ready]] ELSE [s |-> made.s, entry |-> [m |-> Val(made), error |-> Empty, ready |-> ready]]
WasmResolve(s, m, import) == ResolveExport(s, ModuleAt(s, m).loaded[WasmRequest(import)], import.name, {}).result
WasmLinkModule(s, m) ==
  LET rec == ModuleAt(s, m)
      env == NewModuleEnvironment(s, s.globalEnv, m)
      Add(t, export) == CreateImmutableBinding(t, env.e, export.localName, TRUE).s
      external == WasmExternal(Slots(s, rec.moduleSource))
  IN IF \E i \in DOMAIN external : WasmResolve(s, m, external[i]).kind # "binding" THEN ThrowError(s, "SyntaxError")
     ELSE Ok(WebFold(Add, SetModule(env.s, m, [env |-> env.e]), rec.localExports), Empty)
\* What a module record gives an import.
WasmResolved(s, m, where, import, i) ==
  LET binding == WasmResolve(s, m, import)
      modules == WasmStoreOf(s).modules
      target == ModuleAt(s, binding.module)
  IN CASE binding.namespace -> GetModuleNamespace(s, binding.module, FALSE)
       [] binding.source -> GetModuleSource(s, binding.module)
       [] target.kind # "host" -> GetBindingValue(s, target.env, binding.name, TRUE)
       [] binding.module \notin DOMAIN modules -> WasmThrow(s, "LinkError", WasmImportFault(where, import, i, N("the module of the import hasn't run")))
       [] OTHER -> Get(s, modules[binding.module], Str(binding.name))
WasmRunModule(s, m) ==
  LET rec == ModuleAt(s, m)
      slots == Slots(s, rec.moduleSource)
      where == N("WebAssembly.Instance()")
      linked == WasmReadImports(s, slots, [module |-> m], where, 1, <<>>, 0)
      made == WasmInstantiate(linked.s, slots, Val(linked), where)
      store == WasmStoreOf(made.s)
      Add(t, export) ==
        LET v == Val(Get(t, Val(made), Str(export.localName)))
            address == Slots(t, v).address
            row == HeapGet(WasmStoreOf(t).globals, address)
            shown == WasmToScript(t, row.value, row.type.value)
            Bind(state, value) == InitializeBinding(state, rec.env, export.localName, value).s
            bound == [address |-> address, env |-> rec.env, name |-> export.localName]
        IN IF ~WebIs(t, v, "Global") THEN Bind(t, v) ELSE IF WasmIsRefused(row.type.value) THEN t
           ELSE IF row.type.isMutable THEN WasmKeep(Bind(shown.s, shown.v), [WasmStoreOf(shown.s) EXCEPT !.bound = Append(@, bound)]) ELSE Bind(shown.s, shown.v)
  IN IF IsAbrupt(linked) THEN linked ELSE IF IsAbrupt(made) THEN made
     ELSE Ok(WebFold(Add, WasmKeep(made.s, [store EXCEPT !.modules = (m :> Val(made)) @@ @]), rec.localExports), Empty)
\* Shows the mutable globals of a store in the bindings that export them.
WasmBind(s, store) ==
  LET Show(t, bound) ==
        LET row == HeapGet(store.globals, bound.address)
            shown == WasmToScript(t, row.value, row.type.value)
        IN InitializeBinding(shown.s, bound.env, bound.name, shown.v).s
  IN IF store.bound = <<>> THEN s ELSE WebFold(Show, s, store.bound)
