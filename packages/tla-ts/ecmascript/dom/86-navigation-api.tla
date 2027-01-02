\* The navigation API (HTML §7.2.6), whose Navigation object a page gets where a script first asks for it. Its slots are list (its
\* NavigationHistoryEntry objects), at (the index of the current one, from 1), ongoing (its navigate event or Null), tracker and
\* upcoming (the API method tracker of the ongoing navigation, 0 for none, and those of traversals by their keys), trackers (each by
\* its number, [key, info, saved, entry, committed, finished, isPending]), and transition. An entry object's slot entry is its
\* session history entry. A state that no navigation gave is Absent.
NaviOf(s) == WebSlotOr(s, Intrinsic(s, "GlobalObject"), "navigation", Null)
NaviIsOff(s) == LET page == WebPage(s) IN page.isClosed \/ page.isInitial \/ WebUrlOrigin(WebOriginUrl(s)) = <<>>
NaviGet(s, nav, name) == O(s, nav).slots[name]
NaviSet(s, nav, slots) == SetSlots(s, nav, slots)
NaviEntryObject(s, entry) == WebAlloc(s, "NavigationHistoryEntry", [entry |-> entry, listeners |-> <<>>, handlers |-> <<>>])
\* The entries around the current one whose documents have its origin.
NaviNear(s) ==
  LET entries == WebHistoryOf(s)
      at == WebEntryAt(s)
      IsOther(i) == ~NavSameOrigin(entries[i].origin, entries[at].origin)
      before == {i \in 1..at : IsOther(i)}
      after == {i \in at..Len(entries) : IsOther(i)}
      first == IF before = {} THEN 1 ELSE (CHOOSE i \in before : \A j \in before : j <= i) + 1
      last == IF after = {} THEN Len(entries) ELSE (CHOOSE i \in after : \A j \in after : i <= j) - 1
  IN [list |-> SubSeq(entries, first, last), at |-> at - first + 1]
NaviPrevious(s, near, objects) ==
  LET left == WebPage(s).activated
      same == {i \in DOMAIN near.list : near.list[i].id = left.from.id}
      made == NaviEntryObject(s, left.from)
  IN IF (IF left = Absent THEN TRUE ELSE left.from = Absent) THEN [s |-> s, v |-> Null]
     ELSE IF same # {} THEN [s |-> s, v |-> objects[CHOOSE i \in same : TRUE]]
     ELSE IF left.type = "replace" /\ NavSameOrigin(left.from.origin, WebOriginUrl(s)) THEN made ELSE [s |-> s, v |-> Null]
Window_get_navigation(s, this) == IF NaviOf(s) # Null THEN Ok(s, NaviOf(s)) ELSE NaviMake(s)
\* A window that keeps its Navigation for its next document gives it that one's entries.
NaviRenew(s) ==
  LET fresh == NaviMake(s)
      slots == O(fresh.s, Val(fresh)).slots
  IN IF NaviOf(s) = Null THEN s ELSE SetSlots(NaviSet(fresh.s, NaviOf(s), [list |-> slots.list, at |-> slots.at, activation |-> slots.activation]), Intrinsic(s, "GlobalObject"), [navigation |-> NaviOf(s)])
NaviMake(s) ==
  LET near == NaviNear(s)
      Step(acc, entry) == LET one == NaviEntryObject(acc.s, entry) IN [s |-> one.s, v |-> Append(acc.v, one.v)]
      made == IF NaviIsOff(s) THEN [s |-> s, v |-> <<>>] ELSE WebFold(Step, [s |-> s, v |-> <<>>], near.list)
      from == IF NaviIsOff(s) THEN [s |-> made.s, v |-> Null] ELSE NaviPrevious(made.s, near, made.v)
      hasActivation == ~NaviIsOff(s)
      previous == IF hasActivation THEN from ELSE [s |-> made.s, v |-> Null]
      activation == IF hasActivation THEN WebAlloc(previous.s, "NavigationActivation", [from |-> previous.v, entry |-> made.v[near.at], type |-> IF WebPage(s).activated = Absent THEN "push" ELSE WebPage(s).activated.type]) ELSE previous
      nav == WebAlloc(activation.s, "Navigation", [list |-> made.v, at |-> near.at, ongoing |-> Null, tracker |-> 0, upcoming |-> <<>>, trackers |-> <<>>, transition |-> Null,
                                                   activation |-> activation.v, listeners |-> <<>>, handlers |-> <<>>, page |-> s.realmId])
  IN Ok(SetSlots(nav.s, Intrinsic(s, "GlobalObject"), [navigation |-> nav.v]), nav.v)
NaviType(type) == CASE type = "push" -> SV("push") [] type = "replace" -> SV("replace") [] type = "reload" -> SV("reload") [] OTHER -> SV("traverse")
NavigationActivation_get_from(s, this) == Ok(s, O(s, this).slots.from)
NavigationActivation_get_entry(s, this) == Ok(s, O(s, this).slots.entry)
NavigationActivation_get_navigationType(s, this) == Ok(s, NaviType(O(s, this).slots.type))

\* Entries. A key or an id is a UUID that the page can't tell from a random one.
NaviUuid(n) == LET digits == IntUnits(n) IN N("00000000-0000-4000-8000-") \o Repeat(48, 12 - Len(digits)) \o digits
NaviOfObject(s, this) == WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> t, v |-> NaviOf(t)]).v
NaviIsGone(s, this) == WebPageAt(s, WebHomeOf(s, this)).isClosed
NaviIndexOf(s, nav, id) == LET list == NaviGet(s, nav, "list") IN {i \in DOMAIN list : NaviGet(s, list[i], "entry").id = id}
NaviIndex(s, this) ==
  LET found == NaviIndexOf(s, NaviOfObject(s, this), NaviGet(s, this, "entry").id) IN IF NaviIsGone(s, this) \/ found = {} THEN -1 ELSE (CHOOSE i \in found : TRUE) - 1
NaviStateOf(s, saved) == IF saved = Absent THEN Ok(s, Undefined) ELSE LET r == WebDeserializeWith(s, saved) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Val(r).value)
NavigationHistoryEntry_get_url(s, this) ==
  LET entry == NaviGet(s, this, "entry")
      isSame == entry.doc = WebPageAt(s, WebHomeOf(s, this)).document
  IN Ok(s, IF NaviIsGone(s, this) THEN EmptyStr ELSE IF ~isSame /\ entry.how.policy \in {N("no-referrer"), N("origin")} THEN Null ELSE Str(entry.url))
NavigationHistoryEntry_get_key(s, this) == Ok(s, IF NaviIsGone(s, this) THEN EmptyStr ELSE Str(NaviUuid(NaviGet(s, this, "entry").key)))
NavigationHistoryEntry_get_id(s, this) == Ok(s, IF NaviIsGone(s, this) THEN EmptyStr ELSE Str(NaviUuid(NaviGet(s, this, "entry").id)))
NavigationHistoryEntry_get_index(s, this) == Ok(s, IntV(NaviIndex(s, this)))
NavigationHistoryEntry_get_sameDocument(s, this) == Ok(s, Bool(~NaviIsGone(s, this) /\ NaviGet(s, this, "entry").doc = WebPageAt(s, WebHomeOf(s, this)).document))
NavigationHistoryEntry_getState(s, this, a) == IF NaviIsGone(s, this) THEN Ok(s, Undefined) ELSE NaviStateOf(s, NaviGet(s, this, "entry").saved)
Navigation_entries(s, this, a) == CreateArrayFromList(s, IF NaviIsOff(s) THEN <<>> ELSE NaviGet(s, this, "list"))
NaviCurrent(s, nav) == IF NaviIsOff(s) \/ nav = Null THEN Null ELSE IF NaviGet(s, nav, "list") = <<>> THEN Null ELSE NaviGet(s, nav, "list")[NaviGet(s, nav, "at")]
Navigation_get_currentEntry(s, this) == Ok(s, NaviCurrent(s, this))
Navigation_get_canGoBack(s, this) == Ok(s, Bool(~NaviIsOff(s) /\ NaviGet(s, this, "at") > 1))
Navigation_get_canGoForward(s, this) == Ok(s, Bool(~NaviIsOff(s) /\ NaviGet(s, this, "at") < Len(NaviGet(s, this, "list"))))
Navigation_get_transition(s, this) == Ok(s, NaviGet(s, this, "transition"))
Navigation_get_activation(s, this) == Ok(s, NaviGet(s, this, "activation"))
\* Gives an entry another state, both in its object and in the page's history.
NaviSave(s, object, saved) ==
  LET entry == NaviGet(s, object, "entry")
      entries == WebHistoryOf(s)
      at == WebEntryAt(s)
  IN SetWebPage(NaviSet(s, object, [entry |-> [entry EXCEPT !.saved = saved]]),
                [entries |-> [i \in DOMAIN entries |-> IF entries[i].id = entry.id THEN [entries[i] EXCEPT !.saved = saved] ELSE entries[i]], entry |-> at])
Navigation_updateCurrentEntry(s, this, a) ==
  LET current == NaviCurrent(s, this)
      message == WebSerializeStored(s, a[1]["state"])
      fired == WebFireWith(NaviSave(message.s, current, Val(message)), this, "NavigationCurrentEntryChangeEvent", N("currententrychange"), [navigationType |-> Null, from |-> current])
  IN IF current = Null THEN WebThrow(s, "InvalidStateError") ELSE IF IsAbrupt(message) THEN message ELSE Ok(fired.s, Undefined)

\* API method trackers.
NaviTracker(s, nav, id) == NaviGet(s, nav, "trackers")[id]
NaviPutTracker(s, nav, id, tracker) == NaviSet(s, nav, [trackers |-> (id :> tracker) @@ NaviGet(s, nav, "trackers")])
NaviNewTracker(s, nav, key, info, saved, isPending) ==
  LET committed == StreamNewPromise(s)
      finished == StreamNewPromise(committed.s)
      id == WebNextId(StreamHandled(finished.s, finished.v))
  IN [s |-> NaviPutTracker(id.s, nav, id.v, [key |-> key, info |-> info, saved |-> saved, entry |-> Null, committed |-> committed.v, finished |-> finished.v, isPending |-> isPending]), v |-> id.v]
NaviDropTracker(s, nav, id) ==
  LET slots == O(s, nav).slots
      Kept(map) == {key \in DOMAIN map : map[key] # id}
  IN IF slots.tracker = id THEN NaviSet(s, nav, [tracker |-> 0]) ELSE NaviSet(s, nav, [upcoming |-> [key \in Kept(slots.upcoming) |-> slots.upcoming[key]]])
NaviCommitted(s, nav, id, object) ==
  LET tracker == NaviTracker(s, nav, id)
      s1 == NaviPutTracker(s, nav, id, [tracker EXCEPT !.entry = object])
      s2 == IF tracker.saved = <<>> THEN s1 ELSE NaviSave(s1, object, tracker.saved[1])
  IN StreamResolve(s2, tracker.committed, object)
NaviFinished(s, nav, id) == LET tracker == NaviTracker(s, nav, id) IN NaviDropTracker(StreamResolve(s, tracker.finished, tracker.entry), nav, id)
NaviRefused(s, nav, id, reason) ==
  LET tracker == NaviTracker(s, nav, id) IN NaviDropTracker(StreamReject(StreamReject(s, tracker.committed, reason), tracker.finished, reason), nav, id)
NaviResult(s, committed, finished) == LET made == WebRecord(s, <<<<SV("committed"), committed>>, <<SV("finished"), finished>>>>) IN Ok(made.s, made.v)
NaviRefuse(s, reason) ==
  LET committed == StreamRejected(s, reason)
      finished == StreamRejected(committed.s, reason)
  IN NaviResult(finished.s, committed.v, finished.v)
NaviError(s, name) == LET e == WebThrow(s, name) IN NaviRefuse(e.s, e.c.value)
\* The result for a tracker, which is refused where no navigate event took it.
NaviDerived(s, nav, id) ==
  LET tracker == NaviTracker(s, nav, id)
      e == WebException(s, "AbortError", N("Navigation was aborted"))
      s1 == IF tracker.isPending THEN StreamReject(StreamReject(e.s, tracker.committed, e.v), tracker.finished, e.v) ELSE s
  IN NaviResult(s1, tracker.committed, tracker.finished)

\* Aborting (§7.2.6.6).
NaviAbortEvent(s, nav, event, reason) ==
  LET s1 == WebSignalAbort(NaviSet(s, nav, [ongoing |-> Null, tracker |-> 0]), O(s, event).slots.init["signal"], reason)
      tracker == NaviGet(s, nav, "tracker")
      s2 == IF tracker = 0 THEN s1 ELSE NaviRefused(s1, nav, tracker, reason)
      s3 == WebFireWith(s2, nav, "ErrorEvent", N("navigateerror"), WebErrorFields(s, reason)).s
      transition == NaviGet(s3, nav, "transition")
      slots == O(s3, transition).slots
  IN IF transition = Null THEN s3 ELSE NaviSet(StreamReject(StreamReject(s3, slots.committed, reason), slots.finished, reason), nav, [transition |-> Null])
NaviAbort(s, nav) ==
  LET event == NaviGet(s, nav, "ongoing")
      e == WebException(s, "AbortError", N("Navigation was aborted"))
      s1 == IF O(s, event).slots.isDispatched THEN SetSlots(e.s, event, [isCanceled |-> TRUE]) ELSE e.s
  IN NaviAbortEvent(NaviSet(s1, nav, [isFocusMoved |-> FALSE]), nav, event, e.v)
\* Aborts what the current page's navigation API has under way.
NaviAbortAll(s) == LET nav == NaviOf(s) IN IF nav = Null THEN s ELSE IF NaviGet(s, nav, "ongoing") = Null THEN s ELSE NaviAbortAll(NaviAbort(s, nav))
\* The same where the page goes away, whose traversals then end too.
NaviEnd(s) ==
  LET nav == NaviOf(s)
      s1 == NaviAbortAll(s)
      upcoming == NaviGet(s1, nav, "upcoming")
      Refuse(t, id) == LET e == WebException(t, "AbortError", N("Navigation was aborted")) IN NaviRefused(e.s, nav, id, e.v)
  IN IF nav = Null THEN s ELSE WebFold(Refuse, s1, SortNumbers({upcoming[key] : key \in DOMAIN upcoming}))
SortNumbers(set) == IF set = {} THEN <<>> ELSE LET least == CHOOSE x \in set : \A y \in set : x <= y IN <<least>> \o SortNumbers(set \ {least})

\* Firing the navigate event (§7.2.6.10.4), whose result v is FALSE where the navigation doesn't go on. A request is [element, data,
\* saved, classic, tracker, entry, file], where entry is the history entry that a traversal goes to, and Absent for the others.
NaviRequest == [element |-> Null, data |-> Absent, saved |-> Absent, classic |-> <<>>, tracker |-> 0, entry |-> Absent, file |-> Null, isByUser |-> FALSE]
NaviFire(s, type, url, isSame, request) ==
  LET nav == NaviOf(s)
      s1 == IF type = "traverse" THEN s ELSE NaviAbortAll(s)
      calmed == IF request.tracker = 0 THEN s1 ELSE NaviPutTracker(s1, nav, request.tracker, [NaviTracker(s1, nav, request.tracker) EXCEPT !.isPending = FALSE])
      found == IF request.entry = Absent THEN {} ELSE NaviIndexOf(s1, nav, request.entry.id)
      object == IF found = {} THEN Null ELSE NaviGet(s1, nav, "list")[CHOOSE i \in found : TRUE]
      dest == WebAlloc(s1, "NavigationDestination", [url |-> url, entry |-> object, saved |-> IF type = "traverse" /\ object # Null THEN NaviGet(s1, object, "entry").saved ELSE request.saved, isSame |-> isSame])
  IN IF nav = Null THEN [s |-> s, v |-> TRUE]
     ELSE IF NaviIsOff(s1) THEN [s |-> calmed, v |-> ~WebPage(s1).isClosed]
     ELSE NaviFireAt(dest.s, nav, type, dest.v, isSame, object, request)
NaviFireAt(s, nav, type, dest, isSame, object, request) ==
  LET upcoming == NaviGet(s, nav, "upcoming")
      key == IF object = Null THEN 0 ELSE NaviGet(s, object, "entry").key
      isExpected == object # Null /\ key \in DOMAIN upcoming
      id == IF isExpected THEN upcoming[key] ELSE request.tracker
      s1 == IF isExpected THEN NaviSet(s, nav, [upcoming |-> [other \in DOMAIN upcoming \ {key} |-> upcoming[other]]]) ELSE s
      s2 == IF id = 0 THEN s1 ELSE NaviSet(NaviPutTracker(s1, nav, id, [NaviTracker(s1, nav, id) EXCEPT !.isPending = FALSE]), nav, [tracker |-> id])
      url == NaviGet(s, dest, "url")
      old == WebDocumentUrl(s, WebPage(s).document)
      isTop == WebPage(s).container = Null
      signal == WebNewSignal(s2)
      data == IF request.data = Absent THEN [s |-> signal.s, v |-> Null] ELSE WebAlloc(signal.s, "FormData", [entries |-> request.data])
      isHash == request.classic = <<>> /\ isSame /\ WebWriteUrlWithout(url) = WebWriteUrlWithout(old) /\ url.fragment # old.fragment
      isNear == request.element # Null /\ (IF request.element = Null THEN FALSE ELSE WebPageOfNode(s, request.element) # 0 /\ NavIsNear(s, s.realmId, WebPageOfNode(s, request.element)))
      fields == [navigationType |-> NaviType(type), destination |-> dest, canIntercept |-> Bool(WebCanRewrite(old, url) /\ (isSame \/ type # "traverse")), userInitiated |-> Bool(request.isByUser),
                 hashChange |-> Bool(isHash), signal |-> signal.v, formData |-> data.v, downloadRequest |-> request.file, info |-> IF id = 0 THEN Undefined ELSE NaviTracker(s, nav, id).info,
                 hasUAVisualTransition |-> False, sourceElement |-> IF isNear THEN WebRetarget(s, request.element, WebPage(s).document) ELSE Null, bubbles |-> False, composed |-> False, cancelable |-> Bool(type # "traverse" \/ (isTop /\ isSame))]
      event == WebCreateEvent(data.s, "NavigateEvent", N("navigate"), fields)
      s3 == SetSlots(event.s, event.v, [place |-> WebSlotOr(s, WebPage(s).document, "scroll", <<0, 0>>), phaseName |-> "none", early |-> <<>>, late |-> <<>>, focusReset |-> Null, scroll |-> Null, classic |-> request.classic, nav |-> nav, type2 |-> type])
      sent == WebDispatch(NaviSet(s3, nav, [ongoing |-> event.v, isFocusMoved |-> FALSE]), event.v, nav, FALSE)
      slots == O(sent.s, event.v).slots
      isAborted == WebIsAborted(sent.s, signal.v)
      begun == NaviBegin(sent.s, nav, event.v, id)
  IN IF Val(sent) = False THEN [s |-> IF isAborted THEN sent.s ELSE NaviAbort(sent.s, nav), v |-> FALSE]
     ELSE IF slots.phaseName = "none" THEN [s |-> sent.s, v |-> TRUE] ELSE [s |-> begun, v |-> FALSE]
\* What an intercepted navigation does next.
NaviBegin(s, nav, event, id) ==
  LET slots == O(s, event).slots
      committed == StreamNewPromise(s)
      finished == StreamNewPromise(StreamHandled(committed.s, committed.v))
      transition == WebAlloc(StreamHandled(finished.s, finished.v), "NavigationTransition",
                             [type |-> slots.init["navigationType"], from |-> NaviCurrent(s, nav), to |-> slots.init["destination"], committed |-> committed.v, finished |-> finished.v])
      s1 == NaviSet(transition.s, nav, [transition |-> transition.v])
      controller == WebAlloc(s1, "NavigationPrecommitController", [event |-> event])
      asked == NaviCallEach(controller.s, slots.early, <<controller.v>>, <<>>)
  IN IF slots.early = <<>> THEN NaviCommit(s1, nav, event, id) ELSE NaviWait(asked.s, asked.v, [nav |-> nav, event |-> event, id |-> id, isEarly |-> TRUE])
NaviCallEach(s, handlers, args, acc) ==
  IF handlers = <<>> THEN [s |-> s, v |-> acc] ELSE
  LET r == WebLeaveScript(Call(WebEnterCallback(s, Head(handlers), IF args = <<>> THEN N("NavigationInterceptHandler") ELSE N("NavigationPrecommitHandler")), Head(handlers), Undefined, args))
      promise == IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE NaviPromiseOf(r.s, Val(r))
  IN NaviCallEach(promise.s, Tail(handlers), args, Append(acc, promise.v))
NaviPromiseOf(s, v) == LET r == PromiseResolve(s, Intrinsic(s, "Promise"), v) IN IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE [s |-> r.s, v |-> Val(r)]
\* Goes on once every promise is fulfilled, or the first is rejected.
NaviWait(s, promises, data) ==
  LET cell == Alloc(s, MakeObject(Null, "cell", [left |-> Len(promises), isDone |-> FALSE] @@ data)) IN
  WebFold(LAMBDA t, promise : StreamUpon(t, promise, "naviKept", "naviBroken", cell.v), cell.s, promises)
NaviKept(s, cell) ==
  LET slots == O(s, cell).slots
      s1 == SetSlots(s, cell, [left |-> slots.left - 1])
  IN IF slots.isDone \/ slots.left > 1 THEN s1
     ELSE WebInPage(s1, WebHomeOf(s, slots.nav), LAMBDA t : [s |-> IF slots.isEarly THEN NaviCommit(t, slots.nav, slots.event, slots.id) ELSE NaviSucceed(t, slots.nav, slots.event, slots.id)]).s
NaviBroken(s, cell, reason) ==
  LET slots == O(s, cell).slots IN
  IF slots.isDone THEN s ELSE WebInPage(SetSlots(s, cell, [isDone |-> TRUE]), WebHomeOf(s, slots.nav), LAMBDA t : [s |-> NaviFail(t, slots.nav, slots.event, reason)]).s
NaviIsStale(s, event) == WebPage(s).isClosed \/ WebIsAborted(s, O(s, event).slots.init["signal"])
NaviFail(s, nav, event, reason) ==
  IF NaviIsStale(s, event) THEN s ELSE NaviAbortEvent(IF O(s, event).slots.phaseName # "intercepted" THEN NaviFinish(s, nav, event, FALSE) ELSE s, nav, event, reason)
NaviSucceed(s, nav, event, id) ==
  LET s1 == NaviFinish(NaviSet(s, nav, [ongoing |-> Null]), nav, event, TRUE)
      s2 == IF id = 0 THEN s1 ELSE NaviFinished(s1, nav, id)
      s3 == WebFire(s2, nav, N("navigatesuccess")).s
      transition == NaviGet(s3, nav, "transition")
  IN IF NaviIsStale(s, event) THEN s ELSE IF transition = Null THEN s3 ELSE NaviSet(StreamResolve(s3, O(s3, transition).slots.finished, Undefined), nav, [transition |-> Null])
\* Commits an intercepted navigation.
NaviCommit(s, nav, event, id) ==
  LET slots == O(s, event).slots
      dest == O(s, slots.init["destination"]).slots
      s1 == SetSlots(WebEnterScript(s), event, [phaseName |-> "committed"])
      type == slots.type2
      moved == CASE type \in {"push", "replace"} -> NaviMove(s1, dest.url, slots.classic, type, dest.saved)
                 [] type = "reload" -> NaviUpdate(s1, "reload")
                 [] OTHER -> LET top == WebTopPage(s, s.realmId) IN
                             WebInPage(s1, top, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "resume", step |-> NaviGet(s, dest.entry, "entry").step])).s
      transition == NaviGet(moved, nav, "transition")
      s2 == IF transition = Null THEN moved ELSE StreamResolve(moved, O(moved, transition).slots.committed, Undefined)
  IN IF NaviIsStale(s, event) THEN s ELSE WebLeaveScript(Ok(s2, Undefined)).s
\* The URL and history update steps (§7.4.4).
NaviMove(given, url, classic, type, saved) ==
  LET cut == PassageCut(url)
      fresh == WebNextId(given)
      s == IF cut.directive = <<>> THEN given ELSE fresh.s
      doc == WebPage(s).document
      units == WebWriteUrl(cut.url)
      isMoved == type # "replace" /\ WebWriteUrlWithout(cut.url) # WebWriteUrlWithout(WebDocumentUrl(s, doc))
      directive == IF cut.directive # <<>> THEN <<fresh.v, cut.directive>> ELSE IF isMoved THEN PassageStart.state ELSE NavEntry(s).how.directive
      entry == [NavEntry(s) EXCEPT !.how.directive = directive, !.url = units, !.state = IF classic = <<>> THEN @ ELSE classic[1], !.saved = saved]
      s1 == SetSlots(NavPut(TrailCommit(s, units, IF type = "replace" THEN N("replace") ELSE N("push")), entry, type = "replace" \/ WebPage(s).isInitial), doc, [url |-> units] @@ (IF WebDocumentUrl(s, doc).fragment = cut.url.fragment THEN <<>> ELSE [pointed |-> WebTarget(s, doc)]))
      s2 == NoteWebPage(s1, [passage |-> [WebPage(s1).passage EXCEPT !.state = directive]])
  IN NaviUpdate(IF classic = <<>> THEN s2 ELSE WebShowState(s2, classic[1]), type)
\* Drops the entries that a navigation in another frame took out of the session history. HTML doesn't tell of it, and every browser does it.
NaviPruned(s) ==
  LET nav == NaviOf(s)
      slots == O(s, nav).slots
      entries == WebHistoryOf(s)
      IsGone(i) == i > slots.at /\ \A k \in DOMAIN entries : entries[k].id # NaviGet(s, slots.list[i], "entry").id
      gone == SelectSeq([i \in DOMAIN slots.list |-> i], IsGone)
      kept == NaviSet(s, nav, [list |-> SelectSeq(slots.list, LAMBDA object : \A k \in DOMAIN gone : slots.list[gone[k]] # object)])
  IN WebFold(LAMBDA t, i : WebFire(t, slots.list[i], N("dispose")).s, kept, gone)
\* Updates the entries for a navigation in the same document.
NaviUpdate(s, type) ==
  LET nav == NaviOf(s)
      slots == O(s, nav).slots
      at == slots.at
      old == slots.list[at]
      found == NaviIndexOf(s, nav, NavEntry(s).id)
      made == NaviEntryObject(s, NavEntry(s))
      changed == CASE type = "traverse" -> NaviSet(s, nav, [at |-> CHOOSE i \in found : TRUE])
                   [] type = "push" -> NaviSet(made.s, nav, [list |-> Append(SubSeq(slots.list, 1, at), made.v), at |-> at + 1])
                   [] type = "replace" -> NaviSet(made.s, nav, [list |-> [slots.list EXCEPT ![at] = made.v]])
                   [] OTHER -> s
      gone == CASE type = "push" -> SubSeq(slots.list, at + 1, Len(slots.list)) [] type = "replace" -> <<old>> [] OTHER -> <<>>
      told == IF slots.tracker = 0 THEN changed ELSE NaviCommitted(changed, nav, slots.tracker, NaviCurrent(changed, nav))
      event == slots.ongoing
      fired == WebFireWith(WebEnterScript(told), nav, "NavigationCurrentEntryChangeEvent", N("currententrychange"), [navigationType |-> NaviType(type), from |-> old])
      disposed == WebFold(LAMBDA t, object : WebFire(t, object, N("dispose")).s, fired.s, gone)
      called == NaviCallEach(disposed, O(disposed, event).slots.late, <<>>, <<>>)
      none == StreamResolved(called.s, Undefined)
      promises == IF called.v = <<>> THEN <<none.v>> ELSE called.v
      waited == NaviWait(IF called.v = <<>> THEN none.s ELSE called.s, promises, [nav |-> nav, event |-> event, id |-> slots.tracker, isEarly |-> FALSE])
  IN IF nav = Null THEN s ELSE IF NaviIsOff(s) \/ slots.list = <<>> \/ (type = "traverse" /\ found = {}) THEN s
     ELSE WebLeaveScript(Ok(IF event = Null THEN disposed ELSE waited, Undefined)).s
NaviFinish(s, nav, event, isKept) ==
  LET slots == O(s, event).slots
      doc == WebPage(s).document
      marked == SelectSeq(WebDescendants(s, doc), LAMBDA x : WebIs(s, x, "Element") /\ WebAttrAt(s, x, Null, N("autofocus")) # 0 /\ WebFocusArea(s, x) # Null)
      auto == IF marked = <<>> THEN Null ELSE marked[1]
      isReset == ~NaviGet(s, nav, "isFocusMoved") /\ slots.focusReset # SV("manual")
      s1 == NaviSet(IF ~isReset THEN s ELSE IF auto # Null THEN WebFocusOn(s, auto, <<<<>>>>).s ELSE FocusMarked(s, IF WebBody(s, doc) = Null THEN WebDocumentElement(s, doc) ELSE WebBody(s, doc)), nav, [isFocusMoved |-> FALSE])
      s2 == IF isKept /\ slots.phaseName = "committed" /\ slots.scroll # SV("manual") THEN HeldProcess(s1, event) ELSE s1
  IN IF slots.phaseName \in {"none", "finished"} THEN s
     ELSE IF slots.phaseName = "intercepted" THEN SetSlots(s, event, [phaseName |-> "finished"]) ELSE SetSlots(s2, event, [phaseName |-> "finished"])

\* Members of the event and of what it holds.
NavigateEvent_get_navigationType(s, this) == Ok(s, WebSlotOr(s, this, "shownType", O(s, this).slots.init["navigationType"]))
NavigateEvent_get_info(s, this) == LET init == O(s, this).slots.init IN Ok(s, WebSlotOr(s, this, "shownInfo", IF "info" \in DOMAIN init THEN init["info"] ELSE Undefined))
NaviCheck(s, event) ==
  LET slots == O(s, event).slots IN
  CASE NaviIsGone(s, event) -> WebThrow(s, "InvalidStateError") [] ~slots.isTrusted -> WebThrow(s, "SecurityError")
    [] slots.isCanceled -> WebThrow(s, "InvalidStateError") [] OTHER -> Ok(s, Undefined)
NavigateEvent_intercept(s, this, a) ==
  LET checked == NaviCheck(s, this)
      slots == O(s, this).slots
      options == a[1]
      Of(name) == IF name \in DOMAIN options THEN <<options[name]>> ELSE <<>>
      early == Of("precommitHandler")
  IN IF IsAbrupt(checked) THEN checked ELSE IF slots.init["canIntercept"] = False THEN WebThrow(s, "SecurityError")
     ELSE IF ~slots.isDispatched \/ (early # <<>> /\ ~slots.cancelable) THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(SetSlots(s, this, [phaseName |-> "intercepted", early |-> slots.early \o early, late |-> slots.late \o Of("handler"),
                                focusReset |-> IF "focusReset" \in DOMAIN options THEN options["focusReset"] ELSE slots.focusReset, scroll |-> IF "scroll" \in DOMAIN options THEN options["scroll"] ELSE slots.scroll]), Undefined)
NavigateEvent_scroll(s, this, a) ==
  LET checked == NaviCheck(s, this) IN
  IF IsAbrupt(checked) THEN checked ELSE IF O(s, this).slots.phaseName # "committed" THEN WebThrow(s, "InvalidStateError") ELSE Ok(HeldProcess(s, this), Undefined)
NavigationPrecommitController_addHandler(s, this, a) ==
  LET event == O(s, this).slots.event
      checked == NaviCheck(s, event)
  IN IF IsAbrupt(checked) THEN checked ELSE IF O(s, event).slots.phaseName # "intercepted" THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(SetSlots(s, event, [late |-> Append(O(s, event).slots.late, a[1])]), Undefined)
NavigationPrecommitController_redirect(s, this, a) ==
  LET event == O(s, this).slots.event
      slots == O(s, event).slots
      options == a[2]
      checked == NaviCheck(s, event)
      doc == WebPage(s).document
      url == WebEncodingParse(s, doc, a[1].value)
      type == IF "history" \in DOMAIN options /\ options["history"] # SV("auto") THEN options["history"] ELSE NaviType(slots.type2)
      hasState == "state" \in DOMAIN options
      message == IF hasState THEN WebSerializeStored(s, options["state"]) ELSE Ok(s, Absent)
      dest == slots.init["destination"]
      tracker == NaviGet(s, slots.nav, "tracker")
      s1 == IF hasState THEN SetSlots(message.s, dest, [saved |-> Val(message)]) ELSE s
      s2 == IF hasState /\ tracker # 0 THEN NaviPutTracker(s1, slots.nav, tracker, [NaviTracker(s1, slots.nav, tracker) EXCEPT !.saved = <<Val(message)>>]) ELSE s1
      s3 == SetSlots(SetSlots(s2, dest, [url |-> url.url]), event, [shownType |-> type, type2 |-> IF type = SV("push") THEN "push" ELSE "replace"])
  IN IF IsAbrupt(checked) THEN checked ELSE IF slots.phaseName # "intercepted" \/ slots.type2 \notin {"push", "replace"} THEN WebThrow(s, "InvalidStateError")
     ELSE IF ~url.ok THEN WebThrow(s, "SyntaxError") ELSE IF ~WebCanRewrite(WebDocumentUrl(s, doc), url.url) THEN WebThrow(s, "SecurityError")
     ELSE IF IsAbrupt(message) THEN message ELSE Ok(IF "info" \in DOMAIN options THEN SetSlots(s3, event, [shownInfo |-> options["info"]]) ELSE s3, Undefined)
NavigationDestination_get_url(s, this) == Ok(s, Str(WebWriteUrl(O(s, this).slots.url)))
NavigationDestination_get_key(s, this) == LET object == O(s, this).slots.entry IN IF object = Null THEN Ok(s, EmptyStr) ELSE NavigationHistoryEntry_get_key(s, object)
NavigationDestination_get_id(s, this) == LET object == O(s, this).slots.entry IN IF object = Null THEN Ok(s, EmptyStr) ELSE NavigationHistoryEntry_get_id(s, object)
NavigationDestination_get_index(s, this) == LET object == O(s, this).slots.entry IN IF object = Null THEN Ok(s, IntV(-1)) ELSE NavigationHistoryEntry_get_index(s, object)
NavigationDestination_get_sameDocument(s, this) == Ok(s, Bool(O(s, this).slots.isSame))
NavigationDestination_getState(s, this, a) == NaviStateOf(s, O(s, this).slots.saved)
NavigationTransition_get_navigationType(s, this) == Ok(s, O(s, this).slots.type)
NavigationTransition_get_from(s, this) == Ok(s, O(s, this).slots.from)
NavigationTransition_get_to(s, this) == Ok(s, O(s, this).slots.to)
NavigationTransition_get_committed(s, this) == Ok(s, O(s, this).slots.committed)
NavigationTransition_get_finished(s, this) == Ok(s, O(s, this).slots.finished)

\* Starting navigations (§7.2.6.5).
NaviInfo(options) == IF "info" \in DOMAIN options THEN options["info"] ELSE Undefined
NaviIsBusy(s) == WebPage(s).isClosed \/ WebPage(s).isUnloading
Navigation_navigate(s, this, a) ==
  LET options == a[2]
      doc == WebPage(s).document
      url == WebParseUrl(a[1].value, WebBaseUrl(s, doc))
      history == options["history"]
      isPush == history = SV("push") /\ (url.url.scheme = N("javascript") \/ WebPage(s).isInitial)
      message == IF "state" \in DOMAIN options THEN WebSerializeStored(s, options["state"]) ELSE Ok(s, Absent)
      tracker == NaviNewTracker(message.s, this, 0, NaviInfo(options), <<Val(message)>>, ~NaviIsOff(message.s))
      how == [NavPlain EXCEPT !.isReplacing = history = SV("replace"), !.isPushing = history = SV("push"), !.saved = Val(message), !.tracker = tracker.v]
  IN CASE ~url.ok -> NaviError(s, "SyntaxError")
       [] isPush \/ url.url.scheme = N("javascript") -> NaviError(s, "NotSupportedError")
       [] IsAbrupt(message) -> NaviRefuse(message.s, message.c.value)
       [] NaviIsBusy(message.s) -> NaviError(message.s, "InvalidStateError")
       [] OTHER -> NaviDerived(NavGo(tracker.s, s.realmId, url.url, how), this, tracker.v)
Navigation_reload(s, this, a) ==
  LET options == a[1]
      current == NaviCurrent(s, this)
      message == IF "state" \in DOMAIN options THEN WebSerializeStored(s, options["state"]) ELSE Ok(s, IF current = Null THEN Absent ELSE NaviGet(s, current, "entry").saved)
      tracker == NaviNewTracker(message.s, this, 0, NaviInfo(options), <<Val(message)>>, ~NaviIsOff(message.s))
  IN IF IsAbrupt(message) THEN NaviRefuse(message.s, message.c.value) ELSE IF NaviIsBusy(message.s) THEN NaviError(message.s, "InvalidStateError")
     ELSE NaviDerived(NavReloadWith(tracker.s, Val(message), tracker.v), this, tracker.v)
\* Goes to the entry with a key.
NaviTraverse(s, this, key, options) ==
  LET upcoming == NaviGet(s, this, "upcoming")
      current == NaviCurrent(s, this)
      tracker == NaviNewTracker(s, this, key, NaviInfo(options), <<>>, FALSE)
      s1 == NaviSet(tracker.s, this, [upcoming |-> (key :> tracker.v) @@ upcoming])
      top == WebTopPage(s, s.realmId)
      later == WebInPage(s1, top, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "traverseTo", page |-> s.realmId, nav |-> this, key |-> key, tracker |-> tracker.v])).s
      same == StreamResolved(s, current)
      other == StreamResolved(same.s, current)
  IN IF NaviIsBusy(s) THEN NaviError(s, "InvalidStateError") ELSE IF key = NaviGet(s, current, "entry").key THEN NaviResult(other.s, same.v, other.v)
     ELSE IF key \in DOMAIN upcoming THEN NaviDerived(s, this, upcoming[key]) ELSE NaviDerived(later, this, tracker.v)
NaviRunTraverse(s, task) ==
  LET entries == WebInPage(s, task.page, LAMBDA t : [s |-> t, v |-> WebHistoryOf(t)]).v
      found == {i \in DOMAIN entries : entries[i].key = task.key}
      at == WebInPage(s, task.page, LAMBDA t : [s |-> t, v |-> WebEntryAt(t)]).v
      Refuse(t, name) == LET e == WebThrow(t, name) IN [s |-> NaviRefused(e.s, task.nav, task.tracker, e.c.value)]
  IN IF WebPageAt(s, task.page).isClosed THEN s
     ELSE IF found \subseteq {at} THEN WebInPage(s, task.page, LAMBDA t : Refuse(t, "InvalidStateError")).s
     ELSE LET step == entries[CHOOSE i \in found : TRUE].step IN
          IF NavMayReach(s, task.page, step) THEN NaviTurned(NavTraverseTo(s, step, task.page, TRUE), task) ELSE WebInPage(s, task.page, LAMBDA t : Refuse(t, "SecurityError")).s
\* Refuses the traversal of a frame whose top page canceled it.
NaviTurned(s, task) ==
  LET above == O(s, WebWindowAt(s, s.realmId)).slots
      isOngoing == IF "navigation" \in DOMAIN above THEN NaviGet(s, above.navigation, "ongoing") # Null ELSE FALSE
      Refuse(t) == LET e == WebException(t, "AbortError", N("Navigation was aborted")) IN [s |-> NaviRefused(e.s, task.nav, task.tracker, e.v)]
  IN IF WebPageAt(s, task.page).isClosed \/ isOngoing \/ task.key \notin DOMAIN NaviGet(s, task.nav, "upcoming") THEN s ELSE WebInPage(s, task.page, Refuse).s
NaviSide(s, this, delta, options) ==
  LET at == NaviGet(s, this, "at") + delta
      list == NaviGet(s, this, "list")
  IN IF list = <<>> \/ at \notin DOMAIN list THEN NaviError(s, "InvalidStateError") ELSE NaviTraverse(s, this, NaviGet(s, list[at], "entry").key, options)
Navigation_back(s, this, a) == NaviSide(s, this, -1, a[1])
Navigation_forward(s, this, a) == NaviSide(s, this, 1, a[1])
Navigation_traverseTo(s, this, a) ==
  LET list == NaviGet(s, this, "list")
      found == {i \in DOMAIN list : NaviUuid(NaviGet(s, list[i], "entry").key) = a[1].value}
  IN IF found = {} THEN NaviError(s, "InvalidStateError") ELSE NaviTraverse(s, this, NaviGet(s, list[CHOOSE i \in found : TRUE], "entry").key, a[2])
