\* Push messages, https://w3c.github.io/push-api. The agent's pushes are the subscriptions, each [id, key, scope, isVisible, server, secret,
\* public, auth, path]: its storage key, the code units of its scope, the octets of its application server's key, or Absent, its P-256 key pair and
\* authentication secret, and the path of its endpoint. The host is its own push service (RFC 8030), which no name server knows, and delivers
\* a message at once.
PushManagerAttribute_get_pushManager(s, this) ==
  WebSame(s, this, "pushManager", "PushManager", [reg |-> IF WebIs(s, this, "ServiceWorkerRegistration") THEN Slots(s, this).reg ELSE 0, realm |-> WebHomeOf(s, this)])
PushHost == N("push.invalid")
PushIsHost(url) == IF url.scheme = N("https") THEN WebWriteHost(url) = PushHost ELSE FALSE
PushFind(s, key, scope) == LET found == SelectSeq(WebState(s).pushes, LAMBDA one : one.key = key /\ one.scope = scope) IN IF found = <<>> THEN Absent ELSE found[1]
PushEndpoint(push) == N("https://") \o PushHost \o push.path
PushBase64(units) == LET read == FromBase64(units, "base64url", "loose", MaxByteLength) IN IF read.error THEN Absent ELSE read.bytes
PushText(bytes) == EncodeBase64(bytes, 1, Base64UrlDigits, TRUE)
\* Makes a subscription, as [s, v].
PushMake(s, key, scope, isVisible, server) ==
  LET curve == CurveOf("P-256")
      id == WebNextId(s)
      secret == CryptoRandomBelow(id.s, curve.order.modulus)
      auth == CryptoRandom(secret.s, 16)
      name == CryptoRandom(auth.s, 16)
      made == [id |-> id.v, key |-> key, scope |-> scope, isVisible |-> isVisible, server |-> server, secret |-> secret.v,
               public |-> CurveWrite(curve, CurvePlain(curve, CurveTimes(curve, secret.v, curve.start))), auth |-> auth.v, path |-> N("/") \o PushText(name.v)]
  IN [s |-> SetWebState(name.s, [pushes |-> Append(WebState(s).pushes, made)]), v |-> made]
PushDrop(s, id) == SetWebState(s, [pushes |-> SelectSeq(WebState(s).pushes, LAMBDA one : one.id # id)])
\* A message's octets (RFC 8291 and RFC 8188), or Absent where they aren't one encrypted record.
PushOpen(push, body) ==
  LET curve == CurveOf("P-256")
      size == BigFrom(FetchAt(body, 17, 4))
      sender == FetchAt(body, 22, body[21])
      sealed == WebFrom(body, 22 + body[21])
      point == CurveRead(curve, sender)
      shared == BigTo(CurvePlain(curve, CurveTimes(curve, push.secret, point)).x, 32)
      input == ExpandKey("SHA-256", shared, push.auth, N("WebPush: info") \o <<0>> \o push.public \o sender, 32)
      Derived(info, count) == ExpandKey("SHA-256", input, SubSeq(body, 1, 16), N("Content-Encoding: ") \o info \o <<0>>, count)
      start == GaloisStart(Derived(N("aes128gcm"), 16), Derived(N("nonce"), 12))
      covered == SubSeq(sealed, 1, Len(sealed) - 16)
      plain == GaloisCover(start, covered)
      ends == {i \in DOMAIN plain : plain[i] # 0}
      last == CHOOSE i \in ends : \A j \in ends : j <= i
  IN IF Len(body) < 21 THEN Absent ELSE IF body[21] # 65 \/ Len(sealed) < 17 \/ BigLess(size, BNFromInt(Len(sealed))) THEN Absent
     ELSE IF point = Empty THEN Absent ELSE IF GaloisTag(start, <<>>, covered, 16) # WebFrom(sealed, Len(sealed) - 15) THEN Absent
     ELSE IF ends = {} THEN Absent ELSE IF plain[last] # 2 THEN Absent ELSE SubSeq(plain, 1, last - 1)
\* Whether a request proves that it's from the application server that a subscription names (RFC 8292).
PushIsSigned(s, push, given) ==
  LET pairs == IF given = Absent THEN <<>> ELSE WebSplitOn(WebFrom(given, 7), 44)
      Read(name) == LET found == SelectSeq([i \in DOMAIN pairs |-> WebStrip(pairs[i])] \o <<>>, LAMBDA pair : FetchStarts(pair, name \o <<61>>)) IN IF found = <<>> THEN <<>> ELSE WebFrom(found[1], Len(name) + 2)
      token == WebSplitOn(Read(N("t")), 46)
      claims == ParseJSON(WebUtf8Decode(PushBase64(token[2])))
      Claim(name) == LET found == IF claims = None THEN <<>> ELSE IF claims.type # "object" THEN <<>> ELSE SelectSeq(claims.members, LAMBDA member : member[1] = name) IN IF found = <<>> THEN Absent ELSE IF found[Len(found)][2].type = "value" THEN found[Len(found)][2].value ELSE Absent
      until == Claim(N("exp"))
      now == NumDivide(WebNowOf(s), NumFromInt(1000))
      isTimely == IF until = Absent THEN FALSE ELSE IF ~IsNumber(until) THEN FALSE ELSE WebState(s).timeOrigin = Absent \/ (NumLess(now, until.value) /\ ~NumLess(NumAdd(now, NumFromInt(86400)), until.value))
      signature == PushBase64(token[3])
  IN IF given = Absent THEN FALSE ELSE IF ~FetchStarts(WebLower(given), N("vapid ")) \/ Len(token) # 3 THEN FALSE
     ELSE IF \E i \in 1..3 : PushBase64(token[i]) = Absent THEN FALSE
     ELSE /\ PushBase64(Read(N("k"))) = push.server /\ Claim(N("aud")) = Str(N("https://") \o PushHost) /\ isTimely
          /\ CurveVerify(CurveOf("P-256"), CurveRead(CurveOf("P-256"), push.server), DigestOf("SHA-256", token[1] \o <<46>> \o token[2]), signature)
\* What the push service answers to a request, and what it does then.
PushAnswer(s, q) ==
  LET url == NetUrl(q)
      found == SelectSeq(WebState(s).pushes, LAMBDA one : one.path = WebWritePath(url))
      shared == <<<<N("Access-Control-Allow-Origin"), N("*")>>, <<N("Access-Control-Expose-Headers"), N("Location")>>>>
      Reply(status, list) == [status |-> status, text |-> Absent, list |-> shared \o list, bytes |-> <<>>, delay |-> 0, rest |-> Absent]
  IN CASE q.method = N("OPTIONS") -> Reply(200, <<<<N("Access-Control-Allow-Methods"), N("POST")>>, <<N("Access-Control-Allow-Headers"), N("authorization, content-encoding, content-type, ttl, topic, urgency")>>>>)
       [] q.method # N("POST") -> Reply(405, <<<<N("Allow"), N("POST")>>>>)
       [] found = <<>> -> Reply(404, <<>>)
       [] ~FetchHas(q.list, N("ttl")) -> Reply(400, <<>>)
       [] (IF found[1].server = Absent THEN FALSE ELSE ~PushIsSigned(s, found[1], FetchGet(q.list, N("authorization")))) -> Reply(IF FetchHas(q.list, N("authorization")) THEN 403 ELSE 401, <<>>)
       [] (IF q.body = Absent THEN FALSE ELSE Len(q.body) > 4096) -> Reply(413, <<>>)
       [] OTHER -> Reply(201, <<<<N("Location"), PushEndpoint(found[1]) \o N("/m")>>>>)
PushTaken(s, q, answer) ==
  LET push == SelectSeq(WebState(s).pushes, LAMBDA one : one.path = WebWritePath(NetUrl(q)))[1]
      isEmpty == IF q.body = Absent THEN TRUE ELSE q.body = <<>>
      isCoded == IF FetchHas(q.list, N("content-encoding")) THEN WebLower(FetchGet(q.list, N("content-encoding"))) = N("aes128gcm") ELSE FALSE
      bytes == PushOpen(push, q.body)
  IN IF answer.status # 201 THEN s ELSE IF isEmpty THEN PushReceive(s, push, Null, 1) ELSE IF ~isCoded \/ bytes = Absent THEN s ELSE PushReceive(s, push, bytes, 1)
\* The steps of receiving a message, whose octets are Null where it has none. A declarative one shows its notification.
PushReceive(s, push, bytes, tries) ==
  LET serving == WebState(s).serving
      regs == IF serving = Absent THEN <<>> ELSE serving.regs
      found == {i \in DOMAIN regs : regs[i].isIn /\ regs[i].key = push.key /\ regs[i].scope = push.scope}
      reg == IF found = {} THEN 0 ELSE CHOOSE i \in found : TRUE
      worker == IF reg = 0 THEN 0 ELSE regs[reg].active
      pages == SelectSeq([id \in 1..Len(s.realms) |-> id] \o <<>>, LAMBDA id : IF WebPageAt(s, id).isClosed THEN FALSE ELSE WebInPage(s, id, LAMBDA t : [s |-> t, v |-> StorageKey(t)]).v = push.key)
      home == IF worker # 0 THEN serving.workers[worker].page ELSE IF pages = <<>> THEN 0 ELSE pages[1]
      declared == WebInPage(s, home, LAMBDA t : PushDeclared(t, push, bytes))
      notice == [declared.notice EXCEPT !.reg = reg]
      Told(data, shown) == [step |-> "push", reg |-> reg, bytes |-> data, notice |-> shown, tries |-> tries]
      At(state, task) == EnterRealm(WebAddTimer(EnterRealm(state, home), NumFromInt(0), [kind |-> "serve"] @@ task).s, s.realmId)
      isDeclared == IF home = 0 \/ bytes = Null THEN FALSE ELSE declared.notice # Absent
  IN IF isDeclared THEN IF declared.isMutable /\ worker # 0 THEN At(declared.s, Told(Null, notice)) ELSE PushShow(declared.s, home, notice)
     ELSE IF worker = 0 THEN s ELSE At(s, Told(bytes, Absent))
PushShow(s, home, notice) == WebInPage(s, home, LAMBDA t : [s |-> IF NoticeState(t) = N("granted") THEN NoticeShow(t, notice) ELSE t]).s
\* The declarative push message parser (§3.3), as [s, notice, isMutable], where notice is Absent for another message.
PushDeclared(s, push, bytes) ==
  LET tree == ParseJSON(WebUtf8Decode(bytes))
      Member(node, name) == LET found == IF node = Absent THEN <<>> ELSE IF node.type # "object" THEN <<>> ELSE SelectSeq(node.members, LAMBDA member : member[1] = name) IN IF found = <<>> THEN Absent ELSE found[Len(found)][2]
      Value(node, kind) == IF node = Absent THEN Absent ELSE IF node.type # "value" THEN Absent ELSE IF node.value.type = kind THEN node.value ELSE Absent
      version == Value(Member(tree, N("web_push")), "number")
      given == Member(tree, N("notification"))
      Text(name) == Value(Member(given, name), "string")
      Flag(name) == Value(Member(given, name), "boolean")
      base == WebParseUrl(push.scope, Empty).url
      Linked(node, name) == LET text == Value(Member(node, name), "string") IN LET url == WebParseUrl(text.value, base) IN IF text = Absent THEN Absent ELSE IF url.ok THEN Str(WebWriteUrl(url.url)) ELSE Absent
      Kept(name, value) == IF value = Absent THEN <<>> ELSE name :> value
      direction == Text(N("dir"))
      stamp == Value(Member(given, N("timestamp")), "number")
      isStamp == IF stamp = Absent THEN FALSE ELSE NumIsFinite(stamp.value) /\ ~NumLess(stamp.value, PosZero) /\ MathFloor(stamp.value) = stamp.value
      data == Member(given, N("data"))
      shown == IF data = Absent THEN [s |-> s, v |-> Null] ELSE JSONEvaluate(s, data, FALSE)
      list == Member(given, N("actions"))
      items == IF list = Absent THEN <<>> ELSE IF list.type = "array" THEN list.items ELSE <<>>
      IsAction(node) == \A name \in {N("action"), N("title"), N("navigate")} : Value(Member(node, name), "string") # Absent
      Action(node) == ("action" :> Value(Member(node, N("action")), "string")) @@ ("title" :> Value(Member(node, N("title")), "string")) @@ ("navigate" :> Linked(node, N("navigate"))) @@ Kept("icon", Linked(node, N("icon")))
      defaults == WebConvert(shown.s, Undefined, [k |-> "dictionary", name |-> "NotificationOptions"])
      actions == SelectSeq(items, IsAction)
      options == Kept("dir", IF direction = Absent THEN Absent ELSE IF direction.value \in {N("auto"), N("ltr"), N("rtl")} THEN direction ELSE Absent)
                 @@ Kept("lang", Text(N("lang"))) @@ Kept("body", Text(N("body"))) @@ Kept("tag", Text(N("tag"))) @@ Kept("navigate", Linked(given, N("navigate")))
                 @@ Kept("image", Linked(given, N("image"))) @@ Kept("icon", Linked(given, N("icon"))) @@ Kept("badge", Linked(given, N("badge")))
                 @@ Kept("timestamp", IF isStamp THEN stamp ELSE Absent) @@ Kept("renotify", Flag(N("renotify"))) @@ Kept("silent", Flag(N("silent"))) @@ Kept("requireInteraction", Flag(N("requireInteraction")))
                 @@ ("data" :> shown.v) @@ ("actions" :> [i \in DOMAIN actions |-> Action(actions[i])] \o <<>>) @@ Val(defaults)
      made == NoticeMake(defaults.s, Text(N("title")), options)
      none == [s |-> s, notice |-> Absent, isMutable |-> FALSE]
  IN IF tree = None \/ version = Absent THEN none ELSE IF version.value # NumFromInt(8030) \/ Text(N("title")) = Absent \/ Linked(given, N("navigate")) = Absent THEN none
     ELSE IF \E i \in DOMAIN actions : Linked(actions[i], N("navigate")) = Absent THEN none
     ELSE IF IsAbrupt(made) THEN none ELSE [s |-> made.s, notice |-> Val(made), isMutable |-> Value(Member(tree, N("mutable")), "boolean") = True]
