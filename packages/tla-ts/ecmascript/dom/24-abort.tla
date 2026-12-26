\* AbortController and AbortSignal (DOM §3). A signal's slot algorithms holds its abort algorithms,
\* and sources and dependents the signals that it depends on and that depend on it.
WebSignalStart == [reason |-> Undefined, algorithms |-> <<>>, isDependent |-> FALSE, sources |-> <<>>, dependents |-> <<>>]
WebNewSignal(s) == WebAlloc(s, "AbortSignal", WebSignalStart)
WebIsAborted(s, signal) == O(s, signal).slots.reason # Undefined
WebAddAbort(s, signal, algorithm) ==
  IF WebIsAborted(s, signal) THEN s ELSE SetSlots(s, signal, [algorithms |-> Append(O(s, signal).slots.algorithms, algorithm)])
WebDropAbort(s, signal, id) == SetSlots(s, signal, [algorithms |-> SelectSeq(O(s, signal).slots.algorithms, LAMBDA x : x.kind \notin {"post", "lock"} \/ x.id # id)])
\* The abort reason that is given, or a new AbortError, and the new state.
WebReason(s, reason) ==
  IF reason \in {Absent, Undefined} THEN WebException(s, "AbortError", N("signal is aborted without reason")) ELSE [s |-> s, v |-> reason]

AbortController_new(s, this, a) == LET signal == WebNewSignal(s) IN Ok(SetSlots(signal.s, this, [signal |-> signal.v]), this)
AbortController_get_signal(s, this) == Ok(s, O(s, this).slots.signal)
AbortController_abort(s, this, a) == Ok(WebSignalAbort(s, O(s, this).slots.signal, a[1]), Undefined)
AbortSignal_get_aborted(s, this) == Ok(s, Bool(WebIsAborted(s, this)))
AbortSignal_get_reason(s, this) == Ok(s, O(s, this).slots.reason)
AbortSignal_throwIfAborted(s, this, a) ==
  IF WebIsAborted(s, this) THEN ThrowValue(s, O(s, this).slots.reason) ELSE Ok(s, Undefined)
AbortSignal_abort(s, this, a) ==
  LET reason == WebReason(s, a[1])
      signal == WebNewSignal(reason.s)
  IN Ok(SetSlots(signal.s, signal.v, [reason |-> reason.v]), signal.v)
AbortSignal_timeout(s, this, a) ==
  LET signal == WebNewSignal(s) IN Ok(WebAddTimer(signal.s, a[1].value, [kind |-> "abort", signal |-> signal.v]).s, signal.v)

WebSignalAbort(s, signal, reason) ==
  IF WebIsAborted(s, signal) THEN s ELSE
  LET given == WebReason(s, reason)
      s1 == SetSlots(given.s, signal, [reason |-> given.v])
      open == SelectSeq(O(s1, signal).slots.dependents, LAMBDA other : ~WebIsAborted(s1, other))
  IN WebAbortEach(WebSetReasons(s1, open, given.v), <<signal>> \o open)
WebSetReasons(s, signals, reason) ==
  IF signals = <<>> THEN s ELSE WebSetReasons(SetSlots(s, Head(signals), [reason |-> reason]), Tail(signals), reason)
WebAbortEach(s, signals) ==
  IF signals = <<>> THEN s ELSE
  LET algorithms == O(s, Head(signals)).slots.algorithms
      s1 == SetSlots(WebRunAborts(s, Head(signals), algorithms), Head(signals), [algorithms |-> <<>>])
  IN WebAbortEach(WebFire(s1, Head(signals), N("abort")).s, Tail(signals))
WebRunAborts(s, signal, algorithms) ==
  IF algorithms = <<>> THEN s ELSE
  LET algorithm == Head(algorithms)
  IN WebRunAborts(CASE algorithm.kind = "listener" -> WebRemoveListener(s, algorithm.target, algorithm.id)
                       [] algorithm.kind = "closeWatcher" -> CloseDrop(s, WebHomeOf(s, algorithm.watcher), <<"script", algorithm.watcher>>)
                       [] algorithm.kind = "fetch" -> FetchAborted(s, algorithm.cell, O(s, signal).slots.reason)
                       [] algorithm.kind = "wallet" -> WalletAborted(s, algorithm.promise, O(s, signal).slots.reason)
                       [] algorithm.kind = "cred" -> CredAborted(s, algorithm, O(s, signal).slots.reason)
                       [] algorithm.kind = "post" -> PostAborted(s, algorithm, O(s, signal).slots.reason)
                       [] algorithm.kind = "lock" -> LockAborted(s, algorithm, O(s, signal).slots.reason)
                       [] algorithm.kind = "mind" -> MindAborted(s, algorithm, O(s, signal).slots.reason)
                       [] algorithm.kind = "device" -> DeviceAborted(s, algorithm)
                       [] algorithm.kind = "pipe" -> PipeAbort(s, algorithm.cell)
                       [] OTHER -> ObsAborted(s, signal, algorithm), signal, Tail(algorithms))

\* Creates a dependent abort signal.
AbortSignal_any(s, this, a) == LET result == WebNewSignal(s) IN WebAnySignal(result.s, result.v, a[1])
\* Makes a new signal depend on others (§3.2.1).
WebAnySignal(s, made, signals) ==
  LET result == [s |-> s, v |-> made]
      aborted == SelectSeq(signals, LAMBDA signal : WebIsAborted(s, signal))
  IN IF aborted # <<>> THEN LET reason == O(result.s, aborted[1]).slots.reason IN Ok(SetSlots(result.s, result.v, [reason |-> reason]), result.v)
     ELSE Ok(WebDepend(SetSlots(result.s, result.v, [isDependent |-> TRUE]), result.v, signals), result.v)
WebDepend(s, result, signals) ==
  IF signals = <<>> THEN s ELSE
  LET slots == O(s, Head(signals)).slots
      sources == IF slots.isDependent THEN slots.sources ELSE <<Head(signals)>>
  IN WebDepend(WebDependOn(s, result, sources), result, Tail(signals))
WebDependOn(s, result, sources) ==
  IF sources = <<>> THEN s ELSE
  LET source == Head(sources)
      known == O(s, result).slots.sources
      dependents == O(s, source).slots.dependents
  IN IF source \in Range(known) THEN WebDependOn(s, result, Tail(sources))
     ELSE WebDependOn(SetSlots(SetSlots(s, result, [sources |-> Append(known, source)]), source, [dependents |-> Append(dependents, result)]),
                      result, Tail(sources))
