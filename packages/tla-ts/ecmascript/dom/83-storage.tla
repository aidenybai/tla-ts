\* Web storage (HTML §12.2), whose areas the agent keeps by their type, the top page that a session belongs to, and
\* origin. An area is [names, values, size], and size counts the code units of its names and values.
\* A set as a sequence, whose order makes no difference.
StorageList(set) == IF set = {} THEN <<>> ELSE LET first == CHOOSE x \in set : TRUE IN <<first>> \o StorageList(set \ {first})
StorageEmpty == [names |-> <<>>, values |-> <<>>, size |-> 0]
\* What browsers let an origin's area hold, in code units.
StorageMost == 5242880
StorageTop(s, id) == LET container == WebPageAt(s, id).container IN IF container = Null THEN id ELSE StorageTop(s, WebPageOfNode(s, container))
\* What sets the storage of the current page apart from that of its origin's other pages, as browsers do for a page inside one of
\* another site: the top page's site after a space, or nothing (https://privacycg.github.io/storage-partitioning).
StoragePartition(s) ==
  LET page == WebPage(s)
      top == WebOriginUrl(EnterRealm(s, StorageTop(s, s.realmId)))
      labels == WebSplitOn(WebUrlPart(top.host), 46)
      site == JoinUnits(SubSeq(labels, IF Len(labels) < 2 THEN 1 ELSE Len(labels) - 1, Len(labels)), <<46>>)
  IN CASE page.worker # Absent -> page.worker.partition
       [] page.container = Null \/ StorageIsNear(s, s.realmId) -> <<>>
       [] OTHER -> <<32>> \o top.scheme \o <<58>> \o site
StorageIsNear(s, id) ==
  LET container == WebPageAt(s, id).container IN
  IF container = Null THEN TRUE ELSE LET parent == WebPageOfNode(s, container) IN WebSameSite(WebOriginUrl(s), WebOriginUrl(EnterRealm(s, parent))) /\ StorageIsNear(s, parent)
\* The current page's storage key, or <<>> for an opaque origin.
StorageKey(s) == LET origin == WebUrlOrigin(WebOriginUrl(s)) IN IF origin = <<>> THEN <<>> ELSE origin \o StoragePartition(s)
StorageArea(s, this) == O(s, this).slots.area
StorageItems(s, this) == LET areas == WebState(s).areas IN IF StorageArea(s, this) \in DOMAIN areas THEN areas[StorageArea(s, this)] ELSE StorageEmpty
StorageKeep(s, this, items) == SetWebState(s, [areas |-> (StorageArea(s, this) :> items) @@ WebState(s).areas])
StorageOpen(s, this, isLocal) ==
  LET id == WebPageOf(s, this)
      origin == WebInPage(s, id, LAMBDA t : [s |-> t, v |-> StorageKey(t)]).v
      key == IF isLocal THEN "localStorage" ELSE "sessionStorage"
  IN IF origin = <<>> THEN WebThrow(s, "SecurityError")
     ELSE WebSame(s, this, key, "Storage", [area |-> [isLocal |-> isLocal, top |-> IF isLocal THEN 0 ELSE WebWindowAt(s, StorageTop(s, id)).id, origin |-> origin]])
WindowLocalStorage_get_localStorage(s, this) == StorageOpen(s, this, TRUE)
WindowSessionStorage_get_sessionStorage(s, this) == StorageOpen(s, this, FALSE)
\* Gives a page that another opened its own copy of the session's areas.
StorageCopy(s, from, to) ==
  LET areas == WebState(s).areas
      top == WebWindowAt(s, StorageTop(s, from)).id
      copied == {area \in DOMAIN areas : ~area.isLocal /\ area.top = top}
      Copy(state, area) == SetWebState(state, [areas |-> ([area EXCEPT !.top = WebWindowAt(s, to).id] :> areas[area]) @@ WebState(state).areas])
  IN WebFold(Copy, s, StorageList(copied))
\* Tells the other Storage objects of an area about a change to it.
StorageTell(s, this, key, old, new) ==
  LET url == Str(WebWriteUrl(WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> t, v |-> WebPageUrl(t)]).v))
      Tell(state, id) ==
        LET opened == WebInPage(state, id, LAMBDA t : StorageOpen(t, Intrinsic(t, "GlobalObject"), StorageArea(s, this).isLocal))
            store == Val(opened)
            task == [kind |-> "event", target |-> WebWindowAt(state, id), iface |-> "StorageEvent", type |-> N("storage"),
                     init |-> [key |-> key, oldValue |-> old, newValue |-> new, url |-> url, storageArea |-> store]]
        IN IF WebPageAt(state, id).isClosed \/ WebPageAt(state, id).worker # Absent \/ IsAbrupt(opened) THEN state
           ELSE IF store = this \/ StorageArea(opened.s, store) # StorageArea(s, this) THEN state ELSE WebInPage(opened.s, id, LAMBDA t : WebAddTimer(t, NumFromInt(0), task)).s
  IN WebFold(Tell, s, [id \in 1..Len(s.realms) |-> id])
StorageRead(s, this, name) == LET items == StorageItems(s, this) IN IF name \in DOMAIN items.values THEN Str(items.values[name]) ELSE Null
Storage_get_length(s, this) == Ok(s, IntV(Len(StorageItems(s, this).names)))
Storage_key(s, this, a) ==
  LET names == StorageItems(s, this).names IN
  Ok(s, IF NumLess(a[1].value, NumFromInt(Len(names))) THEN Str(names[NumToInt(a[1].value) + 1]) ELSE Null)
Storage_getItem(s, this, a) == Ok(s, StorageRead(s, this, a[1].value))
Storage_setItem(s, this, a) ==
  LET items == StorageItems(s, this)
      name == a[1].value
      value == a[2].value
      old == StorageRead(s, this, name)
      size == items.size + Len(value) + (IF old = Null THEN Len(name) ELSE 0 - Len(old.value))
      next == [names |-> IF old = Null THEN Append(items.names, name) ELSE items.names, values |-> (name :> value) @@ items.values, size |-> size]
  IN IF old = a[2] THEN Ok(s, Undefined) ELSE IF size > StorageMost THEN WebThrowQuota(s, Null, Null)
     ELSE Ok(StorageTell(StorageKeep(s, this, next), this, a[1], old, a[2]), Undefined)
Storage_removeItem(s, this, a) ==
  LET items == StorageItems(s, this)
      name == a[1].value
      old == StorageRead(s, this, name)
      next == [names |-> SelectSeq(items.names, LAMBDA x : x # name), values |-> [x \in DOMAIN items.values \ {name} |-> items.values[x]], size |-> items.size - Len(name) - Len(old.value)]
  IN IF old = Null THEN Ok(s, Undefined) ELSE Ok(StorageTell(StorageKeep(s, this, next), this, a[1], old, Null), Undefined)
Storage_clear(s, this, a) ==
  Ok(IF StorageItems(s, this).names = <<>> THEN s ELSE StorageTell(StorageKeep(s, this, StorageEmpty), this, Null, Null, Null), Undefined)
Storage_names(s, this) == StorageItems(s, this).names
Storage_named(s, this, name) == Ok(s, StorageRead(s, this, name))
Storage_setNamed(s, this, name, v) == Storage_setItem(s, this, <<Str(name), v>>)
Storage_deleteNamed(s, this, name) == Storage_removeItem(s, this, <<Str(name)>>)
StorageEvent_initStorageEvent(s, this, a) ==
  Ok(IF O(s, this).slots.isDispatched THEN s
     ELSE WebInitEvent(s, this, a[1].value, a[2], a[3], [key |-> a[4], oldValue |-> a[5], newValue |-> a[6], url |-> a[7], storageArea |-> a[8]]), Undefined)

\* QuotaExceededError (Web IDL §2.8.2).
WebThrowQuota(s, quota, requested) ==
  LET made == WebAlloc(s, "QuotaExceededError", [name |-> N("QuotaExceededError"), message |-> N("The quota has been exceeded."), quota |-> quota, requested |-> requested]) IN ThrowValue(made.s, made.v)
QuotaExceededError_new(s, this, a) ==
  LET Given(key) == IF key \in DOMAIN a[2] THEN a[2][key] ELSE Null
      quota == Given("quota")
      requested == Given("requested")
      IsBelow(v, least) == IF v = Null \/ least = Null THEN FALSE ELSE NumLess(v.value, least.value)
  IN IF IsBelow(quota, IntV(0)) \/ IsBelow(requested, IntV(0)) \/ IsBelow(requested, quota) THEN ThrowError(s, "RangeError")
     ELSE Ok(SetSlots(s, this, [name |-> N("QuotaExceededError"), message |-> a[1].value, quota |-> quota, requested |-> requested]), this)
QuotaExceededError_get_quota(s, this) == Ok(s, O(s, this).slots.quota)
QuotaExceededError_get_requested(s, this) == Ok(s, O(s, this).slots.requested)

\* Storage, https://storage.spec.whatwg.org. The host has no user to ask, so a bucket never becomes persistent.
NavigatorStorage_get_storage(s, this) == WebSame(s, this, "storage", "StorageManager", <<>>)
StorageAnswer(s, this, Make(_)) ==
  LET promise == StreamNewPromise(s)
      made == Make(promise.s)
      e == StreamTypeError(promise.s)
      isOpaque == WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> t, v |-> WebWriteOrigin(WebOriginUrl(t))]).v = N("null")
  IN IF isOpaque THEN Ok(StreamReject(e.s, promise.v, e.v), promise.v)
     ELSE Ok(WebAddTimer(made.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> made.v]).s, promise.v)
StorageManager_persisted(s, this, a) == StorageAnswer(s, this, LAMBDA t : [s |-> t, v |-> False])
StorageManager_persist(s, this, a) == StorageAnswer(s, this, LAMBDA t : [s |-> t, v |-> False])
StorageManager_estimate(s, this, a) ==
  LET origin == WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> t, v |-> WebWriteOrigin(WebOriginUrl(t))]).v
      areas == WebState(s).areas
      used == WebFold(LAMBDA acc, area : acc + 2 * areas[area].size, 0, StorageList({area \in DOMAIN areas : area.isLocal /\ area.origin = origin}))
  IN StorageAnswer(s, this, LAMBDA t : WebRecord(t, <<<<SV("usage"), IntV(used)>>, <<SV("quota"), Num(StrToNum(N("10737418240")))>>>>))

\* Permissions, https://w3c.github.io/permissions. No user grants or denies one, so each stays at its default state.
PermissionExtras == (N("midi") :> SV("sysex")) @@ (N("push") :> SV("userVisibleOnly")) @@ (N("camera") :> SV("panTiltZoom"))
PermissionNames ==
  {N("accelerometer"), N("ambient-light-sensor"), N("background-fetch"), N("background-sync"), N("bluetooth"), N("camera"), N("clipboard-read"), N("clipboard-write"), N("display-capture"),
   N("geolocation"), N("gyroscope"), N("idle-detection"), N("local-fonts"), N("magnetometer"), N("microphone"), N("midi"), N("nfc"), N("notifications"), N("persistent-storage"),
   N("periodic-background-sync"), N("push"), N("screen-wake-lock"), N("speaker-selection"), N("storage-access"), N("top-level-storage-access"), N("window-management"), N("xr-spatial-tracking")}
PermissionState(s, name) == IF WebIsSecure(s) THEN SV("prompt") ELSE SV("denied")
Navigator_get_permissions(s, this) == WebSame(s, this, "permissions", "Permissions", <<>>)
Permissions_query(s, this, a) ==
  LET id == WebHomeOf(s, this)
      Named(state) == LET v == Get(state, a[1], SV("name")) IN IF IsAbrupt(v) THEN v ELSE IF Val(v) = Undefined THEN ThrowTypeError(v.s) ELSE ToStr(v.s, Val(v))
      root == Named(s)
      typed == Named(root.s)
      extra == Get(typed.s, a[1], PermissionExtras[Val(root).value])
      read == IF IsAbrupt(root) THEN root ELSE IF Val(root).value \notin PermissionNames THEN ThrowTypeError(root.s) ELSE IF IsAbrupt(typed) THEN typed
              ELSE IF Val(root).value \in DOMAIN PermissionExtras THEN IF IsAbrupt(extra) THEN extra ELSE Ok(extra.s, Undefined) ELSE Ok(typed.s, Undefined)
      promise == StreamNewPromise(read.s)
      status == WebAlloc(promise.s, "PermissionStatus", [listeners |-> <<>>, handlers |-> <<>>, name |-> Val(root), state |-> PermissionState(s, Val(root).value)])
  IN IF WebPageAt(s, id).isClosed THEN WebPromise(WebThrow(s, "InvalidStateError")) ELSE IF IsAbrupt(read) THEN WebPromise(read)
     ELSE Ok(WebAddTimer(status.s, NumFromInt(0), [kind |-> "resolve", promise |-> promise.v, value |-> status.v]).s, promise.v)
PermissionStatus_get_state(s, this) == Ok(s, O(s, this).slots.state)
PermissionStatus_get_name(s, this) == Ok(s, O(s, this).slots.name)

\* Beacon, https://w3c.github.io/beacon. A page's requests that outlive it share a quota.
NetInFlight(s) ==
  LET Size(task) == CASE task.kind = "fetchGot" -> task.size
                      [] task.kind \in {"beacon", "fetched"} -> IF task.plan.keepalive /\ task.plan.body # Absent THEN Len(task.plan.body) ELSE 0
                      [] OTHER -> 0
  IN WebFold(LAMBDA acc, x : acc + (IF x.page = s.realmId THEN Size(x.task) ELSE 0), 0, WebState(s).tasks)
Navigator_sendBeacon(s, this, a) == WebInPage(s, WebHomeOf(s, this), LAMBDA t : BeaconSend(t, a[1].value, a[2]))
BeaconSend(s, address, data) ==
  LET url == WebParseUrl(address, WebBaseUrl(s, WebPage(s).document))
      extracted == FetchExtract(s, data, TRUE)
      from == IF data = Null THEN Ok(s, [body |-> [source |-> Absent], type |-> Absent]) ELSE extracted
      type == Val(from).type
      list == IF type = Absent THEN <<>> ELSE <<<<N("Content-Type"), type>>>>
      isSafe == type = Absent \/ (IF type = Absent THEN TRUE ELSE FetchIsSafeHeader(N("content-type"), type))
      plan == [BeaconPlan(s, url.url, list, Val(from).body.source) EXCEPT !.mode = IF isSafe THEN N("no-cors") ELSE N("cors")]
      size == IF plan.body = Absent THEN 0 ELSE Len(plan.body)
  IN IF ~url.ok THEN ThrowTypeError(s) ELSE IF url.url.scheme \notin {N("http"), N("https")} THEN ThrowTypeError(s)
     ELSE IF IsAbrupt(from) THEN from ELSE IF size + NetInFlight(s) > 65536 THEN Ok(from.s, False)
     ELSE Ok(BeaconLater(from.s, plan, N("beacon")), True)
BeaconPlan(s, url, list, body) ==
  [urls |-> <<url>>, method |-> N("POST"), list |-> list, body |-> body, hasSource |-> TRUE, mode |-> N("no-cors"), credentials |-> N("include"),
   cache |-> N("default"), redirect |-> N("follow"), referrer |-> N("about:client"), policy |-> <<>>, destination |-> <<>>, integrity |-> <<>>, keepalive |-> TRUE, origin |-> WebOriginUrl(s),
   taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE, isPassword |-> FALSE, isUpload |-> FALSE, count |-> 0, inFlight |-> 0]
BeaconLater(s, plan, initiator) == WebAddTimer(s, NumFromInt(0), [kind |-> "beacon", plan |-> plan, start |-> WebNowNumber(s), initiator |-> initiator]).s
\* What a followed link tells the addresses in its ping attribute (HTML §4.6.6).
BeaconPing(s, link, target) ==
  LET doc == O(s, link).slots.doc
      page == WebDocumentUrl(s, doc)
      To == <<N("Ping-To"), WebWriteUrl(target)>>
      Told(acc, address) ==
        LET url == WebEncodingParse(acc, doc, address)
            isShown == page.scheme # N("https") \/ WebUrlOrigin(page) = WebUrlOrigin(url.url)
            list == <<<<N("Content-Type"), N("text/ping")>>>> \o (IF isShown THEN <<<<N("Ping-From"), WebWriteUrl(page)>>>> ELSE <<>>) \o <<To>>
        IN IF ~url.ok THEN acc ELSE IF url.url.scheme \notin {N("http"), N("https")} THEN acc
           ELSE BeaconLater(acc, [BeaconPlan(acc, url.url, list, N("PING")) EXCEPT !.referrer = <<>>, !.policy = N("no-referrer")], N("ping"))
  IN WebFold(Told, s, WebSplit(WebAttrOf(s, link, N("ping")), 1, 1, <<>>))
BeaconRun(s, task) ==
  LET got == NetFetch(SetWebState(s, [netDelay |-> 0]), task.plan) IN
  PerfFetch(got.s, [kind |-> "fetchGot", r |-> got.r, size |-> 0, start |-> task.start, url |-> task.plan.urls[1], initiator |-> task.initiator])
