\* The handlers that answer navigations and module scripts, and the queues of /common/dispatcher.
ServerHtml == <<<<N("Content-Type"), N("text/html")>>>>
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
      headers == <<123>> \o JoinUnits([i \in DOMAIN request.list |-> ServerQuote(request.list[i][1]) \o N(": ") \o ServerQuote(request.list[i][2])], N(", ")) \o <<125>>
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
ServerServed(store, path, q) ==
  LET slashes == {i \in DOMAIN path : path[i] = 47}
      address == ServerOrigin \o SubSeq(path, 1, CHOOSE i \in slashes : \A j \in slashes : j <= i) \o ServerFirst(q, N("fn"), <<>>)
      file == WebResource(address)
  IN IF file = Absent THEN Assert(FALSE, "tla-ts can't run a fetch of " \o WebText(address) \o ", which the page's host doesn't have yet") ELSE ServerReply(store, 200, <<<<N("Content-Type"), ServerFirst(q, N("ct"), <<>>)>>>>, WebAnswerFile(file).bytes)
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
\* The headers of a request, as JSON.
ServerHeadersJson(request) == <<123>> \o JoinUnits([i \in DOMAIN request.list |-> ServerQuote(WebLower(request.list[i][1])) \o N(": ") \o ServerQuote(request.list[i][2])], N(", ")) \o <<125>>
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
  IN CASE path = N("/common/dispatcher/dispatcher.py") -> ServerQueue(request, store, q)
       [] Is(N("/executor-window.py")) -> ServerExecutor(request, store, q)
       [] path = N("/common/slow.py") -> ServerWait(ServerReply(store, 200, <<>>, <<>>), Seconds(N("delay"), 2000))
       [] path = N("/common/echo.py") -> ServerReply(store, 200, <<<<N("X-XSS-Protection"), <<48>>>>>> \o ServerHtml, Given(N("content")))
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
       [] Is(N("/refresh/resources/refresh.py")) -> ServerReply(store, 200, ServerPlain \o <<<<N("Refresh"), N("0;./refreshed.txt?") \o <<128, 255>>>>>>, N("Not refreshed.\n"))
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
       [] Is(N("/text-module/referrer-checker.py")) -> ServerReply(store, 200, ServerPlain \o star, referrer)
       [] Is(N("/serve-js-then-text.py")) ->
            ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, <<<<N("Content-Type"), N("application/javascript")>>>>, N("export default 'world';")), LAMBDA kept : ServerReply(kept, 200, ServerPlain, N("hello")))
       [] path = N("/common/security-features/subresource/script.py") ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("application/javascript")>>, <<N("Cache-Control"), N("no-cache; must-revalidate")>>>> \o star, N("postMessage({\n  \"headers\": ") \o ServerHeadersJson(request) \o N("\n}, \"*\");\n"))
       [] OTHER -> [response |-> Absent, store |-> store]
