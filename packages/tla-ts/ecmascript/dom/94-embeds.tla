\* The object and embed elements (HTML §4.8.6, §4.8.7). An element's state is [run, shows, isShown]: its last task, what it
\* represents ("fallback", "waiting" and "pending" before that is known, "none", "page" or "image"), and whether it's rendered.
EmbedStart == [run |-> 0, shows |-> "fallback", isShown |-> TRUE]
EmbedOf(s, element) == WebSlotOr(s, element, "embed", EmbedStart)
EmbedPut(s, element, fields) == SetSlots(s, element, [embed |-> fields @@ EmbedOf(s, element)])
EmbedIsObject(s, element) == WebIsHtml(s, element, {N("object")})
EmbedAddress(s, element) == WebAttrOrAbsent(s, element, IF EmbedIsObject(s, element) THEN N("data") ELSE N("src"))
\* An embed element that represents nothing (HTML §4.8.6).
EmbedIsVoid(s, element) == WebIsHtml(s, element, {N("embed")}) /\ (IF WebIsHtml(s, element, {N("embed")}) THEN ~WebHasAttr(s, element, N("src")) /\ ~WebHasAttr(s, element, N("type")) ELSE FALSE)
\* Whether an object element, or an image with only its alternative text, is laid out as any other element is (HTML §15.4.1, §15.4.2).
EmbedIsPlain(s, element) == ImageIsText(s, element) \/ EmbedIsVoid(s, element) \/ (EmbedIsObject(s, element) /\ EmbedOf(s, element).shows \notin {"page", "image"}) \/ (WebIsHtml(s, element, CaptureButtons) /\ ~WebIsSecure(s)) \/ PickIsList(s, element)
\* What the elements above say: "hidden" in a media element or an object that shows its resource, "waiting" where that isn't known yet.
EmbedAbove(s, element) ==
  LET above == WebAncestor(s, element, {N("object"), N("video"), N("audio")})
      shows == EmbedOf(s, above).shows
  IN CASE above = Null -> "clear" [] MediaIs(s, above) -> "hidden" [] shows \in {"page", "image"} -> "hidden" [] shows \in {"pending", "waiting"} -> "waiting" [] OTHER -> EmbedAbove(s, above)
\* Nothing in a frame that isn't rendered is.
EmbedIsRendered(s, element) ==
  LET ready == CssReadyFor(s, element, {})
      container == WebPageAt(s, WebPageOfNode(s, element)).container
  IN CssIsShown(ready.s, ready.cx, LayoutTarget(element)) /\ (container = Null \/ EmbedIsRendered(s, container))
EmbedDelay(element, run) == [element |-> element, embed |-> run]
\* Queues the task that finds what an element represents, which the load event of its document waits for.
EmbedQueue(s, element) ==
  LET page == WebPageOfNode(s, element)
      order == WebNextId(s)
      shows == IF EmbedAddress(s, element) \in {Absent, <<>>} THEN "fallback" ELSE "pending"
      marked == EmbedPut(SetWebState(order.s, [embeds |-> WebState(s).embeds \cup {element}]), element, [run |-> order.v, shows |-> shows])
      Ask(t) ==
        [s |-> WebAddTimer(SetWebPage(t, [delays |-> WebPage(t).delays \cup {EmbedDelay(element, order.v)}]), NumFromInt(0),
                           [kind |-> "embed", step |-> "start", element |-> element, run |-> order.v, plan |-> <<>>, began |-> WebState(t).time]).s]
  IN IF page = 0 \/ ~WebIsConnected(s, element) THEN s ELSE IF WebFlag(s, element, "isParsing") THEN EmbedPut(s, element, [shows |-> shows]) ELSE WebInPage(marked, page, Ask).s
EmbedParsed(s, element) == EmbedQueue(SetSlots(s, element, [isParsing |-> FALSE]), element)
EmbedChanged(s, element, local) ==
  LET isAsked == IF EmbedIsObject(s, element)
                 THEN local = N("classid") \/ (~WebHasAttr(s, element, N("classid")) /\ (local = N("data") \/ (local = N("type") /\ ~WebHasAttr(s, element, N("data")))))
                 ELSE local \in {N("src"), N("type")}
  IN IF isAsked THEN EmbedQueue(s, element) ELSE s
\* Settles what an element represents, and asks again for those in it, which that shows or hides.
EmbedSettle(s, element, shows) ==
  LET closed == IF shows = "page" THEN s ELSE WebCloseFrames(s, <<element>>)
      inner == SelectSeq(WebDescendants(closed, element), LAMBDA node : WebIsHtml(closed, node, WebLoaders))
      Asks(t, node) == LET was == EmbedOf(t, node).shows IN IF shows \in {"page", "image"} /\ was \in {"fallback", "none"} THEN t ELSE EmbedQueue(t, node)
  IN WebFold(Asks, EmbedPut(closed, element, [shows |-> shows]), inner)
EmbedFree(s, task) == SetWebPage(s, [delays |-> WebPage(s).delays \ {EmbedDelay(task.element, task.run)}])
EmbedFire(s, element, type) == WebFire(s, element, type).s
EmbedRunTask(s, task) ==
  LET element == task.element
      isNow == EmbedOf(s, element).run = task.run /\ WebPageOfNode(s, element) = s.realmId /\ WebIsConnected(s, element)
  IN CASE ~isNow -> EmbedFree(s, task)
       [] task.step = "start" -> EmbedBegin(s, task)
       [] task.step = "got" -> IF EmbedIsObject(s, element) THEN EmbedObjectGot(s, task) ELSE EmbedGot(s, task)
       [] OTHER -> EmbedFire(EmbedFree(s, task), element, N("load"))
EmbedBegin(s, task) ==
  LET element == task.element
      isObject == EmbedIsObject(s, element)
      above == EmbedAbove(s, element)
      isShown == EmbedIsRendered(s, element)
      address == EmbedAddress(s, element)
      s1 == EmbedPut(s, element, [isShown |-> isShown])
      parsed == WebEncodingParse(s, O(s, element).slots.doc, address)
      Settled(t) == EmbedFree(EmbedSettle(t, element, IF isObject THEN "fallback" ELSE "none"), task)
  IN CASE above = "waiting" -> EmbedFree(EmbedPut(s1, element, [shows |-> "waiting"]), task)
       [] above = "hidden" \/ ~isShown \/ address \in {Absent, <<>>} -> Settled(s1)
       [] ~parsed.ok -> IF isObject THEN Settled(EmbedFire(s1, element, N("error"))) ELSE EmbedFree(s1, task)
       [] OTHER -> EmbedAsk(IF isObject THEN WebCloseFrames(s1, <<element>>) ELSE s1, task, parsed.url)
EmbedAsk(s, task, url) ==
  LET how == [NavPlain EXCEPT !.isReplacing = TRUE, !.from = NavFrom(s, <<>>)]
      going == [url |-> url, how |-> how, navigation |-> task.run, plan |-> task.plan, aim |-> [policy |-> <<>>, demand |-> DemandOf(s, task.element), required |-> ReachNeeded(s, task.element), nonce |-> SealFresh(s, task.element), flags |-> NavContainerFlags(s, task.element)]]
      asked == NavAsk(SetWebState(s, [netDelay |-> 0, isHeld |-> FALSE]), going, O(s, task.element).slots.local)
      answer == NavAnswer(asked, url)
      later == [task EXCEPT !.step = "got"] @@ [going |-> going, r |-> answer.r]
  IN IF WebState(asked.s).isHeld THEN NetHold(s, asked.s, task) ELSE IF answer.isEndless THEN asked.s ELSE WebAddTimer(asked.s, NumFromInt(answer.delay), later).s
EmbedUrl(task) == IF task.r.urls = <<>> THEN task.going.url ELSE task.r.urls[Len(task.r.urls)]
\* Reports the load of a resource that no page of the element's shows.
EmbedTimed(s, task) ==
  PerfFetch(s, [r |-> task.r, url |-> task.going.url, start |-> NumSubtract(WebNowNumber(s), WebClockSince(s, task.began)), initiator |-> O(s, task.element).slots.local])
\* Shows a response in the element's page.
EmbedShow(s, task) ==
  LET element == task.element
      name == Str(WebAttrOr(s, element, N("name"), <<>>))
      opened == IF WebFrameOf(s, element) # 0 THEN [s |-> s, v |-> WebFrameOf(s, element)] ELSE WebOpenPage(s, element, Null, name)
      s1 == EmbedFree(EmbedSettle(SetSlots(opened.s, element, [frame |-> opened.v]), element, "page"), task)
      s2 == SetWebPageAt(SetWebPage(s1, [delays |-> WebPage(s1).delays \cup {element}]), opened.v, [navigation |-> task.run])
      isBlank == EmbedIsObject(s, element) /\ LET url == EmbedUrl(task) IN url.scheme = N("about") /\ WebWritePath(url) = N("blank")
  IN IF isBlank THEN s1 ELSE EnterRealm(WebAddTimer(EnterRealm(s2, opened.v), NumFromInt(0), [kind |-> "pageGot", began |-> task.began, r |-> task.r] @@ task.going).s, s.realmId)
EmbedCanShow(s, task) == NavSource(s, task.going.how, EmbedUrl(task), task.r) # Absent
EmbedHasFailed(task) == IF task.r = Absent THEN TRUE ELSE task.r.kind = "error"
EmbedGot(s, task) ==
  CASE EmbedHasFailed(task) -> EmbedFire(EmbedFree(IF task.r = Absent THEN s ELSE EmbedTimed(s, task), task), task.element, N("load"))
    [] EmbedCanShow(s, task) -> EmbedShow(s, task)
    [] OTHER -> EmbedFree(EmbedSettle(EmbedTimed(s, task), task.element, "none"), task)
\* The resource type of a response for an object element, or Absent for an unknown one.
EmbedType(s, task) ==
  LET sent == FetchMime(task.r.list)
      given == WebAttrOrAbsent(s, task.element, N("type"))
      wished == IF given = Absent THEN Absent ELSE MimeParse(given)
      start == SubSeq(task.r.bytes, 1, IF Len(task.r.bytes) < 1445 THEN Len(task.r.bytes) ELSE 1445)
      isBinary == IF sent = Absent THEN FALSE ELSE MimeEssence(sent) = N("application/octet-stream") \/ (MimeEssence(sent) = N("text/plain") /\ Range(start) \cap (0..8 \cup {11} \cup 14..26 \cup 28..31) # {})
      isImage == IF wished = Absent THEN FALSE ELSE FetchStarts(MimeEssence(wished), N("image/")) /\ ~MimeIsXml(wished)
  IN CASE sent = Absent -> wished [] ~isBinary -> sent [] isImage -> wished [] OTHER -> Absent
EmbedObjectGot(s, task) ==
  LET element == task.element
      type == EmbedType(s, task)
      isImage == IF type = Absent THEN FALSE ELSE FetchStarts(MimeEssence(type), N("image/")) /\ ~MimeIsXml(type)
      hasFailed == EmbedHasFailed(task) \/ (IF task.r = Absent THEN FALSE ELSE task.r.status \notin 200..299)
      timed == IF task.r = Absent THEN s ELSE EmbedTimed(s, task)
      decoded == ImageDecode(timed, task.r.bytes, task.r.list)
      data == [isShared |-> task.r.kind # "opaque", bytes |-> task.r.bytes, isVector |-> FALSE] @@ decoded
      drawn == ImagePut(timed, element, [current |-> [ImageRequest EXCEPT !.url = WebWriteUrl(EmbedUrl(task)), !.state = "complete", !.data = data]])
  IN CASE hasFailed -> EmbedFree(EmbedSettle(EmbedFire(timed, element, N("error")), element, "fallback"), task)
       [] isImage /\ decoded # Absent -> WebAddTimer(EmbedSettle(drawn, element, "image"), NumFromInt(0), [task EXCEPT !.step = "load"]).s
       [] ~isImage /\ EmbedCanShow(s, task) -> EmbedShow(s, task)
       [] OTHER -> EmbedFree(EmbedSettle(timed, element, "fallback"), task)
\* Asks again for the elements that a change of style shows or hides.
EmbedWatched(s) ==
  LET Look(t, element) ==
        IF ~WebIsConnected(t, element) \/ WebPageOfNode(t, element) = 0 THEN SetWebState(t, [embeds |-> WebState(t).embeds \ {element}])
        ELSE IF EmbedOf(t, element).shows = "waiting" \/ EmbedIsRendered(t, element) = EmbedOf(t, element).isShown THEN t ELSE EmbedQueue(t, element)
  IN IF WebState(s).embeds = {} THEN s ELSE WebFold(Look, s, SetToSeqFrom(WebState(s).embeds, <<>>))
\* An image that an object shows, or the document of an SVG image (CSS Images §5.1), as [width, height] or Absent.
\* The element whose image an object or embed element shows, which is itself or the one in its page, or Null.
EmbedPicture(s, element) ==
  LET page == IF EmbedOf(s, element).shows # "page" THEN 0 ELSE WebFrameOf(s, element)
      doc == WebPageAt(s, page).document
      images == SelectSeq(WebDescendants(s, doc), LAMBDA one : WebIsHtml(s, one, {N("img")}))
      isImage == FetchStarts(O(s, doc).slots.contentType, N("image/")) /\ O(s, doc).slots.contentType # N("image/svg+xml")
  IN IF EmbedOf(s, element).shows = "image" THEN element ELSE IF page = 0 THEN Null ELSE IF isImage /\ images # <<>> THEN images[1] ELSE Null
EmbedNatural(s, element) ==
  LET sides == EmbedSides(s, element)
  IN IF EmbedPicture(s, element) # Null THEN ImageNatural(s, EmbedPicture(s, element)) ELSE IF sides = Absent THEN Absent ELSE ImageSizeOf(sides, OneNum)
\* The sides and the ratio of the SVG document that an object or embed element shows.
EmbedSides(s, element) ==
  LET doc == WebPageAt(s, WebFrameOf(s, element)).document
      root == WebDocumentElement(s, doc)
      isVector == IF EmbedOf(s, element).shows # "page" \/ WebFrameOf(s, element) = 0 THEN FALSE ELSE O(s, doc).slots.contentType = N("image/svg+xml") /\ root # Null
  IN IF isVector THEN ImageVectorSides(s, root, SvgAimed(s, root)) ELSE Absent
\* The root of an SVG document that an object or embed element shows is as large as its frame (SVG 2 §8.12).
EmbedFilling(s, root) ==
  LET page == WebPageOfNode(s, root)
      container == IF page = 0 THEN Null ELSE WebPageAt(s, page).container
      isShown == IF container = Null THEN FALSE ELSE IF WebIsHtml(s, container, WebLoaders) THEN EmbedSides(s, container) # Absent ELSE FALSE
  IN IF isShown THEN (N("width") :> N("100%")) @@ (N("height") :> N("100%")) ELSE <<>>
\* The size of the document in an element's content box, which object-fit gives an SVG one.
EmbedFitted(got, element, room) ==
  LET sides == IF WebIsHtml(got.s, element, WebLoaders) THEN EmbedSides(got.s, element) ELSE Absent
  IN IF sides = Absent \/ NumIsZero(room[1]) \/ NumIsZero(room[2]) THEN room ELSE SketchSpanned([data |-> sides, density |-> OneNum], room, CssComputed(got.s, got.cx, LayoutTarget(element), N("object-fit")), LayoutViewOf(got, element, Absent))
\* The corner of a frame's viewport in that of the page that embeds it, before any transform. An SVG document goes where object-position puts it.
EmbedCorner(got, element) ==
  LET area == SightInner(got.own[1], TRUE)
      zoom == LayoutValues(got, element)[N("-zoom")]
      view == LayoutViewOf(got, element, Absent)
      size == EmbedFitted(got, element, <<NumDiv(LayoutNum(area[3]), zoom), NumDiv(LayoutNum(area[4]), zoom)>>)
      Of(i, share) == NumMul(NumMul(size[i], zoom), share)
      place == SightPlace(area, <<Of(1, view[3]), Of(2, view[4])>>, CssNoSpace(CssTokensOf(SightStyle(got, element, N("object-position")))))
  IN IF (IF WebIsHtml(got.s, element, WebLoaders) THEN EmbedSides(got.s, element) = Absent ELSE TRUE) THEN <<LayoutNum(area[1]), LayoutNum(area[2])>> ELSE <<NumSub(place[1], Of(1, view[1])), NumSub(place[2], Of(2, view[2]))>>
EmbedVector(s, this) ==
  LET doc == Val(WebFrameDocument(s, this)) IN Ok(s, IF doc = Null THEN Null ELSE IF O(s, doc).slots.contentType = N("image/svg+xml") THEN doc ELSE Null)
HTMLObjectElement_get_contentDocument(s, this) == WebFrameDocument(s, this)
HTMLObjectElement_get_contentWindow(s, this) == WebFrameWindow(s, this)
HTMLObjectElement_getSVGDocument(s, this, a) == EmbedVector(s, this)
HTMLEmbedElement_getSVGDocument(s, this, a) == EmbedVector(s, this)
HTMLIFrameElement_getSVGDocument(s, this, a) == EmbedVector(s, this)
