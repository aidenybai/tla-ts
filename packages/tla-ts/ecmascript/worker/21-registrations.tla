\* What other standards add to a service worker's registration: push messages, background sync, the content index and cookie changes. A
\* registration's syncs are its sync registrations, each [tag, state, tries], its periods the periodic ones, each [tag, interval], its index the
\* content index, each a description, its cookies the cookie change subscriptions, each [name, url], and hasShown whether it has shown a notification
\* since the last push event.
RegActive(s, reg) == IF reg = 0 THEN 0 ELSE ServeReg(s, reg).active
RegPage(s, reg) == ServeWorker(s, RegActive(s, reg)).page
RegAdd(s, reg, delay, task) == EnterRealm(WebAddTimer(EnterRealm(s, RegPage(s, reg)), NumFromInt(delay), [kind |-> "serve"] @@ task).s, s.realmId)
\* Fires a functional event in the active worker, once that is active.
RegFire(s, reg, iface, type, fields, after) ==
  LET at == RegActive(s, reg)
      it == ServeWorker(s, at)
      task == [step |-> IF type \in it.types THEN "event" ELSE "over", iface |-> iface, type |-> type, fields |-> fields, after |-> after]
      soft == IF ServeIsStale(s, reg) THEN ServeLater(s, it.page, [step |-> "soft", reg |-> reg]) ELSE s
  IN IF at = 0 THEN s ELSE IF it.state = "activating" THEN SetServeWorker(s, at, [later |-> Append(it.later, task)]) ELSE ServeLater(soft, it.page, task)
RegManager(s, this, name, iface) == WebSame(s, this, name, iface, [reg |-> Slots(s, this).reg, realm |-> WebHomeOf(s, this)])
\* Whether a page that isn't in a frame is open for the origin of a registration.
RegIsSeen(s, reg) == \E id \in Range(ServeClients(s, ServeReg(s, reg).key)) : WebPageAt(s, id).worker = Absent /\ WebPageAt(s, id).container = Null

PushManager_get_supportedContentEncodings(s, this) == WebKeptArray(s, Intrinsic(s, "GlobalObject"), "pushEncodings", <<SV("aes128gcm")>>)
\* The scope of a manager's subscriptions, or Absent for a Window that can't have any.
PushScope(s, reg) ==
  LET url == WebParseUrl(<<47>>, WebDocumentUrl(s, WebPage(s).document))
  IN IF reg # 0 THEN ServeReg(s, reg).scope ELSE IF ~url.ok THEN Absent ELSE IF url.url.scheme # N("https") THEN Absent ELSE WebWriteUrl(url.url)
PushKnown(s, reg) == LET scope == PushScope(s, reg) IN IF scope = Absent THEN Absent ELSE PushFind(s, IF reg = 0 THEN StorageKey(s) ELSE ServeReg(s, reg).key, scope)
PushObject(s, push) ==
  LET buffer == IF push.server = Absent THEN [s |-> s, v |-> Null] ELSE StreamBufferOf(s, push.server)
      options == WebAlloc(buffer.s, "PushSubscriptionOptions", [userVisibleOnly |-> Bool(push.isVisible), applicationServerKey |-> buffer.v])
  IN WebAlloc(options.s, "PushSubscription", [push |-> push.id, endpoint |-> Str(PushEndpoint(push)), expirationTime |-> Null, options |-> options.v, public |-> push.public, auth |-> push.auth])
WebSlots_PushSubscriptionOptions == {"userVisibleOnly", "applicationServerKey"}
WebSlots_PushSubscription == {"endpoint", "expirationTime", "options"}
PushManager_subscribe(s, this, a) ==
  LET reg == Slots(s, this).reg
      given == a[1]["applicationServerKey"]
      server == IF given = Null THEN Absent ELSE IF IsString(given) THEN PushBase64(given.value) ELSE WebSourceBytes(s, given)
      point == IF Len(server) # 65 THEN Empty ELSE CurveRead(CurveOf("P-256"), server)
      isVisible == a[1]["userVisibleOnly"] = True
  IN WebInPage(s, WebHomeOf(s, this), LAMBDA t :
       LET known == PushKnown(t, reg)
           made == PushMake(t, IF reg = 0 THEN StorageKey(t) ELSE ServeReg(t, reg).key, PushScope(t, reg), isVisible, server)
           push == IF known = Absent THEN made.v ELSE known
           object == PushObject(IF known = Absent THEN made.s ELSE t, push)
       IN IF PushScope(t, reg) = Absent THEN DeviceRefused(t, "NotAllowedError")
          ELSE IF given # Null /\ server = Absent THEN DeviceRefused(t, "InvalidCharacterError")
          ELSE IF given # Null /\ point = Empty THEN DeviceRefused(t, "InvalidAccessError")
          ELSE IF reg # 0 /\ RegActive(t, reg) = 0 THEN DeviceRefused(t, "InvalidStateError")
          ELSE IF ~PermissionIsGiven(t, t.realmId, N("push")) THEN DeviceRefused(t, "NotAllowedError")
          ELSE IF push.isVisible # isVisible \/ push.server # server THEN DeviceRefused(t, "InvalidStateError")
          ELSE DeviceAnswer(object.s, object.v))
PushManager_getSubscription(s, this, a) ==
  WebInPage(s, WebHomeOf(s, this), LAMBDA t :
    LET known == PushKnown(t, Slots(t, this).reg)
        object == PushObject(t, known)
    IN IF known = Absent THEN DeviceAnswer(t, Null) ELSE DeviceAnswer(object.s, object.v))
PushManager_permissionState(s, this, a) == WebInPage(s, WebHomeOf(s, this), LAMBDA t : DeviceAnswer(t, PermissionState(t, N("push"))))
PushSubscription_getKey(s, this, a) == LET made == StreamBufferOf(s, IF a[1] = SV("auth") THEN Slots(s, this).auth ELSE Slots(s, this).public) IN Ok(made.s, made.v)
PushSubscription_unsubscribe(s, this, a) ==
  LET id == Slots(s, this).push IN DeviceAnswer(PushDrop(s, id), Bool(\E one \in Range(WebState(s).pushes) : one.id = id))
PushSubscription_toJSON(s, this, a) ==
  LET slots == Slots(s, this)
      keys == WebRecord(s, <<<<SV("auth"), Str(PushText(slots.auth))>>, <<SV("p256dh"), Str(PushText(slots.public))>>>>)
      made == WebRecord(keys.s, <<<<SV("endpoint"), slots.endpoint>>, <<SV("expirationTime"), slots.expirationTime>>, <<SV("keys"), keys.v>>>>)
  IN Ok(made.s, made.v)
PushData(s, bytes) == WebAlloc(s, "PushMessageData", [bytes |-> bytes])
PushPackage(s, this, kind) == LET made == BlobPackage(s, Slots(s, this).bytes, kind, <<>>, Absent) IN Ok(made.s, made.v)
PushMessageData_arrayBuffer(s, this, a) == PushPackage(s, this, "buffer")
PushMessageData_bytes(s, this, a) == PushPackage(s, this, "bytes")
PushMessageData_text(s, this, a) == PushPackage(s, this, "utf-8")
PushMessageData_blob(s, this, a) == LET made == BlobMake(s, Slots(s, this).bytes, <<>>) IN Ok(made.s, made.v)
PushMessageData_json(s, this, a) == JSONParse(s, Val(PushPackage(s, this, "utf-8")), Undefined)
PushEvent_new(s, this, a) ==
  LET data == a[2]["data"]
      made == PushData(s, IF IsString(data) THEN WebUtf8Encode(data.value) ELSE WebSourceBytes(s, data))
  IN IF data = Null THEN WebEventNew(s, this, a) ELSE WebEventNew(made.s, this, [a EXCEPT ![2] = ("data" :> made.v) @@ @])
PushEvent_get_data(s, this) == WebEventGet(s, this, "data", Null)
PushEvent_get_notification(s, this) == WebEventGet(s, this, "notification", Null)
\* A push event, whose notification is shown afterwards unless the worker has shown one, or tried again where the worker fails.
PushFire(s, task) ==
  LET data == IF task.bytes = Null THEN [s |-> s, v |-> Null] ELSE PushData(s, task.bytes)
      notice == task.notice
      seen == WebAlloc(data.s, "Notification", DeviceTarget @@ [notice |-> notice.id, data |-> notice.data] @@ notice.fields)
      shown == IF notice = Absent THEN [s |-> data.s, v |-> Null] ELSE seen
  IN RegFire(SetServeReg(shown.s, task.reg, [hasShown |-> FALSE]), task.reg, "PushEvent", N("push"), [data |-> data.v, notification |-> shown.v], [kind |-> "push", task |-> task])
PushTries == 3
PushFired(s, after, isLost) ==
  LET task == after.task
      isShown == ServeReg(s, task.reg).hasShown /\ ~isLost
  IN IF task.notice # Absent THEN IF isShown THEN s ELSE PushShow(s, s.realmId, task.notice)
     ELSE IF isLost /\ task.tries < PushTries /\ RegActive(s, task.reg) # 0 THEN RegAdd(s, task.reg, 0, [task EXCEPT !.tries = @ + 1]) ELSE s
\* An unregistered registration's subscription ends, unless its scope is one that a Window's could have.
PushLeft(s, reg) ==
  LET it == ServeReg(s, reg)
      push == PushFind(s, it.key, it.scope)
  IN IF push = Absent \/ WebWritePath(WebParseUrl(it.scope, Empty).url) = <<47>> THEN s ELSE PushDrop(s, push.id)

\* Web Background Synchronization, https://wicg.github.io/background-sync. The host is online, so an event comes at once. One that
\* fails comes again after five minutes, three times in all.
SyncTries == 3
SyncWait == 300000
SyncAt(s, reg, tag) == LET found == {i \in DOMAIN ServeReg(s, reg).syncs : ServeReg(s, reg).syncs[i].tag = tag} IN IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
SyncPut(s, reg, tag, fields) == SetServeReg(s, reg, [syncs |-> [ServeReg(s, reg).syncs EXCEPT ![SyncAt(s, reg, tag)] = fields @@ @]])
SyncFire(s, reg, tag) ==
  LET one == ServeReg(s, reg).syncs[SyncAt(s, reg, tag)]
  IN RegFire(SyncPut(s, reg, tag, [state |-> "firing", tries |-> one.tries + 1]), reg, "SyncEvent", N("sync"), [tag |-> tag, lastChance |-> Bool(one.tries + 1 = SyncTries)], [kind |-> "sync", reg |-> reg, tag |-> tag])
SyncFired(s, after, isLost) ==
  LET reg == after.reg
      tag == after.tag
      one == ServeReg(s, reg).syncs[SyncAt(s, reg, tag)]
      gone == SetServeReg(s, reg, [syncs |-> SelectSeq(ServeReg(s, reg).syncs, LAMBDA other : other.tag # tag)])
  IN IF RegActive(s, reg) = 0 THEN gone ELSE IF one.state = "again" THEN SyncFire(SyncPut(s, reg, tag, [tries |-> 0]), reg, tag)
     ELSE IF isLost /\ one.tries < SyncTries THEN RegAdd(SyncPut(s, reg, tag, [state |-> "waiting"]), reg, SyncWait, [step |-> "sync", reg |-> reg, tag |-> tag, tries |-> one.tries]) ELSE gone
SyncAgain(s, task) ==
  LET at == SyncAt(s, task.reg, task.tag)
      one == ServeReg(s, task.reg).syncs[at]
  IN IF at = 0 THEN s ELSE IF one.state = "waiting" /\ one.tries = task.tries THEN SyncFire(s, task.reg, task.tag) ELSE s
ServiceWorkerRegistration_get_sync(s, this) == RegManager(s, this, "sync", "SyncManager")
SyncManager_register(s, this, a) ==
  LET reg == Slots(s, this).reg
      at == SyncAt(s, reg, a[1])
      one == ServeReg(s, reg).syncs[at]
      new == SetServeReg(s, reg, [syncs |-> Append(ServeReg(s, reg).syncs, [tag |-> a[1], state |-> "pending", tries |-> 0])])
      added == DeviceAnswer(s, Undefined)
      Then(state) == DeviceAnswer(state, Undefined)
  IN IF RegActive(s, reg) = 0 THEN DeviceRefused(s, "InvalidStateError")
     ELSE IF ~PermissionIsGiven(s, s.realmId, N("background-sync")) THEN DeviceRefused(s, "NotAllowedError")
     ELSE IF ~RegIsSeen(s, reg) THEN DeviceRefused(s, "InvalidAccessError")
     ELSE IF at = 0 THEN LET kept == Then(new) IN [kept EXCEPT !.s = SyncFire(@, reg, a[1])]
     ELSE IF one.state = "waiting" THEN [added EXCEPT !.s = SyncFire(@, reg, a[1])] ELSE Then(SyncPut(s, reg, a[1], [state |-> "again"]))
SyncTags(s, list) == DeviceList(s, [i \in DOMAIN list |-> list[i].tag] \o <<>>)
SyncManager_getTags(s, this, a) == SyncTags(s, ServeReg(s, Slots(s, this).reg).syncs)

\* Periodic Background Sync, https://wicg.github.io/periodic-background-sync. The least interval of this host is longer than any run, so no event comes.
ServiceWorkerRegistration_get_periodicSync(s, this) == RegManager(s, this, "periodicSync", "PeriodicSyncManager")
PeriodicSyncManager_register(s, this, a) ==
  LET reg == Slots(s, this).reg
      list == ServeReg(s, reg).periods
      one == [tag |-> a[1], interval |-> a[2]["minInterval"]]
      isKnown == \E i \in DOMAIN list : list[i].tag = a[1]
  IN IF RegActive(s, reg) = 0 THEN DeviceRefused(s, "InvalidStateError")
     ELSE IF ~PermissionIsGiven(s, s.realmId, N("periodic-background-sync")) THEN DeviceRefused(s, "NotAllowedError")
     ELSE IF ~RegIsSeen(s, reg) THEN DeviceRefused(s, "InvalidAccessError")
     ELSE DeviceAnswer(SetServeReg(s, reg, [periods |-> IF isKnown THEN [i \in DOMAIN list |-> IF list[i].tag = a[1] THEN one ELSE list[i]] \o <<>> ELSE Append(list, one)]), Undefined)
PeriodicSyncManager_getTags(s, this, a) == SyncTags(s, ServeReg(s, Slots(s, this).reg).periods)
PeriodicSyncManager_unregister(s, this, a) ==
  LET reg == Slots(s, this).reg IN DeviceAnswer(SetServeReg(s, reg, [periods |-> SelectSeq(ServeReg(s, reg).periods, LAMBDA one : one.tag # a[1])]), Undefined)

\* Content Index, https://wicg.github.io/content-index. The host shows no entries, so it selects no icons and nobody deletes an entry.
ServiceWorkerRegistration_get_index(s, this) == RegManager(s, this, "index", "ContentIndex")
ContentIndex_add(s, this, a) ==
  LET reg == Slots(s, this).reg
      list == ServeReg(s, reg).index
      url == WebParseUrl(a[1]["url"].value, WebBaseUrl(s, WebPage(s).document))
      isKnown == \E i \in DOMAIN list : list[i]["id"] = a[1]["id"]
      isEmpty == \E name \in {"id", "title", "description", "url"} : a[1][name] = EmptyStr
      bad == DeviceBad(s)
  IN IF RegActive(s, reg) = 0 \/ isEmpty \/ ~url.ok THEN bad
     ELSE IF ServeMatch(s, ServeReg(s, reg).key, WebWriteUrl(url.url)) # reg \/ N("fetch") \notin ServeWorker(s, RegActive(s, reg)).types THEN bad
     ELSE DeviceAnswer(SetServeReg(s, reg, [index |-> IF isKnown THEN [i \in DOMAIN list |-> IF list[i]["id"] = a[1]["id"] THEN a[1] ELSE list[i]] \o <<>> ELSE Append(list, a[1])]), Undefined)
ContentIndex_delete(s, this, a) ==
  LET reg == Slots(s, this).reg IN DeviceAnswer(SetServeReg(s, reg, [index |-> SelectSeq(ServeReg(s, reg).index, LAMBDA one : one["id"] # a[1])]), Undefined)
ContentIndex_getAll(s, this, a) ==
  LET made == WebOfValue(s, [k |-> "sequence", t |-> [k |-> "dictionary", name |-> "ContentDescription"]], ServeReg(s, Slots(s, this).reg).index) IN DeviceAnswer(made.s, made.v)

\* Cookie change subscriptions, https://cookiestore.spec.whatwg.org.
ServiceWorkerGlobalScope_get_cookieStore(s, this) == Window_get_cookieStore(s, Intrinsic(s, "GlobalObject"))
ServiceWorkerRegistration_get_cookies(s, this) == RegManager(s, this, "cookies", "CookieStoreManager")
\* The subscriptions that some options are, or Absent.
CookieWishes(s, reg, list) ==
  LET scope == ServeReg(s, reg).scope
      Read(options) ==
        LET url == WebParseUrl(options["url"].value, WebBaseUrl(s, WebPage(s).document))
        IN [name |-> IF "name" \in DOMAIN options THEN Str(WebCookieTrim(options["name"].value)) ELSE Absent,
            url |-> IF "url" \notin DOMAIN options THEN scope ELSE IF url.ok THEN WebWriteUrl(url.url) ELSE <<>>]
      wishes == [i \in DOMAIN list |-> Read(list[i])] \o <<>>
  IN IF \E i \in DOMAIN wishes : ~FetchStarts(wishes[i].url, scope) THEN Absent ELSE wishes
CookieStoreManager_subscribe(s, this, a) ==
  LET reg == Slots(s, this).reg
      wishes == CookieWishes(s, reg, a[1])
      kept == WebFold(LAMBDA acc, wish : IF \E i \in DOMAIN acc : acc[i] = wish THEN acc ELSE Append(acc, wish), ServeReg(s, reg).cookies, wishes)
  IN IF wishes = Absent THEN DeviceBad(s) ELSE DeviceAnswer(SetServeReg(SetWebState(s, [hasCookieStore |-> TRUE]), reg, [cookies |-> kept]), Undefined)
CookieStoreManager_unsubscribe(s, this, a) ==
  LET reg == Slots(s, this).reg
      wishes == CookieWishes(s, reg, a[1])
      kept == SelectSeq(ServeReg(s, reg).cookies, LAMBDA one : \A i \in DOMAIN wishes : wishes[i] # one)
  IN IF wishes = Absent THEN DeviceBad(s) ELSE DeviceAnswer(SetServeReg(s, reg, [cookies |-> kept]), Undefined)
CookieStoreManager_getSubscriptions(s, this, a) ==
  LET list == ServeReg(s, Slots(s, this).reg).cookies
      Step(got, one) == LET made == WebRecord(got.s, (IF one.name = Absent THEN <<>> ELSE <<<<SV("name"), one.name>>>>) \o <<<<SV("url"), Str(one.url)>>>>) IN [s |-> made.s, v |-> Append(got.v, made.v)]
      found == WebFold(Step, [s |-> s, v |-> <<>>], list)
  IN DeviceList(found.s, found.v)
ExtendableCookieChangeEvent_get_changed(s, this) == CookieEventList(s, this, "changed", "changedCookies")
ExtendableCookieChangeEvent_get_deleted(s, this) == CookieEventList(s, this, "deleted", "deletedCookies")
