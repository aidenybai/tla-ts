export const DIAGNOSTICS_NAMES = [
  "channel",
  "hasSubscribers",
  "subscribe",
  "tracingChannel",
  "unsubscribe",
];

export const DIAGNOSTICS_OBJECT_METHODS = [
  "diagnosticsChannel",
  "diagnosticsHasSubscribers",
  "diagnosticsSubscribe",
  "diagnosticsUnsubscribe",
  "diagnosticsTracingChannel",
  "diagnosticsInactiveSubscribe",
  "diagnosticsInactiveUnsubscribe",
  "diagnosticsInactivePublish",
  "diagnosticsActiveSubscribe",
  "diagnosticsActiveUnsubscribe",
  "diagnosticsActivePublish",
  "diagnosticsTraceSubscribe",
  "diagnosticsTraceUnsubscribe",
  "diagnosticsTraceSync",
  "diagnosticsTracePromise",
  "diagnosticsPromiseResolve",
  "diagnosticsPromiseReject",
];

export const DIAGNOSTICS_DEFINITIONS = [
  `DiagnosticsRead(s, target, name) == OrdinaryGetOwnProperty(O(s, target), name).value`,
  `DiagnosticsMethods(s, module, target, definitions, isConstructor) ==
  IF definitions = <<>> THEN Ok(s, target) ELSE
  LET definition == Head(definitions)
      method == HostMethod(s, definition.name, definition.length, isConstructor, N("diagnostics_channel"), definition.method, module)
      made == CreateDataProperty(method.s, target, Str(definition.name), Val(method))
  IN DiagnosticsMethods(made.s, module, target, Tail(definitions), isConstructor)`,
  `DiagnosticsModule(s) ==
  IF -4 \\in DOMAIN s.required THEN Get(s, s.required[-4].module, SV("exports")) ELSE
  LET cache == Alloc(s, MakeObject(Null, "map", [mapData |-> <<>>]))
      active == Alloc(cache.s, MakeObject(Null, "map", [mapData |-> <<>>]))
      module == OrdinaryObjectCreate(active.s, Null)
      withCache == CreateDataProperty(module.s, Val(module), SV("channels"), cache.v)
      withActive == CreateDataProperty(withCache.s, Val(module), SV("active"), active.v)
      inactiveMethods == OrdinaryObjectCreate(withActive.s, Null)
      inactive == DiagnosticsMethods(inactiveMethods.s, Val(module), Val(inactiveMethods),
                    <<[name |-> N("subscribe"), length |-> 1, method |-> "diagnosticsInactiveSubscribe"],
                      [name |-> N("unsubscribe"), length |-> 0, method |-> "diagnosticsInactiveUnsubscribe"],
                      [name |-> N("publish"), length |-> 0, method |-> "diagnosticsInactivePublish"]>>, FALSE)
      withInactive == CreateDataProperty(inactive.s, Val(module), SV("inactiveMethods"), Val(inactive))
      activeMethods == OrdinaryObjectCreate(withInactive.s, Null)
      activeDefinitions == DiagnosticsMethods(activeMethods.s, Val(module), Val(activeMethods),
                    <<[name |-> N("subscribe"), length |-> 1, method |-> "diagnosticsActiveSubscribe"],
                      [name |-> N("unsubscribe"), length |-> 1, method |-> "diagnosticsActiveUnsubscribe"],
                      [name |-> N("publish"), length |-> 1, method |-> "diagnosticsActivePublish"]>>, FALSE)
      withActiveMethods == CreateDataProperty(activeDefinitions.s, Val(module), SV("activeMethods"), Val(activeDefinitions))
      traceMethods == OrdinaryObjectCreate(withActiveMethods.s, Null)
      traceDefinitions == DiagnosticsMethods(traceMethods.s, Val(module), Val(traceMethods),
                    <<[name |-> N("subscribe"), length |-> 1, method |-> "diagnosticsTraceSubscribe"],
                      [name |-> N("unsubscribe"), length |-> 1, method |-> "diagnosticsTraceUnsubscribe"],
                      [name |-> N("traceSync"), length |-> 1, method |-> "diagnosticsTraceSync"],
                      [name |-> N("tracePromise"), length |-> 1, method |-> "diagnosticsTracePromise"]>>, FALSE)
      withTraceMethods == CreateDataProperty(traceDefinitions.s, Val(module), SV("traceMethods"), Val(traceDefinitions))
      exports == DiagnosticsMethods(withTraceMethods.s, Val(module), Val(module),
                    <<[name |-> N("channel"), length |-> 1, method |-> "diagnosticsChannel"],
                      [name |-> N("hasSubscribers"), length |-> 1, method |-> "diagnosticsHasSubscribers"],
                      [name |-> N("subscribe"), length |-> 2, method |-> "diagnosticsSubscribe"],
                      [name |-> N("tracingChannel"), length |-> 1, method |-> "diagnosticsTracingChannel"],
                      [name |-> N("unsubscribe"), length |-> 2, method |-> "diagnosticsUnsubscribe"]>>, TRUE)
      proxy == StoppingProxy(exports.s, Val(exports), N("diagnostics_channel"), <<[trap |-> SV("get"), method |-> "diagnosticsModuleGet"]>>)
  IN HoldModule(proxy.s, -4, Val(proxy))`,
  `DiagnosticsChannel(s, module, name) ==
  LET cache == DiagnosticsRead(s, module, SV("channels"))
      found == MapBuiltin(s, Empty, "get", cache, <<name>>, Undefined)
  IN IF Val(found) # Undefined THEN WeakRefBuiltin(found.s, Empty, "deref", Val(found), <<>>, Undefined) ELSE
  IF ~IsString(name) /\\ name.type # "symbol" THEN HostStop(N("diagnostics_channel.channel")) ELSE
  LET target == Alloc(s, MakeObject(Null, "ordinary", [hostName |-> N("diagnostics_channel.Channel")]))
      withName == CreateDataProperty(target.s, target.v, SV("name"), name)
      withModule == CreateDataProperty(withName.s, target.v, SV("module"), module)
      withActive == CreateDataProperty(withModule.s, target.v, SV("active"), False)
      withSubscribers == CreateDataProperty(withActive.s, target.v, SV("subscribers"), Undefined)
      proxy == StoppingProxy(withSubscribers.s, target.v, N("diagnostics_channel.Channel"), <<[trap |-> SV("get"), method |-> "diagnosticsChannelGet"]>>)
      withView == CreateDataProperty(proxy.s, target.v, SV("view"), Val(proxy))
      weak == Alloc(withView.s, MakeObject(Intrinsic(s, "WeakRefPrototype"), "weakRef", [weakRefTarget |-> Val(proxy)]))
      stored == MapBuiltin(weak.s, Empty, "set", cache, <<name, weak.v>>, Undefined)
  IN Ok(stored.s, Val(proxy))`,
  `DiagnosticsReceiver(s, receiver, module, name) ==
  IsHostObject(s, receiver, name) /\\ DiagnosticsRead(s, O(s, receiver).slots.target, SV("module")) = module`,
  `DiagnosticsMarkActive(s, target) ==
  LET subscribers == CreateArrayFromList(s, <<>>)
      made == CreateDataProperty(subscribers.s, target, SV("subscribers"), Val(subscribers))
  IN CreateDataProperty(made.s, target, SV("active"), True).s`,
  `DiagnosticsMaybeMarkInactive(s, target) ==
  LET subscribers == DiagnosticsRead(s, target, SV("subscribers"))
      list == CreateListFromArrayLike(s, subscribers, "all")
  IN IF Val(list) # <<>> THEN list.s ELSE
  LET made == CreateDataProperty(list.s, target, SV("subscribers"), Undefined)
      inactive == CreateDataProperty(made.s, target, SV("active"), False)
      module == DiagnosticsRead(inactive.s, target, SV("module"))
  IN MapBuiltin(inactive.s, Empty, "delete", DiagnosticsRead(inactive.s, module, SV("active")), <<DiagnosticsRead(inactive.s, target, SV("name"))>>, Undefined).s`,
  `DiagnosticsArraysUnchanged(s) ==
  LET constructor == OrdinaryGetOwnProperty(O(s, Intrinsic(s, "ArrayPrototype")), SV("constructor"))
      species == OrdinaryGetOwnProperty(O(s, Intrinsic(s, "Array")), SymSpecies) IN
  IF constructor = Absent \\/ ~IsDataDescriptor(constructor) \\/ constructor.value # Intrinsic(s, "Array") THEN FALSE
  ELSE IF species = Absent \\/ ~IsAccessorDescriptor(species) \\/ ~IsObject(species.get) THEN FALSE
  ELSE O(s, species.get).class = "builtin" /\\ O(s, species.get).slots.id = <<"Array", "species">>`,
  `DiagnosticsSubscribe(s, target, subscription, isInactive) ==
  IF ~IsCallable(s, subscription) THEN HostStop(N("diagnostics_channel.subscribe")) ELSE
  IF ~DiagnosticsArraysUnchanged(s) THEN HostStop(N("diagnostics_channel array species")) ELSE
  IF DiagnosticsRead(s, target, SV("name")) \\in
       {SV("console.log"), SV("console.warn"), SV("console.error"), SV("console.info"), SV("console.debug"),
        SV("tracing:module.require:start"), SV("tracing:module.require:end"), SV("tracing:module.require:asyncStart"),
        SV("tracing:module.require:asyncEnd"), SV("tracing:module.require:error"),
        SV("tracing:module.import:start"), SV("tracing:module.import:end"), SV("tracing:module.import:asyncStart"),
        SV("tracing:module.import:asyncEnd"), SV("tracing:module.import:error")}
  THEN HostStop(N("diagnostics_channel native instrumentation")) ELSE
  LET active == IF isInactive THEN DiagnosticsMarkActive(s, target) ELSE s
      subscribers == DiagnosticsRead(active, target, SV("subscribers"))
  IN IF subscribers = Undefined THEN HostStop(N("diagnostics_channel.subscribe")) ELSE
  LET list == CreateListFromArrayLike(active, subscribers, "all") IN
  IF ~NoneOnChain(list.s, O(list.s, subscribers).proto, Index(NumFromInt(Len(Val(list)))))
  THEN HostStop(N("diagnostics_channel array prototype")) ELSE
  LET copied == CreateArrayFromList(list.s, Append(Val(list), subscription))
      made == CreateDataProperty(copied.s, target, SV("subscribers"), Val(copied))
      module == DiagnosticsRead(made.s, target, SV("module"))
      held == MapBuiltin(made.s, Empty, "set", DiagnosticsRead(made.s, module, SV("active")),
                         <<DiagnosticsRead(made.s, target, SV("name")), DiagnosticsRead(made.s, target, SV("view"))>>, Undefined)
  IN Ok(held.s, Undefined)`,
  `DiagnosticsUnsubscribe(s, target, subscription) ==
  IF ~DiagnosticsArraysUnchanged(s) THEN HostStop(N("diagnostics_channel array species")) ELSE
  LET subscribers == DiagnosticsRead(s, target, SV("subscribers")) IN
  IF subscribers = Undefined THEN HostStop(N("diagnostics_channel.unsubscribe")) ELSE
  LET list == CreateListFromArrayLike(s, subscribers, "all")
      matches == {index \\in DOMAIN Val(list) : Val(list)[index] = subscription}
  IN IF matches = {} THEN Ok(list.s, False) ELSE
  LET index == CHOOSE position \\in matches : \\A earlier \\in matches : position <= earlier IN
  IF ~\\A position \\in (index - 1)..(Len(Val(list)) - 2) :
        NoneOnChain(list.s, O(list.s, subscribers).proto, Index(NumFromInt(position)))
  THEN HostStop(N("diagnostics_channel array prototype")) ELSE
  LET copied == CreateArrayFromList(list.s, SubSeq(Val(list), 1, index - 1) \\o SubSeq(Val(list), index + 1, Len(Val(list))))
      made == CreateDataProperty(copied.s, target, SV("subscribers"), Val(copied))
  IN Ok(DiagnosticsMaybeMarkInactive(made.s, target), True)`,
  `DiagnosticsPublish(s, target, data) ==
  LET subscribers == DiagnosticsRead(s, target, SV("subscribers")) IN
  IF subscribers = Undefined THEN Ok(s, Undefined) ELSE
  LET list == CreateListFromArrayLike(s, subscribers, "all")
  IN DiagnosticsPublishFrom(list.s, Val(list), data, DiagnosticsRead(list.s, target, SV("name")), 1)`,
  `DiagnosticsPublishFrom(s, subscribers, data, name, index) ==
  IF index > Len(subscribers) THEN Ok(s, Undefined) ELSE
  LET result == Call(s, subscribers[index], Undefined, <<data, name>>) IN
  IF IsExiting(result.s) THEN result
  ELSE IF IsAbrupt(result) THEN HostStop(N("diagnostics_channel subscriber's uncaught exception"))
  ELSE DiagnosticsPublishFrom(result.s, subscribers, data, name, index + 1)`,
  `DiagnosticsTracingChannel(s, module, name) ==
  IF ~IsString(name) THEN HostStop(N("diagnostics_channel.tracingChannel")) ELSE
  LET target == Alloc(s, MakeObject(Null, "ordinary", [hostName |-> N("diagnostics_channel.TracingChannel")]))
      made == CreateDataProperty(target.s, target.v, SV("module"), module)
      channels == DiagnosticsTraceChannels(made.s, module, target.v, N("tracing:") \\o name.value \\o <<58>>,
                                           <<SV("start"), SV("end"), SV("asyncStart"), SV("asyncEnd"), SV("error")>>)
  IN StoppingProxy(channels.s, target.v, N("diagnostics_channel.TracingChannel"), <<[trap |-> SV("get"), method |-> "diagnosticsTraceGet"]>>)`,
  `DiagnosticsTraceChannels(s, module, target, prefix, names) ==
  IF names = <<>> THEN Ok(s, target) ELSE
  LET channel == DiagnosticsChannel(s, module, Str(prefix \\o Head(names).value))
      made == CreateDataProperty(channel.s, target, Head(names), Val(channel))
  IN DiagnosticsTraceChannels(made.s, module, target, prefix, Tail(names))`,
  `DiagnosticsTraceHasSubscribers(s, target) ==
  \\E name \\in {SV("start"), SV("end"), SV("asyncStart"), SV("asyncEnd"), SV("error")} :
    DiagnosticsRead(s, O(s, DiagnosticsRead(s, target, name)).slots.target, SV("active")) = True`,
  `DiagnosticsTraceSubscriptions(s, target, handlers, names, isAdding, didRemove) ==
  IF names = <<>> THEN Ok(s, IF isAdding THEN Undefined ELSE Bool(didRemove)) ELSE
  IF ~IsObject(handlers) \\/ O(s, handlers).class # "ordinary" \\/ O(s, handlers).proto \\notin {Null, Intrinsic(s, "ObjectPrototype")}
  THEN HostStop(N("diagnostics_channel tracing handlers")) ELSE
  LET descriptor == OrdinaryGetOwnProperty(O(s, handlers), Head(names)) IN
  IF descriptor # Absent /\\ ~IsDataDescriptor(descriptor) THEN HostStop(N("diagnostics_channel tracing handlers")) ELSE
  IF descriptor = Absent /\\ ~NoneOnChain(s, O(s, handlers).proto, Head(names))
  THEN HostStop(N("diagnostics_channel tracing handlers")) ELSE
  LET subscription == IF descriptor = Absent THEN Undefined ELSE descriptor.value IN
  IF ~ToBooleanValue(subscription) THEN DiagnosticsTraceSubscriptions(s, target, handlers, Tail(names), isAdding, didRemove) ELSE
  LET channel == DiagnosticsRead(s, target, Head(names))
      receiver == O(s, channel).slots.target
      isInactive == DiagnosticsRead(s, receiver, SV("active")) = False
      result == IF isAdding THEN DiagnosticsSubscribe(s, receiver, subscription, isInactive)
                ELSE IF isInactive THEN Ok(s, False) ELSE DiagnosticsUnsubscribe(s, receiver, subscription)
  IN IF IsAbrupt(result) THEN result
     ELSE DiagnosticsTraceSubscriptions(result.s, target, handlers, Tail(names), isAdding, didRemove /\\ (isAdding \\/ Val(result) = True))`,
  `DiagnosticsTraceError(s, target, context, result) ==
  IF IsExiting(s) THEN result ELSE
  LET made == Set(s, context, SV("error"), result.c.value, TRUE) IN
  IF IsAbrupt(made) THEN made ELSE
  LET published == DiagnosticsPublish(made.s, O(s, DiagnosticsRead(s, target, SV("error"))).slots.target, context)
  IN IF IsAbrupt(published) THEN published ELSE Abrupt(published.s, result.c)`,
  `DiagnosticsTraceFinish(s, target, context, result, shouldEnd) ==
  IF ~shouldEnd \\/ IsExiting(s) THEN result ELSE
  LET published == DiagnosticsPublish(s, O(s, DiagnosticsRead(s, target, SV("end"))).slots.target, context)
  IN IF IsAbrupt(published) THEN published ELSE [result EXCEPT !.s = published.s]`,
  `DiagnosticsTrace(s, target, args, isPromise) ==
  LET callback == Arg(args, 1)
      context == Arg(args, 2)
      thisArg == Arg(args, 3)
      values == Rest(args, 4)
      hasSubscribers == DiagnosticsTraceHasSubscribers(s, target)
      hasCallWindow == DiagnosticsRead(s, O(s, DiagnosticsRead(s, target, SV("start"))).slots.target, SV("active")) = True
                       \\/ DiagnosticsRead(s, O(s, DiagnosticsRead(s, target, SV("end"))).slots.target, SV("active")) = True
      made == IF hasSubscribers /\\ context = Undefined THEN OrdinaryObjectCreate(s, Null) ELSE Ok(s, context)
      data == Val(made)
      started == IF hasCallWindow THEN DiagnosticsPublish(made.s, O(s, DiagnosticsRead(s, target, SV("start"))).slots.target, data) ELSE Ok(made.s, Undefined)
      called == IF IsAbrupt(started) THEN started ELSE Call(started.s, callback, thisArg, values)
  IN IF ~IsCallable(s, callback) THEN HostStop(N("diagnostics_channel tracing callback"))
  ELSE IF hasSubscribers /\\ ~IsObject(data) THEN HostStop(N("diagnostics_channel tracing context"))
  ELSE IF IsAbrupt(started) THEN started ELSE
  IF ~hasSubscribers THEN
    IF IsAbrupt(called) \\/ ~isPromise THEN called
    ELSE IF ~IsPromise(called.s, Val(called)) THEN HostStop(N("diagnostics_channel.tracePromise non-promise result"))
    ELSE LET then == Get(called.s, Val(called), SV("then")) IN
         IF IsAbrupt(then) THEN then ELSE IF ~IsCallable(then.s, Val(then)) THEN HostStop(N("diagnostics_channel.tracePromise warning")) ELSE Ok(then.s, Val(called))
  ELSE LET result ==
             IF IsAbrupt(called) THEN DiagnosticsTraceError(called.s, target, data, called)
             ELSE IF isPromise THEN DiagnosticsTracePromise(called.s, target, data, Val(called))
             ELSE LET written == Set(called.s, data, SV("result"), Val(called), TRUE) IN
                  IF IsAbrupt(written) THEN DiagnosticsTraceError(written.s, target, data, written) ELSE Ok(written.s, Val(called))
       IN DiagnosticsTraceFinish(result.s, target, data, result, hasCallWindow)`,
  `DiagnosticsTracePromise(s, target, context, promise) ==
  LET then == IF promise \\in {Undefined, Null} THEN Ok(s, Undefined) ELSE GetV(s, promise, SV("then"), promise) IN
  IF IsAbrupt(then) THEN DiagnosticsTraceError(then.s, target, context, then) ELSE
  IF ~IsCallable(then.s, Val(then)) THEN HostStop(N("diagnostics_channel.tracePromise warning")) ELSE
  IF ~IsPromise(then.s, promise) \\/ O(then.s, promise).proto # Intrinsic(then.s, "PromisePrototype")
  THEN HostStop(N("diagnostics_channel.tracePromise thenable")) ELSE
  LET cell == OrdinaryObjectCreate(then.s, Null)
      withTarget == CreateDataProperty(cell.s, Val(cell), SV("target"), target)
      withContext == CreateDataProperty(withTarget.s, Val(cell), SV("context"), context)
      fulfilled == CreateBuiltinFunction(withContext.s, <<"Module", "diagnosticsPromiseResolve">>, 1, N("onResolve"), Val(cell))
      rejected == CreateBuiltinFunction(fulfilled.s, <<"Module", "diagnosticsPromiseReject">>, 1, N("onRejectWithRethrow"), Val(cell))
      result == PromiseBuiltin(rejected.s, Empty, "then", promise, <<Val(fulfilled), Val(rejected)>>, Undefined)
  IN IF IsAbrupt(result) THEN DiagnosticsTraceError(result.s, target, context, result) ELSE result`,
  `DiagnosticsPromiseResult(s, cell, value, isRejected) ==
  LET target == DiagnosticsRead(s, cell, SV("target"))
      context == DiagnosticsRead(s, cell, SV("context"))
      written == Set(s, context, IF isRejected THEN SV("error") ELSE SV("result"), value, TRUE)
      error == IF IsAbrupt(written) \\/ ~isRejected THEN written ELSE DiagnosticsPublish(written.s, O(s, DiagnosticsRead(s, target, SV("error"))).slots.target, context)
      started == IF IsAbrupt(error) THEN error ELSE DiagnosticsPublish(error.s, O(s, DiagnosticsRead(s, target, SV("asyncStart"))).slots.target, context)
      ended == IF IsAbrupt(started) THEN started ELSE DiagnosticsPublish(started.s, O(s, DiagnosticsRead(s, target, SV("asyncEnd"))).slots.target, context)
  IN IF IsAbrupt(ended) THEN ended ELSE IF isRejected THEN ThrowValue(ended.s, value) ELSE Ok(ended.s, value)`,
];

export const DIAGNOSTICS_DISPATCH = `
    [] m = "diagnosticsModuleGet" ->
         IF Arg(args, 2) \\notin {SV("channel"), SV("hasSubscribers"), SV("subscribe"), SV("tracingChannel"), SV("unsubscribe")}
         THEN HostStop(N("diagnostics_channel")) ELSE Get(s, Arg(args, 1), Arg(args, 2))
    [] m = "diagnosticsChannelGet" ->
         LET target == Arg(args, 1)
             module == DiagnosticsRead(s, target, SV("module")) IN
         IF ~IsHostView(s, Arg(args, 3), target) THEN HostStop(N("diagnostics_channel.Channel"))
         ELSE IF Arg(args, 2) = SV("name") THEN Ok(s, DiagnosticsRead(s, target, SV("name")))
         ELSE IF Arg(args, 2) = SV("hasSubscribers") THEN Ok(s, DiagnosticsRead(s, target, SV("active")))
         ELSE IF Arg(args, 2) \\notin {SV("subscribe"), SV("unsubscribe"), SV("publish")} THEN HostStop(N("diagnostics_channel.Channel"))
         ELSE Get(s, DiagnosticsRead(s, module, IF DiagnosticsRead(s, target, SV("active")) = True THEN SV("activeMethods") ELSE SV("inactiveMethods")), Arg(args, 2))
    [] m = "diagnosticsTraceGet" ->
         LET target == Arg(args, 1)
             module == DiagnosticsRead(s, target, SV("module")) IN
         IF ~IsHostView(s, Arg(args, 3), target) THEN HostStop(N("diagnostics_channel.TracingChannel"))
         ELSE IF Arg(args, 2) = SV("hasSubscribers") THEN Ok(s, Bool(DiagnosticsTraceHasSubscribers(s, target)))
         ELSE IF Arg(args, 2) \\in {SV("start"), SV("end"), SV("asyncStart"), SV("asyncEnd"), SV("error")} THEN Ok(s, OrdinaryGetOwnProperty(O(s, target), Arg(args, 2)).value)
         ELSE IF Arg(args, 2) \\in {SV("subscribe"), SV("unsubscribe"), SV("traceSync"), SV("tracePromise")}
         THEN Get(s, DiagnosticsRead(s, module, SV("traceMethods")), Arg(args, 2))
         ELSE HostStop(N("diagnostics_channel.TracingChannel"))
    [] m \\in {"diagnosticsChannel", "diagnosticsHasSubscribers", "diagnosticsSubscribe", "diagnosticsUnsubscribe", "diagnosticsTracingChannel"} ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list ELSE
         IF m = "diagnosticsTracingChannel" THEN DiagnosticsTracingChannel(list.s, data, Arg(Val(list), 1))
         ELSE IF m = "diagnosticsHasSubscribers" THEN
           LET found == MapBuiltin(list.s, Empty, "get", DiagnosticsRead(list.s, data, SV("channels")), <<Arg(Val(list), 1)>>, Undefined) IN
           IF Val(found) = Undefined THEN Ok(found.s, False) ELSE
           LET channel == WeakRefBuiltin(found.s, Empty, "deref", Val(found), <<>>, Undefined) IN
           Ok(channel.s, DiagnosticsRead(channel.s, O(channel.s, Val(channel)).slots.target, SV("active")))
         ELSE LET channel == DiagnosticsChannel(list.s, data, Arg(Val(list), 1)) IN
              IF m = "diagnosticsChannel" THEN channel ELSE
              LET target == O(channel.s, Val(channel)).slots.target
                  isInactive == DiagnosticsRead(channel.s, target, SV("active")) = False IN
              IF m = "diagnosticsSubscribe" THEN DiagnosticsSubscribe(channel.s, target, Arg(Val(list), 2), isInactive)
              ELSE IF isInactive THEN Ok(channel.s, False) ELSE DiagnosticsUnsubscribe(channel.s, target, Arg(Val(list), 2))
    [] m \\in {"diagnosticsInactiveSubscribe", "diagnosticsInactiveUnsubscribe", "diagnosticsInactivePublish", "diagnosticsActiveSubscribe", "diagnosticsActiveUnsubscribe", "diagnosticsActivePublish"} ->
         IF ~DiagnosticsReceiver(s, Arg(args, 2), data, N("diagnostics_channel.Channel")) THEN HostStop(N("diagnostics_channel.Channel")) ELSE
         LET target == O(s, Arg(args, 2)).slots.target
             list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list ELSE
         CASE m = "diagnosticsInactivePublish" -> Ok(list.s, Undefined)
           [] m = "diagnosticsInactiveUnsubscribe" -> Ok(list.s, False)
            [] m = "diagnosticsInactiveSubscribe" ->
                 IF DiagnosticsRead(list.s, target, SV("active")) = True
                 THEN HostStop(N("diagnostics_channel cached inactive subscribe"))
                 ELSE DiagnosticsSubscribe(list.s, target, Arg(Val(list), 1), TRUE)
           [] m = "diagnosticsActiveSubscribe" -> DiagnosticsSubscribe(list.s, target, Arg(Val(list), 1), FALSE)
           [] m = "diagnosticsActiveUnsubscribe" -> DiagnosticsUnsubscribe(list.s, target, Arg(Val(list), 1))
            [] OTHER ->
                 IF DiagnosticsRead(list.s, target, SV("active")) = False
                 THEN HostStop(N("diagnostics_channel cached active publish"))
                 ELSE DiagnosticsPublish(list.s, target, Arg(Val(list), 1))
    [] m \\in {"diagnosticsTraceSubscribe", "diagnosticsTraceUnsubscribe", "diagnosticsTraceSync", "diagnosticsTracePromise"} ->
         IF ~DiagnosticsReceiver(s, Arg(args, 2), data, N("diagnostics_channel.TracingChannel")) THEN HostStop(N("diagnostics_channel.TracingChannel")) ELSE
         LET target == O(s, Arg(args, 2)).slots.target
             list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list ELSE
         IF m \\in {"diagnosticsTraceSubscribe", "diagnosticsTraceUnsubscribe"}
         THEN DiagnosticsTraceSubscriptions(list.s, target, Arg(Val(list), 1), <<SV("start"), SV("end"), SV("asyncStart"), SV("asyncEnd"), SV("error")>>, m = "diagnosticsTraceSubscribe", TRUE)
         ELSE DiagnosticsTrace(list.s, target, Val(list), m = "diagnosticsTracePromise")
    [] m \\in {"diagnosticsPromiseResolve", "diagnosticsPromiseReject"} -> DiagnosticsPromiseResult(s, data, Arg(args, 1), m = "diagnosticsPromiseReject")`;
