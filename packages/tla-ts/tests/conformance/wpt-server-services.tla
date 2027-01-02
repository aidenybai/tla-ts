\* The handlers of service-workers/**/*.py.
ServerNoCache == <<<<N("Cache-Control"), N("no-cache, must-revalidate")>>, <<N("Pragma"), N("no-cache")>>>>
ServerJavaScript == <<<<N("Content-Type"), N("application/javascript")>>>>
\* The text of a file of the suite. The one of a handler has .txt after its name.
ServerText(path) == LET file == WebResource(ServerOrigin \o path) IN IF file = Absent THEN WebStopWhere("a fetch of " \o WebText(ServerOrigin \o path) \o ", which the page's host doesn't have") ELSE WebAnswerFile(file).bytes
\* The part of a text between two others, the first of which starts after a third.
ServerBetween(text, mark, start, end) ==
  LET from == FetchFind(text, start, FetchFind(text, mark, 1)) + Len(start) IN SubSeq(text, from, FetchFind(text, end, from) - 1)
ServerFolder(path) == LET parts == WebSplitOn(path, 47) IN JoinUnits([i \in 1..(Len(parts) - 1) |-> parts[i]], <<47>>) \o <<47>>
ServerSwap(text, sought, given) ==
  LET at == FetchFind(text, sought, 1) IN IF at = 0 THEN text ELSE SubSeq(text, 1, at - 1) \o given \o ServerSwap(WebFrom(text, at + Len(sought)), sought, given)
\* Calls a handler with the store that has counted the request and with that count, which stands for the time or a random number.
ServerStamped(store, Run(_, _)) ==
  LET token == N("services stamp")
      count == ServerKnown(store, token, [count |-> 0]).count + 1
  IN Run(ServerMark(store, token, [count |-> count]), N("1767225600.") \o IntUnits(100000 + count))
\* The same for how often a token has come.
ServerVisits(store, token, Run(_, _)) ==
  LET count == ServerKnown(store, token, [count |-> 0]).count + 1 IN Run(ServerMark(store, token, [count |-> count]), count)
ServerAccess(q) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      origins == IF Given(N("ACAOrigin")) = Absent THEN <<>> ELSE WebSplitOn(Given(N("ACAOrigin")), 44)
      One(name, header) == ServerIf(Given(name) # Absent, header, Given(name))
  IN [i \in DOMAIN origins |-> <<N("Access-Control-Allow-Origin"), origins[i]>>] \o One(N("ACAHeaders"), N("Access-Control-Allow-Headers")) \o One(N("ACAMethods"), N("Access-Control-Allow-Methods"))
     \o One(N("ACACredentials"), N("Access-Control-Allow-Credentials")) \o One(N("ACEHeaders"), N("Access-Control-Expose-Headers"))
ServerJsonOf(pairs) == <<123>> \o JoinUnits([i \in DOMAIN pairs |-> ServerQuote(pairs[i][1]) \o N(": ") \o pairs[i][2]], N(", ")) \o <<125>>
ServerAccessControl(request, store, q, path) ==
  LET HasPair(name) == ServerFirst(q, name, Absent) # Absent
      list == <<<<N("X-ServiceWorker-ServerHeader"), N("SetInTheServer")>>>> \o ServerAccess(q)
      user == ServerUser(request)
      isPlain == user = Absent
      cookie == ServerCookie(request, N("cookie"))
      mime == MimeParse(ServerHeader(request, N("content-type"), <<>>))
      isParts == IF mime = Absent THEN FALSE ELSE MimeEssence(mime) = N("multipart/form-data")
      parts == IF isParts THEN FetchParts(request.body, <<45, 45>> \o MimeParameter(mime, N("boundary")), 1, <<>>) ELSE <<>>
      form == IF mime = Absent \/ isParts THEN <<>> ELSE IF MimeEssence(mime) = N("application/x-www-form-urlencoded") THEN WebParseForm(request.body) ELSE <<>>
      Quoted(units) == <<34>> \o ConcatMap(units, LAMBDA c : CASE c \in {34, 92} -> <<92, c>> [] c = 10 -> N("\\n") [] c = 13 -> N("\\r") [] c = 9 -> N("\\t") [] c < 32 \/ c > 126 -> N("\\u00") \o (IF c < 16 THEN <<48>> ELSE <<>>) \o WebHexText(c) [] OTHER -> <<c>>) \o <<34>>
      Pairs(pairs) == ServerJsonOf([i \in DOMAIN pairs |-> <<pairs[i][1], Quoted(pairs[i][2])>>])
      files == SelectSeq(parts, LAMBDA part : part.filename # Absent)
      plain == SelectSeq(parts, LAMBDA part : part.filename = Absent)
      Shown(part) == ServerJsonOf(<<<<N("key"), Quoted(part.name)>>, <<N("name"), Quoted(part.filename)>>, <<N("type"), IF part.type = Absent THEN N("null") ELSE Quoted(part.type)>>, <<N("error"), <<48>>>>,
                                    <<N("size"), IntUnits(Len(part.bytes))>>, <<N("content"), Quoted(part.bytes)>>>>)
      data == <<<<N("jsonpResult"), Quoted(N("success"))>>, <<N("method"), Quoted(request.method)>>, <<N("headers"), ServerHeadersJson(request)>>, <<N("body"), Quoted(request.body)>>,
                <<N("files"), <<91>> \o JoinUnits([i \in DOMAIN files |-> Shown(files[i])], N(", ")) \o <<93>>>>, <<N("GET"), Pairs(q)>>, <<N("POST"), Pairs([i \in DOMAIN plain |-> <<plain[i].name, plain[i].bytes>>] \o form)>>,
                <<N("username"), Quoted(IF isPlain THEN N("undefined") ELSE user[1])>>, <<N("password"), Quoted(IF isPlain THEN N("undefined") ELSE user[2])>>, <<N("cookie"), Quoted(IF cookie = Absent THEN N("undefined") ELSE cookie)>>>>
      picture == FromBase64(N("iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAAXNSR0IArs4c6QAAAARnQU1BAACxjwv8YQUAAAAJcEhZcwAADsQAAA7EAZUrDhsAAAAhSURBVDhPY3wro/KfgQLABKXJBqMGjBoAAqMGDLwBDAwAEsoCTFWunmQAAAAASUVORK5CYII="), "base64", "loose", 2147483647).bytes
  IN CASE (HasPair(N("Auth")) /\ isPlain) \/ HasPair(N("AuthFail")) -> ServerReply(store, 401, Append(list, <<N("WWW-Authenticate"), N("Basic realm=\"Restricted\"")>>), N("Authentication canceled"))
       [] HasPair(N("PNGIMAGE")) -> ServerReply(store, 200, Append(list, <<N("Content-Type"), N("image/png")>>), picture)
       [] HasPair(N("VIDEO")) -> Assert(FALSE, "tla-ts doesn't model a video of the service worker tests")
       [] OTHER -> ServerReply(store, 200, list, N("report( ") \o ServerJsonOf(data) \o N(" )"))
ServerUpdateWorker(store, q) ==
  LET mode == ServerFirst(q, N("Mode"), <<>>)
      target == ServerFirst(q, N("Redirect"), Absent)
      Answer(kept, count) ==
        LET Said(more) == N("/* ") \o IntUnits(count) \o N(" */ ") \o more
            Good(more) == ServerReply(kept, 200, ServerNoCache \o ServerJavaScript, Said(more))
        IN CASE count # 2 -> Good(<<>>)
             [] mode = N("bad_mime_type") -> ServerReply(kept, 200, ServerNoCache \o ServerHtml, Said(<<>>))
             [] mode = N("not_found") -> ServerReply(kept, 404, ServerPlain, N("Page not found"))
             [] mode = N("redirect") -> ServerReply(kept, 301, ServerNoCache \o ServerJavaScript \o <<<<N("Location"), IF target = Absent THEN N("empty.js") ELSE WebPercentDecode(target)>>>>, Said(<<>>))
             [] mode = N("syntax_error") -> Good(N("badsyntax(isbad;"))
             [] mode = N("throw_install") -> Good(N("addEventListener('install', function(e) { throw new Error('boom'); });"))
             [] OTHER -> Good(<<>>)
  IN ServerVisits(store, ServerFirst(q, N("Key"), <<>>), Answer)
ServerMalformed(query) ==
  CASE query = N("parse-error") -> N("var foo = function() {;")
    [] query = N("undefined-error") -> N("foo.bar = 42;")
    [] query = N("uncaught-exception") -> N("throw new DOMException(\"AbortError\");")
    [] query = N("caught-exception") -> N("try { throw new Error; } catch(e) {}")
    [] query = N("import-malformed-script") -> N("importScripts(\"malformed-worker.py?parse-error\");")
    [] query = N("import-no-such-script") -> N("importScripts(\"no-such-script.js\");")
    [] query = N("top-level-await") -> N("await Promise.resolve(1);")
    [] query = N("instantiation-error") -> N("import nonexistent from \"./imported-module-script.js\";")
    [] OTHER -> N("import nonexistent from \"./imported-module-script.js\"; await Promise.resolve(1);")
ServerByteCheck(store, q) ==
  LET Given(name) == ServerFirst(q, name, <<>>)
      address == N("'") \o Given(N("path")) \o N("bytecheck-worker-imported-script.py") \o (IF Given(N("imported")) = N("time") THEN N("?imported=time") ELSE <<>>) \o N("'")
      Answer(kept, stamp) ==
        ServerReply(kept, 200, Append(ServerJavaScript, <<N("Cache-Control"), N("max-age=0")>>),
                    N("\n// ") \o (IF Given(N("main")) = N("time") THEN stamp ELSE N("default")) \o <<10>> \o (IF Given(N("type")) = N("module") THEN N("import ") \o address \o N(";\n") ELSE N("importScripts(") \o address \o N(");\n")))
  IN ServerStamped(store, Answer)
ServerSoftUpdate(request, store, q) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      known == ServerFirst(store, token, <<>>)
      Shown(name) == LET value == ServerHeader(request, name, Absent) IN IF value = Absent THEN N("null") ELSE ServerQuote(value)
      record == ServerJsonOf(<<<<N("url"), ServerQuote(WebWriteUrl(request.url))>>, <<N("service-worker"), Shown(N("service-worker"))>>, <<N("sec-fetch-dest"), Shown(N("sec-fetch-dest"))>>,
                               <<N("sec-fetch-mode"), Shown(N("sec-fetch-mode"))>>, <<N("sec-fetch-site"), Shown(N("sec-fetch-site"))>>>>)
      kind == ServerFirst(q, N("kind"), N("classic"))
      address == N("'./soft-update-fetch-metadata.py?token=") \o ServerFirst(q, N("importtoken"), <<>>) \o N("&kind=imported'")
      event == N("onfetch = e => { e.request; };\n")
      body == CASE kind = N("imported") -> N("// Imported script.\n") [] kind = N("classic-with-import") -> N("importScripts(") \o address \o N(");\n") \o event
                [] kind = N("module-with-import") -> N("import ") \o address \o N(";\n") \o event [] OTHER -> event
      fresh == <<<<N("Cache-Control"), N("no-store")>>>>
  IN IF ServerFirst(q, N("get_records"), Absent) # Absent THEN ServerReply(store, 200, Append(fresh, <<N("Content-Type"), N("application/json")>>), <<91>> \o JoinUnits(known, <<44>>) \o <<93>>)
     ELSE ServerReply(ServerMark(store, token, Append(known, record)), 200, fresh \o ServerScript, body)
ServerPreloadScope(request, store, q, name) ==
  LET type == ServerFirst(q, N("type"), <<>>)
      hello == <<<<N("Custom-Header"), N("hello")>>>>
      To(url, list) == ServerReply(store, 302, <<<<N("Location"), url>>>> \o list, <<>>)
      cookie == ServerFirst(q, N("cookie-name"), <<>>)
      sent == ServerCookie(request, cookie)
      isDropped == ServerFirst(q, N("drop"), <<>>) = N("1")
      names == [i \in DOMAIN request.list |-> WebUpper(request.list[i][1])]
      isBroken == ServerFirst(q, N("use_broken_body"), Absent) # Absent
  IN CASE name = N("cookie.py") ->
            ServerReply(store, 200, ServerHtml \o <<<<N("Set-Cookie"), cookie \o N("=1; Secure; SameSite=") \o ServerFirst(q, N("same-site"), <<>>) \o (IF isDropped THEN N("; Max-Age=0") ELSE <<>>)>>>>, IF sent = Absent THEN N("0") ELSE sent)
       [] name = N("request-headers-scope.py") ->
            ServerReply(store, 200, ServerHtml, ServerJsonOf([i \in DOMAIN names |-> <<names[i], <<91>> \o ServerQuote(request.list[i][2]) \o <<93>>>>]))
       [] name = N("chunked-encoding-scope.py") ->
            LET answer == ServerTell(store, 200, <<<<N("Content-type"), N("text/html; charset=UTF-8")>>, <<N("Transfer-encoding"), N("chunked")>>>>, <<>>)
            IN IF isBroken THEN ServerParts(answer, <<>>, 1, "error") ELSE ServerParts(answer, [i \in 1..10 |-> IntUnits(i - 1)], 1, "close")
       [] name = N("content-encoding-scope.py") ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("text/html; charset=UTF-8")>>, <<N("Content-Encoding"), N("gzip")>>>>,
                        <<31, 139, 8, 0, 0, 0, 0, 0, 0, 3, 243, 72, 205, 201, 201, 87, 8, 207, 47, 202, 73, 1, 0, 86, 177, 23, 74, 11, 0, 0, 0>>)
       [] name = N("redirect-scope.py") ->
            CASE ServerFirst(q, N("base"), Absent) # Absent -> ServerReply(store, 200, ServerHtml, N("OK"))
              [] type \in {N("normal"), N("redirect-to-scope3")} -> To(N("redirect-redirected.html"), hello)
              [] type = N("no-location") -> ServerReply(store, 302, ServerHtml \o hello, <<>>)
              [] type = N("no-location-with-body") -> ServerReply(store, 302, ServerHtml \o hello, N("<body>BODY</body>"))
              [] type = N("redirect-to-scope") -> To(N("redirect-scope.py?type=redirect-to-scope2"), <<>>)
              [] OTHER -> To(N("redirect-scope.py?type=redirect-to-scope3"), <<>>)
       [] type = N("redirect") -> To(N("redirect-redirected.html"), <<>>)
       \* The handler compares octets with a text here, which never are the same, and so it gives an empty answer.
       [] OTHER -> ServerReply(store, 200, <<>>, <<>>)
ServerServices(request, store, q) ==
  LET path == WebWritePath(request.url)
      parts == WebSplitOn(path, 47)
      name == parts[Len(parts)]
      folder == ServerFolder(path)
      Is(end) == path = N("/service-workers/") \o end
      HasPair(key) == ServerFirst(q, key, Absent) # Absent
      Given(key) == ServerFirst(q, key, <<>>)
      Good(list, text) == ServerReply(store, 200, list, text)
      Script(text) == Good(ServerJavaScript, text)
      Now(list, Text(_)) == ServerStamped(store, LAMBDA kept, stamp : ServerReply(kept, 200, list, Text(stamp)))
      Own(mark) == ServerBetween(ServerText(path \o N(".txt")), mark, N("\"\"\""), N("\"\"\""))
      Header(key) == ServerHeader(request, key, N("not set"))
      Filled(text, values) == LET pieces == ServerSwap(text, N("%s"), <<0>>) IN LET held == WebSplitOn(pieces, 0) IN ConcatMap([i \in DOMAIN held |-> i], LAMBDA i : held[i] \o (IF i = Len(held) THEN <<>> ELSE values[i]))
      template == Filled(ServerText(folder \o SubSeq(name, 1, Len(name) - 3) \o N(".js")), <<>>)
      isPlainQuery == request.url.query \notin {Empty, <<>>}
      query == IF isPlainQuery THEN request.url.query ELSE <<>>
      InQuery(units) == FetchFind(query, units, 1) # 0
      override == ServerCookie(request, N("vary-value-override"))
      vary == IF override = Absent THEN Given(N("vary")) ELSE override
      worker == ServerHeader(request, N("service-worker"), Absent)
      isWorker == worker = N("script")
      recovery == ServerCookie(request, N("update-recovery-mode"))
      directive == Given(N("directive"))
      kind == IF directive = N("default") THEN N("bodyDefault") ELSE IF directive = N("script") THEN N("bodyScript") ELSE N("bodyConnect")
      cookies == ServerCookies(request)
      aged == ServerJavaScript \o <<<<N("Cache-Control"), N("max-age=86400")>>, <<N("Last-Modified"), N("Thu, 01 Jan 2026 00:00:00 GMT")>>>>
      delay == ServerNumber(ServerFirst(q, N("ms"), N("500")))
      first == Given(N("classic_first")) = N("1")
      scoped == IF Is(N("service-worker/resources/scope2/import-scripts-echo.py")) THEN N(" (scope2/)") ELSE IF Is(N("service-worker/resources/subdir/import-scripts-echo.py")) THEN N(" (subdir/)") ELSE <<>>
      twice == N("// removed importScripts()")
  IN CASE Is(N("cache-storage/resources/fetch-status.py")) -> ServerReply(store, ServerNumber(Given(N("status"))), <<>>, <<>>)
       [] Is(N("cache-storage/resources/vary.py")) ->
            IF HasPair(N("clear-vary-value-override-cookie")) THEN ServerReply(store, 200, ServerSetCookie(N("vary-value-override"), Absent), N("vary cookie cleared"))
            ELSE IF Given(N("set-vary-value-override-cookie")) # <<>> THEN ServerReply(store, 200, ServerSetCookie(N("vary-value-override"), Given(N("set-vary-value-override-cookie"))), N("vary cookie set"))
            ELSE ServerReply(store, 200, ServerIf(vary # <<>>, N("vary"), vary), N("vary response"))
       [] FetchStarts(path, N("/service-workers/service-worker/navigation-preload/resources/")) -> ServerPreloadScope(request, store, q, name)
       [] Is(N("service-worker/ServiceWorkerGlobalScope/resources/update-worker.py")) ->
            Now(Append(ServerJavaScript, <<N("Cache-Control"), N("max-age: 0")>>), LAMBDA stamp : N("// ") \o stamp \o <<10>> \o ServerText(folder \o N("update-worker.js")))
       [] name \in {N("about-blank-replacement-frame.py"), N("about-blank-replacement-popup-frame.py"), N("about-blank-replacement-ping-frame.py")} ->
            Good(ServerHtml, IF HasPair(N("nested")) THEN N("failed: nested frame was not intercepted by the service worker") ELSE Own(N("return ([")))
       [] name = N("fetch-request-no-freshness-headers-script.py") -> Good(ServerScript \o <<<<N("ETag"), N("abc123")>>>>, N("/* empty script */"))
       [] name = N("import-scripts-get.py") -> Good(ServerNoCache \o ServerJavaScript, Given(N("output")) \o N(" = \"") \o Given(N("msg")) \o N("\";\n"))
       [] name = N("sandboxed-iframe-fetch-event-iframe.py") ->
            IF HasPair(N("test")) THEN Good(ServerHtml, ServerText(folder \o N("sample.js")))
            ELSE Good(ServerHtml \o ServerIf(HasPair(N("sandbox")), N("Content-Security-Policy"), N("sandbox ") \o Given(N("sandbox"))), ServerText(folder \o N("sandboxed-iframe-fetch-event-iframe.html")))
       [] name = N("404.py") -> ServerReply(store, 404, ServerPlain, N("Page not found"))
       [] name \in {N("test-request-mode-worker.py"), N("test-request-headers-worker.py")} ->
            Now(ServerScript \o <<<<N("ETag"), N("etag")>>>>, LAMBDA stamp : ServerSwap(ServerSwap(template, N("%HEADERS%"), ServerHeadersJson(request)), N("%UUID%"), stamp))
       [] name = N("request-headers.py") -> Good(<<<<N("Content-Type"), N("application/json")>>>>, ServerHeadersJson(request))
       [] name = N("import-mime-type-worker.py") -> Script(N("importScripts('./mime-type-worker.py") \o (IF HasPair(N("mime")) THEN N("?mime=") \o Given(N("mime")) ELSE <<>>) \o N("');"))
       [] name = N("mime-type-worker.py") -> Good(ServerIf(HasPair(N("mime")), N("Content-Type"), Given(N("mime"))), <<>>)
       [] name = N("update-claim-worker.py") -> Now(ServerJavaScript, LAMBDA stamp : Filled(ServerBetween(ServerText(path \o N(".txt")), N("script = u"), N("'''"), N("'''")), <<stamp>>))
       [] name = N("mint-new-worker.py") ->
            Now(ServerNoCache \o ServerJavaScript, LAMBDA stamp : N("/* ") \o stamp \o N(" */ ") \o (IF HasPair(N("skip-waiting")) THEN N("skipWaiting();") ELSE <<>>) \o <<32>> \o ServerBetween(ServerText(path \o N(".txt")), N("body = u"), N("'''"), N("'''")))
       [] name = N("bytecheck-worker-imported-script.py") ->
            Now(ServerJavaScript \o ServerStar \o <<<<N("Cache-Control"), N("max-age=0")>>>>, LAMBDA stamp : N("\n    // ") \o (IF Given(N("imported")) = N("time") THEN stamp ELSE N("default")) \o N("\n    "))
       [] name = N("bytecheck-worker.py") -> ServerByteCheck(store, q)
       [] name = N("fetch-access-control.py") -> ServerAccessControl(request, store, q, path)
       [] name = N("update-missing-import-scripts-main-worker.py") ->
            ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, ServerJavaScript, N("importScripts(\"./update-missing-import-scripts-imported-worker.py?key=") \o Given(N("key")) \o N("\")")), LAMBDA kept : ServerReply(kept, 200, ServerJavaScript, twice))
       [] name = N("update-missing-import-scripts-imported-worker.py") ->
            ServerTwice(store, N("imported ") \o Given(N("key")), LAMBDA kept : ServerReply(kept, 200, ServerJavaScript, N("// initial script")), LAMBDA kept : ServerReply(kept, 404, <<>>, N("Not found")))
       [] name = N("update-registration-with-type.py") ->
            LET Body(isClassic) == Own(IF isClassic THEN N("def classic_script") ELSE N("def module_script"))
                list == ServerJavaScript \o <<<<N("Pragma"), N("no-store")>>, <<N("Cache-Control"), N("no-store")>>>>
            IN ServerTwice(store, Given(N("key")), LAMBDA kept : ServerReply(kept, 200, list, Body(first)), LAMBDA kept : ServerReply(kept, 200, list, Body(~first)))
       [] name = N("invalid-chunked-encoding.py") -> ServerParts(ServerTell(store, 200, Append(ServerJavaScript, <<N("Transfer-encoding"), N("chunked")>>), <<>>), <<>>, 1, "error")
       [] name = N("invalid-chunked-encoding-with-flush.py") -> ServerWait(ServerParts(ServerTell(store, 200, Append(ServerJavaScript, <<N("Transfer-encoding"), N("chunked")>>), <<>>), <<>>, 1, "error"), 1000)
       [] name = N("import-scripts-version.py") -> ServerWait(Now(ServerNoCache \o ServerJavaScript, LAMBDA stamp : N("version = \"") \o stamp \o N("\";\n")), 100)
       [] name = N("echo-content.py") ->
            Good(<<<<N("X-Request-Method"), request.method>>, <<N("X-Request-Content-Length"), ServerHeader(request, N("content-length"), N("NO"))>>, <<N("X-Request-Content-Type"), ServerHeader(request, N("content-type"), N("NO"))>>>> \o ServerPlain, request.body)
       [] name = N("redirect.py") -> ServerReply(store, ServerNumber(ServerFirst(q, N("Status"), N("302"))), <<<<N("Location"), Given(N("Redirect"))>>>> \o ServerAccess(q), <<>>)
       [] name = N("service-worker-csp-worker.py") ->
            Good(Append(ServerJavaScript, <<N("Content-Security-Policy"), directive \o N("-src 'self'")>>), ServerBetween(ServerText(path \o N(".txt")), kind \o N(" = b"), N("'''"), N("'''")))
       [] name = N("update_shell.py") -> Now(ServerNoCache \o ServerJavaScript, LAMBDA stamp : N("// ") \o stamp \o <<10>> \o (IF HasPair(N("filename")) THEN ServerText(folder \o Given(N("filename"))) ELSE <<>>))
       [] name = N("update-max-aged-worker-imported-script.py") -> Now(aged, LAMBDA stamp : N("const importTime = ") \o stamp \o <<59>>)
       [] name = N("update-max-aged-worker.py") ->
            Now(aged, LAMBDA stamp : N("const mainTime = ") \o stamp \o N(";\nconst testName = ") \o ServerQuote(Given(N("test"))) \o N(";\nimportScripts('update-max-aged-worker-imported-script.py');\naddEventListener('message', event => { event.source.postMessage({ mainTime, importTime, test: ")
                       \o ServerQuote(Given(N("test"))) \o N(" }); });"))
       [] name \in {N("navigation-redirect-scope1.py"), N("navigation-redirect-scope2.py"), N("navigation-redirect-out-scope.py")} ->
            IF HasPair(N("url")) THEN ServerReply(store, 302, <<<<N("Location"), Given(N("url"))>>>>, <<>>)
            ELSE ServerReply(store, IF HasPair(N("noLocationRedirect")) THEN 302 ELSE 200, ServerHtml, ServerBetween(ServerText(path \o N(".txt")), N("return status"), N("'''"), N("'''")))
       [] name = N("update-during-installation-worker.py") -> Now(Append(ServerJavaScript, <<N("Cache-Control"), N("max-age=0")>>), LAMBDA stamp : N("// ") \o stamp \o N("\nimportScripts('update-during-installation-worker.js');"))
       [] name = N("import-echo-cookie-worker-module.py") -> Good(ServerScript, N("import './echo-cookie-worker.py?key=") \o Given(N("key")) \o <<39>>)
       [] name = N("trickle.py") -> ServerWait(ServerParts(ServerTell(store, 200, ServerPlain, <<>>), [i \in 1..ServerNumber(ServerFirst(q, N("count"), N("50"))) |-> N("TEST_TRICKLE\n")], delay, "close"), delay)
       [] name = N("soft-update-fetch-metadata.py") -> ServerSoftUpdate(request, store, q)
       [] name = N("navigation-headers-server.py") -> Good(ServerHtml, Filled(Own(N("return b")), <<Header(N("origin")), Header(N("referer")), Header(N("sec-fetch-site")), Header(N("sec-fetch-mode")), Header(N("sec-fetch-dest"))>>))
       [] name = N("navigation-referrer-server.py") ->
            LET how == IF HasPair(N("click")) THEN N("click") ELSE N("assign") IN
            IF HasPair(N("click")) \/ HasPair(N("assign")) THEN Good(ServerHtml, Filled(Own(N("return b\"\"\"<!DOCTYPE")), <<ServerEscape(Given(how)), how>>)) ELSE Good(ServerHtml, Filled(Own(N("return b")), <<ServerQuote(Header(N("referer")))>>))
       [] name = N("notification_icon.py") -> Good(IF HasPair(N("set-cookie-notification")) THEN ServerSetCookie(N("notification"), Given(N("set-cookie-notification"))) ELSE <<>>, N("not really an icon"))
       [] name = N("multipart-image.py") ->
            LET Part(file) == N("Content-Type: image/png\r\n\r\n") \o ServerText(N("/images/") \o file) \o N("--cutHere") IN
            Good(<<<<N("Content-Type"), N("multipart/x-mixed-replace; boundary=cutHere")>>>> \o (IF HasPair(N("approvecors")) THEN ServerStar ELSE <<>>), Part(N("red.png")) \o Part(N("red-16x16.png")))
       [] name = N("success.py") -> Good(ServerAccess(SelectSeq(q, LAMBDA pair : pair[1] = N("ACAOrigin"))), N("{ \"result\": \"success\" }"))
       [] name = N("update-worker.py") -> ServerUpdateWorker(store, q)
       [] name = N("update-recovery-worker.py") ->
            Good(ServerNoCache \o ServerJavaScript \o (IF recovery = Absent THEN ServerSetCookie(N("update-recovery-mode"), N("bad")) ELSE IF recovery = N("bad") THEN ServerSetCookie(N("update-recovery-mode"), Absent) ELSE <<>>),
                 IF recovery = Absent THEN N("addEventListener('fetch', function(e) { e.respondWith(Promise.reject()); });") ELSE <<>>)
       [] name = N("echo-cookie-worker.py") ->
            LET Answer(kept, count) == ServerReply(kept, 200, ServerScript, N("\n// ") \o IntUnits(count) \o N("\nself.addEventListener('message', e => {\n  e.source.postMessage({")
                                         \o JoinUnits([i \in DOMAIN cookies |-> <<34>> \o cookies[i][1] \o N("\": \"") \o cookies[i][2] \o <<34>>], <<44>>) \o N("})\n});"))
            IN ServerVisits(store, Given(N("key")), Answer)
       [] name = N("update-fetch-worker.py") -> Now(ServerNoCache \o ServerJavaScript, LAMBDA stamp : N("/* ") \o stamp \o N(" */ self.onfetch = (event) => { event.respondWith(fetch(event.request)); };"))
       [] name = N("fetch-with-body-worker.py") -> IF request.body = <<>> THEN ServerReply(store, 400, <<>>, N("NO BODY")) ELSE Good(<<>>, N("BODY"))
       [] name = N("import-scripts-echo.py") -> Good(ServerNoCache \o ServerJavaScript, N("echo_output = \"") \o Given(N("msg")) \o scoped \o N("\";\n"))
       [] name = N("worker_interception_redirect_webworker.py") ->
            Good(ServerScript, ServerSwap(ServerText(N("/service-workers/service-worker/resources/worker-interception-redirect-webworker.js")), N("%GREETING_TEXT%"), Given(N("greeting"))))
       [] name = N("direct.py") ->
            LET text == N("Network with ") \o request.method \o N(" request")
                answer == IF InQuery(N("server_no_content")) THEN ServerReply(store, 204, ServerPlain, text) ELSE IF InQuery(N("server_not_found")) THEN ServerReply(store, 404, ServerPlain, N("Not Found")) ELSE Good(ServerPlain, text)
            IN IF InQuery(N("server_slow")) THEN ServerWait(answer, 200) ELSE answer
       [] name = N("update-worker-from-file.py") ->
            ServerVisits(store, Given(N("Key")), LAMBDA kept, count : ServerReply(kept, 200, ServerNoCache \o ServerJavaScript, ServerText(folder \o Given(IF count = 1 THEN N("First") ELSE N("Second")))))
       [] name = N("navigation-redirect-body.py") ->
            IF request.method = N("POST") THEN ServerReply(store, 302, <<<<N("Location"), N("./navigation-redirect-body.py?redirect")>>>>, <<>>) ELSE Good(ServerPlain, path \o (IF isPlainQuery THEN <<63>> \o query ELSE <<>>))
       [] name = N("server-timing.py") ->
            LET list == <<<<N("Content-Type"), N("image/png")>>, <<N("Server-Timing"), N("metric;dur=123.4;desc=\"description\"")>>>> \o ServerIf(HasPair(N("tao")), N("Timing-Allow-Origin"), <<42>>)
                        \o (IF HasPair(N("cors")) THEN ServerStar \o <<<<N("Access-Control-Expose-Headers"), N("Server-Timing, Timing-Allow-Origin")>>>> ELSE <<>>)
            IN IF HasPair(N("redirect")) THEN ServerReply(store, 302, Append(list, <<N("Location"), Given(N("redirect"))>>), <<>>)
               ELSE Good(list, FromBase64(N("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="), "base64", "loose", 2147483647).bytes)
       [] name = N("static-router-race-network-no-response.py") ->
            LET token == Given(N("token"))
                count == ServerKnown(store, token, [count |-> 0]).count
                fresh == <<<<N("Cache-Control"), N("no-store")>>>>
                kept == ServerMark(store, token, [count |-> count + 1])
                answer == IF HasPair(N("redirect")) THEN ServerReply(kept, 302, Append(fresh, <<N("Location"), N("/common/text-plain.txt")>>), <<>>) ELSE ServerReply(kept, 404, fresh \o ServerPlain, N("Not found"))
            IN IF HasPair(N("count")) THEN Good(fresh \o ServerPlain, IntUnits(count)) ELSE IF HasPair(N("server_slow")) THEN ServerWait(answer, 200) ELSE answer
       [] name = N("service-worker-header.py") ->
            IF (HasPair(N("header")) /\ ~isWorker) \/ (HasPair(N("no-header")) /\ isWorker) THEN ServerReply(store, 400, ServerPlain, N("Bad Request"))
            ELSE Good(ServerNoCache \o ServerJavaScript, N("/* This is a service worker script */\n") \o (IF HasPair(N("import")) THEN N("importScripts('") \o Given(N("import")) \o N("');") ELSE <<>>))
       [] name = N("update-nocookie-worker.py") -> Now(ServerNoCache \o ServerJavaScript, LAMBDA stamp : N("// ") \o stamp)
       [] name = N("malformed-worker.py") -> Script(ServerMalformed(query))
       [] OTHER -> [response |-> Absent, store |-> store]
