\* The errors binding, and V8's call sites (messages.cc), which the library's own prepareStackTraceCallback writes a stack from.
Node_errors_setPrepareStackTraceCallback(s, this, a) == NodeKeep(s, "prepare", a[1])
Node_errors_setGetSourceMapErrorSource(s, this, a) == Ok(s, Undefined)
Node_errors_setSourceMapsEnabled(s, this, a) == Ok(s, Undefined)
Node_errors_setMaybeCacheGeneratedSourceMap(s, this, a) == Ok(s, Undefined)
Node_errors_setEnhanceStackForFatalException(s, this, a) == LET kept == NodeKeep(s, "beforeInspector", a[1]) IN NodeKeep(kept.s, "afterInspector", a[2])
\* Object::NoSideEffectsToString, which runs none of the program's code.
Node_errors_noSideEffectsToString(s, this, a) ==
  LET v == a[1]
      Known(key) == IF ~IsObject(v) THEN Absent ELSE LET found == NodeDataOf(s, v, key) IN IF found = Absent THEN Absent ELSE IF IsString(found) THEN found.value ELSE Absent
      name == Known(SV("name"))
      message == Known(SV("message"))
  IN IF IsString(v) THEN Ok(s, v) ELSE IF ~IsObject(v) THEN IF IsSymbol(v) THEN Ok(s, SymbolDescriptiveString(s, v)) ELSE ToStr(s, v)
     ELSE IF O(s, v).class = "error" THEN Ok(s, Str((IF name = Absent THEN N("Error") ELSE name) \o (IF message = Absent \/ message = <<>> THEN <<>> ELSE N(": ") \o message)))
     ELSE IF IsCallable(s, v) THEN FunctionBuiltin(s, v, "toString", v, <<>>, Undefined) ELSE Ok(s, Str(N("#<") \o ConstructorName(s, v) \o N(">")))
\* A data property of an object or of those it inherits from, or Absent.
NodeDataOf(s, v, key) ==
  LET own == IF v = Null THEN Absent ELSE OrdinaryGetOwnProperty(O(s, v), key) IN
  IF v = Null THEN Absent ELSE IF own = Absent THEN NodeDataOf(s, O(s, v).proto, key) ELSE own.value
Node_errors_getErrorSourcePositions(s, this, a) ==
  LET sites == IF "trace" \in DOMAIN O(s, a[1]).slots THEN NodeFramesOf(s, O(s, a[1]).slots.trace) ELSE <<>>
      pos == IF sites = <<>> THEN <<>> ELSE sites[1].pos
  IN IF pos = <<>> THEN Ok(s, Undefined)
     ELSE NodeRecord(s, <<<<SV("sourceLine"), Str(NodeSourceLine(s, pos))>>, <<SV("scriptResourceName"), Str(NodeFileOf(s, pos))>>, <<SV("lineNumber"), IntV(NodeLineOf(s, pos))>>, <<SV("startColumn"), IntV(NodeColumnOf(s, pos) - 1)>>>>)
\* The line of a script or a file that a position is in.
NodeSourceLine(s, pos) ==
  LET known == NodeNameAt(s, pos)
      found == NodeFind(s, NodeFileOf(s, pos), TRUE)
      octets == NodeFileBytes(s, found)
      line == WebSplitOn(octets, 10)[NodeLineOf(s, pos)]
  IN IF known = Absent THEN NodeStop(N("errors"), "getErrorSourcePositions for the library") ELSE IF known.text # Absent THEN WebSplitOn(known.text, 10)[pos[3]]
     ELSE IF found.error # "" THEN NodeStop(N("errors"), "getErrorSourcePositions for code without a file") ELSE WebUtf8Decode(IF line # <<>> /\ line[Len(line)] = 13 THEN SubSeq(line, 1, Len(line) - 1) ELSE line)
\* Keeps a function that the library gives the native side.
NodeKeep(s, name, v) == Ok(SetNode(s, [callbacks |-> (name :> v) @@ NodeState(s).callbacks]), Undefined)
NodeKept(s, name) == IF name \in DOMAIN NodeState(s).callbacks THEN NodeState(s).callbacks[name] ELSE Absent

NodeFormatStack(s, error, t) ==
  LET sites == NodeSites(s, NodeFramesOf(s, t))
      list == CreateArrayFromList(sites.s, sites.list)
  IN IF NodeKept(s, "prepare") = Absent
     THEN LET header == ErrorBuiltin(s, Undefined, "toString", error, <<>>, Undefined) IN
          IF IsAbrupt(header) THEN header ELSE Ok(header.s, Str(NodeArrow(s, error, t) \o Val(header).value \o JoinFrames(WalkFrames(header.s, t, t.callers, TraceTop(t), TraceFrames(t, TRUE)).lines)))
     ELSE LET made == Call(list.s, NodeKept(s, "prepare"), Undefined, <<Intrinsic(s, "GlobalObject"), error, Val(list)>>) IN
          IF IsAbrupt(made) THEN made ELSE IF ~IsString(Val(made)) \/ "arrow" \notin DOMAIN t THEN made ELSE Ok(made.s, Str(NodeArrow(s, error, t) \o Val(made).value))
NodeFramesOf(s, t) == WalkFrames(s, t, t.callers, TraceTop(t), [frames |-> <<>>] @@ TraceFrames(t, TRUE)).frames
\* The runtime's own visit of a frame, which also keeps the frame where a trace asks for them.
NodeVisitFrame(s, t, frame, r) ==
  IF r.count >= t.limit THEN r
  ELSE IF r.skipping THEN
    IF t.target = Empty \/ (IF frame.kind \in {"function", "builtin", "default"} THEN SameValue(frame.f, t.target) ELSE FALSE) THEN [r EXCEPT !.skipping = FALSE] ELSE r
  ELSE IF "frames" \in DOMAIN r THEN [r EXCEPT !.count = @ + 1, !.frames = Append(@, frame)]
  ELSE [r EXCEPT !.count = @ + 1, !.lines = IF r.isText THEN Append(@, FrameText(s, frame)) ELSE @, !.positions = Append(@, IF frame.kind = "host" THEN <<>> ELSE frame.pos)]
\* A script that a native method runs, which has no function to call.
NodeWalkUnshown(s, t, e, pos, r) == WalkFrames(s, t, e.next, e.site, IF pos = <<>> THEN r ELSE VisitFrame(s, t, [kind |-> "top", pos |-> pos], r))
NodeSites(s, frames) ==
  LET first == s.objs.size
      prototype == MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE])
      Site(frame) == MakeObject(Obj(first + 1), "ordinary", [site |-> frame])
      s1 == [s EXCEPT !.objs = HeapAppendFrom(@, <<prototype>> \o [i \in DOMAIN frames |-> Site(frames[i])], 1)]
      Step(state, name) == LET f == NodeFunction(state, <<"WebNodeSite", name[1]>>, Str(name[2]), 0) IN SetO(f.s, Obj(first + 1), PutProp(O(f.s, Obj(first + 1)), Str(name[2]), DataDesc(f.v, TRUE, FALSE, TRUE)))
  IN [s |-> WebFold(Step, s1, NodeSiteNames), list |-> [i \in DOMAIN frames |-> Obj(first + 1 + i)]]
NodeSiteNames ==
  <<<<"this", N("getThis")>>, <<"type", N("getTypeName")>>, <<"function", N("getFunction")>>, <<"functionName", N("getFunctionName")>>, <<"methodName", N("getMethodName")>>, <<"fileName", N("getFileName")>>,
    <<"line", N("getLineNumber")>>, <<"column", N("getColumnNumber")>>, <<"evalOrigin", N("getEvalOrigin")>>, <<"isToplevel", N("isToplevel")>>, <<"isEval", N("isEval")>>, <<"isNative", N("isNative")>>,
    <<"isConstructor", N("isConstructor")>>, <<"isAsync", N("isAsync")>>, <<"isAsync", N("isPromiseAll")>>, <<"promiseIndex", N("getPromiseIndex")>>, <<"fileName", N("getScriptNameOrSourceURL")>>,
    <<"hash", N("getScriptHash")>>, <<"line", N("getEnclosingLineNumber")>>, <<"column", N("getEnclosingColumnNumber")>>, <<"position", N("getPosition")>>, <<"toString", N("toString")>>>>
NodeNameAt(s, pos) == LET names == NodeState(s).names IN IF pos = <<>> THEN Absent ELSE IF PositionFile(pos) \in DOMAIN names THEN names[PositionFile(pos)] ELSE Absent
NodeFileOf(s, pos) == LET known == NodeNameAt(s, pos) IN IF pos = <<>> THEN <<>> ELSE IF known # Absent THEN known.name ELSE HostFileLocation(PositionFile(pos))
\* A line and column as V8 counts them, from 1, without what wraps the code.
NodeLineOf(s, pos) == LET known == NodeNameAt(s, pos) IN IF known = Absent THEN pos[3] ELSE pos[3] + known.line
NodeColumnOf(s, pos) == LET known == NodeNameAt(s, pos) IN IF known = Absent \/ pos[3] > 1 THEN pos[4] ELSE pos[4] + known.column
NodeFrameLocation(s, pos) ==
  IF pos = <<>> \/ NodeNameAt(s, pos) = Absent THEN Location(pos)
  ELSE NodeFileOf(s, pos) \o <<58>> \o NumToString(NumFromInt(NodeLineOf(s, pos))) \o <<58>> \o NumToString(NumFromInt(NodeColumnOf(s, pos)))
WebNodeSiteBuiltin(s, f, m, this, a, nt) ==
  LET frame == Slots(s, this).site
      isCalled == frame.kind \in {"function", "builtin", "default"}
      pos == IF frame.kind = "builtin" THEN <<>> ELSE IF frame.kind = "default" THEN O(s, frame.f).slots.data ELSE frame.pos
      name == IF isCalled THEN FunctionName(s, frame.f) ELSE <<>>
      OrNull(units) == IF units = <<>> THEN Null ELSE Str(units)
  IN Ok(s,
    CASE m \in {"this", "function"} -> Undefined
      [] m = "type" -> IF ~isCalled THEN SV("Object") ELSE IF IsToplevel(s, frame.this) THEN (IF IsNullish(frame.this) THEN Null ELSE SV("Object")) ELSE OrNull(TypeName(s, frame.this))
      [] m = "functionName" -> OrNull(name)
      [] m = "methodName" -> IF ~isCalled THEN Null ELSE IF IsToplevel(s, frame.this) THEN Null ELSE OrNull(MethodName(s, frame.f, frame.this))
      [] m = "fileName" -> IF pos = <<>> THEN Undefined ELSE Str(NodeFileOf(s, pos))
      [] m = "line" -> IF pos = <<>> THEN Null ELSE IntV(NodeLineOf(s, pos))
      [] m = "column" -> IF pos = <<>> THEN Null ELSE IntV(NodeColumnOf(s, pos))
      [] m = "isToplevel" -> Bool(IF isCalled THEN IsToplevel(s, frame.this) ELSE TRUE)
      [] m \in {"isEval", "isAsync"} -> False
      [] m = "isNative" -> Bool(frame.kind = "builtin")
      [] m = "isConstructor" -> Bool(IF isCalled THEN frame.isNew ELSE FALSE)
      [] m = "promiseIndex" -> Null
      [] m = "position" -> IntV(0)
      [] m = "hash" -> Str(<<>>)
      [] m = "evalOrigin" -> Undefined
      [] m = "toString" -> Str(FrameText(s, frame)))
\* A getter's caller has no position here, which a stack shows as this rather than as a position that V8 doesn't give.
NodeUnknownLocation(pos) == N("<unknown>")
\* V8's Error.captureStackTrace (builtins-error.cc), which JS.tla leaves out, and Error.stackTraceLimit.
NodeErrorStart(s) ==
  LET error == Intrinsic(s, "Error")
      f == NodeFunction(s, <<"WebNodeHidden", "capture">>, SV("captureStackTrace"), 2)
  IN SetO(f.s, error, PutProp(PutProp(O(f.s, error), SV("captureStackTrace"), DataDesc(f.v, TRUE, FALSE, TRUE)), SV("stackTraceLimit"), DataDesc(IntV(10), TRUE, TRUE, TRUE)))
NodeCaptureTrace(s, v, until) ==
  LET fns == O(s, Intrinsic(s, "ErrorPrototype")).slots
      defined == DefinePropertyOrThrow(s, v, SV("stack"), AccessorDesc(fns.stackGet, fns.stackSet, FALSE, TRUE))
      isFunction == IF IsObject(until) THEN O(s, until).class \in {"function", "builtin"} ELSE FALSE
      trace == [callers |-> s.callers.next, target |-> IF isFunction THEN until ELSE Empty, limit |-> StackTraceLimit(s), task |-> StackTask(s), realm |-> s.realmId]
               @@ (IF isFunction THEN [none |-> TRUE] ELSE [at |-> s.callers.site])
      made == defined.s
  IN IF ~IsObject(v) THEN ThrowTypeError(s) ELSE IF ~O(s, v).ext THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(defined) THEN defined
     ELSE Ok(SetO(made, v, [O(made, v) EXCEPT !.slots = [trace |-> trace] @@ [name \in DOMAIN @ \ {"stack"} |-> @[name]]]), Undefined)
