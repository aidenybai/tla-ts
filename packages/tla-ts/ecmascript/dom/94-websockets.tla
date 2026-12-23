\* WebSockets, https://websockets.spec.whatwg.org. A WebSocket's slots are url, readyState, binaryType, buffered, extensions, protocol,
\* request (the handshake's [url, list], or Absent before the connection is established), isStarted (whether the closing handshake
\* is), isFailed, and busy, the time until which its server's frames wait for the ones before them.
\* The host's server answers a frame as it answers a request, which then has the field frame, [kind, code]. Its answer's response is a
\* list of frames, each [kind, bytes, code, delay], whose kind is "text", "binary", "close", "abort" or, for one that breaks the protocol, "bad".
SocketProtocols(v) == IF v = Absent THEN <<>> ELSE IF "type" \notin DOMAIN v THEN <<>> ELSE IF v.type = "string" THEN <<v.value>> ELSE [i \in DOMAIN v.items |-> v.items[i].value]
WebSocket_new(s, this, a) ==
  LET parsed == WebParseUrl(a[1].value, WebBaseUrl(s, WebPage(s).document))
      scheme == parsed.url.scheme
      url == CASE scheme = N("http") -> [parsed.url EXCEPT !.scheme = N("ws")] [] scheme = N("https") -> [parsed.url EXCEPT !.scheme = N("wss")] [] OTHER -> parsed.url
      protocols == SocketProtocols(a[2])
      isFit == Cardinality(Range(protocols)) = Len(protocols) /\ \A i \in DOMAIN protocols : MimeIsToken(protocols[i])
      made == SetSlots(s, this, [url |-> url, readyState |-> 0, binaryType |-> SV("blob"), buffered |-> 0, extensions |-> <<>>, protocol |-> <<>>, request |-> Absent, isStarted |-> FALSE, isFailed |-> FALSE, busy |-> 0])
  IN IF ~parsed.ok THEN WebThrow(s, "SyntaxError") ELSE IF url.scheme \notin {N("ws"), N("wss")} \/ url.fragment # Empty \/ ~isFit THEN WebThrow(s, "SyntaxError")
     ELSE Ok(WebAddTimer(made, NumFromInt(0), [kind |-> "socket", socket |-> this, step |-> "connect", protocols |-> protocols]).s, this)
SocketUnder(url) == [url EXCEPT !.scheme = IF @ = N("ws") THEN N("http") ELSE N("https")]
\* Establishes a connection (§2.2), whose answer comes in a task.
SocketConnect(s, this, protocols) ==
  LET url == SocketUnder(O(s, this).slots.url)
      id == WebNextId(s)
      key == EncodeBase64([i \in 1..16 |-> (id.v * i * 37 + i) % 256], 1, Base64Digits, FALSE)
      list == <<<<N("Upgrade"), N("websocket")>>, <<N("Connection"), N("Upgrade")>>, <<N("Sec-WebSocket-Key"), key>>, <<N("Sec-WebSocket-Version"), N("13")>>>>
              \o (IF protocols = <<>> THEN <<>> ELSE <<<<N("Sec-WebSocket-Protocol"), JoinUnits(protocols, N(", "))>>>>)
              \o <<<<N("Sec-WebSocket-Extensions"), N("permessage-deflate; client_max_window_bits")>>>>
      asked == [ScriptQuery(id.s, url, [mode |-> N("websocket"), credentials |-> N("include"), destination |-> <<>>, policy |-> N("no-referrer"), referrer |-> N("no-referrer"), integrity |-> <<>>])
                EXCEPT !.list = list, !.cache = N("no-store"), !.redirect = N("error"), !.isPassword = TRUE]
      checked == CspRequest(SetWebState(id.s, [netDelay |-> 0]), asked)
      q == CspUpgraded(checked.s, asked)
      target == NetUrl(q)
      isRefused == checked.isBlocked \/ FetchHasBadPort(target) \/ (WebOriginUrl(s).scheme = N("https") /\ ~NetIsSafeOrigin(target))
      got == IF isRefused THEN NetFail(checked.s) ELSE NetSend(checked.s, q)
      isMet == IF got.r.kind = "error" THEN FALSE ELSE SocketIsMet(got.r, key, protocols)
      extensions == FetchGet(got.r.list, N("sec-websocket-extensions"))
      protocol == FetchGet(got.r.list, N("sec-websocket-protocol"))
      task == [kind |-> "socket", socket |-> this, step |-> IF isMet THEN "open" ELSE "fail", request |-> [url |-> target, list |-> list \o (IF isMet THEN <<<<N("Origin"), NetOrigin(q)>>, <<N("Cookie"), WebCookiesSent(s, target, NetIsNear(q, target))>>>> ELSE <<>>)],
               extensions |-> IF isMet THEN IF extensions = Absent THEN <<>> ELSE extensions ELSE <<>>, protocol |-> IF isMet THEN IF protocol = Absent THEN <<>> ELSE protocol ELSE <<>>]
      place == WebWriteOrigin(target)
      now == WebState(s).time
      waits == WebState(s).handshakes
      start == IF place \in DOMAIN waits THEN IF waits[place] > now THEN waits[place] - now ELSE 0 ELSE 0
      delay == start + WebState(got.s).netDelay + 1
  IN WebAddTimer(SetWebState(got.s, [netDelay |-> WebState(s).netDelay, handshakes |-> (place :> now + delay) @@ waits]), NumFromInt(delay), task).s
\* Whether a response completes the opening handshake (RFC 6455 §4.1).
SocketIsMet(r, key, protocols) ==
  LET Given(name) == LET value == FetchGet(r.list, name) IN IF value = Absent THEN <<>> ELSE value
      connection == NetTokens(r.list, N("connection"))
      extensions == NetTokens(r.list, N("sec-websocket-extensions"))
      protocol == Given(N("sec-websocket-protocol"))
  IN /\ r.status = 101 /\ WebLower(Given(N("upgrade"))) = N("websocket")
     /\ (IF connection = Absent THEN FALSE ELSE \E i \in DOMAIN connection : WebLower(connection[i]) = N("upgrade"))
     /\ Given(N("sec-websocket-accept")) = SocketAccept(key)
     /\ (IF extensions = Absent THEN TRUE ELSE \A i \in DOMAIN extensions : FetchStarts(extensions[i], N("permessage-deflate")))
     /\ (IF protocols = <<>> THEN ~FetchHas(r.list, N("sec-websocket-protocol")) ELSE protocol \in Range(protocols))
SocketAccept(key) == EncodeBase64(DigestOf("SHA-1", key \o N("258EAFA5-E914-47DA-95CA-C5AB0DC85B11")), 1, Base64Digits, FALSE)

\* Sends the server a frame, whose answers come as tasks in order.
SocketTell(s, this, kind, bytes, code) ==
  LET slots == O(s, this).slots
      answer == WebAnswer([method |-> N("GET"), url |-> slots.request.url, list |-> slots.request.list, body |-> bytes, waited |-> 0, frame |-> [kind |-> kind, code |-> code]], WebState(s).hostStore)
      now == WebState(s).time
      Step(t, frame) ==
        LET busy == O(t, this).slots.busy
            at == (IF busy > now + 1 THEN busy ELSE now + 1) + frame.delay
        IN WebAddTimer(SetSlots(t, this, [busy |-> at]), NumFromInt(at - now), [kind |-> "socket", socket |-> this, step |-> "frame", frame |-> frame]).s
      told == SetWebState(s, [hostStore |-> answer.store])
  IN IF answer.response = Absent THEN s ELSE WebFold(Step, told, answer.response)
SocketStep(s, this, step) == WebAddTimer(s, NumFromInt(0), [kind |-> "socket", socket |-> this, step |-> step]).s
\* Tells the script of a connection's end, with the frame that the server closed it with, or Absent.
SocketClosed(s, this, frame) ==
  LET isClean == frame # Absent
      code == IF frame = Absent THEN 1006 ELSE IF frame.code = Absent THEN 1005 ELSE frame.code
      closed == SetSlots(s, this, [readyState |-> 3])
      failed == IF O(s, this).slots.isFailed THEN WebFire(closed, this, N("error")).s ELSE closed
      reason == IF frame = Absent THEN <<>> ELSE WebUtf8Decode(frame.bytes)
  IN WebFireWith(failed, this, "CloseEvent", N("close"), [wasClean |-> Bool(isClean), code |-> IntV(code), reason |-> Str(reason)]).s
SocketRun(s, task) ==
  LET this == task.socket
      slots == O(s, this).slots
      opened == SetSlots(s, this, [readyState |-> 1, extensions |-> task.extensions, protocol |-> task.protocol, request |-> task.request])
      frame == task.frame
      isText == frame.kind = "text"
      blob == BlobMake(s, frame.bytes, <<>>)
      buffer == StreamBufferOf(s, frame.bytes)
      data == IF isText THEN [s |-> s, v |-> Str(WebUtf8Decode(frame.bytes))] ELSE IF slots.binaryType = SV("blob") THEN blob ELSE buffer
      ended == WebAddTimer(SetSlots(s, this, [isStarted |-> TRUE, readyState |-> 2]), NumFromInt(0), [kind |-> "socket", socket |-> this, step |-> "closed", frame |-> frame]).s
      Fail(t) == SocketClosed(SetSlots(t, this, [isFailed |-> TRUE]), this, Absent)
  IN CASE slots.readyState = 3 -> s
       [] task.step = "connect" -> IF slots.readyState = 0 THEN SocketConnect(s, this, task.protocols) ELSE s
       [] task.step = "fail" -> Fail(s)
       [] task.step = "closed" -> SocketClosed(s, this, frame)
       [] task.step = "sent" -> SetSlots(s, this, [buffered |-> slots.buffered - task.size])
       [] task.step = "open" -> IF slots.readyState # 0 THEN s ELSE SocketTell(WebFire(opened, this, N("open")).s, this, "open", <<>>, Absent)
       [] frame.kind = "close" -> ended
       [] frame.kind = "abort" -> SocketClosed(s, this, Absent)
       [] frame.kind = "bad" -> Fail(s)
       [] slots.readyState # 1 -> s
       [] isText /\ ~SocketIsText(frame.bytes) -> Fail(s)
       [] OTHER -> WebFireWith(data.s, this, "MessageEvent", N("message"), [data |-> data.v, origin |-> Str(WebWriteOrigin(slots.url))]).s
\* Whether some bytes are UTF-8.
SocketIsText(bytes) == WebUtf8Encode(WebUtf8Decode(bytes)) = bytes \/ FetchStarts(bytes, <<239, 187, 191>>)

WebSocket_get_url(s, this) == Ok(s, Str(WebWriteUrl(O(s, this).slots.url)))
WebSocket_get_readyState(s, this) == Ok(s, IntV(O(s, this).slots.readyState))
WebSocket_get_bufferedAmount(s, this) == Ok(s, IntV(O(s, this).slots.buffered))
WebSocket_get_extensions(s, this) == Ok(s, Str(O(s, this).slots.extensions))
WebSocket_get_protocol(s, this) == Ok(s, Str(O(s, this).slots.protocol))
WebSocket_get_binaryType(s, this) == Ok(s, O(s, this).slots.binaryType)
WebSocket_set_binaryType(s, this, v) == Ok(SetSlots(s, this, [binaryType |-> v]), Undefined)
WebSocket_send(s, this, a) ==
  LET slots == O(s, this).slots
      v == a[1]
      isText == IsString(v)
      bytes == IF isText THEN WebUtf8Encode(v.value) ELSE IF WebIs(s, v, "Blob") THEN O(s, v).slots.bytes ELSE WebSourceBytes(s, v)
      queued == SetSlots(s, this, [buffered |-> slots.buffered + Len(bytes)])
      sent == WebAddTimer(queued, NumFromInt(0), [kind |-> "socket", socket |-> this, step |-> "sent", size |-> Len(bytes)]).s
  IN IF slots.readyState = 0 THEN WebThrow(s, "InvalidStateError") ELSE IF slots.readyState # 1 \/ slots.isStarted THEN Ok(queued, Undefined)
     ELSE Ok(SocketTell(sent, this, IF isText THEN "text" ELSE "binary", bytes, Absent), Undefined)
WebSocket_close(s, this, a) ==
  LET slots == O(s, this).slots
      code == IF a[1] = Absent THEN Absent ELSE NumToInt(a[1].value)
      reason == IF a[2] = Absent THEN <<>> ELSE WebUtf8Encode(a[2].value)
      closing == SetSlots(s, this, [readyState |-> 2])
  IN IF (IF code = Absent THEN FALSE ELSE code # 1000 /\ code \notin 3000..4999) THEN WebThrow(s, "InvalidAccessError")
     ELSE IF Len(reason) > 123 THEN WebThrow(s, "SyntaxError")
     ELSE IF slots.readyState \in {2, 3} THEN Ok(s, Undefined)
     ELSE IF slots.readyState = 0 THEN Ok(SocketStep(closing, this, "fail"), Undefined)
     ELSE Ok(SocketTell(SetSlots(closing, this, [isStarted |-> TRUE]), this, "close", reason, code), Undefined)
