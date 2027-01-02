\* The page document's selection (Selection API). WebAgent's slot selected is its range or Null, and
\* the Selection object's slot isBackward and isDirected tell its direction.
WebSelection(s) == WebSame(s, WebPage(s).document, "selection", "Selection", [isBackward |-> FALSE, isDirected |-> FALSE])
Document_getSelection(s, this, a) == IF WebIsActive(s, this) THEN WebInPage(s, WebPageOf(s, this), LAMBDA t : WebSelection(t)) ELSE Ok(s, Null)
Window_getSelection(s, this, a) == WebSelection(s)
WebNoteSelection(s) ==
  IF WebPage(s).hasSelectionTask THEN s
  ELSE WebAddTimer(SetWebPage(s, [hasSelectionTask |-> TRUE]), PosZero, [kind |-> "selection"]).s
\* Gives the selection a range or Null.
WebSelect(s, this, range, isBackward, isDirected) ==
  LET s1 == SetSlots(SetWebPage(s, [selected |-> range, composed |-> Null]), this, [isBackward |-> isBackward, isDirected |-> isDirected])
      old == WebPage(s).selected
      Points(r) == <<O(s, r).slots.start, O(s, r).slots.end>>
      isSame == old = range \/ (old # Null /\ range # Null /\ Points(old) = Points(range))
  IN Ok(IF isSame THEN s1 ELSE SkipStale(WebNoteSelection(s1)), Undefined)
WebSelectPoints(s, this, start, end, isBackward, isDirected) ==
  LET made == WebNewRange(s, start, end) IN WebSelect(made.s, this, Val(made), isBackward, isDirected)
WebIsInPage(s, node) == WebRootHost(s, node) = WebPage(s).document
\* Whether the selection has a range in the document tree.
WebIsSelected(s) ==
  LET range == WebPage(s).selected IN range # Null /\ WebRangeRoot(s, range) = WebPage(s).document
WebSelectionPoint(s, this, isAnchor) ==
  LET slots == O(s, WebPage(s).selected).slots IN IF isAnchor = O(s, this).slots.isBackward THEN slots.end ELSE slots.start
WebSelectionEnd(s, this, isAnchor) == IF WebIsSelected(s) THEN WebSelectionPoint(s, this, isAnchor) ELSE WebPoint(Null, 0)
Selection_get_anchorNode(s, this) == Ok(s, WebSelectionEnd(s, this, TRUE).node)
Selection_get_anchorOffset(s, this) == Ok(s, IntV(WebSelectionEnd(s, this, TRUE).offset))
Selection_get_focusNode(s, this) == Ok(s, WebSelectionEnd(s, this, FALSE).node)
Selection_get_focusOffset(s, this) == Ok(s, IntV(WebSelectionEnd(s, this, FALSE).offset))
WebIsCollapsed(s, range) == O(s, range).slots.start = O(s, range).slots.end
Selection_get_isCollapsed(s, this) == Ok(s, Bool(WebPage(s).selected = Null \/ WebIsCollapsed(s, WebPage(s).selected)))
Selection_get_rangeCount(s, this) == Ok(s, IntV(IF WebIsSelected(s) THEN 1 ELSE 0))
Selection_get_type(s, this) ==
  Ok(s, IF ~WebIsSelected(s) THEN SV("None") ELSE IF WebIsCollapsed(s, WebPage(s).selected) THEN SV("Caret") ELSE SV("Range"))
Selection_get_direction(s, this) ==
  LET slots == O(s, this).slots
  IN Ok(s, IF WebPage(s).selected = Null \/ ~slots.isDirected THEN SV("none") ELSE IF slots.isBackward THEN SV("backward") ELSE SV("forward"))
Selection_getRangeAt(s, this, a) == IF WebOffset(a[1]) # 0 \/ ~WebIsSelected(s) THEN WebThrow(s, "IndexSizeError") ELSE Ok(s, WebPage(s).selected)
Selection_addRange(s, this, a) ==
  IF WebRangeRoot(s, a[1]) # WebPage(s).document \/ WebIsSelected(s) THEN Ok(s, Undefined) ELSE WebSelect(s, this, a[1], FALSE, TRUE)
Selection_removeRange(s, this, a) == IF WebPage(s).selected = a[1] THEN WebSelect(s, this, Null, FALSE, FALSE) ELSE WebThrow(s, "NotFoundError")
Selection_removeAllRanges(s, this, a) == WebSelect(s, this, Null, FALSE, FALSE)
Selection_empty(s, this, a) == Selection_removeAllRanges(s, this, a)
\* A boundary point of the selection's range, moved out of the shadow trees that the caller doesn't know.
WebComposedPoint(s, point, roots, after) ==
  LET root == WebRoot(s, point.node)
      host == O(s, root).slots.host
      isKnown == \E i \in DOMAIN roots : WebIsHostIncludingAncestor(s, root, roots[i])
  IN IF point.node = Null THEN point ELSE IF ~WebIsShadowRoot(s, root) THEN point ELSE IF isKnown THEN point ELSE WebComposedPoint(s, WebPoint(O(s, host).slots.parent, WebIndex(s, host) + after), roots, after)
Selection_getComposedRanges(s, this, a) ==
  LET page == WebPage(s)
      range == Slots(s, IF page.composed = Null THEN page.selected ELSE page.composed)
      roots == a[1]["shadowRoots"]
      made == WebAlloc(s, "StaticRange", [start |-> WebComposedPoint(s, range.start, roots, 0), end |-> WebComposedPoint(s, range.end, roots, 1)])
  IN IF WebPage(s).selected = Null THEN CreateArrayFromList(s, <<>>) ELSE CreateArrayFromList(made.s, <<made.v>>)
Selection_collapse(s, this, a) ==
  LET point == WebPoint(a[1], WebOffset(a[2]))
  IN CASE a[1] = Null -> Selection_removeAllRanges(s, this, a)
       [] WebIs(s, a[1], "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
       [] point.offset > WebNodeLength(s, a[1]) -> WebThrow(s, "IndexSizeError")
       [] ~WebIsInPage(s, a[1]) -> Ok(s, Undefined)
       [] OTHER -> WebSelectPoints(s, this, point, point, FALSE, FALSE)
Selection_setPosition(s, this, a) == Selection_collapse(s, this, a)
WebCollapseTo(s, this, isStart) ==
  LET slots == O(s, WebPage(s).selected).slots
      point == IF isStart THEN slots.start ELSE slots.end
  IN IF WebPage(s).selected = Null THEN WebThrow(s, "InvalidStateError") ELSE WebSelectPoints(s, this, point, point, FALSE, FALSE)
Selection_collapseToStart(s, this, a) == WebCollapseTo(s, this, TRUE)
Selection_collapseToEnd(s, this, a) == WebCollapseTo(s, this, FALSE)
Selection_extend(s, this, a) ==
  LET anchor == WebSelectionPoint(s, this, TRUE)
      focus == WebPoint(a[1], WebOffset(a[2]))
      isBackward == WebPosition(s, focus, anchor) = -1
  IN CASE ~WebIsInPage(s, a[1]) -> Ok(s, Undefined)
       [] WebPage(s).selected = Null -> WebThrow(s, "InvalidStateError")
       [] WebIs(s, a[1], "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
       [] focus.offset > WebNodeLength(s, a[1]) -> WebThrow(s, "IndexSizeError")
       [] WebRoot(s, a[1]) # WebRangeRoot(s, WebPage(s).selected) -> WebSelectPoints(s, this, focus, focus, FALSE, TRUE)
       [] isBackward -> WebSelectPoints(s, this, focus, anchor, TRUE, TRUE)
       [] OTHER -> WebSelectPoints(s, this, anchor, focus, FALSE, TRUE)
\* A boundary point after the points of the hosts of its shadow trees, from the outermost.
WebComposedPath(s, point) ==
  LET root == WebRoot(s, point.node)
      host == O(s, root).slots.host
  IN IF ~WebIsShadowRoot(s, root) THEN <<point>> ELSE Append(WebComposedPath(s, WebPoint(O(s, host).slots.parent, WebIndex(s, host))), point)
\* The order of two boundary points in shadow-including tree order.
WebComposedPosition(s, a, b) ==
  LET one == WebComposedPath(s, a)
      other == WebComposedPath(s, b)
      shared == Len(SelectSeq([i \in 1..IntegerMin(Len(one), Len(other)) |-> WebRoot(s, one[i].node) = WebRoot(s, other[i].node)], LAMBDA isSame : isSame))
      order == WebPosition(s, one[shared], other[shared])
  IN IF order # 0 THEN order ELSE IF Len(one) = Len(other) THEN 0 ELSE IF Len(one) > Len(other) THEN 1 ELSE -1
\* A selection across shadow trees has a range that DOM's steps collapse to its end, and a composed one.
WebSelectAcross(s, this, start, end, isBackward) ==
  LET made == WebSelectPoints(s, this, end, end, isBackward, TRUE)
      composed == WebNewRange(made.s, start, end)
  IN Ok(SetWebPage(composed.s, [composed |-> Val(composed)]), Undefined)
Selection_setBaseAndExtent(s, this, a) ==
  LET anchor == WebPoint(a[1], WebOffset(a[2]))
      focus == WebPoint(a[3], WebOffset(a[4]))
      isBackward == WebPosition(s, focus, anchor) = -1
  IN CASE anchor.offset > WebNodeLength(s, a[1]) \/ focus.offset > WebNodeLength(s, a[3]) -> WebThrow(s, "IndexSizeError")
       [] ~WebIsInPage(s, a[1]) \/ ~WebIsInPage(s, a[3]) -> Ok(s, Undefined)
       [] WebIs(s, a[1], "DocumentType") \/ WebIs(s, a[3], "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
       [] WebRoot(s, a[1]) # WebRoot(s, a[3]) -> IF WebComposedPosition(s, focus, anchor) = -1 THEN WebSelectAcross(s, this, focus, anchor, TRUE) ELSE WebSelectAcross(s, this, anchor, focus, FALSE)
       [] isBackward -> WebSelectPoints(s, this, focus, anchor, TRUE, TRUE)
       [] OTHER -> WebSelectPoints(s, this, anchor, focus, FALSE, TRUE)
Selection_selectAllChildren(s, this, a) ==
  CASE WebIs(s, a[1], "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
    [] WebRoot(s, a[1]) # WebPage(s).document -> Ok(s, Undefined)
    [] OTHER -> WebSelectPoints(s, this, WebPoint(a[1], 0), WebPoint(a[1], Len(WebChildren(s, a[1]))), FALSE, TRUE)
Selection_deleteFromDocument(s, this, a) == IF WebIsSelected(s) THEN Range_deleteContents(s, WebPage(s).selected, <<>>) ELSE Ok(s, Undefined)
Selection_containsNode(s, this, a) ==
  LET range == O(s, WebPage(s).selected).slots
      first == WebPoint(a[1], 0)
      last == WebPoint(a[1], WebNodeLength(s, a[1]))
      isPartial == a[2] = True
  IN Ok(s, Bool(/\ WebPage(s).selected # Null /\ WebRoot(s, a[1]) = WebPage(s).document /\ WebIsSelected(s)
                /\ WebPosition(s, range.start, IF isPartial THEN last ELSE first) # 1
                /\ WebPosition(s, range.end, IF isPartial THEN first ELSE last) # -1))
Selection_toString(s, this, a) ==
  LET range == WebPage(s).selected
      slots == Slots(s, range)
      focused == WebPage(s).focused
      isTyped == IF focused = Null THEN FALSE ELSE EditIsText(s, focused)
      own == WebSelectionOf(s, focused)
      typed == IF isTyped THEN Str(SubSeq(EditTextOf(s, focused), own.start + 1, own.end)) ELSE EmptyStr
  IN IF ~WebIsSelected(s) THEN Ok(s, typed) ELSE IF slots.start = slots.end THEN Ok(s, typed) ELSE TextBetween(s, [start |-> slots.start, end |-> slots.end])
