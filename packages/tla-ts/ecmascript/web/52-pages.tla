\* Scripts (HTML §4.12.1) and a page's load (§13.2.7). A script element's slots, each FALSE where it
\* has none, are isStarted, isParserInserted, isForcedAsync and isExternal. The model's network
\* takes no time, so a script that blocks the parser runs as soon as the parser reaches its end.
WebScriptTypes ==
  {N("application/ecmascript"), N("application/javascript"), N("application/x-ecmascript"), N("application/x-javascript"), N("text/ecmascript"),
   N("text/javascript"), N("text/javascript1.0"), N("text/javascript1.1"), N("text/javascript1.2"), N("text/javascript1.3"),
   N("text/javascript1.4"), N("text/javascript1.5"), N("text/jscript"), N("text/livescript"), N("text/x-ecmascript"), N("text/x-javascript")}
WebHasAttr(s, element, local) == WebAttrAt(s, element, Null, local) # 0
WebStripSpaces(units) == LET words == WebSplit(units, 1, 1, <<>>) IN WebJoined(words)
WebIsScript(s, node) == WebIs(s, node, "HTMLScriptElement") \/ WebIs(s, node, "SVGScriptElement")
WebScriptType(s, element) ==
  LET type == WebAttrOrAbsent(s, element, N("type"))
      language == WebAttrOrAbsent(s, element, N("language"))
      text == WebLower(CASE type = <<>> \/ (type = Absent /\ language \in {Absent, <<>>}) -> N("text/javascript")
                         [] type # Absent -> type
                         [] OTHER -> N("text/") \o language)
  IN CASE text \in WebScriptTypes \/ WebStripSpaces(text) \in WebScriptTypes -> "classic"
       [] text = N("module") -> "module"
       [] text \in {N("importmap"), N("speculationrules")} -> "map"
       [] OTHER -> "none"
\* Whether a script's for and event attributes let it run.
WebIsForWindow(s, element) ==
  \/ ~WebHasAttr(s, element, N("for"))
  \/ ~WebHasAttr(s, element, N("event"))
  \/ /\ WebLower(WebStripSpaces(WebAttrOrAbsent(s, element, N("for")))) = N("window")
     /\ WebLower(WebStripSpaces(WebAttrOrAbsent(s, element, N("event")))) \in {N("onload"), N("onload()")}
WebFlag(s, node, name) == LET slots == O(s, node).slots IN name \in DOMAIN slots /\ slots[name]
WebConnectScript(s, element) == WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> WebConnectScriptIn(t, element)]).s
WebConnectScriptIn(s, element) ==
  IF ~WebIsConnected(s, element) \/ WebFlag(s, element, "isParserInserted") THEN s ELSE WebPrepareScript(s, element)
WebPrepareScript(s, element) ==
  LET slots == O(s, element).slots
      isParserInserted == WebFlag(s, element, "isParserInserted")
      isAsync == WebHasAttr(s, element, N("async"))
      source == WebChildText(s, element)
      src == WebAttrOrAbsent(s, element, N("src"))
      type == WebScriptType(s, element)
      s1 == IF isParserInserted THEN SetSlots(s, element, [isParserInserted |-> FALSE, isForcedAsync |-> ~isAsync]) ELSE s
      s2 == SetSlots(s1, element, [isStarted |-> TRUE] @@ (IF isParserInserted THEN [isParserInserted |-> TRUE, isForcedAsync |-> FALSE] ELSE <<>>))
  IN CASE WebFlag(s, element, "isStarted") -> s
       [] (src = Absent /\ source = <<>>) \/ ~WebIsConnected(s, element) \/ type = "none" -> s1
       [] \/ ~WebIsActive(s, slots.doc) \/ ~NavCanScript(s)
          \/ type = "classic" /\ (WebHasAttr(s, element, N("nomodule")) \/ ~WebIsForWindow(s, element)) -> s2
       [] type # "classic" -> WebStopWhere("a module script, an import map or speculation rules")
       [] src = Absent -> WebExecuteScript(s2, element, Absent)
       [] OTHER -> WebLoadScript(s2, element, WebEncodingParse(s2, slots.doc, src), isParserInserted, isAsync)
WebQueueFire(s, element, type) ==
  WebAddTimer(SetWebPage(s, [delays |-> WebPage(s).delays \cup {element}]), NumFromInt(0), [kind |-> "fire", element |-> element, type |-> type]).s
WebLoadScript(s, element, url, isParserInserted, isAsync) ==
  LET resource == WebResourceOf(url.url)
      s1 == SetSlots(PerfFile(s, url.url, resource, N("script")), element, [isExternal |-> TRUE])
      isFar == WebWriteOrigin(url.url) # WebWriteOrigin(WebOriginUrl(s)) /\ url.url.scheme # N("data")
      isShared == WebHasAttr(s, element, N("crossorigin"))
      allowed == FetchGet(resource.list, N("access-control-allow-origin"))
      isRefused == isFar /\ isShared /\ (IF allowed = Absent THEN TRUE ELSE allowed # <<42>> /\ allowed # WebWriteOrigin(WebOriginUrl(s)))
      code == [at |-> resource.code, text |-> resource.text, url |-> WebWriteUrl(url.url), isMuted |-> isFar /\ ~isShared]
      queued == [kind |-> "script", element |-> element, code |-> code]
  IN CASE WebAttrOrAbsent(s, element, N("src")) = <<>> \/ ~url.ok -> WebQueueFire(s, element, N("error"))
       [] resource = Absent -> WebStopWhere("a script that the page's host doesn't have")
       [] resource.status = 404 \/ isRefused -> WebQueueFire(s1, element, N("error"))
       [] resource.code = 0 /\ url.url.scheme # N("data") -> WebStopWhere("a script whose resource isn't JavaScript")
       [] isAsync \/ ~isParserInserted ->
            WebAddTimer(SetWebPage(s1, [delays |-> WebPage(s1).delays \cup {element}]), NumFromInt(0), queued).s
       [] WebHasAttr(s, element, N("defer")) -> SetWebPage(s1, [deferred |-> Append(WebPage(s1).deferred, queued)])
       [] MarkupWaits(s1, O(s, element).slots.doc) -> MarkupBlock(s1, O(s, element).slots.doc, queued)
       [] OTHER -> WebExecuteScript(s1, element, code)
WebRunQueuedScript(s, task) ==
  LET s1 == WebExecuteScript(s, task.element, task.code) IN SetWebPage(s1, [delays |-> WebPage(s1).delays \ {task.element}])
\* Runs one of the page's external scripts by its number, which a compiled page overrides.
WebRunScript(s, code) == Assert(FALSE, "tla-ts can't run a page's script without the page")
\* Executes a script element, whose code is Absent where its text is the script.
WebExecuteScript(s, element, code) ==
  LET doc == O(s, element).slots.doc
      old == WebPage(s).currentScript
      page == WebState(s).scriptPage
      script == IF code = Absent THEN [url |-> Absent, isMuted |-> FALSE] ELSE [url |-> code.url, isMuted |-> code.isMuted]
      Ignore(t, n) == IF code = Absent THEN t ELSE SetSlots(t, doc, [ignoring |-> WebSlotOr(t, doc, "ignoring", 0) + n])
      s1 == WebEnterScript(SetWebPage(SetWebState(Ignore(s, 1), [scriptPage |-> s.realmId, script |-> script]), [currentScript |-> IF WebIsShadowRoot(s, WebRoot(s, element)) THEN Null ELSE element]))
      r == IF code = Absent THEN EvalScript(s1, Str(WebChildText(s1, element))) ELSE IF code.at = 0 THEN EvalScript(s1, Str(code.text)) ELSE WebRunScript(s1, code.at)
      left == WebLeaveScript([r EXCEPT !.s = IF r.c.type = "throw" THEN WebReport(r.s, r.c.value) ELSE r.s])
      s2 == SetWebPage(SetWebState(Ignore(left.s, -1), [scriptPage |-> page, script |-> WebState(s).script]), [currentScript |-> old])
  IN IF ~WebIsActive(s, doc) THEN s ELSE IF code = Absent THEN s2 ELSE WebFire(s2, element, N("load")).s
Document_get_currentScript(s, this) == Ok(s, IF WebIsActive(s, this) THEN WebPageAt(s, WebPageOf(s, this)).currentScript ELSE Null)
HTMLScriptElement_get_async(s, this) ==
  LET slots == O(s, this).slots IN
  Ok(s, Bool((IF "isForcedAsync" \in DOMAIN slots THEN slots.isForcedAsync ELSE ~WebFlag(s, this, "isParserInserted")) \/ WebHasAttr(s, this, N("async"))))
HTMLScriptElement_set_async(s, this, v) ==
  LET s1 == SetSlots(s, this, [isForcedAsync |-> FALSE])
      i == WebAttrAt(s, this, Null, N("async"))
  IN Ok(IF v = True THEN WebPutAttr(s1, this, Null, Null, N("async"), <<>>) ELSE IF i = 0 THEN s1 ELSE WebRemoveAttr(s1, this, i), Undefined)

\* Style sheets (§4.2.4 and §4.2.6), whose rules the CSS model reads when something asks for them.
WebLoadStyle(s, element) == WebInPage(WebPrefer(s, element), WebPageOfNode(s, element), LAMBDA t : [s |-> WebLoadStyleIn(t, element)]).s
\* The first title of a document's sheets is its preferred set's (CSSOM §6.2.2).
WebRels(s, element) == Range(WebSplit(WebLower(WebAttrOr(s, element, N("rel"), <<>>)), 1, 1, <<>>))
WebPrefer(s, element) ==
  LET doc == O(s, element).slots.doc
      title == WebAttrOr(s, element, N("title"), <<>>)
  IN IF title = <<>> \/ "preferred" \in DOMAIN O(s, doc).slots \/ N("alternate") \in WebRels(s, element) \/ WebHasAttr(s, element, N("disabled")) \/ WebIsShadowRoot(s, WebRoot(s, element)) THEN s
     ELSE SetSlots(s, doc, [preferred |-> title])
WebPreloads == {N("audio"), N("document"), N("embed"), N("fetch"), N("font"), N("image"), N("json"), N("object"), N("script"), N("style"), N("text"), N("track"), N("video"), N("worker")}
WebLoadStyleIn(s, element) ==
  LET rels == WebRels(s, element)
      href == WebAttrOr(s, element, N("href"), <<>>)
      url == WebEncodingParse(s, O(s, element).slots.doc, href)
      type == WebLower(WebAttrOr(s, element, N("type"), N("text/css")))
      resource == WebResourceOf(url.url)
      isSheet == N("stylesheet") \in rels
      isPreload == N("preload") \in rels /\ WebLower(WebAttrOr(s, element, N("as"), <<>>)) \in WebPreloads
      isWanted == IF isSheet THEN type \in {<<>>, N("text/css")} /\ ~WebHasAttr(s, element, N("disabled")) /\ (N("alternate") \in rels => WebAttrOr(s, element, N("title"), <<>>) # <<>>) ELSE isPreload \/ N("prefetch") \in rels
      Loaded == IF resource.status # 200 \/ (isSheet /\ resource.type # N("text/css")) THEN N("error") ELSE N("load")
  IN CASE WebPageOfNode(s, element) = 0 -> s
       [] ~WebIsHtml(s, element, {N("link")}) -> IF type \in {<<>>, N("text/css")} THEN WebQueueFire(s, element, N("load")) ELSE s
       [] href = <<>> \/ rels = {} -> s
       [] N("modulepreload") \in rels -> WebStopWhere("a link that loads a module")
       [] ~isWanted -> s
       [] ~url.ok -> WebQueueFire(s, element, N("error"))
       [] resource = Absent -> WebStopWhere("a style sheet that the page's host doesn't have")
       [] OTHER -> WebQueueFire(PerfFile(s, url.url, resource, N("link")), element, Loaded)
\* Loads an element's sheet again after a change to what it is made of.
WebLinkAttributes == {N("rel"), N("href"), N("type"), N("disabled"), N("as"), N("crossorigin")}
WebLinkChanged(s, element, local, value) ==
  LET s1 == IF local = N("disabled") /\ value = Null THEN SetSlots(s, element, [isEnabled |-> TRUE]) ELSE s
  IN IF local \notin WebLinkAttributes \/ ~WebIsConnected(s, element) THEN s1 ELSE WebLoadStyle(s1, element)
\* The end of a page's parsing (§13.2.7).
WebSetReadiness(s, doc, readiness) == WebFire(SetSlots(s, doc, [readiness |-> readiness]), doc, N("readystatechange")).s
WebRunDeferred(s) ==
  LET deferred == WebPage(s).deferred IN
  IF deferred = <<>> THEN s
  ELSE WebRunDeferred(WebExecuteScript(SetWebPage(s, [deferred |-> Tail(deferred)]), Head(deferred).element, Head(deferred).code))
WebEndParsing(s) ==
  LET s1 == WebRunDeferred(WebSetReadiness(PerfStep(s, "interactive"), WebPage(s).document, "interactive"))
      run == WebNextId(s1)
      s2 == WebAddTimer(SetWebPage(run.s, [run |-> run.v]), NumFromInt(0), [kind |-> "contentLoaded"]).s
  IN WebAddTimer(s2, NumFromInt(0), [kind |-> "load", run |-> run.v]).s
WebContentLoaded(s) == PerfStep(WebFireWith(PerfStep(s, "contentStart"), WebPage(s).document, "Event", N("DOMContentLoaded"), [bubbles |-> True]).s, "contentEnd")
WebLoad(s) ==
  LET s1 == PerfStep(WebSetReadiness(PerfStep(s, "complete"), WebPage(s).document, "complete"), "loadStart")
      event == WebCreateEvent(s1, "Event", N("load"), <<>>)
      loaded == PerfLoaded(WebDispatch(event.s, event.v, Intrinsic(event.s, "GlobalObject"), TRUE).s)
      shown == IF WebPage(loaded).isShowing THEN loaded ELSE NavPageEvent(SetWebPage(loaded, [isShowing |-> TRUE]), N("pageshow"))
      done == SetWebPage(shown, [isLoaded |-> TRUE])
      container == WebPage(done).container
  IN IF WebPage(loaded).isClosed THEN loaded ELSE IF container = Null THEN done ELSE WebFrameLoaded(done, container)
\* Parses a page from a source of its type, charset and text.
WebParsePage(s, doc, source) ==
  LET kind == IF "kind" \in DOMAIN source THEN source.kind ELSE IF source.type = N("text/html") THEN "html" ELSE "xml"
      isXml == kind = "xml"
      s1 == SetSlots(SetWebPage(s, [delays |-> {}, deferred |-> <<>>]), doc, [charset |-> EncodingGet(source.charset)] @@ (IF isXml THEN [type |-> "xml", contentType |-> source.type, mode |-> "no-quirks"] ELSE IF kind \in {"html", "error"} THEN [type |-> "html"] ELSE [type |-> "html", contentType |-> source.type, mode |-> "no-quirks", isFixedMode |-> TRUE]))
      read == XmlEvents(source.text, <<>>)
      parsed == IF isXml THEN XmlBuildPage(s1, doc, IF read.ok THEN read.events ELSE XmlErrorEvents) ELSE HtmlParse([HtmlNewParser(s1, doc, source.text) EXCEPT !.isScripted = NavCanScript(s), !.hasShadows = TRUE]).s
  IN IF WebSlotOr(parsed, doc, "isAborted", FALSE) THEN WebSetReadiness(WebSetReadiness(parsed, doc, "interactive"), doc, "complete") ELSE WebEndParsing(parsed)
\* Loads a page, its URL and source, and then runs its tasks. The page fails where nothing handled
\* an exception.
WebRunPage(s, url, markup) ==
  LET doc == WebPage(s).document
      s1 == SetWebPage(SetSlots(s, doc, [url |-> url]), [isInitial |-> FALSE, created |-> url, isSecure |-> NetIsSafeOrigin(WebParseUrl(url, Empty).url)])
      s2 == WebRunTasks(WebParsePage(IF WebIsSecure(s1) THEN s1 ELSE WebHideSecure(s1), doc, markup))
      errors == WebState(s2).errors
  IN IF errors = <<>> THEN Ok(s2, Undefined) ELSE ThrowValue(s2, errors[1])
