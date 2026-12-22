\* The handlers of workers/*.py, and Absent for another path.
ServerControllable(request, store, q) ==
  LET Given(name) == ServerFirst(q, name, Absent)
      Quoted(name, default) == QuoteJSONString(ServerFirst(q, name, default))
      fresh == <<<<N("Cache-Control"), N("no-store")>>>>
      Marked(kept, key) == IF key = Absent THEN kept ELSE Append(ServerDrop(kept, key), <<key, N("True")>>)
      isReleased == Given(N("relKey")) = Absent \/ ServerFirst(store, Given(N("relKey")), Absent) # Absent
      answer == ServerReply(ServerDrop(Marked(store, Given(N("reqKey"))), Given(N("relKey"))), 200, ServerScript \o fresh,
                            N("\nconst EARLY_LOG = [];\nlet count = 0;\n\nif (") \o Quoted(N("bcName"), <<>>) \o N(") {\n  const bc = new BroadcastChannel(") \o Quoted(N("bcName"), <<>>) \o N(");\n  bc.postMessage({event: 'started', tag: ") \o Quoted(N("tag"), N("loaded")) \o N(", time: Date.now()});\n  bc.close();\n}\n\nif (") \o Quoted(N("lockName"), <<>>) \o N(" && navigator.locks) {\n  navigator.locks.request(") \o Quoted(N("lockName"), <<>>) \o N(", {mode: 'shared'}, () => {\n    return new Promise(() => {});\n  });\n}\n\nself.onmessage = (event) => {\n  const msg = event.data;\n  if (msg && msg.cmd === 'early') {\n    EARLY_LOG.push(msg.value);\n    return;\n  }\n  if (msg && msg.cmd === 'attach-port') {\n    const [directPort] = event.ports;\n    directPort.onmessage = (pe) => {\n      directPort.postMessage({echo: pe.data, count: ++count});\n    };\n    directPort.postMessage({ready: true, earlyLog: EARLY_LOG.slice()});\n    return;\n  }\n  self.postMessage({tag: ") \o Quoted(N("tag"), N("loaded")) \o N(", count: ++count, echo: msg, earlyLog: EARLY_LOG.slice()});\n};\n"))
  IN CASE Given(N("action")) = N("release") -> ServerReply(Marked(store, Given(N("relKey"))), 200, ServerPlain \o fresh, N("released"))
       [] Given(N("action")) = N("poll_requested") -> ServerReply(store, 200, ServerPlain \o fresh, IF ServerFirst(store, Given(N("reqKey")), Absent) = Absent THEN N("pending") ELSE N("requested"))
       [] isReleased -> answer
       [] request.waited >= 60000 -> ServerReply(store, 504, ServerPlain \o fresh, N("timed out waiting for release"))
       [] OTHER -> [store |-> answer.store, response |-> [isHeld |-> TRUE] @@ answer.response]
ServerWorkers(request, store, q) ==
  LET path == WebWritePath(request.url)
      Is(end) == path = N("/workers/") \o end
      To(name) == ServerSay(ServerReply(store, 302, <<<<N("Location"), N("../gamma/") \o name>>>>, N("postMessage('executed redirecting script');")), N("Moved"))
      star == <<<<N("Access-Control-Allow-Origin"), <<42>>>>>>
      origin == ServerHeader(request, N("origin"), Absent)
      shared == <<<<N("Access-Control-Allow-Credentials"), N("true")>>>> \o ServerIf(origin # Absent, N("Access-Control-Allow-Origin"), origin)
      cookie == LET held == ServerCookie(request, N("COOKIE_NAME")) IN IF held = Absent THEN <<>> ELSE held
      referrer == ServerHeader(request, N("referer"), <<>>)
  IN CASE Is(N("support/nosiniff-error-worker.py")) -> ServerReply(store, 200, ServerHtml \o <<<<N("X-Content-Type-Options"), N("nosniff")>>>>, <<>>)
       [] Is(N("support/imported_script.py")) -> ServerReply(store, 200, <<<<N("Content-Type"), ServerFirst(q, N("mime"), <<>>)>>>>, <<>>)
       [] Is(N("interfaces/WorkerGlobalScope/location/helper-redirect.py")) -> ServerReply(store, 302, <<<<N("Location"), N("post-location-members.js?a")>>>>, <<>>)
       [] Is(N("baseurl/beta/import.py")) -> To(N("import.js"))
       [] Is(N("baseurl/beta/importScripts.py")) -> To(N("importScripts.js"))
       [] Is(N("baseurl/beta/worker.py")) -> To(N("worker.js"))
       [] Is(N("baseurl/beta/xhr-worker.py")) -> To(N("xhr-worker.js"))
       [] Is(N("baseurl/beta/xhr.py")) -> To(N("xhr.js"))
       [] Is(N("modules/resources/redirect.py")) -> ServerReply(store, 302, <<<<N("Location"), ServerFirst(q, N("location"), <<>>)>>>>, <<>>)
       [] Is(N("modules/resources/export-credentials.py")) -> ServerReply(store, 200, ServerScript \o shared, N("export const cookie = '") \o cookie \o N("';"))
       [] Is(N("modules/resources/export-on-load-script.py")) ->
            ServerReply(store, 200, ServerScript \o star \o <<<<N("Access-Control-Allow-Headers"), N("Service-Worker")>>>>, N("export const importedModules = ['export-on-load-script.js'];// 1767225600"))
       [] Is(N("modules/resources/export-referrer-checker.py")) -> ServerReply(store, 200, ServerScript \o star, N("export const referrer = '") \o referrer \o N("';"))
       [] Is(N("modules/resources/postmessage-credentials.py")) -> ServerReply(store, 200, ServerScript \o shared, N("if ('DedicatedWorkerGlobalScope' in self &&    self instanceof DedicatedWorkerGlobalScope) {  postMessage('") \o cookie \o N("');} else if (    'SharedWorkerGlobalScope' in self &&    self instanceof SharedWorkerGlobalScope) {  onconnect = e => e.ports[0].postMessage('") \o cookie \o N("');}"))
       [] Is(N("modules/resources/postmessage-referrer-checker.py")) -> ServerReply(store, 200, ServerScript \o star, N("if ('DedicatedWorkerGlobalScope' in self &&    self instanceof DedicatedWorkerGlobalScope) {  postMessage('") \o referrer \o N("');} else if (    'SharedWorkerGlobalScope' in self &&    self instanceof SharedWorkerGlobalScope) {  onconnect = e => e.ports[0].postMessage('") \o referrer \o N("');}"))
       [] Is(N("support/dedicated-worker-in-shared-worker/controllable-script.py")) -> ServerControllable(request, store, q)
       [] OTHER -> [response |-> Absent, store |-> store]
