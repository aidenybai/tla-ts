\* The handlers of cookies/resources, resource-timing/resources and navigation-timing/resources.
ServerCookieList(request, type) ==
  LET origin == ServerHeader(request, N("origin"), <<42>>) IN
  <<<<N("Content-Type"), type>>, <<N("Access-Control-Allow-Credentials"), N("true")>>, <<N("Access-Control-Allow-Origin"), origin>>, <<N("Cache-Control"), N("no-cache")>>, <<N("Expires"), N("Fri, 01 Jan 1990 00:00:00 GMT")>>>>
ServerCookiesJson(request) ==
  LET sent == ServerCookies(request)
      last == SelectSeq([i \in DOMAIN sent |-> i], LAMBDA i : ~\E j \in DOMAIN sent : j > i /\ sent[j][1] = sent[i][1])
  IN ServerJsonOf([i \in DOMAIN last |-> <<sent[last[i]][1], ServerQuote(sent[last[i]][2])>>])
ServerCookiePages(request, store, q, name) ==
  LET Given(key) == ServerFirst(q, key, <<>>)
      json == ServerCookieList(request, N("application/json"))
      value == IF request.url.query = Empty THEN <<>> ELSE request.url.query
      Drop(key, isSecure) == <<N("Set-Cookie"), key \o N("=; max-age=0; path=/") \o (IF isSecure THEN N("; secure") ELSE <<>>)>>
      Cookie(key, attributes) == <<N("Set-Cookie"), key \o <<61>> \o value \o attributes>>
      success == N("{\"success\": true}")
      Succeed(more) == ServerReply(store, 200, json \o more, success)
      html == ServerCookieList(request, N("text/html; charset=utf-8"))
      echo == N("\n<!DOCTYPE html>\n<script>\n  window.location = \"../samesite/resources/echo-cookies.html\";\n</script>\n")
      domain == N("; domain=") \o WebUrlPart(request.url.host)
      secure == N("; path=/; Secure")
  IN CASE name = N("list.py") -> ServerReply(store, 200, json, ServerCookiesJson(request))
       [] name = N("echo-json.py") ->
            LET sent == ServerCookies(request) IN
            ServerReply(store, 200, <<json[1], json[2]>> \o ServerAllow(request), N("{ ") \o JoinUnits([i \in DOMAIN sent |-> ServerQuote(sent[i][1]) \o N(": \"") \o sent[i][1] \o <<61>> \o sent[i][2] \o <<34>>], <<44>>) \o N(" }"))
       [] name = N("set-cookie.py") ->
            LET site == Given(N("samesite"))
                origin == ServerHeader(request, N("origin"), N("null"))
                shared == IF origin = N("null") THEN <<>> ELSE <<<<N("Access-Control-Allow-Origin"), origin>>, <<N("Access-Control-Allow-Credentials"), N("true")>>>>
            IN ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>,
                                         <<N("Set-Cookie"), Given(N("name")) \o N("=1; Path=") \o Given(N("path")) \o N("; Expires=09 Jun 2027 10:18:14 GMT") \o (IF site = <<>> THEN <<>> ELSE N(";SameSite=") \o site)
                                                            \o (IF ServerFirst(q, N("secure"), Absent) = Absent THEN <<>> ELSE N(";Secure"))>>>> \o shared, N("var dummy='value';"))
       [] name = N("dropSameSite.py") -> Succeed(<<Drop(N("samesite_strict"), FALSE), Drop(N("samesite_lax"), FALSE), Drop(N("samesite_none"), FALSE), Drop(N("samesite_unspecified"), FALSE)>>)
       [] name = N("setSameSite.py") ->
            ServerReply(store, 200, html \o <<Cookie(N("samesite_strict"), N("; SameSite=Strict; path=/")), Cookie(N("samesite_lax"), N("; SameSite=Lax; path=/")),
                                              Cookie(N("samesite_none"), N("; SameSite=None; path=/; Secure")), Cookie(N("samesite_unspecified"), N("; path=/"))>>, echo)
       [] name = N("list-cookies-for-script.py") ->
            LET sent == ServerCookies(request) IN
            ServerReply(store, 200, ServerCookieList(request, N("text/javascript")), N("self._cookies = [") \o JoinUnits([i \in DOMAIN sent |-> <<34>> \o sent[i][1] \o <<34>>], N(", ")) \o N("];\n"))
       [] name = N("imgIfMatch.py") ->
            IF \E pair \in Range(ServerCookies(request)) : pair = <<Given(N("name")), Given(N("value"))>>
            THEN ServerReply(store, 200, ServerCookieList(request, N("image/gif")), <<71, 73, 70, 56, 57, 97, 1, 0, 1, 0, 128, 0, 0, 255, 255, 255, 0, 0, 0, 33, 249, 4, 1, 0, 0, 0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59>>)
            ELSE ServerReply(store, 500, json, N("{\"error\": {\"message\": \"The cookie's value did not match the given value.\"}}"))
       [] name = N("postToParent.py") ->
            ServerReply(store, 200, html, N("\n<!DOCTYPE html>\n<script>\n  var data = ") \o ServerCookiesJson(request) \o N(";\n  data.type = \"COOKIES\";\n  try {\n    data.domcookies = document.cookie;\n  } catch (e) {}\n  if (window.parent != window) {\n    window.parent.postMessage(data, \"*\");\n    if (window.top != window.parent)\n      window.top.postMessage(data, \"*\");\n  }\n  if (window.opener)\n    window.opener.postMessage(data, \"*\");\n  window.addEventListener(\"message\", e => {\n    if (e.data == \"reload\")\n      window.location.reload();\n  });\n</script>\n"))
       [] name = N("cookie.py") ->
            LET sent == ServerFirst(q, N("set"), Absent)
                place == ServerFirst(q, N("location"), Absent)
                tree == IF sent = Absent THEN Absent ELSE ParseJSON(WebUtf8Decode(sent))
                texts == IF tree = Absent THEN <<>> ELSE IF tree.type = "array" THEN [i \in DOMAIN tree.items |-> tree.items[i].value.value] ELSE <<tree.value.value>>
                cookies == [i \in DOMAIN texts |-> <<N("Set-Cookie"), WebUtf8Encode(texts[i])>>]
            IN IF place = Absent THEN Succeed(cookies) ELSE ServerReply(store, 302, json \o cookies \o <<<<N("Location"), place>>>>, N("{\"redirect\": true}"))
       [] name = N("drop.py") -> Succeed(<<Drop(Given(N("name")), request.url.scheme = N("https"))>>)
       [] name = N("dropSecure.py") -> Succeed(<<Drop(N("alone_secure"), FALSE), Drop(N("alone_insecure"), FALSE)>>)
       [] name = N("dropSameSiteNone.py") -> Succeed(<<Drop(N("samesite_none_insecure"), FALSE), Drop(N("samesite_none_secure"), TRUE)>>)
       [] name = N("dropSameSiteMultiAttribute.py") ->
            Succeed(<<Drop(N("samesite_unsupported"), TRUE), Drop(N("samesite_unsupported_none"), TRUE), Drop(N("samesite_unsupported_lax"), FALSE), Drop(N("samesite_unsupported_strict"), FALSE),
                   Drop(N("samesite_none_unsupported"), TRUE), Drop(N("samesite_lax_unsupported"), TRUE), Drop(N("samesite_strict_unsupported"), TRUE), Drop(N("samesite_lax_none"), TRUE)>>)
       [] name = N("redirectWithCORSHeaders.py") -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("302"))), json \o <<<<N("Location"), Given(N("location"))>>>>, <<>>)
       [] name = N("set.py") -> Succeed(<<<<N("Set-Cookie"), WebPercentDecode(value)>>>>)
       [] name = N("setSecure.py") -> Succeed(<<Cookie(N("alone_secure"), N("; secure; path=/")), Cookie(N("alone_insecure"), N("; path=/"))>>)
       [] name = N("setSameSiteNone.py") -> Succeed(<<Cookie(N("samesite_none_insecure"), N("; SameSite=None; path=/")), Cookie(N("samesite_none_secure"), N("; SameSite=None; Secure; path=/"))>>)
       [] name = N("setSameSiteDomain.py") ->
            ServerReply(store, 200, html \o <<Cookie(N("samesite_strict"), N("; SameSite=Strict; path=/") \o domain), Cookie(N("samesite_lax"), N("; SameSite=Lax; path=/") \o domain),
                                              Cookie(N("samesite_none"), N("; SameSite=None; path=/; Secure") \o domain), Cookie(N("samesite_unspecified"), N("; path=/") \o domain)>>, echo)
       \* A Python dictionary keeps the last of two values of a key.
       [] name = N("setSameSiteMultiAttribute.py") ->
            ServerReply(store, 200, html \o <<Cookie(N("samesite_unsupported"), N("; SameSite=Unsupported") \o secure), Cookie(N("samesite_unsupported_none"), N("; SameSite=None") \o secure), Cookie(N("samesite_unsupported_lax"), N("; SameSite=Lax; path=/")),
                                              Cookie(N("samesite_unsupported_strict"), N("; SameSite=Strict; path=/")), Cookie(N("samesite_none_unsupported"), N("; SameSite=Unsupported") \o secure), Cookie(N("samesite_lax_unsupported"), N("; SameSite=Unsupported") \o secure),
                                              Cookie(N("samesite_strict_unsupported"), N("; SameSite=Unsupported") \o secure), Cookie(N("samesite_lax_none"), N("; SameSite=None") \o secure), Cookie(N("samesite_lax_strict"), N("; SameSite=Strict; path=/")), Cookie(N("samesite_strict_lax"), N("; SameSite=Lax; path=/"))>>, echo)
       [] OTHER -> [response |-> Absent, store |-> store]
\* The handlers of the other folders of cookies, and what they leave to others.
ServerCookieOthers(request, store, q, path) ==
  LET sent == ServerHeader(request, N("cookie"), <<>>)
      host == ServerFirst(q, N("host"), <<>>)
      names == <<<<N("utf8"), <<195, 169, 108, 195, 168, 118, 101, 46>>>>, <<N("utf8-dot"), <<195, 169, 108, 195, 168, 118, 101, 227, 128, 130>>>>, <<N("punycode"), N("xn--lve-6lad.")>>, <<N("wrong-utf8"), <<195, 191, 108, 195, 168, 118, 101, 46>>>>,
                 <<N("wrong-punycode"), N("xn--lve-6la7i.")>>, <<N("invalid-byte"), <<195, 169, 108, 195, 168, 118, 101, 255, 46>>>>>>
      Asked(verb) == SelectSeq(names, LAMBDA one : ServerFirst(q, verb \o one[1], Absent) # Absent)
      Named(verb, value) == LET found == Asked(verb) IN [i \in DOMAIN found |-> <<N("Set-Cookie"), found[i][1] \o value \o N("Domain=") \o found[i][2] \o host>>]
      isGet == ServerFirst(q, N("get"), Absent) # Absent
  IN CASE path = N("/cookies/path/resources/echo.py") -> ServerReply(store, 200, ServerPlain \o ServerStar \o <<<<N("Cache-Control"), N("no-store")>>>>, sent)
       [] path = N("/cookies/partitioned-cookies/resources/redirect-and-echo-cookie-header.py") -> ServerReply(store, 302, <<<<N("Location"), ServerFirst(q, N("location"), <<>>) \o N("?cookies=") \o sent>>>>, <<>>)
       [] path = N("/cookies/domain/support/idn.py") ->
            ServerReply(store, 200, ServerPlain \o Named(N("set-"), N("=set;")) \o Named(N("delete-"), N("=unset;Max-Age=0;")),
                        CASE Asked(N("set-")) # <<>> -> N("set") [] isGet -> IF sent = <<>> THEN N("no cookies") ELSE sent [] Asked(N("delete-")) # <<>> -> N("delete") [] OTHER -> <<>>)
       [] FetchStarts(path, N("/content-security-policy/")) -> ServerPolicyFiles(request, store, q, path)
       [] OTHER -> ServerPages(request, store, q, path)
ServerAllowedTiming(request, store, q) ==
  LET tao == ServerFirst(q, N("tao"), <<>>)
      origin == ServerHeader(request, N("origin"), Absent)
      host == LET parts == WebSplitOn(origin, 58) IN parts[1] \o <<58>> \o parts[2]
      star == <<42>>
      values == CASE tao = N("wildcard") -> <<star>> [] tao \in {N("null"), N("Null")} -> <<tao>> [] tao = N("origin") -> <<origin>> [] FetchStarts(tao, N("origin_port")) -> <<host \o <<58>> \o WebFrom(tao, 13)>>
                  [] tao = N("space") -> <<origin \o N(" *")>> [] tao = N("multi") -> <<origin, star>> [] tao = N("multi_wildcard") -> <<star, star>> [] tao = N("match_origin") -> <<origin, N("fake")>>
                  [] tao = N("match_wildcard") -> <<N("fake"), star>> [] tao = N("uppercase") -> <<WebUpper(origin)>> [] OTHER -> <<>>
      list == ServerAllow(request) \o [i \in DOMAIN values |-> <<N("Timing-Allow-Origin"), values[i]>>]
  IN IF ServerFirst(q, N("img"), <<>>) # <<>> THEN ServerReply(store, 200, list \o ServerImage, ServerText(N("/resource-timing/resources/blue.png"))) ELSE ServerReply(store, 200, list \o ServerPlain, N("TEST"))
ServerFake(request, store, q) ==
  LET Given(key) == ServerFirst(q, key, <<>>)
      tag == Given(N("tag"))
      date == Given(N("date"))
      list == ServerStar \o <<<<N("Timing-Allow-Origin"), <<42>>>>>> \o (IF tag # <<>> THEN <<<<N("ETag"), <<34>> \o tag \o <<34>>>>>> ELSE ServerIf(date # <<>>, N("Last-Modified"), date))
      isSame == ServerHeader(request, N("if-none-match"), Absent) = tag \/ ServerHeader(request, N("if-modified-since"), Absent) = date
  IN CASE request.method = N("OPTIONS") -> ServerReply(store, 204, ServerHeaders(<<42>>) \o ServerStar, <<>>)
       [] Given(N("redirect")) # <<>> -> ServerReply(store, 302, list \o <<<<N("Location"), Given(N("redirect"))>>>>, <<>>)
       [] Given(N("url")) # <<>> -> ServerReply(store, 200, list \o ServerScript, ServerText(N("/resource-timing/resources/") \o WebSplitOn(Given(N("url")), 63)[1]))
       [] isSame -> ServerReply(store, 304, list, <<>>)
       [] OTHER -> ServerReply(store, 200, list \o ServerPlain, N("MAYBE NOT"))
ServerManyRedirects(store, q) ==
  LET Given(key) == ServerFirst(q, key, <<>>)
      Number(key, default) == LET given == ServerFirst(q, key, Absent) IN IF given = Absent THEN default ELSE NumToInt(StrToNum(given))
      step == Number(N("step"), 1)
      steps == Number(N("tao_steps"), 0)
      tao == ServerFirst(q, N("tao_value"), <<42>>)
      Quoted == ConcatMap(Given(N("final_resource")), LAMBDA byte : IF byte \in WebAsciiDigits \cup WebAsciiAlpha \cup Range(N("_.-~/")) THEN <<byte>> ELSE <<37, HexDigit(byte \div 16), HexDigit(byte % 16)>>)
      left == IF steps < 1 THEN <<45>> \o IntUnits(1 - steps) ELSE IntUnits(steps - 1)
      path == N("/resource-timing/resources/multi_redirect.py?page_origin=") \o Given(N("page_origin")) \o N("&cross_origin=") \o Given(N("cross_origin")) \o N("&final_resource=") \o Quoted \o N("&tao_value=") \o tao \o N("&tao_steps=") \o left \o N("&step=")
      place == CASE step = 1 -> Given(N("cross_origin")) \o path \o <<50>> [] step = 2 -> Given(N("page_origin")) \o path \o <<51>> [] OTHER -> Given(N("page_origin")) \o Given(N("final_resource"))
  IN ServerReply(store, 302, ServerIf(steps > 0, N("timing-allow-origin"), tao) \o <<<<N("Location"), place>>>>, <<>>)
ServerCompressed(store, q, name) ==
  LET coding == ServerFirst(q, N("content_encoding"), Absent)
      shared == ServerFirst(q, N("allow_origin"), Absent)
      list == ServerIf(coding # Absent, N("Content-Encoding"), coding) \o ServerIf(shared # Absent, N("access-control-allow-origin"), shared)
      script == ServerText(N("/resource-timing/resources/dummy.js"))
      xml == PackAll("gzip", ServerText(N("/resource-timing/resources/resource_timing_test0.xml")))
      dcb == FromBase64(N("/0RDQlOWm89elg4O2/Ckvd5rCz6TgeFW3n9bkc6DkWJCcPQWoZgBgGKkTB3fEoSMrsLKYCIHboEFFMm3w0SOvBbgFQ7swe40Mz4N"), "base64", "loose", 2147483647).bytes
      dcz == FromBase64(N("XipNGCAAAABTlpvPXpYODtvwpL3eaws+k4HhVt5/W5HOg5FiQnD0Fii1L/0kNPUAAJhjb21wcmVzc2VkYXRhIHVzaW5nAwBZ+XNURicmEJ6Z8rw="), "base64", "loose", 2147483647).bytes
  IN CASE name = N("compressed-data.py") -> ServerReply(store, 200, ServerPlain \o list, IF coding = N("dcb") THEN dcb ELSE IF coding = N("dcz") THEN dcz ELSE <<>>)
       [] name = N("gzip_xml.py") -> ServerReply(store, 200, ServerPlain \o <<<<N("Content-Encoding"), N("gzip")>>, <<N("Content-Length"), IntUnits(Len(xml))>>>> \o list, xml)
       [] name = N("content-encoding-headers.py") -> ServerReply(store, 200, ServerScript \o list, script)
       [] OTHER -> ServerReply(store, 200, ServerScript \o list, CASE coding = N("deflate") -> PackAll("deflate", script) [] coding \in {N("gzip"), N("unrecognizedname")} -> PackAll("gzip", script) [] OTHER -> script)
ServerValidated(request, store, q) ==
  LET tao == ServerFirst(q, N("timing_allow_origin"), <<>>)
      list == ServerIf(tao # <<>>, N("Timing-Allow-Origin"), tao) \o ServerAllow(request) \o <<<<N("Cache-Control"), N("max-age=60")>>, <<N("ETag"), N("assdfsdfe")>>>>
      method == ServerHeader(request, N("access-control-request-method"), Absent)
      headers == ServerHeader(request, N("access-control-request-headers"), Absent)
  IN CASE request.method = N("OPTIONS") -> ServerReply(store, 204, list \o (IF method = Absent THEN <<>> ELSE ServerMethods(method)) \o (IF headers = Absent THEN <<>> ELSE ServerHeaders(headers)), <<>>)
       [] ServerHeader(request, N("cache-control"), Absent) # Absent -> ServerReply(store, 304, list, <<>>)
       [] OTHER -> ServerReply(store, 200, list, ServerFirst(q, N("content"), <<>>))
ServerTimings(request, store, q, name) ==
  LET Sent(key) == ServerFirst(q, key, Absent) # Absent
      Shared(key, header) == ServerIf(Sent(key), header, ServerFirst(q, key, <<>>))
      shares == Shared(N("allow_origin"), N("access-control-allow-origin")) \o Shared(N("tao_value"), N("timing-allow-origin"))
      open == ServerStar \o <<<<N("Timing-Allow-Origin"), <<42>>>>>>
      asked == ServerHeader(request, N("access-control-request-method"), Absent)
      names == ServerHeader(request, N("access-control-request-headers"), Absent)
      content == ServerFirst(q, N("content"), <<>>)
      length == ServerFirst(q, N("length"), N("none"))
      tao == ServerFirst(q, N("tao"), Absent)
      delay == ServerNumber(ServerFirst(q, N("delay"), N("0")))
  IN CASE name = N("TAOResponse.py") -> ServerAllowedTiming(request, store, q)
       [] name = N("redirect-tao.py") -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("302"))), <<<<N("Location"), ServerFirst(q, N("location"), <<>>)>>>> \o ServerIf(tao # Absent, N("Timing-Allow-Origin"), tao), <<>>)
       [] name = N("fake_responses.py") -> ServerFake(request, store, q)
       [] name = N("redirect-without-location.py") -> ServerReply(store, 302, <<>>, <<>>)
       [] name = N("header-delay.py") ->
            LET interims == (IF Sent(N("with100")) THEN 1 ELSE 0) + (IF Sent(N("with103")) THEN 1 ELSE 0)
                last == ServerWait(ServerReply(store, 200, ServerIf(tao # Absent, N("timing-allow-origin"), <<42>>) \o ServerPlain \o ServerStar, N("Hello World")), delay * (1 + interims))
            IN IF interims = 0 THEN last ELSE [last EXCEPT !.response = [interim |-> delay] @@ @]
       [] name = N("multi_redirect.py") -> ServerManyRedirects(store, q)
       [] name = N("cacheable-and-validated.py") -> ServerValidated(request, store, q)
       [] name \in {N("compressed-data.py"), N("compressed-js.py"), N("content-encoding-headers.py"), N("gzip_xml.py")} -> ServerCompressed(store, q, name)
       [] name = N("content-type.py") -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("200"))), Shared(N("content_type"), N("content-type")) \o shares, <<>>)
       [] name = N("status-code.py") -> ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("200"))), shares, <<>>)
       [] name = N("cors-ahem.py") ->
            IF ServerHeader(request, N("if-none-match"), Absent) = N("123abc") THEN ServerReply(store, 304, <<<<N("X-HTTP-STATUS"), N("304")>>>>, <<>>)
            ELSE ServerReply(store, 200, <<<<N("Cache-Control"), N("public, max-age=86400")>>, <<N("Content-Type"), N("font/truetype")>>, <<N("ETag"), N("123abc")>>>> \o open, ServerText(N("/fonts/Ahem.ttf")))
       [] name = N("delay-css.py") -> ServerWait(ServerReply(store, 200, <<<<N("Content-Type"), N("text/css")>>>>, N("/* */")), ServerNumber(ServerFirst(q, N("delay"), N("1000"))))
       [] name = N("empty.py") -> ServerReply(store, 200, ServerPlain, <<>>)
       [] name = N("eventsource.py") -> ServerReply(store, 200, ServerStream, <<>>)
       [] name = N("preflight.py") -> ServerReply(store, 200, open \o ServerAge(N("0")) \o (IF request.method = N("OPTIONS") THEN ServerHeaders(N("X-Require-Preflight")) ELSE <<>>), <<>>)
       [] name = N("redirect-cors.py") ->
            LET list == Shared(N("allow_origin"), N("Access-Control-Allow-Origin")) \o Shared(N("timing_allow_origin"), N("Timing-Allow-Origin")) IN
            IF request.method = N("OPTIONS") THEN ServerReply(store, 204, list \o (IF asked = Absent THEN <<>> ELSE ServerMethods(asked)) \o (IF names = Absent THEN <<>> ELSE ServerHeaders(names)), <<>>)
            ELSE ServerReply(store, 302, list \o <<<<N("Location"), ServerFirst(q, N("location"), <<>>)>>>>, <<>>)
       [] name = N("resource-timing-content-length.py") ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("text/plain;charset=UTF-8")>>>> \o ServerIf(length # N("none"), N("Content-Length"), IF length = N("auto") THEN IntUnits(Len(content)) ELSE length), content)
       [] name = N("navigation_type_post_back.py") ->
            ServerReply(store, 200, ServerHtml, N("\n    <!DOCTYPE html>\n      <html>\n        <body>\n            <a href=\"blank_page_green.html\">navigate away</a>.\n        </body>\n      </html>\n    "))
       [] name = N("respond-slowly.py") ->
            LET head == N("<script>\n    let navigationTiming = performance.getEntriesByType('navigation')[0];\n    let originalResponseEnd = navigationTiming.responseEnd;\n    let originalDuration = navigationTiming.duration;\n    function checkResponseEnd() {\n        let responseEndDuringLoadEvent = navigationTiming.responseEnd;\n        let durationDuringLoadEvent = navigationTiming.duration;\n        setTimeout(function() {\n            parent.postMessage([\n                originalResponseEnd,\n                originalDuration,\n                responseEndDuringLoadEvent,\n                durationDuringLoadEvent,\n                navigationTiming.responseEnd,\n                navigationTiming.duration], '*');\n        }, 0);\n    }\n    </script><body onload='checkResponseEnd()'>") IN
            ServerParts(ServerReply(store, 200, ServerHtml \o <<<<N("Content-Length"), IntUnits(Len(head) + 1000)>>>>, head), [i \in 1..100 |-> N("1234567890")], 10, "close")
       [] OTHER -> [response |-> Absent, store |-> store]
\* The handlers of content-security-policy that give a cookie or a PDF file.
ServerPolicyFiles(request, store, q, path) ==
  LET pdf == <<<<N("Content-Type"), N("application/pdf")>>>>
      bytes == ServerText(N("/content-security-policy/support/linearized.pdf"))
      range == ServerHeader(request, N("range"), Absent)
      sides == WebSplitOn(WebFrom(range, 7), 45)
      first == IF range = Absent THEN 0 ELSE WebDigitsOf(sides[1])
      last == IF range = Absent THEN Len(bytes) - 1 ELSE IF sides[2] = <<>> THEN Len(bytes) - 1 ELSE IntegerMin(WebDigitsOf(sides[2]), Len(bytes) - 1)
      size == ServerNumber(ServerFirst(q, N("chunksize"), N("1024")))
      Chunk(i) == SubSeq(bytes, first + (i * size) + 1, IntegerMin(first + ((i + 1) * size), last + 1))
      list == pdf \o <<<<N("Accept-Ranges"), N("bytes")>>, <<N("Content-Length"), IntUnits(last - first + 1)>>, <<N("Cache-Control"), N("no-cache, no-store, must-revalidate")>>>>
              \o ServerIf(range # Absent, N("Content-Range"), N("bytes ") \o IntUnits(first) \o <<45>> \o IntUnits(last) \o <<47>> \o IntUnits(Len(bytes)))
  IN CASE path = N("/content-security-policy/reporting/support/set-cookie.py") ->
            ServerReply(store, 200, <<<<N("Content-Type"), N("application/json")>>,
                                      <<N("Set-Cookie"), ServerFirst(q, N("name"), <<>>) \o <<61>> \o ServerFirst(q, N("value"), <<49>>) \o N("; Path=") \o ServerFirst(q, N("path"), <<>>) \o N("; Expires=09 Jun 2027 10:18:14 GMT")>>>>, N("{}"))
       [] path = N("/content-security-policy/plugin-types/resources/blank.pdf.py") -> ServerReply(store, 200, pdf, N("%PDF-1.0\n%%EOF\n"))
       [] path = N("/content-security-policy/support/incremental-pdf.py") ->
            ServerParts(ServerReply(store, IF range = Absent THEN 200 ELSE 206, list, Chunk(0)), [i \in 1..((last - first) \div size) |-> Chunk(i)], ServerNumber(ServerFirst(q, N("chunkdelay"), N("16"))), "close")
       [] OTHER -> ServerPages(request, store, q, path)
\* common/CustomCorsResponse.py, whose query gives an answer in JSON.
ServerCustomShared(store, q) ==
  LET Json(key, default) == ParseJSON(WebUtf8Decode(ServerFirst(q, key, default)))
      headers == Json(N("headers"), N("{}")).members
  IN ServerReply(store, NumToInt(Json(N("status"), N("200")).value.value), [i \in DOMAIN headers |-> <<headers[i][1], WebUtf8Encode(headers[i][2].value.value)>>], WebUtf8Encode(Json(N("content"), N("\"/* CustomCorsResponse.py content */\"")).value.value))
