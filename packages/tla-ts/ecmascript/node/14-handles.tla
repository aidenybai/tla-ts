\* The handles of the event loop (handle_wrap.cc). Slot handle is open, closing or closed.
NodeHandle(s, nt, provider, slots) ==
  LET made == NodeWrap(s, nt, provider, [handle |-> "open", process |-> NodeSelf(s)] @@ slots @@ [isActive |-> FALSE, isReferenced |-> TRUE])
  IN IF IsAbrupt(made) THEN made ELSE Ok(SetNode(made.s, [handles |-> NodeState(made.s).handles \cup {Val(made).id}]), Val(made))
NodeHandle_ref(s, this, a) == Ok(SetSlots(s, this, [isReferenced |-> TRUE]), Undefined)
NodeHandle_unref(s, this, a) == Ok(SetSlots(s, this, [isReferenced |-> FALSE]), Undefined)
NodeHandle_hasRef(s, this, a) ==
  IF ~NodeHasSlot(s, this, "handle") THEN Ok(s, Undefined) ELSE Ok(s, IF Slots(s, this).handle = "closed" THEN Undefined ELSE Bool(Slots(s, this).isReferenced))
NodeHandle_close(s, this, a) == Ok(IF NodeHasSlot(s, this, "handle") THEN NodeCloseHandle(s, this, Arg(a, 1)) ELSE s, Undefined)
\* V8 checks that a class's native method gets an object of that class.
NodeRefuseReceiver(s) == LET error == NodePlainError(s, "TypeError", N("Illegal invocation")) IN ThrowValue(error.s, error.v)
\* The loop calls back the handles that closed from the last one to the first.
NodeCloseHandle(s, v, callback) ==
  LET s1 == SetSlots(s, v, [handle |-> "closing", isActive |-> FALSE])
      s2 == SetNode(s1, [closing |-> <<v>> \o NodeState(s1).closing])
  IN IF Slots(s, v).handle # "open" THEN s ELSE IF IsCallable(s, callback) THEN SetV(s2, v, NodeSymbol("handle_onclose"), callback, v).s ELSE s2
NodeClosed(s, v) ==
  LET s1 == SetNode(SetSlots(s, v, [handle |-> "closed"]), [handles |-> NodeState(s).handles \ {v.id}])
      s2 == IF NodeHasSlot(s, v, "port") THEN NodePortClosed(s1, v) ELSE IF NodeHasSlot(s, v, "transport") THEN NodeStreamClosed(s1, v) ELSE s1
      has == HasProperty(s2, v, NodeSymbol("handle_onclose"))
      s3 == IF Val(has) = True THEN NodeCall(has.s, v, NodeSymbol("handle_onclose"), <<>>).s ELSE has.s
  IN IF IsExiting(s3) THEN s3 ELSE NodeEmitDestroy(s3, Slots(s3, v).asyncId)

\* The signal_wrap binding (signal_wrap.cc).
NodeBases_signal_wrap_Signal == <<"Handle", "Async">>
Node_signal_wrap_Signal_new(s, nt, a) == NodeHandle(s, nt, N("SIGNALWRAP"), [signal |-> 0])
Node_signal_wrap_Signal_start(s, this, a) ==
  LET signal == NodeInt(a[1]) IN IF signal \in {9, 17} \/ signal < 1 \/ signal > 31 THEN Ok(s, NodeErrno("EINVAL")) ELSE Ok(SetSlots(s, this, [signal |-> signal, isActive |-> TRUE]), IntV(0))
Node_signal_wrap_Signal_stop(s, this, a) == Ok(SetSlots(s, this, [signal |-> 0, isActive |-> FALSE]), IntV(0))
