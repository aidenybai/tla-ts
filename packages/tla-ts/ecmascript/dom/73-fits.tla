\* Frames that take the size of their content (CSS Sizing 4 §4.5). A page's fitting tells whether its document asked for that: "unset", "yes"
\* or "no". Its icb is the size that its initial containing block keeps, and fitted the size of its content, in units.
FitIsFramed(s, id) == LET container == WebPageAt(s, id).container IN IF container = Null THEN FALSE ELSE WebIsHtml(s, container, {N("iframe")})
FitSet(s, id, isAsked) ==
  LET cleared == SetWebPageAt(s, id, [fitting |-> IF isAsked THEN "yes" ELSE "no", fitted |-> Absent, icb |-> Absent])
  IN IF ~isAsked THEN cleared ELSE SetWebPageAt(cleared, id, [icb |-> CssViewSize(cleared, WebPageAt(s, id).document)])
\* Whether a meta element lets the page around it have the size. The draft gives its content no meaning. Browsers take a list of origins there.
FitAllows(s, id, element) ==
  LET content == WebAttrOrAbsent(s, element, N("content"))
      above == NavOriginAt(s, WebParentPage(s, id))
      name == N("allow-origins=")
  IN content = Absent \/ (IF content = Absent THEN TRUE ELSE FetchStarts(content, name) /\ CspMatches(above, SelectSeq(WebSplit(WebFrom(content, Len(name) + 1), 1, 1, <<>>), LAMBDA one : one # <<>>), NavOriginAt(s, id), 0))
FitMeta(s, element) ==
  LET id == WebPageOfNode(s, element)
      page == WebPageAt(s, id)
  IN IF WebLower(WebAttrOr(s, element, N("name"), <<>>)) # N("responsive-embedded-sizing") \/ id = 0 THEN s
     ELSE IF page.fitting # "unset" \/ page.isInitial \/ ~FitIsFramed(s, id) \/ WebRoot(s, element) # page.document THEN s ELSE FitSet(s, id, FitAllows(s, id, element))
\* The parser has opened a body.
FitShut(s, doc) ==
  LET id == WebPageOf(s, doc)
  IN IF id = 0 THEN s ELSE IF WebPageAt(s, id).document # doc \/ WebPageAt(s, id).fitting # "unset" \/ WebPageAt(s, id).isInitial \/ ~FitIsFramed(s, id) THEN s ELSE FitSet(s, id, FALSE)
\* Takes the size of the current page's content. A call of requestResize takes the scrolling area, which has the initial containing block in it.
FitTake(s, isCalled) ==
  LET page == WebPage(s)
      root == WebDocumentElement(s, page.document)
      got == ViewOf(s, root)
      box == got.own[1]
      block == IF isCalled THEN <<LayoutUnits(page.icb[1]), LayoutUnits(page.icb[2])>> ELSE <<0, 0>>
      \* Content that starts at the right side goes on to the left.
      isLeftward == root # Null /\ CssComputed(got.s, got.cx, LayoutTarget(root), N("writing-mode")) \in {N("vertical-rl"), N("sideways-rl")}
      right == LayoutUnits(page.icb[1])
      reach == LayoutReach(got, got.frags, Null, <<0, 0, LayoutMax(block[1], box.x + got.scroll[1] + box.w), LayoutMax(block[2], box.y + got.scroll[2] + box.h)>>, LayoutUnbound)
  IN IF page.fitting # "yes" \/ page.isClosed THEN s ELSE IF root = Null THEN SetWebPage(s, [fitted |-> block])
     ELSE SetWebPage(got.s, [fitted |-> IF got.own = <<>> THEN block ELSE IF isLeftward THEN <<LayoutMax(block[1], right - LayoutReach(got, got.frags, Null, <<box.x + got.scroll[1], 0, 0, 0>>, LayoutUnbound)[1]), reach[4]>> ELSE <<reach[3], reach[4]>>])
\* The natural size of an iframe, whose axes that frame-sizing doesn't name are the usual ones.
FitNatural(g, node) ==
  LET id == WebFrameOf(g.s, node)
      fitted == IF id = 0 THEN Absent ELSE WebPageAt(g.s, id).fitted
      way == CssComputed(g.s, g.cx, LayoutTarget(node), N("frame-sizing"))
      isTall == CssWritingSides(g.s, g.cx, LayoutTarget(node)).isTall
      isWide == way = N("content-width") \/ way = (IF isTall THEN N("content-block-size") ELSE N("content-inline-size"))
      isHigh == way = N("content-height") \/ way = (IF isTall THEN N("content-inline-size") ELSE N("content-block-size"))
  IN IF fitted = Absent THEN <<64 * 300, 64 * 150>> ELSE <<IF isWide THEN fitted[1] ELSE 64 * 300, IF isHigh THEN fitted[2] ELSE 64 * 150>>
Window_requestResize(s, this, a) ==
  LET id == WebPageOf(s, this)
  IN IF ~FitIsFramed(s, id) \/ WebPageAt(s, id).fitting # "yes" THEN WebThrow(s, "NotAllowedError") ELSE WebInPage(s, id, LAMBDA t : Ok(FitTake(t, TRUE), Undefined))
