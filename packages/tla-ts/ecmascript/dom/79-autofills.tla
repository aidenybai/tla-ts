\* The autofill event (Autofill Event). The user has no saved data, so only script makes events, and a refill finds nothing to fill in.
\* How long after an event a page may ask for a refill, in milliseconds.
RefillLimit == NumFromInt(1000)
AutofillEvent_new(s, this, a) ==
  LET Step(got, entry) == LET made == WebOfDictionary(got.s, "AutofillValueEntry", entry) IN [s |-> made.s, list |-> Append(got.list, made.v)]
      made == WebFold(Step, [s |-> s, list |-> <<>>], a[2]["autofillValues"])
      values == WebFrozenArray(made.s, made.list)
      refill == WebStep(values.s, "refill", [event |-> this])
  IN WebEventNew(SetSlots(refill.s, this, [values |-> Val(values), refill |-> IF a[2]["allowRefill"] = True THEN refill.v ELSE Null, isRefilling |-> FALSE]), this, a)
WebSlots_AutofillEvent == {"refill"}
AutofillEvent_get_autofillValues(s, this) == Ok(s, O(s, this).slots.values)
RefillAsk(s, event) ==
  LET slots == O(s, event).slots
      isLate == NumLess(RefillLimit, NumSub(WebNowNumber(s), slots.time))
      promise == StreamNewPromise(s)
      refused == WebRejectedWith(s, "InvalidStateError")
      s1 == SetSlots(promise.s, event, [isRefilling |-> TRUE])
  IN IF isLate \/ slots.isRefilling THEN refused ELSE Ok(WebAddTimer(s1, PosZero, [kind |-> "device", step |-> "refill", promise |-> promise.v]).s, promise.v)
RefillRun(s, task) ==
  LET values == WebFrozenArray(s, <<>>)
      event == WebCreateEvent(values.s, "AutofillEvent", N("autofill"), <<>>)
      ready == SetSlots(event.s, event.v, [values |-> Val(values), refill |-> Null])
  IN StreamResolve(WebDispatch(ready, event.v, WebPage(s).document, FALSE).s, task.promise, Undefined)
