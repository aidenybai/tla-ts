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
\* The address of a script's file, which an SVG script gives by its href.
WebScriptSource(s, element) ==
  LET plain == WebAttrOrAbsent(s, element, N("href"))
      i == WebAttrAt(s, element, HtmlXlink, N("href"))
  IN IF WebIsHtml(s, element, {N("script")}) THEN WebAttrOrAbsent(s, element, N("src")) ELSE IF plain # Absent \/ i = 0 THEN plain ELSE O(s, element).slots.attrs[i].value
WebScriptType(s, element) ==
  LET type == WebAttrOrAbsent(s, element, N("type"))
      language == WebAttrOrAbsent(s, element, N("language"))
      text == WebLower(CASE type = <<>> \/ (type = Absent /\ language \in {Absent, <<>>}) -> N("text/javascript")
                         [] type # Absent -> type
                         [] OTHER -> N("text/") \o language)
  IN CASE text \in WebScriptTypes \/ (type # Absent /\ WebStripSpaces(text) \in WebScriptTypes) -> "classic"
       [] text = N("module") -> "module"
       [] text = N("importmap") -> "importmap"
       [] text = N("speculationrules") -> "speculationrules"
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
  LET source == TrustScript(s, element) IN IF WebFlag(s, element, "isStarted") THEN s ELSE IF IsAbrupt(source) THEN source.s ELSE WebPrepareText(source.s, element, Val(source).value)
WebPrepareText(s, element, source) ==
  LET slots == O(s, element).slots
      isParserInserted == WebFlag(s, element, "isParserInserted")
      isAsync == WebHasAttr(s, element, N("async"))
      src == WebScriptSource(s, element)
      type == WebScriptType(s, element)
      s1 == IF isParserInserted THEN SetSlots(s, element, [isParserInserted |-> FALSE, isForcedAsync |-> ~isAsync]) ELSE s
      now == WebState(s).time
      isAway == WebSlotOr(s, element, "parserDoc", slots.doc) # slots.doc
      begun == SetSlots(s1, element, [isStarted |-> TRUE, preparedIn |-> slots.doc] @@ (IF isParserInserted THEN [isParserInserted |-> TRUE, isForcedAsync |-> FALSE] ELSE <<>>))
      checked == IF src = Absent THEN CspInline(begun, "script", element, source) ELSE [s |-> begun, isBlocked |-> FALSE]
      s2 == checked.s
  IN CASE WebFlag(s, element, "isStarted") -> s
       [] (src = Absent /\ source = <<>>) \/ ~WebIsConnected(s, element) \/ type = "none" -> s1
       [] \/ isAway \/ ~WebIsActive(s, slots.doc) \/ ~NavCanScript(s)
          \/ type = "classic" /\ (WebHasAttr(s, element, N("nomodule")) \/ ~WebIsForWindow(s, element)) -> begun
       [] checked.isBlocked -> s2
       [] type = "module" -> ScriptPrepareModule(s2, element, isParserInserted, isAsync)
       [] type # "classic" /\ src # Absent -> WebQueueFire(s2, element, N("error"))
       [] type = "importmap" -> ScriptRegisterMap(s2, element)
       [] type = "speculationrules" -> ScriptRegisterRules(s2, element)
       [] src = Absent /\ isParserInserted /\ ScriptMaker(s, element) = slots.doc /\ (SheetsWait(s, slots.doc, now) > now \/ SheetsHold(s, slots.doc)) /\ (IF MarkupParser(s, slots.doc) = Absent THEN FALSE ELSE MarkupParser(s, slots.doc).nesting < 2) ->
            MarkupBlock(BlocksOn(s2, element), slots.doc, [kind |-> "script", element |-> element, code |-> Absent, ready |-> SheetsWait(s, slots.doc, now)])
       [] src = Absent -> WebExecuteScript(s2, element, Absent)
       [] OTHER -> WebLoadScript(s2, element, WebEncodingParse(s2, slots.doc, src), isParserInserted, isAsync)
WebQueueFire(s, element, type) ==
  WebAddTimer(SetWebPage(s, [delays |-> WebPage(s).delays \cup {element}]), NumFromInt(0), [kind |-> "fire", element |-> element, type |-> type]).s
\* The document of the parser that made a script, or the script's own.
ScriptMaker(s, element) == IF WebFlag(s, element, "isParserInserted") THEN WebSlotOr(s, element, "madeBy", O(s, element).slots.doc) ELSE O(s, element).slots.doc
\* How a classic script's file is asked for.
ScriptOwnOptions(s, element) ==
  LET options == ScriptElementOptions(s, element) IN
  IF WebHasAttr(s, element, N("crossorigin")) THEN [mode |-> N("cors")] @@ options ELSE [mode |-> N("no-cors")] @@ [options EXCEPT !.credentials = N("include")]
WebLoadScript(s, element, url, isParserInserted, isAsync) ==
  LET doc == ScriptMaker(s, element)
      isPlain == EncodingGet(WebAttrOr(s, element, N("charset"), <<>>)) \in {Absent, "UTF-8"}
      file == WebResourceAt(url.url)
      isFar == WebWriteOrigin(url.url) # WebWriteOrigin(WebOriginUrl(s)) /\ url.url.scheme # N("data")
      isShared == WebHasAttr(s, element, N("crossorigin"))
      options == ScriptElementOptions(s, element)
      asked == ScriptOwnOptions(s, element)
      query == ScriptQuery(s, url.url, asked)
      isMoved == CspIsGated(s) /\ CspUpgraded(s, query) # query
      resource == IF ~isPlain \/ file = Absent \/ isMoved \/ WebIsServed(s) \/ LanMinds(s, url.url) \/ SealMinds(s, file) THEN Absent ELSE IF NetIsSpurned(N("script"), <<<<N("Content-Type"), file.type>>>> \o file.list) THEN Absent ELSE IF file.code = 0 /\ (CspIsGated(s) \/ url.url.scheme # N("data")) THEN Absent ELSE file
      policed == IF CspIsGated(s) THEN ReachRequest(s, query) ELSE [s |-> s, isBlocked |-> FALSE]
      isBlocking == WebIsRenderBlocking(s, element, isParserInserted /\ ~isAsync /\ ~WebHasAttr(s, element, N("defer")))
      s1 == SetSlots(IF policed.isBlocked THEN policed.s ELSE IF isParserInserted THEN PerfFile(policed.s, url.url, resource, N("script"), isBlocking, isShared) ELSE PerfFileLater(policed.s, url.url, resource, isBlocking, isShared), element, [isExternal |-> TRUE])
      allowed == FetchGet(resource.list, N("access-control-allow-origin"))
      isRefused == isFar /\ isShared /\ (IF allowed = Absent THEN TRUE ELSE allowed # <<42>> /\ allowed # WebWriteOrigin(WebOriginUrl(s)))
      script == [url |-> WebWriteUrl(url.url), base |-> Absent, isMuted |-> isFar /\ ~isShared, credentials |-> options.credentials, policy |-> options.policy] @@ CspTrust(options)
      code == [kind |-> "classic", at |-> resource.code, text |-> resource.text, script |-> script]
      now == WebState(s).time
      got == ScriptTimed([isLater |-> ~isParserInserted] @@ ScriptGet(s, url.url, asked, now), url.url, N("script"), now, isBlocking)
      s2 == SetSlots(got.s, element, [isExternal |-> TRUE])
      mime == FetchMime(got.r.list)
      sentLabel == IF mime = Absent THEN Absent ELSE MimeParameter(mime, N("charset"))
      sentCharset == IF sentLabel = Absent THEN Absent ELSE EncodingGet(sentLabel)
      ownCharset == EncodingGet(WebAttrOr(s, element, N("charset"), <<>>))
      charset == IF sentCharset # Absent THEN sentCharset ELSE IF ownCharset # Absent THEN ownCharset ELSE WebSlotOr(s, O(s, element).slots.doc, "charset", "UTF-8")
      text == EncodingText(got.r.bytes, charset)
      isNear == got.r.kind # "opaque"
      known == WebResourceOf(got.r.urls[Len(got.r.urls)])
      sent == [kind |-> "classic", at |-> IF "script" \in DOMAIN got.r THEN got.r.script ELSE IF known = Absent THEN 0 ELSE IF known.text = text THEN known.code ELSE 0, text |-> text, script |-> [script EXCEPT !.url = IF isNear THEN WebWriteUrl(got.r.urls[Len(got.r.urls)]) ELSE @, !.isMuted = ~isNear]]
      failed == [kind |-> "failed"]
      isSent == resource = Absent
      isBad == IF isSent THEN got.r = Absent \/ (IF got.r = Absent THEN TRUE ELSE got.r.status \notin 200..299) ELSE resource.status = 404 \/ isRefused \/ policed.isBlocked
      isInTurn == isParserInserted /\ ~isAsync
      ready == LET own == IF isSent THEN got.ready ELSE now IN IF isInTurn /\ doc = O(s, element).slots.doc THEN SheetsWait(s, doc, own) ELSE own
      placed == IF isSent THEN s2 ELSE s1
      state == IF isBlocking THEN BlocksOn(placed, element) ELSE placed
      queued == [kind |-> "script", element |-> element, code |-> IF isBad THEN failed ELSE IF isSent THEN sent ELSE code, ready |-> ready]
  IN CASE WebScriptSource(s, element) = <<>> \/ ~url.ok -> WebQueueFire(s, element, N("error"))
       [] isAsync \/ ~isParserInserted \/ WebHasAttr(s, element, N("defer")) -> ScriptPlace(state, element, queued.code, ready, isParserInserted, isAsync)
       [] MarkupWaits(state, doc) \/ ((ready > now \/ (isInTurn /\ SheetsHold(state, doc))) /\ MarkupParser(state, doc) # Absent) -> MarkupBlock(state, doc, queued)
       [] OTHER -> WebExecuteScript(state, element, queued.code)
WebRunQueuedScript(s, task) ==
  LET s1 == WebExecuteScript(s, task.element, task.code) IN SetWebPage(s1, [delays |-> WebPage(s1).delays \ {task.element}])
\* Runs one of the page's external scripts by its number, which a compiled page overrides.
WebRunScript(s, code) == Assert(FALSE, "tla-ts can't run a page's script without the page")
\* Executes a script element, whose code is Absent where its text is the script.
WebExecuteScript(given, element, code) ==
  LET doc == O(given, element).slots.doc
      s == ExpectLookAll(BlocksOff(given, element), doc)
      old == WebPage(s).currentScript
      page == WebState(s).scriptPage
      isModule == code # Absent /\ (IF code = Absent THEN FALSE ELSE code.kind = "module")
      isFailed == code # Absent /\ (IF code = Absent THEN FALSE ELSE code.kind = "failed" \/ (isModule /\ (IF isModule THEN code.result = Absent ELSE FALSE)))
      isExternal == code # Absent /\ WebFlag(s, element, "isExternal")
      own == IF code = Absent THEN LET options == ScriptElementOptions(s, element) IN CspTrust(options) @@ [ScriptPlain EXCEPT !.base = WebBaseUrl(s, doc), !.credentials = options.credentials, !.policy = options.policy] ELSE IF isModule THEN ScriptPlain ELSE code.script
      script == IF isExternal THEN own ELSE [inline |-> element] @@ own
      Ignore(t, n) == IF code = Absent THEN t ELSE SetSlots(t, doc, [ignoring |-> WebSlotOr(t, doc, "ignoring", 0) + n])
      s1 == WebEnterScript(SetWebPage(SetWebState(Ignore(IF isModule THEN LoafModule(s, code.result.m) ELSE LoafClassic(s, script), 1), [scriptPage |-> s.realmId, script |-> script]), [currentScript |-> IF isModule THEN Null ELSE IF WebIsShadowRoot(s, WebRoot(s, element)) THEN Null ELSE element]))
      s0 == IF isModule THEN s1 ELSE IF code = Absent THEN SightNoticed(s1, WebChildText(s1, element)) ELSE IF code.at = 0 THEN SightNoticed(s1, code.text) ELSE s1
      r == IF isModule THEN ScriptRunModule(s0, code.result) ELSE IF code = Absent THEN EvalScript(s0, Str(TrustScriptText(s0, element))) ELSE IF code.at = 0 THEN EvalScript(s0, Str(code.text)) ELSE WebRunScript(s0, code.at)
      floor == WebState(s).floor
      parser == MarkupParser(s, doc)
      isOutermost == WebState(s).depth = 0 /\ ~WebState(s).isCheckpoint /\ (IF floor = Absent \/ parser = Absent THEN FALSE ELSE floor.doc = doc /\ parser.nesting = 1)
      Hold(t) == IF isOutermost THEN WebHold(t, <<doc, element, old, code, script, r.c>>) ELSE t
      left == WebLeaveScript([r EXCEPT !.s = Hold(IF r.c.type = "throw" THEN WebReport(WebNoteThrow(r.s, r.c), r.c.value) ELSE r.s)])
      s2 == SetWebPage(SetWebState(Ignore(left.s, -1), [scriptPage |-> page, script |-> WebState(s).script]), [currentScript |-> old])
  IN IF ~WebIsActive(s, doc) \/ WebSlotOr(s, element, "preparedIn", doc) # doc THEN s ELSE IF isFailed THEN WebFire(s, element, N("error")).s
     ELSE IF ~isExternal THEN s2 ELSE WebFire(s2, element, N("load")).s
Document_get_currentScript(s, this) == Ok(s, IF WebIsActive(s, this) THEN WebPageAt(s, WebPageOf(s, this)).currentScript ELSE Null)
HTMLScriptElement_get_async(s, this) ==
  LET slots == O(s, this).slots IN
  Ok(s, Bool((IF "isForcedAsync" \in DOMAIN slots THEN slots.isForcedAsync ELSE ~WebFlag(s, this, "isParserInserted")) \/ WebHasAttr(s, this, N("async"))))
HTMLScriptElement_set_async(s, this, v) ==
  LET s1 == SetSlots(s, this, [isForcedAsync |-> FALSE])
      i == WebAttrAt(s, this, Null, N("async"))
  IN Ok(IF v = True THEN WebPutAttr(s1, this, Null, Null, N("async"), <<>>) ELSE IF i = 0 THEN s1 ELSE WebRemoveAttr(s1, this, i), Undefined)

\* Style sheets (§4.2.4 and §4.2.6), whose rules the CSS model reads when something asks for them.
\* Whether an element blocks rendering (HTML §4.2.4 and §3.1.4), where isImplicit says that it may without a blocking attribute.
WebIsRenderBlocking(s, element, isImplicit) ==
  /\ BlocksMore(s, O(s, element).slots.doc)
  /\ isImplicit \/ BlocksAsked(s, element)
SheetBlocks(s, element) ==
  LET isSheet == ~WebIsHtml(s, element, {N("link")}) \/ N("stylesheet") \in WebRels(s, element)
      isBlocking == isSheet /\ WebIsRenderBlocking(s, element, WebSlotOr(s, element, "madeBy", Null) = O(s, element).slots.doc) /\ CssMediaMet(CssMediaQueries(CssTokensOf(SheetAttr(s, element, N("media"), <<>>))))
  IN IF isBlocking = WebFlag(s, element, "isBlocking") THEN s ELSE SetSlots(s, element, [isBlocking |-> isBlocking])
WebLoadStyle(s, element) == IF WebFlag(s, element, "isOpen") THEN s ELSE WebInPage(WebPrefer(SheetBlocks(s, element), element), WebPageOfNode(s, element), LAMBDA t : [s |-> WebLoadStyleIn(t, element)]).s
\* The first title of a document's sheets is its preferred set's (CSSOM §6.2.2).
WebRels(s, element) == Range(WebSplit(WebLower(WebAttrOr(s, element, N("rel"), <<>>)), 1, 1, <<>>))
WebPrefer(s, element) ==
  LET doc == O(s, element).slots.doc
      title == SheetAttr(s, element, N("title"), <<>>)
      isDisabled == WebIsHtml(s, element, {N("link")}) /\ WebHasAttr(s, element, N("disabled"))
      isPlain == WebIsHtml(s, element, {N("link")}) /\ N("stylesheet") \notin SheetRels(s, element)
  IN IF title = <<>> \/ isPlain \/ "preferred" \in DOMAIN O(s, doc).slots \/ N("alternate") \in SheetRels(s, element) \/ isDisabled \/ WebIsShadowRoot(s, WebRoot(s, element)) THEN s
     ELSE SetSlots(s, doc, [preferred |-> title])
\* Whether a link names a sheet that its document uses.
WebIsSheetLink(s, element) ==
  LET rels == WebRels(s, element) IN
  /\ N("stylesheet") \in rels /\ WebLower(WebAttrOr(s, element, N("type"), N("text/css"))) \in {<<>>, N("text/css")} /\ ~WebHasAttr(s, element, N("disabled"))
  /\ (N("alternate") \in rels => WebAttrOr(s, element, N("title"), <<>>) # <<>>)
WebLoadStyleIn(s, element) ==
  LET rels == WebRels(s, element)
      href == WebAttrOr(s, element, N("href"), <<>>)
      url == WebEncodingParse(s, O(s, element).slots.doc, href)
      type == WebLower(WebAttrOr(s, element, N("type"), N("text/css")))
      isSheet == N("stylesheet") \in rels
      given == IF CspIsGated(s) \/ WebIsServed(s) \/ LanMinds(s, url.url) \/ WebHasAttr(s, element, N("charset")) THEN Absent ELSE IF isSheet THEN WebTextAt(url.url) ELSE WebResourceAt(url.url)
      resource == IF given = Absent THEN Absent ELSE IF NetHasDirective(given.list, N("max-age")) \/ SealMinds(s, given) THEN Absent ELSE given
      isWanted == IF isSheet THEN WebIsSheetLink(s, element) ELSE N("prefetch") \in rels
      Loaded == IF isSheet /\ (resource.status # 200 \/ resource.type # N("text/css")) THEN N("error") ELSE N("load")
  IN CASE WebPageOfNode(s, element) = 0 /\ ~WebFlag(s, element, "isSent") ->
            IF WebIsHtml(s, element, {N("style")}) /\ type \in {<<>>, N("text/css")} THEN SheetAwait(s, element, TRUE, N("load"), 0) ELSE s
       [] ~WebIsHtml(s, element, {N("link")}) ->
            LET checked == CspInline(s, "style", element, WebChildText(s, element))
                s1 == IF checked.isBlocked = WebFlag(s, element, "isRefused") THEN checked.s ELSE SetSlots(checked.s, element, [isRefused |-> checked.isBlocked])
            IN IF type \in {<<>>, N("text/css")} THEN IF checked.isBlocked THEN s1 ELSE SheetAwait(s1, element, TRUE, N("load"), 0) ELSE s
       [] PrimeIsAsked(s, element) -> PrimeElement(s, element)
       [] href = <<>> \/ rels = {} -> s
       [] N("modulepreload") \in rels -> IF url.ok THEN ScriptPreload(s, element, url.url) ELSE WebQueueFire(s, element, N("error"))
       [] N("icon") \in rels /\ ~isSheet -> IF url.ok THEN SheetIcon(s, element, url.url) ELSE s
       [] ~isWanted -> IF url.ok THEN ReachHint(s, rels, url.url) ELSE s
       [] ~url.ok -> IF isSheet THEN WebQueueFire(s, element, N("error")) ELSE s
       [] resource = Absent -> SheetLoad(s, element, url.url, isSheet)
       [] OTHER -> LET s1 == PerfFile(s, url.url, resource, N("link"), WebFlag(s, element, "isBlocking"), WebHasAttr(s, element, N("crossorigin")))
                   IN IF isSheet THEN SheetAwait(s1, element, TRUE, Loaded, 0) ELSE WebQueueFire(s1, element, Loaded)
\* Loads an element's sheet again after a change to what it is made of.
WebLinkAttributes(rels) ==
  {N("rel"), N("href")} \cup (IF N("stylesheet") \in rels THEN {N("type"), N("disabled"), N("crossorigin")} ELSE IF N("prefetch") \in rels THEN {N("crossorigin")} ELSE {})
WebLinkChanged(given, element, local, old, value) ==
  LET wasExpecting == local = N("rel") /\ (IF old = Absent THEN FALSE ELSE N("expect") \in Range(WebSplit(WebLower(old), 1, 1, <<>>)))
      s == IF local \in {N("rel"), N("href"), N("media"), N("blocking")} /\ (ExpectIs(given, element) \/ wasExpecting) THEN ExpectLook(given, element) ELSE given
      s1 == IF local = N("disabled") /\ value = Null THEN SetSlots(s, element, [isEnabled |-> TRUE]) ELSE s
        isMoved == IF PrimeIsAsked(s, element) THEN PrimeIsMoved(s, element, local) ELSE local \in WebLinkAttributes(WebRels(s, element))
      next == IF value = Null THEN Absent ELSE value.value
      IsCss(type) == IF type = Absent THEN TRUE ELSE WebLower(type) \in {<<>>, N("text/css")}
      isSame == CASE local \in {N("rel"), N("href")} -> old = next [] local = N("type") -> IsCss(old) = IsCss(next) [] OTHER -> FALSE
      prior == IF local \notin {N("href"), N("crossorigin")} \/ (local = N("href") /\ old = Absent) THEN Absent
               ELSE SheetPrior(s, element, IF local = N("href") THEN old ELSE WebAttrOr(s, element, N("href"), <<>>))
  IN IF ~isMoved \/ isSame \/ ~WebIsConnected(s, element) THEN s1 ELSE WebLoadStyle(SetSlots(s1, element, [prior |-> prior]), element)
\* The end of a page's parsing (§13.2.7).
WebSetReadiness(s, doc, readiness) == WebFire(SetSlots(s, doc, [readiness |-> readiness]), doc, N("readystatechange")).s
\* When the first deferred script can run, which waits for the sheets that block scripts too.
WebDeferredReady(s) == SheetsWait(s, WebPage(s).document, Head(WebPage(s).deferred).ready)
WebRunDeferred(s) ==
  LET deferred == WebPage(s).deferred IN
  IF deferred = <<>> THEN s ELSE IF WebDeferredReady(s) > WebState(s).time \/ SheetsHold(s, WebPage(s).document) THEN s
  ELSE WebRunDeferred(WebExecuteScript(SetWebPage(s, [deferred |-> Tail(deferred)]), Head(deferred).element, Head(deferred).code))
WebEndParsing(s) == WebFinishParsing(WebSetReadiness(PerfStep(s, "interactive"), WebPage(s).document, "interactive"))
\* Runs the deferred scripts, waiting for each, and ends the parsing.
WebFinishParsing(s) ==
  LET s1 == WebRunDeferred(s)
      deferred == WebPage(s1).deferred
      run == WebNextId(s1)
      s2 == WebAddTimer(SetWebPage(run.s, [run |-> run.v]), NumFromInt(0), [kind |-> "contentLoaded"]).s
  IN IF deferred # <<>> THEN WebAddTimer(s1, NumFromInt(WebDeferredReady(s1) - WebState(s1).time), [kind |-> "deferred"]).s
     ELSE WebAddTimer(s2, NumFromInt(0), [kind |-> "load", run |-> run.v]).s
WebContentLoaded(s) ==
  LET s1 == PerfStep(WebFireWith(PerfStep(WebClockTick(s), "contentStart"), WebPage(s).document, "Event", N("DOMContentLoaded"), [bubbles |-> True]).s, "contentEnd") IN FitTake(IF WebState(s1).serving = Absent THEN SetWebPage(s1, [served |-> [WebPage(s1).served EXCEPT !.isOpen = TRUE]]) ELSE WebServeParsed(s1), FALSE)
WebLoad(s) ==
  LET styled == MotionStyled(s, WebPage(s).document)
      s1 == PerfStep(WebSetReadiness(PerfStep(IF WebPage(s).passage.isAtTop THEN styled ELSE IF HeldReturns(styled) THEN HeldReload(styled) ELSE ViewToFragment(styled, WebPage(s).document), "complete"), WebPage(s).document, "complete"), "loadStart")
      event == WebCreateEvent(s1, "Event", N("load"), <<>>)
      loaded == PerfLoaded(WebDispatch(event.s, event.v, Intrinsic(event.s, "GlobalObject"), TRUE).s)
      shown == IF WebPage(loaded).isShowing THEN loaded ELSE NavPageEvent(SetWebPage(loaded, [isShowing |-> TRUE]), N("pageshow"))
      done == SmilBegun(FitTake(RefreshLoaded(SetWebPage(shown, [isLoaded |-> TRUE])), FALSE), WebPage(shown).document)
      container == WebPage(done).container
  IN IF WebPage(loaded).isClosed THEN loaded ELSE IF container = Null THEN PortalLoaded(done) ELSE WebFrameLoaded(done, container)
\* Parses a page from a source of its type, charset and text.
WebParsePage(s, doc, source) ==
  LET kind == IF "kind" \in DOMAIN source THEN source.kind ELSE IF source.type = N("text/html") THEN "html" ELSE "xml"
      isXml == kind = "xml"
      s1 == SetSlots(SetWebPage(s, [delays |-> {}, deferred |-> <<>>]), doc, [charset |-> EncodingGet(source.charset), source |-> IF kind = "html" /\ "parts" \notin DOMAIN source THEN source.text ELSE <<>>] @@ (IF isXml THEN [type |-> "xml", contentType |-> source.type, mode |-> "no-quirks"] ELSE IF kind \in {"html", "error"} THEN [type |-> "html"] ELSE [type |-> "html", contentType |-> source.type, mode |-> "no-quirks", isFixedMode |-> TRUE]))
      read == XmlEvents(source.text, <<>>)
      parser == [HtmlNewParser(s1, doc, <<>>) EXCEPT !.isScripted = NavCanScript(s), !.hasShadows = TRUE]
      parsed == IF "parts" \in DOMAIN source THEN MarkupStream(s1, doc, parser, source.text, source.parts, source.end) ELSE IF isXml THEN XmlBuildPage(s1, doc, <<doc>>, IF read.ok THEN read.events ELSE XmlErrorEvents) ELSE HtmlParse([HtmlNewParser(s1, doc, source.text) EXCEPT !.isScripted = NavCanScript(s), !.hasShadows = TRUE]).s
  IN IF MarkupParser(parsed, doc) # Absent THEN parsed ELSE IF WebSlotOr(parsed, doc, "isAborted", FALSE) THEN parsed ELSE WebEndParsing(parsed)
\* What the host gives a page. A program's own text can't name these fields, as that would change the order of the names in the start state.
WebHosted(s, message, origin, seed, user) == SetWebState(s, [hostMessage |-> message, timeOrigin |-> origin, random |-> seed, userName |-> user])
\* Loads a page, its URL and source, and then runs its tasks. The page fails where nothing handled
\* an exception.
WebRunPage(s, url, markup) ==
  LET doc == WebPage(s).document
      timer == [page |-> 1, task |-> [kind |-> "page"]]
      given == WebParseUrl(url, Empty).url
      cut == PassageCut(given)
      address == cut.url
      resource == WebResourceOf(address)
      list == IF resource = Absent THEN <<>> ELSE resource.list
      csp == CspSent(list, address)
      flags == CspFlags(csp)
      severing == SealOpener(list, NetIsSafeOrigin(address))
      sealed == SetWebState(s, [sealed |-> IF severing.value = SealPlus THEN {0} ELSE {}])
      keyed == NavKeyed(sealed, 0, IF "origin" \in flags THEN NavOpaque(0) ELSE address, NetIsSafeOrigin(address) /\ NavAsksKeyed(list))
      s1 == SetWebPage(SetSlots(IF WebIsTimed THEN SightsTimed(keyed.s) ELSE keyed.s, doc, [url |-> IF given = address THEN url ELSE WebWriteUrl(address)]), [passage |-> PassageFirst(cut.directive, PolicyIsSet(list, N("force-load-at-top"))), markup |-> markup.text, isKeyed |-> keyed.isKeyed, csp |-> csp, referring |-> NetListPolicy(list, NetPolicyStart), isProfiled |-> ProfIsAllowed(list), embedder |-> SealEmbedder(list, NetIsSafeOrigin(address)), severing |-> severing, endpoints |-> ReportEndpoints(list, address), ceiling |-> TroveCeiling(list), payer |-> StorageSite(address), declared |-> PolicyDeclared(list), flags |-> flags, origin |-> IF "origin" \in flags THEN NavOpaque(0) ELSE Absent, isInitial |-> FALSE, created |-> url, isSecure |-> NetIsSafeOrigin(address)])
      cookied == WebFold(LAMBDA t, x : IF WebLower(x[1]) = N("set-cookie") THEN WebPutCookie(t, address, x[2], TRUE, TRUE) ELSE t, s1, list)
      begun == LoafTaskBegun(UserGiven(SetWebState(PrimeSent(TongueSent(RefreshSent(SealGated(SealBuffers(IF WebIsSecure(s1) THEN cookied ELSE WebHideSecure(cookied))), doc, list), doc, list), list), [floor |-> [doc |-> doc, mark |-> HeapMark(s1)]])), timer)
      s2 == WebRunTasks(PerfWatch(LoafTaskEnded(WebCheckpoint(WebParsePage(begun, doc, markup)), timer), WebState(begun).time))
      errors == WebState(s2).errors
  IN IF errors = <<>> THEN Ok(s2, Undefined) ELSE ThrowValue(s2, errors[1])
