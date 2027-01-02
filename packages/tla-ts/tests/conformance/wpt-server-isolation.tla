\* The handlers of the tests of cross-origin isolation.
ServerPolicies(q, name) == LET all == SelectSeq(q, LAMBDA x : x[1] = N("value")) IN [i \in DOMAIN all |-> <<name, all[i][2]>>]
ServerOpenerPage(request, store, q) ==
  LET form == IF request.method = N("POST") THEN WebParseForm(request.body) ELSE q
      Given(name) == ServerFirst(form, name, Absent)
      Sent(key, name) == ServerIf(Given(key) \notin {Absent, <<>>}, name, Given(key))
      list == ServerHtml \o Sent(N("coop"), N("Cross-Origin-Opener-Policy")) \o Sent(N("coop-report-only"), N("Cross-Origin-Opener-Policy-Report-Only"))
              \o Sent(N("coep"), N("Cross-Origin-Embedder-Policy")) \o Sent(N("coep-report-only"), N("Cross-Origin-Embedder-Policy-Report-Only")) \o ServerIf(Given(N("cache")) # Absent, N("Cache-Control"), N("max-age=3600"))
      names == <<N("navHistory"), N("avoidBackAndForth"), N("navigate"), N("channel"), N("responseToken"), N("iframeToken")>>
      params == JoinUnits([i \in DOMAIN names |-> ServerQuote(names[i]) \o N(": ") \o (IF Given(names[i]) = Absent THEN N("null") ELSE ServerQuote(Given(names[i])))], N(", "))
  IN IF Given(N("redirect")) # Absent THEN ServerReply(store, 302, list \o <<<<N("Location"), Given(N("redirect"))>>>>, <<>>)
     ELSE ServerReply(store, 200, list, N("\n<!doctype html>\n<meta charset=utf-8>\n<script src=\"/common/get-host-info.sub.js\"></script>\n<script src=\"/html/cross-origin-opener-policy/resources/fully-loaded.js\"></script>\n<body>\n<script>\n  const params = ") \o <<123>> \o params \o <<125>> \o N(";\n  const navHistory = params.navHistory;\n  const avoidBackAndForth = params.avoidBackAndForth;\n  const navigate = params.navigate;\n  if (navHistory !== null) {\n    fullyLoaded().then(() => {\n      history.go(Number(navHistory));\n    });\n  } else if (navigate !== null && (history.length === 1 || !avoidBackAndForth)) {\n    fullyLoaded().then(() => {\n      self.location = navigate;\n    });\n  } else {\n    let openerDOMAccessAllowed = false;\n    try {\n      openerDOMAccessAllowed = !!self.opener.document.URL;\n    } catch(ex) {\n    }\n    // Handle the response from the frame, closing the popup once the\n    // test completes.\n    addEventListener(\"message\", event => {\n      if (event.data == \"close\") {\n        close();\n      }\n    });\n    iframe = document.createElement(\"iframe\");\n    iframe.onload = () => {\n      const payload = { name: self.name, opener: !!self.opener, openerDOMAccess: openerDOMAccessAllowed };\n      iframe.contentWindow.postMessage(payload, \"*\");\n    };\n    const channelName = params.channel;\n    const responseToken = params.responseToken;\n    const iframeToken = params.iframeToken;\n    iframe.src = `${get_host_info().HTTPS_ORIGIN}/html/cross-origin-opener-policy/resources/postback.html` +\n                 `?channel=${encodeURIComponent(channelName)}` +\n                 `&responseToken=${responseToken}` +\n                 `&iframeToken=${iframeToken}`;\n    document.body.appendChild(iframe);\n  }\n</script>\n</body>\n"))
\* The reports that a key's endpoint got, whose arrays are kept as text.
ServerReported(request, store, q) ==
  LET named == ServerFirst(q, N("endpoint"), Absent)
      key == N("coep ") \o ServerFirst(q, N("key"), CASE named = N("endpoint") -> N("01234567-0123-0123-0123-0123456789AB") [] named = N("report-only-endpoint") -> N("01234567-0123-0123-0123-0123456789CD") [] OTHER -> <<>>)
      kept == ServerFirst(store, key, <<>>)
      text == MimeTrim(request.body)
      list == <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Methods"), N("OPTIONS, GET, POST")>>, <<N("Access-Control-Allow-Headers"), N("Content-Type")>>, ServerFresher[1]>>
  IN CASE request.method = N("OPTIONS") -> ServerReply(store, 200, list, <<>>)
       [] key = N("coep ") -> ServerReply(store, 400, list, N("invalid endpoint"))
       [] request.method = N("POST") -> ServerReply(Append(ServerDrop(store, key), <<key, Append(kept, SubSeq(text, 2, Len(text) - 1))>>), 200, list, N("done"))
       [] request.method = N("GET") -> ServerReply(ServerDrop(store, key), 200, Append(list, <<N("Content-Type"), N("application/json")>>), <<91>> \o JoinUnits(kept, <<44>>) \o <<93>>)
       [] OTHER -> ServerReply(store, 400, list, N("invalid method"))
ServerGuardedImage(request, store, q) ==
  LET hasTag == ServerHeader(request, N("if-none-match"), Absent) = N("some-etag")
      list == <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Methods"), N("OPTIONS, GET, POST")>>, <<N("Access-Control-Allow-Headers"), N("Content-Type")>>>>
      cached == Append(list, <<N("Cache-Control"), IF ServerFirst(q, N("revalidate"), Absent) = N("true") THEN N("max-age=0, must-revalidate") ELSE N("max-age=3600")>>)
      guarded == ServerIf(ServerFirst(q, N("corp-cross-origin"), <<>>) # <<>>, N("Cross-Origin-Resource-Policy"), N("cross-origin"))
  IN CASE request.method = N("OPTIONS") -> ServerReply(store, 200, list, <<>>)
       [] hasTag -> ServerReply(store, 304, cached, <<>>)
       [] OTHER -> ServerReply(store, 200, cached \o guarded \o <<<<N("Etag"), N("some-etag")>>, <<N("Content-Type"), N("image/png")>>>>,
                               <<137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 1, 3, 0, 0, 0, 37, 219, 86, 202, 0, 0, 0, 3, 80, 76, 84, 69, 0, 0, 0, 167, 122, 61, 218, 0, 0, 0, 1, 116, 82, 78, 83, 0, 64, 230, 216, 102, 0, 0, 0, 10, 73, 68, 65, 84, 8, 215, 99, 96, 0, 0, 0, 2, 0, 1, 226, 33, 188, 51, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130>>)
ServerIsolated(request, store, q, path) ==
  LET Is(name) == LET at == Len(path) - Len(name) IN at >= 0 /\ SubSeq(path, at + 1, Len(path)) = name
      Given(name) == ServerFirst(q, name, <<>>)
      embedder == N("Cross-Origin-Embedder-Policy")
      count == ServerFirst(store, N("soft-update"), 0)
      raw == IF request.url.query = Empty THEN <<>> ELSE request.url.query
  IN CASE Is(N("/coop-coep.py")) -> ServerOpenerPage(request, store, q)
       [] Is(N("/resources/report.py")) -> ServerReported(request, store, q)
       [] Is(N("/corp-image.py")) -> ServerGuardedImage(request, store, q)
       [] Is(N("/empty-coep.py")) -> ServerReply(store, 200, ServerHtml \o ServerPolicies(q, embedder), <<>>)
       [] Is(N("/shared-worker-fetch.js.py")) -> ServerReply(store, 200, ServerScript \o ServerPolicies(q, embedder), N("\n'use strict';\n\nonconnect = (event) => {\n  const port = event.ports[0];\n\n  port.onmessage = (event) => {\n    fetch(event.data, { mode: 'no-cors' })\n      .then(\n        () => port.postMessage('success'),\n        () => port.postMessage('failure')\n      );\n  };\n\n  port.postMessage('ready');\n};"))
       [] Is(N("/dedicated-worker-supporting-revalidation.py")) ->
            IF ServerHeader(request, N("if-none-match"), Absent) # Absent THEN ServerReply(store, 304, <<>>, <<>>)
            ELSE ServerReply(store, 200, ServerScript \o <<<<embedder, N("require-corp")>>, <<N("Cache-Control"), N("private, max-age=0, must-revalidate")>>, <<N("ETag"), N("abcdef")>>>>, N("self.onmessage = (e) => { self.postMessage('LOADED'); };"))
       [] Is(N("/redirect_none_to_credentialless.py")) ->
            ServerReply(store, 302, <<<<N("Location"), Given(N("redirectTo")) \o N("&pipe=|header(cross-origin-embedder-policy, credentialless)|header(cross-origin-resource-policy, cross-origin)")>>>>, <<>>)
       [] Is(N("/soft-update-sw.py")) ->
            ServerReply(Append(ServerDrop(store, N("soft-update")), <<N("soft-update"), count + 1>>), 200, ServerScript \o <<<<embedder, N("credentialless")>>>>, N("// ") \o IntUnits(count) \o N("\nself.addEventListener(\"install\", () => self.skipWaiting());\nself.addEventListener(\"message\", event => event.ports[0].postMessage(self.crossOriginIsolated));\nself.addEventListener(\"fetch\", event => event.respondWith(new Response(\"\")));\n"))
       [] Is(N("/csp-sandbox.py")) ->
            ServerReply(store, 200, ServerHtml \o <<<<N("Cross-Origin-Opener-Policy"), Given(N("coop"))>>, <<embedder, Given(N("coep"))>>, <<N("Content-Security-Policy"), N("sandbox ") \o Given(N("sandbox")) \o N(";")>>>>, N("\n<!doctype html>\n<meta charset=utf-8>\n<script src=\"/common/get-host-info.sub.js\"></script>\n<script src=\"/html/cross-origin-opener-policy/resources/fully-loaded.js\"></script>\n<script>\n  const params = new URL(location).searchParams;\n  params.delete(\"sandbox\");\n  const navigate = params.get(\"navigate\");\n  if (navigate) {\n    fullyLoaded().then(() => {\n      self.location = navigate;\n    });\n  } else {\n    window.open(`/html/cross-origin-opener-policy/resources/coop-coep.py?${params}`);\n  }\n</script>\n"))
       [] Is(N("/measure-memory/resources/redirect.py")) ->
            ServerReply(store, ServerNumber(ServerFirst(q, N("status"), N("302"))), <<<<N("Location"), Given(N("location"))>>, <<embedder, N("require-corp")>>, <<N("Cross-Origin-Resource-Policy"), N("cross-origin")>>>>, <<>>)
       [] OTHER -> ServerReply(store, 302, <<<<N("Location"), raw>>>>, <<>>)
\* The handlers of the tests of connection allowlists.
ServerEchoed(request, name) == LET found == FetchGet(request.list, name) IN IF found = Absent THEN N("null") ELSE ServerQuote(found)
ServerAllowlists(request, store, q, path) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      open == <<<<N("Access-Control-Allow-Origin"), <<42>>>>, <<N("Access-Control-Allow-Methods"), N("GET, POST, OPTIONS")>>, <<N("Access-Control-Allow-Headers"), <<42>>>>>>
      key == Given(N("key"))
      Sent(name, header) == ServerIf(Given(name) # Absent, header, Given(name))
  IN CASE path = N("key-value-store.py") ->
            IF request.method = N("OPTIONS") THEN ServerReply(store, 200, open, <<>>)
            ELSE IF Given(N("value")) \notin {Absent, <<>>} THEN ServerReply(Append(ServerDrop(store, key), <<key, Given(N("value"))>>), 200, open, <<>>)
            ELSE ServerReply(ServerDrop(store, key), 200, open, ServerFirst(store, key, <<>>))
       [] path = N("embedded-enforcement-child.py") ->
            ServerReply(store, 200, ServerHtml \o Sent(N("allow_from"), N("Allow-Connection-Allowlist-From")) \o Sent(N("allowlist"), N("Connection-Allowlist")),
                        N("<!DOCTYPE html>\n<meta charset=\"utf-8\">\n<script>\n  window.top.postMessage({\"connectionAllowlistChildLoaded\": true, \"id\": ") \o ServerQuote(ServerFirst(q, N("id"), <<>>))
                        \o N(", \"secRequiredConnectionAllowlist\": ") \o ServerEchoed(request, N("sec-required-connection-allowlist")) \o N(", \"xInjected\": ") \o ServerEchoed(request, N("x-injected"))
                        \o N("}, \"*\");\n</script>\n<body>child</body>\n"))
       [] path = N("fedcm-rp-iframe.py") ->
            ServerReply(store, 200, ServerHtml \o ServerIf(Given(N("report_id")) # Absent, N("Reporting-Endpoints"), N("endpoint=\"/reporting/resources/report.py?reportID=") \o Given(N("report_id")) \o <<34>>)
                                    \o Sent(N("allowlist"), N("Connection-Allowlist")) \o Sent(N("report_only"), N("Connection-Allowlist-Report-Only")),
                        N("<!DOCTYPE html>\n<meta charset=\"utf-8\">\n<script src=\"/resources/testdriver.js\"></script>\n<script src=\"/resources/testdriver-vendor.js\"></script>\n<body>\n<script type=\"module\">\nimport {\n  fedcm_expect_dialog,\n  fedcm_get_dialog_type_promise,\n} from '/fedcm/support/fedcm-helper.sub.js';\n\nconst contextTarget = window.top;\nif (contextTarget && contextTarget !== window) {\n  window.test_driver.set_test_context(contextTarget);\n}\n\nwindow.runFedCmAndSelectFirstAccount = async (rawOptions) => {\n  const options = JSON.parse(JSON.stringify(rawOptions));\n  const credentialPromise = navigator.credentials.get(options);\n  try {\n    const type = await fedcm_expect_dialog(\n        credentialPromise,\n        fedcm_get_dialog_type_promise(null));\n    if (type !== 'AccountChooser') {\n      return {status: 'unexpected_dialog', dialogType: type};\n    }\n    await window.test_driver.select_fedcm_account(0);\n    const cred = await credentialPromise;\n    return {status: 'resolved', token: cred.token};\n  } catch (err) {\n    return {status: 'rejected', name: err.name};\n  }\n};\n\nwindow.runFedCmExpectImmediateFailure = async (rawOptions) => {\n  const options = JSON.parse(JSON.stringify(rawOptions));\n  try {\n    const cred = await navigator.credentials.get(options);\n    return {status: 'resolved', token: cred.token};\n  } catch (err) {\n    return {status: 'rejected', name: err.name};\n  }\n};\n\nwindow.triggerSentinelNavigation = (sentinelUrl) => {\n  return new Promise((resolve) => {\n    const child = document.createElement('iframe');\n    child.onload = () => resolve();\n    child.onerror = () => resolve();\n    child.src = sentinelUrl;\n    document.body.appendChild(child);\n  });\n};\n\nwindow.rpFrameReady = true;\n</script>\n</body>\n"))
       [] OTHER -> ServerReply(store, 404, <<>>, <<>>)
