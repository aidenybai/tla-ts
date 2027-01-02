\* The handlers that lie in the folders of html.
\* A handler that keeps a text for a token once (a second one is an error), and gives it back once.
ServerKeep(store, token, text, answer) == IF ServerFirst(store, token, Absent) # Absent THEN ServerReply(store, 500, <<>>, <<>>) ELSE ServerReply(Append(store, <<token, text>>), 200, <<>>, answer)
ServerTaken(store, token) == ServerReply(ServerDrop(store, token), 200, <<>>, ServerFirst(store, token, <<>>))
\* The value of a query's q as the URL has it.
ServerRawValue(request) == LET query == request.url.query IN LET from == WebFrom(query, FetchFind(query, N("q="), 1) + 2) IN SubSeq(from, 1, WebFirstOf(from, {38}, 1) - 1)
\* A speculative fetch's headers, by which a test compares it with the one that the parser makes.
ServerSpeculated(request, store, q) ==
  LET token == ServerFirst(q, N("uuid"), <<>>)
      query == request.url.query
      check == N("&encodingcheck=")
      told == SelectSeq(request.list, LAMBDA x : WebLower(x[1]) \in {N("origin"), N("accept"), N("referer")})
  IN IF ServerFirst(q, N("action"), <<>>) # N("put") THEN ServerTaken(store, token)
     ELSE ServerKeep(store, token, JoinUnits(<<N("param-encodingcheck: ") \o WebFrom(query, FetchFind(query, check, 1) + Len(check))>> \o [i \in DOMAIN told |-> told[i][1] \o N(": ") \o told[i][2]], <<13, 10>>), <<>>)
\* The resources of html/infrastructure/urls/resolving-urls/query-encoding.
ServerEncoded(request, store, q) ==
  LET raw == ServerRawValue(request)
      type == ServerFirst(q, N("type"), <<>>)
      encoding == ServerFirst(q, N("encoding"), <<>>)
      Typed(mime, bytes) == ServerReply(store, 200, <<<<N("Content-Type"), mime>>>>, bytes)
      Script(text) == Typed(N("text/javascript; charset=") \o encoding, ServerSwap(text, N("%s"), encoding))
      size == CASE raw \in {N("%E5"), N("%26%23229%3B")} -> 1 [] raw = N("%C3%A5") -> 2 [] raw = N("%3F") -> 3 [] OTHER -> 4
      picture == <<N("green-1x1"), N("green-2x2"), N("green-16x16"), N("green-256x256")>>[size]
      film == <<N("A4"), N("movie_5"), N("green-at-15"), N("movie_300")>>[size]
      extension == ServerFirst(q, N("ext"), <<>>)
  IN CASE type = N("html") -> Typed(N("text/html; charset=utf-8"), raw)
       [] type = N("css") -> Typed(N("text/css; charset=utf-8"), N("#test::before { content:'") \o raw \o N("' }"))
       [] type = N("js") -> Typed(N("text/javascript; charset=utf-8"), ServerFirst(q, N("var"), <<>>) \o N(" = '") \o raw \o N("';"))
       [] type = N("worker") -> Typed(N("text/javascript"), N("postMessage('") \o raw \o N("'); close();"))
       [] type = N("sharedworker") -> Typed(N("text/javascript"), N("onconnect = function(e) { e.source.postMessage('") \o raw \o N("'); close(); };"))
       [] type = N("worker_importScripts") ->
            Script(N("try {\nvar x = 'importScripts failed to run';\nimportScripts('?q=\\u00E5&type=js&var=x&encoding=%s');\npostMessage(x);\nclose();\n} catch(ex) {\npostMessage(String(ex));\n}"))
       [] type = N("worker_worker") ->
            Script(N("try {\nvar worker = new Worker('?q=\\u00E5&type=worker&encoding=%s');\nworker.onmessage = function(e) {\npostMessage(e.data);\nclose();\n};\n} catch(ex) {\npostMessage(String(ex));\n}"))
       [] type = N("sharedworker_importScripts") ->
            Script(N("var x = 'importScripts failed to run';\nonconnect = function(e) {\nvar connect_port = e.source;\ntry {\nimportScripts('?q=\\u00E5&type=js&var=x&encoding=%s');\nconnect_port.postMessage(x);\nclose();\n")
                   \o N("} catch(ex) {\nconnect_port.postMessage(String(ex));\n}\n};"))
       [] type = N("sharedworker_worker") ->
            Script(N("onconnect = function(e) {\nvar connect_port = e.source;\ntry {\nvar worker = new Worker('?q=\\u00E5&type=worker&encoding=%s');\nworker.onmessage = function(e) {\nconnect_port.postMessage(e.data);\nclose();\n")
                   \o N("};\n} catch(ex) {\nconnect_port.postMessage(String(ex));\n}\n};"))
       [] type = N("eventstream") -> Typed(N("text/event-stream"), N("data: ") \o raw \o N("\n\n"))
       [] type = N("svg") -> Typed(N("image/svg+xml"), N("<svg xmlns='http://www.w3.org/2000/svg'>") \o raw \o N("</svg>"))
       [] type = N("xmlstylesheet_css") ->
            Typed(N("application/xhtml+xml; charset=") \o encoding, N("<?xml-stylesheet href=\"?q=&#x00E5;&amp;type=css&amp;encoding=") \o encoding \o N("\"?><html xmlns=\"http://www.w3.org/1999/xhtml\"/>"))
       [] type = N("png") -> Typed(N("image/png"), ServerText(N("/images/") \o picture \o N(".png")))
       [] type = N("video") -> Typed(N("video/") \o (IF extension = N("ogv") THEN N("ogg") ELSE extension), ServerText(N("/media/") \o film \o <<46>> \o extension))
       [] type = N("webvtt") -> Typed(N("text/vtt"), N("WEBVTT\n\n00:00:00.000 --> 00:00:01.000\n") \o raw)
       [] OTHER -> ServerReply(store, 200, <<>>, <<>>)
\* A token that stands once its file has come whole, which a cancelled download undoes.
ServerDownload(store, q) ==
  LET token == ServerFirst(q, N("token"), <<>>)
      wait == ServerFirst(q, N("finish-delay"), Absent)
      list == ServerHtml \o <<<<N("X-Content-Type-Options"), N("nosniff")>>>>
      kept == Append(ServerDrop(store, token), <<token, N("TOKEN_SET")>>)
      slow == ServerParts(ServerTell(kept, 200, list \o <<<<N("Content-Disposition"), N("attachment")>>>>, <<>>), [i \in 1..10 |-> <<10>>], ServerNumber(wait) \div 10, "close")
  IN CASE ServerFirst(q, N("verify-token"), Absent) # Absent -> ServerReply(ServerDrop(store, token), 200, list, ServerFirst(store, token, N("TOKEN_NOT_SET")))
       [] wait = Absent -> ServerReply(kept, 200, list, <<>>)
       [] OTHER -> [slow EXCEPT !.response.rest.gone = <<<<token, N("TOKEN_NOT_SET")>>>>]
\* Whether form-submission.py finds the body that it expects.
ServerIsSubmitted(request, q) ==
  LET type == ServerHeader(request, N("content-type"), <<>>)
      parts == SelectSeq(FetchParts(request.body, <<45, 45>> \o MimeParameter(MimeParse(type), N("boundary")), 1, <<>>), LAMBDA one : one.name = N("foo"))
      expected == ServerFirst(q, N("expected_body"), <<>>)
  IN CASE ServerFirst(q, N("query"), <<>>) # N("1") -> expected # <<>> /\ request.body = expected
       [] type = N("application/x-www-form-urlencoded") -> request.body = N("foo=bara")
       [] type = N("text/plain") -> request.body = N("qux=baz\r\n")
       [] OTHER -> IF parts = <<>> THEN FALSE ELSE parts[1].bytes = N("bar")
ServerHexDigits == N("0123456789abcdef")
ServerMarkup(request, store, q, path) ==
  LET Is(end) == Len(path) >= Len(end) /\ SubSeq(path, Len(path) - Len(end) + 1, Len(path)) = end
      Given(name) == ServerFirst(q, name, <<>>)
      Seconds(name, default) == ServerMs(ServerFirst(q, name, default))
      Typed(mime, bytes) == ServerReply(store, 200, <<<<N("Content-Type"), mime>>>>, bytes)
      Header(name) == <<name, ServerQuote(ServerHeader(request, name, N("no ") \o name \o N(" header")))>>
      id == Given(N("id"))
      kept == ServerFirst(store, id, Absent)
      uuid == Given(N("uuid"))
      raw == ServerRawValue(request)
      link == <<60>> \o Given(N("href")) \o N(">; rel=stylesheet") \o (IF ServerFirst(q, N("crossorigin"), Absent) = Absent THEN <<>> ELSE N("; crossorigin") \o (IF Given(N("crossorigin")) = <<>> THEN <<>> ELSE <<61>> \o Given(N("crossorigin"))))
      fresh == <<<<N("Cache-Control"), N("no-store")>>>>
      declaration == N("<?xml version=\"1.0\" encoding=\"windows-1251\"?")
      declared == N(">\n<p>Normal XML declation as slow byte-by-byte trickle</p>\n<p>Test: ") \o <<230>> \o N("</p>\n<p>If &#x0436;, XML decl takes effect</p>")
  IN CASE Is(N("/speculative-parsing/resources/stash.py")) -> ServerSpeculated(request, store, q)
       [] Is(N("/expect-no-linked-resources/resources/stash.py")) -> IF Given(N("action")) = N("put") THEN ServerKeep(store, <<47>> \o uuid, uuid, N("ok")) ELSE ServerTaken(store, <<47>> \o uuid)
       [] Is(N("/the-iframe-element/stash.py")) -> IF request.method = N("POST") THEN ServerKeep(store, id, request.body, <<>>) ELSE ServerTaken(store, id)
       [] Is(N("/the-iframe-element/support/download_stash.py")) -> ServerDownload(store, q)
       [] Is(N("/query-encoding/resources/stash.py")) -> IF Given(N("action")) = N("put") THEN ServerKeep(store, id, raw, N("Put ") \o raw) ELSE ServerTaken(store, id)
       [] Is(N("/query-encoding/resources/resource.py")) -> ServerEncoded(request, store, q)
       [] Is(N("/query-encoding/resources/blank.py")) -> Typed(N("text/html; charset=") \o Given(N("encoding")), <<>>)
       [] Is(N("/query-encoding/resources/css-tmpl.py")) -> Typed(N("text/css; charset=") \o Given(N("encoding")), ServerSwap(Given(N("tmpl")), N("%s"), N("\\0000E5")))
       [] Is(N("/interactions-of-styling-and-scripting/stylesheet.py")) ->
            ServerWait(ServerReply(store, 200, <<>>, IF ServerFirst(q, N("stylesNotMatchingEnvironment"), Absent) = Absent THEN N("h1 {color: purple;}") ELSE N("h1 {color: brown;}")), Seconds(N("delay"), N("0")))
       [] Is(N("/speculative-charset/support/script.py")) ->
            ServerReply(IF ServerFirst(store, uuid, <<>>) = <<>> THEN Append(ServerDrop(store, uuid), <<uuid, Given(N("character"))>>) ELSE ServerDrop(store, uuid), 200, ServerScript,
                        N("parent.postMessage(\"token: ") \o uuid \o N(", character: ") \o Given(N("character")) \o N(", previous character: ") \o ServerFirst(store, uuid, N("NOT LOADED PREVIOUSLY")) \o N(", byte: ") \o <<230>> \o N("\", \"*\");"))
       [] Is(N("/speculative-charset/support/speculative-script.py")) ->
            ServerParts(ServerTell(store, 200, ServerHtml, N("<!DOCTYPE html><script src=\"script.py?uuid=") \o uuid \o N("&character=&#x03B6;\"></script>")), <<N("<meta charset=\"windows-1251\"><p>Test: ") \o <<230>> \o N("</p>")>>, 200, "close")
       [] Is(N("/form-submission-0/resources/form-submission.py")) -> Typed(N("text/plain"), IF ServerIsSubmitted(request, q) THEN N("OK") ELSE N("FAIL"))
       [] Is(N("/form-submission-0/form-echo.py")) -> Typed(N("text/plain"), JoinUnits([i \in DOMAIN request.body |-> <<ServerHexDigits[1 + (request.body[i] \div 16)], ServerHexDigits[1 + (request.body[i] % 16)]>>], <<32>>))
       [] Is(N("/form-submission-target/form-target-iframe-helper.py")) -> Typed(N("text/plain"), N("OK"))
       [] Is(N("/form-submission-target/resources/form-target-request-header-helper.py")) ->
            Typed(N("text/html"), N("\n<script>\nconst channel = new BroadcastChannel('") \o WebSplitOn(request.body, 61)[2] \o N("');\nchannel.postMessage('") \o (IF ServerHeader(request, N("content-type"), <<>>) = <<>> THEN N("FAIL") ELSE N("OK"))
                                  \o N("', '*');\nwindow.close();\n</script>\n"))
       [] Is(N("/xmldecl/support/trickle.py")) -> ServerParts(ServerTell(store, 200, ServerHtml, <<declaration[1]>>), Append([i \in 1..(Len(declaration) - 1) |-> <<declaration[i + 1]>>], declared), 50, "close")
       [] Is(N("/dom/elements/images/image.py")) ->
            ServerReply(IF kept = Absent THEN Append(store, <<id, N("served")>>) ELSE ServerDrop(store, id), 200, <<<<N("ETag"), N("abcdef")>>, <<N("Content-Type"), N("image/png")>>, <<N("Cache-Control"), N("public, max-age=31536000, no-cache")>>>>,
                        ServerText(IF kept = Absent THEN N("/images/green.png") ELSE N("/images/red.png")))
       [] Is(N("/opening-the-input-stream/resources/slow-js.py")) -> IF request.method = N("POST") THEN ServerReply(store, 200, fresh, <<>>) ELSE ServerWait(ServerReply(store, 200, fresh \o ServerScript, N("window.oldScriptRan = true;\n")), 5000)
       [] Is(N("/hyperlink-auditing/resources/stash-headers.py")) ->
            IF request.method = N("POST") THEN ServerReply(Append(ServerDrop(store, id), <<id, ServerJsonOf(<<Header(N("content-type")), Header(N("ping-from")), Header(N("ping-to"))>>)>>), 204, <<>>, <<>>)
            ELSE ServerReply(ServerDrop(store, id), 200, <<<<N("Content-Type"), N("application/json")>>>>, IF kept = Absent THEN N("\"no headers yet\"") ELSE kept)
       [] Is(N("/downloading-resources/resources/inspect-header.py")) -> ServerStash(request, store, q, ServerHeader(request, WebLower(Given(N("header"))), <<>>))
       [] Is(N("/the-img-element/resources/referrer-checker-img.py")) ->
            IF ServerHeader(request, N("referer"), <<>>) = Given(N("expected_referrer")) THEN Typed(N("image/png"), ServerText(N("/html/semantics/embedded-content/the-img-element/resources/image.png")))
            ELSE ServerReply(store, 404, <<<<N("Content-Type"), N("image/png")>>>>, N("Not found"))
       [] Is(N("/the-a-element/a-download-404.py")) -> ServerReply(store, 404, ServerHtml, ConcatMap(Repeat(N("Some content for the masses."), 100), LAMBDA text : text))
       [] Is(N("/tentative/module-stylesheet-encoding.py")) ->
            Typed(N("text/css; charset=windows-1252"), (IF ServerFirst(q, N("bom"), Absent) = Absent THEN <<>> ELSE <<239, 187, 191>>) \o N("span::before { content: \"") \o <<195, 169>> \o N("\"; }"))
       [] Is(N("/the-link-element/resources/link-header-stylesheet-crossorigin.py")) ->
            IF ServerFirst(q, N("css"), Absent) = Absent THEN ServerReply(store, 200, fresh \o <<<<N("Link"), link>>>> \o ServerHtml, N("<!doctype html>"))
            ELSE ServerReply(store, 200, fresh \o <<<<N("Content-Type"), N("text/css")>>>> \o ServerIf(ServerFirst(q, N("cors"), Absent) # Absent, N("Access-Control-Allow-Origin"), <<42>>), N(":root { color: rgb(0, 128, 0) }"))
       [] Is(N("/user-activation/resources/slow-remote-executor.py")) -> ServerWait(ServerReply(store, 200, fresh \o ServerHtml, N("<!DOCTYPE html>\n<meta charset=\"utf-8\">\n<body>\n<script src=\"/common/dispatcher/dispatcher.js\"></script>\n<script>\n  const uuid = new URLSearchParams(location.search).get(\"uuid\");\n  new Executor(uuid);\n</script>\n")), Seconds(N("delay"), N("4")))
       [] OTHER -> [response |-> Absent, store |-> store]
