\* Module scripts (HTML §8.1.4), import maps (§8.1.6) and the module host hooks (§8.1.7.7). A script's host fields are [base, credentials,
\* policy], with base its base URL. The agent's scripts keep those of each classic script, by <<realm, file>>. A page's modules are its
\* module map, from <<url, type>> to [m, error, ready], where m is the module's number, error its parse error or Empty, and ready the time
\* when its response was there. importMap is [imports, scopes, integrity], lists of <<key, value>> in the order that they are looked through,
\* and resolved the page's resolved module set of <<base, specifier, isLoose>>.
WebParseModule(s, source) == Assert(FALSE, "tla-ts can't parse a module script without the page")
ScriptPlain == [url |-> Absent, base |-> Absent, isMuted |-> FALSE, credentials |-> N("same-origin"), policy |-> <<>>]
ScriptHostOf(s, script) ==
  [base |-> IF script.isMuted THEN WebParseUrl(N("about:blank"), Empty).url ELSE IF script.base # Absent THEN script.base ELSE IF script.url = Absent THEN WebBaseUrl(s, WebPage(s).document) ELSE WebParseUrl(script.url, Empty).url,
   url |-> script.url, credentials |-> script.credentials, policy |-> script.policy, isMuted |-> script.isMuted] @@ CspTrust(script)
\* Keeps the host fields of the classic script in a file as it starts to run.
WebKnowScript(known, file) ==
  LET s == LoafKnown(known, file)
      key == <<s.realmId, file>>
      scripts == WebState(s).scripts
      host == ScriptHostOf(s, WebState(s).script)
  IN IF key \in DOMAIN scripts THEN IF scripts[key] = host THEN s ELSE SetWebState(s, [scripts |-> (key :> Null) @@ scripts])
     ELSE SetWebState(s, [scripts |-> (key :> host) @@ scripts])
\* The host fields of the module or the evaluated string that an environment is in, or Absent.
ScriptOwner(s, env) ==
  IF env = 0 THEN Absent ELSE
  LET e == E(s, env) IN IF e.kind = "module" THEN ModuleAt(s, e.module).host ELSE IF "parse" \in DOMAIN e THEN WebState(s).parsed[e.parse] ELSE ScriptOwner(s, e.outer)
ScriptCaller(s, frame) == IF frame = Null THEN Null ELSE IF "f" \notin DOMAIN frame THEN Null ELSE IF O(s, frame.f).class = "function" THEN frame.f ELSE ScriptCaller(s, frame.next)
\* The place of a call in the code of the function or script that made it, or <<>>.
ScriptSite(s, frame) ==
  CASE frame = Null -> <<>>
    [] frame.next = Null -> frame.site
    [] OTHER -> IF O(s, frame.next.f).class = "function" THEN frame.site ELSE ScriptSite(s, frame.next)
\* The host fields of the script or module whose code runs.
ScriptActive(s) ==
  LET caller == ScriptCaller(s, s.callers)
      owner == IF caller = Null THEN Absent ELSE ScriptOwner(s, O(s, caller).slots.env)
      site == ScriptSite(s, s.callers)
      \* Another page's eval() runs in that page, for the script that called it.
      home == IF caller = Null THEN s.realmId ELSE O(s, caller).slots.realm
      key == <<home, IF site = <<>> THEN 0 ELSE PositionFile(site)>>
      scripts == WebState(s).scripts
  IN CASE owner # Absent -> owner [] key \in DOMAIN scripts /\ (IF key \in DOMAIN scripts THEN scripts[key] # Null ELSE FALSE) -> scripts[key]
       [] OTHER -> ScriptHostOf(IF home = s.realmId THEN s ELSE EnterRealm(s, home), WebState(s).script)
WebKnowCode(s) == SetWebState(s, [parsed |-> (s.evalCount + 1 :> ScriptActive(s)) @@ WebState(s).parsed])
\* A direct eval's arguments, for the code of a file.
WebEvalFrom(r, file) == IF IsAbrupt(r) THEN r ELSE [r EXCEPT !.s = SetWebState(@, [evalFile |-> file])]
WebKnowDirect(s, ctx) == SetWebState(s, [parsed |-> (s.evalCount + 1 :> ScriptHost(s, ctx, WebState(s).evalFile)) @@ WebState(s).parsed])
\* The host fields of the active script.
ScriptHost(s, ctx, file) ==
  LET owner == ScriptOwner(s, ctx.lex)
      key == <<s.realmId, file>>
      scripts == WebState(s).scripts
  IN IF owner # Absent THEN owner ELSE IF key \notin DOMAIN scripts THEN ScriptHostOf(s, WebState(s).script)
     ELSE IF scripts[key] = Null THEN WebStopWhere("import() in a script that the page also has at another URL") ELSE scripts[key]

\* Resolving a specifier (§8.1.6.1), as Ok(s, url).
ScriptIsLoose(url) == url = Absent \/ (IF url = Absent THEN TRUE ELSE WebIsSpecial(url))
ScriptLikeUrl(units, base) ==
  LET isRelative == FetchStarts(units, N("/")) \/ FetchStarts(units, N("./")) \/ FetchStarts(units, N("../"))
      r == WebParseUrl(units, IF isRelative THEN base ELSE Empty)
  IN IF r.ok THEN r.url ELSE Absent
ScriptEnds(units) == units # <<>> /\ (IF units = <<>> THEN FALSE ELSE units[Len(units)] = 47)
ScriptIsPrefix(key, units) == ScriptEnds(key) /\ FetchStarts(units, key)
\* The match of a specifier in a map, as Ok(s, url), with Absent for none.
ScriptMatch(s, map, i, units, isLoose) ==
  IF i > Len(map) THEN Ok(s, Absent) ELSE
  LET key == map[i][1]
      value == map[i][2]
      rest == SubSeq(units, Len(key) + 1, Len(units))
      url == WebParseUrl(rest, value)
  IN IF key = units THEN IF value = Null THEN ThrowTypeError(s) ELSE Ok(s, value)
     ELSE IF ~(ScriptIsPrefix(key, units) /\ isLoose) THEN ScriptMatch(s, map, i + 1, units, isLoose)
     ELSE IF value = Null THEN ThrowTypeError(s)
     ELSE IF ~url.ok THEN ThrowTypeError(s) ELSE IF ~FetchStarts(WebWriteUrl(url.url), WebWriteUrl(value)) THEN ThrowTypeError(s) ELSE Ok(s, url.url)
ScriptMatchScopes(s, scopes, base, units, isLoose) ==
  IF scopes = <<>> THEN Ok(s, Absent) ELSE
  LET prefix == Head(scopes)[1]
      r == IF prefix = base \/ ScriptIsPrefix(prefix, base) THEN ScriptMatch(s, Head(scopes)[2], 1, units, isLoose) ELSE Ok(s, Absent)
  IN IF IsAbrupt(r) THEN r ELSE IF Val(r) # Absent THEN r ELSE ScriptMatchScopes(s, Tail(scopes), base, units, isLoose)
ScriptResolve(s, base, specifier) ==
  LET map == WebPage(s).importMap
      baseUnits == WebWriteUrl(base)
      asUrl == ScriptLikeUrl(specifier, base)
      units == IF asUrl = Absent THEN specifier ELSE WebWriteUrl(asUrl)
      isLoose == ScriptIsLoose(asUrl)
      scoped == ScriptMatchScopes(s, map.scopes, baseUnits, units, isLoose)
      plain == ScriptMatch(s, map.imports, 1, units, isLoose)
      found == IF IsAbrupt(scoped) THEN scoped ELSE IF Val(scoped) # Absent THEN scoped ELSE IF IsAbrupt(plain) THEN plain ELSE IF Val(plain) # Absent THEN plain ELSE Ok(s, asUrl)
  IN IF IsAbrupt(found) THEN found ELSE IF Val(found) = Absent THEN ThrowTypeError(s)
     ELSE Ok(SetWebPage(s, [resolved |-> WebPage(s).resolved \cup {<<baseUnits, units, isLoose>>}]), Val(found))
ScriptIntegrity(s, url) == LET found == SelectSeq(WebPage(s).importMap.integrity, LAMBDA x : x[1] = WebWriteUrl(url)) IN IF found = <<>> THEN <<>> ELSE found[1][2]

\* Import maps (§8.1.6.3). A map's entries are in descending order of their keys.
ScriptOrder(entries) ==
  LET keys == SortCodeUnits({entry[1] : entry \in Range(entries)})
      Final(key) == entries[CHOOSE i \in DOMAIN entries : entries[i][1] = key /\ \A j \in DOMAIN entries : entries[j][1] = key => j <= i]
  IN [i \in DOMAIN keys |-> Final(keys[Len(keys) + 1 - i])]
ScriptIsMap(s, v) == IsObject(v) /\ (IF IsObject(v) THEN O(s, v).class # "array" ELSE FALSE)
ScriptPairs(s, v) == Val(EnumerableOwnProperties(s, v, "pair"))
ScriptSpecifiers(s, v, base) ==
  LET Key(units) == LET url == ScriptLikeUrl(units, base) IN IF url = Absent THEN units ELSE WebWriteUrl(url)
      Value(key, given) ==
        LET url == IF IsString(given) THEN ScriptLikeUrl(given.value, base) ELSE Absent IN
        IF url = Absent THEN Null ELSE IF ScriptEnds(key) /\ ~ScriptEnds(WebWriteUrl(url)) THEN Null ELSE url
  IN ScriptOrder(ConcatMap(ScriptPairs(s, v), LAMBDA pair : IF pair[1].value = <<>> THEN <<>> ELSE <<<<Key(pair[1].value), Value(pair[1].value, pair[2])>>>>))
ScriptParseMap(s, units, base) ==
  LET parsed == JSONParse(s, Str(units), Undefined)
      t == parsed.s
      Of(name) == LET found == SelectSeq(ScriptPairs(t, Val(parsed)), LAMBDA pair : pair[1] = name) IN IF found = <<>> THEN Absent ELSE found[1][2]
      imports == Of(SV("imports"))
      scopes == Of(SV("scopes"))
      integrity == Of(SV("integrity"))
      IsBad(v) == v # Absent /\ ~ScriptIsMap(t, v)
      Scope(pair) == LET url == WebParseUrl(pair[1].value, base) IN IF url.ok THEN <<<<WebWriteUrl(url.url), ScriptSpecifiers(t, pair[2], base)>>>> ELSE <<>>
      Digest(pair) == LET url == ScriptLikeUrl(pair[1].value, base) IN IF url = Absent \/ ~IsString(pair[2]) THEN <<>> ELSE <<<<WebWriteUrl(url), pair[2].value>>>>
  IN IF IsAbrupt(parsed) THEN parsed ELSE IF ~ScriptIsMap(t, Val(parsed)) THEN ThrowTypeError(t)
     ELSE IF IsBad(imports) \/ IsBad(scopes) \/ IsBad(integrity) THEN ThrowTypeError(t)
     ELSE IF scopes # Absent /\ (IF scopes = Absent THEN FALSE ELSE \E pair \in Range(ScriptPairs(t, scopes)) : ~ScriptIsMap(t, pair[2])) THEN ThrowTypeError(t)
     ELSE Ok(t, [imports |-> IF imports = Absent THEN <<>> ELSE ScriptSpecifiers(t, imports, base),
                 scopes |-> IF scopes = Absent THEN <<>> ELSE ScriptOrder(ConcatMap(ScriptPairs(t, scopes), Scope)),
                 integrity |-> IF integrity = Absent THEN <<>> ELSE ScriptOrder(ConcatMap(ScriptPairs(t, integrity), Digest))])
\* Merges a new import map into the page's, without the rules that would change what is resolved already.
ScriptMergeMap(s, new) ==
  LET old == WebPage(s).importMap
      resolved == WebPage(s).resolved
      Merge(fresh, known) == ScriptOrder(SelectSeq(fresh, LAMBDA x : \A y \in Range(known) : y[1] # x[1]) \o known)
      IsUsed(prefix, key) == \E record \in resolved : (prefix = record[1] \/ ScriptIsPrefix(prefix, record[1])) /\ (key = record[2] \/ (ScriptIsPrefix(key, record[2]) /\ record[3]))
      Known(prefix) == LET found == SelectSeq(old.scopes, LAMBDA x : x[1] = prefix) IN IF found = <<>> THEN <<>> ELSE found[1][2]
      scopes == [i \in DOMAIN new.scopes |-> LET prefix == new.scopes[i][1] IN <<prefix, Merge(SelectSeq(new.scopes[i][2], LAMBDA x : ~IsUsed(prefix, x[1])), Known(prefix))>>]
      imports == SelectSeq(new.imports, LAMBDA x : \A record \in resolved : ~(x[1] = record[2] \/ (ScriptIsPrefix(x[1], record[2]) /\ record[3])))
      others == SelectSeq(old.scopes, LAMBDA x : \A y \in Range(scopes) : y[1] # x[1])
  IN SetWebPage(s, [importMap |-> [imports |-> Merge(imports, old.imports), scopes |-> ScriptOrder(scopes \o others), integrity |-> Merge(new.integrity, old.integrity)]])
ScriptRegisterMap(s, element) ==
  LET r == ScriptParseMap(s, TrustScriptText(s, element), WebBaseUrl(s, O(s, element).slots.doc)) IN
  IF IsAbrupt(r) THEN WebReport(r.s, r.c.value) ELSE ScriptMergeMap(r.s, Val(r))
\* Speculation rules, which this host reads but never acts on.
ScriptRegisterRules(s, element) ==
  LET parsed == JSONParse(s, Str(TrustScriptText(s, element)), Undefined)
      bad == ThrowTypeError(parsed.s)
  IN IF IsAbrupt(parsed) THEN WebReport(parsed.s, parsed.c.value) ELSE IF ~ScriptIsMap(parsed.s, Val(parsed)) THEN WebReport(bad.s, bad.c.value) ELSE parsed.s

\* Fetching a module script (§8.1.4.2), as [s, entry], with entry Absent where that fails.
ScriptIsJson(essence) == LET n == Len(essence) IN essence \in {N("application/json"), N("text/json")} \/ (n > 5 /\ (IF n > 5 THEN SubSeq(essence, n - 4, n) = N("+json") ELSE FALSE))
ScriptAdd(s, record, host, ready) == Ok([s EXCEPT !.modules = Append(@, [host |-> host, ready |-> ready] @@ record)], Len(s.modules) + 1)
ScriptSynthetic(value) == ModuleRecord("synthetic", None, value, <<>>, <<>>, FALSE, <<>>, <<>>, <<>>, <<>>)
\* Creates a module script of a type from its source, as [s, entry].
ScriptCreate(s, type, units, host, ready) ==
  LET sheet == CSSStyleSheet_new(WebAlloc(s, "CSSStyleSheet", <<>>).s, WebAlloc(s, "CSSStyleSheet", <<>>).v, <<<<>>>>)
      value == CASE type = <<>> -> WebParseModule(s, units) [] type = N("json") -> JSONParse(s, Str(units), Undefined) [] type = N("text") -> Ok(s, Str(units))
                 [] OTHER -> Ok(CssReplaced(sheet.s, Val(sheet), units), Val(sheet))
      made == ScriptAdd(IF type = <<>> THEN SightNoticed(value.s, units) ELSE value.s, IF type = <<>> THEN SourceTextModule(Val(value)) ELSE ScriptSynthetic(Val(value)), host, ready)
  IN IF IsAbrupt(value) THEN [s |-> IF type = N("json") THEN SetSlots(value.s, value.c.value, [parsedAt |-> WebWriteUrl(host.base)]) ELSE value.s, entry |-> [m |-> 0, error |-> value.c.value, ready |-> ready]] ELSE [s |-> made.s, entry |-> [m |-> Val(made), error |-> Empty, ready |-> ready]]
ScriptAccept(destination) ==
  CASE destination = N("json") -> N("application/json,*/*;q=0.5") [] destination = N("style") -> N("text/css,*/*;q=0.1") [] destination = N("text") -> N("text/plain,*/*;q=0.5")
    [] destination = N("image") -> N("image/png,image/svg+xml,image/*;q=0.8,*/*;q=0.5") [] OTHER -> N("*/*")
NavAccept == N("text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
ScriptQuery(s, url, options) ==
  [urls |-> <<url>>, method |-> N("GET"), list |-> <<<<N("Accept"), IF WebFieldOr(options, "isPrefetch", FALSE) THEN NavAccept ELSE ScriptAccept(options.destination)>>>> \o WebFieldOr(options, "list", <<>>), body |-> Absent, hasSource |-> TRUE, mode |-> options.mode, credentials |-> options.credentials, cache |-> IF "cache" \in DOMAIN options THEN options.cache ELSE IF WebPage(s).worker = Absent THEN N("default") ELSE WebFieldOr(WebPage(s).worker, "cache", N("default")), isUnserved |-> WebFieldOr(options, "isUnserved", FALSE),
   redirect |-> WebFieldOr(options, "redirect", N("follow")), mayHold |-> WebFieldOr(options, "mayHold", FALSE), referrer |-> options.referrer, policy |-> IF options.policy = <<>> THEN WebPage(s).referring ELSE options.policy, destination |-> options.destination, integrity |-> options.integrity,
   keepalive |-> FALSE, origin |-> WebOriginUrl(s), taint |-> "basic", isTainted |-> FALSE, isUntimed |-> FALSE, isPassword |-> FALSE, isUpload |-> FALSE, count |-> 0, inFlight |-> 0, isImageSet |-> WebFieldOr(options, "isImageSet", FALSE), isPrefetch |-> WebFieldOr(options, "isPrefetch", FALSE)] @@ CspTrust(options)
\* Fetches a file at a time, as [s, r, ready], with all of its bytes.
ScriptGet(s, url, options, start) == IF "got" \in DOMAIN options THEN [s |-> s] @@ options.got ELSE ScriptAsk(s, url, options, start)
ScriptAsk(s, url, options, start) == ScriptSend(s, [waited |-> WebFieldOr(options, "waited", 0)] @@ ScriptQuery(s, url, options), start)
ScriptSend(s, query, start) ==
  LET got == NetFetch(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), query)
      isError == got.r.kind = "error"
      inner == IF isError THEN Absent ELSE got.r.inner
      rest == IF isError THEN Absent ELSE WebFieldOr(got.r, "rest", Absent)
      isBroken == IF rest = Absent THEN FALSE ELSE rest.end.kind = "error"
      bytes == IF isError THEN <<>> ELSE IF rest = Absent THEN inner.bytes ELSE inner.bytes \o ConcatMap(rest.parts, LAMBDA part : part.bytes)
      ready == start + WebState(got.s).netDelay + (IF rest = Absent THEN 0 ELSE rest.end.at)
  IN [s |-> SetWebState(got.s, [netDelay |-> WebState(s).netDelay]), isBroken |-> isBroken, begun |-> IF rest = Absent THEN Absent ELSE [at |-> start + WebState(got.s).netDelay, bytes |-> inner.bytes], isPrimed |-> WebFieldOr(got, "isPrimed", FALSE), primer |-> WebFieldOr(got, "primer", Null), r |-> IF isError \/ isBroken THEN Absent ELSE [bytes |-> bytes, status |-> inner.status, list |-> inner.list, urls |-> inner.urls] @@ got.r, ready |-> ready]
\* Records when a file that a page asked for came (Resource Timing §3), with initiator Absent for what the page doesn't see.
ScriptTimed(got, url, initiator, start, isBlocking) ==
  LET now == WebState(got.s).time
      At(time) == NumAdd(WebNowNumber(got.s), NumFromInt(time - now))
      timing == IF got.r = Absent THEN [isShared |-> FALSE, status |-> 0, size |-> 0, content |-> <<>>, server |-> Absent] ELSE got.r.timing
      resource == [url |-> WebWriteUrl(url), primer |-> WebFieldOr(got, "primer", Null), initiator |-> initiator, isBlocking |-> isBlocking, start |-> At(start), response |-> At(got.ready), timing |-> timing]
      primer == WebFieldOr(got, "primer", Null)
  IN IF WebFieldOr(got, "isPrimed", FALSE) THEN IF primer # Null /\ isBlocking THEN [got EXCEPT !.s = SetSlots(@, primer, [isPressed |-> TRUE])] ELSE got
     ELSE IF initiator = Absent \/ ~NetIsHttp(url) THEN got
     ELSE [got EXCEPT !.s = IF got.ready <= now /\ ~WebFieldOr(got, "isLater", FALSE) THEN PerfResource(@, resource) ELSE WebAddTimer(@, NumFromInt(got.ready - now), [kind |-> "resource", resource |-> resource]).s]
ScriptFetch(s, url, type, options, start) ==
  LET key == <<WebWriteUrl(url), type>>
      known == WebPage(s).modules
      got == ScriptTimed(ScriptGet(s, url, IF "mode" \in DOMAIN options THEN options ELSE [mode |-> N("cors")] @@ options, start), url, WebFieldOr(options, "initiator", N("script")), start, WebFieldOr(options, "isBlocking", FALSE))
      isGood == got.r # Absent /\ (IF got.r = Absent THEN FALSE ELSE got.r.status \in 200..299)
      mime == FetchMime(got.r.list)
      essence == IF mime = Absent THEN <<>> ELSE MimeEssence(mime)
      isRight == CASE type = <<>> -> essence \in WebScriptTypes [] type = N("json") -> ScriptIsJson(essence) [] type = N("css") -> essence = N("text/css") [] OTHER -> TRUE
      policy == NetListPolicy(got.r.list, options.policy)
      host == [base |-> got.r.urls[Len(got.r.urls)], credentials |-> options.credentials, policy |-> policy, isBlocking |-> WebFieldOr(options, "isBlocking", FALSE)] @@ CspTrust(options)
      made == ScriptCreate(got.s, type, IF "script" \in DOMAIN got.r THEN WebStopWhere("a module of a long script's text") ELSE WebUtf8Decode(got.r.bytes), host, got.ready)
      \* A service worker's update compares the texts of its modules.
      isServer == IF WebPage(s).worker = Absent THEN FALSE ELSE WebPage(s).worker.kind = "ServiceWorker"
      entry == IF isServer THEN [text |-> WebUtf8Decode(got.r.bytes)] @@ made.entry ELSE made.entry
      \* A fetch that others join before it fails.
      Fail(end) == LET ready == IF end = start THEN end + 1 ELSE end IN [s |-> SetWebPage(got.s, [modules |-> (key :> [m |-> 0, error |-> Absent, ready |-> ready]) @@ known]), entry |-> Absent, ready |-> ready, r |-> got.r, isBroken |-> got.isBroken]
      isKnown == key \in DOMAIN known /\ (IF key \in DOMAIN known THEN known[key].error # Absent \/ known[key].ready > start ELSE FALSE)
  IN IF isKnown THEN [s |-> s, entry |-> IF known[key].error = Absent THEN Absent ELSE known[key], ready |-> known[key].ready]
     ELSE IF ~isGood THEN Fail(got.ready)
     ELSE IF type = <<>> /\ essence = N("application/wasm") THEN LET wasm == WasmModule(got.s, got.r.bytes, host, got.ready) IN [s |-> SetWebPage(wasm.s, [modules |-> (key :> wasm.entry) @@ WebPage(wasm.s).modules]), entry |-> wasm.entry, ready |-> got.ready, list |-> got.r.list]
     ELSE IF ~isRight THEN Fail(got.ready)
     ELSE [s |-> SetWebPage(made.s, [modules |-> (key :> entry) @@ WebPage(made.s).modules]), entry |-> entry, ready |-> got.ready, list |-> got.r.list, r |-> got.r, isBroken |-> FALSE]

\* HostLoadImportedModule (§8.1.7.7.3) for a module that another imports. The agent's loadError is what a script's error to rethrow is
\* set to, in a tuple, with Absent for a fetch that failed, and loadEnd the time when the last module of a graph was there.
ScriptTypeOf(request) == IF N("type") \in DOMAIN request.attributes THEN request.attributes[N("type")] ELSE <<>>
ScriptAllows(s, request) == N("type") \notin DOMAIN request.attributes \/ ScriptTypeOf(request) \in {N("json"), N("text")} \/ (ScriptTypeOf(request) = N("css") /\ WebPage(s).worker = Absent)
ScriptBlame(r) == IF WebState(r.s).loadError # <<>> THEN r ELSE [r EXCEPT !.s = SetWebState(@, [loadError |-> <<r.c.value>>])]
ScriptCheck(s, base, requests) ==
  IF requests = <<>> THEN Ok(s, Empty) ELSE
  LET url == ScriptResolve(s, base, Head(requests).specifier) IN
  IF ~(DOMAIN Head(requests).attributes \subseteq {N("type")}) THEN ThrowError(s, "SyntaxError")
  ELSE IF IsAbrupt(url) THEN url ELSE IF ~ScriptAllows(url.s, Head(requests)) THEN ThrowTypeError(url.s) ELSE ScriptCheck(url.s, base, Tail(requests))
\* A worker's static imports are requests for a worker too (§8.1.7.7.3).
ScriptOptions(s, host, url, type, destination) ==
  [credentials |-> host.credentials, policy |-> host.policy, isBlocking |-> WebFieldOr(host, "isBlocking", FALSE), referrer |-> WebWriteUrl(host.base), integrity |-> ScriptIntegrity(s, url),
   destination |-> CASE type = N("css") -> N("style") [] type = N("json") -> N("json") [] type = N("text") -> N("text") [] OTHER -> destination] @@ CspTrust(host)
WebLoadImported(s, m, request) ==
  LET record == ModuleAt(s, m)
      checked == IF request = record.requests[1] THEN ScriptCheck(s, record.host.base, record.requests) ELSE Ok(s, Empty)
      url == ScriptResolve(checked.s, record.host.base, request.specifier)
      type == ScriptTypeOf(request)
      got == ScriptFetch(url.s, Val(url), type, ScriptOptions(url.s, record.host, Val(url), type, WebState(s).loadTo), record.ready)
      s1 == SetWebState(got.s, [loadEnd |-> IF got.ready > WebState(got.s).loadEnd THEN got.ready ELSE WebState(got.s).loadEnd])
  IN IF IsAbrupt(checked) THEN ScriptBlame(checked) ELSE IF IsAbrupt(url) THEN ScriptBlame(url)
     ELSE IF got.entry = Absent THEN [ThrowTypeError(s1) EXCEPT !.s = SetWebState(@, [loadError |-> <<Absent>>])] ELSE IF got.entry.error # Empty THEN ScriptBlame(ThrowValue(s1, got.entry.error)) ELSE Ok(s1, got.entry.m)
\* Loads what a module imports and links them all, as [s, result, ready], with result [m, error] or Absent where a fetch failed.
ScriptGraph(s, entry, destination) ==
  LET loading == LoadRequestedModules(SetWebState(s, [loadError |-> <<>>, loadEnd |-> entry.ready, loadTo |-> destination]), entry.m)
      slots == O(loading.s, Val(loading)).slots
      s1 == StreamHandled(loading.s, Val(loading))
      blamed == WebState(s1).loadError
      linked == ModuleLink(s1, entry.m)
      Result(t, result) == [s |-> t, result |-> result, ready |-> WebState(s1).loadEnd]
  IN IF entry.error # Empty THEN [s |-> s, result |-> [m |-> 0, error |-> entry.error], ready |-> entry.ready]
     ELSE IF slots.state = "rejected" THEN Result(s1, IF blamed = <<Absent>> THEN Absent ELSE [m |-> entry.m, error |-> IF blamed = <<>> THEN slots.result ELSE blamed[1]])
     ELSE Result(linked.s, [m |-> entry.m, error |-> IF IsAbrupt(linked) THEN linked.c.value ELSE Empty])

\* A script element's module (§4.12.1.1), as [s, result, ready].
ScriptElementOptions(s, element) ==
  LET shared == WebAttrOrAbsent(s, element, N("crossorigin"))
      policy == WebLower(WebAttrOr(s, element, N("referrerpolicy"), <<>>))
  IN [credentials |-> IF shared # Absent /\ (IF shared = Absent THEN FALSE ELSE WebLower(shared) = N("use-credentials")) THEN N("include") ELSE N("same-origin"),
      policy |-> IF policy \in NetPolicies THEN policy ELSE <<>>, integrity |-> WebAttrOr(s, element, N("integrity"), <<>>), referrer |-> N("about:client"), destination |-> N("script")] @@ CspTrustOf(s, element)
ScriptLoadModule(s, element, url) ==
  LET options == [isBlocking |-> WebIsRenderBlocking(s, element, FALSE)] @@ ScriptElementOptions(s, element)
      now == WebState(s).time
      got == ScriptFetch(s, url, <<>>, IF WebHasAttr(s, element, N("integrity")) THEN options ELSE [options EXCEPT !.integrity = ScriptIntegrity(s, url)], now)
      graph == ScriptGraph(got.s, got.entry, options.destination)
  IN IF got.entry = Absent THEN [s |-> got.s, result |-> Absent, ready |-> got.ready] ELSE graph
ScriptInlineModule(s, element) ==
  LET options == ScriptElementOptions(s, element)
      host == [base |-> WebBaseUrl(s, O(s, element).slots.doc), credentials |-> options.credentials, policy |-> options.policy, isBlocking |-> WebIsRenderBlocking(s, element, FALSE)] @@ CspTrust(options)
      made == ScriptCreate(s, <<>>, TrustScriptText(s, element), host, WebState(s).time)
  IN ScriptGraph(made.s, made.entry, N("script"))
ScriptPrepareModule(s, element, isParserInserted, isAsync) ==
  LET src == WebAttrOrAbsent(s, element, N("src"))
      url == WebEncodingParse(s, O(s, element).slots.doc, src)
      isBad == src # Absent /\ (IF src = Absent THEN FALSE ELSE src = <<>> \/ ~url.ok)
      s1 == IF src = Absent THEN s ELSE SetSlots(s, element, [isExternal |-> TRUE])
      got == IF src = Absent THEN ScriptInlineModule(s1, element) ELSE ScriptLoadModule(s1, element, url.url)
  IN IF isBad THEN WebQueueFire(s1, element, N("error")) ELSE ScriptPlace(IF WebIsRenderBlocking(s, element, FALSE) THEN BlocksOn(got.s, element) ELSE got.s, element, [kind |-> "module", result |-> got.result], got.ready, isParserInserted, isAsync)
\* Lets a script run when it is ready and its turn comes.
ScriptPlace(s, element, code, ready, isParserInserted, isAsync) ==
  LET wait == IF ready > WebState(s).time THEN ready - WebState(s).time ELSE 0
      queued == [kind |-> "script", element |-> element, code |-> code, ready |-> ready]
      s1 == SetWebPage(s, [delays |-> WebPage(s).delays \cup {element}])
  IN CASE isAsync \/ WebSlotOr(s, element, "isForcedAsync", ~isParserInserted) -> WebAddTimer(s1, NumFromInt(wait), queued).s
       [] ~isParserInserted -> WebAddTimer(SetWebPage(s1, [ordered |-> Append(WebPage(s1).ordered, queued)]), NumFromInt(wait), [kind |-> "ordered"]).s
       [] ScriptMaker(s, element) # O(s, element).slots.doc -> SetSlots(s, ScriptMaker(s, element), [deferred |-> Append(WebSlotOr(s, ScriptMaker(s, element), "deferred", <<>>), queued)])
       [] OTHER -> SetWebPage(s, [deferred |-> Append(WebPage(s).deferred, queued)])
\* Runs the scripts that go in order, while the first is there.
ScriptRunOrdered(s) ==
  LET ordered == WebPage(s).ordered IN
  IF ordered = <<>> THEN s ELSE IF Head(ordered).ready > WebState(s).time THEN s ELSE ScriptRunOrdered(WebRunQueuedScript(SetWebPage(s, [ordered |-> Tail(ordered)]), Head(ordered)))
\* Runs a module script (§8.1.4.4), reporting what its promise rejects with.
ScriptRunModule(s, result) ==
  LET host == ModuleAt(s, result.m).host
      begun == SetWebState(s, [script |-> [url |-> WebWriteUrl(host.base), base |-> host.base, isMuted |-> FALSE, credentials |-> host.credentials, policy |-> host.policy] @@ CspTrust(host) @@ (IF "inline" \in DOMAIN WebState(s).script THEN [inline |-> WebState(s).script.inline] ELSE <<>>)])
      r == IF result.error # Empty THEN LET p == StreamRejected(s, result.error) IN Ok(p.s, p.v) ELSE ModuleEvaluate(TourEntered(begun, result.m), result.m)
  IN Ok(StreamUpon(r.s, Val(r), "nothing", "moduleFailed", Empty), Undefined)

\* import() (§8.1.7.7.3), whose promise waits for what it loads.
WebImportCall(s, ctx, file, phase, specifier, options) ==
  LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise"))
      str == ToStr(cap.s, specifier)
      attributes == IF IsAbrupt(str) THEN str ELSE ImportAttributesOf(str.s, options)
      host == ScriptHost(s, ctx, file)
      request == [specifier |-> Val(str).value, attributes |-> Val(attributes)]
      url == IF ScriptAllows(s, request) THEN ScriptResolve(attributes.s, host.base, request.specifier) ELSE ThrowTypeError(attributes.s)
      type == ScriptTypeOf(request)
      got == ScriptFetch(url.s, Val(url), type, ScriptOptions(url.s, host, Val(url), type, N("script")), WebState(s).time)
      isNew == <<WebWriteUrl(Val(url)), type>> \notin DOMAIN WebPage(url.s).modules
      task == [kind |-> "imported", isLate |-> isNew /\ WebPage(s).worker = Absent /\ ~WebPage(s).isLoaded, entry |-> got.entry, capability |-> Val(cap), phase |-> phase]
      wait == got.ready - WebState(s).time
      s1 == IF ~isNew /\ wait <= 0 THEN ScriptImported(got.s, task) ELSE WebAddTimer(got.s, NumFromInt(IF wait > 0 THEN wait ELSE 0), task).s
      isBarred == IF WebPage(s).worker = Absent THEN FALSE ELSE WebPage(s).worker.kind \notin {"DedicatedWorker", "SharedWorker"}
  IN IF IsAbrupt(attributes) THEN RejectWith(attributes, Val(cap)) ELSE IF isBarred THEN RejectWith(ThrowTypeError(attributes.s), Val(cap)) ELSE IF IsAbrupt(url) THEN RejectWith(url, Val(cap)) ELSE Ok(s1, Val(cap).promise)
\* An answer from the network comes after the page's parser has ended where nothing else holds that up.
ScriptImported(s, task) ==
  LET error == IF task.entry = Absent THEN ThrowTypeError(s) ELSE ThrowValue(s, task.entry.error)
      loading == LoadRequestedModules(SetWebState(s, [loadError |-> <<>>, loadEnd |-> WebState(s).time, loadTo |-> N("script")]), task.entry.m)
      slots == O(loading.s, Val(loading)).slots
      s1 == StreamHandled(loading.s, Val(loading))
      wait == WebState(s1).loadEnd - WebState(s).time
      later == WebAddTimer(s1, NumFromInt(wait), [task EXCEPT !.kind = "importedAll"]).s
      Finish(r) == ContinueDynamicImport(r, task.capability, task.phase).s
  IN IF task.isLate THEN WebAddTimer(s, NumFromInt(0), [task EXCEPT !.isLate = FALSE]).s ELSE IF task.entry = Absent \/ (IF task.entry = Absent THEN FALSE ELSE task.entry.error # Empty) THEN Finish(error)
     ELSE IF task.phase = "source" THEN Finish(Ok(LoafModule(s, task.entry.m), task.entry.m)) ELSE IF slots.state = "rejected" THEN Finish(ThrowValue(s1, slots.result))
     ELSE IF wait > 0 THEN later ELSE Finish(Ok(LoafModule(s1, task.entry.m), task.entry.m))
\* HostGetImportMetaProperties (§8.1.7.7.1).
WebImportMeta(s, m) ==
  LET o == OrdinaryObjectCreate(s, Null)
      resolve == CreateBuiltinFunction(o.s, <<"WebStep", "metaResolve">>, 1, N("resolve"), m)
  IN DefineMeta(resolve.s, Val(o), <<<<SV("url"), Str(WebWriteUrl(ModuleAt(s, m).host.base))>>, <<SV("resolve"), Val(resolve)>>>>)
DefineMeta(s, o, pairs) == IF pairs = <<>> THEN Ok(s, o) ELSE DefineMeta(CreateDataProperty(s, o, Head(pairs)[1], Head(pairs)[2]).s, o, Tail(pairs))
ScriptMetaResolve(s, m, specifier) ==
  LET str == ToStr(s, specifier)
      url == ScriptResolve(str.s, ModuleAt(s, m).host.base, Val(str).value)
  IN IF IsAbrupt(str) THEN str ELSE IF IsAbrupt(url) THEN url ELSE Ok(url.s, Str(WebWriteUrl(Val(url))))

\* A link that loads a module ahead (§4.6.7.10).
ScriptPreload(s, element, url) ==
  LET given == WebLower(WebAttrOr(s, element, N("as"), <<>>))
      as == IF given \in WebDestinations.words THEN given ELSE <<>>
      type == CASE as = N("json") -> N("json") [] as = N("style") -> N("css") [] as = N("text") -> N("text") [] OTHER -> <<>>
      options == [initiator |-> N("other")] @@ [ScriptElementOptions(s, element) EXCEPT !.destination = IF as = <<>> THEN @ ELSE as]
      got == ScriptFetch(s, url, type, IF WebHasAttr(s, element, N("integrity")) THEN options ELSE [options EXCEPT !.integrity = ScriptIntegrity(s, url)], WebState(s).time)
      fired == [kind |-> "event", target |-> element, iface |-> "Event", init |-> <<>>, type |-> IF got.entry = Absent THEN N("error") ELSE N("load")]
  IN IF as \notin {<<>>, N("audioworklet"), N("json"), N("paintworklet"), N("script"), N("serviceworker"), N("sharedworker"), N("style"), N("text"), N("worker")} THEN WebQueueFire(s, element, N("error"))
     ELSE WebAddTimer(got.s, NumFromInt(got.ready - WebState(s).time), fired).s
