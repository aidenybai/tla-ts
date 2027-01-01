\* The handlers of the web platform tests' server (their .py files) that a page's requests reach. The store maps a
\* handler's token to what it keeps, as a list of <<token, value>>.
ServerSubdomains == {N("www."), N("www1."), N("www2."), N("xn--n8j6ds53lwwkrqhv28a."), N("xn--lve-6lad.")}
ServerNames == {name \o host : name \in {<<>>} \cup ServerSubdomains \cup {one \o other : one \in ServerSubdomains, other \in ServerSubdomains}, host \in {N("web-platform.test"), N("not-web-platform.test")}}
ServerNamed(host) == IF host # <<>> /\ host[Len(host)] = 46 THEN SubSeq(host, 1, Len(host) - 1) ELSE host
ServerFirst(pairs, name, default) == LET found == SelectSeq(pairs, LAMBDA x : x[1] = name) IN IF found = <<>> THEN default ELSE found[1][2]
\* A query's pairs, whose values are octets.
ServerQuery(request) ==
  LET parts == SelectSeq(IF request.url.query = Empty THEN <<>> ELSE WebSplitOn(request.url.query, 38), LAMBDA x : x # <<>>)
      FormText(units) == WebPercentDecode([i \in DOMAIN units |-> IF units[i] = 43 THEN 32 ELSE units[i]])
      Pair(part) == LET at == WebFirstOf(part, {61}, 1) IN <<FormText(SubSeq(part, 1, at - 1)), FormText(SubSeq(part, at + 1, Len(part)))>>
  IN [i \in DOMAIN parts |-> Pair(parts[i])]
ServerHeader(request, name, default) == LET found == FetchGet(request.list, name) IN IF found = Absent THEN default ELSE found
ServerNumber(units) == NumToInt(StrToNum(units))
ServerMs(seconds) == NumToInt(MathFloor(NumAdd(NumMul(StrToNum(seconds), NumFromInt(1000)), StrToNum(N("0.5")))))
ServerKnown(store, token, default) == LET kept == ServerFirst(store, token, Absent) IN IF kept = Absent THEN default ELSE kept @@ default
ServerDrop(store, token) == SelectSeq(store, LAMBDA x : x[1] # token)
ServerReply(store, status, list, bytes) ==
  [response |-> [status |-> status, text |-> Absent, bytes |-> bytes, delay |-> 0, rest |-> Absent, list |-> IF FetchHas(list, N("content-length")) THEN list ELSE Append(list, <<N("Content-Length"), IntUnits(Len(bytes))>>)], store |-> store]
ServerSay(answer, text) == [answer EXCEPT !.response.text = text]
ServerWait(answer, ms) == [answer EXCEPT !.response.delay = ms]
\* A body in parts, one each some milliseconds. The end's kind is "close", "error" or "never".
ServerParts(answer, parts, ms, end) == [answer EXCEPT !.response.rest = [parts |-> [i \in DOMAIN parts |-> [at |-> i * ms, bytes |-> parts[i]]], end |-> [at |-> Len(parts) * ms, kind |-> end], gone |-> <<>>]]
ServerPlain == <<<<N("Content-Type"), N("text/plain")>>>>
ServerShared(request) ==
  LET origin == ServerHeader(request, N("origin"), Absent) IN
  IF origin = Absent THEN <<<<N("Access-Control-Allow-Origin"), <<42>>>>>> ELSE <<<<N("Access-Control-Allow-Origin"), origin>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>>
ServerIf(isGiven, name, value) == IF isGiven THEN <<<<name, value>>>> ELSE <<>>
ServerRedirect(request, store, q) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      token == Given(N("token"))
      known == ServerKnown(store, token, [count |-> 0, preflight |-> N("0")])
      list == <<<<N("Content-Type"), N("text/plain")>>, <<N("Cache-Control"), N("no-cache")>>, <<N("Pragma"), N("no-cache")>>>> \o ServerShared(request)
      isOptions == request.method = N("OPTIONS")
      asked == IF isOptions THEN [known EXCEPT !.preflight = N("1")] ELSE known
      next == [asked EXCEPT !.count = @ + 1]
      Kept(value) == IF token = Absent THEN store ELSE Append(ServerDrop(store, token), <<token, value>>)
      place == Given(N("location"))
      colon == IF place = Absent THEN 1 ELSE WebFirstOf(place, {58}, 1)
      isPlain == Given(N("simple")) = Absent /\ (colon > Len(place) \/ SubSeq(place, 1, colon - 1) \in {N("http"), N("https")} \/ \E i \in 1..(colon - 1) : place[i] \in {47, 63})
      whole == place \o (IF WebFirstOf(place, {63}, 1) <= Len(place) THEN <<38>> ELSE <<63>>) \o WebWriteForm(q) \o N("&count=") \o IntUnits(next.count)
      status == Given(N("redirect_status"))
      policy == Given(N("redirect_referrerpolicy"))
      most == Given(N("max_count"))
      delay == Given(N("delay"))
      headers == list \o ServerIf(isOptions /\ Given(N("allow_headers")) # Absent, N("Access-Control-Allow-Headers"), Given(N("allow_headers")))
      answer == ServerReply(Kept(next), IF status = Absent THEN 302 ELSE ServerNumber(status),
                            headers \o ServerIf(place # Absent, N("Location"), IF place = Absent THEN <<>> ELSE IF isPlain THEN whole ELSE place) \o ServerIf(policy # Absent, N("Referrer-Policy"), policy), <<>>)
  IN IF isOptions /\ Given(N("redirect_preflight")) = Absent THEN ServerReply(Kept(asked), 200, headers, <<>>)
     ELSE IF token # Absent /\ most # Absent /\ (IF most = Absent THEN FALSE ELSE next.count > ServerNumber(most)) THEN ServerReply(Kept(next), 200, <<<<N("Content-Type"), N("text/html")>>>>, IntUnits(next.count - 1))
     ELSE IF delay = Absent THEN answer ELSE ServerWait(answer, ServerNumber(delay))
ServerPreflight(request, store, q) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      Is(name) == Given(name) # Absent
      token == Given(N("token"))
      known == ServerKnown(store, token, [names |-> <<>>, preflight |-> N("0"), referrer |-> <<>>, agent |-> <<>>, count |-> 0, isFailing |-> FALSE])
      isOptions == request.method = N("OPTIONS")
      isFailing == ~isOptions /\ known.isFailing
      settled == IF isFailing THEN [known EXCEPT !.isFailing = FALSE] ELSE known
      Kept(value) == IF token = Absent THEN store ELSE Append(ServerDrop(store, token), <<token, value>>)
      origins == IF Is(N("origin")) THEN FetchSplit(Given(N("origin")), 1, 1, <<>>) ELSE <<<<42>>>>
      list == ServerPlain \o (IF isFailing THEN <<>> ELSE [i \in DOMAIN origins |-> <<N("Access-Control-Allow-Origin"), origins[i]>>])
              \o ServerIf(Is(N("credentials")), N("Access-Control-Allow-Credentials"), N("true"))
      asked == [settled EXCEPT !.names = IF Is(N("control_request_headers")) THEN ServerHeader(request, N("access-control-request-headers"), Absent) ELSE @, !.preflight = N("1"),
                               !.referrer = ServerHeader(request, N("referer"), <<>>), !.agent = ServerHeader(request, N("user-agent"), <<>>), !.count = @ + 1]
      allowed == list \o ServerIf(Is(N("max_age")), N("Access-Control-Max-Age"), Given(N("max_age"))) \o ServerIf(Is(N("allow_headers")), N("Access-Control-Allow-Headers"), Given(N("allow_headers")))
                 \o ServerIf(Is(N("allow_methods")), N("Access-Control-Allow-Methods"), Given(N("allow_methods")))
      told == list \o <<<<N("Access-Control-Expose-Headers"), N("x-did-preflight, x-control-request-headers, x-referrer, x-preflight-referrer, x-origin")>>, <<N("x-did-preflight"), settled.preflight>>>>
              \o ServerIf(settled.names # Absent, N("x-control-request-headers"), settled.names)
              \o <<<<N("x-preflight-referrer"), settled.referrer>>, <<N("x-referrer"), ServerHeader(request, N("referer"), <<>>)>>, <<N("x-origin"), ServerHeader(request, N("origin"), <<>>)>>>>
      gone == ServerDrop(store, token)
  IN CASE Is(N("clear-stash")) -> ServerReply(gone, 200, list, settled.preflight)
       [] Is(N("options-count")) -> ServerReply(Kept(settled), 200, list, IntUnits(settled.count))
       [] Is(N("fail-next")) -> ServerReply(Kept([settled EXCEPT !.isFailing = TRUE]), 200, list, N("1"))
       [] isOptions -> ServerReply(Kept(asked), IF Is(N("preflight_status")) THEN ServerNumber(Given(N("preflight_status"))) ELSE 200, allowed, <<>>)
       [] OTHER -> ServerReply(IF token = Absent THEN store ELSE Kept(settled), 200, told, <<>>)
ServerInspect(request, store, q) ==
  LET names == WebSplitOn(ServerFirst(q, N("headers"), <<>>), 124)
      isCors == ServerFirst(q, N("cors"), Absent) # Absent
      allowed == ServerFirst(q, N("allow_headers"), Absent)
      Named(name) == N("x-request-") \o name
      found == SelectSeq(names, LAMBDA name : FetchHas(request.list, name))
      list == [i \in DOMAIN found |-> <<Named(found[i]), FetchGet(request.list, WebLower(found[i]))>>]
      shared == ServerShared(request) \o (IF FetchHas(request.list, N("origin")) THEN <<>> ELSE <<<<N("Access-Control-Allow-Credentials"), N("true")>>>>)
                \o <<<<N("Access-Control-Allow-Methods"), N("GET, POST, HEAD")>>, <<N("Access-Control-Expose-Headers"), JoinUnits([i \in DOMAIN names |-> Named(names[i])], N(", "))>>,
                     <<N("Access-Control-Allow-Headers"), IF allowed = Absent THEN JoinUnits([i \in DOMAIN request.list |-> request.list[i][1]], N(", ")) ELSE allowed>>>>
  IN ServerReply(store, 200, list \o (IF isCors THEN shared ELSE <<>>) \o ServerPlain, <<>>)
ServerMethod(request, store, q) ==
  LET Told(name) == <<N("x-request-") \o name, ServerHeader(request, name, N("NO"))>> IN
  ServerReply(store, 200, (IF ServerFirst(q, N("cors"), Absent) = Absent THEN <<>> ELSE
      <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Methods"), N("GET, POST, PUT, FOO")>>,
        <<N("Access-Control-Allow-Headers"), N("x-test, x-foo")>>, <<N("Access-Control-Expose-Headers"), N("x-request-method")>>>>)
    \o <<<<N("x-request-method"), request.method>>, Told(N("content-type")), Told(N("content-length")), Told(N("content-encoding")), Told(N("content-language")), Told(N("content-location"))>>, request.body)
ServerAuthorization(request, store, q) ==
  LET sent == ServerHeader(request, N("authorization"), N("none"))
      asked == WebLower(ServerHeader(request, N("access-control-request-headers"), <<>>))
      list == <<<<N("Content-Type"), N("text/html")>>, <<N("Cache-Control"), N("no-cache")>>>>
  IN IF ServerFirst(q, N("strip_auth_header"), <<>>) # <<>> /\ request.method = N("OPTIONS") /\ FetchFind(asked, N("authorization"), 1) # 0 THEN ServerReply(store, 500, list, N("fail"))
     ELSE ServerReply(store, 200, list \o ServerShared(request) \o <<<<N("Access-Control-Allow-Headers"), N("Authorization")>>>>, sent)
ServerUser(request) ==
  LET sent == ServerHeader(request, N("authorization"), <<>>)
      pair == IF FetchStarts(sent, N("Basic ")) THEN WebBase64Decode(SubSeq(sent, 7, Len(sent))) ELSE <<>>
      colon == WebFirstOf(pair, {58}, 1)
  IN IF pair = <<>> THEN Absent ELSE <<SubSeq(pair, 1, colon - 1), SubSeq(pair, colon + 1, Len(pair))>>
ServerLogin(request, store, q) ==
  IF ServerUser(request) = <<N("user"), N("password")>> THEN ServerReply(store, 200, <<<<N("Content-Type"), N("text/html")>>>>, N("Authentication done"))
  ELSE ServerReply(store, 401, <<<<N("WWW-Authenticate"), N("Basic realm=\"") \o ServerFirst(q, N("realm"), N("test")) \o <<34>>>>>>, N("Please login with credentials 'user' and 'password'"))
ServerXhrLogin(request, store) ==
  LET user == ServerUser(request)
      token == ServerHeader(request, N("x-user"), <<>>)
      isKept == ServerFirst(store, token, Absent) # Absent
      gone == ServerDrop(store, token)
  IN IF user = Absent THEN IF isKept THEN ServerReply(gone, 200, <<>>, N("FAIL (did not authorize)"))
                           ELSE ServerReply(IF token = <<>> THEN store ELSE Append(store, <<token, N("1")>>), 401, <<<<N("WWW-Authenticate"), N("Basic realm=\"test\"")>>>>, N("FAIL (should be transparent)"))
     ELSE ServerReply(gone, 200, <<<<N("XHR-USER"), token>>, <<N("SES-USER"), user[1]>>, <<N("X-challenge"), IF isKept THEN N("DID") ELSE N("DID-NOT")>>>>, user[1] \o <<10>> \o user[2])
ServerStatus(request, store, q) ==
  LET Given(name, default) == ServerFirst(q, name, default) IN
  ServerSay(ServerReply(store, ServerNumber(Given(N("code"), N("200"))), <<<<N("Content-Type"), Given(N("type"), <<>>)>>, <<N("X-Request-Method"), request.method>>>>, Given(N("content"), <<>>)), Given(N("text"), N("OMG")))
ServerContent(request, store, q) ==
  LET label == ServerFirst(q, N("response_charset_label"), Absent) IN
  ServerReply(store, 200, <<<<N("Content-type"), N("text/plain") \o (IF label = Absent THEN <<>> ELSE N(";charset=") \o label)>>, <<N("X-Request-Method"), request.method>>,
    <<N("X-Request-Query"), IF request.url.query \in {Empty, <<>>} THEN N("NO") ELSE request.url.query>>, <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>,
    <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>>>, ServerFirst(q, N("content"), request.body))
ServerFilter(request, store, q) ==
  LET value == ServerFirst(q, N("filter_value"), <<>>)
      name == WebLower(ServerFirst(q, N("filter_name"), <<>>))
      Shown(x) == IF value # <<>> THEN IF x[2] = value THEN Append(x[1], 44) ELSE <<>> ELSE IF WebLower(x[1]) = name THEN x[1] \o N(": ") \o x[2] \o <<10>> ELSE <<>>
  IN ServerReply(store, 200, (IF ServerFirst(q, N("cors"), Absent) = Absent THEN <<>> ELSE
      <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Methods"), N("GET, POST, PUT, FOO")>>,
        <<N("Access-Control-Allow-Headers"), N("x-test, x-foo")>>, <<N("Access-Control-Expose-Headers"), N("x-request-method, x-request-content-type, x-request-query, x-request-content-length")>>>>) \o ServerPlain,
      ConcatMap(request.list, Shown))
ServerXhrRedirect(request, store, q) ==
  LET code == ServerFirst(q, N("code"), N("302"))
      place == ServerFirst(q, N("location"), WebWritePath(request.url) \o N("?followed"))
      isOwn == FetchStarts(place, N("redirect.py"))
      delay == ServerFirst(q, N("delay"), Absent)
      answer == IF ServerFirst(q, N("followed"), Absent) # Absent THEN ServerReply(store, 200, <<<<N("Content:Type"), N("text/plain")>>>>, N("MAGIC HAPPENED"))
                ELSE ServerSay(ServerReply(store, ServerNumber(code), <<<<N("Location"), IF isOwn THEN place \o N("&code=") \o code ELSE place>>>>, N("TEST")), N("WEBSRT MARKETING"))
  IN IF delay = Absent THEN answer ELSE ServerWait(answer, ServerNumber(delay))
ServerCommonRedirect(request, store, q) ==
  LET isShared == ServerFirst(q, N("enable-cors"), Absent) # Absent /\ FetchHas(request.list, N("origin")) IN
  ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("302"))), <<<<N("Location"), ServerFirst(q, N("location"), <<>>)>>>> \o (IF isShared THEN ServerPlain \o ServerShared(request) ELSE <<>>), <<>>)
ServerTake(request, store, q) ==
  LET token == ServerFirst(q, N("key"), <<>>)
      value == ServerFirst(store, token, Absent)
  IN ServerReply(ServerDrop(store, token), 200, <<<<N("Content-Type"), N("application/json")>>, <<N("Access-Control-Allow-Origin"), <<42>>>>>>, IF value = Absent THEN N("null") ELSE <<34>> \o value \o <<34>>)
ServerPut(request, store, q) ==
  LET open == <<<<N("Content-Type"), N("text/html")>>, <<N("Access-Control-Allow-Origin"), <<42>>>>>>
      token == ServerFirst(q, N("key"), <<>>)
      origin == request.url.scheme \o N("://") \o WebUrlPart(request.url.host) \o (IF request.url.port = Empty THEN <<>> ELSE <<58>> \o request.url.port)
      isSame == ServerFirst(q, N("mode"), <<>>) = N("no-cors") \/ ServerFirst(q, N("frame_origin"), <<>>) = origin
      kept == Append(ServerDrop(store, token), <<token, ServerFirst(q, N("value"), <<>>)>>)
  IN IF request.method = N("OPTIONS") THEN ServerReply(store, 200, open \o <<<<N("Access-Control-Allow-Methods"), <<42>>>>, <<N("Access-Control-Allow-Headers"), <<42>>>>>>, N("done"))
     ELSE IF ServerFirst(q, N("disallow_cross_origin"), Absent) = Absent THEN ServerReply(kept, 200, open, N("done"))
     ELSE IF isSame THEN ServerReply(kept, 200, <<open[1]>>, N("done")) ELSE ServerReply(store, 200, <<open[1]>>, N("not stashing for cors request"))
ServerTrickle(request, store, q) ==
  LET count == ServerNumber(ServerFirst(q, N("count"), N("50")))
      ms == ServerNumber(ServerFirst(q, N("ms"), N("500")))
  IN ServerWait(ServerParts(ServerTell(store, 200, IF ServerFirst(q, N("notype"), Absent) = Absent THEN ServerPlain ELSE <<>>, <<>>), [i \in 1..count |-> N("TEST_TRICKLE\n")], ms, "close"), ms)
ServerSlow(store, q) ==
  LET key == ServerFirst(q, N("stateKey"), <<>>)
      answer == ServerParts(ServerTell(IF key = <<>> THEN store ELSE Append(ServerDrop(store, key), <<key, N("open")>>), 200, ServerPlain, Repeat(46, 2048)), <<>>, 1, "never")
  IN IF key = <<>> THEN answer ELSE [answer EXCEPT !.response.rest.gone = <<<<key, N("closed")>>>>]
ServerCache(request, store) ==
  LET tag == N("\"123abc\"") IN
  IF ServerHeader(request, N("if-none-match"), Absent) = tag THEN ServerReply(store, 304, <<<<N("X-HTTP-STATUS"), N("304")>>>>, <<>>) ELSE ServerReply(store, 200, <<<<N("ETag"), tag>>>> \o ServerPlain, N("lorem ipsum dolor sit amet"))
\* A cacheable answer, whose server keeps the conditions of each request that it gets, as JSON.
ServerCacheState(request, store, q) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      Of(name) == ServerFirst(q, name, Absent)
      known == ServerFirst(store, token, Absent)
      tag == IF Of(N("tag")) = Absent THEN Absent ELSE <<34>> \o Of(N("tag")) \o <<34>>
      match == ServerHeader(request, N("if-none-match"), Absent)
      since == ServerHeader(request, N("if-modified-since"), Absent)
      Quote(units) == <<34>> \o ConcatMap(units, LAMBDA c : IF c \in {34, 92} THEN <<92, c>> ELSE <<c>>) \o <<34>>
      Field(name) == LET value == ServerHeader(request, WebLower(name), Absent) IN IF value = Absent \/ Of(N("ignore")) # Absent THEN <<>> ELSE <<Quote(name) \o N(": ") \o Quote(value)>>
      state == <<123>> \o JoinUnits(Field(N("If-None-Match")) \o Field(N("If-Modified-Since")) \o Field(N("Pragma")) \o Field(N("Cache-Control")), N(", ")) \o <<125>>
      kept == Append(ServerDrop(store, token), <<token, IF known = Absent THEN state ELSE known \o N(", ") \o state>>)
      list == ServerIf(tag # Absent, N("ETag"), tag) \o ServerIf(tag = Absent /\ Of(N("date")) # Absent, N("Last-Modified"), Of(N("date"))) \o ServerIf(Of(N("expires")) # Absent, N("Expires"), Of(N("expires")))
              \o ServerIf(Of(N("vary")) # Absent, N("Vary"), Of(N("vary"))) \o ServerIf(Of(N("cache_control")) # Absent, N("Cache-Control"), Of(N("cache_control")))
              \o <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
      isSame == (match # Absent /\ match = tag) \/ (since # Absent /\ since = Of(N("date")))
  IN CASE Of(N("querystate")) # Absent -> ServerReply(ServerDrop(store, token), 200, ServerPlain, IF known = Absent THEN N("null") ELSE <<91>> \o known \o <<93>>)
       [] Of(N("redirect")) # Absent -> ServerReply(kept, 302, list \o <<<<N("Location"), Of(N("redirect"))>>>>, <<>>)
       [] isSame -> ServerReply(kept, 304, list, <<>>)
       [] OTHER -> ServerReply(kept, 200, list \o ServerPlain, Of(N("content")))
\* A query's pipes, each <<name, arguments>>.
ServerPipes(units, i, name, args, acc) ==
  LET last == Len(args)
      isOpen == IF name = <<>> THEN FALSE ELSE name[Len(name)] = 40
      Escaped(c) == CASE c = 110 -> 10 [] c = 114 -> 13 [] c = 116 -> 9 [] OTHER -> c
  IN CASE i > Len(units) -> IF name = <<>> THEN acc ELSE Append(acc, IF isOpen THEN <<SubSeq(name, 1, Len(name) - 1), args>> ELSE <<name, <<<<>>>>>>)
       [] isOpen ->
            CASE units[i] = 41 -> ServerPipes(units, i + 1, <<>>, <<<<>>>>, Append(acc, <<SubSeq(name, 1, Len(name) - 1), args>>))
              [] units[i] = 44 -> ServerPipes(units, i + 1, name, Append(args, <<>>), acc)
              [] units[i] = 92 /\ i < Len(units) -> ServerPipes(units, i + 2, name, [args EXCEPT ![last] = Append(@, Escaped(units[i + 1]))], acc)
              [] OTHER -> ServerPipes(units, i + 1, name, [args EXCEPT ![last] = Append(@, units[i])], acc)
       [] units[i] \in {32, 124} -> ServerPipes(units, i + 1, <<>>, <<<<>>>>, IF name = <<>> THEN acc ELSE Append(acc, <<name, <<<<>>>>>>))
       [] OTHER -> ServerPipes(units, i + 1, Append(name, units[i]), <<<<>>>>, acc)
\* The bytes between two offsets, which count from the end where they are negative.
ServerSlice(answer, from, to) ==
  LET bytes == answer.response.bytes
      Offset(units, default) ==
        LET n == ServerNumber(units)
            place == IF n < 0 THEN Len(bytes) + n ELSE n
        IN IF units = N("null") THEN default ELSE IF place < 0 THEN 0 ELSE IF place > Len(bytes) THEN Len(bytes) ELSE place
      part == SubSeq(bytes, Offset(from, 0) + 1, Offset(to, Len(bytes)))
  IN [answer EXCEPT !.response.bytes = part, !.response.list = FetchPut(@, N("Content-Length"), IntUnits(Len(part)))]
\* A link whose URL is of numeric references, so that the page's parser takes care of its encoding.
ServerReferences(store, q) ==
  LET text == StringToCodePoints(WebUtf8Decode(WebBase64Decode([i \in DOMAIN ServerFirst(q, N("value"), <<>>) |-> IF ServerFirst(q, N("value"), <<>>)[i] = 32 THEN 43 ELSE ServerFirst(q, N("value"), <<>>)[i]])), 0, <<>>)
      written == ConcatMap(text, LAMBDA point : N("&#x") \o WebHexText(point) \o <<59>>)
  IN ServerReply(store, 200, <<<<N("Content-Type"), N("text/html;charset=") \o ServerFirst(q, N("encoding"), <<>>)>>>>, N("<!doctype html><a href='https://doesnotmatter.invalid/?") \o written \o <<35>> \o written \o N("'>test</a>"))
\* A file of the suite, with the changes that the query's pipe makes (header and status).
ServerIsMarkup(path) == \E end \in {N(".html"), N(".htm"), N(".xht"), N(".xhtml"), N(".xml"), N(".svg")} : Len(path) >= Len(end) /\ SubSeq(path, Len(path) - Len(end) + 1, Len(path)) = end
\* The value of what a file has between {{ and }}, or Absent.
ServerValue(request, q, text) ==
  LET pieces == WebSplitOn([i \in DOMAIN text |-> IF text[i] = 93 THEN 91 ELSE text[i]], 91)
      parts == SelectSeq(pieces, LAMBDA part : part # <<>>)
      Named(domain, sub) == (IF sub = <<>> THEN <<>> ELSE sub \o <<46>>) \o (IF domain = N("alt") THEN N("not-") ELSE <<>>) \o N("web-platform.test")
      Port(scheme, at) == CASE scheme = N("http") -> IF at = N("0") THEN N("8000") ELSE N("8001") [] scheme = N("https") -> IF at = N("0") THEN N("8443") ELSE N("8444")
                            [] scheme = N("ws") -> N("8666") [] scheme = N("wss") -> N("8667") [] scheme = N("h2") -> N("9000") [] scheme = N("websocket-h3-https") -> N("8668")
                            [] scheme = N("http-local") -> N("8002") [] scheme = N("http-public") -> N("8003") [] scheme = N("https-local") -> N("8445") [] scheme = N("https-public") -> N("8446") [] OTHER -> Absent
      Is(name) == parts[1] = name /\ Len(parts) = 2
      host == WebUrlPart(request.url.host)
      port == IF request.url.port = Empty THEN N("80") ELSE request.url.port
      call == N("header_or_default(")
      given == WebSplitOn(SubSeq(text, Len(call) + 1, Len(text) - 1), 44)
  IN CASE parts = <<>> -> Absent
       [] FetchStarts(text, call) -> ServerHeader(request, WebLower(given[1]), WebStrip(given[2]))
       [] pieces[1] = N("host") -> Named(<<>>, <<>>)
       [] pieces[1] = N("ports") /\ Len(pieces) = 5 -> Port(pieces[2], pieces[4])
       [] pieces[1] = N("domains") /\ Len(pieces) = 3 -> Named(<<>>, pieces[2])
       [] pieces[1] = N("hosts") /\ Len(pieces) = 5 -> Named(pieces[2], pieces[4])
       [] Is(N("GET")) -> ServerFirst(q, parts[2], <<>>)
       [] Is(N("headers")) -> ServerHeader(request, WebLower(parts[2]), <<>>)
       [] Is(N("location")) ->
            CASE parts[2] = N("scheme") -> request.url.scheme [] parts[2] = N("host") -> host \o <<58>> \o port [] parts[2] = N("hostname") -> host [] parts[2] = N("port") -> port
              [] parts[2] \in {N("path"), N("pathname")} -> WebWritePath(request.url) [] parts[2] = N("server") -> request.url.scheme \o N("://") \o host \o <<58>> \o port
              [] parts[2] = N("query") -> <<63>> \o (IF request.url.query = Empty THEN <<>> ELSE request.url.query) [] OTHER -> Absent
       [] OTHER -> Absent
ServerSub(request, q, bytes, isEscaped) ==
  LET starts == {i \in 1..(Len(bytes) - 1) : bytes[i] = 123 /\ bytes[i + 1] = 123}
      start == CHOOSE i \in starts : \A j \in starts : i <= j
      ends == {i \in (start + 2)..(Len(bytes) - 1) : bytes[i] = 125 /\ bytes[i + 1] = 125}
      end == CHOOSE i \in ends : \A j \in ends : i <= j
      value == ServerValue(request, q, SubSeq(bytes, start + 2, end - 1))
      text == IF value = Absent THEN SubSeq(bytes, start, end + 1) ELSE IF isEscaped THEN ServerEscape(value) ELSE value
  IN IF starts = {} THEN bytes ELSE IF ends = {} THEN bytes ELSE SubSeq(bytes, 1, start - 1) \o text \o ServerSub(request, q, SubSeq(bytes, end + 2, Len(bytes)), isEscaped)
\* A trickle's steps, whose last one can repeat the steps before it until the body is sent.
ServerSteps(parts) ==
  LET Read(part) == IF FetchStarts(part, N("d")) THEN [kind |-> "delay", value |-> ServerMs(SubSeq(part, 2, Len(part)))]
                    ELSE IF FetchStarts(part, N("r")) THEN [kind |-> "repeat", value |-> ServerNumber(SubSeq(part, 2, Len(part)))] ELSE [kind |-> "bytes", value |-> ServerNumber(part)]
      Join(acc, part) == LET step == Read(part) IN
        IF acc = <<>> THEN <<step>> ELSE IF acc[Len(acc)].kind = step.kind THEN [acc EXCEPT ![Len(acc)].value = @ + step.value] ELSE Append(acc, step)
  IN WebFold(Join, <<>>, parts)
\* The pieces [at, from, to] of a body of some size that a trickle sends, and when it ends.
ServerCuts(steps, i, at, sent, size, acc) ==
  LET step == steps[i]
      last == IF sent + step.value < size THEN sent + step.value ELSE size
      Cut(to) == IF to > sent THEN Append(acc, [at |-> at, from |-> sent + 1, to |-> to]) ELSE acc
  IN CASE i > Len(steps) -> [cuts |-> Cut(size), at |-> at]
       [] step.kind = "delay" -> ServerCuts(steps, i + 1, at + step.value, sent, size, acc)
       [] step.kind = "bytes" -> ServerCuts(steps, i + 1, at, last, size, Cut(last))
       [] i = Len(steps) /\ sent < size -> ServerCuts(steps, i - step.value, at, sent, size, acc)
       [] OTHER -> ServerCuts(steps, i + 1, at, sent, size, acc)
ServerTrickled(answer, parts) ==
  LET body == answer.response.bytes
      made == ServerCuts(ServerSteps(parts), 1, 0, 0, Len(body), <<>>)
      cuts == made.cuts
      first == IF cuts = <<>> THEN made.at ELSE cuts[1].at
      Piece(cut) == SubSeq(body, cut.from, cut.to)
      rest == [i \in 1..(Len(cuts) - 1) |-> [at |-> cuts[i + 1].at - first, bytes |-> Piece(cuts[i + 1])]]
  IN IF Len(cuts) < 2 THEN ServerWait(answer, made.at)
     ELSE [answer EXCEPT !.response.delay = first, !.response.bytes = Piece(cuts[1]), !.response.rest = [parts |-> rest, end |-> [at |-> made.at - first, kind |-> "close"], gone |-> <<>>]]
\* An answer with the changes that a query's pipes make.
ServerPiped(request, q, given) ==
  LET pipes == ServerPipes(ServerFirst(q, N("pipe"), <<>>), 1, <<>>, <<<<>>>>, <<>>)
      Step(answer, pipe) ==
        LET name == pipe[1]
            args == pipe[2]
            \* A client takes the spaces and tabs around a header's value away.
            value == LET ends == {k \in DOMAIN args[2] : args[2][k] \notin {9, 32}} IN IF ends = {} THEN <<>> ELSE SubSeq(args[2], CHOOSE k \in ends : \A j \in ends : k <= j, CHOOSE k \in ends : \A j \in ends : k >= j)
        IN CASE name = N("header") -> [answer EXCEPT !.response.list = IF Len(args) = 3 THEN Append(@, <<args[1], value>>) ELSE FetchPut(@, args[1], value)]
             [] name = N("status") -> [answer EXCEPT !.response.status = ServerNumber(args[1])]
             [] name = N("trickle") -> ServerTrickled(answer, WebSplitOn(args[1], 58))
             [] name = N("sub") ->
                  LET bytes == ServerSub(request, q, answer.response.bytes, args[1] # N("none"))
                  IN [answer EXCEPT !.response.bytes = bytes, !.response.list = IF FetchHas(@, N("content-length")) THEN FetchPut(@, N("Content-Length"), IntUnits(Len(bytes))) ELSE @]
             [] name = N("gzip") ->
                  LET packed == PackAll("gzip", answer.response.bytes) IN [answer EXCEPT !.response.bytes = packed, !.response.list = FetchPut(FetchPut(@, N("Content-Encoding"), N("gzip")), N("Content-Length"), IntUnits(Len(packed)))]
             [] name = N("slice") -> ServerSlice(answer, args[1], IF Len(args) = 1 THEN N("null") ELSE args[2])
             [] OTHER -> Assert(FALSE, "tla-ts can't run a pipe of the web platform tests' server")
  IN WebFold(Step, given, pipes)
ServerFile(request, store, q) ==
  LET file == WebResource(ServerOrigin \o WebWritePath(request.url))
      path == WebWritePath(request.url)
      isSub == FetchFind(path, N(".sub."), 1) # 0
      given == WebAnswerFile(file)
      shown == IF isSub THEN [given EXCEPT !.bytes = ServerSub(request, q, @, ServerIsMarkup(path))] ELSE given
      subbed == [shown EXCEPT !.list = [i \in DOMAIN @ |-> <<@[i][1], ServerSub(request, q, @[i][2], FALSE)>>]]
      sized == IF file.type = <<>> THEN subbed ELSE [subbed EXCEPT !.list = Append(@, <<N("Content-Length"), IntUnits(Len(shown.bytes))>>)]
  IN IF (IF file = Absent THEN TRUE ELSE file.text = Absent /\ file.bytes = Absent) THEN [response |-> Absent, store |-> store]
     ELSE IF request.method \notin {N("GET"), N("HEAD")} THEN ServerReply(store, 404, <<<<N("Content-Type"), N("application/json")>>>>, N("{\"error\": {\"code\": 404, \"message\": \"\"}}")) ELSE ServerPiped(request, q, [response |-> sized, store |-> store])
\* The objects of a JSON list, or the one object that the text is.
ServerObjects(units) == ServerObjectsFrom(units, WebFirstOf(units, {34, 123, 125}, 1), 0, 0, <<>>)
\* The end of a string of JSON, whose text starts at a place.
ServerStringEnd(units, i) == LET at == WebFirstOf(units, {34, 92}, i) IN IF at > Len(units) THEN at ELSE IF units[at] = 92 THEN ServerStringEnd(units, at + 2) ELSE at
ServerObjectsFrom(units, i, depth, start, found) ==
  LET Next(at) == WebFirstOf(units, {34, 123, 125}, at) IN
  CASE i > Len(units) -> found
    [] units[i] = 34 -> ServerObjectsFrom(units, Next(ServerStringEnd(units, i + 1) + 1), depth, start, found)
    [] units[i] = 123 -> ServerObjectsFrom(units, Next(i + 1), depth + 1, IF depth = 0 THEN i ELSE start, found)
    [] OTHER -> ServerObjectsFrom(units, Next(i + 1), depth - 1, start, IF depth = 1 THEN Append(found, SubSeq(units, start, i)) ELSE found)
\* /reporting/resources/report.py. A request for reports waits only for as long as it may, though none can come meanwhile.
ServerReport(request, store, q) ==
  LET Given(name, default) == ServerFirst(q, name, default)
      id == Given(N("reportID"), Given(N("endpoint"), <<>>))
      Key(name) == <<name, id>>
      op == Given(N("op"), <<>>)
      kept == ServerFirst(store, Key("reports"), <<>>)
      count == ServerFirst(store, Key("count"), 0)
      cookies == ServerFirst(store, Key("cookies"), Absent)
      cookie == ServerHeader(request, N("cookie"), Absent)
      referrer == ServerHeader(request, N("referer"), Absent)
      metadata == N(",\"metadata\":{\"content_type\":\"") \o ServerHeader(request, N("content-type"), <<>>) \o N("\",\"referer\":") \o (IF referrer = Absent THEN N("null") ELSE QuoteJSONString(referrer)) \o N("}}")
      sent == ServerObjects(request.body)
      added == [i \in DOMAIN sent |-> SubSeq(sent[i], 1, Len(sent[i]) - 1) \o metadata]
      pairs == IF cookie = Absent THEN <<>> ELSE WebSplitOn(cookie, 59)
      Pair(text) == LET at == WebFirstOf(text, {61}, 1) IN QuoteJSONString(MimeTrim(SubSeq(text, 1, at - 1))) \o <<58>> \o QuoteJSONString(N("['") \o WebFrom(text, at + 1) \o N("']"))
      told == IF cookie = Absent THEN store ELSE Append(ServerDrop(store, Key("cookies")), <<Key("cookies"), <<123>> \o JoinUnits([i \in DOMAIN pairs |-> Pair(pairs[i])], <<44>>) \o <<125>>>>)
      isRejecting == FetchFind(ServerHeader(request, N("origin"), <<>>), N("www2"), 1) # 0
      isEnough == kept # <<>> /\ Len(kept) >= ServerNumber(Given(N("min_count"), <<49>>))
      wait == ServerMs(Given(N("timeout"), N("0.5")))
      Json(state, isThere, text) == LET answer == ServerReply(state, 200, <<<<N("Content-Type"), N("application/json")>>>>, text) IN IF request.waited >= 500 /\ (isThere \/ request.waited >= wait) THEN answer ELSE [store |-> store, response |-> [isHeld |-> TRUE] @@ answer.response]
      Without(name) == IF Given(N("retain"), Absent) # Absent THEN store ELSE ServerDrop(store, Key(name))
  IN CASE request.method = N("OPTIONS") -> IF isRejecting THEN ServerReply(store, 400, <<>>, N("CORS preflight rejected for www2"))
                                           ELSE ServerReply(store, 200, ServerPlain \o <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Methods"), N("post")>>, <<N("Access-Control-Allow-Headers"), N("Content-Type")>>>>, N("CORS allowed"))
       [] request.method = N("GET") /\ op \in {<<>>, N("retrieve_report")} -> IF isEnough THEN Json(Without("reports"), TRUE, <<91>> \o JoinUnits(kept, <<44>>) \o <<93>>) ELSE Json(store, FALSE, N("[]"))
       [] request.method = N("GET") /\ op = N("retrieve_cookies") -> Json(ServerDrop(store, Key("cookies")), cookies # Absent, N("{ \"reportCookies\" : ") \o (IF cookies = Absent THEN N("\"None\"") ELSE cookies) \o <<125>>)
       [] request.method = N("GET") -> Json(ServerDrop(store, Key("count")), count # 0, N("{ \"report_count\": ") \o IntUnits(count) \o <<125>>)
       [] OTHER -> ServerReply(Append(Append(ServerDrop(ServerDrop(told, Key("reports")), Key("count")), <<Key("reports"), kept \o added>>), <<Key("count"), count + 1>>), 200,
                               ServerPlain \o ServerIf(~isRejecting, N("Access-Control-Allow-Origin"), <<42>>), N("Recorded report ") \o request.body)
\* A handler that keeps some text for a token, and gives it back once: beacon's .py files.
ServerStash(request, store, q, text) ==
  LET id == ServerFirst(q, N("id"), <<>>)
      header == ServerFirst(q, N("header"), Absent)
      kept == ServerFirst(store, id, Absent)
      isPut == ServerFirst(q, N("cmd"), <<>>) \in {N("put"), N("store")}
      list == ServerPlain \o ServerIf(header # Absent /\ kept # Absent, N("x-request-") \o (IF header = Absent THEN <<>> ELSE header), IF kept = Absent THEN <<>> ELSE kept)
  IN IF isPut THEN ServerReply(Append(ServerDrop(store, id), <<id, text>>), 200, ServerPlain, <<>>)
     ELSE ServerReply(ServerDrop(store, id), 200, list, IF header # Absent \/ kept = Absent THEN <<>> ELSE kept)
ServerBeacon(request, store, q) ==
  LET id == ServerFirst(q, N("id"), <<>>)
      Given(name) == ServerFirst(q, name, Absent)
      type == ServerHeader(request, N("content-type"), N("(missing)"))
      isForm == FetchFind(type, N("form-data"), 1) # 0
      named == FetchFind(request.body, N("name=\"payload\""), 1)
      from == FetchFind(request.body, <<13, 10, 13, 10>>, named) + 4
      payload == IF ~isForm THEN request.body ELSE IF named = 0 THEN <<>> ELSE SubSeq(request.body, from, FetchFind(request.body, <<13, 10, 45, 45>>, from) - 1)
      parts == SelectSeq(WebSplitOn(payload, 58), LAMBDA x : x # <<>>)
      isRight == Len(parts) < 2 \/ (IF Len(parts) < 2 THEN TRUE ELSE ServerNumber(parts[1]) = Len(payload) /\ \A i \in (Len(parts[1]) + 2)..Len(payload) : payload[i] = 42)
      list == ServerIf(Given(N("origin")) # Absent, N("Access-Control-Allow-Origin"), Given(N("origin"))) \o ServerIf(Given(N("credentials")) # Absent, N("Access-Control-Allow-Credentials"), Given(N("credentials")))
      Kept(error) == Append(ServerDrop(store, id), <<id, N("[{\"error\": ") \o error \o N(", \"type\": \"") \o type \o N("\"}]")>>)
      isExpected == Given(N("preflightExpected")) # Absent
  IN CASE Given(N("cmd")) = N("stat") -> ServerReply(ServerDrop(store, id), 200, list \o ServerPlain, ServerFirst(store, id, N("[]")))
       [] request.method = N("POST") -> ServerReply(Kept(IF isRight THEN N("null") ELSE N("\"unexpected payload\"")), 200, list, <<>>)
       [] request.method = N("OPTIONS") /\ ~isExpected -> ServerReply(Kept(N("\"Preflight not expected.\"")), 200, list, <<>>)
       [] OTHER -> ServerReply(store, 200, list \o <<<<N("Access-Control-Allow-Headers"), N("content-type")>>, <<N("Access-Control-Allow-Methods"), N("POST")>>>>, <<>>)
\* The address space of a port, 1 for loopback, 2 for local and 3 for public.
PageAddressSpace(url) == IF WebUrlPart(url.port) \in {N("8002"), N("8445")} THEN 2 ELSE IF WebUrlPart(url.port) \in {N("8003"), N("8446")} THEN 3 ELSE 1
\* A header's value without the spaces and tabs around it, which its receiver drops (RFC 9110 §5.5).
ServerTrimmed(units) ==
  LET used == SelectSeq([i \in DOMAIN units |-> i], LAMBDA i : units[i] \notin {9, 32}) IN IF used = <<>> THEN <<>> ELSE SubSeq(units, used[1], used[Len(used)])
\* A WebSocket's frame is answered with a list of frames.
PageAnswer(request, store) == LET received == ServerReceived(request, store) IN IF "frame" \in DOMAIN request THEN received ELSE ServerSent(request, received)
ServerSent(request, received) ==
  LET trimmed == IF received.response = Absent THEN received ELSE [received EXCEPT !.response.list = [i \in DOMAIN @ |-> <<@[i][1], ServerTrimmed(@[i][2])>>]]
      \* HTTP/2 has no reason phrase (RFC 9113 §8.3.2).
      isSecond == trimmed.response # Absent /\ request.url.port = N("9000")
  IN IF isSecond THEN [trimmed EXCEPT !.response.text = <<>>] ELSE trimmed
ServerReceived(request, store) ==
  LET answer == ServerAnswer(request, store)
      isPiped == request.url.query # Empty /\ answer.response # Absent /\ FetchFind(WebWritePath(request.url), N(".py"), 1) # 0
      piped == IF ~isPiped THEN answer ELSE ServerPiped(request, ServerQuery(request), answer)
      \* A line feed in a header's value ends its line, and a client skips a line without a colon.
      Lines(header) ==
        LET lines == WebSplitOn(header[2], 10)
            rest == SelectSeq(Tail(lines), LAMBDA line : WebHasUnits(line, <<58>>))
        IN <<<<header[1], lines[1]>>>> \o [i \in DOMAIN rest |-> LET at == WebFirstOf(rest[i], {58}, 1) IN <<SubSeq(rest[i], 1, at - 1), WebStrip(SubSeq(rest[i], at + 1, Len(rest[i])))>>]
      isBroken == "frame" \notin DOMAIN request /\ piped.response # Absent /\ \E header \in Range(piped.response.list) : 10 \in Range(header[2])
  IN IF isBroken THEN [piped EXCEPT !.response.list = ConcatMap(@, Lines)] ELSE piped
ServerAnswer(request, store) ==
  LET path == WebWritePath(request.url)
      q == ServerQuery(request)
      Is(end) == Len(path) >= Len(end) /\ SubSeq(path, Len(path) - Len(end) + 1, Len(path)) = end
      api == N("/fetch/api/resources/")
      IsApi(name) == path = api \o name
      IsXhr(name) == path = N("/xhr/resources/") \o name
      open == <<<<N("Content-Type"), N("text/html")>>>>
      token == ServerFirst(q, N("token"), <<>>)
      fetched == ServerFetches(request, store, q, path)
      \* The ports 8000 to 8003 speak no TLS, and 8443 to 8446 nothing else.
      isDeaf == request.url.port \in (IF request.url.scheme \in {N("https"), N("wss")} THEN {N("8000"), N("8001"), N("8002"), N("8003")} ELSE {N("8443"), N("8444"), N("8445"), N("8446")})
  IN CASE ServerNamed(WebUrlPart(request.url.host)) \notin ServerNames \/ isDeaf -> ServerReply(store, 0, <<>>, <<>>)
       [] "frame" \in DOMAIN request -> ServerFrame(request, store, q)
       [] request.url.port \in {N("8666"), N("8667"), N("8668")} \/ (request.url.port = N("9000") /\ FetchHas(request.list, N("upgrade"))) -> ServerSocket(request, store, q)
       [] FetchStarts(path, N("/eventsource/resources/")) /\ (Is(N(".py")) \/ Is(N(".event_stream"))) -> ServerSource(request, store, q, WebFrom(path, 24))
       [] path = N("/.well-known/web-identity") -> ServerFedSite(request, store)
       [] Is(N(".asis")) /\ WebResource(ServerOrigin \o path) # Absent -> ServerRaw(store, WebResource(ServerOrigin \o path).bytes)
       [] ~Is(N(".py")) -> ServerFile(request, store, q)
       [] FetchStarts(path, N("/storage-access-api/resources/")) -> ServerAccessPages(request, store, q, WebFrom(path, 31))
       [] FetchStarts(path, N("/fedcm/support/")) -> ServerProviders(request, store, q, WebFrom(path, 16))
       [] FetchFind(path, N("/html/cross-origin-embedder-policy/"), 1) \in {1, 2} \/ FetchStarts(path, N("/html/cross-origin-opener-policy/")) \/ FetchStarts(path, N("/measure-memory/")) -> ServerIsolated(request, store, q, path)
       [] FetchStarts(path, N("/preload/resources/")) -> ServerPreloads(request, store, q, path)
       [] path = N("/fetch/local-network-access/resources/target.py") -> ServerLocalTarget(request, store, q, path)
       [] path = N("/html/semantics/document-metadata/the-link-element/resources/css.py") -> ServerSheetTyped(store, q)
       [] path \in {N("/html/semantics/document-metadata/the-link-element/stylesheet.py"), N("/css/css-scroll-snap/scroll-initial-target/stash.py")} -> ServerSheetCount(request, store, q, path)
       [] FetchStarts(path, N("/workers/")) -> ServerWorkers(request, store, q)
       [] path = N("/url/resources/percent-encoding.py") -> ServerReferences(store, q)
       [] FetchStarts(path, N("/clear-site-data/support/")) -> ServerClearing(request, store, q, WebFrom(path, 26))
       [] FetchStarts(path, N("/service-workers/")) -> ServerServices(request, store, q)
       [] IsApi(N("redirect.py")) \/ IsApi(N("redirect.h2.py")) -> ServerRedirect(request, store, q)
       [] path = N("/cookiestore/resources/cookie_helper.py") -> ServerCookieHelper(request, store, q)
       [] path = N("/wasm/webapi/status.py") -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("200"))), <<<<N("Content-Type"), N("application/wasm")>>>>, <<0, 97, 115, 109, 1, 0, 0, 0>>)
       [] path = N("/wasm/webapi/webapi/status.py") -> ServerReply(store, 404, open, <<>>)
       [] path = N("/reporting/resources/report.py") -> ServerReport(request, store, q)
       [] path = N("/beacon/resources/beacon.py") -> ServerBeacon(request, store, q)
       [] FetchStarts(path, N("/connection-allowlist/tentative/resources/")) -> ServerAllowlists(request, store, q, WebFrom(path, 43))
       [] path = N("/scroll-to-text-fragment/stash.py") ->
            LET key == ServerFirst(q, N("key"), <<>>) IN
            IF request.method = N("POST") THEN ServerReply(Append(ServerDrop(store, key), <<key, request.body>>), 200, <<>>, N("ok")) ELSE ServerReply(ServerDrop(store, key), 200, <<>>, ServerFirst(store, key, <<>>))
       [] path = N("/beacon/resources/content-type-and-body.py") -> ServerStash(request, store, q, ServerHeader(request, N("content-type"), <<>>) \o N(": ") \o request.body)
       [] path = N("/beacon/resources/inspect-header.py") -> ServerStash(request, store, q, ServerHeader(request, WebLower(ServerFirst(q, N("header"), <<>>)), <<>>))
       [] path = N("/beacon/resources/url-echo.py") -> ServerStash(request, store, q, request.url.query)
       [] IsApi(N("preflight.py")) -> ServerPreflight(request, store, q)
       [] IsApi(N("inspect-headers.py")) -> ServerInspect(request, store, q)
       [] IsApi(N("method.py")) -> ServerMethod(request, store, q)
       [] IsApi(N("status.py")) \/ IsXhr(N("status.py")) -> ServerStatus(request, store, q)
       [] IsApi(N("dump-authorization-header.py")) -> ServerAuthorization(request, store, q)
       [] IsApi(N("authentication.py")) -> ServerLogin(request, store, q)
       [] IsApi(N("trickle.py")) -> ServerTrickle(request, store, q)
       [] IsApi(N("infinite-slow-response.py")) -> ServerSlow(store, q)
       [] FetchStarts(path, N("/fetch/http-cache/resources/")) \/ FetchStarts(path, N("/fetch/stale-while-revalidate/resources/")) -> ServerCaches(request, store, q, path)
       [] fetched.response # Absent -> fetched
       [] IsApi(N("cache.py")) -> ServerCache(request, store)
       [] path = N("/fetch/api/request/resources/cache.py") -> ServerCacheState(request, store, q)
       [] IsApi(N("huge-response.py")) -> ServerParts(ServerTell(store, 200, ServerPlain \o <<<<N("Content-Length"), N("8589934592")>>>>, Repeat(0, 1024)), <<>>, 1, "never")
       [] IsApi(N("script-with-header.py")) ->
            ServerReply(store, 200, <<<<N("Content-Type"), ServerFirst(q, N("mime"), <<>>)>>>>, IF ServerFirst(q, N("content"), <<>>) = N("empty") THEN <<>> ELSE N("console.log('Script loaded')"))
       [] IsApi(N("stashed-chunk.py")) ->
            ServerParts(ServerTell(store, 200, ServerFresh \o <<<<N("Content-Type"), N("application/octet-stream")>>>>, Repeat(65, 4096)), <<Repeat(66, 4096), Repeat(67, 4096)>>, 100, "never")
       [] IsApi(N("bad-chunk-encoding.py")) ->
            LET ms == ServerNumber(ServerFirst(q, N("ms"), N("1000"))) IN
            ServerWait(ServerParts(ServerTell(store, 200, <<<<N("Transfer-Encoding"), N("chunked")>>>>, <<>>), [i \in 1..ServerNumber(ServerFirst(q, N("count"), N("50"))) |-> N("TEST_CHUNK")], ms, "error"), ms)
       [] IsApi(N("clean-stash.py")) -> ServerReply(ServerDrop(store, token), 200, open, IF ServerFirst(store, token, Absent) = Absent THEN N("0") ELSE N("1"))
       [] IsApi(N("stash-take.py")) -> ServerTake(request, store, q)
       [] IsApi(N("stash-put.py")) -> ServerPut(request, store, q)
       [] IsApi(N("redirect-empty-location.py")) -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("302"))), <<<<N("Location"), <<>>>>>>, <<>>)
       [] IsApi(N("echo-content.py")) \/ IsApi(N("echo-content.h2.py")) ->
            ServerReply(store, 200, <<<<N("X-Request-Method"), request.method>>, <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>,
                                      <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>>> \o ServerPlain, request.body)
       [] path = N("/common/redirect.py") -> ServerCommonRedirect(request, store, q)
       [] path = N("/common/CustomCorsResponse.py") -> ServerCustomShared(store, q)
       [] FetchStarts(path, N("/resource-timing/resources/")) \/ FetchStarts(path, N("/navigation-timing/resources/")) -> ServerTimings(request, store, q, WebFrom(path, WebFirstOf(path, {47}, 21) + 1))
       [] IsXhr(N("redirect.py")) -> ServerXhrRedirect(request, store, q)
       [] IsXhr(N("content.py")) -> ServerContent(request, store, q)
       [] IsXhr(N("inspect-headers.py")) -> ServerFilter(request, store, q)
       [] IsXhr(N("delay.py")) -> ServerWait(ServerReply(store, 200, <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Methods"), N("YO")>>>> \o ServerPlain, N("TEST_DELAY")), ServerNumber(ServerFirst(q, N("ms"), N("500"))))
       [] IsXhr(N("echo-method.py")) -> ServerReply(store, 200, ServerPlain, request.method)
       [] IsXhr(N("echo-headers.py")) -> ServerReply(store, 200, ServerPlain, ConcatMap(request.list, LAMBDA x : x[1] \o N(": ") \o x[2] \o <<13, 10>>))
       [] IsXhr(N("echo-content-type.py")) -> ServerReply(store, 200, ServerPlain, ServerHeader(request, N("content-type"), <<>>))
       [] IsXhr(N("form.py")) ->
            LET posted == ServerPosted(request)
                form == [i \in DOMAIN posted |-> <<posted[i].name, posted[i].bytes>>]
            IN ServerReply(store, 200, open, N("id:") \o ServerFirst(form, N("id"), <<>>) \o N(";value:") \o ServerFirst(form, N("value"), <<>>) \o <<59>>)
       [] IsXhr(N("headers.py")) ->
            ServerReply(store, 200, ServerPlain \o <<<<N("X-Custom-Header"), N("test")>>, <<N("Set-Cookie"), N("test")>>, <<N("Set-Cookie2"), N("test")>>, <<N("X-Custom-Header-Empty"), <<>>>>,
                                                     <<N("X-Custom-Header-Comma"), N("1")>>, <<N("X-Custom-Header-Comma"), N("2")>>, <<N("X-Custom-Header-Bytes"), <<226, 128, 166>>>>>>, N("TEST"))
       [] IsXhr(N("parse-headers.py")) -> LET value == ServerFirst(q, N("my-custom-header"), Absent) IN ServerReply(store, 200, open \o ServerIf(value # Absent, N("My-Custom-Header"), value), <<>>)
       [] Is(N("/auth.py")) \/ IsXhr(N("authentication.py")) -> ServerXhrLogin(request, store)
       [] FetchStarts(path, N("/xhr/resources/")) -> ServerXhr(request, store, q, SubSeq(path, 16, Len(path)))
       [] OTHER ->
            LET cookied == IF FetchStarts(path, N("/cookies/resources/")) THEN ServerCookiePages(request, store, q, WebFrom(path, 20)) ELSE [response |-> Absent, store |-> store]
                headed == ServerToldHeaders(request, store, q, path)
            IN IF cookied.response # Absent THEN cookied ELSE IF headed.response # Absent THEN headed ELSE ServerCookieOthers(request, store, q, path)
