\* Programs that tell a page which headers they got: those of client-hints, cors, x-frame-options and websockets/security.
ServerHas(request, name) == ServerHeader(request, name, Absent) # Absent
ServerHintsOf(request) == ServerHas(request, N("sec-ch-device-memory")) /\ ServerHas(request, N("device-memory"))
ServerVisible == <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Headers"), <<42>>>>, <<N("Access-Control-Expose-Headers"), <<42>>>>>>
\* Pairs of a request's header and the header that gives its value back.
ServerEchoes(request, pairs) == ConcatMap(pairs, LAMBDA pair : ServerIf(ServerHas(request, pair[1]), pair[2], ServerHeader(request, pair[1], <<>>)))
ServerMemoryHints == <<<<N("sec-ch-device-memory"), N("device-memory-received")>>, <<N("device-memory"), N("device-memory-deprecated-received")>>>>
ServerOtherHints ==
  <<<<N("sec-ch-dpr"), N("dpr-received")>>, <<N("dpr"), N("dpr-deprecated-received")>>, <<N("sec-ch-viewport-width"), N("viewport-width-received")>>, <<N("viewport-width"), N("viewport-width-deprecated-received")>>,
    <<N("sec-ch-viewport-height"), N("viewport-height-received")>>, <<N("rtt"), N("rtt-received")>>, <<N("downlink"), N("downlink-received")>>, <<N("ect"), N("ect-received")>>, <<N("sec-ch-ua-mobile"), N("mobile-received")>>,
    <<N("sec-ch-prefers-color-scheme"), N("prefers-color-scheme-received")>>, <<N("sec-ch-prefers-reduced-motion"), N("prefers-reduced-motion-received")>>,
    <<N("sec-ch-prefers-reduced-transparency"), N("prefers-reduced-transparency-received")>>>>
ServerHintNames ==
  <<N("device-memory"), N("dpr"), N("viewport-width"), N("rtt"), N("downlink"), N("ect"), N("sec-ch-ua"), N("sec-ch-ua-arch"), N("sec-ch-ua-platform"), N("sec-ch-ua-model"), N("sec-ch-ua-mobile"), N("sec-ch-ua-full-version"),
    N("sec-ch-ua-platform-version"), N("sec-ch-prefers-color-scheme"), N("sec-ch-prefers-reduced-motion"), N("sec-ch-ua-bitness"), N("sec-ch-viewport-height"), N("sec-ch-device-memory"), N("sec-ch-dpr"), N("sec-ch-viewport-width"),
    N("sec-ch-ua-full-version-list"), N("sec-ch-ua-wow64"), N("sec-ch-prefers-reduced-transparency")>>
ServerAgentHints == <<N("sec-ch-ua"), N("sec-ch-ua-arch"), N("sec-ch-ua-platform"), N("sec-ch-ua-platform-version"), N("sec-ch-ua-model"), N("sec-ch-ua-full-version"), N("sec-ch-ua-full-version-list"), N("sec-ch-ua-wow64")>>
ServerHints(request, store, q, name) ==
  LET Got(header) == ServerHas(request, header)
      Given(key, default) == ServerFirst(q, key, default)
      Sent(header) == ServerHeader(request, header, <<>>)
      Tell(result) == N("\n<script>\n  let messagee = window.opener || window.parent;\n  messagee.postMessage(\"") \o result \o N("\" , \"*\");\n</script>\n")
      star == ServerHtml \o <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
      \* Critical-CH and Accept-CH as one header, or as one for each hint.
      Listed(header, hints) == IF Given(N("multiple"), Absent) = Absent THEN <<<<header, JoinUnits(hints, <<44>>)>>>> ELSE [i \in DOMAIN hints |-> <<header, hints[i]>>] \o <<>>
      memory == <<N("sec-ch-device-memory"), N("device-memory")>>
      token == Given(N("token"), Absent)
      count == IntUnits(ServerNumber(ServerFirst(store, token, N("0"))) + 1)
      missing == SelectSeq(<<<<N("sec-ch-device-memory"), N("DEVICE-MEMORY")>>, <<N("device-memory"), N("DEVICE-MEMORY-DEPRECATED")>>, <<N("sec-ch-ua"), N("UA")>>, <<N("sec-ch-ua-mobile"), N("MOBILE")>>, <<N("sec-ch-ua-platform"), N("PLATFORM")>>>>,
                           LAMBDA pair : ~Got(pair[1]))
      wrong == SelectSeq(ServerHintNames, LAMBDA hint : (Given(hint, <<>>) = N("true")) # Got(hint))
      Shown(hint) == hint \o (IF Given(hint, <<>>) = N("true") THEN N(" True ") ELSE N(" False ")) \o ServerHeader(request, hint, N("None"))
      critical == <<<<N("Accept-CH"), N("sec-ch-dpr,dpr")>>, <<N("Critical-CH"), N("sec-ch-dpr,dpr")>>>>
  IN CASE name = N("resources/echo-client-hints-received.py") -> ServerReply(store, 200, ServerVisible \o ServerEchoes(request, ServerMemoryHints \o ServerOtherHints), <<>>)
       [] name = N("accept-ch-stickiness/resources/echo-client-hints-received.py") -> ServerReply(store, 200, ServerVisible \o ServerEchoes(request, ServerMemoryHints), <<>>)
       [] name = N("resources/echo-ua-client-hints-received.py") ->
            ServerReply(store, 200, ServerVisible \o ServerEchoes(request, [i \in DOMAIN ServerAgentHints |-> <<ServerAgentHints[i], ServerAgentHints[i] \o N("-received")>>]), <<>>)
       [] name = N("accept-ch-stickiness/resources/accept-ch-and-redir.py") ->
            ServerReply(store, 301, <<<<N("Location"), Given(N("url"), <<>>)>>, <<N("Accept-CH"), N("sec-ch-device-memory, device-memory, Sec-CH-DPR, DPR")>>>>, <<>>)
       [] name = N("accept-ch-stickiness/resources/expect-received.py") -> ServerReply(store, 200, star, Tell(IF missing = <<>> THEN N("PASS") ELSE missing[1][2]))
       [] name = N("accept-ch-stickiness/resources/do-expect-received.py") -> ServerReply(store, 200, star, Tell(IF ServerHintsOf(request) THEN N("PASS") ELSE N("FAIL")))
       [] name = N("accept-ch-stickiness/resources/do-not-expect-received.py") -> ServerReply(store, 200, star, Tell(IF Got(memory[1]) \/ Got(memory[2]) THEN N("FAIL") ELSE N("PASS")))
       [] name = N("resources/expect-client-hints-headers-iframe.py") ->
            ServerReply(store, 200, <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>,
                        N("<script>window.parent.postMessage('") \o (IF wrong = <<>> THEN N("PASS") ELSE N("FAIL ") \o Shown(wrong[1])) \o N("', '*');</script>"))
       [] name = N("resources/script-set-dpr-header.py") -> ServerReply(store, 200, <<<<N("Content-Type"), N("text/javascript")>>>>, N("dprHeader = \"") \o Sent(N("sec-ch-dpr")) \o N("\";"))
       [] name = N("resources/sec-ch-ua.py") ->
            ServerReply(store, 200, ServerHtml, N("\n<script>\n  window.opener.postMessage({ header: '") \o Sent(N("sec-ch-ua")) \o N("' }, \"*\");\n</script>\nSec-CH-UA: ") \o Sent(N("sec-ch-ua")) \o <<10>>)
       [] name = N("resources/viewport.py") ->
            ServerReply(store, 200, star, IF Got(N("sec-ch-viewport-width")) /\ Got(N("sec-ch-viewport-height")) THEN Sent(N("sec-ch-viewport-width")) \o <<44>> \o Sent(N("sec-ch-viewport-height")) ELSE N("FAIL"))
       [] name = N("resources/viewport-frame.py") ->
            ServerReply(store, 200, star, N("\n<script>\n  let parentOrOpener = window.opener || window.parent;\n  parentOrOpener.postMessage({ viewportWidth: '") \o ServerHeader(request, N("sec-ch-viewport-width"), N("FAIL"))
                                          \o N("', viewportHeight: '") \o ServerHeader(request, N("sec-ch-viewport-height"), N("FAIL")) \o N("' }, \"*\");\n</script>\n"))
       [] name = N("critical-ch/resources/echo-critical-hint.py") ->
            LET hints == IF Given(N("mismatch"), Absent) = Absent THEN memory ELSE <<N("sec-ch-viewport-width"), N("viewport-width")>>
                result == IF Got(N("sec-ch-viewport-width")) /\ Got(N("viewport-width")) THEN N("MISMATCH") ELSE IF token # Absent THEN count ELSE IF ServerHintsOf(request) THEN N("PASS") ELSE N("FAIL")
            IN ServerReply(IF token = Absent THEN store ELSE Append(ServerDrop(store, token), <<token, count>>), 200,
                           <<<<N("Content-Type"), N("text/html; charset=UTF-8")>>>> \o ServerVisible \o Listed(N("Accept-CH"), memory) \o Listed(N("Critical-CH"), hints) \o <<<<N("Cache-Control"), N("no-store")>>>>,
                           N("<script>fetch('clear-client-hints.html').finally(() => (window.opener || window.top).postMessage('") \o result \o N("', '*'))</script>"))
       [] name = N("critical-ch/resources/redirect-critical-hint.py") ->
            ServerReply(store, 302, <<<<N("Location"), Given(N("location"), <<>>)>>, <<N("Access-Control-Allow-Origin"), <<42>>>>>> \o (IF Given(N("critical"), Absent) = Absent THEN <<>> ELSE critical), <<>>)
       [] name = N("inner-delegation/resources/was-sec-ch-device-memory-received.py") -> ServerReply(store, IF Got(memory[1]) THEN 200 ELSE 400, ServerVisible, <<>>)
       [] name = N("service-workers/resources/echo-hint-in-html.py") ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("text/html; charset=UTF-8")>>>> \o ServerVisible \o <<<<N("Cache-Control"), N("no-store")>>>>, IF ServerHintsOf(request) THEN N("PASS") ELSE N("FAIL"))
       [] name = N("clear-site-data/resources/check-client-hints.py") ->
            ServerReply(store, 200, ServerHtml, N("\n        <script>\n            window.opener.postMessage(\"") \o (IF Got(memory[1]) THEN N("HadDeviceMemory") ELSE N("MissingDeviceMemory")) \o N("\" , \"*\");\n        </script>"))
       [] name = N("clear-site-data/resources/clear-site-data.py") ->
            ServerReply(store, 200, ServerHtml \o <<<<N("Clear-Site-Data"), ServerQuote(Given(N("target"), <<42>>))>>>>,
                        N("\n        <script>\n            window.onload = function() {\n                window.top.location.href = \"/client-hints/clear-site-data/resources/check-client-hints.py\";\n            };\n        </script>"))
       [] name = N("clear-site-data/resources/clear-site-data-iframe.sub.py") ->
            ServerReply(store, 200, ServerHtml, N("\n        <iframe src=\"https://web-platform.test:8443/client-hints/clear-site-data/resources/clear-site-data.py?") \o Given(N("target"), <<42>>) \o N("\">\n        </iframe>"))
       [] OTHER -> [response |-> Absent, store |-> store]
\* Whether a preflight left its token, which goes unless the query keeps it.
ServerChecked(store, q, list) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      isThere == ServerFirst(store, token, Absent) # Absent
  IN ServerReply(IF ServerFirst(q, N("check"), <<>>) = N("keep") THEN store ELSE ServerDrop(store, token), 200, list, IF isThere THEN N("1") ELSE N("0"))
ServerPrinted(request, store, q, list) ==
  LET token == ServerFirst(q, N("token"), Absent)
      age == ServerFirst(q, N("max_age"), Absent)
      asked == ServerHeader(request, N("access-control-request-method"), Absent)
      isAsking == request.method = N("OPTIONS")
      told == IF isAsking THEN <<<<N("Access-Control-Allow-Methods"), asked>>>> \o ServerIf(age # Absent, N("Access-Control-Max-Age"), age) ELSE <<>>
  IN IF isAsking /\ asked = Absent THEN ServerReply(store, 400, <<>>, N("ERROR: No access-control-request-method in preflight!"))
     ELSE ServerReply(IF isAsking /\ token # Absent THEN Append(ServerDrop(store, token), <<token, N("1")>>) ELSE store, 200,
                      list \o told \o <<<<N("Access-Control-Allow-Headers"), N("x-print")>>>>, ServerHeader(request, N("x-print"), N("NO")))
ServerMadeHeader(request, store, q) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      origin == IF Given(N("origin")) # Absent THEN Given(N("origin")) ELSE ServerHeader(request, N("origin"), N("none"))
      token == Given(N("token"))
      isAsking == request.method = N("OPTIONS")
      code == IF isAsking /\ Given(N("preflight")) # Absent THEN Given(N("preflight")) ELSE Given(N("code"))
      status == IF code \notin {Absent, <<>>} THEN ServerNumber(code) ELSE IF Given(N("location")) # Absent THEN 302 ELSE 200
      Allow(name, key) == ServerIf(Given(key) # Absent, N("Access-Control-Allow-") \o name, Given(key))
      list == ServerIf(origin # N("none"), N("Access-Control-Allow-Origin"), origin) \o Allow(N("Origin"), N("origin2")) \o Allow(N("Headers"), N("headers")) \o Allow(N("Credentials"), N("credentials"))
              \o Allow(N("Methods"), N("methods")) \o ServerIf(Given(N("location")) # Absent /\ status \in 300..399, N("Location"), Given(N("location")))
      pairs == [i \in DOMAIN request.list |-> <<WebLower(request.list[i][1]), ServerQuote(request.list[i][2])>>] \o <<<<N("get_value"), ServerQuote(ServerFirst(q, N("get_value"), <<>>))>>>>
  IN IF Given(N("check")) # Absent THEN ServerChecked(store, q, ServerPlain)
     ELSE ServerReply(IF isAsking /\ token # Absent THEN Append(ServerDrop(store, token), <<token, N("1")>>) ELSE store, status, list, ServerJsonOf(pairs))
ServerToldHeaders(request, store, q, path) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      star == ServerPlain \o <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
  IN CASE FetchStarts(path, N("/client-hints/")) -> ServerHints(request, store, q, WebFrom(path, 15))
       [] path = N("/cors/resources/cors-makeheader.py") -> ServerMadeHeader(request, store, q)
       [] path = N("/cors/resources/preflight.py") -> IF Given(N("check")) # Absent THEN ServerChecked(store, q, ServerPlain) ELSE ServerPrinted(request, store, q, star)
       [] path = N("/cors/resources/preflight-partitioning.py") -> IF request.method = N("GET") THEN ServerChecked(store, q, star) ELSE ServerPrinted(request, store, q, star)
       [] path = N("/websockets/security/check.py") -> ServerReply(store, 200, <<>>, IF ServerHas(request, N("sec-websocket-key")) THEN N("FAIL") ELSE N("PASS"))
       [] path = N("/x-frame-options/support/xfo.py") ->
            ServerReply(store, 200, ServerHtml \o <<<<N("X-Frame-Options"), Given(N("value"))>>>> \o ServerIf(Given(N("value2")) # Absent, N("X-Frame-Options"), Given(N("value2")))
                                               \o ServerIf(Given(N("csp_value")) # Absent, N("Content-Security-Policy"), Given(N("csp_value"))),
                        N("<!DOCTYPE html>\n<html>\n<head>\n<title>XFO.</title>\n<script>window.parent.postMessage('Loaded', '*');</script>\n</head>\n<body>\nLoaded\n</body>\n</html>\n"))
       [] OTHER -> [response |-> Absent, store |-> store]
