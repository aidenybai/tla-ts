\* Notifications. The agent's notices are the list of notifications, each [id, origin, page, reg, object, data, fields]: reg is the number of the service
\* worker registration of a persistent one, or 0, and object the one Notification object of another. The platform replaces a notification
\* by its tag and shows two actions, but no images, icons or badges, so it fetches none. Nobody clicks or closes one.
NoticeActions == 2
NoticeState(s) == LET state == PermissionAt(s, s.realmId, N("notifications")) IN IF state = N("prompt") THEN N("default") ELSE state
NoticeUrl(s, options, name) ==
  LET url == WebParseUrl(options[name].value, WebBaseUrl(s, WebPage(s).document)) IN IF name \notin DOMAIN options THEN Absent ELSE IF url.ok THEN Str(WebWriteUrl(url.url)) ELSE Absent
\* Creates a notification, as a completion.
NoticeMake(s, title, options) ==
  LET Shown(name) == LET url == NoticeUrl(s, options, name) IN IF url = Absent THEN EmptyStr ELSE url
      One(entry) ==
        LET Linked(name) == IF NoticeUrl(s, entry, name) = Absent THEN <<>> ELSE name :> NoticeUrl(s, entry, name) IN ("action" :> entry["action"]) @@ ("title" :> entry["title"]) @@ Linked("navigate") @@ Linked("icon")
      asked == options["actions"]
      message == WebSerializeStored(s, options["data"])
      made == WebNextId(message.s)
      fields == [title |-> title, navigate |-> Shown("navigate"), image |-> Shown("image"), icon |-> Shown("icon"), badge |-> Shown("badge"), timestamp |-> IF "timestamp" \in DOMAIN options THEN options["timestamp"] ELSE Num(WebNowOf(s)),
                 acts |-> [i \in 1..LayoutMin(Len(asked), NoticeActions) |-> One(asked[i])] \o <<>>]
                @@ [name \in {"dir", "lang", "body", "tag", "renotify", "silent", "requireInteraction"} |-> options[name]]
  IN IF options["renotify"] = True /\ options["tag"] = EmptyStr THEN ThrowTypeError(s) ELSE IF IsAbrupt(message) THEN message
     ELSE Ok(made.s, [id |-> made.v, origin |-> WebOriginUrl(s), page |-> s.realmId, reg |-> 0, object |-> Null, data |-> Val(message), fields |-> fields])
NoticeTell(s, notice, type) == IF notice.object = Null THEN s ELSE EnterRealm(DeviceFireLater(EnterRealm(s, notice.page), notice.object, type), s.realmId)
\* The show steps, once the permission is there.
NoticeShow(s, notice) ==
  LET list == WebState(s).notices
      Is(other) == notice.fields.tag # EmptyStr /\ other.fields.tag = notice.fields.tag /\ NavSameOrigin(other.origin, notice.origin)
      old == SelectSeq(list, Is)
      s1 == IF old = <<>> THEN s ELSE NoticeTell(s, old[1], N("close"))
  IN NoticeTell(SetWebState(s1, [notices |-> IF old = <<>> THEN Append(list, notice) ELSE [i \in DOMAIN list |-> IF list[i] = old[1] THEN notice ELSE list[i]] \o <<>>]), notice, N("show"))
Notification_new(s, this, a) ==
  LET made == NoticeMake(s, a[1], a[2])
      worker == WebPage(s).worker
      notice == [Val(made) EXCEPT !.object = this]
      s1 == SetSlots(made.s, this, [notice |-> notice.id, data |-> notice.data] @@ notice.fields)
  IN IF (IF worker = Absent THEN FALSE ELSE worker.kind = "ServiceWorker") \/ a[2]["actions"] # <<>> THEN ThrowTypeError(s) ELSE IF IsAbrupt(made) THEN made
     ELSE Ok(IF NoticeState(s) = N("granted") THEN NoticeShow(s1, notice) ELSE DeviceFireLater(s1, this, N("error")), this)
Notification_get_permission(s, this) == Ok(s, Str(NoticeState(s)))
Notification_get_maxActions(s, this) == Ok(s, IntV(NoticeActions))
Notification_requestPermission(s, this, a) ==
  LET state == NoticeState(s)
      answer == Str(IF state = N("default") THEN N("denied") ELSE state)
      told == IF a[1] = Absent THEN s ELSE WebAddTimer(s, NumFromInt(0), [kind |-> "timer", handler |-> a[1], args |-> <<answer>>, handle |-> 0, isRepeating |-> FALSE]).s
  IN DeviceAnswer(told, answer)
WebSlots_Notification == {"title", "dir", "lang", "body", "navigate", "tag", "image", "icon", "badge", "timestamp", "renotify", "silent", "requireInteraction"}
Notification_get_data(s, this) ==
  LET slots == Slots(s, this)
      read == WebDeserializeWith(s, slots.data)
      value == IF IsAbrupt(read) THEN Null ELSE Val(read).value
  IN IF "shownData" \in DOMAIN slots THEN Ok(s, slots.shownData) ELSE Ok(SetSlots(read.s, this, [shownData |-> value]), value)
Notification_get_actions(s, this) ==
  LET Step(got, action) == LET made == WebOfDictionary(got.s, "NotificationAction", action) IN [s |-> SetIntegrityLevel(made.s, made.v, "frozen").s, list |-> Append(got.list, made.v)]
      made == WebFold(Step, [s |-> s, list |-> <<>>], Slots(s, this).acts)
  IN WebKeptArray(made.s, this, "actions", made.list)
Notification_close(s, this, a) ==
  LET list == WebState(s).notices
      own == SelectSeq(list, LAMBDA notice : notice.id = Slots(s, this).notice)
  IN Ok(IF own = <<>> THEN s ELSE NoticeTell(SetWebState(s, [notices |-> SelectSeq(list, LAMBDA notice : notice # own[1])]), own[1], N("close")), Undefined)
