\* The tls_wrap binding (crypto_tls.cc). A TLSWrap is a stream over another one, which it listens to. Its connection is in its slot ssl, which is
\* Absent once destroyed. The octets that go below are the connection's output, and those that came from there its input.
NodeTlsStart ==
  [hasSessions |-> FALSE, isAwaiting |-> FALSE, isLimited |-> FALSE, helloTold |-> FALSE, helloAnswered |-> FALSE, isWriting |-> FALSE, isStarted |-> FALSE, isShut |-> FALSE, certificate |-> "none", isEnded |-> FALSE,
   isScheduled |-> FALSE, isOpen |-> FALSE, isDue |-> FALSE, hasAlpn |-> FALSE, isPinned |-> FALSE, named |-> <<>>, depth |-> 0, calls |-> 0, next |-> Absent, answer |-> Absent, pending |-> <<>>, size |-> 0,
   writing |-> Absent, empty |-> Absent, shutting |-> Absent]
NodeTlsWrap(s, v) == Slots(s, v).wrap
NodeTlsSet(s, v, fields) == SetSlots(s, v, [wrap |-> fields @@ NodeTlsWrap(s, v)])
NodeTlsSsl(s, v) == Slots(s, v).ssl
Node_tls_wrap_wrap(s, this, a) ==
  LET class == NodeField(s, "tls_wrap", N("TLSWrap"))
      given == NodeTls(s, a[2])
      isServer == a[3] = True
      fields == [below |-> a[1], context |-> a[2], isServer |-> isServer, hasOlder |-> a[4] = True] @@ NodeTlsStart
      made == NodeWrap(s, class, N("TLSWRAP"), [transport |-> "tls", handle |-> "open", wrap |-> fields, ssl |-> TlsConnection(given, isServer)] @@ NodeStreamStart)
  IN IF IsAbrupt(made) THEN made ELSE Ok(SetSlots(made.s, a[1], [listener |-> Val(made)]), Val(made))
NodeBases_tls_wrap_TLSWrap == <<"Stream", "Async">>
Node_tls_wrap_TLSWrap_new(s, nt, a) == NodeLazyWrap(s, nt)
Node_tls_wrap_injectOpenSSLErrorForTesting(s, this, a) == Ok(SetNode(s, [hasSslError |-> TRUE]), Undefined)
Node_tls_wrap_hasOpenSSLErrorForTesting(s, this, a) == Ok(s, Bool(NodeState(s).hasSslError))

\* A call into the connection. What it tells the program first puts the connection back, since the program may use it.
NodeTlsEnter(s, v) ==
  LET wrap == NodeTlsWrap(s, v) IN [s |-> NodeTlsSet(IF NodeState(s).hasSslError THEN SetNode(s, [hasSslError |-> FALSE]) ELSE s, v, [calls |-> wrap.calls + 1]), v |-> v, ssl |-> [NodeTlsSsl(s, v) EXCEPT !.errors = <<>>]]
NodeTlsStow(r) == IF NodeTlsSsl(r.s, r.v) = Absent THEN r.s ELSE SetSlots(r.s, r.v, [ssl |-> r.ssl])
NodeTlsLeave(r) == LET stowed == NodeTlsStow(r) IN NodeTlsSet(stowed, r.v, [calls |-> NodeTlsWrap(stowed, r.v).calls - 1])
NodeTlsBack(s, r) == IF NodeTlsSsl(s, r.v) = Absent THEN [r EXCEPT !.s = s] ELSE [r EXCEPT !.s = s, !.ssl = NodeTlsSsl(s, r.v)]
NodeTlsTold(r, key, args) == LET told == NodeCall(NodeTlsStow(r), r.v, key, args) IN [r |-> NodeTlsBack(told.s, r), v |-> IF IsAbrupt(told) THEN Undefined ELSE Val(told)]
TlsSeconds(s) == NumToInt(MathFloor(NumDivide(SystemTime(s), NumFromInt(1000))))
\* What the connection tells its owner. The arithmetic of a handshake takes this host a millisecond.
TlsTell(r, kind, value) ==
  LET wrap == NodeTlsWrap(r.s, r.v)
      octets == IF kind = "session" THEN TlsSessionOctets(value) ELSE <<>>
      id == NodeBuffer(r.s, value.id)
      session == NodeBuffer(id.s, octets)
      waiting == IF wrap.isServer THEN NodeTlsSet(session.s, r.v, [isAwaiting |-> TRUE]) ELSE session.s
      Hex(bytes) == NodeTextOf(bytes, NodeHex)
      line == NodeBuffer(r.s, value[1] \o <<32>> \o Hex(value[2]) \o <<32>> \o Hex(value[3]) \o <<10>>)
      opened == [r EXCEPT !.s = SetWebState(NodeTlsSet(@, r.v, [isOpen |-> TRUE]), [time |-> NodeNow(@) + 1])]
  IN CASE IsExiting(r.s) -> r
       [] kind = "start" -> NodeTlsTold(r, SV("onhandshakestart"), <<IntV(NodeNow(r.s))>>).r
       [] kind = "done" -> NodeTlsTold(opened, SV("onhandshakedone"), <<>>).r
       [] kind = "session" -> (IF ~wrap.hasSessions \/ Len(octets) > 10240 THEN r ELSE NodeTlsTold([r EXCEPT !.s = waiting], SV("onnewsession"), <<id.v, session.v>>).r)
       [] kind = "log" -> (IF ~NodeHasSlot(r.s, wrap.context, "logs") THEN r ELSE NodeTlsTold([r EXCEPT !.s = line.s], SV("onkeylog"), <<line.v>>).r)
TlsAsk(r, kind, value) ==
  LET wrap == NodeTlsWrap(r.s, r.v)
      Give(did, v) == [r |-> did, v |-> v]
      Put(fields) == [r EXCEPT !.s = NodeTlsSet(@, r.v, fields)]
      Later(did, fields) == [did EXCEPT !.s = NodeImmediate(@, [kind |-> "tls", handle |-> r.v] @@ fields, TRUE)]
      status == IF value = <<>> THEN [s |-> r.s, v |-> Null] ELSE NodeBuffer(r.s, value)
      protocols == NodeBuffer(r.s, ConcatMap(value, TlsShort))
      picked == NodeTlsTold([r EXCEPT !.s = protocols.s], SV("ALPNCallback"), <<protocols.v>>)
      offered == ConcatMap(value, TlsShort)
      place == NodeInt(picked.v)
      shared == SelectSeq(TlsSizedList(r.ssl.protos, 1), LAMBDA one : one \in Range(value))
      named == LET schedule == Later(Put([certificate |-> "running"]), [did |-> "certificate", name |-> NodeTlsNameOf(r.ssl), isAsked |-> r.ssl.asksStatus]) IN schedule
  IN CASE kind = "hello" -> NodeTlsHello(r, value)
       [] kind = "certificate" -> (IF ~wrap.isServer \/ wrap.certificate = "none" THEN Give(r, 1) ELSE IF wrap.certificate = "running" THEN Give(r, 0 - 1) ELSE Give(named, 0 - 1))
       [] kind = "status" -> Give(NodeTlsTold([r EXCEPT !.s = status.s], SV("onocspresponse"), <<status.v>>).r, 1)
       [] kind = "answer" -> (IF wrap.answer = Absent THEN Give(r, <<>>) ELSE Give(Put([answer |-> Absent]), WebSourceBytes(r.s, wrap.answer)))
       [] kind = "protocol" -> (IF wrap.hasAlpn THEN (IF picked.v = Undefined THEN Give(picked.r, Empty) ELSE Give(picked.r, SubSeq(offered, place + 2, place + 1 + offered[place + 1])))
                                ELSE IF r.ssl.protos = <<>> THEN Give(r, Absent) ELSE IF shared = <<>> THEN Give(r, Empty) ELSE Give(r, shared[1]))
       [] kind = "find" -> (IF wrap.isLimited \/ wrap.next = Absent THEN Give(r, Absent) ELSE Give(Put([next |-> Absent]), wrap.next))
       [] kind = "ticketKeys" -> NodeTlsTicketKeys(r, value)
       [] kind = "clientPsk" -> NodeTlsClientPsk(r, value)
       [] kind = "serverPsk" -> NodeTlsServerPsk(r, value)
\* The server's name that the other side asked for, or that a client asks for (SSL_get_servername).
NodeTlsNameOf(ssl) == IF ssl.isHit /\ ~TlsIsModern(ssl) /\ (ssl.isServer \/ ssl.session.name # <<>>) THEN ssl.session.name ELSE ssl.name
\* A hello comes twice where it waits for the program or for other keys. The name that the first one asks for has to stay (EarlyClientHelloCallback).
NodeTlsHello(r, hello) ==
  LET wrap == NodeTlsWrap(r.s, r.v)
      context == r.ssl.tls.session
      owner == NodeOuterOf(r.s, r.v)
      named == IF hello.name = <<>> THEN r.s ELSE NodeSet(r.s, owner, N("servername"), Str(hello.name))
      isLimited == context = <<>> /\ (r.ssl.verify % 2 = 1 \/ r.ssl.hasPsk)
      pinned == NodeTlsSet(named, r.v, [isPinned |-> TRUE, named |-> hello.name, isLimited |-> isLimited])
      first == IF wrap.isPinned THEN r ELSE [r EXCEPT !.s = pinned, !.ssl.options = IF isLimited THEN @ \cup {14} ELSE @, !.ssl.context = IF context = <<>> THEN @ ELSE DigestOf("SHA-256", context \o <<0>> \o hello.name)]
      told == NodeTlsSet(NodeImmediate(first.s, [kind |-> "tls", handle |-> r.v, did |-> "hello", id |-> hello.id, hasTicket |-> hello.hasTicket], TRUE), r.v, [helloTold |-> TRUE])
  IN IF hello.name = Empty THEN [r |-> r, v |-> 50] ELSE IF wrap.isPinned /\ wrap.named # hello.name THEN [r |-> r, v |-> 47] ELSE IF ~wrap.hasSessions \/ wrap.helloAnswered THEN [r |-> first, v |-> 1]
     ELSE [r |-> IF wrap.helloTold THEN first ELSE [first EXCEPT !.s = told], v |-> 0 - 1]
NodeOuterOf(s, v) == LET owner == Val(Get(s, v, NodeSymbol("owner_symbol"))) IN IF IsObject(owner) THEN NodeOuterOf(s, owner) ELSE v
\* The keys of tickets are the context's own ones, or what the program's function answers with.
NodeTlsTicketKeys(r, value) ==
  LET context == NodeTlsWrap(r.s, r.v).context
      tls == IF NodeTls(r.s, context) = Absent THEN r.ssl.tls ELSE NodeTls(r.s, context)
      Part(i) == SubSeq(tls.tickets, 16 * i - 15, 16 * i)
      fresh == CryptoRandom(r.s, 16)
      own == [result |-> IF value = Absent THEN 1 ELSE IF value[1] = Part(1) THEN 1 ELSE 0, name |-> Part(1), iv |-> IF value = Absent THEN fresh.v ELSE value[2], key |-> Part(3), mac |-> Part(2)]
      name == NodeBuffer(NodeTlsStow(r), IF value = Absent THEN Repeat(0, 16) ELSE value[1])
      iv == NodeBuffer(name.s, IF value = Absent THEN Repeat(0, 16) ELSE value[2])
      callback == Get(iv.s, context, SV("onticketkeycallback"))
      told == NodeCallFrom(callback.s, context, context, Val(callback), <<name.v, iv.v, Bool(value = Absent)>>, PosZero, PosZero, r.s.contextFrame)
      back == NodeTlsBack(told.s, r)
      list == CreateListFromArrayLike(told.s, Val(told), "all")
      Bytes(i) == IF Len(Val(list)) < i THEN <<>> ELSE IF WebIsSource(told.s, Val(list)[i]) THEN WebSourceBytes(told.s, Val(list)[i]) ELSE <<>>
      result == NodeInt(Val(list)[1])
      Failed == [result |-> 0 - 1, name |-> <<>>, iv |-> <<>>, key |-> <<>>, mac |-> <<>>]
  IN IF ~tls.asksTickets THEN [r |-> IF value = Absent THEN [r EXCEPT !.s = fresh.s] ELSE r, v |-> own] ELSE IF ~IsCallable(callback.s, Val(callback)) \/ IsAbrupt(told) THEN [r |-> back, v |-> Failed] ELSE IF ~IsObject(Val(told)) THEN [r |-> back, v |-> Failed]
     ELSE IF Val(IsArray(told.s, Val(told))) # True THEN [r |-> back, v |-> Failed] ELSE IF Val(list) = <<>> THEN [r |-> back, v |-> Failed] ELSE IF ~IsNumber(Val(list)[1]) THEN [r |-> back, v |-> Failed]
     ELSE IF result < 0 \/ Len(Bytes(3)) # 16 \/ (value = Absent /\ (Len(Bytes(4)) # 16 \/ Len(Bytes(5)) # 16)) THEN [r |-> back, v |-> [Failed EXCEPT !.result = IF result < 0 THEN result ELSE 0 - 1]]
     ELSE [r |-> back, v |-> [result |-> result, name |-> IF value = Absent THEN Bytes(4) ELSE value[1], iv |-> IF value = Absent THEN Bytes(5) ELSE value[2], key |-> Bytes(3), mac |-> Bytes(2)]]
NodeTlsPskAsked(r, args) == LET told == NodeCall(NodeTlsStow(r), r.v, NodeSymbol("onpskexchange"), args) IN [r |-> NodeTlsBack(told.s, r), v |-> IF IsAbrupt(told) THEN Undefined ELSE Val(told)]
NodeTlsView(s, v) == IF SerIsView(s, v) THEN WebSourceBytes(s, v) ELSE Absent
NodeTlsServerPsk(r, identity) ==
  LET text == NodeTextOf(identity, NodeUtf8)
      told == NodeTlsPskAsked(r, <<Str(text), IntV(512)>>)
      psk == NodeTlsView(told.r.s, told.v)
  IN IF ~r.ssl.hasPsk \/ NodeBytesOf(text, NodeUtf8) # identity THEN [r |-> r, v |-> Absent] ELSE [r |-> told.r, v |-> IF psk = Absent THEN Absent ELSE IF Len(psk) \in 1..512 THEN psk ELSE Absent]
NodeTlsClientPsk(r, hint) ==
  LET told == NodeTlsPskAsked(r, <<IF hint = Absent THEN Null ELSE Str(NodeTextOf(hint, NodeUtf8)), IntV(512), IntV(256)>>)
      psk == NodeTlsView(told.r.s, Val(Get(told.r.s, told.v, SV("psk"))))
      identity == Val(Get(told.r.s, told.v, SV("identity")))
      octets == NodeBytesOf(identity.value, NodeUtf8)
      Lost == [r |-> told.r, v |-> Absent]
  IN IF ~r.ssl.hasPsk THEN [r |-> r, v |-> Absent] ELSE IF ~IsObject(told.v) THEN Lost ELSE IF psk = Absent \/ ~IsString(identity) THEN Lost ELSE IF Len(psk) \notin 1..512 \/ Len(octets) > 256 THEN Lost
     ELSE [r |-> told.r, v |-> [identity |-> SubSeq(octets, 1, WebFirstOf(octets, {0}, 1) - 1), psk |-> psk]]

\* The errors of a connection as OpenSSL prints them. The first two digits of eight are the library's number.
NodeTlsErrorText(error) == N("0000000000000001:error:") \o error.id \o N(":SSL routines:") \o error.function \o <<58>> \o error.reason \o N(":../deps/openssl/openssl/ssl/") \o error.place \o <<58>> \o error.extra \o <<10>>
NodeTlsErrorsText(errors) == IF errors = <<>> THEN <<>> ELSE NodeTlsErrorText(errors[Len(errors)])
NodeTlsError(s, errors) ==
  LET made == NodePlainError(s, "Error", NodeTlsErrorsText(errors))
      reason == errors[1].reason
      Code(unit) == IF unit = 32 THEN 95 ELSE WebUpper(<<unit>>)[1]
  IN [s |-> NodeGive(made.s, made.v, <<<<N("library"), Str(N("SSL routines"))>>, <<N("reason"), Str(reason)>>, <<N("code"), Str(N("ERR_SSL_") \o [i \in DOMAIN reason |-> Code(reason[i])])>>>>), v |-> made.v]

\* The cycle between the program and the stream below.
NodeTlsCycle(s, v) ==
  LET wrap == NodeTlsWrap(s, v) IN
  IF IsExiting(s) THEN s ELSE IF wrap.depth = 0 /\ wrap.calls > 0 THEN NodeTlsDefer(s, v) ELSE IF wrap.depth > 0 THEN NodeTlsSet(s, v, [depth |-> wrap.depth + 1]) ELSE NodeTlsRunCycle(NodeTlsSet(s, v, [depth |-> 1]), v)
NodeTlsRunCycle(s, v) ==
  LET did == NodeTlsEncOut(NodeTlsFlushShutdown(NodeTlsClearIn(NodeTlsClearOut(NodeTlsClearIn(s, v), v), v), v), v)
  IN IF IsExiting(s) \/ NodeTlsWrap(s, v).depth = 0 THEN s ELSE NodeTlsRunCycle(NodeTlsSet(did, v, [depth |-> NodeTlsWrap(did, v).depth - 1]), v)
NodeTlsDefer(s, v) == IF NodeTlsWrap(s, v).isScheduled THEN s ELSE NodeImmediate(NodeTlsSet(s, v, [isScheduled |-> TRUE]), [kind |-> "tls", handle |-> v, did |-> "cycle"], TRUE)
NodeTlsLater(s, task) ==
  LET v == task.handle
      isLive == NodeTlsSsl(s, v) # Absent
      id == NodeBuffer(s, task.id)
      hello == NodeRecord(id.s, <<<<SV("sessionId"), id.v>>, <<SV("tlsTicket"), Bool(task.hasTicket)>>>>)
      info == NodeRecord(s, <<<<SV("servername"), Str(task.name)>>, <<SV("OCSPRequest"), Bool(task.isAsked)>>>>)
      awake == NodeTlsSet(s, v, [isScheduled |-> FALSE])
  IN CASE task.did = "queued" -> NodeTlsInvoke(s, v, 0, <<>>)
       [] task.did = "written" -> NodeTlsAfterWrite(s, v, 0)
       [] task.did = "cycle" -> (IF isLive THEN NodeTlsCycle(awake, v) ELSE awake)
       [] task.did = "hello" -> (IF isLive THEN NodeCall(hello.s, v, SV("onclienthello"), <<Val(hello)>>).s ELSE s)
       [] task.did = "certificate" -> (IF isLive THEN NodeCall(info.s, v, SV("oncertcb"), <<Val(info)>>).s ELSE s)
\* Ends the program's write that waits (InvokeQueued).
NodeTlsInvoke(s, v, status, text) ==
  LET wrap == NodeTlsWrap(s, v)
      freed == NodeTlsSet(s, v, [writing |-> Absent])
  IN IF IsExiting(s) \/ ~wrap.isDue \/ wrap.writing = Absent THEN s ELSE NodeDoneWrite(IF text = <<>> THEN freed ELSE NodeSet(freed, wrap.writing, N("error"), Str(text)), v, wrap.writing, status)
\* Sends what the connection wrote to the stream below.
NodeTlsEncOut(s, v) ==
  LET wrap == NodeTlsWrap(s, v)
      ssl == NodeTlsSsl(s, v)
      s1 == IF wrap.isOpen /\ wrap.writing # Absent THEN NodeTlsSet(s, v, [isDue |-> TRUE]) ELSE s
      put == NodePut(NodeTlsSet(s1, v, [size |-> Len(ssl.output)]), wrap.below, Absent, <<ssl.output>>, 0)
      Later(state, did) == NodeImmediate(state, [kind |-> "tls", handle |-> v, did |-> did], TRUE)
  IN IF IsExiting(s) \/ wrap.size # 0 \/ wrap.isAwaiting \/ wrap.hasOlder THEN s ELSE IF ssl = Absent THEN s1
     ELSE IF ssl.output = <<>> THEN (IF wrap.pending # <<>> THEN s1 ELSE IF wrap.isWriting THEN Later(s1, "queued") ELSE NodeTlsInvoke(s1, v, 0, <<>>))
     ELSE IF put.error # 0 THEN NodeTlsInvoke(put.s, v, put.error, <<>>) ELSE IF put.isAsync \/ IsExiting(put.s) THEN put.s ELSE Later(put.s, "written")
\* What the stream below tells once it wrote (OnStreamAfterWrite).
NodeTlsAfterWrite(s, v, status) ==
  LET wrap == NodeTlsWrap(s, v)
      ssl == NodeTlsSsl(s, v)
      error == IF ssl = Absent THEN NodeInt(NodeErrno("ECANCELED")) ELSE status
      cleared == NodeTlsClearIn(SetSlots(s, v, [ssl |-> [ssl EXCEPT !.output = SubSeq(@, wrap.size + 1, Len(@))]]), v)
  IN IF IsExiting(s) THEN s ELSE IF wrap.empty # Absent THEN NodeDoneWrite(NodeTlsSet(s, v, [empty |-> Absent]), v, wrap.empty, status)
     ELSE IF error # 0 THEN (IF wrap.isShut THEN s ELSE NodeTlsInvoke(s, v, error, <<>>)) ELSE NodeTlsEncOut(NodeTlsSet(cleared, v, [size |-> 0]), v)
\* Gives the program what the other side wrote, as [s, isGoing].
NodeTlsEmit(s, v, octets) ==
  LET slots == Slots(s, v)
      closing == NodeIsStreamClosing(s, slots.wrap.below)
      most == IF slots.listener # Absent THEN Len(octets) ELSE NodeRoomOf(s, slots.given, Len(octets))
      count == IF most < Len(octets) THEN most ELSE Len(octets)
      told == NodeGiveRead(SetSlots(closing.s, v, [bytesRead |-> slots.bytesRead + count]), v, SubSeq(octets, 1, count))
  IN IF IsExiting(s) THEN [s |-> s, isGoing |-> FALSE] ELSE IF octets = <<>> THEN [s |-> s, isGoing |-> TRUE] ELSE IF closing.v \/ IsExiting(closing.s) THEN [s |-> closing.s, isGoing |-> FALSE]
     ELSE IF count = 0 THEN [s |-> NodeGiveError(closing.s, v, "ENOBUFS"), isGoing |-> FALSE] ELSE IF IsExiting(told) THEN [s |-> told, isGoing |-> FALSE] ELSE IF NodeTlsSsl(told, v) = Absent THEN [s |-> told, isGoing |-> FALSE]
     ELSE NodeTlsEmit(told, v, SubSeq(octets, count + 1, Len(octets)))
NodeTlsClearOut(s, v) == IF NodeTlsWrap(s, v).isEnded THEN s ELSE NodeTlsReadOut(s, v, <<>>)
\* Reads up to 16,384 octets before it gives them, as long as a whole record of them may be there.
NodeTlsReadOut(s, v, gathered) ==
  LET got == TlsReadData(NodeTlsEnter(s, v))
      room == 16384 - Len(gathered)
      isLong == Len(got.octets) > room
      all == gathered \o (IF isLong THEN SubSeq(got.octets, 1, room) ELSE got.octets)
      kept == IF isLong THEN [got.r EXCEPT !.ssl.app = <<SubSeq(got.octets, room + 1, Len(got.octets))>> \o @] ELSE got.r
      read == NodeTlsLeave(IF got.kind = "data" THEN kept ELSE got.r)
      input == kept.ssl.input
      isMore == IF Len(all) < 16384 /\ Len(input) >= 5 THEN input[1] = 23 /\ 256 * input[4] + input[5] > 320 ELSE FALSE
      error == NodeTlsError(read, got.r.ssl.errors)
      given == NodeTlsEmit(IF got.kind = "lost" THEN error.s ELSE read, v, IF got.kind = "data" THEN all ELSE gathered)
      ended == NodeGiveError(NodeTlsSet(given.s, v, [isEnded |-> TRUE]), v, "EOF")
      sent == IF NodeTlsSsl(given.s, v).output = <<>> THEN given.s ELSE NodeTlsEncOut(given.s, v)
  IN IF IsExiting(s) \/ NodeTlsSsl(s, v) = Absent THEN s ELSE IF IsExiting(read) \/ NodeTlsSsl(read, v) = Absent THEN read
     ELSE CASE got.kind = "data" -> (IF isMore THEN NodeTlsReadOut(read, v, all) ELSE IF given.isGoing THEN NodeTlsReadOut(given.s, v, <<>>) ELSE given.s)
            [] got.kind = "end" -> (IF ~given.isGoing \/ NodeTlsWrap(given.s, v).isEnded THEN given.s ELSE ended)
            [] got.kind = "want" -> given.s
            [] OTHER -> (IF got.r.ssl.errors = <<>> THEN read ELSE IF ~given.isGoing THEN given.s ELSE IF IsExiting(sent) THEN sent ELSE NodeCall(sent, v, SV("onerror"), <<error.v>>).s)
\* Writes what the program gave while the connection couldn't take it.
NodeTlsClearIn(s, v) ==
  LET octets == NodeTlsWrap(s, v).pending
      did == TlsWriteAll(NodeTlsEnter(NodeTlsSet(s, v, [pending |-> <<>>]), v), octets)
      left == NodeTlsLeave(did.r)
  IN IF IsExiting(s) \/ NodeTlsSsl(s, v) = Absent \/ octets = <<>> THEN s ELSE IF did.kind = "done" \/ IsExiting(left) THEN left ELSE IF did.kind = "want" THEN NodeTlsSet(left, v, [pending |-> octets])
     ELSE NodeTlsInvoke(NodeTlsSet(left, v, [isDue |-> TRUE]), v, NodeInt(NodeErrno("EPROTO")), NodeTlsErrorsText(did.r.ssl.errors))
\* The program's write, as [s, error] (DoWrite).
NodeTlsWrite(s, v, request, octets) ==
  LET wrap == NodeTlsWrap(s, v)
      Fine(state) == [s |-> state, error |-> 0]
      held == NodeTlsSet(s, v, [writing |-> request])
      read == IF wrap.depth = 0 THEN NodeTlsClearOut(s, v) ELSE s
      put == NodePut(NodeTlsSet(read, v, [empty |-> request]), wrap.below, Absent, <<<<>>>>, 0)
      did == TlsWriteAll(NodeTlsEnter(held, v), octets)
      left == NodeTlsLeave(did.r)
      sent == NodeTlsEncOut(NodeTlsSet(left, v, [isWriting |-> TRUE, pending |-> IF did.kind = "want" THEN octets ELSE NodeTlsWrap(left, v).pending]), v)
  IN IF NodeTlsSsl(s, v) = Absent THEN [s |-> NodeSet(s, request, N("error"), Str(N("Write after DestroySSL"))), error |-> NodeInt(NodeErrno("EPROTO"))]
     ELSE IF wrap.calls > 0 THEN Fine(NodeTlsDefer(NodeTlsSet(s, v, [writing |-> request, pending |-> IF octets = <<>> THEN wrap.pending ELSE octets]), v))
     ELSE IF octets = <<>> THEN
       (IF IsExiting(read) THEN Fine(read) ELSE IF NodeTlsSsl(read, v) = Absent THEN Fine(read)
        ELSE IF NodeTlsSsl(read, v).output # <<>> THEN Fine(NodeTlsEncOut(NodeTlsSet(read, v, [writing |-> request]), v))
        ELSE Fine(IF put.isAsync \/ IsExiting(put.s) THEN put.s ELSE NodeImmediate(put.s, [kind |-> "tls", handle |-> v, did |-> "written"], TRUE)))
     ELSE IF IsExiting(left) THEN Fine(left) ELSE IF did.kind = "lost" THEN [s |-> NodeTlsSet(left, v, [writing |-> Absent]), error |-> NodeInt(NodeErrno("EPROTO"))]
     ELSE Fine(NodeTlsSet(sent, v, [isWriting |-> FALSE]))
\* What the stream below read, and an error of it (OnStreamRead).
NodeTlsRead(s, v, octets) == IF NodeTlsWrap(s, v).isEnded \/ NodeTlsSsl(s, v) = Absent THEN s ELSE NodeTlsCycle(SetSlots(s, v, [ssl |-> [NodeTlsSsl(s, v) EXCEPT !.input = @ \o octets]]), v)
NodeTlsReadError(s, v, error) ==
  LET read == NodeTlsClearOut(s, v) IN IF NodeTlsWrap(s, v).isEnded THEN s ELSE IF IsExiting(read) THEN read ELSE NodeGiveError(IF error = "EOF" THEN NodeTlsSet(read, v, [isEnded |-> TRUE]) ELSE read, v, error)
NodeTlsShutDown(s, v, request) ==
  LET ssl == NodeTlsSsl(s, v)
      did == IF ssl = Absent THEN s ELSE NodeTlsLeave(TlsShutdown([s |-> NodeTlsSet(s, v, [calls |-> 1]), v |-> v, ssl |-> ssl]))
      sent == NodeTlsEncOut(NodeTlsSet(did, v, [isShut |-> TRUE]), v)
  IN IF NodeTlsWrap(s, v).calls > 0 THEN [s |-> NodeTlsDefer(NodeTlsSet(s, v, [shutting |-> request, isShut |-> TRUE]), v), error |-> 0] ELSE IF IsExiting(sent) THEN [s |-> sent, error |-> 0] ELSE NodeShutDown(sent, NodeTlsWrap(s, v).below, request)
NodeTlsFlushShutdown(s, v) ==
  LET wrap == NodeTlsWrap(s, v)
      ssl == NodeTlsSsl(s, v)
      did == NodeTlsShutDown(NodeTlsSet(s, v, [shutting |-> Absent]), v, wrap.shutting)
  IN IF IsExiting(s) \/ wrap.shutting = Absent \/ ssl = Absent THEN s ELSE IF ~TlsIsOpen(ssl) \/ wrap.isAwaiting THEN s ELSE IF did.error = 0 THEN did.s ELSE NodeTellRequest(did.s, wrap.shutting, <<IntV(did.error), wrap.below, Undefined>>)
NodeTlsIsAlive(s, v) == IF NodeTlsSsl(s, v) = Absent THEN FALSE ELSE NodeIsStreamAlive(s, NodeTlsWrap(s, v).below)
NodeTlsIsClosing(s, v) == IF NodeTlsSsl(s, v) = Absent THEN [s |-> s, v |-> TRUE] ELSE NodeIsStreamClosing(s, NodeTlsWrap(s, v).below)
NodeTlsReadStart(s, v) == IF NodeTlsWrap(s, v).isEnded THEN Ok(s, IntV(0)) ELSE NodeReadStart(s, NodeTlsWrap(s, v).below)
NodeTlsReadStop(s, v) == NodeReadStop(s, NodeTlsWrap(s, v).below)
Node_tls_wrap_TLSWrap_destroySSL(s, this, a) ==
  LET canceled == NodeInt(NodeErrno("ECANCELED"))
      s1 == NodeTlsInvoke(NodeTlsSet(s, this, [isDue |-> TRUE]), this, canceled, N("Canceled because of SSL destruction"))
      wrap == NodeTlsWrap(s1, this)
      s2 == IF IsExiting(s1) \/ wrap.shutting = Absent THEN s1 ELSE NodeTellRequest(NodeTlsSet(s1, this, [shutting |-> Absent]), wrap.shutting, <<IntV(canceled), wrap.below, Undefined>>)
      gone == SetSlots(s2, this, [ssl |-> Absent])
  IN IF NodeTlsSsl(s, this) = Absent THEN Ok(s, Undefined) ELSE Ok(IF Slots(gone, wrap.below).listener = this THEN SetSlots(gone, wrap.below, [listener |-> Absent]) ELSE gone, Undefined)
Node_tls_wrap_TLSWrap_writeQueueSize_get(s, this) == Ok(s, IntV(IF NodeTlsSsl(s, this) = Absent THEN 0 ELSE Len(NodeTlsSsl(s, this).output)))
Node_tls_wrap_TLSWrap_receive(s, this, a) == Ok(NodeTlsReceive(s, this, WebSourceBytes(s, a[1])), Undefined)
NodeTlsReceive(s, v, octets) ==
  LET closing == NodeTlsIsClosing(s, v)
      count == IF Len(octets) < 16384 THEN Len(octets) ELSE 16384
  IN IF IsExiting(s) \/ octets = <<>> \/ ~NodeTlsIsAlive(s, v) THEN s ELSE IF closing.v THEN closing.s ELSE NodeTlsReceive(NodeTlsRead(closing.s, v, SubSeq(octets, 1, count)), v, SubSeq(octets, count + 1, Len(octets)))
Node_tls_wrap_TLSWrap_start(s, this, a) == Ok(NodeTlsEncOut(NodeTlsClearOut(NodeTlsSet(s, this, [isStarted |-> TRUE]), this), this), Undefined)
Node_tls_wrap_TLSWrap_writesIssuedByPrevListenerDone(s, this, a) == Ok(NodeTlsEncOut(NodeTlsSet(s, this, [hasOlder |-> FALSE]), this), Undefined)

\* What the program sets.
NodeTlsWithSsl(s, v, ssl) == Ok(SetSlots(s, v, [ssl |-> ssl]), Undefined)
NodeTlsHas(s, v, fields) == Ok(NodeTlsSet(s, v, fields), Undefined)
Node_tls_wrap_TLSWrap_setVerifyMode(s, this, a) == NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.verify = IF ~NodeTlsWrap(s, this).isServer \/ a[1] # True THEN 0 ELSE IF a[2] = True THEN 3 ELSE 1])
Node_tls_wrap_TLSWrap_enableSessionCallbacks(s, this, a) == NodeTlsHas(s, this, [hasSessions |-> TRUE])
Node_tls_wrap_TLSWrap_enableKeylogCallback(s, this, a) == Ok(SetSlots(s, NodeTlsWrap(s, this).context, [logs |-> TRUE]), Undefined)
Node_tls_wrap_TLSWrap_enableTrace(s, this, a) == NodeStop(N("tls_wrap"), "enableTrace")
Node_tls_wrap_TLSWrap_enableCertCb(s, this, a) == NodeTlsHas(s, this, [certificate |-> "asked"])
Node_tls_wrap_TLSWrap_enableALPNCb(s, this, a) == NodeTlsHas(s, this, [hasAlpn |-> TRUE])
Node_tls_wrap_TLSWrap_enablePskCallback(s, this, a) == NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.hasPsk = TRUE])
Node_tls_wrap_TLSWrap_setPskIdentityHint(s, this, a) ==
  LET octets == NodeBytesOf(a[1].value, NodeUtf8)
      hint == SubSeq(octets, 1, WebFirstOf(octets, {0}, 1) - 1)
      error == NodeError(s, "Error", N("ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED"), N("Failed to set PSK identity hint"))
  IN IF Len(hint) > 256 THEN Ok(NodeCall(error.s, this, SV("onerror"), <<error.v>>).s, Undefined) ELSE NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.hint = hint])
Node_tls_wrap_TLSWrap_setServername(s, this, a) ==
  LET octets == NodeBytesOf(a[1].value, NodeUtf8)
      name == SubSeq(octets, 1, WebFirstOf(octets, {0}, 1) - 1)
  IN NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.name = IF Len(name) > 255 THEN <<>> ELSE name])
Node_tls_wrap_TLSWrap_setALPNProtocols(s, this, a) ==
  LET octets == NodeTlsView(s, Arg(a, 1)) IN IF octets = Absent THEN ThrowMessage(s, "TypeError", N("Must give a Buffer as first argument")) ELSE NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.protos = octets])
Node_tls_wrap_TLSWrap_setMaxSendFragment(s, this, a) ==
  LET size == NodeInt(a[1]) IN IF size \notin 512..16384 THEN Ok(s, IntV(0)) ELSE Ok(SetSlots(s, this, [ssl |-> [NodeTlsSsl(s, this) EXCEPT !.fragment = size]]), IntV(1))
Node_tls_wrap_TLSWrap_requestOCSP(s, this, a) == NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.asksStatus = TRUE])
Node_tls_wrap_TLSWrap_setOCSPResponse(s, this, a) ==
  IF a = <<>> THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), N("OCSP response argument is mandatory")) ELSE IF NodeTlsView(s, a[1]) = Absent THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("OCSP response must be a buffer"))
  ELSE NodeTlsHas(s, this, [answer |-> a[1]])
Node_tls_wrap_TLSWrap_setSession(s, this, a) ==
  LET octets == NodeTlsView(s, Arg(a, 1))
      session == TlsSessionOf(octets, TlsSeconds(s))
  IN IF a = <<>> THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), N("Session argument is mandatory")) ELSE IF octets = Absent THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("Session must be a buffer"))
     ELSE IF session = Empty THEN Ok(s, Undefined) ELSE NodeTlsWithSsl(s, this, [NodeTlsSsl(s, this) EXCEPT !.session = session, !.verifyResult = session.verify])
Node_tls_wrap_TLSWrap_loadSession(s, this, a) ==
  LET octets == NodeTlsView(s, Arg(a, 1))
      session == TlsSessionOf(octets, TlsSeconds(s))
  IN IF octets = Absent THEN Ok(s, Undefined) ELSE NodeTlsHas(s, this, [next |-> IF session = Empty THEN Absent ELSE session])
Node_tls_wrap_TLSWrap_clientHelloDone(s, this, a) == Ok(NodeTlsCycle(NodeTlsSet(s, this, [helloAnswered |-> TRUE]), this), Undefined)
Node_tls_wrap_TLSWrap_newSessionDone(s, this, a) == Ok(NodeTlsCycle(NodeTlsSet(s, this, [isAwaiting |-> FALSE]), this), Undefined)
Node_tls_wrap_TLSWrap_renegotiate(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this)
  IN IF TlsIsModern(ssl) THEN NodeThrowSsl(s, NodeSslTls(N("0A00010A"), N("wrong ssl version")), <<>>) ELSE IF 30 \in ssl.options THEN NodeThrowSsl(s, NodeSslTls(N("0A000153"), N("no renegotiation")), <<>>) ELSE NodeTlsWithSsl(s, this, [ssl EXCEPT !.isAgain = TRUE])
\* Takes another context's certificate and what it trusts (UseSecureContext), as the connection's state or Absent.
NodeTlsUse(ssl, tls, isStrict) ==
  LET hasOwn == tls.certificate # Absent
      paired == IF hasOwn THEN [ssl EXCEPT !.tls.pair = tls.pair, !.tls.pairs = [kind \in DOMAIN @ |-> IF kind = tls.pair THEN tls.pairs[kind] ELSE NodePairNone] @@ <<>>] ELSE ssl
  IN IF ~hasOwn /\ ~tls.hasOwnTrust /\ tls.trust.lists = <<>> THEN (IF isStrict THEN Absent ELSE ssl) ELSE IF hasOwn \/ tls.hasOwnTrust THEN [paired EXCEPT !.tls.trust = tls.trust, !.tls.asked = tls.asked] ELSE [ssl EXCEPT !.tls.trust.lists = NodeUnited(@, tls.trust.lists)]
NodeTlsContextOf(s, v) == IF ~IsObject(v) THEN Absent ELSE IF ~NodeHasSlot(s, v, "tls") THEN Absent ELSE NodeTls(s, v)
Node_tls_wrap_TLSWrap_setKeyCert(s, this, a) ==
  LET tls == NodeTlsContextOf(s, Arg(a, 1))
      used == NodeTlsUse(NodeTlsSsl(s, this), tls, TRUE)
  IN IF ~NodeTlsWrap(s, this).isServer THEN Ok(s, Undefined) ELSE IF tls = Absent THEN ThrowMessage(s, "TypeError", N("Must give a SecureContext as first argument"))
     ELSE IF used = Absent THEN NodeThrowSsl(s, Absent, N("SetKeyCert")) ELSE NodeTlsWithSsl(s, this, used)
Node_tls_wrap_TLSWrap_certCbDone(s, this, a) ==
  LET context == Val(Get(s, this, SV("sni_context")))
      tls == NodeTlsContextOf(s, context)
      used == IF tls = Absent THEN s ELSE SetSlots(s, this, [ssl |-> NodeTlsUse(NodeTlsSsl(s, this), tls, FALSE)])
      error == NodePlainError(s, "TypeError", N("Invalid SNI context"))
  IN IF tls = Absent /\ IsObject(context) THEN Ok(NodeCall(error.s, this, SV("onerror"), <<error.v>>).s, Undefined) ELSE Ok(NodeTlsCycle(NodeTlsSet(used, this, [certificate |-> "none"]), this), Undefined)

\* What the program asks for. A connection that was destroyed has none of it.
NodeTlsGive(s, octets) == IF octets = <<>> THEN Ok(s, Undefined) ELSE LET made == NodeBuffer(s, octets) IN Ok(made.s, made.v)
Node_tls_wrap_TLSWrap_getServername(s, this, a) == LET name == NodeTlsNameOf(NodeTlsSsl(s, this)) IN Ok(s, IF name = <<>> THEN False ELSE Str(NodeTextOf(name, NodeLatin1)))
Node_tls_wrap_TLSWrap_isSessionReused(s, this, a) == Ok(s, Bool(NodeTlsSsl(s, this).isHit))
Node_tls_wrap_TLSWrap_getALPNNegotiatedProtocol(s, this, a) == LET protocol == NodeTlsSsl(s, this).protocol IN Ok(s, IF protocol = <<>> THEN False ELSE Str(NodeTextOf(protocol, NodeLatin1)))
Node_tls_wrap_TLSWrap_getProtocol(s, this, a) ==
  LET version == NodeTlsSsl(s, this).version IN Ok(s, Str(IF version = 0 THEN N("unknown") ELSE IF version = 769 THEN N("TLSv1") ELSE NodeTlsVersionName(version)))
NodeTlsVersionName(version) == CASE version = 772 -> N("TLSv1.3") [] version = 771 -> N("TLSv1.2") [] version = 770 -> N("TLSv1.1") [] version = 769 -> N("TLSv1.0") [] OTHER -> N("SSLv3")
Node_tls_wrap_TLSWrap_getCipher(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this)
      suite == IF ssl.suite # Absent THEN ssl.suite ELSE IF ssl.session = Absent THEN Absent ELSE TlsSuiteById(ssl.session.suite)
  IN IF suite = Absent THEN Ok(s, Undefined) ELSE NodeRecord(s, <<<<SV("name"), Str(suite.name)>>, <<SV("standardName"), Str(suite.std)>>, <<SV("version"), Str(NodeTlsVersionName(suite.min))>>>>)
Node_tls_wrap_TLSWrap_getFinished(s, this, a) == LET ssl == NodeTlsSsl(s, this) IN NodeTlsGive(s, IF ssl.isServer THEN ssl.serverDone ELSE ssl.clientDone)
Node_tls_wrap_TLSWrap_getPeerFinished(s, this, a) == LET ssl == NodeTlsSsl(s, this) IN NodeTlsGive(s, IF ssl.isServer THEN ssl.clientDone ELSE ssl.serverDone)
Node_tls_wrap_TLSWrap_getSession(s, this, a) == LET session == NodeTlsSsl(s, this).session IN IF session = Absent THEN Ok(s, Undefined) ELSE IF session.suite = 0 THEN Ok(s, Undefined) ELSE NodeTlsGive(s, TlsSessionOctets(session))
Node_tls_wrap_TLSWrap_getTLSTicket(s, this, a) == LET session == NodeTlsSsl(s, this).session IN IF session = Absent THEN Ok(s, Undefined) ELSE NodeTlsGive(s, session.ticket)
Node_tls_wrap_TLSWrap_exportKeyingMaterial(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this)
      label == NodeBytesOf(a[2].value, NodeUtf8)
      isKept == \E i \in 1..5 : FetchStarts(label, <<N("client finished"), N("server finished"), N("master secret"), N("extended master secret"), N("key expansion")>>[i])
      size == NodeInt(a[1])
      made == NodeBuffer(s, IF size = 0 THEN <<>> ELSE WebWhole(TlsExport(ssl, label, IF Arg(a, 3) = Undefined THEN Absent ELSE WebSourceBytes(s, a[3]), size)))
  IN IF ssl.session = Absent \/ ssl.version = 0 THEN NodeThrowSsl(s, Absent, N("SSL_export_keying_material")) ELSE IF ~TlsIsModern(ssl) /\ isKept THEN NodeThrowSsl(s, NodeSslTls(N("0A00016F"), N("tls illegal exporter label")), <<>>) ELSE Ok(made.s, made.v)
Node_tls_wrap_TLSWrap_getSharedSigalgs(s, this, a) ==
  LET Name(id) ==
        LET row == NodeSchemeOf(id)
            sign == CASE row.key = "RSA" /\ row.padding = 1 -> N("RSA") [] row.key \in {"RSA", "RSA-PSS"} -> N("RSA-PSS") [] row.key = "EC" -> N("ECDSA") [] row.key = "DSA" -> N("DSA") [] row.key = "Ed25519" -> N("Ed25519") [] row.key = "Ed448" -> N("Ed448")
                      [] row.key = "ML-DSA-44" -> N("id-ml-dsa-44") [] row.key = "ML-DSA-65" -> N("id-ml-dsa-65") [] row.key = "ML-DSA-87" -> N("id-ml-dsa-87")
            hash == CASE row.hash = "SHA-1" -> N("SHA1") [] row.hash = "SHA-224" -> N("SHA224") [] row.hash = "SHA-256" -> N("SHA256") [] row.hash = "SHA-384" -> N("SHA384") [] row.hash = "SHA-512" -> N("SHA512") [] OTHER -> N("UNDEF")
        IN Str(sign \o <<43>> \o hash)
      shared == NodeTlsSsl(s, this).shared
  IN CreateArrayFromList(s, [i \in DOMAIN shared |-> Name(shared[i])] @@ <<>>)
\* The key that a server made for the connection, and its kind.
Node_tls_wrap_TLSWrap_getEphemeralKeyInfo(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this)
      isModern == TlsIsModern(ssl)
      isCurved == ssl.suite # Absent /\ (IF ssl.suite = Absent THEN FALSE ELSE TlsIsCurved(ssl.suite))
      hasKey == ssl.their # Absent /\ (isModern \/ ~ssl.isHit)
      group == IF isModern THEN ssl.group ELSE ssl.session.group
      parts == TlsGroupParts(group)
      part == parts[1]
      Row(type, name, size) == NodeRecord(s, <<<<SV("type"), type>>, <<SV("name"), name>>, <<SV("size"), size>>>>)
      Units(name) == IF name = "X448" THEN N("X448") ELSE N("X25519")
      Shown == IF Len(parts) > 1 \/ part[1] = "kem" THEN Row(Str(N("TLSGroup")), Str(NodeGroupById(group).name), Undefined)
               ELSE CASE part[1] = "raw" -> Row(Str(N("ECDH")), Str(Units(part[2])), IntV(IF part[2] = "X448" THEN 448 ELSE 253)) [] part[1] = "field" -> Row(Str(N("DH")), Undefined, IntV(part[2]))
                      [] OTHER -> Row(Str(N("ECDH")), Str(part[2]), IntV(NodeCurveOf(part[2]).order.bits))
  IN IF ssl.isServer THEN Ok(s, Null) ELSE IF ssl.session = Absent \/ ssl.suite = Absent THEN Row(Undefined, Undefined, Undefined)
     ELSE IF hasKey /\ (isModern \/ isCurved) THEN Shown ELSE IF hasKey /\ TlsIsField(ssl.suite) THEN Row(Str(N("DH")), Undefined, IntV(BNBitLength(ssl.their.prime)))
     ELSE IF group = 0 THEN Row(Undefined, Undefined, Undefined) ELSE Row(Str(N("TLSGroup")), Str(NodeGroupById(group).name), Undefined)

\* Certificates. A client lost the other side's list where its session came from octets, which hold only the first one.
NodeTlsPeers(ssl) == IF ssl.session = Absent THEN <<>> ELSE IF ssl.session.isKept /\ ~ssl.isServer THEN <<>> ELSE ssl.session.chain
NodeTlsOwn(ssl) == ssl.tls.pairs[IF ssl.kind = Absent THEN ssl.tls.pair ELSE ssl.kind].certificate
Node_tls_wrap_TLSWrap_hasPeerCertificate(s, this, a) == LET session == NodeTlsSsl(s, this).session IN Ok(s, Bool(IF session = Absent THEN FALSE ELSE session.chain # <<>>))
Node_tls_wrap_TLSWrap_getCertificate(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this) IN IF ssl.tls.pair = Absent THEN Ok(s, Undefined) ELSE IF NodeTlsOwn(ssl) = Absent THEN Ok(s, Undefined) ELSE NodeCertificateLegacy(s, NodeReadCertificate(NodeTlsOwn(ssl)))
Node_tls_wrap_TLSWrap_getX509Certificate(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this) IN IF ssl.tls.pair = Absent THEN Ok(s, Undefined) ELSE IF NodeTlsOwn(ssl) = Absent THEN Ok(s, Undefined) ELSE NodeNewCertificate(s, <<NodeTlsOwn(ssl)>>)
Node_tls_wrap_TLSWrap_getPeerX509Certificate(s, this, a) == LET peers == NodeTlsPeers(NodeTlsSsl(s, this)) IN IF peers = <<>> THEN Ok(s, Undefined) ELSE NodeNewCertificate(s, NodeTlsOrdered(<<peers[1]>>, Tail(peers)))
\* A certificate, then its issuer among the others, and so on.
NodeTlsOrdered(chain, others) ==
  LET last == NodeReadCertificate(chain[Len(chain)])
      found == {i \in DOMAIN others : NodeHasIssued(NodeReadCertificate(others[i]), last)}
      first == CHOOSE i \in found : \A j \in found : i <= j
  IN IF found = {} THEN chain ELSE NodeTlsOrdered(Append(chain, others[first]), SubSeq(others, 1, first - 1) \o SubSeq(others, first + 1, Len(others)))
Node_tls_wrap_TLSWrap_getPeerCertificate(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this)
      peers == NodeTlsPeers(ssl)
      chain == NodeTlsOrdered(<<peers[1]>>, Tail(peers))
      first == NodeCertificateLegacy(s, NodeReadCertificate(peers[1]))
  IN IF peers = <<>> THEN Ok(s, Undefined) ELSE IF Arg(a, 1) # True THEN first ELSE Ok(NodeTlsIssuers(first.s, Val(first), chain, 1, ssl, FALSE), Val(first))
\* isStored tells whether a certificate came from the trusted ones. One that is its own best issuer there ends the walk.
NodeTlsIssuers(s, object, chain, i, ssl, isStored) ==
  LET certificate == NodeReadCertificate(chain[i])
      best == TlsBestIssuer(TlsTrustedLinks(ssl.store, <<chain[i]>>), TlsLinkOf(chain[i]), TlsSeconds(s))
      next == IF i < Len(chain) THEN chain[i + 1] ELSE best.certificate.der
      made == NodeCertificateLegacy(s, NodeReadCertificate(next))
      Linked(state, v) == NodeSet(state, object, N("issuerCertificate"), v)
      linked == Linked(made.s, Val(made))
      longer == NodeTlsIssuers(linked, Val(made), IF i < Len(chain) THEN chain ELSE Append(chain, next), i + 1, ssl, i = Len(chain))
  IN IF i < Len(chain) THEN longer ELSE IF NodeHasIssued(certificate, certificate) THEN Linked(s, object) ELSE IF best = Absent THEN s ELSE IF isStored /\ next = chain[i] THEN linked ELSE longer
\* What was wrong with the other side's certificate. Without one that is an issuer that is missing, but for a connection that needs none.
Node_tls_wrap_TLSWrap_verifyError(s, this, a) ==
  LET ssl == NodeTlsSsl(s, this)
      hasPeer == IF ssl.session = Absent THEN FALSE ELSE ssl.session.chain # <<>>
      isPlain == IF ssl.suite = Absent THEN FALSE ELSE ssl.suite.auth = "PSK" \/ (ssl.session.version = 772 /\ ssl.isHit)
      number == IF hasPeer THEN ssl.verifyResult ELSE IF isPlain THEN 0 ELSE 2
      row == NodeTlsVerifyRow(number)
      hint == IF number \in {18, 21} \/ (number = 2 /\ NodeFlag(s, N("--use-system-ca")) # True) THEN N("; if the root CA is installed locally, try running Node.js with --use-system-ca") ELSE <<>>
      made == NodePlainError(s, "Error", row[2] \o hint)
  IN IF number = 0 THEN Ok(s, Null) ELSE Ok(NodeSet(made.s, made.v, N("code"), Str(row[3])), made.v)
NodeTlsVerifyRow(number) == LET found == SelectSeq(NodeTlsVerifyRows, LAMBDA row : row[1] = number) IN found[1]
NodeTlsVerifyRows ==
  <<<<1, N("unspecified certificate verification error"), N("UNSPECIFIED")>>, <<2, N("unable to get issuer certificate"), N("UNABLE_TO_GET_ISSUER_CERT")>>, <<3, N("unable to get certificate CRL"), N("UNABLE_TO_GET_CRL")>>,
    <<4, N("unable to decrypt certificate's signature"), N("UNABLE_TO_DECRYPT_CERT_SIGNATURE")>>, <<5, N("unable to decrypt CRL's signature"), N("UNABLE_TO_DECRYPT_CRL_SIGNATURE")>>,
    <<6, N("unable to decode issuer public key"), N("UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY")>>, <<7, N("certificate signature failure"), N("CERT_SIGNATURE_FAILURE")>>, <<8, N("CRL signature failure"), N("CRL_SIGNATURE_FAILURE")>>,
    <<9, N("certificate is not yet valid"), N("CERT_NOT_YET_VALID")>>, <<10, N("certificate has expired"), N("CERT_HAS_EXPIRED")>>, <<11, N("CRL is not yet valid"), N("CRL_NOT_YET_VALID")>>,
    <<12, N("CRL has expired"), N("CRL_HAS_EXPIRED")>>, <<13, N("format error in certificate's notBefore field"), N("ERROR_IN_CERT_NOT_BEFORE_FIELD")>>,
    <<14, N("format error in certificate's notAfter field"), N("ERROR_IN_CERT_NOT_AFTER_FIELD")>>, <<15, N("format error in CRL's lastUpdate field"), N("ERROR_IN_CRL_LAST_UPDATE_FIELD")>>,
    <<16, N("format error in CRL's nextUpdate field"), N("ERROR_IN_CRL_NEXT_UPDATE_FIELD")>>, <<17, N("out of memory"), N("OUT_OF_MEM")>>, <<18, N("self-signed certificate"), N("DEPTH_ZERO_SELF_SIGNED_CERT")>>,
    <<19, N("self-signed certificate in certificate chain"), N("SELF_SIGNED_CERT_IN_CHAIN")>>, <<20, N("unable to get local issuer certificate"), N("UNABLE_TO_GET_ISSUER_CERT_LOCALLY")>>,
    <<21, N("unable to verify the first certificate"), N("UNABLE_TO_VERIFY_LEAF_SIGNATURE")>>, <<22, N("certificate chain too long"), N("CERT_CHAIN_TOO_LONG")>>, <<23, N("certificate revoked"), N("CERT_REVOKED")>>,
    <<24, N("issuer certificate doesn't have a public key"), N("UNSPECIFIED")>>, <<25, N("path length constraint exceeded"), N("PATH_LENGTH_EXCEEDED")>>, <<26, N("unsuitable certificate purpose"), N("INVALID_PURPOSE")>>,
    <<27, N("certificate not trusted"), N("CERT_UNTRUSTED")>>, <<28, N("certificate rejected"), N("CERT_REJECTED")>>, <<29, N("subject issuer mismatch"), N("UNSPECIFIED")>>,
    <<30, N("authority and subject key identifier mismatch"), N("UNSPECIFIED")>>, <<31, N("authority and issuer serial number mismatch"), N("UNSPECIFIED")>>,
    <<32, N("key usage does not include certificate signing"), N("UNSPECIFIED")>>, <<33, N("unable to get CRL issuer certificate"), N("UNSPECIFIED")>>, <<34, N("unhandled critical extension"), N("UNSPECIFIED")>>,
    <<35, N("key usage does not include CRL signing"), N("UNSPECIFIED")>>, <<36, N("unhandled critical CRL extension"), N("UNSPECIFIED")>>, <<37, N("invalid non-CA certificate (has CA markings)"), N("UNSPECIFIED")>>,
    <<38, N("proxy path length constraint exceeded"), N("UNSPECIFIED")>>, <<39, N("key usage does not include digital signature"), N("UNSPECIFIED")>>,
    <<40, N("proxy certificates not allowed, please set the appropriate flag"), N("UNSPECIFIED")>>, <<41, N("invalid or inconsistent certificate extension"), N("UNSPECIFIED")>>,
    <<42, N("invalid or inconsistent certificate policy extension"), N("UNSPECIFIED")>>, <<43, N("no explicit policy"), N("UNSPECIFIED")>>, <<44, N("different CRL scope"), N("UNSPECIFIED")>>,
    <<45, N("unsupported extension feature"), N("UNSPECIFIED")>>, <<46, N("RFC 3779 resource not subset of parent's resources"), N("UNSPECIFIED")>>, <<47, N("permitted subtree violation"), N("UNSPECIFIED")>>,
    <<48, N("excluded subtree violation"), N("UNSPECIFIED")>>, <<49, N("name constraints minimum and maximum not supported"), N("UNSPECIFIED")>>, <<50, N("application verification failure"), N("UNSPECIFIED")>>,
    <<51, N("unsupported name constraint type"), N("UNSPECIFIED")>>, <<52, N("unsupported or invalid name constraint syntax"), N("UNSPECIFIED")>>, <<53, N("unsupported or invalid name syntax"), N("UNSPECIFIED")>>,
    <<54, N("CRL path validation error"), N("UNSPECIFIED")>>, <<55, N("path loop"), N("UNSPECIFIED")>>, <<56, N("Suite B: certificate version invalid"), N("UNSPECIFIED")>>,
    <<57, N("Suite B: invalid public key algorithm"), N("UNSPECIFIED")>>, <<58, N("Suite B: invalid ECC curve"), N("UNSPECIFIED")>>, <<59, N("Suite B: invalid signature algorithm"), N("UNSPECIFIED")>>,
    <<60, N("Suite B: curve not allowed for this LOS"), N("UNSPECIFIED")>>, <<61, N("Suite B: cannot sign P-384 with P-256"), N("UNSPECIFIED")>>, <<62, N("hostname mismatch"), N("HOSTNAME_MISMATCH")>>,
    <<63, N("email address mismatch"), N("UNSPECIFIED")>>, <<64, N("IP address mismatch"), N("UNSPECIFIED")>>, <<65, N("no matching DANE TLSA records"), N("UNSPECIFIED")>>,
    <<66, N("EE certificate key too weak"), N("UNSPECIFIED")>>, <<67, N("CA certificate key too weak"), N("UNSPECIFIED")>>, <<68, N("CA signature digest algorithm too weak"), N("UNSPECIFIED")>>,
    <<69, N("invalid certificate verification context"), N("UNSPECIFIED")>>, <<70, N("issuer certificate lookup error"), N("UNSPECIFIED")>>,
    <<71, N("Certificate Transparency required, but no valid SCTs found"), N("UNSPECIFIED")>>, <<72, N("proxy subject name violation"), N("UNSPECIFIED")>>, <<73, N("OCSP verification needed"), N("UNSPECIFIED")>>,
    <<74, N("OCSP verification failed"), N("UNSPECIFIED")>>, <<75, N("OCSP unknown cert"), N("UNSPECIFIED")>>, <<76, N("Cannot find certificate signature algorithm"), N("UNSPECIFIED")>>,
    <<77, N("subject signature algorithm and issuer public key algorithm mismatch"), N("UNSPECIFIED")>>, <<78, N("cert info signature and signature algorithm mismatch"), N("UNSPECIFIED")>>,
    <<79, N("invalid CA certificate"), N("INVALID_CA")>>, <<80, N("Path length invalid for non-CA cert"), N("UNSPECIFIED")>>, <<81, N("Path length given without key usage keyCertSign"), N("UNSPECIFIED")>>,
    <<82, N("Key usage keyCertSign invalid for non-CA cert"), N("UNSPECIFIED")>>, <<83, N("Issuer name empty"), N("UNSPECIFIED")>>, <<84, N("Subject name empty"), N("UNSPECIFIED")>>,
    <<85, N("Missing Authority Key Identifier"), N("UNSPECIFIED")>>, <<86, N("Missing Subject Key Identifier"), N("UNSPECIFIED")>>, <<87, N("Empty Subject Alternative Name extension"), N("UNSPECIFIED")>>,
    <<89, N("Basic Constraints of CA cert not marked critical"), N("UNSPECIFIED")>>, <<88, N("Subject empty and Subject Alt Name extension not critical"), N("UNSPECIFIED")>>,
    <<90, N("Authority Key Identifier marked critical"), N("UNSPECIFIED")>>, <<91, N("Subject Key Identifier marked critical"), N("UNSPECIFIED")>>, <<92, N("CA cert does not include key usage extension"), N("UNSPECIFIED")>>,
    <<93, N("Using cert extension requires at least X509v3"), N("UNSPECIFIED")>>, <<94, N("Certificate public key has explicit ECC parameters"), N("UNSPECIFIED")>>,
    <<95, N("Raw public key untrusted, no trusted keys configured"), N("UNSPECIFIED")>>>>
