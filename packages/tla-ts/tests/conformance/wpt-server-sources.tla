\* The handlers of eventsource/resources/*.py, and what its .event_stream files are with their header read.
ServerStream == <<<<N("Content-Type"), N("text/event-stream")>>>>
\* A Set-Cookie header as wptserve writes it, which ends the cookie where value is Absent.
ServerSetCookie(name, value) == <<<<N("Set-Cookie"), name \o <<61>> \o (IF value = Absent THEN N("; Max-Age=0") ELSE value) \o N("; Path=/")>>>>
ServerSource(request, store, q, name) ==
  LET Given(key, default) == ServerFirst(q, key, default)
      lastId == ServerHeader(request, N("last-event-id"), Absent)
      status == Given(N("status"), IF name = N("status-error.py") THEN N("404") ELSE N("204"))
      cookie == N("request") \o Given(N("id"), status)
      isAgain == ServerCookie(request, cookie) = status
      failing == N("recon_fail_") \o Given(N("id"), <<>>)
      state == ServerCookie(request, failing)
      Send(bytes) == ServerReply(store, 200, ServerStream, bytes)
      block == N("data:msg\ndata: msg\n\n:\nfalsefield:msg\n\nfalsefield:msg\nData:data\n\ndata\n\ndata:end\n\n")
      ident == Given(N("ident"), N("test"))
      seen == IF ServerCookie(request, ident) = Absent THEN N("NO_COOKIE") ELSE N("COOKIE")
      origin == Given(N("origin"), ServerHeader(request, N("origin"), <<>>))
      shared == Given(N("credentials"), N("true"))
      open == ServerIf(origin # N("none"), N("Access-Control-Allow-Origin"), origin) \o ServerIf(shared # N("none"), N("Access-Control-Allow-Credentials"), shared)
      run == Given(N("run"), <<>>)
      inner == IF run = N("redirect") THEN ServerCommonRedirect(request, store, q) ELSE ServerSource(request, store, q, IF run = N("cache-control") THEN N("cache-control.event_stream") ELSE run \o N(".py"))
      type == Given(N("type"), N("1"))
  IN CASE name = N("accept.event_stream") -> Send(N("data: ") \o ServerHeader(request, N("accept"), <<>>) \o <<10, 10>>)
       [] name = N("cache-control.event_stream") -> Send(N("data: ") \o ServerHeader(request, N("cache-control"), <<>>) \o <<10, 10>>)
       [] name = N("cors.py") -> [inner EXCEPT !.response.list = SelectSeq(@, LAMBDA x : WebLower(x[1]) # N("access-control-allow-origin")) \o open]
       [] name = N("cors-cookie.py") ->
            CASE lastId = Absent -> ServerReply(store, 200, open \o ServerStream \o ServerSetCookie(ident, N("COOKIE")), N("id: 1\nretry: 200\ndata: first ") \o seen \o <<10, 10>>)
              [] lastId = N("1") -> ServerReply(store, 200, open \o ServerStream \o ServerSetCookie(ident, Absent), N("id: 2\ndata: second ") \o seen \o <<10, 10>>)
              [] OTHER -> ServerReply(store, 200, open \o <<<<N("Content-Type"), N("stop")>>>>, N("data: ") \o lastId \o seen \o <<10, 10>>)
       [] name = N("last-event-id.py") ->
            IF lastId \notin {Absent, <<>>} THEN Send((IF Given(N("reset"), Absent) = Absent THEN <<>> ELSE N("id:\n")) \o N("data: ") \o lastId \o <<10, 10>>)
            ELSE Send(N("id: ") \o Given(N("idvalue"), <<226, 128, 166>>) \o N("\nretry: 200\ndata: hello\n\n"))
       [] name = N("last-event-id2.py") ->
            Send(CASE type = N("2") -> N("id: 1\ndata: 1\n\nid:\ndata:2\n\ndata:3\n\n") [] type = N("3") -> N("id: 1\ndata: 1\n\nid\ndata:2\n\ndata:3\n\n") [] OTHER -> N("id: 1\ndata: 1\n\ndata: 2\n\nid: 2\ndata:3\n\ndata:4\n\n"))
       [] name = N("message.py") ->
            ServerWait(ServerReply(store, 200, <<<<N("Content-Type"), Given(N("mime"), N("text/event-stream"))>>>>, Given(N("message"), N("data: data")) \o (IF Given(N("newline"), <<>>) = N("none") THEN <<>> ELSE <<10, 10>>) \o <<10>>),
                       ServerNumber(Given(N("sleep"), N("0"))))
       [] name = N("message2.py") -> ServerParts(ServerTell(store, 200, ServerStream \o <<<<N("Cache-Control"), N("no-cache")>>>>, block), [i \in 1..20 |-> block], 2000, "never")
       [] name = N("reconnect-fail.py") ->
            CASE state = N("opened") -> ServerReply(store, 200, ServerStream \o ServerSetCookie(failing, N("reconnected")), N("data: reconnected\n\n"))
              [] state = N("reconnected") -> ServerReply(store, 204, ServerStream \o ServerSetCookie(failing, Absent), <<>>)
              [] OTHER -> ServerReply(store, 200, ServerStream \o ServerSetCookie(failing, N("opened")), N("retry: 2\ndata: opened\n\n"))
       [] name = N("status-error.py") -> ServerReply(store, ServerNumber(status), ServerStream, IF status \in {N("204"), N("205")} THEN <<>> ELSE N("data: data\n\n"))
       [] name = N("status-reconnect.py") ->
            IF isAgain THEN ServerReply(store, 200, ServerStream \o ServerSetCookie(cookie, Absent), N("data: data\n\n"))
            ELSE ServerReply(store, ServerNumber(status), ServerStream \o ServerSetCookie(cookie, status), N("retry: 2\n") \o (IF Given(N("ok_first"), Absent) = Absent THEN <<>> ELSE N("data: ok\n\n")))
       [] OTHER -> [response |-> Absent, store |-> store]
