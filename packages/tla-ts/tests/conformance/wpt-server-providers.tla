\* The handlers of fedcm/support/*.py and .well-known/web-identity.
ServerJsonType == <<<<N("Content-Type"), N("application/json")>>>>
ServerFedKey(name) == N("fedcm ") \o name
\* The status of a request that the browser's rules forbid, or 0 (request-params-check.py).
ServerFedCheck(request, kind) ==
  LET Given(name) == ServerHeader(request, name, <<>>)
      form == WebParseForm(request.body)
      isPost == kind \in {"token", "disconnect"}
      site == Given(N("sec-fetch-site"))
  IN CASE kind # "picture" /\ Given(N("accept")) # N("application/json") -> 531
       [] Given(N("sec-fetch-dest")) # N("webidentity") -> 532
       [] Given(N("referer")) # <<>> -> 533
       [] Given(N("sec-fetch-mode")) # (IF isPost THEN N("cors") ELSE N("no-cors")) -> 534
       [] kind \in {"manifest", "client", "picture"} /\ Given(N("cookie")) # <<>> -> 535
       [] kind \in {"manifest", "client", "picture"} /\ site # N("cross-site") -> 536
       [] (isPost \/ kind = "accounts") /\ ServerCookie(request, N("cookie")) # N("1") -> 537
       [] isPost /\ site = N("none") -> 538
       [] kind \in {"manifest", "accounts", "picture"} /\ Given(N("origin")) # <<>> -> 539
       [] (isPost \/ kind = "client") /\ Given(N("origin")) = <<>> -> 540
       [] isPost /\ request.method # N("POST") -> 541
       [] isPost /\ Given(N("content-type")) # N("application/x-www-form-urlencoded") -> 542
       [] isPost /\ ServerFirst(form, N("client_id"), <<>>) = <<>> -> 543
       [] kind = "token" /\ ServerFirst(form, N("account_id"), <<>>) = <<>> -> 544
       [] kind = "disconnect" /\ ServerFirst(form, N("account_hint"), <<>>) = <<>> -> 544
       [] kind = "token" /\ ServerFirst(form, N("disclosure_text_shown"), <<>>) = <<>> -> 545
       [] OTHER -> 0
ServerFedAccounts(name) ==
  LET John(id, more) == N("{\"id\": \"") \o id \o N("\", \"given_name\": \"John\", \"name\": \"John Doe\", \"email\": \"john_doe@idp.example\"") \o more \o <<125>>
      Jane(more) == N("{\"id\": \"jane_doe\", \"given_name\": \"Jane\", \"name\": \"Jane Doe\", \"email\": \"jane_doe@idp.example\"") \o more \o <<125>>
      known == N(", \"approved_clients\": [\"123\", \"456\", \"789\"]")
      hints == N(", \"login_hints\": [\"john_doe\"], \"domain_hints\": [\"idp.example\", \"example\"]")
      few == N(", \"approved_clients\": [\"123\", \"abc\"]")
  IN CASE name \in {N("accounts.py"), N("accounts_check_same_site_strict.py"), N("one")} -> <<John(N("1234"), known \o hints)>>
       [] name = N("accounts_no_approved_clients.py") -> <<John(N("1234"), hints), Jane(<<>>)>>
       [] name = N("picture_account.py") -> <<John(N("1234"), N(", \"picture\": \"https://localhost/profile/123\"") \o known \o hints)>>
       [] name = N("single_account.py") -> <<John(N("john_doe"), known)>>
       [] name = N("single_identifier_accounts.py") -> <<N("{\"id\": \"john_doe\", \"username\": \"john_doe\"}"), N("{\"id\": \"john_doe2\", \"tel\": \"+1 (416) 000-0000\"}")>>
       [] name = N("two_accounts.py") -> <<Jane(few), John(N("john_doe"), known \o hints)>>
       [] name = N("two") -> <<John(N("1234"), known), Jane(few)>>
       [] name = N("no_accounts.py") -> <<>>
       [] OTHER -> Absent
ServerFedTokens ==
  <<<<N("positive-number"), N("12345")>>, <<N("negative-number"), N("-42")>>, <<N("boolean-true"), N("true")>>, <<N("boolean-false"), N("false")>>, <<N("null"), N("null")>>, <<N("zero"), N("0")>>, <<N("float"), N("3.14159")>>,
    <<N("array"), N("[\"token1\", \"token2\", \"token3\"]")>>, <<N("empty-array"), N("[]")>>, <<N("mixed-array"), N("[\"string\", 123, true, null, {\"key\": \"value\"}]")>>,
    <<N("object"), N("{\"access_token\": \"abc123\", \"token_type\": \"Bearer\", \"expires_in\": 3600}")>>, <<N("empty-object"), N("{}")>>,
    <<N("nested-object"), N("{\"user\": {\"id\": \"123\", \"profile\": {\"name\": \"Test User\", \"preferences\": {\"theme\": \"dark\"}}}}")>>>>
ServerFedToken(request, store, q, name) ==
  LET form == WebParseForm(request.body)
      Given(field) == ServerFirst(form, field, <<>>)
      check == ServerFedCheck(request, "token")
      shared == ServerJsonType \o ServerOpen(request)
      Token(text) == ServerReply(store, 200, shared, N("{\"token\": \"") \o text \o N("\"}"))
      Next(url) == ServerReply(store, 200, shared, N("{\"continue_on\": \"") \o url \o N("\"}"))
      Refuse(status) == ServerReply(store, status, <<>>, <<>>)
      told == Given(N("disclosure_shown_for"))
      kinds == ParseJSON(Given(N("params")))
      kind == IF kinds = None THEN Absent ELSE ServerField(kinds, N("token_type"))
      isShown == Given(N("disclosure_text_shown")) = N("true")
      wantsShown == name = N("token_check_disclosure_shown_true.py")
  IN CASE check # 0 -> Refuse(check)
       [] name = N("token.py") -> IF ServerFirst(q, N("nocors"), Absent) # Absent THEN ServerReply(store, 200, ServerJsonType, N("{\"token\": \"token\"}")) ELSE Token(N("token"))
       [] name = N("token_with_account_id.py") -> Token(N("account_id=") \o Given(N("account_id")))
       [] name = N("token_with_auto_selected_flag.py") -> Token(N("is_auto_selected=") \o Given(N("is_auto_selected")))
       [] name = N("token_with_rp_mode.py") -> Token(N("mode=") \o Given(N("mode")))
       [] name = N("token_with_http_error.py") -> ServerReply(store, 403, shared, N("{\"token\": \"token\"}"))
       [] name = N("token_check_params.py") -> IF FetchFind(Given(N("params")), N("\"a string\":\"a value\""), 1) = 0 THEN Refuse(550) ELSE Token(N("token"))
       [] name = N("token_check_same_site_strict.py") ->
            IF ServerCookie(request, N("same_site_strict")) = N("1") THEN Refuse(546) ELSE IF ServerCookie(request, N("same_site_lax")) = N("1") THEN Refuse(547) ELSE Token(N("token"))
       [] name \in {N("token_check_disclosure_shown_true.py"), N("token_check_disclosure_shown_false.py")} ->
            IF isShown # wantsShown THEN Refuse(560) ELSE IF told # (IF wantsShown THEN N("name,email,picture") ELSE <<>>) THEN Refuse(561) ELSE IF Given(N("fields")) # Given(N("nonce")) THEN Refuse(562) ELSE Token(N("token"))
       [] name = N("flexible_tokens.py") -> ServerReply(store, 200, shared, N("{\"token\": ") \o ServerFirst(ServerFedTokens, IF kind = Absent THEN <<>> ELSE kind.value.value, N("\"simple_string_token\"")) \o <<125>>)
       [] name = N("continue_on_flexible_tokens.py") -> Next(N("resolve_flexible_tokens.html?selected=") \o Given(N("account_id")) \o N("&params=") \o WebPercentEncode(Given(N("params")), 0..127 \ (WebAsciiAlpha \cup WebAsciiDigits \cup Range(N("_.-~/")))))
       [] name = N("continue_on.py") -> IF Given(N("nonce")) = N("token") THEN Token(N("account=") \o Given(N("account_id"))) ELSE Next(N("resolve.html?selected=") \o Given(N("account_id")) \o <<38>> \o Given(N("nonce")) \o <<38>> \o Given(N("params")))
       [] name = N("error_with_code_and_url.py") -> ServerReply(store, 401, ServerJsonType, N("{\"error\": {\"code\": \"unauthorized_client\", \"url\": \"error.html\"}}"))
       [] name = N("error_with_error_and_url_format.py") -> ServerReply(store, 401, ServerJsonType, N("{\"error\": {\"error\": \"unauthorized_client\", \"url\": \"error.html\"}}"))
       [] OTHER -> [response |-> Absent, store |-> store]
\* The list of a site's providers. A test chooses the file's form and its provider for one request.
ServerFedSite(request, store) ==
  LET Given(name) == ServerHeader(request, name, <<>>)
      form == ServerFirst(store, ServerFedKey(N("form")), <<>>)
      chosen == ServerFirst(store, ServerFedKey(N("manifest")), <<>>)
      kept == ServerDrop(ServerDrop(store, ServerFedKey(N("form"))), ServerFedKey(N("manifest")))
      base == N("https://") \o WebUrlPart(request.url.host) \o (IF form = N("delegation") THEN <<>> ELSE N(":8443")) \o N("/fedcm/support/")
      accounts == N("\"accounts_endpoint\": \"") \o base \o N("accounts.py\"")
      login == N("\"login_url\": \"") \o base \o N("login.html\"")
      bad == CASE Given(N("cookie")) # <<>> -> 530 [] Given(N("accept")) # N("application/json") -> 531 [] Given(N("sec-fetch-dest")) # N("webidentity") -> 532 [] Given(N("referer")) # <<>> -> 533
               [] Given(N("origin")) # <<>> -> 534 [] Given(N("sec-fetch-mode")) # N("no-cors") -> 535 [] Given(N("sec-fetch-site")) # N("cross-site") -> 536 [] OTHER -> 200
      fields == CASE form \in {N("direct"), N("delegation")} -> accounts \o N(", ") \o login [] form = N("empty") -> N("\"accounts_endpoint\": \"\", \"login_url\": \"\"") [] form = N("missing") -> <<>>
                  [] form = N("partial_accounts") -> accounts [] form = N("partial_login") -> login [] OTHER -> N("\"provider_urls\": [\"") \o (IF chosen = <<>> THEN base \o N("manifest.py") ELSE chosen) \o N("\"]")
  IN IF bad # 200 THEN ServerReply(kept, bad, <<>>, <<>>) ELSE ServerReply(kept, 200, ServerJsonType, <<123>> \o fields \o <<125>>)
ServerProviders(request, store, q, name) ==
  LET star == N("https://privacypolicy")
      accounts == ServerFedAccounts(IF name = N("variable_accounts.py") THEN LET held == ServerCookie(request, N("accounts")) IN IF held = N("1") THEN N("one") ELSE IF held = N("2") THEN N("two") ELSE N("no_accounts.py") ELSE name)
      Checked(kind, status, bytes) == LET check == ServerFedCheck(request, kind) IN IF check # 0 THEN ServerReply(store, check, <<>>, <<>>) ELSE ServerReply(store, status, ServerJsonType, bytes)
      Counted(key) == ServerFirst(store, ServerFedKey(key), 0)
      Counting(kind, key, list, bytes) == LET check == ServerFedCheck(request, kind) IN IF check # 0 THEN ServerReply(store, check, <<>>, <<>>) ELSE ServerReply(ServerMark(store, ServerFedKey(key), Counted(key) + 1), 200, list, bytes)
      Taken(key, none) == ServerReply(ServerDrop(store, ServerFedKey(key)), 200, ServerHtml, IF Counted(key) = 0 THEN none ELSE IntUnits(Counted(key)))
      Config(client, more) == N("{\"accounts_endpoint\": \"accounts.py\", \"client_metadata_endpoint\": \"") \o client \o N("\", \"id_assertion_endpoint\": \"token.py\", ") \o more \o N("\"login_url\": \"login.html\"}")
      isFar == ServerCookie(request, N("same_site_strict")) = N("1")
      Picture(key, age) == Counting("picture", key, ServerImage \o <<<<N("Cache-Control"), age>>>>, ServerPixel)
      left == IF request.url.query = Empty THEN <<>> ELSE request.url.query
      hint == ServerFirst(WebParseForm(request.body), N("account_hint"), <<>>)
      check == ServerFedCheck(request, "disconnect")
  IN CASE name = N("manifest.py") -> Checked("manifest", 200, Config(N("client_metadata.py"), N("\"disconnect_endpoint\": \"disconnect.py\", ")))
       [] name = N("manifest_iframe.py") -> Checked("manifest", 200, Config(N("client_metadata_iframe.py"), <<>>))
       [] name = N("accounts_check_same_site_strict.py") /\ isFar -> ServerReply(store, 546, <<>>, <<>>)
       [] name = N("accounts_check_same_site_strict.py") /\ ServerCookie(request, N("same_site_lax")) = N("1") -> ServerReply(store, 547, <<>>, <<>>)
       [] accounts # Absent -> Checked("accounts", 200, N("{\"accounts\": [") \o JoinUnits(accounts, N(", ")) \o N("]}"))
       [] name = N("client_metadata.py") -> Counting("client", N("client"), ServerJsonType \o <<<<N("Cache-Control"), N("public, max-age=86400")>>>>, N("{\"privacy_policy_url\": \"") \o star \o IntUnits(Counted(N("client")) + 1) \o N(".com\"}"))
       [] name = N("client_metadata_iframe.py") -> Checked("client", IF ServerFirst(q, N("top_frame_origin"), <<>>) = <<>> THEN 560 ELSE 200, N("{\"client_is_third_party_to_top_frame_origin\": true}"))
       [] name = N("client_metadata_clear_count.py") -> Taken(N("client"), <<>>)
       [] name = N("account_picture.py") -> Picture(N("picture"), N("max-age=3600"))
       [] name = N("account_picture_uncached.py") -> Picture(N("fresh picture"), N("max-age=0"))
       [] name = N("account_picture_get_count.py") -> Taken(N("picture"), N("0"))
       [] name = N("account_picture_uncached_get_count.py") -> Taken(N("fresh picture"), N("0"))
       [] name = N("disconnect.py") -> IF check # 0 THEN ServerReply(store, check, ServerJsonType \o ServerOpen(request), <<>>) ELSE ServerReply(store, 200, ServerJsonType \o ServerOpen(request), N("{\"account_id\": \"b'") \o hint \o N("'\"}"))
       [] name = N("disconnect_failure.py") -> ServerReply(store, 599, ServerJsonType \o ServerOpen(request), N("Server failure"))
       [] name = N("select_manifest_in_root_manifest.py") -> ServerReply(ServerMark(store, ServerFedKey(N("manifest")), ServerFirst(q, N("manifest_url"), <<>>)), 200, ServerHtml, N("/.well-known/web-identity"))
       [] name = N("set-well-known-format.py") -> ServerReply(ServerMark(store, ServerFedKey(N("form")), ServerFirst(q, N("format"), N("default"))), 200, ServerHtml, N("/.well-known/web-identity"))
       [] name = N("set_accounts_cookie.py") ->
            ServerReply(store, 200, <<<<N("Set-Cookie"), N("accounts=") \o left \o N("; SameSite=None; Secure; HttpOnly")>>>> \o ServerHtml,
                        N("<!DOCTYPE html>\n<script>\nif (window.opener) {\n  window.opener.postMessage(\"done_loading\", \"*\");\n  window.close();\n}\n</script>\n"))
       [] name = N("acao-cors.py") -> ServerReply(store, 200, ServerAllow(request), <<>>)
       [] name = N("no-cors.py") -> ServerReply(store, 200, <<>>, <<>>)
       [] OTHER -> ServerFedToken(request, store, q, name)
\* The handlers of storage-access-api/resources/*.py.
ServerAccessPages(request, store, q, name) ==
  LET sent == ServerHeader(request, N("cookie"), <<>>)
      Json(type) == ServerCookieList(request, type)
      Site(word) == <<N("Set-Cookie"), N("samesite_") \o WebLower(word) \o N("=test; path=/; SameSite=") \o word \o N("; Secure")>>
      Seen(word) == IF ServerCookie(request, N("samesite_") \o WebLower(word)) = Absent THEN <<>> ELSE word
      Fetched(word) == N("if (cookies.hasOwnProperty(\"samesite_") \o WebLower(word) \o N("\")) message += \"") \o word \o N("\";\n")
      Given(key) == ServerFirst(q, key, Absent)
      isActive == ServerHeader(request, N("sec-fetch-storage-access"), <<>>) = N("active")
      Stash(isRetry) == <<"access", Given(N("key")) \o (IF isRetry /\ isActive THEN N("active") ELSE <<>>) \o (IF Given(N("redirected")) # Absent THEN N("redirected") ELSE <<>>)>>
      allowed == Given(N("retry-allowed-origin"))
      retry == CASE allowed = Absent -> <<>> [] allowed = <<42>> -> <<<<N("Activate-Storage-Access"), N("retry; allowed-origin=*")>>>> [] allowed = <<>> -> <<<<N("Activate-Storage-Access"), N("retry")>>>>
                 [] OTHER -> <<<<N("Activate-Storage-Access"), N("retry; allowed-origin=\"") \o allowed \o <<34>>>>>>
      location == Given(IF isActive THEN N("once-active-redirect-location") ELSE N("redirect-location"))
      framed == IF Given(N("script")) = Absent THEN <<>>
                ELSE N("\n    <!DOCTYPE html>\n  <meta charset=\"utf-8\">\n  <title>Subframe with script</title>\n  <script src=\"/resources/testharness.js\"></script>\n  <script src=\"/resources/testdriver.js\"></script>\n  <script src=\"/resources/testdriver-vendor.js\"></script>\n  <script>\n    var should_ack_load = false;\n  </script>\n\n  <body>\n  <script src=\"")
                     \o Given(N("script")) \o N("\"></script>\n  </body>\n\n  ")
      Noted(isRetry) == Append(store, <<Stash(isRetry), ServerHeaderLists(request)>>)
  IN CASE name = N("nested-handle-storage-access-headers.py") -> ServerReply(store, 200, ServerHtml, framed)
       [] name \in {N("handle-headers-retry.py"), N("handle-headers-non-retry.py"), N("retrieve-storage-access-headers.py")} /\ Given(N("key")) = Absent -> ServerReply(store, 400, <<>>, <<>>)
       [] name = N("handle-headers-retry.py") ->
            ServerReply(Noted(TRUE), IF location = Absent THEN 200 ELSE 302, ServerHtml \o retry \o (IF location = Absent THEN <<>> ELSE <<<<N("Location"), location>>>>), framed)
       [] name = N("handle-headers-non-retry.py") -> ServerReply(Noted(FALSE), 200, ServerHtml \o ServerIf(Given(N("load")) # Absent, N("Activate-Storage-Access"), N("load")), framed)
       [] name = N("retrieve-storage-access-headers.py") ->
            LET kept == ServerFirst(store, Stash(FALSE), Absent) IN IF kept = Absent THEN ServerReply(store, 204, <<>>, <<>>) ELSE ServerReply(ServerDrop(store, Stash(FALSE)), 200, <<>>, kept)
       [] name = N("echo-cookie-header.py") -> ServerReply(store, 200, IF ServerHeader(request, N("origin"), Absent) = Absent THEN ServerHtml ELSE ServerPlain \o ServerOpen(request), sent)
       [] name = N("set-cookie-header.py") -> ServerReply(store, 200, <<<<N("Set-Cookie"), WebPercentDecode(IF request.url.query = Empty THEN <<>> ELSE request.url.query)>>>>, <<>>)
       [] name = N("get_cookies.py") -> ServerReply(store, 200, Json(N("application/json")), ServerCookiesJson(request))
       [] name = N("set_cookies.py") -> ServerReply(store, 200, Json(N("text/html; charset=utf-8")) \o <<Site(N("Strict")), Site(N("Lax")), Site(N("None"))>>, N("<!DOCTYPE html>"))
       [] name = N("script-with-cookie-header.py") ->
            ServerReply(store, 200, ServerHtml, N("\n  <!DOCTYPE html>\n  <meta charset=\"utf-8\">\n  <title>Subframe with HTTP Cookies</title>\n  <script src=\"/resources/testharness.js\"></script>\n  <script src=\"/resources/testdriver.js\"></script>\n  <script src=\"/resources/testdriver-vendor.js\"></script>\n  <script>\n    var httpCookies = \"")
              \o sent \o N("\";\n    var should_ack_load = ") \o (IF ServerFirst(q, N("should_ack_load"), <<>>) = N("true") THEN N("true") ELSE N("false"))
              \o N(";\n  </script>\n\n  <body>\n  <script src=\"") \o ServerFirst(q, N("script"), <<>>) \o N("\"></script>\n  </body>\n  "))
       [] name = N("embedded_worker.py") ->
            ServerReply(store, 200, Json(N("text/javascript")), N("\"use strict\";\nself.onmessage = async (message) => {\n  function reply(data) { self.postMessage({data}); }\n  switch (message.data.command) {\n    case \"fetch\": {\n      const response = await fetch(message.data.url, {mode: 'cors', credentials: 'include'}).then((resp) => resp.text());\n      reply(response);\n      break;\n    }\n    case \"load\": {\n      reply(\"")
              \o sent \o N("\");\n      break;\n    }\n    default:\n  }\n};\n"))
       [] name = N("shared-worker-cookies.py") ->
            ServerReply(store, 200, Json(N("text/javascript")), N("let connection_count = 0;\nself.onconnect = (e) => {\n  connection_count++;\n  fetch(\"/storage-access-api/resources/get_cookies.py\", {credentials: 'include'}).then((resp) => {\n    resp.json().then((cookies) => {\n      let message = \"ReadOnLoad:")
              \o Seen(N("Strict")) \o Seen(N("Lax")) \o Seen(N("None")) \o N(",ReadOnFetch:\";\n") \o Fetched(N("Strict")) \o Fetched(N("Lax")) \o Fetched(N("None"))
              \o N("      message += \",ConnectionsMade:\" + connection_count;\n      e.ports[0].postMessage(message);\n    });\n  });\n}\n"))
       [] OTHER -> [response |-> Absent, store |-> store]
