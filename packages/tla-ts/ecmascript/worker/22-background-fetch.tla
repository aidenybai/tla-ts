\* Background Fetch, https://wicg.github.io/background-fetch. The agent's hauls holds every background fetch, each [id, reg, page, records, total,
\* uploadTotal, uploaded, result, reason, isOpen, isActive, objects]: its registration, the page that asked, whose policies its requests follow, whether its records
\* are available, whether it is one of the registration's active ones, and its object in each page, as [page, object]. A record is
\* [item, body, plan, answer, bytes, result, readers]: the request as an item of the Cache API, its body, the request to send, the response so far, how it
\* ended, and the cells of the objects that wait for more, each with its page. The user neither pauses nor clicks one, and the host shows no title.
Hauls(s) == WebState(s).hauls
SetHaul(s, n, fields) == SetWebState(s, [hauls |-> [Hauls(s) EXCEPT ![n] = fields @@ @]])
SetHaulRecord(s, n, i, fields) == SetHaul(s, n, [records |-> [Hauls(s)[n].records EXCEPT ![i] = fields @@ @]])
HaulLater(s, page, delay, task) == EnterRealm(WebAddTimer(EnterRealm(s, page), NumFromInt(delay), [kind |-> "serve", step |-> "haul"] @@ task).s, s.realmId)
HaulFind(s, reg, id) ==
  LET found == {n \in DOMAIN Hauls(s) : Hauls(s)[n].reg = reg /\ Hauls(s)[n].id = id /\ Hauls(s)[n].isActive} IN IF found = {} THEN 0 ELSE CHOOSE n \in found : TRUE
HaulSize(haul) == WebFold(LAMBDA sum, one : sum + Len(one.bytes), 0, haul.records)
HaulNews(haul) ==
  [uploaded |-> IntV(haul.uploaded), downloaded |-> IntV(HaulSize(haul)), result |-> Str(haul.result), failureReason |-> Str(haul.reason)]
\* Get a BackgroundFetchRegistration instance (§5.5) in the current page.
HaulObject(s, n) ==
  LET haul == Hauls(s)[n]
      known == SelectSeq(haul.objects, LAMBDA one : one.page = s.realmId)
      made == WebAlloc(s, "BackgroundFetchRegistration", DeviceTarget @@ HaulNews(haul) @@
                [haul |-> n, realm |-> s.realmId, id |-> haul.id, uploadTotal |-> IntV(haul.uploadTotal), downloadTotal |-> Num(haul.total), recordsAvailable |-> Bool(haul.isOpen)])
  IN IF known # <<>> THEN [s |-> s, v |-> known[1].object] ELSE [s |-> SetHaul(made.s, n, [objects |-> Append(haul.objects, [page |-> s.realmId, object |-> made.v])]), v |-> made.v]
\* Update background fetch instances (§5.3).
HaulTell(s, n) ==
  LET haul == Hauls(s)[n] IN
  WebFold(LAMBDA t, one : HaulLater(t, one.page, 0, [op |-> "tell", object |-> one.object, news |-> HaulNews(haul), isOpen |-> haul.isOpen]), s, haul.objects)
HaulTold(s, task) ==
  LET slots == Slots(s, task.object)
      s1 == IF task.isOpen THEN s ELSE SetSlots(s, task.object, [recordsAvailable |-> False])
  IN IF slots.result # EmptyStr \/ \A name \in DOMAIN task.news : slots[name] = task.news[name] THEN s1 ELSE WebFire(SetSlots(s1, task.object, task.news), task.object, N("progress")).s
\* Tells those who read a record of its state.
HaulShow(s, n, i) ==
  LET one == Hauls(s)[n].records[i]
      state == [answer |-> one.answer, bytes |-> one.bytes, result |-> one.result]
      told == WebFold(LAMBDA t, reader : HaulLater(t, reader.page, 0, [op |-> "read", cell |-> reader.cell, state |-> state]), s, one.readers)
  IN IF one.result = <<>> THEN told ELSE SetHaulRecord(told, n, i, [readers |-> <<>>])

\* Perform a background fetch (§5.1). The reason is the first failure of a record.
HaulSettle(s, n, i, result) ==
  LET haul == Hauls(s)[n]
      s1 == HaulShow(SetHaulRecord(s, n, i, [result |-> result]), n, i)
      s2 == IF haul.reason # <<>> \/ result = N("success") THEN s1 ELSE SetHaul(s1, n, [reason |-> result])
      isLast == \A j \in DOMAIN haul.records : j = i \/ haul.records[j].result # <<>>
  IN IF haul.records[i].result # <<>> THEN s ELSE IF isLast THEN HaulEnd(s2, n) ELSE IF result = N("download-total-exceeded") THEN HaulStop(s2, n) ELSE HaulTell(s2, n)
HaulStop(s, n) ==
  WebFold(LAMBDA t, i : IF Hauls(t)[n].records[i].result = <<>> THEN HaulSettle(t, n, i, N("aborted")) ELSE t, s, [i \in DOMAIN Hauls(s)[n].records |-> i] \o <<>>)
HaulEnd(s, n) ==
  LET haul == Hauls(s)[n]
      reason == IF haul.isActive THEN haul.reason ELSE N("aborted")
      s1 == HaulTell(SetHaul(s, n, [isActive |-> FALSE, reason |-> reason, result |-> IF reason = <<>> THEN N("success") ELSE N("failure")]), n)
      Fire(t) == HaulObject(t, n)
      object == WebInPage(s1, RegPage(s1, haul.reg), Fire)
      name == CASE reason = <<>> -> N("backgroundfetchsuccess") [] reason = N("aborted") -> N("backgroundfetchabort") [] OTHER -> N("backgroundfetchfail")
  IN IF RegActive(s, haul.reg) = 0 THEN s1
     ELSE RegFire(object.s, haul.reg, IF reason = N("aborted") THEN "BackgroundFetchEvent" ELSE "BackgroundFetchUpdateUIEvent", name, [registration |-> object.v], [kind |-> "haul", haul |-> n])
\* The records are available until the event is over.
HaulOver(s, n) == LET s1 == HaulTell(SetHaul(s, n, [isOpen |-> FALSE]), n) IN SetHaul(s1, n, [objects |-> <<>>])

\* The first and last byte and the whole length, or Absent, that a Content-Range names.
\* Deviation from Background Fetch: its grammar starts with "bytes=", but the header's value with "bytes " (RFC 9110 §14.4).
HaulRange(list) ==
  LET value == FetchGet(list, N("content-range"))
      dash == WebFirstOf(value, {45}, 7)
      slash == WebFirstOf(value, {47}, dash)
      first == WebDigitsOf(SubSeq(value, 7, dash - 1))
      last == WebDigitsOf(SubSeq(value, dash + 1, slash - 1))
      whole == WebFrom(value, slash + 1)
      size == WebDigitsOf(whole)
  IN IF value = Absent THEN Absent ELSE IF ~FetchStarts(WebLower(value), N("bytes ")) \/ slash > Len(value) THEN Absent
     ELSE IF first < 0 \/ last < 0 \/ (size < 0 /\ whole # <<42>>) THEN Absent ELSE [first |-> first, last |-> last, size |-> IF size < 0 THEN Absent ELSE size]
\* Validate a partial response (§5.6).
HaulIsFit(list, start, old) ==
  LET range == HaulRange(list)
      was == IF old = Absent THEN Absent ELSE IF old.status = 206 THEN HaulRange(old.list) ELSE Absent
  IN /\ range # Absent /\ (IF range = Absent THEN FALSE ELSE range.first = start)
     /\ (IF old = Absent THEN TRUE ELSE \A name \in {N("etag"), N("last-modified")} : FetchHas(old.list, name) => FetchGet(old.list, name) = FetchGet(list, name))
     /\ (IF was = Absent THEN TRUE ELSE was.size = Absent \/ was.size = range.size)
\* Complete a record (§5.2). A partial response that ends early makes the next request ask for the rest.
HaulAsk(s, task) ==
  LET one == Hauls(s)[task.haul].records[task.at]
      start == Len(one.bytes)
      plan == IF start = 0 THEN one.plan ELSE [one.plan EXCEPT !.list = FetchPut(@, N("Range"), N("bytes=") \o IntUnits(start) \o <<45>>)]
      got == NetFetch(SetWebState(s, [netDelay |-> 0]), plan)
  IN IF one.result # <<>> THEN s ELSE HaulLater(SetWebState(got.s, [netDelay |-> WebState(s).netDelay]), s.realmId, WebState(got.s).netDelay, [task EXCEPT !.op = "answer"] @@ [r |-> got.r, start |-> start])
HaulAnswered(s, task) ==
  LET n == task.haul
      i == task.at
      r == task.r
      one == Hauls(s)[n].records[i]
      sent == SetHaul(s, n, [uploaded |-> Hauls(s)[n].uploaded + (IF task.start # 0 \/ one.plan.body = Absent THEN 0 ELSE Len(one.plan.body))])
      isMore == r.status = 206 /\ task.start # 0
      left == IF task.start = 0 \/ isMore THEN sent ELSE HaulShow(SetHaulRecord(sent, n, i, [result |-> N("redundant")]), n, i)
      kept == IF isMore THEN left ELSE HaulShow(SetHaulRecord(left, n, i, [answer |-> r, bytes |-> <<>>, result |-> <<>>]), n, i)
      rest == IF r.rest = Absent THEN [parts |-> <<>>, end |-> [at |-> 0, kind |-> "close"]] ELSE r.rest
      part == [task EXCEPT !.op = "part"]
      first == HaulPart(kept, part @@ [bytes |-> IF r.bytes = Absent THEN <<>> ELSE r.bytes])
      more == WebFold(LAMBDA t, x : HaulLater(t, s.realmId, x.at, part @@ [bytes |-> x.bytes]), first, rest.parts)
      end == [task EXCEPT !.op = "end"] @@ [isError |-> rest.end.kind = "error"]
  IN IF one.result # <<>> THEN s ELSE IF r.kind = "error" THEN HaulSettle(s, n, i, N("fetch-error"))
     ELSE IF r.status = 206 /\ ~HaulIsFit(r.inner.list, task.start, one.answer) THEN HaulSettle(s, n, i, N("fetch-error"))
     ELSE IF rest.end.kind = "never" THEN more ELSE IF r.rest = Absent THEN HaulDone(first, end) ELSE HaulLater(more, s.realmId, rest.end.at, end)
HaulPart(s, task) ==
  LET haul == Hauls(s)[task.haul]
      one == haul.records[task.at]
      isOver == ~NumIsZero(haul.total) /\ NumLess(haul.total, NumFromInt(HaulSize(haul) + Len(task.bytes)))
      kept == SetHaulRecord(s, task.haul, task.at, [bytes |-> one.bytes \o task.bytes])
  IN IF one.result # <<>> THEN s ELSE IF isOver THEN HaulSettle(s, task.haul, task.at, N("download-total-exceeded")) ELSE HaulTell(HaulShow(kept, task.haul, task.at), task.haul)
HaulDone(s, task) ==
  LET one == Hauls(s)[task.haul].records[task.at]
      Settle(result) == HaulSettle(s, task.haul, task.at, result)
      size == HaulRange(task.r.inner.list).size
  IN IF one.result # <<>> THEN s ELSE IF task.isError THEN Settle(N("fetch-error"))
     ELSE IF task.r.status = 206 THEN IF size = Len(one.bytes) THEN Settle(N("success")) ELSE HaulLater(s, s.realmId, 0, [op |-> "ask", haul |-> task.haul, at |-> task.at])
     ELSE Settle(IF task.r.status \in 200..299 THEN N("success") ELSE N("bad-status"))

\* What fetch() collects before its background fetch starts, in a cell: [reg, id, total, promise, requests, bodies, left].
HaulBegin(s, cell) ==
  LET slots == Slots(s, cell)
      e == StreamTypeError(s)
      Record(i) ==
        LET request == Slots(s, slots.requests[i]) IN
        [item |-> [request |-> [name \in CacheRequestSlots |-> request[name]], list |-> CacheHeaders(s, slots.requests[i])], body |-> slots.bodies[i],
         plan |-> [isUnserved |-> TRUE] @@ [FetchPlan(s, slots.requests[i], slots.bodies[i]) EXCEPT !.keepalive = TRUE, !.mayHold = FALSE], answer |-> Absent, bytes |-> <<>>, result |-> <<>>, readers |-> <<>>]
      size == WebFold(LAMBDA sum, body : sum + (IF body = Absent THEN 0 ELSE Len(body)), 0, slots.bodies)
      haul == [id |-> slots.id, reg |-> slots.reg, page |-> s.realmId, records |-> [i \in DOMAIN slots.requests |-> Record(i)] \o <<>>, total |-> slots.total, uploadTotal |-> size, uploaded |-> 0,
               result |-> <<>>, reason |-> <<>>, isOpen |-> TRUE, isActive |-> TRUE, objects |-> <<>>]
  IN IF slots.left > 0 THEN s ELSE IF HaulFind(s, slots.reg, slots.id) # 0 THEN StreamReject(e.s, slots.promise, e.v)
     ELSE HaulLater(SetWebState(s, [hauls |-> Append(Hauls(s), haul)]), s.realmId, 0, [op |-> "start", haul |-> Len(Hauls(s)) + 1, promise |-> slots.promise])
HaulStarted(s, task) ==
  LET object == HaulObject(s, task.haul)
      Ask(t, i) == HaulLater(t, s.realmId, 0, [op |-> "ask", haul |-> task.haul, at |-> i])
  IN WebFold(Ask, StreamResolve(object.s, task.promise, object.v), [i \in DOMAIN Hauls(s)[task.haul].records |-> i] \o <<>>)
HaulStep(s, m, data, v) ==
  LET slots == Slots(s, data[1])
      e == StreamTypeError(s)
  IN IF m = "haulUnread" THEN StreamReject(e.s, slots.promise, e.v) ELSE HaulBegin(SetSlots(s, data[1], [left |-> slots.left - 1, bodies |-> [slots.bodies EXCEPT ![data[2]] = v.item]]), data[1])
ServiceWorkerRegistration_get_backgroundFetch(s, this) == RegManager(s, this, "backgroundFetch", "BackgroundFetchManager")
BackgroundFetchManager_fetch(s, this, a) ==
  LET reg == Slots(s, this).reg
      given == IF "type" \notin DOMAIN a[2] THEN <<a[2]>> ELSE IF a[2].type = "sequence" THEN a[2].items ELSE <<a[2]>>
      Make(acc, v) == IF IsAbrupt(acc) THEN acc ELSE LET r == FetchStart(acc.s, <<v, <<>>>>) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Append(Val(acc), Val(r)))
      made == WebFold(Make, Ok(s, <<>>), given)
      requests == Val(made)
      total == a[3]["downloadTotal"].value
      Body(i) == FetchBody(made.s, requests[i])
      wanted == SelectSeq([i \in DOMAIN requests |-> i] \o <<>>, LAMBDA i : Body(i) # Null)
      promise == StreamNewPromise(made.s)
      cell == StreamCell(promise.s, [reg |-> reg, id |-> a[1], total |-> total, promise |-> promise.v, requests |-> requests, bodies |-> [i \in DOMAIN requests |-> Absent] \o <<>>, left |-> Len(wanted)])
      Read(t, i) ==
        LET reader == ReaderAcquire(t, Body(i).stream, "ReadableStreamDefaultReader")
            all == StreamReadAll(reader.s, Val(reader), FALSE)
        IN StreamUpon(all.s, all.v, "haulRead", "haulUnread", <<cell.v, i>>)
      usage == NumAdd(total, NumFromInt(FsUsage(s, <<ServeReg(s, reg).key, 0>>)))
  IN IF given = <<>> THEN DeviceBad(s) ELSE IF IsAbrupt(made) THEN made ELSE IF \E i \in DOMAIN requests : Slots(made.s, requests[i]).mode = SV("no-cors") THEN DeviceBad(made.s)
     ELSE IF PermissionAt(s, s.realmId, N("background-fetch")) = N("denied") THEN DeviceRefused(made.s, "NotAllowedError")
     ELSE IF RegActive(s, reg) = 0 \/ HaulFind(s, reg, a[1]) # 0 THEN DeviceBad(made.s)
     ELSE IF ~NumLess(usage, FsQuota) THEN WebThrowQuota(made.s, Null, Null)
     ELSE Ok(HaulBegin(WebFold(Read, cell.s, wanted), cell.v), promise.v)
BackgroundFetchManager_get(s, this, a) ==
  LET n == HaulFind(s, Slots(s, this).reg, a[1])
      object == HaulObject(s, n)
  IN IF n = 0 THEN DeviceAnswer(s, Undefined) ELSE DeviceAnswer(object.s, object.v)
BackgroundFetchManager_getIds(s, this, a) ==
  LET found == SelectSeq(Hauls(s), LAMBDA haul : haul.reg = Slots(s, this).reg /\ haul.isActive) IN DeviceList(s, [i \in DOMAIN found |-> found[i].id] \o <<>>)

WebSlots_BackgroundFetchRegistration == {"id", "uploadTotal", "uploaded", "downloadTotal", "downloaded", "result", "failureReason", "recordsAvailable"}
BackgroundFetchRegistration_abort(s, this, a) ==
  LET n == Slots(s, this).haul
      answer == DeviceAnswer(s, Bool(Hauls(s)[n].isActive))
  IN IF ~Hauls(s)[n].isActive THEN answer ELSE [answer EXCEPT !.s = HaulStop(SetHaul(@, n, [isActive |-> FALSE]), n)]
\* The records that a request matches, or all for Absent.
HaulMatches(s, this, request, given) ==
  LET records == Hauls(s)[Slots(s, this).haul].records
      made == CacheRequest(s, request)
      url == Slots(made.s, Val(made)).url
      headers == CacheHeaders(made.s, Val(made))
      Fits(one) == /\ (given["ignoreMethod"] = True \/ one.item.request.method = N("GET"))
                   /\ CacheMatches(url, headers, one.item @@ [answer |-> IF one.answer = Absent THEN <<>> ELSE one.answer.list], CacheOptions(given))
      places == [i \in DOMAIN records |-> i] \o <<>>
  IN IF Slots(s, this).recordsAvailable = False THEN WebThrow(s, "InvalidStateError") ELSE IF request = Absent THEN Ok(s, places)
     ELSE IF IsAbrupt(made) THEN made ELSE Ok(made.s, SelectSeq(places, LAMBDA i : Fits(records[i])))
\* Create record objects (§5.8).
HaulMake(s, n, i) ==
  LET one == Hauls(s)[n].records[i]
      asked == CacheAsked(s, one.item)
      stream == ReadableOfBytes(asked.s, one.body)
      request == IF one.body = Absent THEN asked.s ELSE SetSlots(stream.s, Val(asked), [body |-> [stream |-> stream.v, source |-> one.body]])
      promise == StreamNewPromise(request)
      cell == StreamCell(promise.s, [stream |-> Null, promise |-> promise.v, sent |-> 0, isEnded |-> FALSE])
      made == WebAlloc(cell.s, "BackgroundFetchRecord", [request |-> Val(asked), responseReady |-> promise.v])
      reader == [page |-> s.realmId, cell |-> cell.v]
      state == [answer |-> one.answer, bytes |-> one.bytes, result |-> one.result]
      s1 == HaulLater(made.s, s.realmId, 0, [op |-> "read", cell |-> cell.v, state |-> state])
  IN [s |-> IF one.result = <<>> THEN SetHaulRecord(s1, n, i, [readers |-> Append(one.readers, reader)]) ELSE s1, v |-> made.v]
WebSlots_BackgroundFetchRecord == {"request", "responseReady"}
BackgroundFetchRegistration_match(s, this, a) ==
  LET found == HaulMatches(s, this, a[1], a[2])
      made == HaulMake(found.s, Slots(s, this).haul, Val(found)[1])
  IN IF IsAbrupt(found) THEN found ELSE IF Val(found) = <<>> THEN DeviceAnswer(found.s, Undefined) ELSE DeviceAnswer(made.s, made.v)
BackgroundFetchRegistration_matchAll(s, this, a) ==
  LET found == HaulMatches(s, this, a[1], a[2])
      all == WebFold(LAMBDA acc, i : LET made == HaulMake(acc.s, Slots(s, this).haul, i) IN [s |-> made.s, v |-> Append(acc.v, made.v)], [s |-> found.s, v |-> <<>>], Val(found))
  IN IF IsAbrupt(found) THEN found ELSE DeviceList(all.s, all.v)
\* Brings a record's state to a cell that reads it.
HaulRead(s, task) ==
  LET slots == Slots(s, task.cell)
      state == task.state
      isShown == state.result \in {<<>>, N("success"), N("bad-status")}
      isStarted == slots.stream # Null
      e == IF state.result = N("aborted") THEN WebException(s, "AbortError", N("The background fetch was aborted.")) ELSE StreamTypeError(s)
      list == SelectSeq(state.answer.list, LAMBDA pair : WebLower(pair[1]) \notin {N("content-range"), N("content-length")})
      made == FetchResponse(s, [state.answer EXCEPT !.list = list, !.bytes = <<>>, !.rest = [parts |-> <<>>, end |-> [at |-> 0, kind |-> "never"], gone |-> <<>>]])
      ready == IF isStarted THEN s ELSE SetSlots(StreamResolve(made.s, slots.promise, Val(made)), task.cell, [stream |-> Slots(made.s, Val(made)).body.stream])
      more == SubSeq(state.bytes, slots.sent + 1, Len(state.bytes))
      s1 == IF more = <<>> THEN ready ELSE FetchPart(SetSlots(ready, task.cell, [sent |-> Len(state.bytes)]), [cell |-> task.cell, bytes |-> more])
      stream == Slots(s, slots.stream)
      failed == SetSlots(e.s, task.cell, [isEnded |-> TRUE])
  IN IF slots.isEnded THEN s
     ELSE IF ~isShown THEN IF ~isStarted THEN StreamReject(failed, slots.promise, e.v) ELSE IF stream.state # "readable" THEN failed ELSE ControllerFail(failed, stream.controller, e.v)
     ELSE IF state.answer = Absent THEN s
     ELSE IF state.result = <<>> THEN s1 ELSE FetchBodyEnd(SetSlots(s1, task.cell, [isEnded |-> TRUE]), [cell |-> task.cell, isError |-> FALSE])
BackgroundFetchUpdateUIEvent_updateUI(s, this, a) ==
  LET slots == Slots(s, this)
      isActive == slots.isDispatched \/ WebSlotOr(s, this, "pending", 0) > 0
  IN IF ~slots.isTrusted \/ ~isActive \/ WebSlotOr(s, this, "isUpdated", FALSE) THEN WebThrow(s, "InvalidStateError") ELSE DeviceAnswer(SetSlots(s, this, [isUpdated |-> TRUE]), Undefined)
HaulRunTask(s, task) ==
  CASE task.op = "start" -> HaulStarted(s, task) [] task.op = "ask" -> HaulAsk(s, task) [] task.op = "answer" -> HaulAnswered(s, task) [] task.op = "part" -> HaulPart(s, task)
    [] task.op = "end" -> HaulDone(s, task) [] WebPage(s).isClosed -> s [] task.op = "tell" -> HaulTold(s, task) [] task.op = "read" -> HaulRead(s, task)
