\* The handlers of fetch/http-cache/resources and fetch/stale-while-revalidate/resources.
ServerField(node, name) == LET found == SelectSeq(node.members, LAMBDA x : x[1] = name) IN IF found = <<>> THEN Absent ELSE found[Len(found)][2]
ServerHttpDate(now, seconds) == UTCString(NumAdd(now, NumMul(seconds, NumFromInt(1000))))
\* A test's entry is [states, noted]: a JSON text for each request, and the first response's fields that validate it.
ServerCacheTest(request, store, q, uuid) ==
  LET kept == ServerFirst(store, uuid, [states |-> <<>>, noted |-> <<>>])
      read == FromBase64(ServerHeader(request, N("test-requests"), <<>>), "base64", "loose", 1000000)
      config == ParseJSON(read.bytes).items[Len(kept.states) + 1]
      own == WebWriteUrl(request.url)
      Value(name, value) ==
        CASE name \in {N("location"), N("content-location")} -> IF value.value = <<>> THEN own ELSE own \o N("&target=") \o value.value
          [] value.type = "number" -> IF name \in {N("date"), N("expires"), N("last-modified")} THEN ServerHttpDate(request.now, value.value) ELSE NumToString(value.value)
          [] OTHER -> value.value
      headers == LET node == ServerField(config, N("response_headers")) IN IF node = Absent THEN <<>> ELSE node.items
      given == [i \in DOMAIN headers |-> LET name == headers[i].items[1].value.value IN <<name, Value(WebLower(name), headers[i].items[2].value)>>]
      list == WebFold(LAMBDA acc, x : FetchPut(acc, x[1], x[2]), <<<<N("Access-Control-Allow-Credentials"), N("true")>>>>, given)
      count == Len(kept.states) + 1
      sent == request.list
      state == N("{\"request_headers\": ") \o ServerJsonOf([i \in DOMAIN sent |-> <<WebLower(sent[i][1]), ServerQuote(sent[i][2])>>]) \o <<125>>
      after == ServerMark(store, uuid, [states |-> Append(kept.states, state), noted |-> IF count = 1 THEN given ELSE kept.noted])
      status == ServerField(config, N("response_status"))
      type == ServerField(config, N("expected_type"))
      word == IF type = Absent THEN <<>> ELSE type.value.value
      isValidated == Len(word) > 9 /\ (IF Len(word) > 9 THEN WebFrom(word, Len(word) - 8) = N("validated") ELSE FALSE)
      Fits(noted, header) == LET value == FetchGet(kept.noted, noted) IN value # Absent /\ ServerHeader(request, header, Absent) = value
      isSame == Fits(N("last-modified"), N("if-modified-since")) \/ Fits(N("etag"), N("if-none-match"))
      code == IF isValidated THEN IF isSame THEN 304 ELSE 999 ELSE IF status = Absent THEN 200 ELSE NumToInt(status.items[1].value.value)
      phrase == IF isValidated THEN IF isSame THEN N("Not Modified") ELSE N("304 Not Generated") ELSE IF status = Absent THEN N("OK") ELSE status.items[2].value.value
      content == ServerField(config, N("response_body"))
      bytes == IF code \in {204, 304} THEN <<>> ELSE IF content = Absent THEN uuid ELSE IF content.value = Null THEN <<>> ELSE content.value.value
      more == ServerIf(~FetchHas(list, N("access-control-allow-origin")), N("Access-Control-Allow-Origin"), <<42>>) \o ServerIf(~FetchHas(list, N("content-type")), N("Content-Type"), N("text/plain"))
  IN ServerSay(ServerReply(after, code, list \o more \o <<<<N("Server-Request-Count"), IntUnits(count)>>>>, bytes), phrase)
\* A file that changes after its first answer, which may be used stale for a minute.
ServerStale(store, q, type, first, second, list) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      count == ServerFirst(store, token, 0)
      isQuery == ServerFirst(q, N("query"), Absent) # Absent
  IN IF isQuery THEN ServerReply(IF count < 2 THEN store ELSE ServerDrop(store, token), 200, <<<<N("Count"), IntUnits(count)>>>>, <<>>)
     ELSE ServerReply(ServerMark(store, token, count + 1), 200, <<<<N("Content-Type"), type>>, <<N("Cache-Control"), N("private, max-age=0, stale-while-revalidate=60")>>>> \o list, IF count = 0 THEN first ELSE second)
ServerCaches(request, store, q, path) ==
  LET uuid == ServerFirst(q, N("uuid"), <<>>)
      dispatch == ServerFirst(q, N("dispatch"), <<>>)
      kept == ServerFirst(store, uuid, Absent)
      name == ConcatMap(SubSeq(WebSplitOn(path, 47), 5, Len(WebSplitOn(path, 47))), LAMBDA part : part)
      count == ServerFirst(store, path, 0)
      marked == ServerMark(store, path, count + 1)
      origin == ServerHeader(request, N("origin"), <<42>>)
      Unique(n) == N("abcdefghijklmnopqrs") \o <<97 + (n % 26)>>
      token == ServerFirst(q, N("token"), <<>>)
      id == Unique(ServerFirst(store, token, 0))
      Random(directives) == ServerReply(marked, 200, <<<<N("Content-Type"), N("text/html")>>, <<N("Cache-Control"), directives>>, <<N("Pragma"), N("no-cache")>>>>, N("Token: ") \o IntUnits(count))
      Color(text) == N("body { background: rgb(") \o text \o N("); }")
  IN CASE name = N("http-cache.py") ->
            CASE request.method = N("OPTIONS") ->
                   ServerReply(store, 200, <<<<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Origin"), origin>>, <<N("Access-Control-Allow-Methods"), N("GET")>>,
                                             <<N("Access-Control-Allow-Headers"), ServerHeader(request, N("access-control-request-headers"), <<42>>)>>, <<N("Access-Control-Max-Age"), N("86400")>>>>, N("Preflight request"))
              [] dispatch = N("state") ->
                   ServerReply(ServerDrop(store, uuid), 200, <<<<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Content-Type"), N("text/plain")>>>>, IF kept = Absent THEN N("null") ELSE <<91>> \o JoinUnits(kept.states, <<44>>) \o <<93>>)
              [] OTHER -> ServerCacheTest(request, store, q, uuid)
       [] name = N("cached_pragma_rand.py") -> Random(N("max-age=2592000, public"))
       [] name = N("cached_pragma_immutable_rand.py") -> Random(N("max-age=2592000, immutable"))
       [] name = N("stale-css.py") -> ServerStale(store, q, N("text/css"), Color(N("0, 128, 0")), Color(N("255, 0, 0")), <<>>)
       [] name = N("stale-image.py") -> ServerStale(store, q, N("image/png"), ServerText(N("/images/green-16x16.png")), ServerText(N("/images/green-256x256.png")), <<>>)
       [] name = N("stale-script.py") -> ServerStale(store, q, N("text/javascript"), N("report('") \o id \o N("')"), N("report('") \o id \o N("')"), <<<<N("Unique-Id"), id>>>>)
       [] OTHER -> [response |-> Absent, store |-> store]
