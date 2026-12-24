\* The contextify binding (node_contextify.cc). A context's global is an exotic object over the sandbox, slot sandbox, and the
\* global that its realm would have, slot real, as V8's interceptors make it.
NodeIsPrivate(k) == IF IsSymbol(k) THEN k.id > NodeSymbolStart /\ k.id <= NodeSymbolStart + NodePrivateCount ELSE FALSE
NodeHide(s, v, name, value) == SetO(s, v, PutProp(O(s, v), NodeSymbol(name), DataDesc(value, TRUE, FALSE, TRUE)))
NodeHidden(s, v, name) == LET own == OrdinaryGetOwnProperty(O(s, v), NodeSymbol(name)) IN IF own = Absent THEN Undefined ELSE own.value
NodeContextState ==
  LET s0 == InitialState
      global == Intrinsic(s0, "GlobalObject")
  IN NodeErrorStart(SetO(s0, global, DropProp(O(s0, global), SV("setTimeout"))))
Node_contextify_makeContext(s, this, a) ==
  LET s0 == WebNewRealmOf(s, NodeContextState)
      id == Len(s0.realms)
      real == Intrinsic(EnterRealm(s0, id), "GlobalObject")
      isPlain == ~IsObject(a[1])
      class == IF isPlain THEN N("Object") ELSE ConstructorName(s0, a[1])
      maker == NodeFunction(EnterRealm(s0, id), <<"WebNodeHidden", "globalConstructor">>, Str(class), 0)
      between == Alloc(EnterRealm(maker.s, s.realmId), PutProp(MakeObject(O(s0, real).proto, "ordinary", [none |-> TRUE]), SV("constructor"), DataDesc(maker.v, TRUE, FALSE, TRUE)))
      s1 == SetO(between.s, real, [O(between.s, real) EXCEPT !.proto = between.v])
      made == Alloc(s1, [MakeObject(O(s1, real).proto, "exotic", [isHosted |-> TRUE, isIntercepted |-> TRUE, iface |-> "context", sandbox |-> a[1], real |-> real]) EXCEPT !.ext = TRUE])
      env == s1.realms[id].globalEnv
      global == IF isPlain THEN real ELSE made.v
      s2 == IF isPlain THEN s1
            ELSE LET s3 == SetO([made.s EXCEPT !.realms[id].intrinsics["GlobalObject"] = made.v.id], real, PutProp(O(made.s, real), SV("globalThis"), DataDesc(made.v, TRUE, FALSE, TRUE)))
                     s4 == SetE(s3, env, [E(s3, env) EXCEPT !.this = made.v])
                 IN SetE(s4, E(s4, env).objRec, [E(s4, E(s4, env).objRec) EXCEPT !.obj = made.v])
      s5 == IF class = N("Object") THEN s2 ELSE SetO(s2, real, PutProp(O(s2, real), SymToStringTag, DataDesc(Str(class), TRUE, FALSE, TRUE)))
      cell == Alloc(s5, MakeObject(Null, "ordinary", [context |-> id, jobs |-> IF Arg(a, 6) = True THEN "own" ELSE "shared"]))
      holder == IF isPlain THEN global ELSE a[1]
      s6 == IF a[4] = True THEN cell.s ELSE SetNode(cell.s, [silent |-> NodeState(cell.s).silent \cup {id}])
  IN Ok(NodeHide(NodeHide(s6, holder, "contextify_context_private_symbol", cell.v), holder, "host_defined_option_symbol", a[7]), holder)
NodeContextOf(s, holder) == Slots(s, NodeHidden(s, holder, "contextify_context_private_symbol"))
\* The descriptor that a lookup along an object's prototypes ends at, or Absent.
NodeFindProperty(s, v, k) ==
  LET own == GetOwnProperty(s, v, k)
      proto == GetPrototypeOf(own.s, v)
  IN IF IsAbrupt(own) THEN own ELSE IF Val(own) # Absent THEN own ELSE IF IsAbrupt(proto) THEN proto ELSE IF Val(proto) = Null THEN Ok(proto.s, Absent) ELSE NodeFindProperty(proto.s, Val(proto), k)
NodeIsReadOnly(desc) == IF desc = Absent THEN FALSE ELSE IsDataDescriptor(desc) /\ desc.writable = False
NodeContextExotic(s, m, this, a) ==
  LET slots == Slots(s, this)
      sandbox == slots.sandbox
      real == slots.real
      key == Arg(a, 1)
  IN CASE m = "proto" -> Ok(s, O(s, this).proto)
       [] m = "getOwn" -> LET own == GetOwnProperty(s, sandbox, key) IN IF IsAbrupt(own) \/ Val(own) # Absent THEN own ELSE GetOwnProperty(own.s, real, key)
       [] m = "has" -> LET held == HasProperty(s, sandbox, key) IN IF IsAbrupt(held) \/ Val(held) = True THEN held ELSE HasProperty(held.s, real, key)
       [] m = "get" ->
            LET held == HasProperty(s, sandbox, key)
                value == Get(held.s, sandbox, key)
            IN IF IsAbrupt(held) THEN held ELSE IF Val(held) = False THEN GetV(held.s, real, key, a[2])
               ELSE IF IsAbrupt(value) THEN value ELSE IF Val(value) = sandbox THEN Ok(value.s, this) ELSE value
       [] m = "set" ->
            LET own == GetOwnProperty(s, this, key)
                first == NodeFindProperty(s, real, key)
                second == NodeFindProperty(first.s, sandbox, key)
                put == SetV(second.s, sandbox, key, a[2], sandbox)
                now == GetOwnProperty(put.s, sandbox, key)
                isAccessor == IF Val(second) = Absent \/ Val(now) = Absent THEN FALSE ELSE IsAccessorDescriptor(Val(now))
            IN IF a[3] # this THEN IF IsAbrupt(own) THEN own ELSE OrdinarySetWithOwnDescriptor(own.s, this, key, a[2], a[3], Val(own))
               ELSE IF IsAbrupt(first) THEN first ELSE IF IsAbrupt(second) THEN second
               ELSE IF IsAbrupt(own) THEN own ELSE IF NodeIsReadOnly(Val(own)) THEN Ok(own.s, False)
               ELSE IF NodeIsReadOnly(Val(first)) \/ NodeIsReadOnly(Val(second)) \/ (IsSymbol(key) /\ Val(first) = Absent /\ Val(second) = Absent) THEN SetV(second.s, real, key, a[2], real)
               ELSE IF IsAbrupt(put) THEN put ELSE IF IsAbrupt(now) THEN now ELSE IF isAccessor THEN Ok(now.s, True) ELSE SetV(now.s, real, key, a[2], real)
       [] m = "define" ->
            LET found == NodeFindProperty(s, real, key)
                isFixed == IF Val(found) = Absent THEN FALSE ELSE NodeIsReadOnly(Val(found)) /\ Val(found).configurable = False
                put == DefineOwnProperty(found.s, sandbox, key, a[2])
            IN IF IsAbrupt(found) THEN found ELSE IF isFixed THEN DefineOwnProperty(found.s, real, key, a[2])
               ELSE IF IsAbrupt(put) \/ Val(put) = True THEN put ELSE DefineOwnProperty(put.s, real, key, a[2])
       [] m = "delete" -> LET gone == Delete(s, sandbox, key) IN IF IsAbrupt(gone) \/ Val(gone) = False THEN gone ELSE Delete(gone.s, real, key)
       [] m = "keys" ->
            LET theirs == OwnPropertyKeys(s, sandbox)
                mine == OwnKeysOf(O(theirs.s, real))
                added == SelectSeq(Val(theirs), LAMBDA k : k \notin Range(mine))
            IN IF IsAbrupt(theirs) THEN theirs
               ELSE Ok(theirs.s, SelectSeq(mine, IsArrayIndex) \o SelectSeq(added, IsArrayIndex) \o SelectSeq(mine, LAMBDA k : ~IsArrayIndex(k)) \o SelectSeq(added, LAMBDA k : ~IsArrayIndex(k)))
       [] OTHER -> Ok(s, False)

\* What a magic comment, such as //# sourceURL=, gives last in a text, or Undefined.
NodeMagic(units, name) ==
  LET at == NodeMagicAt(units, name, Len(units) - Len(name) - 2)
      rest == WebFrom(units, at + 4 + Len(name))
      text == SubSeq(rest, 1, WebFirstOf(rest, {9, 10, 13, 32, 34, 39}, 1) - 1)
  IN IF at < 1 THEN Undefined ELSE Str(text)
NodeMagicAt(units, name, i) == IF i < 1 THEN 0 ELSE IF units[i] = 47 /\ units[i + 1] = 47 /\ units[i + 2] \in {35, 64} /\ FetchAt(units, i + 3, Len(name) + 2) = <<32>> \o name \o <<61>> THEN i + 1 ELSE NodeMagicAt(units, name, i - 1)
\* A code cache has the length of the text that it is of, as V8's has, by which it is accepted.
NodeCacheMark == <<222, 192, 23, 6>>
NodeCacheOf(units) == NodeCacheMark \o NodeLittle(NumFromInt(Len(units)), 4) \o Repeat(0, 24)
NodeGiveCache(s, target, units, given, isWanted) ==
  LET s1 == IF ~IsObject(given) THEN s ELSE NodeSet(s, target, N("cachedDataRejected"), Bool(WebSourceBytes(s, given) # NodeCacheOf(units)))
      cache == NodeBuffer(NodeSet(s1, target, N("cachedDataProduced"), True), NodeCacheOf(units))
  IN IF isWanted # True THEN s1 ELSE NodeSet(cache.s, target, N("cachedData"), cache.v)
Node_contextify_ContextifyScript_new(s, nt, a) ==
  LET units == a[1].value
      id == IF IsObject(Arg(a, 7)) THEN NodeContextOf(s, a[7]).context ELSE s.realmId
      parsed == NodeRefused(WebParseScript(EnterRealm(s, id), units), units, a[2].value, IF Len(a) > 2 THEN NodeInt(a[3]) ELSE 0, 0)
      made == OrdinaryCreateFromConstructor(EnterRealm(parsed.s, s.realmId), nt, "ObjectPrototype", "ordinary", [isHosted |-> TRUE, script |-> units, file |-> a[2].value, line |-> IF Len(a) > 2 THEN NodeInt(a[3]) ELSE 0, column |-> IF Len(a) > 2 THEN NodeInt(a[4]) ELSE 0])
      s1 == IF Len(a) > 2 THEN NodeHide(made.s, Val(made), "host_defined_option_symbol", a[8]) ELSE made.s
      s2 == IF Len(a) > 2 THEN NodeGiveCache(s1, Val(made), units, a[5], a[6]) ELSE s1
  IN IF IsAbrupt(parsed) THEN [parsed EXCEPT !.s = EnterRealm(@, s.realmId)] ELSE IF IsAbrupt(made) THEN made
     ELSE Ok(NodeGive(s2, Val(made), <<<<N("sourceURL"), NodeMagic(units, N("sourceURL"))>>, <<N("sourceMapURL"), NodeMagic(units, N("sourceMappingURL"))>>>>), Val(made))
Node_contextify_ContextifyScript_createCachedData(s, this, a) == LET made == NodeBuffer(s, NodeCacheOf(Slots(s, this).script)) IN Ok(made.s, made.v)
Node_contextify_ContextifyScript_runInContext(s, this, a) ==
  LET isScript == IF IsObject(this) THEN "script" \in DOMAIN Slots(s, this) ELSE FALSE
      context == NodeContextOf(s, a[1])
      id == IF IsObject(a[1]) THEN context.context ELSE s.realmId
      hasJobs == IF IsObject(a[1]) THEN context.jobs = "own" ELSE FALSE
      script == Slots(s, this)
      timeout == NodeInt(a[2])
      runs == NodeState(s).runs
      watched == IF timeout = 0 - 1 THEN s ELSE SetNode(s, [runs |-> Append(runs, [at |-> NodeAfter(s, timeout)])])
      entered == NodeNaming(EnterRealm(watched, id), NodeHidden(s, this, "host_defined_option_symbol"), script.file, script.line, script.column, 0, script.script)
      ran == EvalScript(IF hasJobs THEN [entered EXCEPT !.jobs = <<>>] ELSE entered, Str(script.script))
      done == IF ~hasJobs THEN ran.s ELSE [(IF IsAbrupt(ran) THEN ran.s ELSE RunJobs(ran.s).s) EXCEPT !.jobs = s.jobs]
  IN IF ~isScript THEN NodeThrow(s, "TypeError", N("ERR_INVALID_THIS"), N("Script methods can only be called on script instances."))
     ELSE IF NodeState(done).stuck = Len(runs) + 1 THEN NodeThrow(EnterRealm(SetNode(NodeExitNot(done), [runs |-> runs, stuck |-> Absent]), s.realmId), "Error", N("ERR_SCRIPT_EXECUTION_TIMEOUT"), N("Script execution timed out after ") \o IntUnits(timeout) \o N("ms"))
     ELSE NodeUnwatched(runs, [ran EXCEPT !.c = IF @.value = Empty THEN NormalCompletion(Undefined) ELSE @, !.s = EnterRealm(IF IsAbrupt(ran) /\ Arg(a, 3) = True THEN NodeDecorate(done, Val(ran)) ELSE done, s.realmId)])
NodeUnwatched(runs, r) == [r EXCEPT !.s = SetNode(@, [runs |-> runs])]
NodeExitNot(s) == [s EXCEPT !.exitCode = Empty]
\* DecorateErrorStack (node_errors.cc), whose line goes before a stack when a program reads it.
NodeDecorate(s, v) == IF ~NodeHasSlot(s, v, "trace") THEN s ELSE SetSlots(s, v, [trace |-> [arrow |-> TRUE] @@ Slots(s, v).trace])
\* The same for a source that doesn't parse, whose error has the place that V8 marks. line is where the source starts in its file, and skipped
\* is how much of its first line comes before it.
NodeRefused(r, units, file, line, skipped) ==
  LET place == Slots(r.s, r.c.value).refusal.place
      start == IF place.line = 1 THEN skipped ELSE 0
      text == WebFrom(WebSplitOn(units, 10)[place.line], start + 1)
      from == place.column - start
      above == file \o <<58>> \o IntUnits(line + place.line) \o <<10>> \o text \o <<10>> \o [i \in 1..(from - 1) |-> IF text[i] = 9 THEN 9 ELSE 32] \o Repeat(94, place.end - place.column) \o <<10, 10>>
  IN IF ~IsAbrupt(r) THEN r ELSE IF ~NodeHasSlot(r.s, r.c.value, "refusal") THEN r ELSE IF place = Absent THEN r
     ELSE [r EXCEPT !.s = SetSlots(@, r.c.value, [trace |-> [arrow |-> TRUE, above |-> above] @@ Slots(@, r.c.value).trace])]
NodeArrow(s, error, t) ==
  LET frames == NodeFramesOf(s, t)
      pos == frames[1].pos
      known == NodeNameAt(s, pos)
      line == WebSplitOn(known.text, 10)[pos[3]]
      before == SubSeq(line, 1, pos[4] - 1)
      column == IF Len(before) >= 6 /\ SubSeq(before, Len(before) - 5, Len(before)) = N("throw ") THEN pos[4] - 6
                ELSE IF "engine" \in DOMAIN Slots(s, error) THEN pos[4] ELSE Assert(FALSE, "tla-ts can't tell where a script threw an error that it made elsewhere")
  IN IF "above" \in DOMAIN t THEN t.above ELSE IF "arrow" \notin DOMAIN t \/ frames = <<>> THEN <<>>
     ELSE IF known = Absent \/ pos = <<>> THEN Assert(FALSE, "tla-ts can't show the line of another file that threw an error in a script")
     ELSE IF FetchFind(line, N("node-do-not-add-exception-line"), 1) # 0 THEN <<>>
     ELSE NodeFileOf(s, pos) \o <<58>> \o IntUnits(NodeLineOf(s, pos)) \o <<10>> \o line \o <<10>>
          \o [i \in 1..(column - 1) |-> IF line[i] = 9 THEN 9 ELSE 32] \o <<94, 10, 10>>
Node_contextify_compileFunction(s, this, a) ==
  LET units == a[1].value
      params == IF IsObject(Arg(a, 9)) THEN Val(CreateListFromArrayLike(s, a[9], "all")) ELSE <<>>
      extensions == IF IsObject(Arg(a, 8)) THEN Val(CreateListFromArrayLike(s, a[8], "all")) ELSE <<>>
      id == IF IsObject(Arg(a, 7)) THEN NodeContextOf(s, a[7]).context ELSE s.realmId
      joined == JoinUnits([i \in DOMAIN params |-> params[i].value], <<44>>)
      made == EvalScript(NodeNaming(EnterRealm(s, id), a[10], a[2].value, NodeInt(a[3]), NodeInt(a[4]), Len(NodeWrapped(joined, <<>>)) - 3, Absent), Str(NodeWrapped(joined, units)))
      refused == NodeRefused(made, NodeWrapped(joined, units), a[2].value, NodeInt(a[3]), Len(NodeWrapped(joined, <<>>)) - 3)
      s1 == NodeHide(EnterRealm(made.s, s.realmId), Val(made), "host_defined_option_symbol", a[10])
      result == NodeRecord(s1, <<<<SV("function"), Val(made)>>, <<SV("sourceURL"), a[2]>>, <<SV("sourceMapURL"), NodeMagic(units, N("sourceMappingURL"))>>, <<SV("cachedDataRejected"), Undefined>>,
                                 <<SV("cachedDataProduced"), Undefined>>, <<SV("cachedData"), Undefined>>>>)
  IN IF extensions # <<>> THEN Assert(FALSE, "tla-ts can't compile a function with context extensions yet")
     ELSE IF IsAbrupt(made) THEN [refused EXCEPT !.s = EnterRealm(@, s.realmId)] ELSE Ok(NodeGiveCache(result.s, Val(result), units, a[5], a[6]), Val(result))
\* The realms that don't run strings as code.
NodeMayCompile(s) ==
  LET made == NodePlainError(s, "EvalError", N("Code generation from strings disallowed for this context")) IN
  IF s.realmId \in NodeState(s).silent \/ (s.realmId = 1 /\ NodeFlag(s, N("--disallow-code-generation-from-strings")) = True) THEN ThrowValue(made.s, made.v) ELSE Ok(s, Undefined)
NodeMayEval(s, code, x) == NodeMayCompile(s)
NodeMayMakeFunction(s, kind, strings, body, args) == NodeMayCompile(s)
\* With --allow-natives-syntax a call of an engine function, such as %OptimizeFunctionOnNextCall(f), only evaluates what it gets.
NodeCodeOf(s, v) == IF ~IsString(v) THEN v ELSE IF WebHasNone(v.value, {37}) THEN v ELSE IF NodeHasEngineFlag(s, N("--allow-natives-syntax")) THEN Str(NodeLessNatives(v.value, <<>>)) ELSE v
NodeLessNatives(units, done) ==
  LET at == WebFind(units, {37}, 1)
      end == WebSkip(units, at + 1, WebAsciiAlpha)
      name == SubSeq(units, at + 1, end - 1)
      isCall == name \in {N("PrepareFunctionForOptimization"), N("OptimizeFunctionOnNextCall"), N("NeverOptimizeFunction")}
  IN IF at > Len(units) THEN done \o units ELSE NodeLessNatives(SubSeq(units, IF isCall THEN end ELSE at + 1, Len(units)), done \o SubSeq(units, 1, at - 1) \o (IF isCall THEN N("void ") ELSE <<37>>))
NodeKnowCode(s) == s
NodeKnowDirect(s, ctx) == s
