\* CSS Spatial Navigation 1. A box is <<left, top, right, bottom>> in pixels of the viewport, with transforms. A candidate is [node, box], one for each
\* fragment of a focusable element. The user moves by other means, so only navigate() starts a move, and no starting point is set.
RoamUnder(got, node, name) == CssComputed(got.s, got.cx, CssPlainTarget(node), name)
RoamIsContainer(got, node) == IF LayoutTarget(node) \notin DOMAIN got.cx.known THEN FALSE ELSE ViewIsScroller(got, node) \/ RoamUnder(got, node, N("spatial-navigation-contain")) = N("contain")
\* The nearest container above a node, or its document for the viewport.
RoamAbove(got, node) ==
  LET up == WebFlatParent(got.s, node) IN IF up = Null THEN got.doc ELSE IF WebIs(got.s, up, "Document") THEN up ELSE IF RoamIsContainer(got, up) THEN up ELSE RoamAbove(got, up)
RoamBoxes(got, node) == ViewBoxes(got, TimelineFrags(got, node))
RoamInside(got, node) ==
  LET isDoc == node = got.doc
      port == ViewPort(got, IF isDoc THEN Null ELSE node)
      boxes == RoamBoxes(got, node)
      shell == [TimelineFrags(got, node)[1] EXCEPT !.x = port[1], !.y = port[2], !.w = port[3] - port[1], !.h = port[4] - port[2]]
  IN IF isDoc THEN [i \in 1..4 |-> LayoutNum(port[i])] \o <<>> ELSE IF boxes = <<>> THEN ViewBounds(<<>>) ELSE IF ViewIsScroller(got, node) THEN ViewAround(got, shell) ELSE ViewBounds(boxes)
RoamOverlap(one, two, i) == NumSub(MathMin2(one[i + 2], two[i + 2]), MathMax2(one[i], two[i]))
RoamMeets(one, two) == \A i \in 1..2 : NumLess(PosZero, RoamOverlap(one, two, i))
RoamHolds(outer, inner) == \A i \in 1..2 : ~NumLess(inner[i], outer[i]) /\ ~NumLess(outer[i + 2], inner[i + 2])
RoamAreas(got, container, isVisible) ==
  LET inside == RoamInside(got, container)
      IsArea(node) ==
        IF ~WebIs(got.s, node, "Element") THEN FALSE ELSE IF WebFocusArea(got.s, node) # node THEN FALSE
        ELSE LET n == WebParseInteger(WebAttrOr(got.s, node, N("tabindex"), <<>>)) IN IF n = Absent THEN TRUE ELSE ~NumLess(n, PosZero)
      Items(node) == LET boxes == RoamBoxes(got, node) IN [i \in DOMAIN boxes |-> [node |-> node, box |-> boxes[i]]] \o <<>>
      all == ConcatMap(SelectSeq(WebDescendants(got.s, container), IsArea), Items)
  IN IF isVisible THEN SelectSeq(all, LAMBDA one : RoamMeets(one.box, inside) \/ RoamHolds(inside, one.box)) ELSE all
\* The index of the side of a box that a direction goes to: 1 left, 2 up, 3 right, 4 down.
RoamSide(way) == CASE way = N("left") -> 1 [] way = N("up") -> 2 [] way = N("right") -> 3 [] OTHER -> 4
\* Of items as good as each other, the first in the tree, but for one painted over it, and so on.
RoamTop(got, items) ==
  LET first == items[1]
      IsOver(other) ==
        LET x == NumDiv(NumAdd(MathMax2(first.box[1], other.box[1]), MathMin2(first.box[3], other.box[3])), NumFromInt(2))
            y == NumDiv(NumAdd(MathMax2(first.box[2], other.box[2]), MathMin2(first.box[4], other.box[4])), NumFromInt(2))
            hits == SelectSeq(ViewHits(got.s, got.doc, x, y).nodes, LAMBDA node : node \in {first.node, other.node})
        IN IF ~RoamMeets(first.box, other.box) \/ hits = <<>> THEN FALSE ELSE hits[1] = other.node
      over == SelectSeq(Tail(items), IsOver)
  IN IF over = <<>> THEN first.node ELSE RoamTop(got, over)
RoamLeast(items, Cost(_)) ==
  LET costs == [i \in DOMAIN items |-> Cost(items[i])] \o <<>>
      least == WebFold(MathMin2, costs[1], costs)
  IN SelectSeq([i \in DOMAIN items |-> [cost |-> costs[i], item |-> items[i]]] \o <<>>, LAMBDA one : one.cost = least)
RoamDistance(from, to, axis) ==
  LET other == 3 - axis
      Gap(i) == MathMax2(PosZero, NumNeg(RoamOverlap(from, to, i)))
      size == NumSub(from[other + 2], from[other])
      shared == MathMax2(PosZero, RoamOverlap(from, to, other))
      displacement == NumMul(NumAdd(Gap(other), NumDiv(size, NumFromInt(2))), NumFromInt(IF axis = 1 THEN 30 ELSE 2))
      alignment == IF NumIsZero(size) THEN PosZero ELSE NumMul(NumDiv(shared, size), NumFromInt(5))
      overlap == IF RoamMeets(from, to) THEN MathSqrt(NumMul(RoamOverlap(from, to, 1), RoamOverlap(from, to, 2))) ELSE PosZero
  IN NumSub(NumSub(NumAdd(MathSqrt(NumAdd(NumMul(Gap(1), Gap(1)), NumMul(Gap(2), Gap(2)))), displacement), alignment), overlap)
\* The best candidates in a direction from a box with an inside area (§8.4), which are as good as each other. A grid prefers what is in line.
RoamBest(items, way, from, inside, isGrid) ==
  LET side == RoamSide(way)
      isForth == side > 2
      axis == IF isForth THEN side - 2 ELSE side
      back == IF isForth THEN axis ELSE axis + 2
      Past(x, y) == IF isForth THEN NumLess(y, x) ELSE NumLess(x, y)
      insiders == SelectSeq(items, LAMBDA one : RoamHolds(inside, one.box) \/ (RoamMeets(inside, one.box) /\ Past(one.box[back], from[back])))
      close == RoamLeast(insiders, LAMBDA one : NumAbs(NumSub(one.box[back], inside[back])))
      beyond == SelectSeq(items, LAMBDA one : ~RoamMeets(from, one.box) /\ ~Past(from[side], one.box[back]))
      Along(one) == NumAbs(NumSub(one.box[back], from[side]))
      Across(one) == RoamOverlap(from, one.box, 3 - axis)
      aligned == SelectSeq(beyond, LAMBDA one : NumLess(PosZero, Across(one)))
      Bare(list) == [i \in DOMAIN list |-> list[i].item] \o <<>>
      near == CASE ~isGrid -> RoamLeast(beyond, LAMBDA one : RoamDistance(from, one.box, axis))
                [] aligned # <<>> -> RoamLeast(Bare(RoamLeast(aligned, Along)), Across)
                [] OTHER -> RoamLeast(Bare(RoamLeast(beyond, Along)), LAMBDA one : NumNeg(Across(one)))
  IN IF Len(items) < 2 THEN items ELSE IF insiders # <<>> THEN Bare(close) ELSE IF beyond = <<>> THEN <<>> ELSE Bare(near)
RoamFrom(got, node, container, items, way) ==
  LET isDoc == node = got.doc
      box == IF isDoc THEN RoamInside(got, node) ELSE ViewBounds(RoamBoxes(got, node))
      isGrid == IF container = got.doc THEN RoamUnder(got, WebDocumentElement(got.s, got.doc), N("spatial-navigation-function")) = N("grid") ELSE RoamUnder(got, container, N("spatial-navigation-function")) = N("grid")
      best == RoamBest(items, way, box, RoamInside(got, node), isGrid)
  IN IF best = <<>> THEN Null ELSE RoamTop(got, best)
RoamCanScroll(got, node, way) ==
  LET side == RoamSide(way)
      axis == IF side > 2 THEN side - 2 ELSE side
      place == IF node = got.doc THEN [scroll |-> got.scroll, range |-> got.range] ELSE TimelineFrags(got, node)[1]
      holder == IF node = got.doc THEN WebDocumentElement(got.s, got.doc) ELSE node
      isOpen == LET word == LayoutValues(got, holder)[N("overflow-") \o <<119 + axis>>] IN word # N("hidden") /\ (node = got.doc \/ word \notin {N("visible"), N("clip")})
  IN IF node # got.doc /\ ~ViewIsScroller(got, node) THEN FALSE ELSE isOpen /\ (IF side > 2 THEN place.scroll[axis] < place.range[side] ELSE place.scroll[axis] > place.range[side])
RoamScroll(s, node, way) ==
  LET step == 40 * 64 IN CASE way = N("left") -> UserScroll(s, node, 0 - step, 0) [] way = N("right") -> UserScroll(s, node, step, 0) [] way = N("up") -> UserScroll(s, node, 0, 0 - step) [] OTHER -> UserScroll(s, node, 0, step)
\* Tells the page what is about to happen, which it may prevent.
RoamTell(s, target, type, way, related) ==
  IF ~PolicyAllows(s, s.realmId, N("navigation-override")) THEN Ok(s, True)
  ELSE WebFireWith(s, target, "NavigationEvent", type, [bubbles |-> True, cancelable |-> True, view |-> Intrinsic(s, "GlobalObject"), dir |-> Str(way), relatedTarget |-> related])
\* Looks for a target in a container, and then above it, for a page's own element that the move starts from. Where the draft's steps scroll before they
\* look at the candidates, the property spatial-navigation-action says that auto prefers a visible candidate, so that is what counts.
RoamStep(s, target, origin, container, way) ==
  LET got == ViewOf(s, WebPage(s).document)
      holder == IF container = got.doc THEN WebDocumentElement(s, got.doc) ELSE container
      action == RoamUnder(got, holder, N("spatial-navigation-action"))
      items == SelectSeq(RoamAreas(got, container, action # N("focus")), LAMBDA one : one.node # target)
      best == RoamFrom(got, origin, container, items, way)
      told == RoamTell(got.s, target, N("navbeforefocus"), way, best)
      lost == RoamTell(got.s, target, N("navnotarget"), way, holder)
      frame == WebPage(s).container
      above == WebPageOfNode(lost.s, frame)
      Rise(t) == RoamStep(t, frame, frame, RoamAbove(ViewOf(t, WebPage(t).document), frame), way)
  IN IF got.cx = Absent THEN s
     ELSE IF best # Null THEN IF Val(told) = False THEN told.s ELSE HTMLOrSVGOrMathMLElement_focus(told.s, best, <<[focusVisible |-> True]>>).s
     ELSE IF action # N("focus") /\ RoamCanScroll(got, container, way) THEN RoamScroll(got.s, container, way)
     ELSE IF Val(lost) = False THEN lost.s ELSE IF container # got.doc THEN RoamStep(lost.s, target, origin, RoamAbove(got, container), way)
     ELSE IF frame = Null \/ above = 0 THEN lost.s ELSE WebInPage(lost.s, above, LAMBDA t : [s |-> Rise(t)]).s
RoamStart(s, focused, way) ==
  LET doc == WebPage(s).document
      root == WebDocumentElement(s, doc)
      isDoc == focused \in {Null, root}
      target == IF ~isDoc THEN focused ELSE IF WebBody(s, doc) # Null THEN WebBody(s, doc) ELSE root
      got == ViewOf(s, doc)
      isOwn == IF isDoc \/ got.cx = Absent THEN FALSE ELSE ViewIsScroller(got, target)
      isScrolled == IF isOwn THEN RoamUnder(got, target, N("spatial-navigation-action")) = N("scroll") /\ RoamCanScroll(got, target, way) ELSE FALSE
  IN IF root = Null \/ got.cx = Absent THEN s ELSE IF isScrolled THEN RoamScroll(got.s, target, way) ELSE RoamStep(got.s, target, IF isDoc THEN doc ELSE target, IF isDoc THEN doc ELSE IF isOwn THEN target ELSE RoamAbove(got, target), way)
Window_navigate(s, this, a) ==
  LET at == UserFocus(s, WebTopPage(s, s.realmId))
      ran == WebInPage(s, at.id, LAMBDA t : [s |-> RoamStart(t, at.focused, a[1].value)])
  IN Ok(IF WebPage(s).isClosed THEN s ELSE ran.s, Undefined)

Element_getSpatialNavigationContainer(s, this, a) == LET got == ViewOf(s, this) IN Ok(got.s, IF got.cx = Absent THEN O(s, this).slots.doc ELSE RoamAbove(got, this))
RoamNodes(items) == WebUnique([i \in DOMAIN items |-> items[i].node] \o <<>>, 1, <<>>)
Element_focusableAreas(s, this, a) ==
  LET got == ViewOf(s, this)
      mode == WebFieldOr(a[1], "mode", SV("visible"))
  IN CreateArrayFromList(got.s, IF got.cx = Absent THEN <<>> ELSE RoamNodes(RoamAreas(got, this, mode # SV("all"))))
Element_spatialNavigationSearch(s, this, a) ==
  LET got == ViewOf(s, this)
      given == WebFieldOr(a[2], "container", Null)
      candidates == WebFieldOr(a[2], "candidates", Absent)
      container == IF given = Null THEN RoamAbove(got, this) ELSE IF given = got.doc THEN given ELSE IF RoamIsContainer(got, given) THEN given ELSE RoamAbove(got, given)
      Items(node) == LET boxes == RoamBoxes(got, node) IN [i \in DOMAIN boxes |-> [node |-> node, box |-> boxes[i]]] \o <<>>
      items == IF candidates = Absent THEN SelectSeq(RoamAreas(got, container, TRUE), LAMBDA one : one.node # this) ELSE ConcatMap(candidates, Items)
  IN Ok(got.s, IF got.cx = Absent THEN Null ELSE RoamFrom(got, this, container, items, a[1].value))
NavigationEvent_get_dir(s, this) == WebEventGet(s, this, "dir", EmptyStr)
NavigationEvent_get_relatedTarget(s, this) == Ok(s, O(s, this).slots.related)
