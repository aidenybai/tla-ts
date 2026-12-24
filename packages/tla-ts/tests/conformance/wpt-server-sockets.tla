\* The WebSocket handlers (websockets/handlers/*_wsh.py), which listen on ports of their own.
SocketFrame(kind, bytes, code) == [kind |-> kind, bytes |-> bytes, code |-> code, delay |-> 0]
SocketEnd == SocketFrame("close", <<>>, 1000)
SocketReply(store, frames) == [response |-> frames, store |-> store]
SocketName(request) == LET path == WebWritePath(request.url) IN SubSeq(path, 2, Len(path))
ServerSocket(request, store, q) ==
  LET name == SocketName(request)
      asked == ServerHeader(request, N("sec-websocket-protocol"), <<>>)
      wanted == LET tokens == NetTokens(request.list, N("sec-websocket-protocol")) IN IF tokens = Absent THEN <<>> ELSE tokens
      protocol == CASE name = N("echo") -> IF N("echo") \in Range(wanted) THEN N("echo") ELSE <<>>
                    [] name = N("handshake_protocol") -> N("foobar")
                    [] name = N("protocol") -> asked
                    [] name = N("protocol_array") -> IF wanted = <<>> THEN <<>> ELSE wanted[1]
                    [] OTHER -> <<>>
      query == IF request.url.query = Empty THEN <<>> ELSE request.url.query
      Cookie(rest) == <<<<N("Set-Cookie"), N("ws_test_") \o query \o N("=test; ") \o rest>>>>
      sites == LET value == ServerFirst(q, N("value"), N("1"))
                   age == IF FetchFind(query, N("clear"), 1) # 0 THEN N("; Max-Age=0") ELSE <<>>
               IN [i \in 1..4 |-> <<N("Set-Cookie"), CASE i = 1 -> N("samesite-unspecified=") \o value \o N("; Path=/") \o age [] i = 2 -> N("samesite-lax=") \o value \o N("; Path=/; SameSite=Lax") \o age
                                                       [] i = 3 -> N("samesite-strict=") \o value \o N("; Path=/; SameSite=Strict") \o age [] OTHER -> N("samesite-none=") \o value \o N("; Path=/; SameSite=None; Secure") \o age>>]
      extra == CASE name = N("set-cookie") -> Cookie(N("Path=/")) [] name = N("set-cookie-secure") -> Cookie(N("Secure; Path=/")) [] name = N("set-cookie_http") -> Cookie(N("Path=/; HttpOnly"))
                 [] name = N("set-cookies-samesite") -> sites [] name = N("simple_handshake") -> <<<<N("Set-Cookie"), N("ws_test=test")>>>> [] OTHER -> <<>>
      isPlain == name \in {N("handshake_no_extensions"), N("simple_handshake"), N("wrong_accept_key"), N("receive-many-with-backpressure"), N("receive-backpressure")}
      key == ServerHeader(request, N("sec-websocket-key"), <<>>)
      list == <<<<N("Upgrade"), N("websocket")>>, <<N("Connection"), N("Upgrade")>>, <<N("Sec-WebSocket-Accept"), IF name = N("wrong_accept_key") THEN N("thisisawrongacceptkey") ELSE SocketAccept(key)>>>>
              \o ServerIf(protocol # <<>>, N("Sec-WebSocket-Protocol"), protocol) \o ServerIf(~isPlain, N("Sec-WebSocket-Extensions"), N("permessage-deflate")) \o extra
  IN CASE name \notin SocketNames \/ key = <<>> -> ServerReply(store, 404, <<>>, <<>>)
       [] name = N("invalid") -> ServerReply(store, 0, <<>>, <<>>)
       [] name = N("basic_auth") /\ ServerHeader(request, N("authorization"), <<>>) # N("Basic Zm9vOmJhcg==") -> ServerReply(store, 401, <<<<N("WWW-Authenticate"), N("Basic realm=\"camelot\"")>>>>, <<>>)
       [] OTHER -> ServerWait(ServerReply(store, 101, list, <<>>), IF name = N("handshake_sleep_2") THEN 2000 ELSE IF name = N("sleep_10_v13") THEN 10000 ELSE 0)
SocketNames ==
  {N("echo"), N("echo_raw"), N("echo_close_data"), N("echo_exit"), N("echo-cookie"), N("echo-query"), N("echo-query_v13"), N("empty-message"), N("handshake_no_extensions"), N("handshake_no_protocol"), N("handshake_protocol"),
   N("handshake_sleep_2"), N("invalid"), N("origin"), N("passive-close-abort"), N("protocol_array"), N("protocol"), N("receive-many-with-backpressure"), N("receive-backpressure"), N("referrer"), N("remote-close"),
   N("set-cookie_http"), N("set-cookie"), N("set-cookie-secure"), N("set-cookies-samesite"), N("simple_handshake"), N("sleep_10_v13"), N("wrong_accept_key"), N("basic_auth"), N("delayed-passive-close"), N("stash_responder")}
\* The frames that some bytes without extended lengths or a mask are, with "bad" for a reserved opcode.
SocketFrames(bytes) ==
  IF Len(bytes) < 2 THEN <<>> ELSE
  LET length == bytes[2] % 128
      opcode == bytes[1] % 16
      kind == CASE opcode = 1 -> "text" [] opcode = 2 -> "binary" [] OTHER -> "bad"
  IN <<SocketFrame(kind, SubSeq(bytes, 3, 2 + length), Absent)>> \o SocketFrames(SubSeq(bytes, 3 + length, Len(bytes)))
\* What a handler sends for a frame. One that returns closes the connection.
ServerFrame(request, store, q) ==
  LET name == SocketName(request)
      kind == request.frame.kind
      body == request.body
      query == IF request.url.query = Empty THEN <<>> ELSE request.url.query
      Line(units) == SocketFrame("text", units, Absent)
      Closing(units) == SocketReply(store, <<Line(units), SocketEnd>>)
      protocols == NetTokens(request.list, N("sec-websocket-protocol"))
      cookie == ServerHeader(request, N("cookie"), <<>>)
      code == ServerFirst(q, N("code"), Absent)
      key == <<ServerFirst(q, N("path"), WebWritePath(request.url)), ServerFirst(q, N("key"), <<>>)>>
      kept == ServerFirst(store, key, Absent)
      dropped == ServerDrop(store, key)
      Told(status, value) == N("{\"status\": \"") \o status \o N("\", \"result\": ") \o (IF value = Absent THEN N("null") ELSE QuoteJSONString(value)) \o N("}")
      Stashed(next, text) == SocketReply(next, <<Line(text), SocketEnd>>)
      action == ServerFirst(q, N("action"), <<>>)
      isEcho == name \in {N("echo"), N("sleep_10_v13")}
      Silent == SocketReply(store, <<>>)
  IN CASE kind = "close" ->
            CASE name = N("passive-close-abort") -> SocketReply(store, <<SocketFrame("abort", <<>>, Absent)>>)
              [] name = N("delayed-passive-close") -> SocketReply(store, <<[SocketFrame("close", body, request.frame.code) EXCEPT !.delay = 1000]>>)
              [] name = N("echo") -> SocketReply(store, <<SocketFrame("close", body, request.frame.code)>>)
              [] name = N("simple_handshake") -> SocketReply(store, <<SocketFrame("close", N("PASS"), 1001)>>)
              [] OTHER -> SocketReply(store, <<SocketEnd>>)
       [] kind = "open" ->
            CASE name = N("echo-cookie") -> Closing(IF cookie = <<>> THEN N("(none)") ELSE cookie)
              [] name \in {N("echo-query"), N("echo-query_v13")} -> Closing(query)
              [] name = N("origin") -> Closing(ServerHeader(request, N("origin"), <<>>))
              [] name = N("protocol") -> Closing(ServerHeader(request, N("sec-websocket-protocol"), <<>>))
              [] name = N("protocol_array") -> Closing(IF protocols = Absent THEN <<>> ELSE protocols[1])
              [] name = N("referrer") -> Closing(N("MISSING AS PER FETCH"))
              [] name = N("remote-close") ->
                   SocketReply(store, <<IF ServerFirst(q, N("abrupt"), Absent) # Absent THEN SocketFrame("abort", <<>>, Absent) ELSE IF code = Absent THEN SocketFrame("close", <<>>, Absent)
                                        ELSE SocketFrame("close", ServerFirst(q, N("reason"), <<>>), ServerNumber(code))>>)
              [] name = N("simple_handshake") -> SocketReply(store, <<SocketFrame("close", N("PASS"), 1001)>>)
              [] name \in {N("handshake_no_extensions"), N("handshake_no_protocol"), N("handshake_protocol"), N("handshake_sleep_2"), N("basic_auth")} -> SocketReply(store, <<SocketEnd>>)
              [] OTHER -> Silent
       [] name = N("stash_responder") ->
            CASE body # N("echo") -> Silent
              [] action = N("put") -> Stashed(Append(dropped, <<key, ServerFirst(q, N("value"), <<>>)>>), Told(N("success"), key[2]))
              [] action = N("purge") -> Stashed(dropped, Told(N("success"), kept))
              [] action = N("check-scheme") -> Stashed(IF request.url.scheme = N("https") THEN Append(dropped, <<key, N("upgraded")>>) ELSE dropped, Told(N("success"), key[2]))
              [] OTHER -> Stashed(dropped, Told(IF kept = Absent THEN N("allowed") ELSE N("blocked"), kept))
       [] name = N("echo_raw") -> SocketReply(store, IF body = N("exit") THEN <<SocketEnd>> ELSE SocketFrames(body))
       [] name = N("empty-message") -> Closing(IF body = <<>> THEN N("pass") ELSE N("fail"))
       [] name \in {N("echo"), N("echo_close_data"), N("echo_exit"), N("sleep_10_v13")} ->
            SocketReply(store, (IF isEcho THEN <<SocketFrame(kind, body, Absent)>> ELSE <<>>) \o (IF kind = "text" /\ body = N("Goodbye") THEN <<SocketEnd>> ELSE <<>>))
       [] name = N("receive-many-with-backpressure") -> SocketReply(store, <<[Line(IntUnits(Len(body))) EXCEPT !.delay = 100]>>)
       [] OTHER -> SocketReply(store, <<SocketEnd>>)
