\* Focus (HTML §6.6). The agent's focused is the element whose document's focused area it is, or
\* Null for the viewport, and isFocusShown whether :focus-visible matches it. The page has system
\* focus. No input reaches a page here but its own calls, so script's focus is always visible.
WebStyleHides(s, element) ==
  /\ O(s, element).slots.ns = WebHtmlNamespace
  /\ \/ WebAttrAt(s, element, Null, N("hidden")) # 0
     \/ LET text == WebAttrOrAbsent(s, element, N("style"))
            shown == IF text = Absent THEN Absent ELSE WebStyleFind(WebStyleBlock(text), N("display"))
        IN shown # Absent /\ shown.value = N("none")
\* Whether an element is rendered as far as its markup tells: in the page, with no ancestor that hides it.
WebFlatParent(s, node) ==
  LET slot == WebLink(s, node, "assigned")
      parent == WebLink(s, node, "parent")
  IN IF slot # Null THEN slot ELSE IF WebIsShadowRoot(s, node) THEN O(s, node).slots.host ELSE parent
WebIsRendered(s, element) == WebIsActive(s, WebRootHost(s, element)) /\ WebIsUnhidden(s, element)
WebIsUnhidden(s, node) ==
  IF node = Null THEN TRUE ELSE IF WebIs(s, node, "Element") /\ WebStyleHides(s, node) THEN FALSE ELSE WebIsUnhidden(s, WebFlatParent(s, node))
WebIsInert(s, node) ==
  IF node = Null THEN FALSE
  ELSE (WebIs(s, node, "HTMLElement") /\ WebAttrAt(s, node, Null, N("inert")) # 0) \/ WebIsInert(s, WebFlatParent(s, node))
WebIsEditingHost(s, element) ==
  WebIs(s, element, "HTMLElement") /\ LET word == WebAttrOrAbsent(s, element, N("contenteditable")) IN word # Absent /\ WebLower(word) \in {<<>>, N("true"), N("plaintext-only")}
WebIsFocusable(s, element) ==
  LET text == WebAttrOrAbsent(s, element, N("tabindex"))
      isIndexed == text # Absent /\ LET n == WebParseInteger(text) IN n # Absent /\ n.k = "int"
      isNative == CASE WebIsHtml(s, element, {N("a"), N("area")}) -> WebAttrOrAbsent(s, element, N("href")) # Absent
                    [] WebIsHtml(s, element, {N("input")}) -> WebLower(WebAttrOr(s, element, N("type"), N("text"))) # N("hidden")
                    [] WebIsHtml(s, element, {N("button"), N("select"), N("textarea"), N("iframe")}) -> TRUE
                    [] WebIsHtml(s, element, {N("summary")}) -> Val(HTMLOrSVGOrMathMLElement_get_tabIndex(s, element)) = IntV(0)
                    [] OTHER -> WebIsEditingHost(s, element)
  IN (isIndexed \/ isNative) /\ ~WebIsBlocked(s, element) /\ ~WebIsDisabled(s, element) /\ WebIsRendered(s, element) /\ ~WebIsInert(s, element)
\* The focusable area of an element (§6.6.4), which a shadow host may delegate, or Null.
WebDelegates(s, element) == LET shadow == WebShadowOf(s, element) IN shadow # Null /\ O(s, shadow).slots.delegates = True
WebFocusArea(s, element) ==
  LET shadow == WebShadowOf(s, element) IN
  IF WebDelegates(s, element) THEN IF WebPage(s).focused # Null /\ WebIsIncludingAncestor(s, shadow, WebPage(s).focused) THEN Null ELSE WebFocusDelegate(s, shadow)
  ELSE IF WebIsFocusable(s, element) THEN element ELSE Null
WebFocusDelegate(s, shadow) ==
  LET nodes == SelectSeq(WebInclusiveDescendants(s, shadow), LAMBDA x : WebIs(s, x, "Element"))
      marked == SelectSeq(nodes, LAMBDA x : WebAttrAt(s, x, Null, N("autofocus")) # 0 /\ WebFocusArea(s, x) # Null)
      areas == SelectSeq(nodes, LAMBDA x : WebFocusArea(s, x) # Null)
  IN IF marked # <<>> THEN WebFocusArea(s, marked[1]) ELSE IF areas # <<>> THEN WebFocusArea(s, areas[1]) ELSE Null

WebFireFocus(s, target, type, related, bubbles) ==
  WebFireWith(s, target, "FocusEvent", type, [relatedTarget |-> related, bubbles |-> bubbles, composed |-> True, view |-> Intrinsic(s, "GlobalObject")]).s
\* Moves the focus to an element or Null, with the events of the focus update steps, and focusout
\* and focusin as browsers order them (UI Events §3.3.2).
WebMoveFocus(s, to) ==
  LET from == WebPage(s).focused
      nav == NaviOf(s)
      s1 == SetWebPage(IF nav = Null THEN s ELSE NaviSet(s, nav, [isFocusMoved |-> TRUE]), [focused |-> Null])
      s2 == IF from = Null THEN s1 ELSE WebFireFocus(WebChangeOnBlur(s1, from), from, N("blur"), to, False)
      s3 == IF from = Null THEN s2 ELSE WebFireFocus(s2, from, N("focusout"), to, True)
      s4 == WebFocusFrame(SetWebPage(s3, [focused |-> to]), TRUE)
      s5 == WebFireFocus(s4, to, N("focus"), from, False)
  IN IF from = to THEN s ELSE IF WebPage(s3).focused # Null THEN s3 ELSE IF to = Null THEN WebFocusFrame(s3, FALSE)
     ELSE IF WebPage(s5).focused # to THEN s5 ELSE WebFireFocus(s5, to, N("focusin"), from, True)
\* The focus of the page that embeds the current one is then the frame, or is lost with it.
WebFocusFrame(s, isFocused) ==
  LET container == WebPage(s).container IN
  IF container = Null THEN s ELSE
  EnterRealm(WebFocusFrame(SetWebPage(EnterRealm(s, WebPageOfNode(s, container)), [focused |-> IF isFocused THEN container ELSE Null]), isFocused), s.realmId)
\* A control's change event waits for its own user's edits, which no page here has.
WebChangeOnBlur(s, element) == s
HTMLOrSVGOrMathMLElement_focus(s, this, a) == WebInPage(s, WebPageOfNode(s, this), LAMBDA t : WebFocusOn(t, this, a))
WebFocusOn(s, this, a) ==
  LET area == IF WebIsActive(s, WebRootHost(s, this)) THEN WebFocusArea(s, this) ELSE Null
      isShown == ~("focusVisible" \in DOMAIN a[1] /\ a[1]["focusVisible"] = False)
  IN Ok(IF area = Null THEN s ELSE WebMoveFocus(SetWebState(s, [isFocusShown |-> isShown]), area), Undefined)
HTMLOrSVGOrMathMLElement_blur(s, this, a) == WebInPage(s, WebPageOfNode(s, this), LAMBDA t : WebBlurOn(t, this))
WebBlurOn(s, this) ==
  LET from == WebPage(s).focused
      isMine == from # Null /\ (from = this \/ (WebDelegates(s, this) /\ WebIsIncludingAncestor(s, WebShadowOf(s, this), from)))
  IN Ok(IF isMine THEN WebMoveFocus(s, Null) ELSE s, Undefined)
Window_focus(s, this, a) == Ok(s, Undefined)
Window_blur(s, this, a) == Ok(s, Undefined)
Document_hasFocus(s, this, a) == Ok(s, Bool(WebIsActive(s, this)))
\* The focus of a page whose focused element left it, which no event tells of.
WebFocusRemoved(s, node) ==
  LET id == IF WebPageOfNode(s, node) = 0 THEN s.realmId ELSE WebPageOfNode(s, node)
      focused == WebPageAt(s, id).focused
  IN IF focused = Null THEN s ELSE IF WebIsIncludingAncestor(s, node, focused) THEN SetWebPageAt(s, id, [focused |-> Null]) ELSE s
DocumentOrShadowRoot_get_activeElement(s, this) ==
  LET focused == WebFocusedOf(s, this)
      found == IF focused = Null \/ (this # O(s, this).slots.doc /\ ~WebIsShadowRoot(s, this)) THEN Null ELSE WebRetarget(s, focused, this)
      body == WebBody(s, this)
  IN Ok(s, IF found # Null /\ WebRoot(s, found) = this THEN found
           ELSE IF WebIsShadowRoot(s, this) THEN Null ELSE IF body # Null THEN body ELSE WebDocumentElement(s, this))
\* Whether :focus matches an element: the focused one, or a host whose shadow tree has it.
WebFocusedOf(s, node) == LET id == WebPageOfNode(s, node) IN IF id = 0 THEN Null ELSE WebPageAt(s, id).focused
WebMatchesFocus(s, node) ==
  LET focused == WebFocusedOf(s, node) IN
  focused # Null /\ (focused = node \/ (WebShadowOf(s, node) # Null /\ WebIsIncludingAncestor(s, WebShadowOf(s, node), focused)))
WebHoldsFocus(s, node) == WebFocusedOf(s, node) # Null /\ WebHoldsFlat(s, node, WebFocusedOf(s, node))
WebHoldsFlat(s, node, below) == IF below = Null THEN FALSE ELSE below = node \/ WebHoldsFlat(s, node, WebFlatParent(s, below))

\* innerText and outerText (HTML §3.2.7), whose getter needs a layout for an element that is
\* rendered, unless it holds only a line of plain text.
WebIsPlainLine(units) ==
  /\ \A i \in DOMAIN units : units[i] \notin {9, 10, 12, 13}
  /\ units = <<>> \/ (units[1] # 32 /\ units[Len(units)] # 32 /\ \A i \in 1..(Len(units) - 1) : units[i] # 32 \/ units[i + 1] # 32)
HTMLElement_get_innerText(s, this) ==
  LET text == Node_get_textContent(s, this)
      children == WebChildren(s, this)
      isPlain == Len(children) <= 1 /\ (\A i \in DOMAIN children : WebIs(s, children[i], "Text")) /\ WebIsPlainLine(Val(text).value) /\ WebShadowOf(s, this) = Null
  IN IF ~WebIsRendered(s, this) \/ isPlain THEN text ELSE WebStopWhere("the rendered text of an element")
HTMLElement_get_outerText(s, this) == HTMLElement_get_innerText(s, this)
WebLinesOf(s, doc, units, fragment) ==
  LET end == WebFirstOf(units, {10, 13}, 1)
      text == WebNewText(s, doc, SubSeq(units, 1, end - 1))
      s1 == IF end = 1 THEN s ELSE WebInsert(text.s, text.v, fragment, Null)
      next == IF end < Len(units) /\ units[end] = 13 /\ units[end + 1] = 10 THEN end + 2 ELSE end + 1
      break == WebNewElement(s1, doc, WebHtmlNamespace, Null, N("br"))
  IN IF end > Len(units) THEN s1 ELSE WebLinesOf(WebInsert(break.s, break.v, fragment, Null), doc, SubSeq(units, next, Len(units)), fragment)
WebFirstOf(units, set, i) == IF i > Len(units) THEN i ELSE IF units[i] \in set THEN i ELSE WebFirstOf(units, set, i + 1)
WebTextFragment(s, doc, units) ==
  LET fragment == WebNewNode(s, "DocumentFragment", doc, <<>>) IN [s |-> WebLinesOf(fragment.s, doc, units, fragment.v), v |-> fragment.v]
HTMLElement_set_innerText(s, this, v) ==
  LET fragment == WebTextFragment(s, O(s, this).slots.doc, v.value) IN Ok(WebReplaceAll(fragment.s, fragment.v, this), Undefined)
HTMLElement_set_outerText(s, this, v) ==
  LET parent == WebLink(s, this, "parent")
      next == WebLink(s, this, "next")
      previous == WebLink(s, this, "prev")
      doc == O(s, this).slots.doc
      fragment == WebTextFragment(s, doc, v.value)
      empty == WebNewText(fragment.s, doc, <<>>)
      filled == IF WebLink(fragment.s, fragment.v, "first") = Null THEN WebInsert(empty.s, empty.v, fragment.v, Null) ELSE fragment.s
      r == Node_replaceChild(filled, parent, <<fragment.v, this>>)
      s1 == IF next = Null THEN r.s ELSE WebMergeNext(r.s, WebLink(r.s, next, "prev"))
  IN IF parent = Null THEN WebThrow(s, "NoModificationAllowedError") ELSE IF IsAbrupt(r) THEN r
     ELSE Ok(IF previous = Null THEN s1 ELSE WebMergeNext(s1, previous), Undefined)
WebMergeNext(s, node) ==
  LET next == IF node = Null THEN Null ELSE WebLink(s, node, "next") IN
  IF next = Null THEN s ELSE IF ~WebIs(s, node, "Text") \/ ~WebIs(s, next, "Text") THEN s
  ELSE WebRemove(WebReplaceData(s, node, Len(O(s, node).slots.data), 0, O(s, next).slots.data).s, next)

\* insertAdjacentElement and insertAdjacentText (DOM §4.9).
WebInsertAdjacent(s, this, where, node) ==
  LET place == WebLower(where)
      parent == WebLink(s, this, "parent")
  IN CASE place = N("beforebegin") -> IF parent = Null THEN Ok(s, Null) ELSE WebPreInsert(s, node, parent, this)
       [] place = N("afterbegin") -> WebPreInsert(s, node, this, WebLink(s, this, "first"))
       [] place = N("beforeend") -> WebPreInsert(s, node, this, Null)
       [] place = N("afterend") -> IF parent = Null THEN Ok(s, Null) ELSE WebPreInsert(s, node, parent, WebLink(s, this, "next"))
       [] OTHER -> WebThrow(s, "SyntaxError")
Element_insertAdjacentElement(s, this, a) == WebInsertAdjacent(s, this, a[1].value, a[2])
Element_insertAdjacentText(s, this, a) ==
  LET text == WebNewText(s, O(s, this).slots.doc, a[2].value)
      r == WebInsertAdjacent(text.s, this, a[1].value, text.v)
  IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Undefined)
