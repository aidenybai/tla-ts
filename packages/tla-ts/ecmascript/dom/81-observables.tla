\* Observables (https://wicg.github.io/observable). An Observable's slot source is a record that ObsStart runs, and subscriber its
\* last Subscriber or Null. A Subscriber holds observers, records that ObsNextFor, ObsErrorFor and ObsCompleteFor run, and in memory
\* what its source's steps keep. An operator that returns a promise keeps the same in a cell.
ObsMemory == [index |-> 0, left |-> 0, queue |-> <<>>, isBusy |-> FALSE, isOver |-> FALSE, inner |-> Null, isDone |-> FALSE, value |-> Undefined, hasValue |-> FALSE]
ObsMake(s, source) == WebAlloc(s, "Observable", [source |-> source, subscriber |-> Null])
ObsKeep(s, holder, changed) == SetSlots(s, holder, [memory |-> changed @@ Slots(s, holder).memory])
ObsCall(s, callback, type, args) == WebLeaveScript(Call(WebEnterCallback(s, callback, type), callback, Undefined, args))
ObsNotify(s, callback, type, args) ==
  LET r == ObsCall(s, callback, type, args) IN IF callback = Absent THEN s ELSE IF IsAbrupt(r) THEN WebReportFor(r.s, callback, r.c.value) ELSE r.s
\* Whether the page of an object is fully active.
ObsIsLive(s, v) == LET page == WebPageAt(s, WebHomeOf(s, v)) IN ~page.isClosed
Observable_new(s, this, a) == Ok(SetSlots(s, this, [source |-> [kind |-> "script", callback |-> a[1]], subscriber |-> Null]), this)

\* The Subscriber interface.
Subscriber_get_active(s, this) == Ok(s, Bool(Slots(s, this).isActive))
Subscriber_get_signal(s, this) == Ok(s, Slots(s, this).signal)
Subscriber_next(s, this, a) == Ok(ObsNext(s, this, a[1]), Undefined)
Subscriber_error(s, this, a) == Ok(ObsError(s, this, a[1]), Undefined)
Subscriber_complete(s, this, a) == Ok(ObsComplete(s, this), Undefined)
Subscriber_addTeardown(s, this, a) ==
  Ok(CASE ~ObsIsLive(s, this) -> s
       [] Slots(s, this).isActive -> SetSlots(s, this, [teardowns |-> Append(Slots(s, this).teardowns, a[1])])
       [] OTHER -> ObsNotify(s, a[1], N("VoidFunction"), <<>>), Undefined)
ObsNext(s, subscriber, v) ==
  LET slots == Slots(s, subscriber) IN
  IF ~slots.isActive \/ ~ObsIsLive(s, subscriber) THEN s ELSE WebFold(LAMBDA state, observer : ObsNextFor(state, observer, v), s, slots.observers)
ObsError(s, subscriber, v) ==
  LET closed == ObsClose(s, subscriber, Absent) IN
  CASE ~Slots(s, subscriber).isActive -> WebInPage(s, WebHomeOf(s, subscriber), LAMBDA t : [s |-> WebReport(t, v)]).s
    [] ~ObsIsLive(s, subscriber) -> s
    [] OTHER -> WebFold(LAMBDA state, observer : ObsErrorFor(state, observer, v), closed, Slots(closed, subscriber).observers)
ObsComplete(s, subscriber) ==
  LET closed == ObsClose(s, subscriber, Absent) IN
  IF ~Slots(s, subscriber).isActive \/ ~ObsIsLive(s, subscriber) THEN s ELSE WebFold(ObsCompleteFor, closed, Slots(closed, subscriber).observers)
ObsClose(s, subscriber, reason) ==
  LET s1 == WebSignalAbort(SetSlots(s, subscriber, [isActive |-> FALSE]), Slots(s, subscriber).signal, reason)
      teardowns == Slots(s1, subscriber).teardowns
      Step(state, teardown) == IF ObsIsLive(state, subscriber) THEN ObsNotify(state, teardown, N("VoidFunction"), <<>>) ELSE state
  IN IF ~Slots(s, subscriber).isActive THEN s ELSE WebFold(Step, s1, [i \in DOMAIN teardowns |-> teardowns[Len(teardowns) + 1 - i]])

\* Subscribes an observer, with a signal or Absent.
Observable_subscribe(s, this, a) ==
  LET given == a[1]
      isPlain == given = Absent \/ (IF given = Absent THEN TRUE ELSE "type" \notin DOMAIN given)
      Read(name) == IF given = Absent THEN Absent ELSE IF ~isPlain THEN IF name = "next" THEN given ELSE Absent ELSE IF name \in DOMAIN given THEN given[name] ELSE Absent
  IN Ok(ObsSubscribe(s, this, [kind |-> "script", next |-> Read("next"), error |-> Read("error"), complete |-> Read("complete")], ObsSignal(a[2])), Undefined)
ObsSignal(options) == IF options = Absent THEN Absent ELSE IF "signal" \in DOMAIN options THEN options.signal ELSE Absent
ObsSubscribe(s, observable, observer, signal) ==
  LET known == Slots(s, observable).subscriber
      isShared == IF known = Null THEN FALSE ELSE Slots(s, known).isActive
      id == WebNextId(s)
      added == observer @@ [id |-> id.v]
      controller == WebNewSignal(id.s)
      made == WebAlloc(controller.s, "Subscriber", [observers |-> <<added>>, teardowns |-> <<>>, signal |-> controller.v, isActive |-> TRUE, memory |-> ObsMemory])
      subscriber == IF isShared THEN known ELSE made.v
      s1 == IF isShared THEN SetSlots(id.s, known, [observers |-> Append(Slots(id.s, known).observers, added)]) ELSE SetSlots(made.s, observable, [subscriber |-> made.v])
      isAborted == IF signal = Absent THEN FALSE ELSE WebIsAborted(s1, signal)
      s2 == CASE signal = Absent -> s1
              [] ~isAborted -> WebAddAbort(s1, signal, [kind |-> "subscription", subscriber |-> subscriber, id |-> id.v])
              [] isShared -> ObsForget(s1, subscriber, id.v)
              [] OTHER -> ObsClose(s1, subscriber, Slots(s1, signal).reason)
  IN IF ~ObsIsLive(s, observable) THEN s ELSE IF isShared THEN s2 ELSE ObsStart(s2, subscriber, Slots(s2, observable).source)
ObsForget(s, subscriber, id) == SetSlots(s, subscriber, [observers |-> SelectSeq(Slots(s, subscriber).observers, LAMBDA observer : observer.id # id)])
\* The abort algorithms of this module.
ObsAborted(s, signal, algorithm) ==
  LET reason == Slots(s, signal).reason
      left == ObsForget(s, algorithm.subscriber, algorithm.id)
      closed == IteratorClose(s, algorithm.iterator, NormalCompletion(Undefined))
  IN CASE algorithm.kind = "subscription" ->
            IF ~Slots(s, algorithm.subscriber).isActive THEN s
            ELSE IF Slots(left, algorithm.subscriber).observers = <<>> THEN ObsClose(left, algorithm.subscriber, reason) ELSE left
       [] algorithm.kind = "observed" -> StreamReject(s, algorithm.promise, reason)
       [] algorithm.kind = "inspect" -> ObsNotify(s, algorithm.callback, N("ObservableInspectorAbortHandler"), <<reason>>)
       [] Slots(s, algorithm.subscriber).memory.isDone -> s
       [] algorithm.kind = "iterator" -> IF IsAbrupt(closed) THEN ObsError(closed.s, algorithm.subscriber, closed.c.value) ELSE closed.s
       [] algorithm.kind = "asyncIterator" -> ObsCloseAsync(s, algorithm.iterator)
\* Web IDL's close of an async iterator, whose failure rejects a promise that nothing handles.
ObsCloseAsync(s, iterator) ==
  LET method == GetMethod(s, iterator.iterator, SV("return"))
      called == ObsCallOn(method.s, Val(method), iterator.iterator)
      result == StreamResolved(called.s, Val(called))
  IN IF IsAbrupt(method) THEN StreamRejected(method.s, method.c.value).s
     ELSE IF Val(method) = Undefined THEN method.s
     ELSE IF IsAbrupt(called) THEN StreamRejected(called.s, called.c.value).s
     ELSE StreamThen(result.s, result.v, "obsReturned", "", Undefined).s
ObsCallOn(s, method, this) == WebLeaveScript(Call(WebEnterScript(s), method, this, <<>>))

\* Converts a value to an Observable.
ObsFrom(s, v) ==
  LET async == GetMethod(s, v, SymAsyncIterator)
      sync == GetMethod(async.s, v, SymIterator)
      Of(state, kind) == LET made == ObsMake(state, [kind |-> kind, value |-> v]) IN Ok(made.s, made.v)
  IN CASE ~IsObject(v) -> ThrowTypeError(s)
       [] WebIs(s, v, "Observable") -> Ok(s, v)
       [] IsAbrupt(async) -> async
       [] Val(async) # Undefined -> Of(async.s, "async")
       [] IsAbrupt(sync) -> sync
       [] Val(sync) # Undefined -> Of(sync.s, "iterable")
       [] IsPromise(sync.s, v) -> Of(sync.s, "promise")
       [] OTHER -> ThrowTypeError(sync.s)
Observable_from(s, this, a) == ObsFrom(s, a[1])

\* Runs the subscribe callback of a source.
ObsStart(s, subscriber, source) ==
  LET signal == Slots(s, subscriber).signal
      isAborted == WebIsAborted(s, signal)
      called == ObsCall(s, source.callback, N("SubscribeCallback"), <<subscriber>>)
      iterator == GetIterator(s, source.value, IF source.kind = "async" THEN "async" ELSE "sync")
      Aborts(state, algorithm) == WebAddAbort(state, signal, algorithm)
      held == Aborts(iterator.s, [kind |-> IF source.kind = "async" THEN "asyncIterator" ELSE "iterator", subscriber |-> subscriber, iterator |-> Val(iterator), id |-> 0])
      listener == [type |-> source.type, callback |-> [type |-> "observable", subscriber |-> subscriber], capture |-> source.capture, passive |-> source.passive, once |-> FALSE, signal |-> signal]
      notified == ObsSubscribe(s, source.notifier, [kind |-> "stop", to |-> subscriber], signal)
      ready == ObsKeep(s, subscriber, [left |-> source.amount])
      begun == IF source.begin = Absent THEN Ok(s, Undefined) ELSE ObsCall(s, source.begin, N("VoidFunction"), <<>>)
      watched == IF source.abort = Absent THEN begun.s ELSE Aborts(begun.s, [kind |-> "inspect", callback |-> source.abort, id |-> 0])
      Mirror(state, observer) == ObsSubscribe(state, source.from, observer @@ [to |-> subscriber], signal)
  IN CASE source.kind = "script" -> IF IsAbrupt(called) THEN ObsError(called.s, subscriber, called.c.value) ELSE called.s
       [] source.kind = "events" -> IF isAborted THEN s ELSE WebAddListener(s, source.target, listener).s
       [] source.kind = "promise" -> StreamUpon(s, source.value, "obsKept", "obsFailed", [subscriber |-> subscriber, iterator |-> Undefined])
       [] source.kind \in {"async", "iterable"} ->
            IF isAborted THEN s
            ELSE IF IsAbrupt(iterator) THEN ObsError(iterator.s, subscriber, iterator.c.value)
            ELSE IF WebIsAborted(iterator.s, signal) THEN iterator.s
            ELSE IF source.kind = "async" THEN ObsPull(held, subscriber, Val(iterator)) ELSE ObsDrain(held, subscriber, Val(iterator))
       [] source.kind = "until" -> IF Slots(notified, subscriber).isActive THEN Mirror(notified, [kind |-> "pass"]) ELSE notified
       [] source.kind = "take" /\ source.amount = 0 -> ObsComplete(s, subscriber)
       [] source.kind \in {"take", "drop"} -> Mirror(ready, [kind |-> source.kind])
       [] source.kind = "inspect" ->
            IF IsAbrupt(begun) THEN ObsError(begun.s, subscriber, begun.c.value)
            ELSE Mirror(watched, [kind |-> "inspect", next |-> source.next, error |-> source.error, complete |-> source.complete])
       [] source.kind = "finally" -> Mirror(Subscriber_addTeardown(s, subscriber, <<source.callback>>).s, [kind |-> "pass"])
       [] OTHER -> Mirror(s, [kind |-> source.kind, callback |-> source.callback])
ObsDrain(s, subscriber, iterator) ==
  LET next == IteratorStepValue(s, iterator)
      ended == ObsKeep(next.s, subscriber, [isDone |-> TRUE])
      s1 == ObsNext(next.s, subscriber, Val(next).value)
  IN IF IsAbrupt(next) THEN ObsError(ended, subscriber, next.c.value)
     ELSE IF Val(next).done THEN ObsComplete(ended, subscriber)
     ELSE IF WebIsAborted(s1, Slots(s1, subscriber).signal) THEN s1 ELSE ObsDrain(s1, subscriber, Val(next).iterator)
ObsPull(s, subscriber, iterator) ==
  LET next == IteratorNext(s, iterator, <<>>)
      promise == IF IsAbrupt(next) THEN StreamRejected(ObsKeep(next.s, subscriber, [isDone |-> TRUE]), next.c.value) ELSE StreamResolved(next.s, Val(next))
  IN IF WebIsAborted(s, Slots(s, subscriber).signal) THEN s ELSE StreamUpon(promise.s, promise.v, "obsPulled", "obsFailed", [subscriber |-> subscriber, iterator |-> iterator])
ObsPulled(s, subscriber, iterator, result) ==
  LET done == IteratorComplete(s, result)
      value == Get(done.s, result, SV("value"))
      Ended(state) == ObsKeep(state, subscriber, [isDone |-> TRUE])
      bad == StreamTypeError(s)
  IN IF ~IsObject(result) THEN ObsError(Ended(bad.s), subscriber, bad.v)
     ELSE IF IsAbrupt(done) THEN ObsError(Ended(done.s), subscriber, done.c.value)
     ELSE IF Val(done) THEN ObsComplete(Ended(done.s), subscriber)
     ELSE IF IsAbrupt(value) THEN ObsError(Ended(value.s), subscriber, value.c.value)
     ELSE ObsPull(ObsNext(value.s, subscriber, Val(value)), subscriber, iterator)
ObsStep(s, name, data, args) ==
  LET v == Arg(args, 1) IN
  CASE name = "obsKept" -> Ok(ObsComplete(ObsNext(s, data.subscriber, v), data.subscriber), Undefined)
    [] name = "obsFailed" -> Ok(ObsError(s, data.subscriber, v), Undefined)
    [] name = "obsPulled" -> Ok(ObsPulled(s, data.subscriber, data.iterator, v), Undefined)
    [] name = "obsReturned" -> IF IsObject(v) THEN Ok(s, Undefined) ELSE ThrowTypeError(s)

\* What each observer does with a value, an error and the end.
ObsNextFor(s, observer, v) ==
  LET to == observer.to
      memory == Slots(s, to).memory
      cell == observer.cell
      kept == Slots(s, cell).memory
      index == IntV(IF "cell" \in DOMAIN observer THEN kept.index ELSE memory.index)
      r == ObsCall(s, observer.callback, IF observer.kind = "map" THEN N("Mapper") ELSE IF observer.kind = "forEach" THEN N("Visitor") ELSE N("Predicate"), <<v, index>>)
      failed == IsAbrupt(r)
      \* The state after a callback for the subscriber to, and for a cell.
      moved == ObsKeep(r.s, to, [index |-> memory.index + 1])
      counted == ObsKeep(r.s, cell, [index |-> kept.index + 1])
      isTrue == ToBooleanValue(Val(r))
      Settle(state, value) == WebSignalAbort(StreamResolve(state, observer.promise, value), observer.controller, Absent)
      Refuse(state, value) == WebSignalAbort(StreamReject(state, observer.promise, value), observer.controller, value)
      dropped == ObsKeep(s, to, [left |-> memory.left - 1])
      taken == ObsNext(s, to, v)
      left == Slots(taken, to).memory.left - 1
      s1 == ObsKeep(taken, to, [left |-> left])
      folded == ObsCall(s, observer.callback, N("Reducer"), <<kept.value, v, index>>)
      seen == IF observer.next = Absent THEN Ok(s, Undefined) ELSE ObsCall(s, observer.next, N("ObservableSubscriptionCallback"), <<v>>)
      inner == WebNewSignal(IF memory.inner = Null THEN s ELSE WebSignalAbort(s, memory.inner, Absent))
  IN CASE observer.kind = "script" -> ObsNotify(s, observer.next, N("ObservableSubscriptionCallback"), <<v>>)
       [] observer.kind \in {"pass", "catch", "switchInner", "flatInner"} -> ObsNext(s, to, v)
       [] observer.kind = "stop" -> ObsComplete(s, to)
       [] observer.kind = "map" -> IF failed THEN ObsError(r.s, to, r.c.value) ELSE ObsNext(moved, to, Val(r))
       [] observer.kind = "filter" -> IF failed THEN ObsError(r.s, to, r.c.value) ELSE IF isTrue THEN ObsNext(moved, to, v) ELSE moved
       [] observer.kind = "take" -> IF left = 0 THEN ObsComplete(s1, to) ELSE s1
       [] observer.kind = "drop" -> IF memory.left > 0 THEN dropped ELSE taken
       [] observer.kind = "flatMap" ->
            IF memory.isBusy THEN ObsKeep(s, to, [queue |-> Append(memory.queue, v)]) ELSE ObsInner(ObsKeep(s, to, [isBusy |-> TRUE]), observer, v, <<>>)
       [] observer.kind = "switchMap" -> ObsInner(ObsKeep(inner.s, to, [inner |-> inner.v]), observer, v, <<inner.v>>)
       [] observer.kind = "inspect" -> IF IsAbrupt(seen) THEN ObsError(ObsUnwatch(seen.s, to), to, seen.c.value) ELSE ObsNext(seen.s, to, v)
       [] observer.kind = "toArray" -> ObsKeep(s, cell, [queue |-> Append(kept.queue, v)])
       [] observer.kind = "last" -> ObsKeep(s, cell, [value |-> v, hasValue |-> TRUE])
       [] observer.kind = "first" -> Settle(s, v)
       [] observer.kind = "reduce" ->
            IF ~kept.hasValue THEN ObsKeep(s, cell, [value |-> v, hasValue |-> TRUE, index |-> kept.index + 1])
            ELSE IF IsAbrupt(folded) THEN Refuse(folded.s, folded.c.value) ELSE ObsKeep(folded.s, cell, [value |-> Val(folded), index |-> kept.index + 1])
       [] failed -> Refuse(r.s, r.c.value)
       [] observer.kind = "every" /\ ~isTrue -> Settle(counted, False)
       [] observer.kind = "some" /\ isTrue -> Settle(counted, True)
       [] observer.kind = "find" /\ isTrue -> Settle(counted, v)
       [] OTHER -> counted
ObsErrorFor(s, observer, v) ==
  LET to == observer.to
      s1 == ObsUnwatch(s, to)
      seen == IF observer.error = Absent THEN Ok(s1, Undefined) ELSE ObsCall(s1, observer.error, N("ObservableSubscriptionCallback"), <<v>>)
  IN CASE observer.kind = "script" -> IF observer.error = Absent THEN WebReport(s, v) ELSE ObsNotify(s, observer.error, N("ObservableSubscriptionCallback"), <<v>>)
       [] "promise" \in DOMAIN observer -> StreamReject(s, observer.promise, v)
       [] observer.kind = "stop" -> ObsComplete(s, to)
       [] observer.kind = "inspect" -> ObsError(seen.s, to, IF IsAbrupt(seen) THEN seen.c.value ELSE v)
       [] observer.kind = "catch" -> ObsInner(s, observer, v, <<>>)
       [] OTHER -> ObsError(s, to, v)
ObsCompleteFor(s, observer) ==
  LET to == observer.to
      memory == Slots(s, to).memory
      kept == Slots(s, observer.cell).memory
      ended == ObsKeep(s, to, [isOver |-> TRUE])
      s1 == ObsUnwatch(s, to)
      seen == IF observer.complete = Absent THEN Ok(s1, Undefined) ELSE ObsCall(s1, observer.complete, N("VoidFunction"), <<>>)
      array == CreateArrayFromList(s, kept.queue)
      Settle(state, value) == StreamResolve(state, observer.promise, value)
      Refuse(error) == StreamReject(error.s, observer.promise, error.c.value)
  IN CASE observer.kind = "script" -> ObsNotify(s, observer.complete, N("VoidFunction"), <<>>)
       [] observer.kind = "stop" -> s
       [] observer.kind = "flatMap" -> IF ~memory.isBusy /\ memory.queue = <<>> THEN ObsComplete(ended, to) ELSE ended
       [] observer.kind = "switchMap" -> IF memory.inner = Null THEN ObsComplete(ended, to) ELSE ended
       [] observer.kind = "flatInner" ->
            IF memory.queue # <<>> THEN ObsInner(ObsKeep(s, to, [queue |-> Tail(memory.queue)]), [observer EXCEPT !.kind = "flatMap"], Head(memory.queue), <<>>)
            ELSE LET idle == ObsKeep(s, to, [isBusy |-> FALSE]) IN IF memory.isOver THEN ObsComplete(idle, to) ELSE idle
       [] observer.kind = "switchInner" -> IF memory.isOver THEN ObsComplete(s, to) ELSE ObsKeep(s, to, [inner |-> Null])
       [] observer.kind = "inspect" -> IF IsAbrupt(seen) THEN ObsError(seen.s, to, seen.c.value) ELSE ObsComplete(seen.s, to)
       [] observer.kind = "toArray" -> Settle(array.s, Val(array))
       [] observer.kind = "last" -> IF kept.hasValue THEN Settle(s, kept.value) ELSE Refuse(ThrowError(s, "RangeError"))
       [] observer.kind = "first" -> Refuse(ThrowError(s, "RangeError"))
       [] observer.kind = "reduce" -> IF kept.hasValue THEN Settle(s, kept.value) ELSE Refuse(ThrowTypeError(s))
       [] observer.kind = "every" -> Settle(s, True)
       [] observer.kind = "some" -> Settle(s, False)
       [] observer.kind \in {"find", "forEach"} -> Settle(s, Undefined)
       [] OTHER -> ObsComplete(s, to)
\* Drops the abort callback of an inspector.
ObsUnwatch(s, subscriber) ==
  LET signal == Slots(s, subscriber).signal IN SetSlots(s, signal, [algorithms |-> SelectSeq(Slots(s, signal).algorithms, LAMBDA algorithm : algorithm.kind # "inspect")])
\* Maps a value to an inner Observable and subscribes to it, with further signals.
ObsInner(s, observer, v, signals) ==
  LET to == observer.to
      isCatch == observer.kind = "catch"
      memory == Slots(s, to).memory
      r == ObsCall(s, observer.callback, IF isCatch THEN N("CatchCallback") ELSE N("Mapper"), IF isCatch THEN <<v>> ELSE <<v, IntV(memory.index)>>)
      from == ObsFrom(ObsKeep(r.s, to, [index |-> memory.index + 1]), Val(r))
      made == WebNewSignal(from.s)
      own == Slots(from.s, to).signal
      joined == WebAnySignal(made.s, made.v, Append(signals, own))
      inner == [kind |-> CASE isCatch -> "pass" [] observer.kind = "flatMap" -> "flatInner" [] OTHER -> "switchInner", to |-> to, callback |-> observer.callback]
  IN IF IsAbrupt(r) THEN ObsError(r.s, to, r.c.value)
     ELSE IF IsAbrupt(from) THEN ObsError(from.s, to, from.c.value)
     ELSE IF signals = <<>> THEN ObsSubscribe(from.s, Val(from), inner, own) ELSE ObsSubscribe(joined.s, Val(from), inner, Val(joined))

\* The operators that return an Observable.
ObsDerive(s, this, kind, callback) == LET made == ObsMake(s, [kind |-> kind, from |-> this, callback |-> callback]) IN Ok(made.s, made.v)
Observable_map(s, this, a) == ObsDerive(s, this, "map", a[1])
Observable_filter(s, this, a) == ObsDerive(s, this, "filter", a[1])
Observable_flatMap(s, this, a) == ObsDerive(s, this, "flatMap", a[1])
Observable_switchMap(s, this, a) == ObsDerive(s, this, "switchMap", a[1])
Observable_catch(s, this, a) == ObsDerive(s, this, "catch", a[1])
Observable_finally(s, this, a) == ObsDerive(s, this, "finally", a[1])
ObsAmount(s, this, kind, v) ==
  LET amount == IF NumLess(NumFromInt(2147483646), v.value) THEN 2147483647 ELSE NumToInt(v.value)
      made == ObsMake(s, [kind |-> kind, from |-> this, amount |-> amount])
  IN Ok(made.s, made.v)
Observable_take(s, this, a) == ObsAmount(s, this, "take", a[1])
Observable_drop(s, this, a) == ObsAmount(s, this, "drop", a[1])
Observable_takeUntil(s, this, a) ==
  LET notifier == ObsFrom(s, a[1])
      made == ObsMake(notifier.s, [kind |-> "until", from |-> this, notifier |-> Val(notifier)])
  IN IF IsAbrupt(notifier) THEN notifier ELSE Ok(made.s, made.v)
Observable_inspect(s, this, a) ==
  LET given == a[1]
      isCallback == IF given = Absent THEN FALSE ELSE "type" \in DOMAIN given
      Read(name) == IF given = Absent THEN Absent ELSE IF isCallback THEN IF name = "next" THEN given ELSE Absent ELSE IF name \in DOMAIN given THEN given[name] ELSE Absent
      made == ObsMake(s, [kind |-> "inspect", from |-> this, next |-> Read("next"), error |-> Read("error"), complete |-> Read("complete"), begin |-> Read("subscribe"), abort |-> Read("abort")])
  IN Ok(made.s, made.v)
EventTarget_when(s, this, a) ==
  LET options == a[2]
      Read(name, missing) == IF options = Absent THEN missing ELSE IF name \in DOMAIN options THEN options[name] ELSE missing
      made == ObsMake(s, [kind |-> "events", target |-> this, type |-> a[1].value, capture |-> Read("capture", False) = True, passive |-> Read("passive", Null)])
  IN IF ObsIsLive(s, this) THEN Ok(made.s, made.v) ELSE Ok(s, Undefined)

\* The operators that return a promise. All but toArray and last may stop the subscription themselves.
ObsPromise(s, this, kind, callback, memory, options) ==
  LET promise == StreamNewPromise(s)
      given == ObsSignal(options)
      isStopping == kind \notin {"toArray", "last"}
      controller == WebNewSignal(promise.s)
      made == WebNewSignal(controller.s)
      joined == WebAnySignal(made.s, made.v, IF given = Absent THEN <<controller.v>> ELSE <<controller.v, given>>)
      signal == IF isStopping THEN Val(joined) ELSE given
      s1 == IF isStopping THEN joined.s ELSE promise.s
      cell == Alloc(IF signal = Absent THEN s1 ELSE WebAddAbort(s1, signal, [kind |-> "observed", promise |-> promise.v, id |-> 0]), MakeObject(Null, "cell", [memory |-> memory]))
      observer == [kind |-> kind, promise |-> promise.v, cell |-> cell.v, controller |-> controller.v, callback |-> callback]
      isAborted == IF signal = Absent THEN FALSE ELSE WebIsAborted(s1, signal)
  IN IF isAborted THEN Ok(StreamReject(s1, promise.v, Slots(s1, signal).reason), promise.v) ELSE Ok(ObsSubscribe(cell.s, this, observer, signal), promise.v)
Observable_toArray(s, this, a) == ObsPromise(s, this, "toArray", Absent, ObsMemory, a[1])
Observable_forEach(s, this, a) == ObsPromise(s, this, "forEach", a[1], ObsMemory, a[2])
Observable_every(s, this, a) == ObsPromise(s, this, "every", a[1], ObsMemory, a[2])
Observable_first(s, this, a) == ObsPromise(s, this, "first", Absent, ObsMemory, a[1])
Observable_last(s, this, a) == ObsPromise(s, this, "last", Absent, ObsMemory, a[1])
Observable_find(s, this, a) == ObsPromise(s, this, "find", a[1], ObsMemory, a[2])
Observable_some(s, this, a) == ObsPromise(s, this, "some", a[1], ObsMemory, a[2])
Observable_reduce(s, this, a) ==
  ObsPromise(s, this, "reduce", a[1], IF a[2] = Absent THEN ObsMemory ELSE [ObsMemory EXCEPT !.value = a[2], !.hasValue = TRUE], a[3])
