\* The handlers of preload/resources/*.py.
ServerPreloads(request, store, q, path) ==
  LET name == WebFrom(path, 20)
      Given(field) == ServerFirst(q, field, <<>>)
      IsGiven(field) == ServerFirst(q, field, Absent) # Absent
      key == Given(N("key"))
      kept == ServerFirst(store, key, Absent)
      origin == ServerHeader(request, N("origin"), Absent)
      open == <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
      shared == <<N("Access-Control-Allow-Credentials"), N("true")>>
      from == IF origin = Absent THEN <<>> ELSE <<<<N("Access-Control-Allow-Origin"), origin>>, shared>>
      Kept(value) == Append(ServerDrop(store, key), <<key, value>>)
      type == <<<<N("Content-Type"), Given(N("type"))>>>>
      linked == ServerIf(IsGiven(N("link")), N("Link"), Given(N("link")))
      \* preload-count.py keeps its count under a key of its own.
      counter == N("preload-count")
      count == ServerFirst(store, counter, 0)
      uuid == Given(N("uuid"))
      file == Given(N("file"))
      slashes == {i \in DOMAIN file : file[i] = 47}
      base == IF slashes = {} THEN file ELSE WebFrom(file, 1 + CHOOSE i \in slashes : \A k \in slashes : k <= i)
      isInfo == Given(N("mode")) = N("info")
      requests == IF kept = Absent THEN <<>> ELSE kept
      asked == N("{\"headers\": ") \o ServerHeadersJson(request) \o N(", \"url\": ") \o ServerQuote(WebWriteUrl(request.url)) \o <<125>>
      info == ServerIf(~IsGiven(N("cors")) \/ isInfo, N("Access-Control-Allow-Origin"), <<42>>)
      status == ServerNumber(ServerFirst(q, N("status"), N("200")))
      cached == info \o <<<<N("Content-Type"), ServerFirst(q, N("type"), N("text/plain"))>>, <<N("Cache-Control"), ServerFirst(q, N("cache-control"), N("max-age: 604800"))>>>>
      module == ServerScript \o ServerFresh
      isBlocked == IsGiven(N("block")) /\ ServerFirst(store, uuid, Absent) = Absent /\ request.waited < 30000
      freed == IF IsGiven(N("block")) THEN ServerDrop(store, uuid) ELSE store
      served == ServerReply(freed, 200, module, CASE IsGiven(N("syntaxerror")) -> N("if (") [] IsGiven(N("import")) -> N("import ") \o ServerQuote(Given(N("import"))) \o N(";\n") [] OTHER -> N("export default 1;\n"))
  IN CASE name = N("cross-origin-module.py") -> ServerReply(store, 200, ServerScript \o from \o ServerIf(origin # Absent, N("Timing-Allow-Origin"), origin), N("// Cross-origin module, nothing to see here"))
       [] name = N("echo-preload-header.py") ->
            IF IsGiven(N("file")) THEN ServerBeside(store, path, Given(N("file")), type \o open \o <<shared>> \o linked) ELSE ServerReply(store, 200, type \o open \o <<shared>> \o linked, Given(N("content")))
       [] name = N("echo-referrer.py") ->
            ServerReply(store, 200, open \o ServerScript, N("\n    window.referrers[\"") \o Given(N("uid")) \o N("\"] = \"") \o ServerHeader(request, N("referer"), <<>>) \o N("\";\n    "))
       [] name = N("echo-with-cors.py") -> ServerReply(store, 200, type \o from, Given(N("content")))
       [] name = N("link-header-referrer-policy.py") ->
            ServerBeside(store, path, Given(N("resource-name")), <<<<N("Link"), <<60>> \o Given(N("href")) \o N(">;rel=\"preload\";") \o Given(N("preload-policy")) \o N(";as=\"script\"")>>>>)
       [] name = N("prefetch-info.py") /\ isInfo -> ServerReply(Kept(requests), status, info \o <<<<N("Content-Type"), N("application/json")>>>>, <<91>> \o JoinUnits(requests, N(", ")) \o <<93>>)
       [] name = N("prefetch-info.py") ->
            IF IsGiven(N("file")) THEN ServerBeside(Kept(Append(requests, asked)), path, base, cached) ELSE ServerReply(Kept(Append(requests, asked)), status, cached, ServerFirst(q, N("content"), N("123")))
       [] name = N("preload-count.py") ->
            IF Given(N("action")) = N("result") THEN ServerReply(ServerDrop(store, counter), 200, ServerScript, N("preloadCount = ") \o IntUnits(count) \o <<59>>)
            ELSE ServerReply(Append(ServerDrop(store, counter), <<counter, count + 1>>), 404, ServerHtml, N("No entry is found"))
       [] name = N("preload-module.py") ->
            IF IsGiven(N("release")) THEN ServerReply(Append(ServerDrop(store, uuid), <<uuid, N("True")>>), 200, module, <<>>)
            ELSE IF isBlocked THEN [store |-> store, response |-> [isHeld |-> TRUE] @@ served.response] ELSE served
       [] name = N("stash-put.py") ->
            IF request.method = N("OPTIONS") THEN ServerReply(store, 200, open \o ServerMethods(<<42>>) \o ServerHeaders(<<42>>), N("done")) ELSE ServerReply(Kept(ServerFirst(q, N("value"), N("value"))), 200, ServerHtml \o open, N("done"))
       [] name = N("stash-read.py") -> ServerReply(ServerDrop(store, key), 200, ServerHtml, requests)
       [] name = N("stash-referrer.py") ->
            IF Given(N("operation")) = N("put") THEN ServerReply(Kept(ServerHeader(request, N("referer"), N("NO-REFERER"))), 200, ServerHtml \o open, N("Added value to stash")) ELSE ServerReply(ServerDrop(store, key), 200, ServerHtml \o open, requests)
       [] name = N("stash-take.py") -> ServerReply(ServerDrop(store, key), IF kept = Absent THEN 404 ELSE 200, open \o <<<<N("Content-Type"), N("application/json")>>>>, IF kept = Absent THEN N("\"No entry is found\"") ELSE ServerQuote(kept))
       [] name = N("stash-url.py") -> ServerReply(Kept(WebWriteUrl(request.url)), 200, <<<<N("Content-Type"), N("application/json")>>>> \o ServerFresh, N("{\"ok\": true}"))
       [] OTHER -> [response |-> Absent, store |-> store]
\* stylesheet.py counts how often it was asked for a sheet, and stash.py keeps what a page posts.
ServerSheetCount(request, store, q, path) ==
  LET isSheet == path[2] = 104
      key == ServerFirst(q, IF isSheet THEN N("id") ELSE N("key"), <<>>)
      kept == ServerFirst(store, key, Absent)
      count == IF kept = Absent THEN 0 ELSE ServerNumber(kept)
      Keep(value) == Append(ServerDrop(store, key), <<key, value>>)
  IN CASE ~isSheet /\ request.method = N("POST") -> ServerReply(Keep(request.body), 200, ServerHtml, N("ok"))
       [] ~isSheet -> ServerReply(ServerDrop(store, key), 200, ServerHtml, IF kept = Absent THEN <<>> ELSE kept)
       [] ServerFirst(q, N("count"), Absent) # Absent -> ServerReply(ServerDrop(store, key), 200, ServerHtml, IntUnits(count))
       [] OTHER -> ServerReply(Keep(IntUnits(count + 1)), 200, <<<<N("Content-Type"), N("text/css")>>>>, N("body {color: red;}"))
\* the-link-element/resources/css.py, whose answer may have no type.
ServerSheetTyped(store, q) ==
  LET type == ServerFirst(q, N("content_type"), Absent)
      HasField(name) == ServerFirst(q, name, Absent) # Absent
  IN ServerReply(store, 200, ServerIf(type # Absent, N("Content-Type"), type) \o ServerIf(HasField(N("nosniff")), N("X-Content-Type-Options"), N("nosniff")) \o ServerIf(HasField(N("cors")), N("Access-Control-Allow-Origin"), <<42>>), N("body { background:red }"))
