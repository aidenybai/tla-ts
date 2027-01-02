\* Traversal (DOM §6) and ranges (§5). A boundary point is [node, offset], and a range has two, start
\* and end. The agent's ranges are its live ranges and iterators its node iterators, which the
\* mutation algorithms move.
WebPoint(node, offset) == [node |-> node, offset |-> offset]
WebNodeLength(s, node) ==
  CASE WebIs(s, node, "CharacterData") -> Len(O(s, node).slots.data)
    [] WebIs(s, node, "DocumentType") \/ WebIs(s, node, "Attr") -> 0
    [] OTHER -> Len(WebChildren(s, node))
WebIndex(s, node) == WebIndexFrom(s, O(s, node).slots.prev, 0)
WebIndexFrom(s, node, n) == IF node = Null THEN n ELSE WebIndexFrom(s, O(s, node).slots.prev, n + 1)
WebLastInclusive(s, node) == LET last == O(s, node).slots.last IN IF last = Null THEN node ELSE WebLastInclusive(s, last)
\* The node that precedes one in tree order within root, or Null.
WebPreceding(s, node, root) ==
  LET slots == O(s, node).slots IN IF node = root THEN Null ELSE IF slots.prev = Null THEN slots.parent ELSE WebLastInclusive(s, slots.prev)

\* Filters a node, whose result is a TLA+ integer.
WebFilterNode(s, this, node) ==
  LET slots == O(s, this).slots
      bit == Val(Node_get_nodeType(s, node)).value.i - 1
      r == WebCallInterface(SetSlots(s, this, [isActive |-> TRUE]), slots.filter, SV("acceptNode"), Undefined, <<node>>)
      n == IF IsAbrupt(r) THEN r ELSE WebConvertInteger(r.s, Val(r), [k |-> "integer", bits |-> 16, signed |-> FALSE, mode |-> "wrap"])
      s1 == SetSlots(n.s, this, [isActive |-> FALSE])
  IN CASE slots.isActive -> WebThrow(s, "InvalidStateError")
       [] (slots.mask \div (2 ^ bit)) % 2 = 0 -> Ok(s, 3)
       [] slots.filter = Null -> Ok(s, 1)
       [] IsAbrupt(n) -> [n EXCEPT !.s = s1]
       [] OTHER -> Ok(s1, Val(n).value.i)
WebTraverser(a) == [root |-> a[1], show |-> a[2], mask |-> NumToInt32(a[2].value), filter |-> a[3], isActive |-> FALSE]

Document_createNodeIterator(s, this, a) ==
  LET made == WebAlloc(s, "NodeIterator", [reference |-> [node |-> a[1], isBefore |-> TRUE], candidate |-> Null] @@ WebTraverser(a))
  IN Ok(SetWebState(made.s, [iterators |-> Append(WebState(made.s).iterators, made.v)]), made.v)
NodeIterator_get_root(s, this) == Ok(s, O(s, this).slots.root)
NodeIterator_get_referenceNode(s, this) == Ok(s, O(s, this).slots.reference.node)
NodeIterator_get_pointerBeforeReferenceNode(s, this) == Ok(s, Bool(O(s, this).slots.reference.isBefore))
NodeIterator_get_whatToShow(s, this) == Ok(s, O(s, this).slots.show)
NodeIterator_get_filter(s, this) == Ok(s, O(s, this).slots.filter)
NodeIterator_detach(s, this, a) == Ok(s, Undefined)
NodeIterator_nextNode(s, this, a) == WebIterate(SetSlots(s, this, [candidate |-> O(s, this).slots.reference]), this, TRUE)
NodeIterator_previousNode(s, this, a) == WebIterate(SetSlots(s, this, [candidate |-> O(s, this).slots.reference]), this, FALSE)
WebIterate(s, this, isNext) ==
  LET slots == O(s, this).slots
      from == slots.candidate
      node == IF from.isBefore = isNext THEN from.node
              ELSE IF isNext THEN WebFollowing(s, from.node, slots.root) ELSE WebPreceding(s, from.node, slots.root)
      r == WebFilterNode(SetSlots(s, this, [candidate |-> [node |-> node, isBefore |-> ~isNext]]), this, node)
  IN IF node = Null THEN Ok(SetSlots(s, this, [candidate |-> Null]), Null)
     ELSE IF IsAbrupt(r) THEN [r EXCEPT !.s = SetSlots(@, this, [candidate |-> Null])]
     ELSE IF Val(r) = 1 THEN Ok(SetSlots(r.s, this, [reference |-> O(r.s, this).slots.candidate, candidate |-> Null]), node)
     ELSE WebIterate(r.s, this, isNext)
WebAdjustPointer(s, pointer, root, removed) ==
  IF ~WebIsInclusiveAncestor(s, removed, pointer.node) \/ WebIsInclusiveAncestor(s, removed, root) THEN pointer ELSE
  LET next == WebAfter(s, removed, root)
  IN IF pointer.isBefore /\ next # Null THEN [node |-> next, isBefore |-> TRUE] ELSE [node |-> WebPreceding(s, removed, root), isBefore |-> FALSE]
WebAdjustIterators(s, iterators, removed) ==
  IF iterators = <<>> THEN s ELSE
  LET slots == O(s, Head(iterators)).slots
      candidate == IF slots.candidate = Null THEN Null ELSE WebAdjustPointer(s, slots.candidate, slots.root, removed)
      moved == [reference |-> WebAdjustPointer(s, slots.reference, slots.root, removed), candidate |-> candidate]
  IN WebAdjustIterators(IF O(s, slots.root).slots.doc # O(s, removed).slots.doc THEN s ELSE SetSlots(s, Head(iterators), moved), Tail(iterators), removed)

Document_createTreeWalker(s, this, a) ==
  LET made == WebAlloc(s, "TreeWalker", [current |-> a[1]] @@ WebTraverser(a)) IN Ok(made.s, made.v)
TreeWalker_get_root(s, this) == Ok(s, O(s, this).slots.root)
TreeWalker_get_whatToShow(s, this) == Ok(s, O(s, this).slots.show)
TreeWalker_get_filter(s, this) == Ok(s, O(s, this).slots.filter)
TreeWalker_get_currentNode(s, this) == Ok(s, O(s, this).slots.current)
TreeWalker_set_currentNode(s, this, v) == Ok(SetSlots(s, this, [current |-> v]), Undefined)
WebWalkTo(s, this, node) == Ok(SetSlots(s, this, [current |-> node]), node)
WebIsWalkRoot(s, this, node) == node = O(s, this).slots.root
TreeWalker_parentNode(s, this, a) == WebWalkUp(s, this, O(s, this).slots.current)
WebWalkUp(s, this, node) ==
  LET parent == O(s, node).slots.parent
      r == WebFilterNode(s, this, parent)
  IN IF WebIsWalkRoot(s, this, node) \/ parent = Null THEN Ok(s, Null)
     ELSE IF IsAbrupt(r) THEN r ELSE IF Val(r) = 1 THEN WebWalkTo(r.s, this, parent) ELSE WebWalkUp(r.s, this, parent)
\* The walks take down and over, the links that lead to a node's first child and next sibling in their direction.
TreeWalker_firstChild(s, this, a) == WebWalkChild(s, this, WebLink(s, O(s, this).slots.current, "first"), "first", "next")
TreeWalker_lastChild(s, this, a) == WebWalkChild(s, this, WebLink(s, O(s, this).slots.current, "last"), "last", "prev")
WebWalkChild(s, this, node, down, over) ==
  IF node = Null THEN Ok(s, Null) ELSE
  LET r == WebFilterNode(s, this, node) IN
  IF IsAbrupt(r) THEN r ELSE IF Val(r) = 1 THEN WebWalkTo(r.s, this, node)
  ELSE LET child == WebLink(r.s, node, down) IN
       IF Val(r) = 3 /\ child # Null THEN WebWalkChild(r.s, this, child, down, over) ELSE WebWalkChildOver(r.s, this, node, down, over)
WebWalkChildOver(s, this, node, down, over) ==
  LET sibling == WebLink(s, node, over)
      parent == WebLink(s, node, "parent")
  IN IF sibling # Null THEN WebWalkChild(s, this, sibling, down, over)
     ELSE IF parent = Null \/ WebIsWalkRoot(s, this, parent) \/ parent = O(s, this).slots.current THEN Ok(s, Null)
     ELSE WebWalkChildOver(s, this, parent, down, over)
TreeWalker_nextSibling(s, this, a) == WebWalkSiblings(s, this, O(s, this).slots.current, "first", "next")
TreeWalker_previousSibling(s, this, a) == WebWalkSiblings(s, this, O(s, this).slots.current, "last", "prev")
WebWalkSiblings(s, this, node, down, over) ==
  IF WebIsWalkRoot(s, this, node) THEN Ok(s, Null) ELSE WebWalkSibling(s, this, node, WebLink(s, node, over), down, over)
WebWalkSibling(s, this, node, sibling, down, over) ==
  LET parent == O(s, node).slots.parent
      target == IF sibling = Null THEN parent ELSE sibling
      r == WebFilterNode(s, this, target)
  IN IF sibling = Null /\ (parent = Null \/ WebIsWalkRoot(s, this, parent)) THEN Ok(s, Null)
     ELSE IF IsAbrupt(r) THEN r
     ELSE IF sibling = Null THEN IF Val(r) = 1 THEN Ok(r.s, Null) ELSE WebWalkSibling(r.s, this, parent, WebLink(r.s, parent, over), down, over)
     ELSE IF Val(r) = 1 THEN WebWalkTo(r.s, this, sibling)
     ELSE LET child == WebLink(r.s, sibling, down)
          IN WebWalkSibling(r.s, this, sibling, IF Val(r) = 2 \/ child = Null THEN WebLink(r.s, sibling, over) ELSE child, down, over)
TreeWalker_previousNode(s, this, a) ==
  LET node == O(s, this).slots.current IN IF WebIsWalkRoot(s, this, node) THEN Ok(s, Null) ELSE WebWalkBack(s, this, node, WebLink(s, node, "prev"))
WebWalkBack(s, this, node, sibling) ==
  LET parent == O(s, node).slots.parent
      r == IF sibling = Null THEN WebFilterNode(s, this, parent) ELSE WebWalkDeep(s, this, sibling)
      reached == IF sibling = Null THEN parent ELSE Val(r)[1]
  IN IF sibling = Null /\ (WebIsWalkRoot(s, this, node) \/ parent = Null) THEN Ok(s, Null)
     ELSE IF IsAbrupt(r) THEN r
     ELSE IF (IF sibling = Null THEN Val(r) ELSE Val(r)[2]) = 1 THEN WebWalkTo(r.s, this, reached)
     ELSE IF sibling = Null /\ WebIsWalkRoot(r.s, this, reached) THEN Ok(r.s, Null)
     ELSE WebWalkBack(r.s, this, reached, WebLink(r.s, reached, "prev"))
\* The last node below one that the filter doesn't reject, with its result.
WebWalkDeep(s, this, node) ==
  LET r == WebFilterNode(s, this, node) IN
  IF IsAbrupt(r) THEN r ELSE
  LET last == WebLink(r.s, node, "last") IN IF Val(r) = 2 \/ last = Null THEN Ok(r.s, <<node, Val(r)>>) ELSE WebWalkDeep(r.s, this, last)
TreeWalker_nextNode(s, this, a) == WebWalkNext(s, this, O(s, this).slots.current, 1)
WebWalkNext(s, this, node, result) ==
  LET first == O(s, node).slots.first
      next == IF result # 2 /\ first # Null THEN first ELSE WebAfter(s, node, O(s, this).slots.root)
      r == WebFilterNode(s, this, next)
  IN IF next = Null THEN Ok(s, Null) ELSE IF IsAbrupt(r) THEN r
     ELSE IF Val(r) = 1 THEN WebWalkTo(r.s, this, next) ELSE WebWalkNext(r.s, this, next, Val(r))

\* The position of a boundary point relative to another in its tree: -1 before, 0 equal, 1 after.
WebPosition(s, x, y) ==
  IF x.node = y.node THEN IF x.offset < y.offset THEN -1 ELSE IF x.offset = y.offset THEN 0 ELSE 1 ELSE
  LET left == WebPathTo(s, x.node, <<>>)
      right == WebPathTo(s, y.node, <<>>)
      i == WebDivergeAt(left, right, 1)
  IN CASE i > Len(left) -> IF WebIndex(s, right[i]) < x.offset THEN 1 ELSE -1
       [] i > Len(right) -> IF WebIndex(s, left[i]) < y.offset THEN -1 ELSE 1
       [] OTHER -> IF WebIndex(s, left[i]) < WebIndex(s, right[i]) THEN -1 ELSE 1
WebDivergeAt(left, right, i) == IF i > Len(left) \/ i > Len(right) \/ left[i] # right[i] THEN i ELSE WebDivergeAt(left, right, i + 1)
WebIsContained(s, node, start, end) ==
  WebPosition(s, WebPoint(node, 0), start) = 1 /\ WebPosition(s, WebPoint(node, WebNodeLength(s, node)), end) = -1
WebCommon(s, node, other) == IF WebIsInclusiveAncestor(s, node, other) THEN node ELSE WebCommon(s, O(s, node).slots.parent, other)

\* Moves the live ranges after a change of the tree, or before a removal.
WebMoveRanges(s, change) == WebMoveEachRange(s, WebState(s).ranges, change)
WebMoveEachRange(s, ranges, change) ==
  IF ranges = <<>> THEN s ELSE
  LET slots == O(s, Head(ranges)).slots
      start == WebMovePoint(s, slots.start, change)
      end == WebMovePoint(s, slots.end, change)
  IN WebMoveEachRange(WebPutRange(s, Head(ranges), start, end).s, Tail(ranges), change)
WebMovePoint(s, point, change) ==
  LET offset == point.offset
      isAt == point.node = change.node
      isAbove == point.node = change.parent
  IN CASE change.kind = "remove" ->
            IF WebIsInclusiveAncestor(s, change.node, point.node) THEN WebPoint(change.parent, change.index)
            ELSE IF isAbove /\ offset > change.index THEN WebPoint(point.node, offset - 1) ELSE point
       [] change.kind = "insert" -> IF isAbove /\ offset > change.index THEN WebPoint(point.node, offset + change.count) ELSE point
       [] change.kind = "data" ->
            IF ~isAt \/ offset <= change.offset THEN point
            ELSE WebPoint(point.node, IF offset <= change.offset + change.count THEN change.offset ELSE offset + change.length - change.count)
       [] change.kind = "split" ->
            IF isAt /\ offset > change.offset THEN WebPoint(change.to, offset - change.offset)
            ELSE IF isAbove /\ offset = change.index + 1 THEN WebPoint(point.node, offset + 1) ELSE point
       [] change.kind = "merge" ->
            IF isAt THEN WebPoint(change.to, change.length + offset)
            ELSE IF isAbove /\ offset = change.index THEN WebPoint(change.to, change.length) ELSE point
\* The steps of ranges and node iterators before a node leaves its parent.
WebBeforeRemove(given, node) ==
  LET s == RegionLeft(given, node)
      s1 == IF WebState(s).ranges = <<>> THEN s
            ELSE WebMoveRanges(s, [kind |-> "remove", node |-> node, parent |-> O(s, node).slots.parent, index |-> WebIndex(s, node)])
  IN IF WebState(s).iterators = <<>> THEN s1 ELSE WebAdjustIterators(s1, WebState(s).iterators, node)
WebRangesInserted(s, parent, child, count) ==
  IF child = Null \/ WebState(s).ranges = <<>> THEN s
  ELSE WebMoveRanges(s, [kind |-> "insert", node |-> Absent, parent |-> parent, index |-> WebIndex(s, child), count |-> count])

\* Splits a Text node, and returns the new state and the new node.
WebSplitText(s, node, offset) ==
  LET slots == O(s, node).slots
      count == Len(slots.data) - offset
      made == WebNewText(s, slots.doc, SubSeq(slots.data, offset + 1, Len(slots.data)))
      s1 == WebInsert(made.s, made.v, slots.parent, slots.next)
      s2 == IF WebState(s1).ranges = <<>> THEN s1
            ELSE WebMoveRanges(s1, [kind |-> "split", node |-> node, offset |-> offset, to |-> made.v, parent |-> slots.parent, index |-> WebIndex(s1, node)])
  IN [s |-> WebReplaceData(IF slots.parent = Null THEN made.s ELSE s2, node, offset, count, <<>>).s, v |-> made.v]
Text_splitText(s, this, a) ==
  IF WebIsPast(s, this, a[1]) THEN WebThrow(s, "IndexSizeError")
  ELSE LET r == WebSplitText(s, this, WebCount(s, this, a[1])) IN Ok(r.s, r.v)
Text_get_wholeText(s, this) ==
  LET first == WebFirstText(s, this) IN Ok(s, Str(WebTextsFrom(s, first, <<>>)))
WebFirstText(s, node) == LET prev == O(s, node).slots.prev IN IF prev # Null /\ WebIs(s, prev, "Text") THEN WebFirstText(s, prev) ELSE node
WebTextsFrom(s, node, acc) ==
  IF node = Null \/ ~WebIs(s, node, "Text") THEN acc ELSE WebTextsFrom(s, O(s, node).slots.next, acc \o O(s, node).slots.data)

AbstractRange_get_startOffset(s, this) == Ok(s, IntV(O(s, this).slots.start.offset))
AbstractRange_get_endOffset(s, this) == Ok(s, IntV(O(s, this).slots.end.offset))
AbstractRange_get_collapsed(s, this) == Ok(s, Bool(O(s, this).slots.start = O(s, this).slots.end))
NodeRange_get_startContainer(s, this) == Ok(s, O(s, this).slots.start.node)
NodeRange_get_endContainer(s, this) == Ok(s, O(s, this).slots.end.node)
WebOffset(v) == IF v.value.k = "int" THEN v.value.i ELSE 2147483647
StaticRange_new(s, this, a) ==
  LET nodes == {a[1]["startContainer"], a[1]["endContainer"]}
      Number(name) == IF a[1][name].value.k = "int" THEN a[1][name].value.i ELSE WebStopWhere("a static range's offset of 2^31 or more")
  IN IF \E node \in nodes : WebIs(s, node, "DocumentType") \/ WebIs(s, node, "Attr") THEN WebThrow(s, "InvalidNodeTypeError")
     ELSE Ok(SetSlots(s, this, [start |-> WebPoint(a[1]["startContainer"], Number("startOffset")),
                                end |-> WebPoint(a[1]["endContainer"], Number("endOffset"))]), this)

WebAddRange(s, range, start, end) ==
  LET s1 == SetSlots(s, range, [start |-> start, end |-> end]) IN SetWebState(s1, [ranges |-> Append(WebState(s1).ranges, range)])
WebNewRange(s, start, end) == LET made == WebAlloc(s, "Range", <<>>) IN Ok(WebAddRange(made.s, made.v, start, end), made.v)
Range_new(s, this, a) == LET start == WebPoint(WebPage(s).document, 0) IN Ok(WebAddRange(s, this, start, start), this)
Document_createRange(s, this, a) == WebNewRange(s, WebPoint(this, 0), WebPoint(this, 0))
Range_cloneRange(s, this, a) == WebNewRange(s, O(s, this).slots.start, O(s, this).slots.end)
Range_detach(s, this, a) == Ok(s, Undefined)
Range_get_commonAncestorContainer(s, this) == LET slots == O(s, this).slots IN Ok(s, WebCommon(s, slots.start.node, slots.end.node))
WebPutRange(s, this, start, end) ==
  LET slots == O(s, this).slots IN
  IF slots.start = start /\ slots.end = end THEN Ok(s, Undefined)
  ELSE LET s1 == SetSlots(s, this, [start |-> start, end |-> end]) IN Ok(IF WebPage(s).selected = this THEN WebNoteSelection(SetWebPage(s1, [composed |-> Null])) ELSE s1, Undefined)
WebRangeRoot(s, this) == WebRoot(s, O(s, this).slots.start.node)
WebSetBoundary(s, this, node, offset, isStart) ==
  LET slots == O(s, this).slots
      point == WebPoint(node, offset)
      other == IF isStart THEN slots.end ELSE slots.start
      isCollapsing == WebRangeRoot(s, this) # WebRoot(s, node) \/ WebPosition(s, point, other) = IF isStart THEN 1 ELSE -1
      far == IF isCollapsing THEN point ELSE other
  IN CASE WebIs(s, node, "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
       [] offset > WebNodeLength(s, node) -> WebThrow(s, "IndexSizeError")
       [] OTHER -> IF isStart THEN WebPutRange(s, this, point, far) ELSE WebPutRange(s, this, far, point)
WebSetBeside(s, this, node, after, isStart) ==
  LET parent == O(s, node).slots.parent
  IN IF parent = Null THEN WebThrow(s, "InvalidNodeTypeError") ELSE WebSetBoundary(s, this, parent, WebIndex(s, node) + after, isStart)
Range_setStart(s, this, a) == WebSetBoundary(s, this, a[1], WebOffset(a[2]), TRUE)
Range_setEnd(s, this, a) == WebSetBoundary(s, this, a[1], WebOffset(a[2]), FALSE)
Range_setStartBefore(s, this, a) == WebSetBeside(s, this, a[1], 0, TRUE)
Range_setStartAfter(s, this, a) == WebSetBeside(s, this, a[1], 1, TRUE)
Range_setEndBefore(s, this, a) == WebSetBeside(s, this, a[1], 0, FALSE)
Range_setEndAfter(s, this, a) == WebSetBeside(s, this, a[1], 1, FALSE)
Range_collapse(s, this, a) ==
  LET slots == O(s, this).slots
      point == IF a[1] = True THEN slots.start ELSE slots.end
  IN WebPutRange(s, this, point, point)
Range_selectNode(s, this, a) ==
  LET parent == O(s, a[1]).slots.parent
      index == WebIndex(s, a[1])
  IN IF parent = Null THEN WebThrow(s, "InvalidNodeTypeError") ELSE WebPutRange(s, this, WebPoint(parent, index), WebPoint(parent, index + 1))
Range_selectNodeContents(s, this, a) ==
  IF WebIs(s, a[1], "DocumentType") THEN WebThrow(s, "InvalidNodeTypeError")
  ELSE WebPutRange(s, this, WebPoint(a[1], 0), WebPoint(a[1], WebNodeLength(s, a[1])))
Range_compareBoundaryPoints(s, this, a) ==
  LET how == a[1].value.i
      mine == O(s, this).slots
      source == O(s, a[2]).slots
  IN CASE how > 3 -> WebThrow(s, "NotSupportedError")
       [] WebRangeRoot(s, this) # WebRangeRoot(s, a[2]) -> WebThrow(s, "WrongDocumentError")
       [] OTHER -> Ok(s, IntV(WebPosition(s, IF how \in {0, 3} THEN mine.start ELSE mine.end, IF how \in {0, 1} THEN source.start ELSE source.end)))
\* Where a point is from a range, as comparePoint gives it, once it is known to be one.
WebWhere(s, this, point) ==
  LET slots == O(s, this).slots IN IF WebPosition(s, point, slots.start) = -1 THEN -1 ELSE IF WebPosition(s, point, slots.end) = 1 THEN 1 ELSE 0
Range_isPointInRange(s, this, a) ==
  CASE WebRoot(s, a[1]) # WebRangeRoot(s, this) -> Ok(s, False)
    [] WebIs(s, a[1], "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
    [] WebOffset(a[2]) > WebNodeLength(s, a[1]) -> WebThrow(s, "IndexSizeError")
    [] OTHER -> Ok(s, Bool(WebWhere(s, this, WebPoint(a[1], WebOffset(a[2]))) = 0))
Range_comparePoint(s, this, a) ==
  CASE WebRoot(s, a[1]) # WebRangeRoot(s, this) -> WebThrow(s, "WrongDocumentError")
    [] WebIs(s, a[1], "DocumentType") -> WebThrow(s, "InvalidNodeTypeError")
    [] WebOffset(a[2]) > WebNodeLength(s, a[1]) -> WebThrow(s, "IndexSizeError")
    [] OTHER -> Ok(s, IntV(WebWhere(s, this, WebPoint(a[1], WebOffset(a[2])))))
Range_intersectsNode(s, this, a) ==
  LET slots == O(s, this).slots
      parent == O(s, a[1]).slots.parent
      index == WebIndex(s, a[1])
  IN Ok(s, Bool(/\ WebRoot(s, a[1]) = WebRangeRoot(s, this)
                /\ \/ parent = Null
                   \/ /\ WebPosition(s, WebPoint(parent, index), slots.end) = -1
                      /\ WebPosition(s, WebPoint(parent, index + 1), slots.start) = 1))
Range_toString(s, this, a) ==
  LET start == O(s, this).slots.start
      end == O(s, this).slots.end
      Part(point, from, to) == IF WebIs(s, point.node, "Text") THEN SubSeq(O(s, point.node).slots.data, from, to) ELSE <<>>
      inner == SelectSeq(WebInclusiveDescendants(s, WebCommon(s, start.node, end.node)), LAMBDA x : WebIs(s, x, "Text") /\ WebIsContained(s, x, start, end))
  IN Ok(s, Str(IF start.node = end.node /\ WebIs(s, start.node, "Text") THEN Part(start, start.offset + 1, end.offset)
               ELSE Part(start, start.offset + 1, WebNodeLength(s, start.node)) \o ConcatMap(inner, LAMBDA x : O(s, x).slots.data) \o Part(end, 1, end.offset)))

\* The point that a range collapses to when its contents leave it.
WebCollapsePoint(s, start, end) ==
  IF WebIsInclusiveAncestor(s, start.node, end.node) THEN start
  ELSE LET reference == WebBelow(s, start.node, end.node) IN WebPoint(O(s, reference).slots.parent, WebIndex(s, reference) + 1)
\* The inclusive ancestor of a node whose parent is an inclusive ancestor of another.
WebBelow(s, node, other) == LET parent == O(s, node).slots.parent IN IF WebIsInclusiveAncestor(s, parent, other) THEN node ELSE WebBelow(s, parent, other)
WebCut(s, node, offset, count) == IF WebIs(s, node, "CharacterData") THEN WebReplaceData(s, node, offset, count, <<>>).s ELSE s
Range_deleteContents(s, this, a) ==
  LET start == O(s, this).slots.start
      end == O(s, this).slots.end
      gone == SelectSeq(WebInclusiveDescendants(s, WebCommon(s, start.node, end.node)), LAMBDA x :
                WebIsContained(s, x, start, end) /\ (O(s, x).slots.parent = Null \/ ~WebIsContained(s, O(s, x).slots.parent, start, end)))
      point == WebCollapsePoint(s, start, end)
      s1 == WebCut(WebPutRange(s, this, point, point).s, start.node, start.offset, WebNodeLength(s, start.node) - start.offset)
  IN CASE start = end -> Ok(s, Undefined)
       [] start.node = end.node /\ WebIs(s, start.node, "CharacterData") -> Ok(WebCut(s, start.node, start.offset, end.offset - start.offset), Undefined)
       [] OTHER -> Ok(WebCut(WebRemoveEach(s1, gone), end.node, 0, end.offset), Undefined)

\* Extracts or clones the contents between two points into a new fragment. The range is Absent for
\* those of a subrange.
Range_extractContents(s, this, a) == WebContents(s, this, O(s, this).slots.start, O(s, this).slots.end, FALSE)
Range_cloneContents(s, this, a) == WebContents(s, this, O(s, this).slots.start, O(s, this).slots.end, TRUE)
WebContents(s, range, start, end, isClone) ==
  LET fragment == WebNewNode(s, "DocumentFragment", O(s, start.node).slots.doc, <<>>)
      common == WebCommon(s, start.node, end.node)
      first == IF WebIsInclusiveAncestor(s, start.node, end.node) THEN Null ELSE WebBelow(s, start.node, end.node)
      last == IF WebIsInclusiveAncestor(s, end.node, start.node) THEN Null ELSE WebBelow(s, end.node, start.node)
      inner == SelectSeq(WebChildren(s, common), LAMBDA x : WebIsContained(s, x, start, end))
      point == WebCollapsePoint(s, start, end)
      s1 == IF isClone \/ range = Absent THEN fragment.s ELSE WebPutRange(fragment.s, range, point, point).s
      s2 == IF first = Null THEN s1 ELSE WebContentsPart(s1, first, start, WebPoint(first, WebNodeLength(s, first)), fragment.v, isClone)
      s3 == IF isClone THEN WebCloneEach(s2, inner, O(s, start.node).slots.doc, fragment.v, Null) ELSE WebAppendNodes(s2, inner, fragment.v)
      s4 == IF last = Null THEN s3 ELSE WebContentsPart(s3, last, WebPoint(last, 0), end, fragment.v, isClone)
  IN CASE start = end -> Ok(fragment.s, fragment.v)
       [] start.node = end.node /\ WebIs(s, start.node, "CharacterData") -> Ok(WebContentsPart(fragment.s, start.node, start, end, fragment.v, isClone), fragment.v)
       [] \E i \in DOMAIN inner : WebIs(s, inner[i], "DocumentType") -> WebThrow(fragment.s, "HierarchyRequestError")
       [] OTHER -> Ok(s4, fragment.v)
WebAppendNodes(s, nodes, parent) == IF nodes = <<>> THEN s ELSE WebAppendNodes(WebInsert(s, Head(nodes), parent, Null), Tail(nodes), parent)
\* Puts the part of a child between two points into a fragment.
WebContentsPart(s, child, start, end, fragment, isClone) ==
  LET copy == WebClone(s, child, O(s, child).slots.doc, FALSE, Null, Null)
      isData == WebIs(s, child, "CharacterData")
      s1 == IF ~isData THEN copy.s ELSE SetSlots(copy.s, copy.v, [data |-> SubSeq(O(s, child).slots.data, start.offset + 1, end.offset)])
      s2 == WebInsert(s1, copy.v, fragment, Null)
      below == WebContents(s2, Absent, start, end, isClone)
  IN IF isData THEN IF isClone THEN s2 ELSE WebCut(s2, child, start.offset, end.offset - start.offset)
     ELSE WebInsert(below.s, Val(below), copy.v, Null)

Range_insertNode(s, this, a) ==
  LET start == O(s, this).slots.start
      node == a[1]
      isText == WebIs(s, start.node, "Text")
      children == WebChildren(s, start.node)
      reference == IF isText THEN start.node ELSE IF start.offset < Len(children) THEN children[start.offset + 1] ELSE Null
      parent == IF reference = Null THEN start.node ELSE O(s, reference).slots.parent
      valid == WebEnsureInsert(s, node, parent, reference, {})
      split == IF isText THEN WebSplitText(s, start.node, start.offset) ELSE [s |-> s, v |-> reference]
      before == IF node = split.v THEN O(split.s, node).slots.next ELSE split.v
      s1 == IF O(split.s, node).slots.parent = Null THEN split.s ELSE WebRemove(split.s, node)
      offset == (IF before = Null THEN WebNodeLength(s1, parent) ELSE WebIndex(s1, before))
                + (IF WebIs(s1, node, "DocumentFragment") THEN WebNodeLength(s1, node) ELSE 1)
      r == WebPreInsert(s1, node, parent, before)
      slots == O(r.s, this).slots
  IN CASE \/ WebIs(s, start.node, "ProcessingInstruction") \/ WebIs(s, start.node, "Comment")
          \/ isText /\ O(s, start.node).slots.parent = Null
          \/ start.node = node -> WebThrow(s, "HierarchyRequestError")
       [] IsAbrupt(valid) -> valid
       [] IsAbrupt(r) -> r
       [] slots.start = slots.end -> WebPutRange(r.s, this, slots.start, WebPoint(parent, offset))
       [] OTHER -> Ok(r.s, Undefined)
Range_surroundContents(s, this, a) ==
  LET start == O(s, this).slots.start
      end == O(s, this).slots.end
      parent == a[1]
      Partial(node, other) == SelectSeq(WebPathTo(s, node, <<>>), LAMBDA x : ~WebIs(s, x, "Text") /\ ~WebIsInclusiveAncestor(s, x, other))
  IN IF Partial(start.node, end.node) # <<>> \/ Partial(end.node, start.node) # <<>> THEN WebThrow(s, "InvalidStateError")
     ELSE IF \E name \in {"Document", "DocumentType", "DocumentFragment"} : WebIs(s, parent, name) THEN WebThrow(s, "InvalidNodeTypeError")
     ELSE LET fragment == Range_extractContents(s, this, <<>>) IN IF IsAbrupt(fragment) THEN fragment
     ELSE LET inserted == Range_insertNode(IF WebLink(fragment.s, parent, "first") = Null THEN fragment.s ELSE WebReplaceAll(fragment.s, Null, parent), this, <<parent>>)
          IN IF IsAbrupt(inserted) THEN inserted
     ELSE LET r == WebPreInsert(inserted.s, Val(fragment), parent, Null) IN IF IsAbrupt(r) THEN r ELSE Range_selectNode(r.s, this, <<parent>>)
