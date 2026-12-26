\* Crash reports (https://wicg.github.io/crash-reporting/#crash-report-storage). No page crashes, so nothing reads what a page stores for its report.
CrashMost == NumFromInt(5242880)
Window_get_crashReport(s, this) ==
  LET id == WebHomeOf(s, this) IN IF ~DeviceIsLive(s, id) THEN Ok(s, Null) ELSE WebSame(s, this, "crashReport", "CrashReportContext", [realm |-> id, size |-> Absent, isReady |-> FALSE, pairs |-> <<>>])
CrashReportContext_initialize(s, this, a) ==
  LET promise == StreamNewPromise(SetSlots(s, this, [size |-> a[1].value]))
  IN IF ~DeviceIsLive(s, WebHomeOf(s, this)) \/ O(s, this).slots.size # Absent THEN WebRejectedWith(s, "InvalidStateError") ELSE IF NumLess(CrashMost, a[1].value) THEN WebRejectedWith(s, "NotAllowedError")
     ELSE Ok(WebAddTimer(promise.s, PosZero, [kind |-> "device", step |-> "crashReady", report |-> this, promise |-> promise.v]).s, promise.v)
CrashReady(s, task) == StreamResolve(SetSlots(s, task.report, [isReady |-> TRUE]), task.promise, Undefined)
CrashIsOpen(s, this) == DeviceIsLive(s, WebHomeOf(s, this)) /\ O(s, this).slots.isReady
CrashWithout(pairs, key) == SelectSeq(pairs, LAMBDA pair : pair[1] # key)
CrashText(pairs) == <<123>> \o JoinUnits([i \in DOMAIN pairs |-> QuoteJSONString(pairs[i][1]) \o <<58>> \o QuoteJSONString(pairs[i][2])] \o <<>>, <<44>>) \o <<125>>
CrashReportContext_set(s, this, a) ==
  LET slots == O(s, this).slots
      others == CrashWithout(slots.pairs, a[1].value)
      pairs == Append(others, <<a[1].value, a[2].value>>)
      isLarge == NumLess(slots.size, NumFromInt(Len(WebUtf8Encode(CrashText(pairs)))))
  IN IF ~CrashIsOpen(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF isLarge THEN WebThrow(SetSlots(s, this, [pairs |-> others]), "NotAllowedError") ELSE Ok(SetSlots(s, this, [pairs |-> pairs]), Undefined)
CrashReportContext_delete(s, this, a) ==
  IF ~CrashIsOpen(s, this) THEN WebThrow(s, "InvalidStateError") ELSE Ok(SetSlots(s, this, [pairs |-> CrashWithout(O(s, this).slots.pairs, a[1].value)]), Undefined)
