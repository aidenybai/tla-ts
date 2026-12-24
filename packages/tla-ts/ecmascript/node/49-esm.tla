\* The module_wrap binding (module_wrap.cc). A ModuleWrap's module, slot module, is a record of the agent's, with the wrap in it. links has the
\* wraps that its requests were linked with, or Absent.
EsmRequest == [source |-> 1, defer |-> 2, evaluation |-> 3]
EsmRecord(s, v) == ModuleAt(s, Slots(s, v).module)
EsmStatus(s, v) ==
  LET rec == EsmRecord(s, v) IN
  CASE rec.error # Empty -> 5
    [] rec.status \in {"evaluated", "evaluating-async"} -> 4
    [] rec.status = "evaluating" -> 3
    [] rec.status = "linking" -> 1
    [] rec.status = "linked" \/ (rec.kind = "synthetic" /\ rec.env # 0) -> 2
    [] OTHER -> 0
NodeModuleFile(source) == Assert(FALSE, "tla-ts can't tell a module's file without the page")
Node_module_wrap_ModuleWrap_new(s, nt, a) ==
  LET isGiven == IsObject(a[2])
      context == IF isGiven THEN NodeContextOf(s, a[2]) ELSE [context |-> s.realmId, jobs |-> "shared"]
      isSynthetic == IsObject(a[3])
      names == Val(CreateListFromArrayLike(s, a[3], "all"))
      parsed == WebParseModule(EnterRealm(s, context.context), a[3].value)
      made == OrdinaryCreateFromConstructor(EnterRealm(IF isSynthetic THEN s ELSE parsed.s, s.realmId), nt, "ObjectPrototype", "ordinary",
                [isHosted |-> TRUE, realmOf |-> context.context, jobs |-> context.jobs, links |-> IF isSynthetic THEN <<>> ELSE Absent, source |-> IF isSynthetic THEN <<>> ELSE a[3].value, module |-> Len(s.modules) + 1])
      v == Val(made)
      record == IF isSynthetic
                THEN ModuleRecord("synthetic", [exportNames |-> [i \in DOMAIN names |-> names[i].value], steps |-> a[4], this |-> v], Undefined, <<>>, <<>>, FALSE, <<>>, <<>>, <<>>, <<>>)
                ELSE SourceTextModule(Val(parsed))
      s1 == [made.s EXCEPT !.modules = Append(@, [host |-> Absent, wrap |-> v] @@ record)]
      isOwnId == IsSymbol(Arg(a, 6))
      id == IF isOwnId THEN [s |-> s1, v |-> a[6]] ELSE NewSymbol(s1, a[1])
      naming == [text |-> a[3].value, name |-> a[1].value, line |-> NodeInt(a[4]), column |-> NodeInt(a[5]), id |-> id.v]
      s2 == SetNode(NodeHide(id.s, v, "host_defined_option_symbol", id.v), [names |-> (NodeModuleFile(a[3].value) :> naming) @@ NodeState(s).names])
      s3 == NodeGive(s2, v, <<<<N("hasTopLevelAwait"), Bool(record.hasTLA)>>, <<N("sourceURL"), NodeMagic(a[3].value, N("sourceURL"))>>, <<N("sourceMapURL"), NodeMagic(a[3].value, N("sourceMappingURL"))>>>>)
      s4 == NodeGive(IF isSynthetic THEN s1 ELSE s3, v, <<<<N("synthetic"), Bool(isSynthetic)>>, <<N("url"), a[1]>>>>)
      s5 == IF isSynthetic /\ IsObject(Arg(a, 5)) THEN SetV(s4, v, NodeSymbol("imported_cjs_symbol"), a[5], v).s ELSE s4
      graph == NodeFunction(s5, <<"WebNodeHidden", "asyncGraph">>, SV("hasAsyncGraph"), 0)
  IN IF ~isSynthetic /\ IsAbrupt(parsed) THEN [parsed EXCEPT !.s = EnterRealm(@, s.realmId)] ELSE IF IsAbrupt(made) THEN made
     ELSE IF ~isSynthetic /\ (IF IsObject(Arg(a, 6)) THEN WebSourceBytes(s, a[6]) # NodeCacheOf(a[3].value) ELSE FALSE)
     THEN NodeThrow(made.s, "Error", N("ERR_VM_MODULE_CACHED_DATA_REJECTED"), N("cachedData buffer was rejected"))
     ELSE Ok(SetO(graph.s, v, PutProp(O(graph.s, v), SV("hasAsyncGraph"), AccessorDesc(graph.v, Undefined, FALSE, TRUE))), v)
\* A module's requests, whose attributes keep no order.
Node_module_wrap_ModuleWrap_getModuleRequests(s, this, a) ==
  LET Step(got, asked) ==
        LET attributes == EsmAttributes(got.s, {<<key, asked.request.attributes[key]>> : key \in DOMAIN asked.request.attributes})
            made == NodeBare(attributes.s, <<<<SV("specifier"), Str(asked.request.specifier)>>, <<SV("attributes"), Val(attributes)>>, <<SV("phase"), IntV(EsmRequest[asked.phase])>>>>)
        IN [s |-> SetIntegrityLevel(made.s, Val(made), "frozen").s, list |-> Append(got.list, Val(made))]
      all == WebFold(Step, [s |-> s, list |-> <<>>], EsmRecord(s, this).phases)
  IN CreateArrayFromList(all.s, all.list)
EsmAttributes(s, pairs) ==
  LET keys == SortCodeUnits({pair[1] : pair \in pairs})
      made == NodeBare(s, [i \in DOMAIN keys |-> <<Str(keys[i]), Str((CHOOSE pair \in pairs : pair[1] = keys[i])[2])>>])
  IN Ok(SetIntegrityLevel(made.s, Val(made), "frozen").s, Val(made))
Node_module_wrap_ModuleWrap_link(s, this, a) ==
  LET links == Val(CreateListFromArrayLike(s, a[1], "all"))
      phases == EsmRecord(s, this).phases
      First(i) == CHOOSE j \in 1 .. i : phases[j].request = phases[i].request /\ \A k \in 1 .. (j - 1) : phases[k].request # phases[i].request
      wrong == {i \in DOMAIN phases : links[i] # links[First(i)]}
      at == CHOOSE i \in wrong : \A j \in wrong : i <= j
      message == N("Module request '") \o phases[at].request.specifier \o N("' at index ") \o IntUnits(at - 1) \o N(" must be linked to the same module requested at index ") \o IntUnits(First(at) - 1)
      loaded == WebFold(LAMBDA got, i : (phases[i].request :> Slots(s, links[i]).module) @@ got, <<>>, [i \in DOMAIN phases |-> i])
  IN IF wrong # {} THEN NodeThrow(s, "TypeError", N("ERR_MODULE_LINK_MISMATCH"), message)
     ELSE Ok(SetModule(SetSlots(s, this, [links |-> links]), Slots(s, this).module, [loaded |-> loaded]), Undefined)
\* The callbacks that resolve each request as a graph is instantiated, whose errors come before any module links, as Ok(s, seen).
EsmResolve(s, v, seen) ==
  LET links == Slots(s, v).links
      phases == EsmRecord(s, v).phases
      Step(got, i) ==
        LET linked == Slots(s, links[i]) IN
        IF IsAbrupt(got) THEN got
        ELSE IF phases[i].phase = "source" THEN IF EsmRecord(s, links[i]).moduleSource # Empty THEN got ELSE EsmNoSource(s, links[i])
        ELSE EsmResolve(s, links[i], Val(got))
  IN IF v \in seen \/ EsmStatus(s, v) # 0 \/ EsmRecord(s, v).kind = "synthetic" \/ phases = <<>> THEN Ok(s, seen)
     ELSE IF links = Absent THEN NodeThrow(s, "Error", N("ERR_VM_MODULE_LINK_FAILURE"), N("request for '") \o phases[1].request.specifier \o N("' can not be resolved on module '") \o EsmUrl(s, v) \o N("' that is not linked"))
     ELSE WebFold(Step, Ok(s, seen \cup {v}), [i \in DOMAIN phases |-> i])
EsmUrl(s, v) == NodeDataOf(s, v, SV("url")).value
EsmNoSource(s, v) == NodeThrow(s, "SyntaxError", N("ERR_SOURCE_PHASE_NOT_DEFINED"), N("Source phase import object is not defined for module '") \o EsmUrl(s, v) \o N("'"))
Node_module_wrap_ModuleWrap_instantiate(s, this, a) ==
  LET slots == Slots(s, this)
      resolved == EsmResolve(s, this, {})
      linked == ModuleLink(EnterRealm(s, slots.realmOf), slots.module)
  IN IF slots.links = Absent THEN NodeThrow(s, "Error", N("ERR_VM_MODULE_LINK_FAILURE"), N("module is not linked"))
     ELSE IF IsAbrupt(resolved) THEN resolved
     ELSE IF IsAbrupt(linked) THEN [linked EXCEPT !.s = EnterRealm(@, s.realmId)] ELSE Ok(EnterRealm(linked.s, s.realmId), Undefined)
\* A context with its own microtasks runs them before evaluate() returns, with a promise of the caller's that they settle.
Node_module_wrap_ModuleWrap_evaluate(s, this, a) ==
  LET slots == Slots(s, this)
      isOwn == slots.jobs = "own"
      entered == EnterRealm(s, slots.realmOf)
      ran == ModuleEvaluate(IF isOwn THEN [entered EXCEPT !.jobs = <<>>] ELSE entered, slots.module)
      outer == StreamResolved(EnterRealm(ran.s, s.realmId), Val(ran))
      left == [ran EXCEPT !.s = EnterRealm(@, s.realmId)]
  IN IF ~isOwn THEN left ELSE IF IsAbrupt(ran) THEN [left EXCEPT !.s.jobs = s.jobs] ELSE Ok([RunJobs(outer.s).s EXCEPT !.jobs = s.jobs], outer.v)
Node_module_wrap_ModuleWrap_evaluateSync(s, this, a) ==
  LET slots == Slots(s, this)
      ran == ModuleEvaluate(EnterRealm(s, slots.realmOf), slots.module)
      thrown == EsmThrowRejected(EnterRealm(ran.s, s.realmId), Val(ran))
  IN IF IsAbrupt(ran) THEN [ran EXCEPT !.s = EnterRealm(@, s.realmId)] ELSE IF IsAbrupt(thrown) THEN thrown ELSE EsmNamespace(thrown.s, this)
EsmThrowRejected(s, promise) ==
  LET slots == Slots(s, promise) IN IF slots.state # "rejected" THEN Ok(s, Undefined) ELSE ThrowValue(NodeTellRejection(s, promise, 1, Undefined), slots.result)
Node_module_wrap_throwIfPromiseRejected(s, this, a) == IF ~IsPromise(s, a[1]) THEN Ok(s, Undefined) ELSE EsmThrowRejected(s, a[1])
EsmNamespace(s, v) == LET made == GetModuleNamespace(EnterRealm(s, Slots(s, v).realmOf), Slots(s, v).module, FALSE) IN [made EXCEPT !.s = EnterRealm(@, s.realmId)]
EsmNotReady(s) == NodeThrow(s, "Error", N("ERR_MODULE_NOT_INSTANTIATED"), N("Module is not instantiated"))
Node_module_wrap_ModuleWrap_getNamespace(s, this, a) == IF EsmStatus(s, this) < 2 THEN EsmNotReady(s) ELSE EsmNamespace(s, this)
Node_module_wrap_ModuleWrap_getStatus(s, this, a) == Ok(s, IntV(EsmStatus(s, this)))
Node_module_wrap_ModuleWrap_getError(s, this, a) == Ok(s, EsmRecord(s, this).error)
Node_module_wrap_ModuleWrap_setModuleSourceObject(s, this, a) == Ok(SetModule(s, Slots(s, this).module, [moduleSource |-> a[1]]), Undefined)
Node_module_wrap_ModuleWrap_getModuleSourceObject(s, this, a) == LET source == EsmRecord(s, this).moduleSource IN IF source = Empty THEN EsmNoSource(s, this) ELSE Ok(s, source)
Node_module_wrap_ModuleWrap_createCachedData(s, this, a) == LET made == NodeBuffer(s, NodeCacheOf(Slots(s, this).source)) IN Ok(made.s, made.v)
Node_module_wrap_ModuleWrap_setExport(s, this, a) ==
  LET rec == EsmRecord(s, this)
      made == NodePlainError(s, "ReferenceError", N("Export '") \o a[1].value \o N("' is not defined in module"))
  IN IF a[1].value \notin Range(rec.node.exportNames) THEN ThrowValue(made.s, made.v) ELSE Ok(SetMutableBinding(s, rec.env, a[1].value, a[2], TRUE).s, Undefined)
EsmIsAsync(s, m, seen) ==
  LET rec == ModuleAt(s, m)
      Step(got, asked) == IF got.isAsync \/ asked.phase = "source" THEN got ELSE EsmIsAsync(s, rec.loaded[asked.request], got.seen)
  IN IF m \in seen THEN [isAsync |-> FALSE, seen |-> seen] ELSE IF rec.hasTLA THEN [isAsync |-> TRUE, seen |-> seen] ELSE WebFold(Step, [isAsync |-> FALSE, seen |-> seen \cup {m}], rec.phases)
EsmAsyncGraph(s, this) ==
  LET v == Bool(EsmIsAsync(s, Slots(s, this).module, {}).isAsync) IN
  IF EsmStatus(s, this) < 2 THEN EsmNotReady(s) ELSE Ok(SetO(s, this, PutProp(O(s, this), SV("hasAsyncGraph"), DataDesc(v, TRUE, FALSE, TRUE))), v)
\* The module that require() gives for one whose default export isn't its CommonJS form.
Node_module_wrap_createRequiredModuleFacade(s, this, a) ==
  LET parsed == WebParseModule(s, N("export * from 'original'; export { default } from 'original'; export const __esModule = true;"))
      record == SourceTextModule(Val(parsed))
      m == Len(s.modules) + 1
      loaded == [request \in Range(record.requests) |-> Slots(s, a[1]).module]
      linked == ModuleLink([parsed.s EXCEPT !.modules = Append(@, [host |-> Absent, loaded |-> loaded] @@ record)], m)
      ran == ModuleEvaluate(linked.s, m)
  IN GetModuleNamespace(ran.s, m, FALSE)

\* import(), whose referrer is known by the symbol that its script or module was compiled with.
EsmOwner(s, env) == IF env = 0 THEN 0 ELSE LET e == E(s, env) IN IF e.kind = "module" THEN e.module ELSE EsmOwner(s, e.outer)
NodeImportCall(s, ctx, file, phase, specifier, options) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      str == ToStr(cap.s, specifier)
      given == EsmGivenAttributes(str.s, options)
      attributes == EsmAttributes(given.s, Range(Val(given)))
      owner == EsmOwner(s, ctx.lex)
      names == NodeState(s).names
      wrap == ModuleAt(s, owner).wrap
      id == IF owner # 0 THEN NodeHidden(s, wrap, "host_defined_option_symbol") ELSE names[file].id
      name == IF owner # 0 THEN EsmUrl(s, wrap) ELSE names[file].name
      called == Call(attributes.s, NodeKept(s, "importModule"), Undefined, <<id, Val(str), IntV(EsmRequest[phase]), Val(attributes), Str(name)>>)
      resolved == Call(called.s, Val(cap).resolve, Undefined, <<Val(called)>>)
  IN IF IsAbrupt(str) THEN RejectWith(str, Val(cap)) ELSE IF IsAbrupt(given) THEN RejectWith(given, Val(cap))
     ELSE IF owner = 0 /\ file \notin DOMAIN names THEN Assert(FALSE, "tla-ts can't run import() in a text that eval runs in Node yet")
     ELSE IF IsAbrupt(called) THEN RejectWith(called, Val(cap)) ELSE Ok(resolved.s, Val(cap).promise)
EsmGivenAttributes(s, options) ==
  LET with == Get(s, options, SV("with"))
      entries == EnumerableOwnProperties(with.s, Val(with), "pair")
  IN IF options = Undefined THEN Ok(s, <<>>) ELSE IF ~IsObject(options) THEN ThrowTypeError(s) ELSE IF IsAbrupt(with) THEN with
     ELSE IF Val(with) = Undefined THEN Ok(with.s, <<>>) ELSE IF ~IsObject(Val(with)) THEN ThrowTypeError(with.s) ELSE IF IsAbrupt(entries) THEN entries
     ELSE IF \E pair \in Range(Val(entries)) : ~IsString(pair[2]) THEN ThrowTypeError(entries.s)
     ELSE Ok(entries.s, [i \in DOMAIN Val(entries) |-> <<Val(entries)[i][1].value, Val(entries)[i][2].value>>])
\* import.meta, whose resolve is there from the start and not from its first read.
NodeImportMeta(s, m) ==
  LET meta == OrdinaryObjectCreate(s, Null)
      wrap == ModuleAt(s, m).wrap
      id == NodeHidden(s, wrap, "host_defined_option_symbol")
      url == EsmUrl(s, wrap)
      path == NodeUrlPath(WebParseUrl(url, Empty).url)
      cut == CHOOSE i \in DOMAIN path : path[i] = 47 /\ \A j \in (i + 1) .. Len(path) : path[j] # 47
      isFile == FetchStarts(url, N("file:"))
      isMain == NodeDataOf(s, wrap, SV("isMain"))
      resolve == IF NodeKept(s, "importMetaResolve") = Absent THEN Ok(meta.s, Undefined) ELSE Call(meta.s, NodeKept(s, "importMetaResolve"), Undefined, <<Str(url)>>)
      pairs == (IF isFile THEN <<<<N("dirname"), Str(SubSeq(path, 1, cut - 1))>>, <<N("filename"), Str(path)>>>> ELSE <<>>)
               \o <<<<N("main"), Bool(IF isMain = Absent THEN FALSE ELSE isMain = True)>>>>
               \o (IF NodeKept(s, "importMetaResolve") = Absent THEN <<>> ELSE <<<<N("resolve"), Val(resolve)>>>>) \o <<<<N("url"), Str(url)>>>>
      told == Call(meta.s, NodeKept(s, "importMeta"), Undefined, <<id, Val(meta), wrap>>)
  IN IF id \in {NodeSymbol("source_text_module_default_hdo"), NodeSymbol("embedder_module_hdo")}
     THEN IF IsAbrupt(resolve) THEN resolve ELSE Ok(NodeGive(resolve.s, Val(meta), pairs), Val(meta))
     ELSE IF IsAbrupt(told) THEN told ELSE Ok(told.s, Val(meta))
\* What a heap measurement (contextify.measureMemory) finds is this host's own, in bytes, the same for each context.
Node_contextify_measureMemory(s, this, a) ==
  LET Size(state, count) ==
        LET range == CreateArrayFromList(state, <<IntV(count * 1000000), IntV(count * 1000000)>>)
        IN NodeRecord(range.s, <<<<SV("jsMemoryEstimate"), IntV(count * 1000000)>>, <<SV("jsMemoryRange"), Val(range)>>>>)
      total == Size(s, Len(s.realms))
      current == Size(total.s, 1)
      Step(got, i) == LET one == Size(got.s, 1) IN [s |-> one.s, list |-> Append(got.list, Val(one))]
      others == WebFold(Step, [s |-> current.s, list |-> <<>>], [i \in 1 .. (Len(s.realms) - 1) |-> i])
      other == CreateArrayFromList(others.s, others.list)
      wasm == NodeRecord(other.s, <<<<SV("code"), IntV(0)>>, <<SV("metadata"), IntV(0)>>>>)
      made == NodeRecord(wasm.s, <<<<SV("total"), Val(total)>>>> \o (IF NodeInt(a[1]) = 0 THEN <<>> ELSE <<<<SV("current"), Val(current)>>, <<SV("other"), Val(other)>>>>) \o <<<<SV("WebAssembly"), Val(wasm)>>>>)
      promise == StreamResolved(made.s, Val(made))
  IN Ok(promise.s, promise.v)
