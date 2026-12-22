\* The handlers of the web platform tests' server (their .py files) that a page's requests reach. The store maps a
\* handler's token to what it keeps, as a list of <<token, value>>.
ServerNames == {N("web-platform.test"), N("www.web-platform.test"), N("www1.web-platform.test"), N("www2.web-platform.test"), N("not-web-platform.test"), N("www1.not-web-platform.test")}
ServerFirst(pairs, name, default) == LET found == SelectSeq(pairs, LAMBDA x : x[1] = name) IN IF found = <<>> THEN default ELSE found[1][2]
ServerQuery(request) == IF request.url.query = Empty THEN <<>> ELSE WebParseForm(request.url.query)
ServerHeader(request, name, default) == LET found == FetchGet(request.list, name) IN IF found = Absent THEN default ELSE found
ServerNumber(units) == NumToInt(StrToNum(units))
ServerDrop(store, token) == SelectSeq(store, LAMBDA x : x[1] # token)
ServerReply(store, status, list, bytes) ==
  [response |-> [status |-> status, text |-> Absent, bytes |-> bytes, delay |-> 0, list |-> IF FetchHas(list, N("content-length")) THEN list ELSE Append(list, <<N("Content-Length"), IntUnits(Len(bytes))>>)], store |-> store]
ServerSay(answer, text) == [answer EXCEPT !.response.text = text]
ServerWait(answer, ms) == [answer EXCEPT !.response.delay = ms]
ServerPlain == <<<<N("Content-Type"), N("text/plain")>>>>
ServerShared(request) ==
  LET origin == ServerHeader(request, N("origin"), Absent) IN
  IF origin = Absent THEN <<<<N("Access-Control-Allow-Origin"), <<42>>>>>> ELSE <<<<N("Access-Control-Allow-Origin"), origin>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>>
ServerIf(isGiven, name, value) == IF isGiven THEN <<<<name, value>>>> ELSE <<>>
ServerRedirect(request, store, q) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      token == Given(N("token"))
      known == ServerFirst(store, token, [count |-> 0, preflight |-> N("0")])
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
      known == ServerFirst(store, token, [names |-> <<>>, preflight |-> N("0"), referrer |-> <<>>, agent |-> <<>>, count |-> 0, isFailing |-> FALSE])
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
  LET count == ServerNumber(ServerFirst(q, N("count"), N("50"))) IN
  ServerWait(ServerReply(store, 200, IF ServerFirst(q, N("notype"), Absent) = Absent THEN ServerPlain ELSE <<>>, ConcatMap([i \in 1..count |-> i], LAMBDA i : N("TEST_TRICKLE\n"))), ServerNumber(ServerFirst(q, N("ms"), N("500"))))
\* A file of the suite, with the changes that the query's pipe makes (header and status).
ServerFile(request, store, q) ==
  LET file == WebResource(N("http://web-platform.test:8000") \o WebWritePath(request.url))
      pipes == WebSplitOn(ServerFirst(q, N("pipe"), <<>>), 124)
      Step(answer, pipe) ==
        LET open == WebFirstOf(pipe, {40}, 1)
            name == SubSeq(pipe, 1, open - 1)
            args == WebSplitOn(SubSeq(pipe, open + 1, Len(pipe) - 1), 44)
        IN CASE pipe = <<>> -> answer
             [] name = N("header") -> [answer EXCEPT !.response.list = IF Len(args) = 3 THEN Append(@, <<args[1], args[2]>>) ELSE FetchPut(@, args[1], JoinUnits(SubSeq(args, 2, Len(args)), <<44>>))]
             [] name = N("status") -> [answer EXCEPT !.response.status = ServerNumber(args[1])]
             [] name = N("trickle") /\ args[1] # <<>> /\ args[1][1] = 100 -> ServerWait(answer, ServerNumber(SubSeq(args[1], 2, Len(args[1]))) * 1000)
             [] name = N("sub") -> answer
             [] OTHER -> Assert(FALSE, "tla-ts can't run a pipe of the web platform tests' server")
      IsShown == IF file = Absent THEN FALSE ELSE file.text # Absent
  IN IF ~IsShown THEN [response |-> Absent, store |-> store]
     ELSE WebFold(Step, ServerReply(store, file.status, <<<<N("Content-Type"), file.type>>>> \o file.list, WebUtf8Encode(file.text)), pipes)
PageAnswer(request, store) ==
  LET path == WebWritePath(request.url)
      q == ServerQuery(request)
      Is(end) == Len(path) >= Len(end) /\ SubSeq(path, Len(path) - Len(end) + 1, Len(path)) = end
      api == N("/fetch/api/resources/")
      IsApi(name) == path = api \o name
      IsXhr(name) == path = N("/xhr/resources/") \o name
      open == <<<<N("Content-Type"), N("text/html")>>>>
      token == ServerFirst(q, N("token"), <<>>)
  IN CASE WebUrlPart(request.url.host) \notin ServerNames -> ServerReply(store, 0, <<>>, <<>>)
       [] ~Is(N(".py")) -> ServerFile(request, store, q)
       [] IsApi(N("redirect.py")) \/ IsApi(N("redirect.h2.py")) -> ServerRedirect(request, store, q)
       [] IsApi(N("preflight.py")) -> ServerPreflight(request, store, q)
       [] IsApi(N("inspect-headers.py")) -> ServerInspect(request, store, q)
       [] IsApi(N("method.py")) -> ServerMethod(request, store, q)
       [] IsApi(N("status.py")) \/ IsXhr(N("status.py")) -> ServerStatus(request, store, q)
       [] IsApi(N("dump-authorization-header.py")) -> ServerAuthorization(request, store, q)
       [] IsApi(N("authentication.py")) -> ServerLogin(request, store, q)
       [] IsApi(N("trickle.py")) -> ServerTrickle(request, store, q)
       [] IsApi(N("clean-stash.py")) -> ServerReply(ServerDrop(store, token), 200, open, IF ServerFirst(store, token, Absent) = Absent THEN N("0") ELSE N("1"))
       [] IsApi(N("stash-take.py")) -> ServerTake(request, store, q)
       [] IsApi(N("stash-put.py")) -> ServerPut(request, store, q)
       [] IsApi(N("redirect-empty-location.py")) -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("302"))), <<<<N("Location"), <<>>>>>>, <<>>)
       [] IsApi(N("echo-content.py")) \/ IsApi(N("echo-content.h2.py")) ->
            ServerReply(store, 200, <<<<N("X-Request-Method"), request.method>>, <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>,
                                      <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>>> \o ServerPlain, request.body)
       [] path = N("/common/redirect.py") -> ServerCommonRedirect(request, store, q)
       [] IsXhr(N("redirect.py")) -> ServerXhrRedirect(request, store, q)
       [] IsXhr(N("content.py")) -> ServerContent(request, store, q)
       [] IsXhr(N("inspect-headers.py")) -> ServerFilter(request, store, q)
       [] IsXhr(N("delay.py")) -> ServerWait(ServerReply(store, 200, <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Methods"), N("YO")>>>> \o ServerPlain, N("TEST_DELAY")), ServerNumber(ServerFirst(q, N("ms"), N("500"))))
       [] IsXhr(N("echo-method.py")) -> ServerReply(store, 200, ServerPlain, request.method)
       [] IsXhr(N("echo-headers.py")) -> ServerReply(store, 200, ServerPlain, ConcatMap(request.list, LAMBDA x : x[1] \o N(": ") \o x[2] \o <<13, 10>>))
       [] IsXhr(N("echo-content-type.py")) -> ServerReply(store, 200, ServerPlain, ServerHeader(request, N("content-type"), <<>>))
       [] IsXhr(N("form.py")) ->
            LET form == WebParseForm(request.body) IN ServerReply(store, 200, open, N("id:") \o ServerFirst(form, N("id"), <<>>) \o N(";value:") \o ServerFirst(form, N("value"), <<>>) \o <<59>>)
       [] IsXhr(N("headers.py")) ->
            ServerReply(store, 200, ServerPlain \o <<<<N("X-Custom-Header"), N("test")>>, <<N("Set-Cookie"), N("test")>>, <<N("Set-Cookie2"), N("test")>>, <<N("X-Custom-Header-Empty"), <<>>>>,
                                                     <<N("X-Custom-Header-Comma"), N("1")>>, <<N("X-Custom-Header-Comma"), N("2")>>, <<N("X-Custom-Header-Bytes"), <<226, 128, 166>>>>>>, N("TEST"))
       [] IsXhr(N("parse-headers.py")) -> LET value == ServerFirst(q, N("my-custom-header"), Absent) IN ServerReply(store, 200, open \o ServerIf(value # Absent, N("My-Custom-Header"), value), <<>>)
       [] Is(N("/auth.py")) \/ IsXhr(N("authentication.py")) -> ServerXhrLogin(request, store)
       [] OTHER -> [response |-> Absent, store |-> store]
