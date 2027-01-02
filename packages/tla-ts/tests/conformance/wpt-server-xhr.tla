\* The handlers of the XMLHttpRequest tests, in xhr/resources, except those that other tests share.
ServerTell(store, status, list, bytes) == [response |-> [status |-> status, text |-> Absent, bytes |-> bytes, delay |-> 0, rest |-> Absent, list |-> list], store |-> store]
ServerAllow(request) == LET origin == ServerHeader(request, N("origin"), Absent) IN ServerIf(origin # Absent, N("Access-Control-Allow-Origin"), origin)
ServerStar == <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
ServerOpen(request) == ServerAllow(request) \o <<<<N("Access-Control-Allow-Credentials"), N("true")>>>>
ServerFresh == <<<<N("Cache-Control"), N("no-store")>>>>
ServerMethods(value) == <<<<N("Access-Control-Allow-Methods"), value>>>>
ServerHeaders(value) == <<<<N("Access-Control-Allow-Headers"), value>>>>
ServerAge(value) == <<<<N("Access-Control-Max-Age"), value>>>>
ServerTyped(type, bytes, store) == ServerReply(store, 200, <<<<N("Content-Type"), type>>>>, bytes)
\* The request's cookies, a list of <<name, value>>.
ServerCookies(request) ==
  LET sent == ServerHeader(request, N("cookie"), <<>>)
      parts == IF sent = <<>> THEN <<>> ELSE WebSplitOn(sent, 59)
      Pair(part) == LET text == MimeTrim(part)
                        at == WebFirstOf(text, {61}, 1)
                    IN <<SubSeq(text, 1, at - 1), SubSeq(text, at + 1, Len(text))>>
  IN [i \in DOMAIN parts |-> Pair(parts[i])]
ServerMark(store, token, state) == Append(ServerDrop(store, token), <<token, state>>)
ServerDenied(request, store, q) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      state == ServerFirst(store, token, N("Uninitialized"))
      command == ServerFirst(q, N("command"), <<>>)
      isGet == request.method = N("GET")
      list == ServerFresh \o ServerAllow(request) \o ServerAge(N("1"))
      gone == ServerDrop(store, token)
      Fail(text, to) == ServerReply(to, 400, list, N("FAIL: ") \o text)
  IN CASE command = N("reset") -> IF isGet THEN ServerReply(gone, 200, list, N("Server state reset")) ELSE Fail(N("Invalid Method."), gone)
       [] state = N("Uninitialized") ->
            IF request.method = N("OPTIONS") THEN ServerReply(ServerMark(store, token, N("Denied")), 200, list, N("This request should not be displayed.")) ELSE Fail(state, gone)
       [] state = N("Denied") ->
            IF isGet /\ command = N("complete") THEN ServerReply(gone, 200, list, N("Request successfully blocked.")) ELSE Fail(N("The request was not denied."), ServerMark(store, token, N("Deny Ignored")))
       [] OTHER -> Fail(state, gone)
\* The three handlers that count a preflight, by their name's end: "", "-invalidation" or "-timeout".
ServerCounted(request, store, q, kind) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      state == ServerFirst(store, token, N("Uninitialized"))
      isOptions == request.method = N("OPTIONS")
      isPut == request.method = N("PUT")
      methods == ServerMethods(IF kind = "invalidation" /\ state = N("FirstPUTSent") THEN N("PUT, XMETHOD") ELSE N("PUT"))
      headers == IF kind = "timeout" \/ (kind = "invalidation" /\ state = N("FirstPUTSent")) THEN ServerHeaders(N("x-test")) ELSE <<>>
      gone == ServerDrop(store, token)
      Say(text) == ServerReply(gone, 200, ServerOpen(request), text)
      Fail(text) == ServerReply(gone, IF kind = "cache" THEN 400 ELSE 200, ServerOpen(request), N("FAIL ") \o request.method \o N(": ") \o text)
      Ask(next, more) == ServerReply(ServerMark(store, token, next), 200, ServerOpen(request) \o methods \o headers \o more, <<>>)
  IN CASE state = N("Uninitialized") /\ isOptions -> Ask(N("OPTIONSSent"), ServerAge(IF kind = "timeout" THEN N("1") ELSE N("10")))
       [] state = N("OPTIONSSent") /\ isPut -> ServerReply(ServerMark(store, token, N("FirstPUTSent")), 200, ServerOpen(request), N("PASS: First PUT request."))
       [] state = N("FirstPUTSent") /\ isOptions -> Ask(IF kind = "cache" THEN N("FAILSecondOPTIONSSent") ELSE N("SecondOPTIONSSent"), <<>>)
       [] state = N("FirstPUTSent") /\ isPut -> IF kind = "cache" THEN Say(N("PASS: Second PUT request. Preflight worked.")) ELSE Fail(N("Second PUT request sent without preflight"))
       [] state = N("SecondOPTIONSSent") /\ (isPut \/ (kind = "invalidation" /\ request.method = N("XMETHOD"))) -> Say(N("PASS: Second OPTIONS request was sent."))
       [] state = N("FAILSecondOPTIONSSent") /\ isPut -> Fail(N("Second OPTIONS request was sent. Preflight failed."))
       [] OTHER -> Fail(state)
ServerRedirectForever(request, store, q) ==
  LET is301 == ServerFirst(q, N("type"), <<>>) = N("301")
      isMixed == ServerFirst(q, N("mix"), <<>>) = N("1")
      page == IF ServerFirst(q, N("page"), <<>>) = N("alternate") THEN N("default") ELSE N("alternate")
      to == request.url.scheme \o N("://") \o request.url.host \o (IF request.url.port = Empty THEN <<>> ELSE <<58>> \o request.url.port) \o WebWritePath(request.url)
            \o N("?page=") \o page \o N("&type=") \o (IF is301 # isMixed THEN N("301") ELSE N("302")) \o N("&mix=") \o (IF isMixed THEN N("1") ELSE N("0"))
  IN ServerReply(store, 301, <<<<N("Cache-Control"), N("no-cache")>>, <<N("Pragma"), N("no-cache")>>, <<N("Location"), to>>>>, N("Hello guest. You have been redirected to ") \o to)
ServerRedirectShared(request, store, q) ==
  LET place == ServerFirst(q, N("location"), <<>>)
      isOptions == request.method = N("OPTIONS")
      isMoved == ~isOptions \/ ServerFirst(q, N("redirect_preflight"), Absent) # Absent
      header == ServerFirst(q, N("allow_header"), Absent)
  IN ServerReply(store, IF isMoved THEN 302 ELSE 200, ServerIf(isMoved, N("Location"), place) \o (IF isOptions THEN ServerMethods(N("GET")) \o ServerAge(N("1")) ELSE <<>>)
                 \o (IF ServerFirst(q, N("allow_origin"), Absent) = Absent THEN <<>> ELSE ServerAllow(request)) \o ServerIf(header # Absent, N("Access-Control-Allow-Headers"), header), <<>>)
ServerConditional(request, store, q) ==
  LET tag == ServerFirst(q, N("tag"), Absent)
      date == ServerFirst(q, N("date"), <<>>)
      match == ServerHeader(request, N("if-none-match"), Absent)
      since == ServerHeader(request, N("if-modified-since"), Absent)
      isShared == ServerFirst(q, N("cors"), Absent) # Absent
      isSame == (match # Absent /\ match = tag) \/ (since # Absent /\ since = date)
      list == ServerIf(tag # Absent, N("ETag"), <<34>> \o (IF tag = Absent THEN <<>> ELSE tag) \o <<34>>) \o ServerIf(tag = Absent /\ date # <<>>, N("Last-Modified"), date)
  IN IF request.method = N("OPTIONS") THEN ServerReply(store, 200, ServerStar \o ServerHeaders(N("IF-NONE-MATCH")), <<>>)
     ELSE IF isSame THEN ServerSay(ServerReply(store, 304, list \o (IF isShared THEN ServerStar ELSE <<>>), <<>>), N("SUPERCOOL"))
     ELSE ServerReply(store, 200, list \o ServerStar \o ServerPlain, N("MAYBE NOT"))
ServerTiming(request, store, q) ==
  LET key == ServerFirst(q, N("id"), <<>>)
      methods == ServerFirst(store, key, <<>>)
      isAllowed == ServerFirst(q, N("cors"), <<>>) = N("allow")
  IN IF ServerFirst(q, N("read"), Absent) # Absent
     THEN ServerReply(ServerDrop(store, key), 200, ServerFresh \o ServerStar \o <<<<N("Content-Type"), N("application/json")>>>>, <<91>> \o JoinUnits([i \in DOMAIN methods |-> <<34>> \o methods[i] \o <<34>>], N(", ")) \o <<93>>)
     ELSE ServerReply(ServerMark(store, key, Append(methods, request.method)), 200, ServerFresh \o (IF isAllowed THEN ServerStar \o ServerMethods(N("POST")) \o ServerAge(N("0")) ELSE <<>>) \o ServerPlain,
                      IF request.method = N("OPTIONS") THEN <<>> ELSE request.body)
ServerEnabled(request, store, q) ==
  LET list == ServerStar \o <<<<N("Access-Control-Allow-Credentials"), N("true")>>>> \o ServerMethods(N("GET, POST, PUT, FOO")) \o ServerHeaders(N("x-test, x-foo"))
              \o <<<<N("Access-Control-Expose-Headers"), N("x-request-method, x-request-content-type, x-request-query, x-request-content-length, x-request-data")>>>>
              \o (IF ServerFirst(q, N("safelist_content_type"), Absent) = Absent THEN <<>> ELSE ServerHeaders(N("content-type")))
              \o <<<<N("X-Request-Method"), request.method>>, <<N("X-Request-Query"), IF request.url.query \in {Empty, <<>>} THEN N("NO") ELSE request.url.query>>,
                   <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>, <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>,
                   <<N("X-Request-Data"), request.body>>>>
      delay == ServerFirst(q, N("delay"), N("0"))
  IN ServerWait(ServerReply(store, 200, list, N("Test")), ServerNumber(delay) * 1000)
ServerEchoShared(request, store, q) ==
  LET own == ServerFirst(q, N("origin"), Absent)
      Given(name) == IF own = Absent THEN ServerHeader(request, name, Absent) ELSE own
      origin == Given(N("origin"))
      headers == Given(N("access-control-request-headers"))
      method == Given(N("access-control-request-method"))
  IN ServerReply(store, 200, <<<<N("X-Request-Method"), request.method>>, <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>,
                               <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>> \o ServerPlain
                 \o ServerIf(origin # Absent, N("Access-Control-Allow-Origin"), origin) \o ServerIf(headers # Absent, N("Access-Control-Allow-Headers"), headers)
                 \o (IF method = Absent THEN <<>> ELSE ServerMethods(N("OPTIONS, ") \o method)), request.body)
ServerPosted(request) ==
  LET mime == MimeParse(ServerHeader(request, N("content-type"), <<>>))
      isParts == IF mime = Absent THEN FALSE ELSE MimeEssence(mime) = N("multipart/form-data")
      form == WebParseForm(request.body)
  IN IF isParts THEN FetchParts(request.body, <<45, 45>> \o MimeParameter(mime, N("boundary")), 1, <<>>) ELSE [i \in DOMAIN form |-> [name |-> form[i][1], filename |-> Absent, type |-> Absent, bytes |-> form[i][2]]]
ServerForm(request, store) ==
  LET pairs == ServerPosted(request)
      plain == SelectSeq(pairs, LAMBDA part : part.filename = Absent)
      files == SelectSeq(pairs, LAMBDA part : part.filename # Absent)
      Sorted(list) == LET names == SortCodeUnits({list[i].name : i \in DOMAIN list}) IN [i \in DOMAIN names |-> SelectSeq(list, LAMBDA part : part.name = names[i])[1]]
  IN ServerTell(store, 200, <<>>, ConcatMap(Sorted(plain), LAMBDA part : part.name \o <<61>> \o part.bytes \o <<44>>) \o <<10>>
       \o ConcatMap(Sorted(files), LAMBDA part : part.name \o <<61>> \o part.filename \o <<58>> \o (IF part.type = Absent THEN N("None") ELSE part.type) \o <<58>> \o IntUnits(Len(part.bytes)) \o <<44>>))
ServerXhrShared(request, store, q, name) ==
  LET isOptions == request.method = N("OPTIONS")
      token == ServerFirst(q, N("token"), <<>>)
      Reply(list, text) == ServerReply(store, 200, list, text)
      Refuse(list, text) == ServerReply(store, 400, list, text)
      allowed == N("PASS: Cross-domain access allowed.")
      Given(header) == ServerHeader(request, header, <<>>)
      test == Given(N("x-test"))
      isAsked == IF isOptions THEN Given(N("access-control-request-headers")) ELSE <<>>
      cookies == ServerCookies(request)
      foo == ServerFirst(cookies, N("foo"), Absent)
      user == ServerUser(request)
      uid == ServerFirst(q, N("uid"), <<>>)
      sorted == N("x-custom-s,x-custom-test,x-custom-u,x-custom-ua,x-custom-v")
      code == ServerFirst(q, N("code"), N("200"))
      Outdate(cookie) == <<N("Set-Cookie"), cookie[1] \o N("=deleted; expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/")>>
      wanted == ServerFirst(q, N("cookie_name"), <<>>)
      Listed(key, header) == LET value == ServerFirst(q, key, Absent) IN ServerIf(value # Absent, header, value)
      Quote(units) == <<34>> \o ConcatMap(units, LAMBDA c : IF c \in {34, 92} THEN <<92, c>> ELSE <<c>>) \o <<34>>
  IN CASE name = N("basic-allow.py") -> Reply(ServerPlain \o ServerOpen(request), allowed)
       [] name = N("basic-allow-no-credentials.py") -> Reply(ServerPlain \o ServerAllow(request), allowed)
       [] name = N("basic-allow-star.py") -> Reply(ServerPlain \o ServerStar, allowed)
       [] name = N("basic-denied.py") -> Reply(ServerFresh \o ServerPlain, N("FAIL: Cross-domain access allowed."))
       [] name = N("basic-put-allow.py") ->
            IF isOptions THEN Reply(ServerPlain \o ServerOpen(request) \o ServerMethods(N("PUT")), <<>>)
            ELSE IF request.method = N("PUT") THEN Reply(ServerPlain \o ServerOpen(request), allowed \o <<10>> \o request.body) ELSE Reply(ServerPlain, N("Wrong method: ") \o request.method)
       [] name = N("basic-options-not-supported.py") -> IF isOptions THEN Refuse(ServerFresh, <<>>) ELSE IF Given(N("origin")) = <<>> THEN ServerReply(store, 500, ServerFresh, <<>>) ELSE Reply(ServerFresh \o ServerOpen(request), <<>>)
       [] name = N("basic-preflight-cache.py") -> ServerCounted(request, store, q, "cache")
       [] name = N("basic-preflight-cache-invalidation.py") -> ServerCounted(request, store, q, "invalidation")
       [] name = N("basic-preflight-cache-timeout.py") -> ServerCounted(request, store, q, "timeout")
       [] name = N("basic-cors-safelisted-response-headers.py") ->
            Reply(<<<<N("content-type"), N("text/plain")>>, <<N("cache-control"), N("no cache")>>, <<N("content-language"), N("en")>>, <<N("expires"), N("Fri, 30 Oct 1998 14:19:41 GMT")>>,
                    <<N("last-modified"), N("Tue, 15 Nov 1994 12:45:26 GMT")>>, <<N("pragma"), N("no-cache")>>, <<N("x-test"), N("foobar")>>>> \o ServerStar, allowed)
       [] name = N("basic-cors-safelisted-request-headers.py") ->
            IF request.method # N("POST") THEN Refuse(ServerFresh, <<>>)
            ELSE Reply(ServerFresh \o ServerOpen(request), ConcatMap(<<N("Accept"), N("Accept-Language"), N("Content-Language"), N("Content-Type")>>, LAMBDA header : header \o N(": ") \o ServerHeader(request, WebLower(header), N("<None>")) \o <<10>>))
       [] name = N("preflight-denied.py") -> ServerDenied(request, store, q)
       [] name = N("preflight-request-invalid-status.py") ->
            ServerReply(store, IF isOptions THEN ServerNumber(code) ELSE 200, ServerFresh \o ServerAllow(request) \o (IF isOptions THEN ServerAge(N("1")) \o ServerHeaders(N("x-pass")) ELSE <<>>), <<>>)
       [] name = N("preflight-request-must-not-contain-cookie.py") ->
            IF isOptions /\ foo # Absent THEN Refuse(<<>>, <<>>) ELSE Reply(ServerFresh \o ServerOpen(request) \o ServerHeaders(N("X-Proprietary-Header")), IF foo = Absent THEN <<>> ELSE foo)
       [] name = N("preflight-request-headers-origin.py") ->
            IF ~isOptions THEN Reply(ServerFresh \o ServerStar, Given(N("x-pass")))
            ELSE IF FetchFind(WebLower(isAsked), N("origin"), 1) # 0 THEN Refuse(ServerFresh \o ServerStar, N("Error: 'origin' included in Access-Control-Request-Headers")) ELSE Reply(ServerFresh \o ServerStar \o ServerHeaders(N("x-pass")), <<>>)
       [] name = N("preflight-request-header-sorted.py") ->
            LET list == ServerFresh \o ServerAllow(request)
                asking == list \o ServerAge(N("0")) \o ServerHeaders(sorted)
            IN IF isOptions THEN IF isAsked = sorted THEN Reply(asking, <<>>) ELSE Refuse(asking, <<>>) ELSE IF Given(N("x-custom-s")) = <<>> THEN Refuse(list, N("FAIL")) ELSE Reply(list, N("PASS"))
       [] name = N("preflight-request-header-returns-origin.py") ->
            IF isOptions THEN Reply(ServerAllow(request) \o ServerHeaders(N("X-Test")), <<>>) ELSE IF test = <<>> THEN Refuse(ServerStar, <<>>) ELSE Reply(ServerStar \o ServerPlain, N("PASS"))
       [] name = N("preflight-request-header-lowercase.py") ->
            LET list == ServerFresh \o ServerStar \o ServerAge(N("0")) IN
            IF isOptions THEN IF N("x-test") \in Range(FetchSplit(isAsked, 1, 1, <<>>)) THEN Reply(list \o ServerHeaders(N("X-Test")), <<>>) ELSE Refuse(list, <<>>) ELSE IF test = <<>> THEN Refuse(list, <<>>) ELSE Reply(list, N("PASS"))
       [] name = N("preflight-request-allow-headers-returns-star.py") ->
            IF isOptions THEN Reply(ServerStar \o ServerHeaders(<<42>>), <<>>) ELSE IF test = <<>> THEN Refuse(ServerStar, <<>>) ELSE Reply(ServerStar \o ServerPlain, N("PASS"))
       [] name = N("cookie.py") ->
            Reply(ServerFresh \o ServerOpen(request) \o [i \in DOMAIN cookies |-> Outdate(cookies[i])] \o ServerIf(wanted # <<>>, N("Set-Cookie"), wanted \o N("=COOKIE; Path=/; Max-Age=86400")), <<>>)
       [] name = N("allow-lists.py") ->
            Reply(Listed(N("origin"), N("Access-Control-Allow-Origin")) \o Listed(N("headers"), N("Access-Control-Allow-Headers")) \o Listed(N("methods"), N("Access-Control-Allow-Methods")),
                  <<123>> \o JoinUnits([i \in DOMAIN request.list |-> Quote(request.list[i][1]) \o N(": ") \o Quote(request.list[i][2])], N(", ")) \o <<125>>)
       [] name = N("allow-with-body.py") ->
            Reply(ServerFresh \o ServerHeaders(N("X-Requested-With")) \o ServerAge(N("0")) \o ServerStar \o ServerMethods(<<42>>) \o <<<<N("Vary"), N("Accept-Encoding")>>>> \o ServerPlain, N("PASS"))
       [] name = N("origin-header.py") -> Reply(ServerPlain \o ServerStar, allowed \o N("\nHTTP_ORIGIN: ") \o Given(N("origin")))
       [] name = N("auth-basic.py") ->
            LET list == ServerFresh \o ServerOpen(request)
                isKnown == IF user = Absent THEN FALSE ELSE user[1] # <<>> /\ user[1] = uid
            IN IF isOptions THEN Reply(list \o ServerMethods(N("PUT")), <<>>) ELSE IF isKnown THEN Reply(list, N("User: ") \o user[1] \o N(", Password: ") \o user[2])
               ELSE ServerReply(store, 401, list \o <<<<N("WWW-Authenticate"), N("Basic realm='Test Realm/Cross Origin'")>>>>, N("Authentication cancelled"))
       [] OTHER -> [response |-> Absent, store |-> store]
ServerXhr(request, store, q, name) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      html == N("text/html;charset=utf-8")
      prefix == N("access-control-")
      test == ServerHeader(request, N("x-test"), <<>>)
      isOptions == request.method = N("OPTIONS")
      hex == ServerAll(q, N("chunk"))
      Hex(units) == WebPercentDecode(ConcatMap([i \in 1..(Len(units) \div 2) |-> i], LAMBDA i : <<37, units[2 * i - 1], units[2 * i]>>))
      custom == ServerStar \o ServerHeaders(N("x-test")) \o ServerAge(N("0"))
      cookies == ServerCookies(request)
      Kept(units) == units \o (IF ServerFirst(q, N("clear"), Absent) = Absent THEN <<>> ELSE N("; expires=Thu, 01 Jan 1970 00:00:00 GMT")) \o N("; Path=/")
  IN CASE FetchStarts(name, prefix) -> ServerXhrShared(request, store, q, SubSeq(name, Len(prefix) + 1, Len(name)))
       [] name = N("corsenabled.py") -> ServerEnabled(request, store, q)
       [] name \in {N("auth2/corsenabled.py"), N("auth7/corsenabled.py"), N("auth8/corsenabled-no-authorize.py")} ->
            LET answer == IF request.method = N("OPTIONS") THEN ServerReply(store, 200, <<>>, <<>>) ELSE ServerXhrLogin(request, store)
                allowed == (IF name = N("auth8/corsenabled-no-authorize.py") THEN <<>> ELSE N("authorization, ")) \o N("x-user, x-pass")
            IN [answer EXCEPT !.response.list = @ \o ServerAllow(request) \o <<<<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Methods"), N("GET")>>,
                                                                              <<N("Access-Control-Allow-Headers"), allowed>>, <<N("Access-Control-Expose-Headers"), N("x-challenge, xhr-user, ses-user")>>>>]
       [] name = N("trickle.py") ->
            LET trickled == ServerTrickle(request, store, q)
                size == 13 * ServerNumber(ServerFirst(q, N("count"), N("50")))
            IN IF ServerFirst(q, N("specifylength"), Absent) = Absent THEN trickled ELSE [trickled EXCEPT !.response.list = Append(@, <<N("Content-Length"), IntUnits(size)>>)]
       [] name = N("reset-token.py") -> ServerReply(ServerDrop(store, token), 200, ServerAllow(request), N("PASS"))
       [] name = N("infinite-redirects.py") -> ServerRedirectForever(request, store, q)
       [] name = N("win-1252-xml.py") -> ServerTyped(N("application/xml;charset=windows-1252"), <<60, 255, 47, 62>>, store)
       [] name = N("win-1252-html.py") -> ServerTyped(N("text/html;charset=windows-1252"), <<195, 191>>, store)
       [] name = N("shift-jis-html.py") -> ServerTyped(N("text/html;charset=shift-jis"), <<131, 101, 131, 88, 131, 103>>, store)
       [] name = N("invalid-utf8.py") -> ServerTyped(N("application/json"), N("{\"key\":\"") \o <<255>> \o N("\"}"), store)
       [] name = N("invalid-utf8-html.py") -> ServerTyped(html, <<255>>, store)
       [] name = N("img-utf8-html.py") -> ServerTyped(html, N("<img>foo"), store)
       [] name = N("empty-div-utf8-html.py") -> ServerTyped(html, N("<!DOCTYPE html><div></div>"), store)
       [] name = N("json-with-bom.py") -> ServerTyped(N("application/json"), <<239, 187, 191>> \o N("{\"key\":\"value\"}"), store)
       [] name = N("accept.py") -> ServerTyped(N("text/plain"), ServerHeader(request, N("accept"), N("NO")), store)
       [] name = N("requri.py") -> ServerReply(store, 200, <<>>, IF ServerFirst(q, N("full"), Absent) = Absent THEN WebWritePath(request.url) \o WebWritePrefixed(63, request.url.query) ELSE WebWriteUrl(request.url))
       [] name = N("redirect-cors.py") -> ServerRedirectShared(request, store, q)
       [] name = N("no-custom-header-on-preflight.py") ->
            IF isOptions THEN IF test # <<>> THEN ServerReply(store, 400, custom, N("FAIL: Invalid header in preflight request.")) ELSE ServerReply(ServerMark(store, token, N("PASS")), 200, custom, <<>>)
            ELSE IF test = <<>> THEN ServerReply(store, 400, custom, N("FAIL: X-Test header missing in request")) ELSE ServerReply(ServerDrop(store, token), 200, custom, ServerFirst(store, token, N("Uninitialized")))
       [] name = N("header-user-agent.py") ->
            IF ServerHeader(request, N("user-agent"), <<>>) = <<>> THEN ServerReply(store, 400, custom, N("FAIL: User-Agent header missing")) ELSE ServerReply(store, 200, custom, IF isOptions THEN <<>> ELSE N("PASS"))
       [] name = N("cors-upload-listener-timing.py") -> ServerTiming(request, store, q)
       [] name = N("content-in-chunks.py") ->
            ServerParts(ServerTell(store, 200, <<<<N("Content-Type"), ServerFirst(q, N("type"), N("text/plain"))>>, <<N("Transfer-Encoding"), N("chunked")>>>>, <<>>), [i \in DOMAIN hex |-> Hex(hex[i])],
                        ServerNumber(ServerFirst(q, N("ms"), N("100"))), "close")
       [] name = N("conditional.py") -> ServerConditional(request, store, q)
       [] name = N("bad-chunk-encoding.py") -> ServerParts(ServerTell(store, 200, ServerPlain, <<>>), [i \in 1..5 |-> N("TEST_CHUNK")], 100, "error")
       [] name = N("upload.py") -> ServerForm(request, store)
       [] name = N("last-modified.py") -> ServerReply(store, 200, <<<<N("Last-Modified"), N("Tue, 15 Nov 1994 12:45:26 GMT")>>, <<N("Content-Type"), N("application/xml")>>>>, N("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<html/>"))
       [] name = N("get-set-cookie.py") ->
            ServerReply(store, 200, ServerPlain \o <<<<N("Set-Cookie"), Kept(N("WK-test=1"))>>, <<N("Set-Cookie"), Kept(N("WK-test-secure=1; Secure"))>>>>, ConcatMap(cookies, LAMBDA cookie : <<32>> \o cookie[1] \o <<61>> \o cookie[2]))
       [] name = N("echo-content-cors.py") -> ServerEchoShared(request, store, q)
       [] name = N("chunked.py") ->
            ServerTell(store, 200, <<<<N("Transfer-Encoding"), N("chunked")>>, <<N("Trailer"), N("X-Test-Me")>>>> \o ServerPlain, N("First chunk\r\nSecond chunk\r\nYet another (third) chunk\r\nYet another (fourth) chunk\r\n"))
       [] OTHER -> [response |-> Absent, store |-> store]
ServerAll(pairs, name) == LET found == SelectSeq(pairs, LAMBDA pair : pair[1] = name) IN [i \in DOMAIN found |-> found[i][2]]
\* cookiestore/resources/cookie_helper.py, which echoes the cookies that it gets and sets.
ServerCookieHelper(request, store, q) ==
  LET kept == WebAsciiDigits \cup WebAsciiAlpha \cup Range(N("_.-~"))
      Quoted(bytes) == ConcatMap(bytes, LAMBDA byte : IF byte \in kept THEN <<byte>> ELSE <<37, HexDigit(byte \div 16), HexDigit(byte % 16)>>)
      isPost == request.method = N("POST")
      posted == ServerQuery([url |-> [query |-> request.body]])
      set == ServerAll(q \o (IF isPost THEN posted ELSE <<>>), N("set-cookie"))
      cookie == ServerHeader(request, N("cookie"), Absent)
      body == IF isPost THEN JoinUnits([i \in DOMAIN set |-> N("set-cookie=") \o Quoted(set[i])], <<13, 10>>) ELSE IF cookie = Absent THEN <<>> ELSE N("cookie=") \o Quoted(cookie)
      list == <<<<N("content-type"), N("text/plain; charset=") \o ServerFirst(q, N("charset"), N("utf-8"))>>>> \o (IF isPost THEN [i \in DOMAIN set |-> <<N("set-cookie"), set[i]>>] ELSE <<>>)
  IN ServerReply(store, 200, list, body)
