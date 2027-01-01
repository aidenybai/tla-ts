\* The handlers that answer navigations and module scripts, and the queues of /common/dispatcher.
ServerHtml == <<<<N("Content-Type"), N("text/html")>>>>
ServerBogusCharset == <<<<N("Content-Type"), N("text/html;charset=this-is-not-a-charset")>>>>
ServerScript == <<<<N("Content-Type"), N("text/javascript")>>>>
ServerFresher == <<<<N("Cache-Control"), N("no-cache, no-store, must-revalidate")>>, <<N("Pragma"), N("no-cache")>>>>
ServerQuote(units) == <<34>> \o ConcatMap(units, LAMBDA c : IF c \in {34, 92} THEN <<92, c>> ELSE <<c>>) \o <<34>>
ServerEscape(units) ==
  ConcatMap(units, LAMBDA c : CASE c = 38 -> N("&amp;") [] c = 60 -> N("&lt;") [] c = 62 -> N("&gt;") [] c = 34 -> N("&quot;") [] c = 39 -> N("&#x27;") [] OTHER -> <<c>>)
ServerQueue(request, store, q) ==
  LET token == N("dispatcher ") \o ServerFirst(q, N("uuid"), <<>>)
      queue == ServerFirst(store, token, <<>>)
      Kept(items) == Append(ServerDrop(store, token), <<token, items>>)
      isCached == ServerFirst(q, N("cacheable"), Absent) # Absent
      list == <<<<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Methods"), N("OPTIONS, GET, POST")>>, <<N("Access-Control-Allow-Headers"), N("Content-Type")>>,
                <<N("Access-Control-Allow-Origin"), ServerHeader(request, N("origin"), <<42>>)>>,
                <<N("Cache-Control"), IF isCached THEN N("max-age=31536000") ELSE N("no-cache, no-store, must-revalidate")>>>> \o ServerHtml
      headers == <<123>> \o JoinUnits([i \in DOMAIN request.list |-> ServerQuote(WebLower(request.list[i][1])) \o N(": ") \o ServerQuote(request.list[i][2])], N(", ")) \o <<125>>
  IN CASE request.method = N("OPTIONS") -> ServerReply(store, 200, list, <<>>)
       [] ServerFirst(q, N("show-headers"), Absent) # Absent -> ServerReply(Kept(Append(queue, headers)), 200, list, <<>>)
       [] request.method = N("POST") -> ServerReply(Kept(Append(queue, request.body)), 200, list, N("done"))
       [] queue = <<>> -> ServerReply(store, 200, list, N("not ready"))
       [] OTHER -> ServerReply(Kept(Tail(queue)), 200, list, Head(queue))
ServerExecutor(request, store, q) ==
  LET start == ServerFirst(q, N("startOn"), <<>>)
      scripts == SelectSeq(q, LAMBDA x : x[1] = N("script"))
      headers == ConcatMap(request.list, LAMBDA x : N("window.__requestHeaders.append(") \o ServerQuote(WebLower(x[1])) \o N(", ") \o ServerQuote(x[2]) \o N(");") \o <<10>>)
      text == N("\n<!DOCTYPE HTML>\n<base href=\"") \o ServerEscape(WebWriteUrlWithout(request.url)) \o N("\">\n<script src=\"/common/dispatcher/dispatcher.js\"></script>\n<script src=\"./executor-common.js\"></script>\n<script src=\"./executor-window.js\"></script>\n\n")
              \o JoinUnits([i \in DOMAIN scripts |-> N("<script src='") \o ServerEscape(scripts[i][2]) \o N("'></script>")], <<10>>)
              \o N("\n<body>\n<script>\nwindow.__requestHeaders = new Headers();\n") \o headers \o N("\nrequestExecutor(\"") \o ServerFirst(q, N("uuid"), <<>>) \o N("\", ")
              \o (IF start = <<>> THEN N("null") ELSE <<39>> \o start \o <<39>>) \o N(");\n</script>\n")
  IN ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("200"))), ServerHtml, text)
\* A handler that answers in one way first, and in another from then on.
ServerTwice(store, token, First(_), Later(_)) ==
  LET kept == Append(ServerDrop(store, token), <<token, N("visited")>>) IN IF ServerFirst(store, token, Absent) = Absent THEN First(kept) ELSE Later(kept)
ServerCookie(request, name) ==
  LET pairs == WebSplitOn(ServerHeader(request, N("cookie"), <<>>), 59)
      found == SelectSeq(pairs, LAMBDA x : FetchStarts(MimeTrim(x), name \o <<61>>))
  IN IF found = <<>> THEN Absent ELSE LET pair == MimeTrim(found[1]) IN SubSeq(pair, Len(name) + 2, Len(pair))
ServerSharedWith(q) == <<<<N("Access-Control-Allow-Origin"), ServerFirst(q, N("origin"), <<>>)>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>>
ServerLoadError(store, q, file, type) ==
  LET test == ServerFirst(q, N("test"), <<>>)
      isLoad == FetchFind(test, N("_load"), 1) # 0
      With(name) == N("import \"./") \o name \o N("\" with { type: \"") \o type \o N("\"}; ") \o test
      failed == N(".test.step(function() { assert_unreached(\"404 script should not be executed\"); });")
  IN IF type # <<>> THEN ServerReply(store, 200, ServerScript, IF isLoad THEN With(file) \o N(".executed = true;") ELSE With(N("not_found.") \o SubSeq(file, WebFirstOf(file, {46}, 1) + 1, Len(file))) \o failed)
     ELSE ServerReply(store, IF isLoad THEN 200 ELSE 404, ServerScript, N("\"use strict\"; ") \o test \o (IF isLoad THEN N(".executed = true;") ELSE failed))
ServerCustom(store, q) ==
  LET key == ServerFirst(q, N("key"), <<>>)
      Given(name) == ServerFirst(q, name, Absent)
      known == ServerKnown(store, key, [isBroken |-> FALSE, count |-> 0, status |-> N("200"), type |-> N("application/javascript")])
      Kept(value) == Append(ServerDrop(store, key), <<key, value>>)
      set == [known EXCEPT !.status = ServerFirst(q, N("code"), @), !.type = ServerFirst(q, N("content-type"), @), !.isBroken = IF Given(N("network-error")) = Absent THEN @ ELSE Given(N("network-error")) = N("true")]
      body == CASE known.type = N("application/javascript") -> N("export default 'hello';") [] known.type = N("application/json") -> N("{\"hello\": \"world\"}")
                [] known.type = N("text/css") -> N("#test { background-color: rgb(0, 255, 0); }") [] OTHER -> N("42")
      ran == Kept([known EXCEPT !.count = @ + 1])
  IN CASE Given(N("action")) = N("stat") -> ServerReply(Kept(known), 200, ServerPlain, IntUnits(known.count))
       [] Given(N("action")) = N("reset-stat") -> ServerReply(Kept([known EXCEPT !.count = 0]), 200, ServerPlain, N("OK"))
       [] Given(N("action")) = N("set") -> ServerReply(Kept(set), 200, ServerPlain, N("OK"))
       [] known.isBroken -> ServerReply(ran, 0, <<>>, <<>>)
       [] OTHER -> ServerReply(ran, ServerNumber(known.status), <<<<N("Content-Type"), known.type>>>>, body)
ServerModuleTester(store, q) ==
  LET key == ServerFirst(q, N("key"), <<>>)
      count == ServerKnown(store, key, [count |-> 0]).count
      mode == ServerFirst(q, N("mode"), N("fail-first"))
      kept == Append(ServerDrop(store, key), <<key, [count |-> count + 1]>>)
  IN IF ServerFirst(q, N("action"), Absent) = N("stat") THEN ServerReply(store, 200, ServerPlain, IntUnits(count))
     ELSE IF mode = N("always-fail") \/ (mode = N("fail-first") /\ count = 0) THEN ServerReply(kept, 404, ServerPlain, N("not found"))
     ELSE ServerReply(kept, 200, <<<<N("Content-Type"), N("application/javascript")>>>>, N("export default 'hello';"))
ServerRecordFetch(store, q) ==
  LET key == ServerFirst(q, N("key"), <<>>)
      count == ServerKnown(store, key, [count |-> 0]).count
  IN IF ServerFirst(q, N("action"), <<>>) = N("getCount") THEN ServerReply(ServerDrop(store, key), 200, <<<<N("Content-Type"), N("text/json")>>>>, N("{\"count\": ") \o IntUnits(count) \o N(" }"))
     ELSE ServerReply(Append(ServerDrop(store, key), <<key, [count |-> count + 1]>>), 200, <<<<N("Content-Type"), N("text/css")>>>>, N("#test { background-color: #FF0000; }"))
ServerServed(store, path, q) == ServerBeside(store, path, ServerFirst(q, N("fn"), <<>>), <<<<N("Content-Type"), ServerFirst(q, N("ct"), <<>>)>>>>)
\* A file of a script's own folder.
ServerBeside(store, path, name, list) ==
  LET slashes == {i \in DOMAIN path : path[i] = 47}
      address == ServerOrigin \o SubSeq(path, 1, CHOOSE i \in slashes : \A j \in slashes : j <= i) \o name
      file == WebResource(address)
  IN IF file = Absent THEN Assert(FALSE, "tla-ts can't run a fetch of " \o WebText(address) \o ", which the page's host doesn't have yet") ELSE ServerReply(store, 200, list, WebAnswerFile(file).bytes)
\* moving-between-documents-iframe.py: a page in two parts, a second apart.
ServerMoving(store, q) ==
  LET kind == ServerFirst(q, N("inlineOrExternal"), N("null"))
      result == ServerFirst(q, N("result"), N("success"))
      type == IF ServerFirst(q, N("type"), N("classic")) = N("classic") THEN N("text/javascript") ELSE N("module")
      hasScript == kind \in {N("inline"), N("external"), N("empty-src")}
      events == N("onload=\"scriptOnLoad()\" onerror=\"scriptOnError(event)\"")
      open == N("<script id=\"s1\" type=\"") \o type \o N("\" ") \o events
      first == N("<!DOCTYPE html><head><script>parent.postMessage(\"fox\", \"*\");</script>")
               \o (IF ServerFirst(q, N("hasBlockingStylesheet"), N("true")) = N("true") THEN N("<link rel=\"stylesheet\" href=\"slow-flag-setter.py?result=css&cache=1\">") ELSE <<>>)
               \o N("</head><body>") \o (IF hasScript THEN N("<streaming-element>") ELSE <<>>) \o Repeat(65, 100)
      second == CASE kind = N("inline") -> open \o N(">if (!window.readyToEvaluate) { window.didExecute = \"executed too early\"; } else { window.didExecute = \"executed\"; }\n")
                                           \o (IF result = N("parse-error") THEN N("1=2 parse error\n") ELSE <<>>) \o N("</script></streaming-element>")
                  [] kind = N("external") -> open \o N(" src=\"slow-flag-setter.py?result=") \o result \o N("&cache=2\"></script></streaming-element>")
                  [] kind = N("empty-src") -> open \o N(" src=\"\"></script></streaming-element>")
                  [] OTHER -> <<>>
  IN IF hasScript THEN ServerParts(ServerTell(store, 200, <<<<N("Content-Type"), N("text/html; charset=utf-8")>>, <<N("Transfer-Encoding"), N("chunked")>>>>, first), <<second>>, 1000, "close")
     ELSE ServerReply(store, 200, <<<<N("Content-Type"), N("text/html; charset=utf-8")>>>>, first)
ServerFlagSetter(store, q) ==
  LET result == ServerFirst(q, N("result"), N("success")) IN
  CASE result = N("css") -> ServerWait(ServerReply(store, 200, <<<<N("Content-Type"), N("text/css")>>>>, <<>>), 3000)
    [] result = N("fetch-error") -> ServerWait(ServerReply(store, 404, ServerPlain, N("window.didExecute = \"fetch error\";")), 2000)
    [] result = N("parse-error") -> ServerWait(ServerReply(store, 200, ServerScript, N("1=2 parse error;")), 2000)
    [] OTHER -> ServerWait(ServerReply(store, 200, ServerScript, N("if (!window.readyToEvaluate) { window.didExecute = \"executed too early\"; } else { window.didExecute = \"executed\"; }")), 2000)
ServerSiteList(origin) ==
  <<<<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Origin"), IF origin = Absent THEN <<42>> ELSE origin>>, <<N("Cache-Control"), N("no-cache")>>, <<N("Expires"), N("Fri, 01 Jan 1990 00:00:00 GMT")>>>>
ServerImage == <<<<N("Content-Type"), N("image/png")>>>>
ServerSharedImage == <<137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 16, 0, 0, 0, 16, 8, 6, 0, 0, 0, 31, 243, 255, 97, 0, 0, 0, 1, 115, 82, 71, 66, 0, 174, 206, 28, 233, 0, 0, 0, 4, 103, 65, 77, 65, 0, 0, 177, 143, 11, 252, 97, 5, 0, 0, 0, 9, 112, 72, 89, 115, 0, 0, 14, 196, 0, 0, 14, 196, 1, 149, 43, 14, 27, 0, 0, 0, 33, 73, 68, 65, 84, 56, 79, 99, 124, 43, 163, 242, 159, 129, 2, 192, 4, 165, 201, 6, 163, 6, 140, 26, 0, 2, 163, 6, 12, 188, 1, 12, 12, 0, 18, 202, 2, 76, 85, 174, 158, 100, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130>>
ServerPixel == <<137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0, 58, 126, 155, 85, 0, 0, 0, 10, 73, 68, 65, 84, 120, 156, 99, 98, 0, 0, 0, 6, 0, 3, 54, 55, 124, 168, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130>>
ServerTrack(request, store, q) ==
  LET token == ServerFirst(q, N("id"), <<>>)
      Given(name) == ServerFirst(q, name, Absent)
      data == ServerFirst(store, token, Absent)
      origin == ServerHeader(request, N("origin"), N("no"))
      cookie == ServerCookie(request, token)
      line == N("cors = ") \o origin \o N(" | cookie = ") \o (IF cookie = Absent THEN N("no") ELSE cookie)
      kept == ServerMark(store, token, IF data = Absent THEN line ELSE data \o <<10>> \o line)
      list == ServerIf(Given(N("origin")) # Absent, N("Access-Control-Allow-Origin"), Given(N("origin"))) \o ServerIf(Given(N("origin")) # Absent, N("Access-Control-Allow-Credentials"), N("true"))
  IN CASE Given(N("read")) # Absent -> IF data = Absent THEN ServerReply(store, 404, ServerPlain, N("Tried to read data not yet set")) ELSE ServerReply(ServerDrop(store, token), 200, ServerPlain, data)
       [] Given(N("cleanup")) # Absent -> ServerReply(ServerDrop(store, token), 200, <<>>, N("OK"))
       [] Given(N("delete-cookie")) # Absent -> ServerReply(store, 200, ServerPlain \o ServerSetCookie(token, Absent), N("OK"))
       [] Given(N("redirect")) # Absent -> ServerReply(kept, 302, list \o <<<<N("Location"), Given(N("redirect"))>>>>, <<>>)
       [] OTHER -> ServerReply(kept, 200, list, N("WEBVTT\n\n00:00:00.000 --> 00:00:10.000\nTest"))
ServerCountedImage(store, q, path) ==
  LET read == ServerFirst(q, N("read"), Absent)
      key == IF read = Absent THEN ServerFirst(q, N("increment"), <<>>) ELSE read
      count == ServerKnown(store, key, [count |-> 0]).count
      kept == Append(ServerDrop(store, key), <<key, [count |-> count + 1]>>)
      isBroken == ServerFirst(q, N("broken"), Absent) # Absent
      delay == ServerFirst(q, N("delay"), Absent)
      answer == IF isBroken THEN ServerReply(kept, 404, <<>>, N("Not found")) ELSE ServerBeside(kept, path, N("image.png"), ServerImage)
  IN IF read # Absent THEN ServerReply(store, 200, <<>>, IntUnits(count)) ELSE IF delay = Absent THEN answer ELSE ServerWait(answer, ServerMs(delay))
ServerAlternate(store, path) ==
  LET key == N("alternate image") IN
  IF ServerFirst(store, key, Absent) = Absent THEN ServerBeside(Append(store, <<key, [count |-> 1]>>), path, N("green.png"), ServerImage \o <<ServerFresher[1]>>)
  ELSE ServerBeside(ServerDrop(store, key), path, N("blue-10.png"), ServerImage \o <<ServerFresher[1]>>)
ServerUnembeddable(store, q) ==
  LET frame == ServerFirst(q, N("xFrameOptions"), Absent)
      name == IF ServerFirst(q, N("reportOnly"), <<>>) = N("true") THEN N("Content-Security-Policy-Report-Only") ELSE N("Content-Security-Policy")
      policy == N("frame-ancestors 'none'; report-uri ") \o ServerFirst(q, N("reportUriBase"), <<>>) \o N("/reporting/resources/report.py?op=put&reportID=") \o ServerFirst(q, N("reportID"), <<>>)
  IN ServerReply(store, 200, ServerIf(frame # Absent, N("X-Frame-Options"), frame) \o <<<<name, policy>>>>, N("{}"))
\* The headers of a request, as JSON.
ServerHeadersJson(request) == <<123>> \o JoinUnits([i \in DOMAIN request.list |-> ServerQuote(WebLower(request.list[i][1])) \o N(": ") \o ServerQuote(request.list[i][2])], N(", ")) \o <<125>>
\* The scripts of css/css-values/urls/support, which answer by the referrer or the cookie that a request has.
ServerUrlSupport(request, store, q, path, name) ==
  LET Given(field) == ServerFirst(q, field, <<>>)
      kind == Given(N("expected_referrer"))
      isRight == ServerHeader(request, N("referer"), <<>>) = (CASE kind = N("none") -> <<>> [] kind = N("origin") -> Given(N("origin")) [] OTHER -> Given(N("url"))) /\ kind \in {N("none"), N("origin"), N("url")}
      cookie == Given(N("cookie")) \o N("=1")
      isFit == (FetchFind(ServerHeader(request, N("cookie"), <<>>), cookie, 1) # 0) = (Given(N("expect")) = N("cookie"))
      fresh == <<<<N("Cache-Control"), N("no-cache; must-revalidate")>>>>
      open == <<<<N("Access-Control-Allow-Origin"), <<42>>>>>> \o fresh
      allowed == IF Given(N("acao")) = N("origin") THEN <<<<N("Access-Control-Allow-Origin"), ServerHeader(request, N("origin"), <<>>)>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>> ELSE <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
      kept == <<<<N("Cache-Control"), N("no-store")>>>> \o allowed
      Asked(field, header) == ServerIf(ServerFirst(q, field, Absent) # Absent, header, Given(field))
      font == N("/fonts/Ahem.ttf")
  IN CASE name = N("cross-origin-credentials.py") /\ Given(N("kind")) = N("font") -> IF isFit THEN ServerBeside(store, font, N("Ahem.ttf"), kept \o <<<<N("Content-Type"), N("font/ttf")>>>>) ELSE ServerReply(store, 404, kept, <<>>)
       [] name = N("cross-origin-credentials.py") -> ServerBeside(store, N("/css/support/"), IF isFit THEN N("1x1-green.png") ELSE N("1x1-red.png"), kept \o ServerImage)
       [] name = N("font-referrer-policy.py") -> IF isRight THEN ServerBeside(store, font, N("Ahem.ttf"), open \o <<<<N("Content-Type"), N("font/truetype")>>>>) ELSE ServerReply(store, 200, open \o ServerPlain, <<>>)
       [] name = N("image-referrer-policy.py") ->
            ServerBeside(store, path, IF kind \notin {N("none"), N("origin"), N("url")} THEN N("1x1-navy.png") ELSE IF isRight THEN N("1x1-green.png") ELSE N("1x1-red.png"),
                         ServerImage \o Asked(N("corp"), N("Cross-Origin-Resource-Policy")) \o Asked(N("acao"), N("Access-Control-Allow-Origin")) \o fresh)
       [] name = N("stylesheet-referrer-policy.py") -> ServerReply(store, 200, open \o <<<<N("Content-Type"), N("text/css")>>>>, N("#test { color: ") \o (IF isRight THEN N("green") ELSE N("red")) \o N("; }"))
       [] name = N("svg-filter-referrer-policy.py") ->
            ServerReply(store, 200, open \o <<<<N("Content-Type"), N("image/svg+xml")>>>>,
                        IF isRight THEN N("<svg width=\"0\" height=\"0\" xmlns=\"http://www.w3.org/2000/svg\" version=\"1.1\"><defs><filter id=\"MyFilter\" color-interpolation-filters=\"sRGB\"><feColorMatrix type=\"hueRotate\" values=\"90\"/></filter></defs></svg>") ELSE <<>>)
       [] OTHER -> [response |-> Absent, store |-> store]
\* A body with its controls, its bytes that aren't ASCII and its backslashes escaped, but for its line ends.
ServerEscaped(bytes) ==
  LET IsEnd(i) == (bytes[i] = 13 /\ (IF i < Len(bytes) THEN bytes[i + 1] = 10 ELSE FALSE)) \/ (bytes[i] = 10 /\ (IF i > 1 THEN bytes[i - 1] = 13 ELSE FALSE))
      Byte(i) == CASE IsEnd(i) -> <<bytes[i]>> [] bytes[i] < 32 \/ bytes[i] > 126 -> N("\\x") \o <<HexDigits[(bytes[i] \div 16) + 1], HexDigits[(bytes[i] % 16) + 1]>> [] bytes[i] = 92 -> <<92, 92>> [] OTHER -> <<bytes[i]>>
  IN FoldLeftSeq([i \in DOMAIN bytes |-> Byte(i)])
ServerPages(request, store, q, path) ==
  LET Is(end) == Len(path) >= Len(end) /\ SubSeq(path, Len(path) - Len(end) + 1, Len(path)) = end
      Given(name) == ServerFirst(q, name, <<>>)
      place == <<<<N("Location"), Given(N("location"))>>>>
      status == ServerNumber(ServerFirst(q, N("status"), N("302")))
      star == <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
      referrer == ServerHeader(request, N("referer"), <<>>)
      Seconds(name, default) == LET given == ServerFirst(q, name, Absent) IN IF given = Absent THEN default ELSE ServerNumber(given)
      Quoted(text) == <<39>> \o text \o <<39>>
      query == IF request.url.query \in {Empty, <<>>} THEN <<48>> ELSE request.url.query
      milk == ServerCookie(request, N("milk"))
      cookie == ServerCookie(request, Given(N("cookieName")))
      origin == ServerHeader(request, N("origin"), Absent)
      header == ServerIf(ServerFirst(q, N("header"), Absent) # Absent, N("Origin-Agent-Cluster"), Given(N("header")))
      oac == N("/html/browsers/origin/origin-keyed-agent-clusters/resources/send-oac-header.py?") \o JoinUnits((IF header = <<>> THEN <<>> ELSE <<N("header=") \o Given(N("header"))>>) \o (IF ServerFirst(q, N("send-loaded-message"), Absent) = Absent THEN <<>> ELSE <<N("send-loaded-message")>>), <<38>>)
      support == N("/css/css-values/urls/support/")
  IN CASE Is(N("/charset/resources/bogus-charset-http.py")) -> ServerReply(store, 200, ServerBogusCharset, <<162, 10>>)
       [] Is(N("/charset/resources/bogus-charset-http-valid-meta.py")) -> ServerReply(store, 200, ServerBogusCharset, N("<meta charset=windows-1251>") \o <<162, 10>>)
       [] path = N("/common/dispatcher/dispatcher.py") -> ServerQueue(request, store, q)
       [] FetchStarts(path, support) /\ Is(N(".py")) -> ServerUrlSupport(request, store, q, path, SubSeq(path, Len(support) + 1, Len(path)))
       [] FetchStarts(path, N("/content-security-policy/embedded-enforcement/support/")) /\ Is(N(".py")) -> ServerEmbedded(request, store, q, WebFrom(path, 55))
       [] path = N("/websockets/cookies/support/set-cookie.py") -> ServerReply(store, 200, <<<<N("Set-Cookie"), WebPercentDecode(IF request.url.query = Empty THEN <<>> ELSE request.url.query)>>>> \o ServerPlain, <<>>)
       [] \E coding \in {N("gzip"), N("br"), N("zstd")} : Is(N("/bad-") \o coding \o N("-body.py")) ->
            LET coding == CHOOSE one \in {N("gzip"), N("br"), N("zstd")} : Is(N("/bad-") \o one \o N("-body.py")) IN ServerReply(store, 200, <<<<N("Content-Encoding"), coding>>>>, N("not actually ") \o coding)
       [] Is(N("/opening-handshake/resources/redirect_response.py")) -> ServerSay(ServerReply(store, 301, <<<<N("Location"), N("/echo")>>>>, <<>>), N("moved"))
       [] Is(N("/404-response-with-actual-image-data.py")) -> ServerReply(store, 404, ServerImage, ServerSharedImage)
       [] Is(N("/image-alternate-no-store.py")) -> ServerAlternate(store, path)
       [] Is(N("/the-img-element/resources/image-and-stash.py")) -> ServerCountedImage(store, q, path)
       [] Is(N("/track-element/cors/support/cors-tester.py")) -> ServerTrack(request, store, q)
       [] Is(N("/delayed-broken-video.py")) -> ServerWait(ServerReply(store, 200, <<<<N("Content-Type"), N("text/plain")>>>>, N("FAIL")), 100)
       [] Is(N("/slow-png.py")) -> ServerWait(ServerReply(store, 200, <<>>, ServerPixel), 2000)
       [] Is(N("/content-security-policy/support/resource.py")) -> ServerReply(store, 200, star \o ServerHtml, N("{ \"result\": \"success\" }"))
       [] Is(N("/not-embeddable-frame.py")) -> ServerUnembeddable(store, q)
       [] path = N("/dom/nodes/encoding.py") -> ServerReply(store, 200, <<>>, N("<!doctype html><meta charset=\"") \o ServerEscape(Given(N("label"))) \o N("\">"))
       [] Is(N("/Document-contentType/support/contenttype_setter.py")) ->
            LET mime == Given(N("mime"))
                isTyped == Given(N("type")) # <<>> /\ Given(N("subtype")) # <<>> /\ Given(N("removeContentType")) = <<>>
            IN ServerReply(store, 200, ServerIf(isTyped, N("Content-Type"), Given(N("type")) \o <<47>> \o Given(N("subtype"))),
                           N("<head>") \o (IF mime = <<>> THEN <<>> ELSE N("<meta http-equiv=\"Content-Type\" content=\"") \o mime \o N("; charset=utf-8\"/>")) \o N("</head>"))
       [] path = N("/FileAPI/file/resources/echo-content-escaped.py") ->
            ServerReply(store, 200, <<<<N("X-Request-Method"), request.method>>, <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>,
                                      <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>, <<N("Content-Type"), N("text/plain; charset=UTF-8")>>>>, ServerEscaped(request.body))
       [] Is(N("/terminology-0/resources/echo-referrer-text.py")) -> ServerReply(store, 200, ServerPlain, referrer)
       [] Is(N("/redirect-throw-function.sub.py")) -> ServerReply(store, 302, <<<<N("Location"), ServerOrigin \o SubSeq(path, 1, Len(path) - Len(N("redirect-throw-function.sub.py"))) \o N("throw-function.js?secret=1234#ref")>>>>, <<>>)
       [] Is(N("/preload/resources/echo-referrer.py")) -> ServerReply(store, 200, star \o ServerScript, N("\n    window.referrers[\"") \o Given(N("uid")) \o N("\"] = \"") \o referrer \o N("\";\n    "))
       [] Is(N("/reload_post_1-1.py")) ->
            ServerReply(store, 200, ServerHtml, N("\n        <script>\n            onload = function() {opener.next()}\n            document.write(Math.random());\n        </script>\n        <form method=\"POST\" action=\"\">\n            <input type=hidden name=test value=test>\n            <input type=submit>\n        </form>\n        <button onclick=\"location.reload()\">Reload</button>\n    "))
       [] Is(N("/active-parser-frame.py")) ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("text/html; charset=utf-8")>>, ServerFresher[1]>>,
                        N("<!DOCTYPE html>\n<div id=\"before-open\">initial</div>\n<script>setTimeout(() => window.parent.onFrameActiveParserReady(), 0);</script>\n<script src=\"slow-js.py?token=") \o ServerFirst(q, N("token"), <<48>>)
                        \o N("\"></script>\n<div id=\"after-blocked-script\">unreachable</div>\n"))
       [] Is(N("/executor-window.py")) -> ServerExecutor(request, store, q)
       [] path = N("/background-fetch/resources/upload.py") -> ServerReply(store, 200, <<<<N("Content-Type"), ServerHeader(request, N("content-type"), <<>>)>>>>, request.body)
       [] path = N("/common/slow.py") -> ServerWait(ServerReply(store, 200, <<>>, <<>>), Seconds(N("delay"), 2000))
       [] path = N("/common/echo.py") -> ServerReply(store, 200, <<<<N("X-XSS-Protection"), <<48>>>>>> \o ServerHtml, Given(N("content")))
       [] path = N("/common/redirect-opt-in.py") -> ServerReply(store, status, place \o <<<<N("Timing-Allow-Origin"), N("*")>>>>, <<>>)
       [] path = N("/common/slow-redirect.py") -> ServerWait(ServerReply(store, status, place, <<>>), Seconds(N("delay"), 2) * 1000)
       [] Is(N("/back-forward-cache/resources/slow.py")) -> ServerWait(ServerReply(store, 200, IF ServerFirst(q, N("cors"), Absent) = Absent THEN <<>> ELSE star, N("Body")), Seconds(N("delayBeforeHeader"), 0) + Seconds(N("delayBeforeBody"), 0))
       [] Is(N("/overlapping-navigations-and-traversals/resources/slow.py")) -> ServerWait(ServerReply(store, 200, ServerHtml, <<>>), 2000)
       [] Is(N("/navigating-across-documents/resources/redirect.py")) \/ Is(N("/dynamic-import/beta/redirect.py")) -> ServerReply(store, status, place, <<>>)
       [] Is(N("/no-cache-single-redirect.py")) ->
            ServerTwice(store, Given(N("uuid")), LAMBDA kept : ServerReply(kept, 302, <<<<N("Cache-Control"), N("no-store")>>>> \o place, <<>>),
                        LAMBDA kept : ServerReply(ServerDrop(kept, Given(N("uuid"))), 200, <<<<N("Cache-Control"), N("no-store")>>>> \o ServerHtml, N("No redirect")))
       [] Is(N("/redirect-on-second-visit.py")) ->
            ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, ServerFresher \o ServerHtml, N("<!doctype html><body>first visit</body>")),
                        LAMBDA kept : ServerReply(kept, 302, ServerFresher \o ServerHtml \o place, N("redirect_body")))
       [] Is(N("/cross-origin-redirect-on-second-visit.py")) ->
            ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, ServerFresher \o ServerHtml, N("body")),
                        LAMBDA kept : ServerReply(kept, 301, ServerFresher \o ServerHtml \o <<<<N("Location"), Given(N("remote_origin")) \o N("/common/blank.html")>>>>, N("redirect_body")))
       [] Is(N("/slow-no-store.py")) -> ServerWait(ServerReply(store, 200, <<ServerFresher[1]>>, <<>>), 1000)
       [] Is(N("/send-oac-header.py")) ->
            IF ServerFirst(q, N("redirect-first"), Absent) # Absent THEN ServerReply(store, 302, <<<<N("Location"), oac>>>>, <<>>)
            ELSE ServerReply(store, 200, header \o ServerHtml, N("\n    <!DOCTYPE html>\n    <meta charset=\"utf-8\">\n    <title>Helper page for origin-keyed agent cluster tests</title>\n\n    <body>\n    <script type=\"module\" src=\"send-header-page-script.mjs\"></script>\n    "))
       [] Is(N("/window-name-stash.py")) \/ Is(N("/unset_context_name_stash.py")) ->
            LET id == Given(N("id"))
                kept == ServerFirst(store, id, Absent)
            IN IF request.method = N("POST") THEN ServerReply(Append(ServerDrop(store, id), <<id, Given(N("value"))>>), 200, ServerHtml, N("OK"))
               ELSE ServerReply(ServerDrop(store, id), 200, ServerHtml, IF kept = Absent THEN N("NONE") ELSE kept)
       [] path = N("/import-maps/static-import.py") -> ServerReply(store, 200, <<<<N("Content-Type"), N("text/javascript")>>>>, N("import \"") \o ServerFirst(q, N("url"), <<>>) \o N("\";\n"))
       [] path = N("/common/refresh.py") -> ServerReply(store, 200, ServerHtml \o <<<<N("Refresh"), N("0; URL=") \o ServerFirst(q, N("location"), <<>>)>>>>, <<>>)
       [] Is(N("/refresh/resources/refresh.py")) -> ServerReply(store, 200, ServerPlain \o <<<<N("Refresh"), N("0;./refreshed.txt?") \o <<128, 255>>>>>>, N("Not refreshed.\n"))
       [] Is(N("/attr-meta-http-equiv-refresh/support/refresh.py")) ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("text/html")>>, <<N("Refresh"), ServerFirst(q, N("input"), <<>>)>>>>, N("<!doctype html>refresh.py\n"))
       [] Is(N("/refresh-policy.py")) ->
            LET target == ServerFirst(q, N("url"), <<>>)
                refresh == IF target = <<>> THEN <<>> ELSE <<<<N("Refresh"), N("0; url=") \o target>>>>
            IN ServerReply(store, 200, ServerHtml \o refresh \o <<<<N("Referrer-Policy"), ServerFirst(q, N("policy"), <<>>)>>>>, N("<!doctype html>") \o (IF target = <<>> THEN N("Not refreshing") ELSE N("Refreshing to ") \o target))
       [] Is(N("/refresh-with-svg.py")) ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("image/svg+xml")>>, <<N("Refresh"), N("0;./refreshed.txt")>>>>, N("<svg version=\"1.1\" xmlns=\"http://www.w3.org/2000/svg\"><text y=\"14\" text-anchor=\"left\" >Not refreshed.</text></svg>\n"))
       [] Is(N("/meta-refresh.py")) -> ServerReply(store, 200, ServerHtml, N("<meta http-equiv=refresh content=") \o query \o <<62>>)
       [] Is(N("/http-refresh.py")) -> ServerReply(store, 200, <<<<N("Refresh"), query>>>> \o ServerHtml, <<>>)
       [] Is(N("/script-not-found-not-executed.py")) -> ServerReply(store, 404, ServerScript, N("test1_token = \"script executed\";"))
       [] Is(N("/script-not-found-not-executed-2.py")) -> ServerReply(store, 200, ServerScript, N("test2_token = \"script executed\";"))
       [] Is(N("/cacheable-script-throw.py")) -> ServerReply(store, 200, ServerScript \o <<<<N("Cache-control"), N("public, max-age=100")>>>>, N("throw('fox');"))
       [] Is(N("/the-script-element/log.py")) -> ServerWait(ServerReply(store, 200, ServerScript, N("log('") \o Given(N("id")) \o N("')")), Seconds(N("sec"), 0) * 1000)
       [] Is(N("/module-fetch-tester.py")) -> ServerModuleTester(store, q)
       [] Is(N("/serve-custom-response.py")) -> ServerCustom(store, q)
       [] Is(N("/serve-with-content-type.py")) -> ServerServed(store, path, q)
       [] Is(N("/json-module/http-accept-header-checker.py")) -> ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>>> \o star, N("{\"accept\": \"") \o ServerHeader(request, N("accept"), <<>>) \o N("\"}"))
       [] Is(N("/text-module/http-accept-header-checker.py")) -> ServerReply(store, 200, ServerPlain \o star, ServerHeader(request, N("accept"), <<>>))
       [] Is(N("/json-module/load-error-events.py")) -> ServerLoadError(store, q, N("module.json"), N("json"))
       [] Is(N("/text-module/load-error-events.py")) -> ServerLoadError(store, q, N("file.txt"), N("text"))
       [] Is(N("/css-module/resources/load-error-events.py")) -> ServerLoadError(store, q, N("basic.css"), N("css"))
       [] Is(N("/the-script-element/resources/load-error-events.py")) -> ServerLoadError(store, q, <<>>, <<>>)
       [] Is(N("/json-module/cross-origin.py")) -> ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>>> \o ServerSharedWith(q), N("{\"requestHadCookies\": ") \o (IF milk = N("1") THEN N("true}") ELSE N("false}")))
       [] Is(N("/text-module/cross-origin.py")) -> ServerReply(store, 200, ServerPlain \o ServerSharedWith(q), IF milk = N("1") THEN N("request had cookies") ELSE N("request did not have cookies"))
       [] Is(N("/css-module/resources/cross-origin.py")) -> ServerReply(store, 200, <<<<N("Content-Type"), N("text/css")>>>> \o ServerSharedWith(q), IF milk = N("1") THEN N(".requestHadCookies { }") ELSE N(".requestDidNotHaveCookies { }"))
       [] Is(N("/the-script-element/resources/cross-origin.py")) ->
            ServerReply(store, 200, ServerScript \o (IF origin = Absent THEN <<>> ELSE <<<<N("Access-Control-Allow-Origin"), origin>>, <<N("Access-Control-Allow-Methods"), N("GET")>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>>),
                        IF milk = N("1") THEN N("var included = true;") ELSE N("var included = false;"))
       [] Is(N("/json-module/referrer-checker.py")) -> ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>>> \o star, N("{\"referrer\": \"") \o referrer \o N("\"}"))
       [] Is(N("/css-module/resources/referrer-checker.py")) -> ServerReply(store, 200, <<<<N("Content-Type"), N("text/css")>>>> \o star, N(".referrer { content: \"") \o referrer \o N("\" }"))
       [] Is(N("/module/resources/referrer-checker.py")) -> ServerReply(store, 200, ServerScript \o star, N("export const referrer = ") \o Quoted(referrer) \o <<59>>)
       [] Is(N("/css-module/resources/record-fetch.py")) -> ServerRecordFetch(store, q)
       [] Is(N("/serve-text-then-js.py")) ->
            ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, ServerPlain, N("hello")), LAMBDA kept : ServerReply(kept, 200, <<<<N("Content-Type"), N("application/javascript")>>>>, N("export default 'world';")))
       [] Is(N("/module/resources/check-cookie.py")) ->
            ServerReply(store, 200, ServerScript \o ServerSharedWith(q),
                        N("window.") \o Given(N("id")) \o N(" = ") \o Quoted(IF cookie = Absent THEN N("not found") ELSE IF cookie = N("1") THEN N("found") ELSE N("different value: ") \o cookie) \o <<59>>)
       [] Is(N("/delayed-modulescript.py")) -> ServerWait(ServerReply(store, 200, ServerScript, N("export let delayedLoaded = true;")), Seconds(N("ms"), 500))
       [] Is(N("/support/promise-access-control.py")) ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("application/javascript")>>>> \o (IF ServerFirst(q, N("allow"), N("false")) = N("false") THEN <<>> ELSE star),
                        N("\nfunction handleRejectedPromise(promise) {\npromise.catch(() => {});\n}\n(function() {\nnew Promise(function(resolve, reject) { reject(42); });\n})();\n"))
       [] Is(N("/moving-between-documents-iframe.py")) -> ServerMoving(store, q)
       [] Is(N("/slow-flag-setter.py")) -> ServerFlagSetter(store, q)
       [] Is(N("/cookies/resources/set-cookie.py")) ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>,
                                      <<N("Set-Cookie"), Given(N("name")) \o N("=1; Path=") \o Given(N("path")) \o N("; Expires=09 Jun 2027 10:18:14 GMT")
                                                         \o (IF Given(N("samesite")) = <<>> THEN <<>> ELSE N(";SameSite=") \o Given(N("samesite"))) \o (IF ServerFirst(q, N("secure"), Absent) = Absent THEN <<>> ELSE N(";Secure"))>>>>
                                    \o (IF origin \in {Absent, N("null")} THEN <<>> ELSE <<<<N("Access-Control-Allow-Origin"), origin>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>>), N("var dummy='value';"))
       [] Is(N("/form-submission-0/resources/file-submission.py")) ->
            LET mime == MimeParse(ServerHeader(request, N("content-type"), <<>>))
                part == SelectSeq(FetchParts(request.body, <<45, 45>> \o MimeParameter(mime, N("boundary")), 1, <<>>), LAMBDA one : one.name = N("testinput"))[1]
            IN ServerReply(store, 200, ServerHtml, N("<script>parent.postMessage(") \o ServerQuote(part.bytes) \o N(", '*');</script>"))
       [] Is(N("/cookies/resources/setSameSite.py")) ->
            LET value == IF request.url.query = Empty THEN <<>> ELSE request.url.query
                Cookie(name, attributes) == <<N("Set-Cookie"), name \o <<61>> \o value \o attributes>>
            IN ServerReply(store, 200, ServerSiteList(origin) \o <<<<N("Content-Type"), N("text/html; charset=utf-8")>>, Cookie(N("samesite_strict"), N("; SameSite=Strict; path=/")), Cookie(N("samesite_lax"), N("; SameSite=Lax; path=/")),
                                                                    Cookie(N("samesite_none"), N("; SameSite=None; path=/; Secure")), Cookie(N("samesite_unspecified"), N("; path=/"))>>,
                           N("\n<!DOCTYPE html>\n<script>\n  window.location = \"../samesite/resources/echo-cookies.html\";\n</script>\n"))
       [] Is(N("/cookies/resources/dropSameSite.py")) ->
            LET Drop(name) == <<N("Set-Cookie"), name \o N("=; max-age=0; path=/")>>
            IN ServerReply(store, 200, ServerSiteList(origin) \o <<<<N("Content-Type"), N("application/json")>>, Drop(N("samesite_strict")), Drop(N("samesite_lax")), Drop(N("samesite_none")), Drop(N("samesite_unspecified"))>>, N("{\"success\": true}"))
       [] Is(N("/element-timing/resources/TAOImage.py")) ->
            LET tao == Given(N("tao"))
                from == Given(N("origin"))
                Allow(values) == [i \in DOMAIN values |-> <<N("Timing-Allow-Origin"), values[i]>>]
                allowed == CASE tao = N("wildcard") -> <<<<42>>>> [] tao = N("null") -> <<N("null")>> [] tao = N("origin") -> <<from>> [] tao = N("space") -> <<from \o N(" *")>> [] tao = N("multi") -> <<from, <<42>>>>
                             [] tao = N("multi_wildcard") -> <<<<42>>, <<42>>>> [] tao = N("match_origin") -> <<from, N("fake")>> [] tao = N("match_wildcard") -> <<N("fake"), <<42>>>> [] tao = N("uppercase") -> <<WebUpper(from)>> [] OTHER -> <<>>
            IN ServerBeside(store, N("/element-timing/resources/"), N("square100.png"), (IF from = <<>> THEN <<>> ELSE <<<<N("Access-Control-Allow-Origin"), from>>>>) \o Allow(allowed) \o <<<<N("Cache-Control"), N("no-cache, must-revalidate")>>>>)
       [] Is(N("/element-timing/resources/slow-image.py")) \/ Is(N("/element-timing/resources/progressive-image.py")) ->
            ServerWait(ServerBeside(store, path, Given(N("name")), <<<<N("Content-Type"), N("image")>>, <<N("Cache-Control"), N("no-cache, must-revalidate")>>>>), ServerNumber(Given(N("sleep"))))
       [] Is(N("/element-timing/resources/multiple-redirects.py")) ->
            LET step == ServerFirst(q, N("step"), N("1"))
                count == Given(N("redirect_count"))
                final == N("final_resource")
                tao == Given(N("tao") \o step)
                numbers == [i \in 1..ServerNumber(count) |-> IntUnits(i)] \o <<>>
                Kept(name) == IF ServerFirst(q, name, Absent) = Absent THEN <<>> ELSE <<38>> \o name \o <<61>> \o Given(name)
                next == N("/element-timing/resources/multiple-redirects.py?redirect_count=") \o count \o <<38>> \o final \o <<61>> \o Given(final)
                        \o ConcatMap(numbers, LAMBDA number : Kept(N("tao") \o number) \o Kept(N("origin") \o number)) \o N("&step=") \o IntUnits(ServerNumber(step) + 1)
                address == Given(N("origin") \o step) \o (IF step = count THEN Given(final) ELSE next)
            IN ServerReply(store, 302, <<<<N("Location"), address>>>> \o (IF tao = <<>> THEN <<>> ELSE <<<<N("Timing-Allow-Origin"), tao>>>>), <<>>)
       [] Is(N("/largest-contentful-paint/resources/slow-style-change.py")) -> ServerWait(ServerReply(store, 200, <<<<N("Content-Type"), N("text/css")>>>>, N("\n    #text {\n      font-size: 4em;\n    }\n    ")), 1000)
       [] Is(N("/text-module/referrer-checker.py")) -> ServerReply(store, 200, ServerPlain \o star, referrer)
       [] Is(N("/serve-js-then-text.py")) ->
            ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, <<<<N("Content-Type"), N("application/javascript")>>>>, N("export default 'world';")), LAMBDA kept : ServerReply(kept, 200, ServerPlain, N("hello")))
       [] path = N("/referrer-policy/generic/resources/referrer.py") ->
            ServerReply(store, 200, star, N("\n    <p id=referrer>") \o ServerHeader(request, N("referer"), <<>>) \o N("</p>\n    <script>\n      const referrer_text = referrer.textContent;\n      window.parent.postMessage(referrer_text, \"*\");\n    </script>\n    "))
       [] path = N("/referrer-policy/generic/resources/refresh-policy.py") ->
            LET url == ServerFirst(q, N("url"), <<>>) IN
            ServerReply(store, 200, ServerHtml \o ServerIf(url # <<>>, N("Refresh"), N("0; url=") \o url) \o <<<<N("Referrer-Policy"), ServerFirst(q, N("policy"), <<>>)>>>>,
              N("<!doctype html>") \o (IF url = <<>> THEN N("Not refreshing") ELSE N("Refreshing to ") \o url))
       [] path = N("/common/security-features/scope/document.py") -> SecurityScope(request, store, q)
       [] path = N("/common/security-features/scope/worker.py") -> SecurityWorker(request, store, q)
       [] path = N("/worklets/resources/credentials.py") ->
            ServerReply(store, IF ServerCookie(request, N("cookieName")) = ServerFirst(q, N("value"), Absent) THEN 200 ELSE 404, ServerScript \o ServerOpen(request), <<>>)
       [] path = N("/worklets/resources/set-cookie.py") ->
            ServerReply(store, 200, <<<<N("Set-Cookie"), ServerFirst(q, N("name"), <<>>) \o <<61>> \o ServerFirst(q, N("value"), <<>>)>>>> \o ServerOpen(request), <<>>)
       [] path = N("/worklets/resources/referrer-checker.py") ->
            LET hasPolicy == ServerFirst(q, N("referrer_policy"), <<>>) \in {N("no-referrer"), N("origin"), N("same-origin")}
                visitedFrom == WebSplitOn(ServerHeader(request, N("referer"), <<>>), 63)[1]
            IN ServerReply(store, IF hasPolicy /\ visitedFrom = ServerFirst(q, N("expected_referrer"), <<>>) THEN 200 ELSE 404, ServerScript \o ServerStar, <<>>)
       [] FetchStarts(path, N("/common/security-features/subresource/")) -> SecurityAnswer(request, store, q, WebFrom(path, 39))
       [] FetchStarts(path, N("/html/")) -> ServerMarkup(request, store, q, path)
       [] OTHER -> [response |-> Absent, store |-> store]
