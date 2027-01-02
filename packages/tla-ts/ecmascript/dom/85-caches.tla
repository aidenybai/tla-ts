\* The Cache API (Service Workers §5, https://w3c.github.io/ServiceWorker/#cache-objects). The agent's cacheLists holds every request response list ever
\* made, and its cacheNames the names of those in each bucket, in order, as <<name, place>>. An item of a list is
\* [request, response, list, answer, bytes]: the slots of the request and the response, their headers, and the body or Absent.
CacheNames(s, key) == LET names == WebState(s).cacheNames IN IF key \in DOMAIN names THEN names[key] ELSE <<>>
SetCacheNames(s, key, names) == SetWebState(s, [cacheNames |-> (key :> names) @@ WebState(s).cacheNames])
CacheKey(s, this) == <<LockOrigin(s, this), Slots(s, this).bucket>>
CacheUsage(s, key) ==
  LET Size(item) == Len(item.bytes) + Len(WebWriteUrl(item.request.url))
      Whole(list) == WebFold(LAMBDA sum, item : sum + (IF item.bytes = Absent THEN 0 ELSE Size(item)), 0, list)
  IN WebFold(LAMBDA sum, named : sum + Whole(WebState(s).cacheLists[named[2]]), 0, CacheNames(s, key))
CacheRequestSlots == {"url", "method", "referrer", "referrerPolicy", "mode", "credentials", "cache", "redirect", "integrity", "keepalive", "destination"}
CacheResponseSlots == {"kind", "url", "isRedirected", "status", "statusText"}
CacheHeaders(s, v) == FetchList(s, Slots(s, v).headers)
\* The request of a RequestInfo, made by the Request constructor from a string.
CacheRequest(s, v) == IF IsObject(v) THEN Ok(s, v) ELSE FetchStart(s, <<v, <<>>>>)

\* Request Matches Cached Item and Query Cache, for the slots and the headers of a request.
CacheVaries(list) ==
  LET vary == FetchGet(list, N("vary"))
      parts == WebSplitOn(vary, 44)
  IN IF vary = Absent THEN <<>> ELSE [i \in DOMAIN parts |-> WebLower(WebStrip(parts[i]))]
CacheMatches(url, headers, item, options) ==
  LET Address(x) == WebWriteUrlWithout(IF options.isAnySearch THEN [x EXCEPT !.query = Empty] ELSE x)
      varies == CacheVaries(item.answer)
  IN /\ Address(url) = Address(item.request.url)
     /\ (options.isAnyVary \/ \A i \in DOMAIN varies : varies[i] # <<42>> /\ FetchGet(headers, varies[i]) = FetchGet(item.list, varies[i]))
CacheExact == [isAnySearch |-> FALSE, isAnyVary |-> FALSE]
CacheOptions(given) == [isAnySearch |-> given["ignoreSearch"] = True, isAnyVary |-> given["ignoreVary"] = True]
CacheQuery(s, list, request, options) ==
  LET url == Slots(s, request).url
      headers == CacheHeaders(s, request)
  IN SelectSeq(list, LAMBDA item : CacheMatches(url, headers, item, options))

\* The objects of an item.
CacheAnswer(s, item) ==
  LET stream == ReadableOfBytes(s, item.bytes)
      body == IF item.bytes = Absent THEN Null ELSE [stream |-> stream.v, source |-> Absent]
  IN FetchNewResponse(IF item.bytes = Absent THEN s ELSE stream.s, [body |-> body] @@ item.response, item.answer, "immutable")
CacheAsked(s, item) ==
  LET signal == AbortSignal_any(s, Undefined, <<<<>>>>)
      headers == FetchNewHeaders(signal.s, item.list, "immutable")
      made == WebAlloc(headers.s, "Request", [body |-> Null, signal |-> Val(signal), headers |-> headers.v] @@ item.request)
  IN Ok(made.s, made.v)
CacheFrozen(s, items, Make(_, _)) ==
  LET all == WebFold(LAMBDA acc, item : LET r == Make(acc.s, item) IN [s |-> r.s, v |-> Append(acc.v, Val(r))], [s |-> s, v |-> <<>>], items)
      list == CreateArrayFromList(all.s, all.v)
  IN Ok(SetIntegrityLevel(list.s, Val(list), "frozen").s, Val(list))

\* The work of a cache's methods, each in a task. A query's request is Absent for all items.
CacheAsk(s, this, task) == FsAsk(s, this, [kind |-> "cache"] @@ task)
CacheRunTask(s, task) ==
  LET r == IF task.step = "commit" THEN CacheCommit(s, task) ELSE CacheDo(s, task) IN
  IF IsAbrupt(r) THEN StreamReject(r.s, task.promise, r.c.value) ELSE StreamResolve(r.s, task.promise, Val(r))
CacheDo(s, task) ==
  LET slots == Slots(s, task.this)
      lists == WebState(s).cacheLists
      Find(at) == IF task.request = Absent THEN lists[at] ELSE CacheQuery(s, lists[at], task.request, task.options)
      found == Find(slots.list)
      key == CacheKey(s, task.this)
      names == CacheNames(s, key)
      known == SelectSeq(names, LAMBDA named : named[1] = task.name)
      s1 == SetWebState(s, [cacheLists |-> Append(lists, <<>>)])
      opened == WebAlloc(IF known = <<>> THEN SetCacheNames(s1, key, Append(names, <<task.name, Len(lists) + 1>>)) ELSE s, "Cache", [list |-> IF known = <<>> THEN Len(lists) + 1 ELSE known[1][2]])
      searched == SelectSeq(names, LAMBDA named : (task.name = Absent \/ named[1] = task.name) /\ Find(named[2]) # <<>>)
      given == IF task.step = "search" THEN IF searched = <<>> THEN <<>> ELSE <<Find(searched[1][2])[1]>> ELSE IF task.step = "match" /\ found # <<>> THEN <<found[1]>> ELSE found
      checked == IF task.step \in {"match", "matchAll", "search"} THEN SealCached(s, given) ELSE [s |-> s, isBlocked |-> FALSE]
  IN CASE checked.isBlocked -> ThrowTypeError(checked.s)
       [] task.step = "match" -> IF found = <<>> THEN Ok(s, Undefined) ELSE CacheAnswer(checked.s, found[1])
       [] task.step = "matchAll" -> CacheFrozen(checked.s, found, CacheAnswer)
       [] task.step = "keys" -> CacheFrozen(s, found, CacheAsked)
       [] task.step = "delete" -> Ok(SetWebState(s, [cacheLists |-> [lists EXCEPT ![slots.list] = SelectSeq(@, LAMBDA item : ~\E i \in DOMAIN found : found[i].id = item.id)]]), Bool(found # <<>>))
       [] slots.bucket # 0 /\ (IF slots.bucket = 0 THEN FALSE ELSE WebState(s).buckets[slots.bucket].isRemoved) -> WebThrow(s, "UnknownError")
       [] task.step = "search" -> IF searched = <<>> THEN Ok(s, Undefined) ELSE CacheAnswer(checked.s, Find(searched[1][2])[1])
       [] task.step = "has" -> Ok(s, Bool(known # <<>>))
       [] task.step = "open" -> Ok(opened.s, opened.v)
       [] task.step = "names" -> CreateArrayFromList(s, [i \in DOMAIN names |-> Str(names[i][1])])
       [] task.step = "drop" -> Ok(SetCacheNames(s, key, SelectSeq(names, LAMBDA named : named[1] # task.name)), Bool(known # <<>>))
\* Batch Cache Operations for items to put. A cache whose bucket has no room left for one keeps its old items.
CacheCommit(s, task) ==
  LET at == Slots(s, task.this).list
      Matches(item, list) == SelectSeq(list, LAMBDA one : CacheMatches(item.request.url, item.list, one, CacheExact))
      Put(acc, item) ==
        LET gone == Matches(item, acc.list)
            id == WebNextId(acc.s)
        IN IF acc.isBad \/ Matches(item, acc.added) # <<>> THEN [acc EXCEPT !.isBad = TRUE]
           ELSE [s |-> id.s, isBad |-> FALSE, added |-> Append(acc.added, item),
                 list |-> Append(SelectSeq(acc.list, LAMBDA one : ~\E i \in DOMAIN gone : gone[i].id = one.id), item @@ [id |-> id.v])]
      r == WebFold(Put, [s |-> s, isBad |-> FALSE, added |-> <<>>, list |-> WebState(s).cacheLists[at]], task.items)
      s1 == SetWebState(r.s, [cacheLists |-> [WebState(s).cacheLists EXCEPT ![at] = r.list]])
      owners == {key \in DOMAIN WebState(s).cacheNames : \E i \in DOMAIN CacheNames(s, key) : CacheNames(s, key)[i][2] = at}
  IN IF r.isBad THEN WebThrow(s, "InvalidStateError") ELSE IF \E key \in owners : ~FsHasRoom(s1, key, PosZero, 0) THEN WebThrowQuota(s, Null, Null) ELSE Ok(s1, Undefined)
CacheFind(s, this, step, request, given) ==
  LET made == CacheRequest(s, request)
      isOther == IF IsAbrupt(made) THEN FALSE ELSE Slots(made.s, Val(made)).method # N("GET") /\ given["ignoreMethod"] = False
      none == StreamResolved(s, IF step = "match" THEN Undefined ELSE False)
      empty == CacheFrozen(s, <<>>, CacheAnswer)
      nothing == StreamResolved(empty.s, Val(empty))
  IN IF request = Absent THEN CacheAsk(s, this, [step |-> step, request |-> Absent]) ELSE IF IsAbrupt(made) THEN made
     ELSE IF ~isOther THEN CacheAsk(made.s, this, [step |-> step, request |-> Val(made), options |-> CacheOptions(given)])
     ELSE IF step \in {"match", "delete"} THEN Ok(none.s, none.v) ELSE Ok(nothing.s, nothing.v)
Cache_match(s, this, a) == CacheFind(s, this, "match", a[1], a[2])
Cache_matchAll(s, this, a) == CacheFind(s, this, "matchAll", a[1], a[2])
Cache_delete(s, this, a) == CacheFind(s, this, "delete", a[1], a[2])
Cache_keys(s, this, a) == CacheFind(s, this, "keys", a[1], a[2])

\* What put, add and addAll have in common: a cell [this, promise, left, items], which counts the responses whose bodies still arrive.
CacheCell(s, this, count) ==
  LET promise == StreamNewPromise(s)
      cell == StreamCell(promise.s, [this |-> this, promise |-> promise.v, left |-> count, items |-> [i \in 1..count |-> Absent] \o <<>>])
  IN [s |-> IF count = 0 THEN CacheStore(cell.s, cell.v) ELSE cell.s, v |-> cell.v, promise |-> promise.v]
CacheStore(s, cell) ==
  LET slots == Slots(s, cell) IN
  IF slots.left > 0 THEN s ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "cache", step |-> "commit", this |-> slots.this, promise |-> slots.promise, items |-> slots.items]).s
CacheKeep(s, data, bytes) ==
  LET slots == Slots(s, data.cell)
      request == Slots(s, data.request)
      response == Slots(s, data.response)
      item == [request |-> [name \in CacheRequestSlots \cup ({"isReload", "isTraversal"} \cap DOMAIN request) |-> request[name]], response |-> [name \in CacheResponseSlots \cup ({"inner"} \cap DOMAIN response) |-> response[name]],
               list |-> CacheHeaders(s, data.request), answer |-> CacheHeaders(s, data.response), bytes |-> bytes]
  IN CacheStore(SetSlots(s, data.cell, [left |-> slots.left - 1, items |-> [slots.items EXCEPT ![data.at] = item]]), data.cell)
CacheRead(s, data) ==
  LET body == FetchBody(s, data.response)
      reader == ReaderAcquire(s, body.stream, "ReadableStreamDefaultReader")
      all == StreamReadAll(reader.s, Val(reader), FALSE)
  IN IF body = Null THEN CacheKeep(s, data, Absent) ELSE StreamUpon(all.s, all.v, "cacheBody", "cacheFailed", data)
CacheIsVague(s, response) == LET varies == CacheVaries(CacheHeaders(s, response)) IN \E i \in DOMAIN varies : varies[i] = <<42>>
CacheStep(s, m, data, args) ==
  LET v == args[1]
      status == Slots(s, v).status
      e == StreamTypeError(s)
      promise == Slots(s, data.cell).promise
  IN CASE m = "cacheBody" -> Ok(CacheKeep(s, data, v.item), Undefined)
       [] m = "cacheFailed" -> Ok(StreamReject(s, promise, v), Undefined)
       [] m = "cacheGot" -> Ok(IF status \notin 200..299 \/ status = 206 \/ CacheIsVague(s, v) THEN StreamReject(e.s, promise, e.v) ELSE CacheRead(s, data @@ [response |-> v]), Undefined)
CacheIsFit(s, request) == NetIsHttp(Slots(s, request).url) /\ Slots(s, request).method = N("GET")
Cache_put(s, this, a) ==
  LET request == CacheRequest(s, a[1])
      cell == CacheCell(request.s, this, 1)
  IN IF IsAbrupt(request) THEN request
     ELSE IF ~CacheIsFit(request.s, Val(request)) \/ Slots(s, a[2]).status = 206 \/ CacheIsVague(s, a[2]) \/ FetchIsUnusable(s, a[2]) THEN ThrowTypeError(request.s)
     ELSE Ok(CacheRead(cell.s, [cell |-> cell.v, at |-> 1, request |-> Val(request), response |-> a[2]]), cell.promise)
Cache_add(s, this, a) == CacheAddAll(s, this, <<a[1]>>)
Cache_addAll(s, this, a) == CacheAddAll(s, this, a[1])
CacheAddAll(s, this, given) ==
  LET Make(acc, v) == IF IsAbrupt(acc) THEN acc ELSE LET r == FetchStart(acc.s, <<v, <<>>>>) IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Append(Val(acc), Val(r)))
      made == WebFold(Make, Ok(s, <<>>), given)
      requests == Val(made)
      cell == CacheCell(made.s, this, Len(requests))
      Send(state, i) ==
        LET sent == Window_fetch(state, Intrinsic(state, "GlobalObject"), <<requests[i], <<>>>>)
        IN StreamUpon(sent.s, Val(sent), "cacheGot", "cacheFailed", [cell |-> cell.v, at |-> i, request |-> requests[i]])
  IN IF \E i \in DOMAIN given : IsObject(given[i]) /\ (IF IsObject(given[i]) THEN ~CacheIsFit(s, given[i]) ELSE FALSE) THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(made) THEN made ELSE IF \E i \in DOMAIN requests : ~NetIsHttp(Slots(made.s, requests[i]).url) THEN ThrowTypeError(made.s)
     ELSE Ok(WebFold(Send, cell.s, [i \in DOMAIN requests |-> i]), cell.promise)

\* CacheStorage (§5.5), whose slot is the bucket.
WindowOrWorkerGlobalScope_get_caches(s, this) == WebSame(s, this, "caches", "CacheStorage", [bucket |-> 0])
StorageBucket_get_caches(s, this) == WebSame(s, this, "caches", "CacheStorage", [bucket |-> Slots(s, this).bucket])
CachesAsk(s, this, task) == IF CacheKey(s, this)[1] = <<>> THEN WebThrow(s, "SecurityError") ELSE CacheAsk(s, this, task)
CacheStorage_match(s, this, a) ==
  LET name == IF "cacheName" \in DOMAIN a[2] THEN a[2]["cacheName"].value ELSE Absent
      names == CacheNames(s, CacheKey(s, this))
      isKnown == \E i \in DOMAIN names : name = Absent \/ names[i][1] = name
      made == CacheRequest(s, a[1])
      isOther == Slots(made.s, Val(made)).method # N("GET") /\ a[2]["ignoreMethod"] = False
      none == StreamResolved(s, Undefined)
  IN IF CacheKey(s, this)[1] = <<>> THEN WebThrow(s, "SecurityError") ELSE IF ~isKnown THEN Ok(none.s, none.v) ELSE IF IsAbrupt(made) THEN made
     ELSE IF isOther THEN Ok(none.s, none.v) ELSE CacheAsk(made.s, this, [step |-> "search", name |-> name, request |-> Val(made), options |-> CacheOptions(a[2])])
CacheStorage_has(s, this, a) == CachesAsk(s, this, [step |-> "has", name |-> a[1].value])
CacheStorage_open(s, this, a) == CachesAsk(s, this, [step |-> "open", name |-> a[1].value])
CacheStorage_delete(s, this, a) == CachesAsk(s, this, [step |-> "drop", name |-> a[1].value])
CacheStorage_keys(s, this, a) == CachesAsk(s, this, [step |-> "names"])
