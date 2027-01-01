\* /common/security-features/subresource/*.py, scope/document.py and scope/worker.py, whose answers a query can turn into a redirect or a look at the stash.
SecurityUrl(request, q, redirection) ==
  LET url == request.url
      host == WebUrlPart(url.host)
      swapped == IF FetchStarts(host, N("www1.")) THEN WebFrom(host, 6) ELSE N("www1.") \o host
      isUp == url.scheme = N("https")
      scheme == CASE redirection = N("swap-scheme") -> IF isUp THEN N("http") ELSE N("https") [] redirection = N("downgrade") -> N("http") [] OTHER -> url.scheme
  IN WebWriteUrl([url EXCEPT !.scheme = scheme, !.host = IF redirection = N("swap-origin") THEN swapped ELSE host, !.port = IF redirection \in {N("swap-scheme"), N("downgrade")} THEN N("8443") ELSE @,
                             !.query = WebWriteForm(SelectSeq(q, LAMBDA pair : pair[1] \notin {N("redirection"), N("import-rule")}))])
\* The text of a member of an object in JSON whose members are strings.
SecurityMember(object, name) ==
  LET start == FetchFind(object, <<34>> \o name \o N("\":\""), 1) + Len(name) + 4 IN SubSeq(object, start, WebFirstOf(object, {34}, start) - 1)
\* A BMP file whose pixels hold the bits of some bytes.
SecurityFont == FromBase64(N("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"), "base64", "loose", 2147483647).bytes
SecurityImage(bytes) ==
  LET count == 3 * Len(bytes)
      side == CHOOSE n \in 1..200 : n * n >= count /\ (n - 1) * (n - 1) < count
      Bit(byte, power) == ((byte \div power) % 2) * 255
      Pixel(i) ==
        LET byte == bytes[(i \div 3) + 1] IN
        CASE i >= count -> <<0, 0, 0>> [] i % 3 = 0 -> <<Bit(byte, 32), Bit(byte, 64), Bit(byte, 128)>>
          [] i % 3 = 1 -> <<Bit(byte, 4), Bit(byte, 8), Bit(byte, 16)>> [] OTHER -> <<0, Bit(byte, 1), Bit(byte, 2)>>
      Row(y) == ConcatMap([x \in 1..side |-> x - 1], LAMBDA x : Pixel(y * side + x)) \o Repeat(0, side % 4)
      Four(n) == <<n % 256, (n \div 256) % 256, (n \div 65536) % 256, 0>>
  IN N("BM") \o Four(54 + 3 * side * side) \o <<0, 0, 0, 0, 54, 0, 0, 0, 40, 0, 0, 0>> \o Four(side) \o Four(side) \o <<1, 0, 24>> \o Repeat(0, 25)
     \o ConcatMap([y \in 1..side |-> side - y], Row)
SecurityDocument(headers) ==
  N("<!DOCTYPE html>\n<html>\n  <head>\n    <title>This page reports back it's request details to the parent frame</title>\n  </head>\n  <body>\n    <script>\n      var result = {\n        location: document.location.toString(),\n        referrer: document.referrer.length > 0 ? document.referrer : undefined,\n        headers: ")
  \o headers \o N("\n      };\n      parent.postMessage(result, \"*\");\n    </script>\n  </body>\n</html>\n")
SecurityScope(request, store, q) ==
  LET deliveries == ServerObjects(ServerFirst(q, N("policyDeliveries"), <<>>))
      IsSent(object, type) == SecurityMember(object, N("deliveryType")) = type
      metas == SelectSeq(deliveries, LAMBDA object : IsSent(object, N("meta")))
      sent == SelectSeq(deliveries, LAMBDA object : IsSent(object, N("http-rp")))
      Policy(object) == SecurityMember(object, N("value"))
      origin == WebWriteOrigin(request.url)
      Script(path) == N("    <script src=\"") \o origin \o path \o N("\"></script>\n")
  IN ServerReply(store, 200, <<<<N("access-control-allow-origin"), <<42>>>>, <<N("content-type"), N("text/html")>>, <<N("cache-control"), N("no-cache; must-revalidate")>>>>
                             \o [i \in DOMAIN sent |-> <<N("Referrer-Policy"), Policy(sent[i])>>],
       N("<!DOCTYPE html>\n<html>\n  <head>\n") \o ConcatMap(metas, LAMBDA object : N("<meta name=\"referrer\" content=\"") \o Policy(object) \o N("\">"))
       \o Script(N("/common/security-features/resources/common.sub.js")) \o Script(N("/resources/testharness.js")) \o Script(N("/resources/testharnessreport.js"))
       \o N("    <script>\n    function onMessageFromParent(event) {\n      window.removeEventListener('message', onMessageFromParent);\n      invokeRequest(event.data.subresource, event.data.sourceContextList)\n        .then(result => parent.postMessage(result, \"*\"))\n        .catch(e => {\n            const message = (e.error && e.error.stack) || e.message || \"Error\";\n            parent.postMessage({error: message}, \"*\");\n          });\n    }\n    window.addEventListener('message', onMessageFromParent);\n    </script>\n  </head>\n</html>\n"))
SecurityWorker(request, store, q) ==
  LET deliveries == ServerObjects(ServerFirst(q, N("policyDeliveries"), <<>>))
      common == WebWriteOrigin(request.url) \o N("/common/security-features/resources/common.sub.js")
      Read(object) ==
        LET type == SecurityMember(object, N("deliveryType"))
            key == SecurityMember(object, N("key"))
            value == SecurityMember(object, N("value"))
        IN CASE type = N("meta") -> [error |-> N("<meta> cannot be used in WorkerGlobalScope")]
             [] type # N("http-rp") -> [error |-> N("invalid deliveryType: ") \o type]
             [] key = N("referrerPolicy") -> [header |-> <<N("Referrer-Policy"), value>>]
             [] key = N("mixedContent") /\ value = N("opt-in") -> [header |-> <<N("Content-Security-Policy"), N("block-all-mixed-content")>>]
             [] key = N("upgradeInsecureRequests") /\ value = N("upgrade") -> [header |-> <<N("Content-Security-Policy"), N("upgrade-insecure-requests")>>]
             [] OTHER -> [error |-> N("invalid delivery key for http-rp: ") \o key]
      read == [i \in DOMAIN deliveries |-> Read(deliveries[i])]
      faults == SelectSeq(read, LAMBDA it : "error" \in DOMAIN it)
      sent == SelectSeq(read, LAMBDA it : "header" \in DOMAIN it)
  IN ServerReply(store, 200, <<<<N("access-control-allow-origin"), <<42>>>>, <<N("content-type"), N("text/javascript")>>, <<N("cache-control"), N("no-cache; must-revalidate")>>>>
                             \o [i \in DOMAIN sent |-> sent[i].header],
       (IF ServerFirst(q, N("type"), N("classic")) = N("classic") THEN N("importScripts(\"") \o common \o N("\");") ELSE N("import \"") \o common \o N("\";"))
       \o N("\n\nif ('DedicatedWorkerGlobalScope' in self &&\n    self instanceof DedicatedWorkerGlobalScope) {\n  self.onmessage = event => onMessageFromParent(event, self);\n} else if ('SharedWorkerGlobalScope' in self &&\n    self instanceof SharedWorkerGlobalScope) {\n  onconnect = event => {\n    const port = event.ports[0];\n    port.onmessage = event => onMessageFromParent(event, port);\n  };\n}\n\n// Receive a message from the parent and start the test.\nfunction onMessageFromParent(event, port) {\n  const configurationError = \"")
       \o (IF faults = <<>> THEN <<>> ELSE faults[Len(faults)].error)
       \o N("\";\n  if (configurationError.length > 0) {\n    port.postMessage({error: configurationError});\n    return;\n  }\n\n  invokeRequest(event.data.subresource,\n                event.data.sourceContextList)\n    .then(result => port.postMessage(result))\n    .catch(e => {\n        const message = (e.error && e.error.stack) || e.message || \"Error\";\n        port.postMessage({error: message});\n      });\n}\n"))
\* The policy that a delivery's value names.
SecurityPolicyOf(value) ==
  LET kind == IF FetchStarts(value, N("script-src")) THEN N("script-src") ELSE N("worker-src")
      source == WebFrom(value, Len(kind) + 2)
  IN kind \o <<32>> \o (IF source = N("wildcard") THEN <<42>> ELSE <<39>> \o source \o <<39>>) \o (IF kind = N("script-src") /\ source # N("none") THEN N(" 'unsafe-inline'") ELSE <<>>)
SecurityAnswer(request, store, q, name) ==
  LET Given(key) == ServerFirst(q, key, Absent)
      Asks(key) == Given(key) # Absent
      redirection == ServerFirst(q, N("redirection"), N("no-redirect"))
      action == ServerFirst(q, N("action"), <<>>)
      Kept(state, key, value) == Append(ServerDrop(state, key), <<key, value>>)
      stash == <<IF Asks(N("path")) THEN Given(N("path")) ELSE WebWriteUrl([request.url EXCEPT !.query = Empty]), Given(N("key"))>>
      held == ServerFirst(store, stash, Absent)
      status == IF held = Absent THEN N("allowed") ELSE IF held = N("upgraded") THEN held ELSE N("blocked")
      Told(state, text) == ServerReply(state, 200, <<<<N("content-type"), N("text/javascript")>>, <<N("cache-control"), N("no-cache; must-revalidate")>>>>, text)
      noted == CASE action = N("purge") -> ServerDrop(store, stash) [] action = N("check-scheme") -> IF request.url.scheme = N("https") THEN Kept(store, stash, N("upgraded")) ELSE ServerDrop(store, stash) [] OTHER -> store
      headers == ServerHeadersJson(request)
      data == N("{\"headers\": ") \o headers \o <<125>>
      isReport == Asks(N("report-headers"))
      id == Given(N("id"))
      kept == name \o <<32>> \o ServerFirst(q, N("id"), <<>>)
      isCounted == name \in {N("image.py"), N("stylesheet.py"), N("svg.py"), N("font.py")} /\ ~Asks(N("import-rule")) /\ ~Asks(N("embedded-svg"))
      state == IF isReport THEN ServerDrop(noted, kept) ELSE IF isCounted /\ Asks(N("id")) THEN Kept(noted, kept, data) ELSE noted
      Answer(type, text) ==
        ServerReply(state, 200, <<<<N("access-control-allow-origin"), <<42>>>>, <<N("content-type"), type>>, <<N("cache-control"), IF name = N("xhr.py") THEN N("no-store") ELSE N("no-cache; must-revalidate")>>>>
                                \o ServerIf(name = N("stylesheet.py"), N("Referrer-Policy"), ServerFirst(q, N("referrer-policy"), N("unsafe-url"))), text)
      script == N("application/javascript")
      type == ServerFirst(q, N("type"), N("image"))
      sheet == CASE type = N("image") -> N("div.styled::before {\n  content:url(/common/security-features/subresource/image.py?id=") \o id \o N(")\n}\n")
                 [] type = N("svg") -> N("path {\n  ") \o Given(N("property")) \o N(": url(/common/security-features/subresource/svg.py?id=") \o id \o N("#invalidFragment);\n}\n")
                 [] type = N("font") -> N("@font-face {\n  font-family: 'wpt';\n  font-style: normal;\n  font-weight: normal;\n  src: url(/common/security-features/subresource/font.py?id=") \o id
                                        \o N(") format('truetype');\n}\nbody {\n  font-family: 'wpt';\n}\n")
                 [] OTHER -> <<>>
  IN CASE name = N("referrer.py") -> ServerReply(store, 200, <<<<N("Content-Type"), N("text/javascript")>>>>, N("window.referrer = '") \o ServerHeader(request, N("referer"), <<>>) \o <<39>>)
       [] redirection # N("no-redirect") -> ServerReply(store, 301, <<<<N("access-control-allow-origin"), <<42>>>>, <<N("location"), SecurityUrl(request, q, redirection)>>>>, <<>>)
       [] action = N("put") -> Told(Kept(store, stash, Given(N("value"))), N("{\"status\": \"success\", \"result\": ") \o ServerQuote(Given(N("key"))) \o <<125>>)
       [] action = N("take") -> Told(ServerDrop(store, stash), N("{\"status\": ") \o ServerQuote(status) \o N(", \"result\": ") \o (IF held = Absent THEN N("null") ELSE ServerQuote(held)) \o <<125>>)
       [] isReport -> Answer(N("application/json"), ServerFirst(noted, kept, N("null")))
       [] name = N("xhr.py") -> Answer(N("application/json"), data)
       [] name = N("empty.py") -> Answer(N("text/plain"), <<>>)
       [] name = N("document.py") -> Answer(N("text/html"), SecurityDocument(headers))
       [] name = N("script.py") -> Answer(script, N("postMessage({\n  \"headers\": ") \o headers \o N("\n}, \"*\");\n"))
       [] name = N("static-import.py") ->
            ServerReply(state, 200, <<<<N("access-control-allow-origin"), <<42>>>>, <<N("content-type"), script>>, <<N("cache-control"), N("no-cache; must-revalidate")>>>>
                                              \o ServerIf(Asks(N("contentSecurityPolicy")), N("Content-Security-Policy"), SecurityPolicyOf(ServerFirst(q, N("contentSecurityPolicy"), <<>>))),
                                  N("import '") \o WebPercentDecode(Given(N("import_url"))) \o N("';\n"))
       [] name = N("worker.py") -> Answer(script, N("postMessage({\n  \"headers\": ") \o headers \o N("\n});\n"))
       [] name = N("shared-worker.py") -> Answer(script, N("onconnect = function(e) {\n  e.ports[0].postMessage({\n    \"headers\": ") \o headers \o N("\n  });\n};\n"))
       [] name = N("image.py") -> Answer(N("image/bmp"), SecurityImage(data))
       [] name = N("audio.py") -> Answer(N("audio/wav"), ServerText(N("/webaudio/resources/sin_440Hz_-6dBFS_1s.wav")))
       [] name = N("video.py") -> Answer(N("video/webm"), ServerText(N("/media/movie_5.webm")))
       [] name = N("font.py") -> Answer(N("application/x-font-truetype"), SecurityFont)
       [] name = N("svg.py") /\ ~Asks(N("embedded-svg")) -> Answer(N("image/svg+xml"), N("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))
       [] name = N("svg.py") ->
            Answer(N("image/svg+xml"), N("<?xml version='1.0' standalone='no'?>\n<?xml-stylesheet href='stylesheet.py?id=") \o id \o N("&amp;type=svg&amp;property=") \o Given(N("property"))
                                       \o N("' type='text/css'?>\n<svg xmlns='http://www.w3.org/2000/svg'>\n  <path d='M 50,5 95,100 5,100 z' />\n</svg>\n"))
       [] name = N("stylesheet.py") -> Answer(N("text/css"), IF Asks(N("import-rule")) THEN N("@import url('") \o SecurityUrl(request, q, N("swap-origin")) \o N("');") ELSE sheet)
       [] OTHER -> [response |-> Absent, store |-> store]

\* The pages of content-security-policy/embedded-enforcement/support, which say what they're asked for or what blocks them.
ServerEmbedded(request, store, q, name) ==
  LET id == ServerQuote(ServerFirst(q, N("id"), <<>>))
      required == ServerHeader(request, N("sec-required-csp"), Absent)
      injected == ServerHeader(request, N("test-header-injection"), Absent)
      Json(value) == IF value = Absent THEN N("null") ELSE ServerQuote(value)
      Policy(key) == LET value == ServerFirst(q, key, Absent) IN ServerIf(value # Absent, N("Content-Security-Policy"), value)
      Script(start, body) == start \o N("\n") \o body \o N("\n</script>\n")
      loaded == N("var response = {};\nresponse[\"id\"] = ") \o id \o N(";\nresponse[\"loaded\"] = true;\nwindow.top.postMessage(response, '*');")
      allowed == ServerFirst(q, N("allow_csp_from"), Absent)
      inner == ServerFirst(q, N("second_level_iframe_csp"), <<>>)
      second == IF ServerFirst(q, N("include_second_level_iframe"), Absent) = Absent THEN <<>>
                ELSE Script(N("<script>"), N("var i2 = document.createElement('iframe');\ni2.src = 'echo-required-csp.py';\n") \o (IF inner = <<>> THEN <<>> ELSE N("i2.csp = \"") \o inner \o N("\";\n")) \o N("document.body.appendChild(i2);"))
  IN CASE name = N("echo-policy-multiple.py") ->
            ServerReply(store, 200, ServerHtml \o Policy(N("policy")) \o Policy(N("policy2")) \o Policy(N("policy3")),
                        N("<!DOCTYPE html>\n<html>\n<head>\n<title>This page sets given CSP upon itself.</title>\n</head>\n<body>\n") \o Script(N("<script nonce=\"abc\">"), loaded) \o N("</body>\n</html>\n"))
       [] name = N("echo-required-csp.py") ->
            ServerReply(store, 200, ServerHtml \o <<<<N("Allow-CSP-From"), <<42>>>>>>,
                        N("<!DOCTYPE html>\n<html>\n<head>\n") \o Script(N("<script>"), N("window.addEventListener('message', function(e) {\nwindow.parent.postMessage(e.data, '*');\n});\nwindow.parent.postMessage({\"test_header_injection\": ") \o Json(injected) \o N(", \"required_csp\": ") \o Json(required) \o N("}, '*');"))
                        \o N("</head>\n<body>\n") \o second \o N("</body>\n</html>\n"))
       [] name = N("echo-allow-csp-from.py") ->
            ServerReply(store, 200, ServerHtml \o ServerIf(allowed # Absent, N("Allow-CSP-From"), allowed),
                        N("<!DOCTYPE html>\n<html>\n<head>\n<title>This page enforces embedder's policies</title>\n")
                        \o Script(N("<script nonce=\"123\">"), N("document.addEventListener(\"securitypolicyviolation\", function(e) {\nvar response = {};\nresponse[\"id\"] = ") \o id \o N(";\nresponse[\"securitypolicyviolation\"] = true;\nresponse[\"blockedURI\"] = e.blockedURI;\nresponse[\"lineNumber\"] = e.lineNumber;\nwindow.top.postMessage(response, '*');\n});"))
                        \o N("</head>\n<body>\n") \o Script(N("<script nonce=\"123\">"), N("let img = document.createElement('img');\nimg.src = \"../../support/pass.png\";\nimg.onload = function() { window.top.postMessage(\"img loaded\", '*'); }\ndocument.body.appendChild(img);"))
                        \o N("<style>\nbody {\nbackground-color: maroon;\n}\n</style>\n") \o Script(N("<script nonce=\"123\">"), loaded) \o Script(N("<script>"), N("navigator.userAgent;")) \o N("</body>\n</html>\n"))
       [] OTHER -> [response |-> Absent, store |-> store]
\* fetch/local-network-access/resources/target.py
ServerLocalTarget(request, store, q, path) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      mode == Given(N("final-headers"))
      open == <<<<N("Access-Control-Allow-Origin"), IF mode = N("navigation") THEN ServerHeader(request, N("origin"), <<>>) ELSE <<42>>>>>>
      list == (IF mode \in {N("cors"), N("cors+sw"), N("navigation")} THEN <<<<N("Access-Control-Allow-Methods"), request.method>>>> \o open ELSE <<>>)
              \o ServerIf(mode = N("cors+sw"), N("Access-Control-Allow-Headers"), N("Service-Worker")) \o ServerIf(mode = N("navigation"), N("Access-Control-Allow-Credentials"), N("true"))
      typed == list \o ServerIf(Given(N("mime-type")) # Absent, N("Content-Type"), Given(N("mime-type")))
      body == Given(N("body"))
  IN IF Given(N("redirect")) # Absent THEN ServerReply(store, 301, Append(list, <<N("Location"), Given(N("redirect"))>>), <<>>)
     ELSE IF Given(N("file")) # Absent THEN ServerBeside(store, path, Given(N("file")), typed) ELSE ServerReply(store, 200, typed, IF body \in {Absent, <<>>} THEN N("success") ELSE body)
