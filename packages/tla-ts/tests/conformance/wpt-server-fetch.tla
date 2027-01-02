\* The lines of a response's header as a client reads them (RFC 9112 §2.2), each of which may end in a lone LF, and where its body starts.
ServerRawLines(bytes, at, acc) ==
  LET end == WebFirstOf(bytes, {10}, at)
      line == SubSeq(bytes, at, end - 1)
      cut == IF line = <<>> \/ end > Len(bytes) THEN line ELSE IF line[Len(line)] = 13 THEN SubSeq(line, 1, Len(line) - 1) ELSE line
  IN IF at > Len(bytes) \/ cut = <<>> THEN [lines |-> acc, at |-> end + 1] ELSE ServerRawLines(bytes, end + 1, Append(acc, cut))
ServerRawTrim(units) == LET ends == {i \in DOMAIN units : units[i] \notin {9, 32}} IN IF ends = {} THEN <<>> ELSE SubSeq(units, CHOOSE i \in ends : \A j \in ends : i <= j, CHOOSE i \in ends : \A j \in ends : i >= j)
\* Headers, or Absent where one is malformed. A line that starts with a space goes on with the one before it (§5.2).
ServerRawHeaders(lines, i, acc) ==
  LET line == lines[i]
      colon == WebFirstOf(line, {58}, 1)
      name == SubSeq(line, 1, colon - 1)
      last == acc[Len(acc)]
  IN CASE i > Len(lines) -> acc
       [] 13 \in Range(line) -> Absent
       [] line[1] \in {9, 32} -> IF acc = <<>> THEN Absent ELSE ServerRawHeaders(lines, i + 1, [acc EXCEPT ![Len(acc)] = <<last[1], ServerRawTrim(last[2] \o <<32>> \o ServerRawTrim(line))>>])
       [] colon > Len(line) \/ ~MimeIsToken(name) -> Absent
       [] OTHER -> ServerRawHeaders(lines, i + 1, Append(acc, <<name, ServerRawTrim(WebFrom(line, colon + 1))>>))
\* A response in the octets that a connection has before it closes. One that a client can't read is a network error.
ServerRaw(store, bytes) ==
  LET read == ServerRawLines(bytes, 1, <<>>)
      line == read.lines[1]
      isStart == IF read.lines = <<>> THEN FALSE ELSE IF Len(line) < 10 \/ ~FetchStarts(line, N("HTTP/")) THEN FALSE
                 ELSE line[6] \in 48..57 /\ line[7] = 46 /\ line[8] \in 48..57 /\ line[9] = 32 /\ Range(line) \cap {0, 13} = {}
      space == WebFirstOf(line, {32}, 10)
      code == SubSeq(line, 10, space - 1)
      list == ServerRawHeaders(Tail(read.lines), 1, <<>>)
  IN IF ~isStart THEN ServerReply(store, 0, <<>>, <<>>) ELSE IF Len(code) \notin 1..3 \/ WebDigitsOf(code) < 0 \/ list = Absent THEN ServerReply(store, 0, <<>>, <<>>)
     ELSE ServerSay(ServerTell(store, WebDigitsOf(code), list, WebFrom(bytes, read.at)), WebFrom(line, space + 1))
ServerRawText(store, head, body) == ServerRaw(store, N("HTTP/1.1 200 OK\r\n") \o head \o N("\r\nConnection: close\r\n\r\n") \o body)
ServerSized(bytes) == N("Content-Length: ") \o IntUnits(Len(bytes))
\* The metadata headers of a request, as JSON.
ServerMetadata(request) ==
  LET One(name) == <<name, ServerQuote(ServerHeader(request, N("sec-fetch-") \o name, <<>>))>> IN ServerJsonOf(<<One(N("dest")), One(N("mode")), One(N("site")), One(N("user"))>>)
ServerUncached == <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Cache-Control"), N("no-cache, no-store, must-revalidate")>>, <<N("Pragma"), N("no-cache")>>, <<N("Expires"), N("0")>>>>
\* What fetch/metadata/resources/record-header.py answers with, by how a key starts.
ServerRecorded(key) ==
  LET Starts(name) == FetchStarts(key, name)
      script == N("application/javascript")
      picture == ServerText(N("/media/1x1-green.png"))
  IN CASE Starts(N("serviceworker")) \/ Starts(N("worklet")) -> <<script, <<>>>>
       [] Starts(N("image")) -> <<N("image/png"), picture>>
       [] Starts(N("track")) -> <<N("text/html"), N("WEBVTT")>>
       [] Starts(N("sharedworker")) -> <<script, ServerText(N("/fetch/metadata/resources/sharedWorker.js"))>>
       [] Starts(N("font")) -> <<N("application/x-font-ttf"), ServerText(N("/fonts/Ahem.ttf"))>>
       [] Starts(N("audio")) -> <<N("audio/mpeg"), ServerText(N("/media/sound_5.mp3"))>>
       [] Starts(N("video")) -> <<N("video/mp4"), ServerText(N("/media/A4.mp4"))>>
       [] Starts(N("style")) -> <<N("text/css"), N("div { }")>>
       [] Starts(N("embed")) \/ Starts(N("object")) -> <<N("text/html"), N("<html>EMBED!</html>")>>
       [] Starts(N("redirect")) -> <<N("image/jpeg"), picture>>
       [] Starts(N("text")) -> <<N("text/plain"), <<>>>>
       [] Starts(N("worker")) -> <<script, N("self.postMessage('loaded');")>>
       [] Starts(N("script")) -> <<script, N("void 0;")>>
       [] OTHER -> <<N("text/html"), <<>>>>
\* A request's headers as JSON, each with a list of its values.
ServerHeaderLists(request) ==
  LET names == SetToSeqFrom({WebLower(request.list[i][1]) : i \in DOMAIN request.list}, <<>>)
      Values(header) == SelectSeq(request.list, LAMBDA x : WebLower(x[1]) = header)
  IN ServerJsonOf([i \in DOMAIN names |-> <<names[i], <<91>> \o JoinUnits([j \in DOMAIN Values(names[i]) |-> ServerQuote(Values(names[i])[j][2])], <<44>>) \o <<93>>>>])
ServerMetadataPages(request, store, q, name) ==
  LET Given(key, default) == ServerFirst(q, key, default)
      form == WebParseForm(request.body)
      isRetrieved == Given(N("retrieve"), Absent) # Absent
      named == Given(IF name = N("record-header.py") THEN N("file") ELSE N("key"), Absent)
      key == <<"metadata", IF named = Absent THEN ServerFirst(form, N("key"), <<>>) ELSE named>>
      kept == ServerFirst(store, key, Absent)
      Kept(value) == Append(ServerDrop(store, key), <<key, value>>)
      recorded == ServerRecorded(key[2])
      all == ServerHeaderLists(request)
      stash == <<"metadata", "redirects">>
      asked == ServerFirst(q, N("location"), ServerFirst(form, N("location"), Absent))
      places == IF asked = Absent THEN ServerFirst(store, stash, <<>>) ELSE LET items == ParseJSON(asked).items IN [i \in DOMAIN items |-> items[i].value.value]
      plain == ServerPlain \o ServerFresher
      open == <<<<N("Access-Control-Allow-Credentials"), N("true")>>>> \o ServerAllow(request)
      body == N("\n        <!DOCTYPE html>\n        <script>\n            var data = ") \o ServerMetadata(request)
              \o N(";\n            if (window.opener)\n                window.opener.postMessage(data, \"*\");\n            if (window.top != window)\n                window.top.postMessage(data, \"*\");\n        </script>\n    ")
  IN CASE name = N("echo-as-json.py") ->
            IF request.method # N("OPTIONS") THEN ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>>> \o open, ServerMetadata(request))
            ELSE IF ServerHeader(request, N("sec-fetch-mode"), <<>>) # N("cors") THEN ServerSay(ServerReply(store, 403, <<>>, <<>>), N("Failed"))
            ELSE ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>>> \o open \o ServerMethods(<<42>>) \o ServerHeaders(<<42>>), <<>>)
       [] name = N("echo-as-script.py") -> ServerReply(store, 200, ServerScript, N("var header = ") \o ServerMetadata(request) \o N(";"))
       [] name = N("header-link.py") -> ServerReply(store, 200, ServerHtml \o <<<<N("Link"), N("<") \o Given(N("location"), <<>>) \o N(">; rel=") \o Given(N("rel"), <<>>)>>>>, <<>>)
       [] name = N("post-to-owner.py") -> ServerReply(store, 200, ServerHtml \o <<<<N("Cache-Control"), N("no-cache, no-store, must-revalidate")>>>>, body)
       [] name = N("redirect-stashed.py") ->
            IF places = <<>> THEN ServerReply(ServerDrop(store, stash), 400, plain, N("Missing stashed redirect location"))
            ELSE ServerReply(ServerDrop(store, stash) \o (IF Len(places) = 1 THEN <<>> ELSE <<<<stash, Tail(places)>>>>), 302, plain \o <<<<N("Location"), places[1]>>>>, <<>>)
       [] name = N("record-header.py") ->
            IF isRetrieved THEN ServerReply(ServerDrop(store, key), 200, <<>>, IF kept = Absent THEN N("No header has been recorded") ELSE kept)
            ELSE ServerReply(IF kept = Absent THEN Kept(ServerMetadata(request)) ELSE store, 200, ServerUncached \o <<<<N("Content-Type"), recorded[1]>>>>, recorded[2])
       [] name = N("record-headers.py") ->
            CASE Given(N("requireOPTIONS"), Absent) # Absent -> ServerReply(store, 200, ServerHtml, <<>>)
              [] isRetrieved -> IF kept = Absent THEN ServerReply(store, 204, <<>>, <<>>) ELSE ServerReply(ServerDrop(store, key), 200, <<>>, kept)
              [] OTHER -> ServerReply(IF kept = Absent THEN Kept(all) ELSE store, 200, ServerUncached \o <<<<N("Content-Type"), Given(N("mime"), N("text/html"))>>>>, Given(N("body"), ServerFirst(form, N("body"), <<>>)))
\* A picture of a size that no other answer had.
ServerPicture(count) == PngEncode([width |-> 1 + (count % 256), height |-> 1 + (count \div 256), space |-> N("srgb"), bits |-> 8, octets |-> Repeat(0, 4 * (1 + (count % 256)) * (1 + (count \div 256)))])
\* The scripts of clear-site-data/support.
ServerClearing(request, store, q, name) ==
  LET Given(key, default) == ServerFirst(q, key, default)
      helper == Given(N("cache_helper"), <<>>)
      isFirst == Given(N("clear_first"), Absent) # Absent /\ ServerFirst(store, helper, Absent) = Absent
      clear == IF isFirst THEN Given(N("clear_first"), <<>>) ELSE Given(N("clear"), Absent)
      kind == Given(N("response"), <<>>)
      here == WebWritePath(request.url)
      Own(type) == here \o N("?response=") \o type \o N("&cache&cache_helper=") \o helper
      Header(type) == <<<<N("Clear-Site-Data"), <<34>> \o type \o <<34>>>>>>
      type == CASE kind = N("json") -> N("application/json") [] kind = N("image") -> N("image/png") [] kind = N("css") -> N("text/css") [] kind = N("js") -> N("text/javascript") [] OTHER -> N("text/html")
      list == <<<<N("Content-Type"), type>>, <<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Cache-Control"), IF Given(N("cache"), Absent) = Absent THEN N("no-store") ELSE N("public, max-age=31536000, immutable")>>>>
              \o (IF clear = Absent THEN <<>> ELSE Header(IF clear = N("all") THEN <<42>> ELSE clear))
      Tell(what) == N("if(window.opener) { window.opener.postMessage(") \o what \o N(", \"*\"); } else { window.parent.postMessage(") \o what \o N(", \"*\"); } window.close();")
      Inner(text) == N("<script>") \o text \o N("</script>")
      \* The page gets each new script by running again from its start, so what differs stands in an attribute.
      With(value, text) == N("<script data-value='") \o value \o N("'>") \o text \o N("</script>")
      own == N("document.currentScript.dataset.value")
      Body(count) ==
        LET fresh == <<34>> \o N("answer-") \o IntUnits(count) \o <<34>> IN
        CASE kind = N("json") -> <<91>> \o fresh \o <<93>>
          [] kind = N("html_embed_json") -> With(Own(N("json")), N("fetch(") \o own \o N(").then(response => response.json()).then(uuid => { window.opener.postMessage(uuid[0], \"*\"); window.close(); });"))
          [] kind = N("image") -> ServerPicture(count)
          [] kind = N("html_embed_image") ->
               N("<!DOCTYPE html>") \o Inner(N("addEventListener(\"load\", () => { let img1 = document.getElementById(\"randomess1\"); let img2 = document.getElementById(\"randomess2\"); let id = img1.naturalWidth + \"x\" + img1.naturalHeight; id += \"-\" + img2.naturalWidth + \"x\" + img2.naturalHeight; window.opener.postMessage(id, \"*\"); })"))
               \o N("<body><img id=\"randomess1\" src=\"") \o Own(N("image")) \o N("&img=0\"><br><img id=\"randomess2\" src=\"") \o Own(N("image")) \o N("&img=1\"><br></body>")
          [] kind = N("css") -> N(":root { --uuid: ") \o fresh \o N(" }")
          [] kind = N("html_embed_css") ->
               N("<!DOCTYPE html><link rel=\"stylesheet\" href=\"") \o Own(N("css")) \o N("\">")
               \o Inner(N("let computed = getComputedStyle(document.documentElement); let uuid = computed.getPropertyValue(\"--uuid\").trim().replaceAll('\"', ''); window.opener.postMessage(uuid, \"*\"); window.close();"))
          [] kind = N("js") -> N("window.opener.postMessage(") \o fresh \o N(", \"*\"); window.close();")
          [] kind = N("html_embed_js") -> N("<script src=\"") \o Own(N("js")) \o N("\"></script>")
          [] Given(N("iframe"), Absent) # Absent -> Inner(N("window.addEventListener('message', function(event) { ") \o Tell(N("event.data")) \o N(" });")) \o N("<iframe src=\"") \o Given(N("iframe"), <<>>) \o N("\"></iframe>")
          [] OTHER -> With(N("answer-") \o IntUnits(count), Tell(own)) \o N("<body></body>")
      cookie == <<<<N("Set-Cookie"), N("testSetWithClear=true")>>>>
      target == Header(Given(N("target"), <<42>>))
  IN CASE name = N("clear-site-data-cache.py") ->
            LET s1 == IF isFirst THEN Append(store, <<helper, N("cleared")>>) ELSE IF Given(N("clear_first"), Absent) = Absent THEN store ELSE ServerDrop(store, helper)
            IN ServerStamped(s1, LAMBDA kept, stamp : ServerReply(kept, 200, list, Body(ServerNumber(WebSplitOn(stamp, 46)[2]) - 100000)))
       [] name = N("clear-site-data-cookie.py") ->
            ServerReply(store, 200, ServerHtml \o (IF Given(N("location"), <<>>) = N("after") THEN target \o cookie ELSE cookie \o target), Inner(N("window.opener.postMessage(document.cookie , \"*\");")))
       [] name \in {N("clear-site-data-prefetchCache.py"), N("clear-site-data-prerenderCache.py")} ->
            ServerReply(store, 200, ServerHtml \o Header(IF name = N("clear-site-data-prefetchCache.py") THEN N("prefetchCache") ELSE N("prerenderCache")), Inner(N("setTimeout(() => { ") \o Tell(N("\"message\"")) \o N(" }, 1000);")))
       [] name = N("controlled-endpoint.py") -> ServerReply(store, 200, ServerHtml, N("FROM_NETWORK"))
       [] name = N("echo-clear-site-data.py") ->
            ServerReply(store, 200, ServerHtml \o <<<<N("Clear-Site-Data"), JoinUnits([i \in DOMAIN q |-> <<34>> \o q[i][1] \o <<34>>], <<44>>)>>>>,
                        N("\n<!DOCTYPE html>\n<html>\n  <head>\n    <title>Clear-Site-Data</title>\n    <script src=\"test_utils.sub.js\"></script>\n  </head>\n  <body>\n    <script>\n      var report = {};\n\n")
                        \o N("      Promise.all(TestUtils.DATATYPES.map(function(datatype) {\n        return datatype.isEmpty().then(function(isEmpty) {\n          report[datatype.name] = isEmpty;\n        });\n      })).then(function() {\n")
                        \o N("        window.top.postMessage(report, \"*\");\n      });\n    </script>\n  </body>\n</html>\n"))
\* The scripts of fetch/cross-origin-resource-policy, nosniff, orb and origin.
ServerSniffing(request, store, q, path) ==
  LET Given(key, default) == ServerFirst(q, key, default)
      Is(name) == path = N("/fetch/") \o name
      type == Given(N("type"), Absent)
      typed == ServerIf(type # Absent, N("Content-Type"), type)
      sniffed == <<<<N("X-Content-Type-Options"), N("nosniff")>>>>
      corp == <<<<N("Cross-Origin-Resource-Policy"), Given(N("corp"), <<>>)>>>>
      Sniffed(bytes) == ServerReply(store, 200, sniffed \o typed, bytes)
      isSvg == type # Absent /\ (IF type = Absent THEN FALSE ELSE FetchFind(type, N("svg"), 1) # 0)
      css == N("/* nothing to see here */")
      id == Given(N("id"), <<>>)
      kept == ServerFirst(store, id, Absent)
      ping == ServerJsonOf(<<<<N("method"), ServerQuote(request.method)>>, <<N("contentType"), ServerQuote(ServerHeader(request, N("content-type"), <<>>))>>, <<N("body"), ServerQuote(request.body)>>,
                             <<N("pingTo"), ServerQuote(ServerHeader(request, N("ping-to"), <<>>))>>>>)
      status == ServerNumber(Given(N("status"), N("200")))
      stash == Given(N("stash"), <<>>)
      origins == ServerFirst(store, stash, <<>>)
      added == Append(ServerDrop(store, stash), <<stash, Append(origins, ServerQuote(ServerHeader(request, N("origin"), N("no Origin header"))))>>)
      isDummy == Given(N("dummyJS"), Absent) # Absent
      referring == Given(N("referrerPolicy"), Absent)
  IN CASE Is(N("cross-origin-resource-policy/resources/hello.py")) -> ServerReply(store, 200, ServerHtml \o corp \o ServerAllow(request), N("hello"))
       [] Is(N("cross-origin-resource-policy/resources/script.py")) -> ServerReply(store, 200, ServerHtml \o corp \o ServerAllow(request), <<>>)
       [] Is(N("cross-origin-resource-policy/resources/iframe.py")) ->
            ServerReply(store, 200, ServerHtml \o corp, N("<body><h3>The iframe</h3><script>window.onmessage = () => { parent.postMessage('pong', '*'); }</script></body>"))
       [] Is(N("cross-origin-resource-policy/resources/redirect.py")) -> ServerReply(store, 302, <<<<N("Location"), Given(N("redirectTo"), <<>>)>>>> \o ServerIf(Given(N("corp"), Absent) # Absent, corp[1][1], corp[1][2]), <<>>)
       [] Is(N("cross-origin-resource-policy/resources/image.py")) ->
            ServerReply(store, 200, ServerIf(Given(N("corp"), Absent) # Absent, corp[1][1], corp[1][2]) \o ServerIf(Given(N("acao"), Absent) # Absent, N("Access-Control-Allow-Origin"), Given(N("acao"), <<>>)) \o typed,
                        ServerText(N("/fetch/cross-origin-resource-policy/resources/green.png")))
       [] Is(N("nosniff/resources/css.py")) -> IF ServerHeader(request, N("if-modified-since"), Absent) # Absent THEN ServerReply(store, 304, sniffed \o typed, <<>>) ELSE Sniffed(css)
       [] Is(N("nosniff/resources/image.py")) -> Sniffed(ServerText(IF isSvg THEN N("/images/green-96x96.svg") ELSE N("/images/blue96x96.png")))
       [] Is(N("nosniff/resources/js.py")) -> Sniffed(IF Given(N("outcome"), N("f")) = N("f") THEN N("// nothing to see here\nlog('FAIL: ") \o (IF type = Absent THEN N("Content-Type missing") ELSE type) \o N("')") ELSE N("p()"))
       [] Is(N("nosniff/resources/worker.py")) -> Sniffed(N("// nothing to see here\nthis.postMessage('hi')"))
       [] Is(N("nosniff/resources/nosniff.py")) ->
            ServerRaw(store, N("HTTP/1.1 220 YOU HAVE NO POWER HERE\r\nContent-Length: 22\r\nConnection: close\r\nContent-Type: x/x\r\n") \o Given(N("nosniff"), <<>>) \o N("\r\n\r\n// nothing to see here"))
       [] Is(N("corb/resources/sniffable-resource.py")) -> ServerReply(store, 200, typed, Given(N("body"), <<>>))
       [] Is(N("orb/resources/ping.py")) ->
            IF request.method = N("POST") THEN ServerReply(Append(ServerDrop(store, id), <<id, ping>>), status, typed \o sniffed \o ServerFresh, IF status = 204 THEN <<>> ELSE N("{\"ping\": true}"))
            ELSE ServerReply(ServerDrop(store, id), 200, <<<<N("Content-Type"), N("application/json")>>>> \o ServerFresh, IF kept = Absent THEN N("null") ELSE kept)
       [] Is(N("origin/resources/redirect-and-stash.py")) ->
            CASE Given(N("dump"), Absent) # Absent -> ServerReply(ServerDrop(store, stash), 200, <<<<N("Content-Type"), N("application/json")>>>>, IF origins = <<>> THEN N("null") ELSE <<91>> \o JoinUnits(origins, N(", ")) \o <<93>>)
              [] Given(N("location"), Absent) # Absent -> ServerReply(added, 308, ServerHtml \o <<<<N("Location"), Given(N("location"), <<>>) \o (IF isDummy THEN N("&dummyJS") ELSE <<>>)>>>>, <<>>)
              [] OTHER -> ServerReply(added, 200, ServerHtml \o ServerStar, IF isDummy THEN N("console.log('dummy JS')") ELSE N("<meta charset=utf-8>\n<body><script>parent.postMessage('loaded','*')</script></body>"))
       [] Is(N("origin/resources/referrer-policy.py")) ->
            ServerReply(store, 200, ServerHtml \o ServerIf(referring # Absent, N("Referrer-Policy"), referring), N("<meta charset=utf-8>\n<body><script>parent.postMessage('action','*')</script></body>"))
       [] OTHER -> [response |-> Absent, store |-> store]
\* The scripts of fetch/range/resources. A sound of five minutes comes a second at a time, twice as fast as it plays.
ServerRanges(request, store, q, name) ==
  LET Given(key, default) == ServerFirst(q, key, default)
      sent == ServerHeader(request, N("range"), <<>>)
      dash == WebFirstOf(sent, {45}, 1)
      isRange == FetchStarts(sent, N("bytes=")) /\ dash <= Len(sent)
      from == IF isRange THEN IntegerMax(WebDigitsOf(SubSeq(sent, 7, dash - 1)), 0) ELSE 0
      to == IF isRange THEN WebDigitsOf(WebFrom(sent, dash + 1)) ELSE -1
      type == <<<<N("Content-Type"), Given(N("type"), N("text/plain"))>>>>
      cache == <<<<N("Cache-Control"), N("no-cache")>>>>
      bytes == <<<<N("Accept-Ranges"), N("bytes")>>>>
      Part(first, last, size) == <<<<N("Content-Range"), N("bytes ") \o IntUnits(first) \o <<45>> \o IntUnits(last) \o <<47>> \o IntUnits(size)>>>>
      small == IF type[1][2] = N("image/png")
               THEN <<137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0, 144, 119, 83, 222, 0, 0, 0, 12, 73, 68, 65, 84, 120, 156, 99, 248, 207, 192, 0, 0, 0, 3, 0, 1, 0, 24, 221, 141, 180, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130>>
               ELSE N("self.scriptExecuted = true;")
      offset == ServerNumber(Given(N("pretend-offset"), N("0")))
      total == ServerNumber(Given(N("length"), N("100")))
      end == IF to > 0 THEN to ELSE total
      Kept(state, key, value) == Append(ServerDrop(state, <<"range", key>>), <<<<"range", key>>, value>>)
      heard == Given(N("range-received-key"), Absent)
      coded == Given(N("accept-encoding-key"), Absent)
      s1 == IF heard = Absent \/ sent = <<>> THEN store ELSE Kept(store, heard, N("range-header-received"))
      s2 == IF coded = Absent THEN s1 ELSE Kept(s1, coded, ServerHeader(request, N("accept-encoding"), <<>>))
      Word(n) == <<n % 256, (n \div 256) % 256, (n \div 65536) % 256, n \div 16777216>>
      wave == N("RIFF") \o Word(2400036) \o N("WAVEfmt ") \o Word(16) \o <<1, 0, 1, 0>> \o Word(8000) \o Word(8000) \o <<1, 0, 8, 0>> \o N("data") \o Word(2400000)
      count == IF to > 0 THEN to + 1 - from ELSE 2400000 - from
      first == LET rest == WebFrom(wave, from + 1) IN IF count < Len(rest) THEN SubSeq(rest, 1, count) ELSE rest
      left == count - Len(first)
      parts == [i \in 1..((left + 7999) \div 8000) |-> Repeat(0, IntegerMin(8000, left - (i - 1) * 8000))]
      sound == <<<<N("Content-Type"), N("audio/wav")>>>> \o bytes \o cache \o <<<<N("Access-Control-Allow-Origin"), ServerHeader(request, N("origin"), <<>>)>>, <<N("Content-Length"), IntUnits(count)>>>>
      key == <<"range", Given(N("key"), <<>>)>>
      taken == ServerFirst(store, key, Absent)
      tone == ServerText(N("/media/sine440.mp3"))
      mp3 == <<<<N("Content-Type"), N("audio/mp3")>>>>
      Cut(begin, stop) == SubSeq(tone, begin + 1, IntegerMin(stop, Len(tone)))
      aged == <<<<N("Age"), N("86400")>>, <<N("Expires"), N("Wed, 21 Oct 2015 07:28:00 GMT")>>, <<N("Last-Modified"), N("Wed, 21 Oct 2015 07:28:00 GMT")>>>>
      tag == <<<<N("ETag"), N("\"sine440-v1\"")>>>>
      Bound(text) == IF text = <<>> THEN Absent ELSE text
      asked == IF isRange THEN <<Bound(SubSeq(sent, 7, dash - 1)), Bound(WebFrom(sent, dash + 1))>> ELSE <<Absent, Absent>>
      rules == ParseJSON(Given(N("rewrites"), N("[]"))).items
      Meets(rule) == LET wanted == ServerField(rule, N("request")).items IN \A i \in 1..2 : wanted[i].value.value \in {<<42>>, asked[i]}
      Rewrite(acc, rule) ==
        LET answer == ServerField(rule, N("response"))
            status == ServerField(rule, N("status"))
            told == IF answer = Absent THEN acc ELSE [acc EXCEPT !.at = [i \in 1..2 |-> NumToInt(answer.items[i].value.value)], !.isTold = TRUE]
        IN IF ~Meets(rule) THEN acc ELSE IF status = Absent THEN told ELSE [told EXCEPT !.status = NumToInt(status.value.value)]
      begun == [status |-> IF sent = <<>> THEN 200 ELSE 206, isTold |-> FALSE, at |-> <<from, IF to > 0 THEN to ELSE Len(tone)>>]
      ruled == WebFold(Rewrite, begun, rules)
      place == IF ruled.status = 200 /\ ~ruled.isTold THEN <<0, Len(tone)>> ELSE ruled.at
  IN CASE name = N("video-with-range.py") ->
            \* The script claims fewer bytes than it reads, and a client takes no more than it claims.
            ServerReply(store, ruled.status, (IF ruled.status = 206 THEN Part(place[1], place[2] - 1, Len(tone)) \o bytes ELSE <<>>) \o mp3 \o cache, Cut(place[1], place[2]))
       [] name = N("video-with-aged-proxy-cache.py") ->
            IF isRange THEN ServerReply(store, 206, Part(from, IF to > 0 THEN to ELSE Len(tone), Len(tone)) \o bytes \o tag \o mp3, Cut(from, IF to > 0 THEN to + 1 ELSE Len(tone)))
            ELSE IF ServerHeader(request, N("if-modified-since"), Absent) # Absent THEN ServerReply(store, 304, mp3, <<>>)
            ELSE ServerReply(store, 200, aged \o tag \o mp3, tone)
       [] name = N("partial-script.py") ->
            IF Given(N("require-range"), <<>>) # <<>> /\ sent = <<>> THEN ServerReply(store, 412, <<<<N("Content-Type"), N("application/json")>>>>, N("{\"error\": {\"code\": 412, \"message\": \"Range header required\"}}"))
            ELSE IF Given(N("range-not-satisfiable"), <<>>) # <<>> THEN ServerReply(store, 416, type \o bytes \o cache \o <<<<N("Content-Range"), N("bytes */") \o IntUnits(offset + Len(small))>>>>, small)
            ELSE ServerReply(store, 206, type \o bytes \o cache \o Part(offset, offset + Len(small) - 1, offset + Len(small)), small)
       [] name = N("partial-text.py") ->
            IF sent = <<>> THEN ServerReply(store, 200, type \o cache, Repeat(48, total))
            ELSE IF end <= from \/ end > total THEN ServerReply(store, 416, type, N("{\"error\": {\"code\": 416, \"message\": \"Range Not Satisfiable\"}}"))
            ELSE ServerReply(store, ServerNumber(Given(N("partial"), N("206"))), type \o bytes \o cache \o Part(from, end, total), Repeat(48, end - from))
       [] name = N("long-wav.py") ->
            IF request.method = N("OPTIONS") THEN ServerReply(store, 404, ServerPlain, N("Preflight not accepted"))
            ELSE ServerParts(ServerTell(s2, IF isRange THEN 206 ELSE 200, sound \o (IF isRange THEN Part(from, IF to > 0 THEN to ELSE 2399999, 2400000) ELSE <<>>), first), parts, 500, "close")
       [] name = N("stash-take.py") -> ServerReply(ServerDrop(store, key), 200, <<<<N("Content-Type"), N("application/json")>>>>, IF taken = Absent THEN N("null") ELSE ServerQuote(taken))
       [] OTHER -> [response |-> Absent, store |-> store]
\* Handlers that write a whole response themselves, and those of other folders.
ServerFetches(request, store, q, path) ==
  LET Given(key, default) == ServerFirst(q, key, default)
      Is(name) == path = N("/fetch/") \o name
      isIn(folder) == FetchStarts(path, N("/fetch/") \o folder \o N("/resources/"))
      Name(folder) == WebFrom(path, 19 + Len(folder))
      types == SelectSeq(q, LAMBDA x : x[1] = N("value"))
      content == Given(N("content"), N("<b>hi</b>\n"))
      lines == IF Given(N("single_header"), Absent) # Absent THEN N("Content-Type: ") \o JoinUnits([i \in DOMAIN types |-> types[i][2]], N(", ")) \o <<13, 10>> ELSE ConcatMap(types, LAMBDA x : N("Content-Type: ") \o x[2] \o <<13, 10>>)
      charset == N("<meta charset=utf-8>\n<script>document.write(document.characterSet)</script>")
      dictionary == N("/fetch/compression-dictionary/resources/")
  IN CASE isIn(N("metadata")) -> ServerMetadataPages(request, store, q, Name(N("metadata")))
       [] isIn(N("range")) -> ServerRanges(request, store, q, Name(N("range")))
       [] Is(N("content-type/resources/content-type.py")) -> ServerRawText(store, N("X-Content-Type-Options: nosniff\r\n") \o lines \o ServerSized(content), content)
       [] path = N("/mimesniff/mime-types/resources/mime-charset.py") -> ServerRawText(store, ServerSized(charset) \o N("\r\nContent-Type: ") \o Given(N("type"), <<>>), charset)
       [] Is(N("content-length/resources/content-length.py")) ->
            ServerRawText(store, N("Content-Type: text/plain;charset=UTF-8\r\n") \o Given(N("length"), <<>>), N("Fact: this is really forty-two bytes long."))
       [] Is(N("h1-parsing/resources/message.py")) -> ServerRaw(store, Given(N("message"), <<>>))
       [] Is(N("h1-parsing/resources/status-code.py")) -> ServerRaw(store, N("HTTP/1.1 ") \o Given(N("input"), <<>>) \o N("\nheader-parsing: is sad\n"))
       [] Is(N("h1-parsing/resources/document-with-0x00-in-header.py")) -> ServerReply(store, 200, ServerHtml \o <<<<N("Custom"), <<0>>>>>>, N("<!doctype html><script>top.frameLoaded=true</script><b>This is a document.</b>"))
       [] Is(N("h1-parsing/resources/script-with-0x00-in-header.py")) -> ServerReply(store, 200, ServerScript \o <<<<N("Custom"), <<0>>>>>>, N("var thisIsJavaScript = 0"))
       [] Is(N("redirect-navigate/302-found-post-handler.py")) ->
            IF request.method = N("POST") THEN ServerReply(store, 302, <<<<N("Location"), WebWriteUrlWithout(request.url)>>>>, <<>>) ELSE ServerReply(store, 200, ServerPlain, IF request.method = N("GET") THEN N("OK") ELSE N("FAIL"))
       [] path = N("/content-dpr/resources/dpr.py") ->
            ServerReply(store, 200, ServerStar \o <<<<N("Content-Type"), Given(N("mimeType"), <<>>)>>, <<N("Content-DPR"), Given(N("dpr"), <<>>)>>>> \o ServerIf(Given(N("double"), Absent) # Absent, N("Content-DPR"), Given(N("double"), <<>>)),
                        ServerText(N("/content-dpr/resources/") \o Given(N("name"), <<>>)))
       [] path = dictionary \o N("clear-site-data.py") -> ServerReply(store, 200, ServerHtml \o <<<<N("Clear-Site-Data"), <<34>> \o Given(N("directive"), <<>>) \o <<34>>>>>>, N("OK"))
       [] OTHER -> ServerSniffing(request, store, q, path)
