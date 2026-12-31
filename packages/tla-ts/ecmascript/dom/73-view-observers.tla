\* What a page's rendering tells scripts (HTML §8.1.7.3): new sizes of viewports, media queries, Resize Observer and Intersection Observer.
\* Once a script watches one of these, each task may be followed by a frame, since it may have changed the page.
ViewWatch(s) == WebFrameLater(SetWebState(ViewNote(s), [isWatching |-> TRUE]))
\* The pages that are open, whose viewports can change: those of frames, and those whose window did.
ViewFramePages(s) == SelectSeq([i \in 1..Len(s.realms) |-> i] \o <<>>, LAMBDA id : ViewIsFrame(WebPageAt(s, id)))
ViewIsFrame(page) == IF page.worker # Absent \/ page.isClosed THEN FALSE ELSE page.container # Null \/ page.viewed # Absent
ViewSizeAt(s, id) == LET size == CssViewOf(s, WebPageAt(s, id).document) IN <<size[1], size[2], CreaseCount(size, N("resolution"))>>
\* Notes the size of each viewport that has none yet.
ViewNote(s) == WebFold(LAMBDA acc, id : IF WebPageAt(acc, id).viewed = Absent THEN SetWebPageAt(acc, id, [viewed |-> ViewSizeAt(acc, id)]) ELSE acc, s, ViewFramePages(s))
\* Whether a viewport has got another size since its page heard of one, as a callback of a frame may change it.
ViewIsUntold(s) == \E id \in Range(ViewFramePages(s)) : WebPageAt(s, id).viewed \notin {Absent, ViewSizeAt(s, id)}
\* The resize steps (CSSOM View §13.1) of every page, and then the media queries (§4.2).
ViewResized(s) ==
  LET Resize(acc, id) ==
        LET old == WebPageAt(acc, id).viewed
            size == ViewSizeAt(acc, id)
            noted == SetWebPageAt(acc, id, [viewed |-> size])
            told == WebFire(noted, WebWindowAt(noted, id), N("resize")).s
            visual == WebSlotOr(told, WebPageAt(told, id).document, "visualViewport", Null)
            seen == IF visual = Null THEN told ELSE WebFire(told, visual, N("resize")).s
        IN IF old = size THEN acc ELSE IF old = Absent THEN noted ELSE WebInPage(seen, id, LAMBDA t : [s |-> ImagesReact(t, WebPage(t).document)]).s
      Ask(acc, list) ==
        LET slots == O(acc, list).slots
            now == CssMediaMetIn(slots.queries, CssViewOf(acc, slots.doc))
            fields == [media |-> Str(CssMediaText(slots.queries)), matches |-> Bool(now)]
        IN IF ~WebIsActive(acc, slots.doc) THEN acc ELSE IF now = slots.wasMet THEN acc ELSE WebFireWith(SetSlots(acc, list, [wasMet |-> now]), list, "MediaQueryListEvent", N("change"), fields).s
      sized == WebFold(Resize, s, ViewFramePages(s))
  IN WebFold(Ask, sized, WebState(sized).medias)
\* Calls an observer's callback with its entries.
ViewCall(s, observer, entries) ==
  WebInPage(s, WebHomeOf(s, observer), LAMBDA t :
    LET callback == O(t, observer).slots.callback
        array == CreateArrayFromList(t, entries)
        called == WebLeaveScript(Call(WebEnterCallback(array.s, callback, IF WebIs(t, observer, "ResizeObserver") THEN N("ResizeObserverCallback") ELSE N("IntersectionObserverCallback")), callback, observer, <<Val(array), observer>>))
    IN [s |-> IF called.c.type = "throw" THEN WebReportFor(called.s, callback, called.c.value) ELSE called.s]).s
\* The layouts of some documents, and that of one of them for a node.
ViewsOf(s, docs) == [i \in DOMAIN docs |-> ViewOf(s, docs[i])] \o <<>>
ViewIn(views, s, node) ==
  LET doc == O(s, node).slots.doc
      at == {i \in DOMAIN views : views[i].doc = doc}
      got == views[CHOOSE i \in at : TRUE]
  IN IF at = {} THEN ViewOf(s, node) ELSE [got EXCEPT !.own = IF WebIsConnected(s, node) THEN SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k # "marker") ELSE <<>>]

\* Resize Observer. An observation is [node, box, last], whose last is the size that was told, as <<inline, block>> in units.
WebSlots_ResizeObserverEntry == {"target", "contentRect", "borderBoxSize", "contentBoxSize", "devicePixelContentBoxSize"}
WebSlots_ResizeObserverSize == {"inlineSize", "blockSize"}
ResizeObserver_new(s, this, a) == Ok(SetWebState(SetSlots(s, this, [callback |-> a[1], targets |-> <<>>]), [resizers |-> Append(WebState(s).resizers, this)]), this)
ViewWithout(targets, node) == SelectSeq(targets, LAMBDA one : one.node # node)
ResizeObserver_observe(s, this, a) ==
  LET kept == ViewWithout(O(s, this).slots.targets, a[1]) IN Ok(ViewWatch(SetSlots(s, this, [targets |-> Append(kept, [node |-> a[1], box |-> a[2]["box"].value, last |-> <<-1, -1>>])])), Undefined)
ResizeObserver_unobserve(s, this, a) == Ok(SetSlots(s, this, [targets |-> ViewWithout(O(s, this).slots.targets, a[1])]), Undefined)
ResizeObserver_disconnect(s, this, a) == Ok(SetSlots(s, this, [targets |-> <<>>]), Undefined)
\* The sizes of an element's boxes, as [border, content, pixel, x, y].
ViewSizes(got, node) ==
  LET box == ViewStitched(got, got.own)
      isVertical == LayoutValues(got, node)[N("writing-mode")] # N("horizontal-tb")
      Turned(w, h) == IF isVertical THEN <<h, w>> ELSE <<w, h>>
      Of(units) == ViewUnzoomed(got, node, units)
      left == box.x + box.border[4] + box.padding[4]
      top == box.y + box.border[1] + box.padding[1]
      w == box.w - box.border[2] - box.border[4] - box.padding[2] - box.padding[4]
      h == box.h - box.border[1] - box.border[3] - box.padding[1] - box.padding[3]
      Whole(units) == ((units + 32) \div 64) * 64
      shape == ShapeBoxOf(got, node, ShapeHow)
      side == IF shape = Absent THEN <<0, 0>> ELSE <<LayoutUnits(NumSub(shape[3], shape[1])), LayoutUnits(NumSub(shape[4], shape[2]))>>
  IN IF WebIs(got.s, node, "SVGGraphicsElement") /\ ~ShapeIsOuter(got.s, node) /\ got.cx # Absent THEN [border |-> side, content |-> side, pixel |-> <<Whole(side[1]), Whole(side[2])>>, w |-> side[1], h |-> side[2], x |-> 0, y |-> 0]
     ELSE IF ~ViewIsBlock(got) THEN [border |-> <<0, 0>>, content |-> <<0, 0>>, pixel |-> <<0, 0>>, w |-> 0, h |-> 0, x |-> 0, y |-> 0]
     ELSE [border |-> Turned(Of(box.w), Of(box.h)), content |-> Turned(Of(w), Of(h)), pixel |-> Turned(Whole(left + w) - Whole(left), Whole(top + h) - Whole(top)), w |-> Of(w), h |-> Of(h), x |-> Of(box.padding[4]), y |-> Of(box.padding[1])]
ViewSizeFor(sizes, box) == CASE box = N("border-box") -> sizes.border [] box = N("content-box") -> sizes.content [] OTHER -> sizes.pixel
ViewDepth(s, node) == IF node = Null THEN 0 ELSE 1 + ViewDepth(s, WebFlatParent(s, node))
ViewResizeEntry(s, node, sizes) ==
  LET Size(t, size) == LET made == WebAlloc(t, "ResizeObserverSize", [inlineSize |-> Num(LayoutNum(size[1])), blockSize |-> Num(LayoutNum(size[2]))]) IN WebFrozenArray(made.s, <<made.v>>)
      rect == WebAlloc(s, "DOMRectReadOnly", [x |-> Num(LayoutNum(sizes.x)), y |-> Num(LayoutNum(sizes.y)), width |-> Num(LayoutNum(sizes.w)), height |-> Num(LayoutNum(sizes.h))])
      border == Size(rect.s, sizes.border)
      content == Size(border.s, sizes.content)
      pixel == Size(content.s, sizes.pixel)
  IN WebAlloc(pixel.s, "ResizeObserverEntry", [target |-> node, contentRect |-> rect.v, borderBoxSize |-> Val(border), contentBoxSize |-> Val(content), devicePixelContentBoxSize |-> Val(pixel)])
\* Tells the observers of a page of the new sizes that are deeper than some depth, until none is left.
ViewResizing(s, page, depth) ==
  LET observers == SelectSeq(WebState(s).resizers, LAMBDA one : WebHomeOf(s, one) = page /\ O(s, one).slots.targets # <<>>)
      views == ViewsOf(s, WebUnique(ConcatMap(observers, LAMBDA one : LET targets == O(s, one).slots.targets IN [i \in DOMAIN targets |-> O(s, targets[i].node).slots.doc] \o <<>>), 1, <<>>))
      Look(target) == LET sizes == ViewSizes(ViewIn(views, s, target.node), target.node) IN [node |-> target.node, sizes |-> sizes, size |-> ViewSizeFor(sizes, target.box), last |-> target.last, deep |-> ViewDepth(s, target.node)]
      Gather(one) == LET targets == O(s, one).slots.targets IN [one |-> one, changes |-> SelectSeq([i \in DOMAIN targets |-> Look(targets[i])] \o <<>>, LAMBDA look : look.size # look.last /\ SkipAt(ViewIn(views, s, look.node), look.node) = "none")]
      gathered == [i \in DOMAIN observers |-> Gather(observers[i])] \o <<>>
      isLeft == \E i \in DOMAIN gathered : gathered[i].changes # <<>>
      active == SelectSeq([i \in DOMAIN gathered |-> [gathered[i] EXCEPT !.changes = SelectSeq(@, LAMBDA look : look.deep > depth)]] \o <<>>, LAMBDA one : one.changes # <<>>)
      depths == {look.deep : look \in UNION {Range(active[i].changes) : i \in DOMAIN active}}
      Note(t, gather) == SetSlots(t, gather.one, [targets |-> LET targets == O(t, gather.one).slots.targets IN [i \in DOMAIN targets |->
        LET at == {k \in DOMAIN gather.changes : gather.changes[k].node = targets[i].node} IN IF at = {} THEN targets[i] ELSE [targets[i] EXCEPT !.last = gather.changes[CHOOSE k \in at : TRUE].size]] \o <<>>])
      Tell(t, gather) ==
        LET Add(acc, look) == LET entry == ViewResizeEntry(acc.s, look.node, look.sizes) IN [s |-> entry.s, list |-> Append(acc.list, entry.v)]
            made == WebInPage(t, page, LAMBDA u : WebFold(Add, [s |-> u, list |-> <<>>], gather.changes))
        IN ViewCall(Note(made.s, gather), gather.one, made.list)
      message == SV("ResizeObserver loop completed with undelivered notifications.")
      failed == WebInPage(s, page, LAMBDA t : [s |-> WebReportFields(t, message, [message |-> message])]).s
  IN IF ~isLeft THEN s ELSE IF active = <<>> THEN WebFrameLater(failed) ELSE ViewResizing(StandLook(WebFold(Tell, s, active)), page, CHOOSE deep \in depths : \A other \in depths : deep <= other)

\* Intersection Observer. A target is [node, index, isIn, isSeen, at], whose last four are what was last found and when.
WebSlots_IntersectionObserver == {"root", "delay", "trackVisibility"}
WebSlots_IntersectionObserverEntry == {"time", "rootBounds", "boundingClientRect", "intersectionRect", "isIntersecting", "isVisible", "intersectionRatio", "target"}
\* A margin is four of [n, isPart], whose n is of pixels or of percent. It's Absent for a wrong text.
ViewMargin(units) ==
  LET ts == CssNoSpace(CssTokensOf(units))
      IsFine(token) == token.t = "percentage" \/ (IF token.t = "dimension" THEN WebLower(token.v) \in {N("px"), N("cm"), N("mm"), N("q"), N("in"), N("pt"), N("pc")} ELSE FALSE)
      One(token) == IF token.t = "percentage" THEN [n |-> StrToNum(token.raw), isPart |-> TRUE] ELSE [n |-> NumMul(StrToNum(token.raw), CssAbsolute[WebLower(token.v)][1]), isPart |-> FALSE]
      all == [i \in DOMAIN ts |-> One(ts[i])] \o <<>>
  IN IF Len(ts) > 4 THEN Absent ELSE IF ts = <<>> THEN [i \in 1..4 |-> [n |-> PosZero, isPart |-> FALSE]] \o <<>> ELSE IF \E i \in DOMAIN ts : ~IsFine(ts[i]) THEN Absent
     ELSE CASE Len(all) = 1 -> <<all[1], all[1], all[1], all[1]>> [] Len(all) = 2 -> all \o all [] Len(all) = 3 -> Append(all, all[2]) [] OTHER -> all
ViewMarginText(margin) == Str(SvgJoin([i \in 1..4 |-> CssNumberText(margin[i].n) \o (IF margin[i].isPart THEN N("%") ELSE N("px"))] \o <<>>, N(" ")))
IntersectionObserver_new(s, this, a) ==
  LET options == a[2]
      given == WebFieldOr(options, "threshold", IntV(0))
      list == IF given.type = "sequence" THEN given.items ELSE <<given>>
      Insert(acc, v) == LET k == Cardinality({i \in DOMAIN acc : ~NumLess(v.value, acc[i])}) IN SubSeq(acc, 1, k) \o <<v.value>> \o SubSeq(acc, k + 1, Len(acc))
      thresholds == IF list = <<>> THEN <<PosZero>> ELSE WebFold(Insert, <<>>, list)
      root == ViewMargin(options["rootMargin"].value)
      scroll == ViewMargin(options["scrollMargin"].value)
      isTracking == WebHasOption(options, "trackVisibility") /\ options["trackVisibility"] = True
      delay == WebFieldOr(options, "delay", IntV(0))
      made == SetSlots(s, this, [callback |-> a[1], root |-> WebFieldOr(options, "root", Null), rootMargin |-> root, scrollMargin |-> scroll, thresholds |-> thresholds, targets |-> <<>>, queue |-> <<>>,
                                 trackVisibility |-> Bool(isTracking), delay |-> IF isTracking /\ NumLess(delay.value, NumFromInt(100)) THEN IntV(100) ELSE delay])
  IN IF root = Absent \/ scroll = Absent THEN WebThrow(s, "SyntaxError") ELSE IF \E i \in DOMAIN list : NumLess(list[i].value, PosZero) \/ NumLess(OneNum, list[i].value) THEN ThrowError(s, "RangeError")
     ELSE Ok(SetWebState(made, [intersectors |-> Append(WebState(made).intersectors, this)]), this)
IntersectionObserver_get_rootMargin(s, this) == Ok(s, ViewMarginText(O(s, this).slots.rootMargin))
IntersectionObserver_get_scrollMargin(s, this) == Ok(s, ViewMarginText(O(s, this).slots.scrollMargin))
IntersectionObserver_get_thresholds(s, this) == LET list == O(s, this).slots.thresholds IN WebKeptArray(s, this, "thresholdArray", [i \in DOMAIN list |-> Num(list[i])] \o <<>>)
IntersectionObserver_observe(s, this, a) ==
  LET targets == O(s, this).slots.targets IN
  IF \E i \in DOMAIN targets : targets[i].node = a[1] THEN Ok(s, Undefined)
  ELSE Ok(ViewWatch(SetSlots(s, this, [targets |-> Append(targets, [node |-> a[1], index |-> -1, isIn |-> FALSE, isSeen |-> FALSE, at |-> Absent])])), Undefined)
IntersectionObserver_unobserve(s, this, a) == Ok(SetSlots(s, this, [targets |-> ViewWithout(O(s, this).slots.targets, a[1])]), Undefined)
IntersectionObserver_disconnect(s, this, a) == Ok(SetSlots(s, this, [targets |-> <<>>]), Undefined)
IntersectionObserver_takeRecords(s, this, a) == CreateArrayFromList(SetSlots(s, this, [queue |-> <<>>]), O(s, this).slots.queue)
IntersectionObserverEntry_new(s, this, a) ==
  LET init == a[1]
      Rect(t, given) == WebAlloc(t, "DOMRectReadOnly", GeometryRectOf(given))
      bounding == Rect(s, init["boundingClientRect"])
      crossing == Rect(bounding.s, init["intersectionRect"])
      root == IF init["rootBounds"] = Null THEN [s |-> crossing.s, v |-> Null] ELSE Rect(crossing.s, init["rootBounds"])
  IN Ok(SetSlots(root.s, this, [time |-> init["time"], rootBounds |-> root.v, boundingClientRect |-> bounding.v, intersectionRect |-> crossing.v, isIntersecting |-> init["isIntersecting"],
                                isVisible |-> init["isVisible"], intersectionRatio |-> init["intersectionRatio"], target |-> init["target"]]), this)
\* The documents of the frames that a document is in, from itself up.
ViewDocs(s, doc) ==
  LET container == IF WebIsActive(s, doc) THEN WebPageAt(s, WebPageOf(s, doc)).container ELSE Null IN IF container = Null THEN <<doc>> ELSE <<doc>> \o ViewDocs(s, O(s, container).slots.doc)
ViewRootDoc(s, root, home) == IF root = Null THEN LET docs == ViewDocs(s, WebPageAt(s, home).document) IN docs[Len(docs)] ELSE ViewDocument(s, root)
\* Rectangles are Numbers <<x, y, right, bottom>>. A crossing is [rect, isIn], and those that only touch are in.
ViewGrown(rect, margin) ==
  LET width == NumSub(rect[3], rect[1])
      By(i) == IF margin[i].isPart THEN NumDiv(NumMul(width, margin[i].n), NumFromInt(100)) ELSE margin[i].n
  IN <<NumSub(rect[1], By(4)), NumSub(rect[2], By(1)), NumAdd(rect[3], By(2)), NumAdd(rect[4], By(3))>>
ViewCross(acc, rect) ==
  LET x == MathMax2(acc.rect[1], rect[1])
      y == MathMax2(acc.rect[2], rect[2])
      right == MathMin2(acc.rect[3], rect[3])
      bottom == MathMin2(acc.rect[4], rect[4])
  IN IF ~acc.isIn \/ NumLess(right, x) \/ NumLess(bottom, y) THEN [acc EXCEPT !.isIn = FALSE] ELSE [acc EXCEPT !.rect = <<x, y, right, bottom>>]
ViewMapped(m, rect) == LayoutBounds(m, <<<<rect[1], rect[2]>>, <<rect[3], rect[2]>>, <<rect[3], rect[4]>>, <<rect[1], rect[4]>>>>)
\* Whether a rectangle has no width or height that a pixel could show.
ViewIsThin(rect) == LET least == NumDiv(OneNum, NumFromInt(64)) IN NumLess(NumSub(rect[3], rect[1]), least) \/ NumLess(NumSub(rect[4], rect[2]), least)
ViewNums(x, y, right, bottom) == <<LayoutNum(x), LayoutNum(y), LayoutNum(right), LayoutNum(bottom)>>
\* Crosses with the boxes that hide what is outside of them, up to a root element, if one is given.
ViewClipped(got, acc, clips, root, margin) ==
  LET own == SelectSeq(clips, LAMBDA clip : root = Null \/ root \in Range(Tail(LayoutUps(got.s, clip[1]))))
      Step(crossed, clip) ==
        LET plain == ViewNums(clip[2], clip[3], clip[4], clip[5])
            grown == IF margin # Absent /\ ViewIsScroller(got, clip[1]) THEN ViewGrown(plain, margin) ELSE plain
            turn == LayoutTurnOf(got, got.frags, clip[1], Null)
        IN ViewCross(crossed, IF turn = Absent THEN grown ELSE ViewMapped(turn, grown))
  IN WebFold(Step, acc, own)
\* Crosses with what clip-path leaves of the boxes that hold a node, up to a root element, if one is given.
ViewMasked(got, acc, node, root) ==
  LET holder == ViewHolder(got.s, got, node)
      box == IF LayoutValues(got, holder)[N("clip-path")] = N("none") THEN Absent ELSE RimBounds(got, holder)
      turn == LayoutTurnOf(got, got.frags, holder, Null)
      crossed == IF box = Absent THEN acc ELSE IF ViewIsThin(box) THEN [acc EXCEPT !.isIn = FALSE] ELSE ViewCross(acc, IF turn = Absent THEN box ELSE ViewMapped(turn, box))
  IN IF holder = Null \/ holder = root THEN acc ELSE ViewMasked(got, crossed, holder, root)
\* Goes from a document up to the root's, whose viewport is left to the caller. The matrix m is from the target's viewport to the present one.
ViewClimb(views, s, acc, doc, rootDoc, margin) ==
  LET inner == views[CHOOSE i \in DOMAIN views : views[i].doc = doc]
      container == WebPageAt(s, WebPageOf(s, doc)).container
      port == ViewNums(0, 0, inner.view[1], inner.view[2])
      seen == ViewCross(acc, IF margin = Absent THEN port ELSE ViewGrown(port, margin))
      outer == ViewIn(views, s, container)
      box == outer.own[1]
      move == MatrixMove(LayoutNum(box.x + box.border[4] + box.padding[4]), LayoutNum(box.y + box.border[1] + box.padding[1]), PosZero)
      turn == LayoutTurnOf(outer, outer.frags, container, Null)
      step == IF turn = Absent THEN move ELSE MatrixTimes(turn, move)
      mapped == ViewMapped(step, seen.rect)
      inMargin == IF margin = Absent THEN Absent ELSE IF NavIsNear(s, acc.page, WebPageOf(s, O(s, container).slots.doc)) THEN margin ELSE Absent
      moved == [seen EXCEPT !.rect = mapped, !.m = MatrixTimes(step, @), !.isIn = @ /\ (turn = Absent \/ ViewIsThin(seen.rect) \/ ~ViewIsThin(mapped))]
  IN IF doc = rootDoc THEN acc ELSE IF container = Null THEN [acc EXCEPT !.isIn = FALSE] ELSE IF outer.own = <<>> \/ SkipAt(outer, container) # "none" THEN [acc EXCEPT !.isIn = FALSE]
     ELSE ViewClimb(views, s, ViewMasked(outer, ViewClipped(outer, moved, box.clip, Null, inMargin), container, Null), O(s, container).slots.doc, rootDoc, inMargin)
ViewIsHeldBy(s, got, node, root) == LET holder == ViewHolder(s, got, node) IN IF holder = Null THEN FALSE ELSE holder = root \/ ViewIsHeldBy(s, got, holder, root)
\* What an observer finds of a target: [box, rect, isIn, bounds], whose bounds are Null for a target of another origin. An observer is [root, home, rootMargin, scrollMargin], and
\* a reach is a margin around the target itself. Neither margin counts for a target of another origin.
ViewFound(views, s, observer, node) ==
  LET got == ViewIn(views, s, node)
      root == observer.root
      isBox == root # Null /\ (IF root = Null THEN FALSE ELSE WebIs(s, root, "Element"))
      rootDoc == ViewRootDoc(s, root, observer.home)
      isActive == WebIsActive(s, rootDoc)
      isNear == IF WebIsActive(s, got.doc) /\ isActive THEN NavIsNear(s, WebPageOf(s, got.doc), WebPageOf(s, rootDoc)) ELSE TRUE
      margin == IF isNear THEN observer.scrollMargin ELSE Absent
      above == IF isBox THEN ViewIn(views, s, root) ELSE views[CHOOSE i \in DOMAIN views : views[i].doc = rootDoc]
      frame == above.own[1]
      hides == ViewIsBlock(above) /\ (IF ViewIsBlock(above) THEN LayoutValues(above, root)[N("overflow-x")] # N("visible") /\ root \notin above.spread ELSE FALSE)
      pad == ViewNums(frame.x + frame.border[4], frame.y + frame.border[1], frame.x + frame.w - frame.border[2], frame.y + frame.h - frame.border[3])
      turn == LayoutTurnOf(above, above.frags, root, Null)
      isLaid == IF isBox THEN above.own # <<>> ELSE isActive
      plain == IF ~isLaid THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE IF ~isBox THEN ViewNums(0, 0, above.view[1], above.view[2]) ELSE IF ~hides THEN ViewBounds(ViewBoxes(above, above.own)) ELSE IF turn = Absent THEN pad ELSE ViewMapped(turn, pad)
      scrolls == ~isBox \/ hides
      bounds == IF ~isNear \/ ~isLaid THEN plain ELSE ViewGrown(IF scrolls THEN ViewGrown(plain, observer.scrollMargin) ELSE plain, observer.rootMargin)
      none == <<PosZero, PosZero, PosZero, PosZero>>
      box == IF got.own = <<>> THEN none ELSE ViewBounds(ViewBoxes(got, got.own))
      isAbove == IF isBox THEN isLaid /\ (IF got.doc = rootDoc /\ isLaid /\ got.own # <<>> THEN ViewIsHeldBy(got.s, got, node, root) ELSE FALSE) ELSE isLaid /\ rootDoc \in Range(ViewDocs(s, got.doc)) /\ (root = Null \/ got.doc = rootDoc)
      start == [rect |-> IF "reach" \in DOMAIN observer /\ isNear THEN ViewGrown(box, observer.reach) ELSE box, isIn |-> TRUE, m |-> MatrixIdentity, page |-> WebPageOf(s, got.doc)]
      clipped == ViewMasked(got, ViewClipped(got, start, got.own[1].clip, IF isBox THEN root ELSE Null, margin), node, IF isBox THEN root ELSE Null)
      climbed == IF isBox THEN clipped ELSE ViewClimb(views, s, clipped, got.doc, rootDoc, margin)
      crossed == ViewCross(climbed, bounds)
      back == IF got.doc = rootDoc THEN crossed.rect ELSE ViewMapped(MatrixInverse(crossed.m), crossed.rect)
      isIn == got.own # <<>> /\ isAbove /\ (IF got.own # <<>> /\ isAbove THEN crossed.isIn /\ SkipAt(got, node) = "none" ELSE FALSE)
      told == IF isNear THEN bounds ELSE Null
      isAsked == got.own # <<>> /\ (isBox => got.doc = rootDoc)
  IN IF ~isAsked THEN [box |-> none, rect |-> none, isIn |-> FALSE, bounds |-> IF told = Null THEN Null ELSE none] ELSE [box |-> box, rect |-> IF isIn THEN back ELSE none, isIn |-> isIn, bounds |-> told]
\* Whether nothing hides, moves or filters a target (Intersection Observer §3.2.7).
ViewIsClear(views, s, node, found) ==
  LET got == ViewIn(views, s, node)
      ups == LayoutUps(s, node)
      turn == LayoutTurnOf(got, got.frags, node, Null)
      isFlat == turn = Absent \/ (IF turn = Absent THEN TRUE ELSE turn.is2D /\ NumIsZero(turn.m[2]) /\ NumIsZero(turn.m[5]) /\ turn.m[1] = turn.m[6] /\ ~NumLess(turn.m[1], OneNum))
      IsPlain(up) == LET v == LayoutValues(got, up) IN MatrixFactor(CssTokensOf(v[N("opacity")])[1]) = OneNum /\ v[N("filter")] = N("none")
      own == ViewKey(got.s, got, node).own
      Covers(one) ==
        LET around == ViewAround(got, one)
            other == ViewTaker(got.s, one)
        IN node \notin Range(LayoutUps(got.s, one.node)) /\ NumLess(around[1], found.box[3]) /\ NumLess(found.box[1], around[3]) /\ NumLess(around[2], found.box[4]) /\ NumLess(found.box[2], around[4])
           /\ (\A up \in Range(LayoutUps(got.s, one.node)) : ~NumIsZero(MatrixFactor(CssTokensOf(LayoutValues(got, up)[N("opacity")])[1])))
           /\ LayoutValues(got, other)[N("visibility")] = N("visible") /\ other \notin Range(ups) /\ (LexLess(own, ViewKey(got.s, got, other).own) \/ (own = ViewKey(got.s, got, other).own /\ got.cx.known[LayoutTarget(other)].order > got.cx.known[LayoutTarget(node)].order))
  IN IF ~found.isIn THEN FALSE ELSE isFlat /\ (\A i \in DOMAIN ups : IsPlain(ups[i])) /\ ~\E i \in DOMAIN got.frags : Covers(got.frags[i])
ViewArea(rect) == NumMul(NumSub(rect[3], rect[1]), NumSub(rect[4], rect[2]))
ViewCrossEntry(s, observer, target, found, ratio, isIn, isSeen) ==
  LET Rect(t, rect) == WebAlloc(t, "DOMRectReadOnly", [x |-> Num(rect[1]), y |-> Num(rect[2]), width |-> Num(NumSub(rect[3], rect[1])), height |-> Num(NumSub(rect[4], rect[2]))])
      bounding == Rect(s, found.box)
      crossing == Rect(bounding.s, found.rect)
      root == IF found.bounds = Null THEN [s |-> crossing.s, v |-> Null] ELSE Rect(crossing.s, found.bounds)
      made == WebAlloc(root.s, "IntersectionObserverEntry", [time |-> Num(WebNowNumber(root.s)), rootBounds |-> root.v, boundingClientRect |-> bounding.v, intersectionRect |-> crossing.v, isIntersecting |-> Bool(isIn),
                                                             isVisible |-> Bool(isSeen), intersectionRatio |-> Num(ratio), target |-> target.node])
  IN SetSlots(made.s, observer, [queue |-> Append(O(made.s, observer).slots.queue, made.v)])
ViewObserverOf(s, one) == LET slots == O(s, one).slots IN [root |-> slots.root, home |-> WebHomeOf(s, one), rootMargin |-> slots.rootMargin, scrollMargin |-> slots.scrollMargin]
\* Updates the intersections of every observer (§3.2.8), and then what loads lazily.
ViewIntersecting(s) ==
  LET observers == SelectSeq(WebState(s).intersectors, LAMBDA one : O(s, one).slots.targets # <<>>)
      lazies == SelectSeq(WebState(s).lazies, LAMBDA node : WebIsConnected(s, node) /\ WebIsActive(s, O(s, node).slots.doc))
      Docs(one) == LET targets == O(s, one).slots.targets IN <<ViewRootDoc(s, O(s, one).slots.root, WebHomeOf(s, one))>> \o ConcatMap(targets, LAMBDA target : ViewDocs(s, O(s, target.node).slots.doc))
      views == ViewsOf(s, WebUnique(ConcatMap(observers, Docs) \o ConcatMap(lazies, LAMBDA node : ViewDocs(s, O(s, node).slots.doc)), 1, <<>>))
      now == WebState(s).time
      Update(acc, one) ==
        LET slots == O(acc, one).slots
            observer == ViewObserverOf(acc, one)
            delay == NumToInt(slots.delay.value)
            Look(t, i) ==
              LET target == slots.targets[i]
                  found == ViewFound(views, s, observer, target.node)
                  area == ViewArea(found.box)
                  ratio == IF ~NumIsZero(area) THEN MathMin2(OneNum, NumDiv(ViewArea(found.rect), area)) ELSE IF found.isIn THEN OneNum ELSE PosZero
                  index == IF found.isIn THEN Cardinality({k \in DOMAIN slots.thresholds : ~NumLess(ratio, slots.thresholds[k])}) ELSE 0
                  isIn == index > 0
                  isSeen == slots.trackVisibility = True /\ isIn /\ (IF slots.trackVisibility = True /\ isIn THEN ViewIsClear(views, s, target.node, found) ELSE FALSE)
                  isEarly == target.at # Absent /\ delay > 0 /\ (IF target.at = Absent THEN FALSE ELSE now - target.at < delay)
                  noted == SetSlots(t, one, [targets |-> [O(t, one).slots.targets EXCEPT ![i] = [node |-> target.node, index |-> index, isIn |-> isIn, isSeen |-> isSeen, at |-> now]]])
                  told == WebInPage(noted, observer.home, LAMBDA u : [s |-> ViewCrossEntry(u, one, target, found, ratio, isIn, isSeen)]).s
              IN IF slots.root = Null /\ ~WebIsActive(t, O(t, target.node).slots.doc) THEN t ELSE IF isEarly THEN WebAddTimer(t, NumFromInt(target.at + delay - now), [kind |-> "wake"]).s
                 ELSE IF index = target.index /\ isIn = target.isIn /\ isSeen = target.isSeen THEN noted ELSE ViewCrossLater(told, ViewRootDoc(s, slots.root, observer.home))
        IN WebFold(Look, acc, [i \in DOMAIN slots.targets |-> i] \o <<>>)
      updated == WebFold(Update, SetWebState(s, [lazies |-> lazies]), observers)
      Load(acc, node) ==
        LET found == ViewFound(views, s, [root |-> Null, home |-> WebPageOfNode(s, node), rootMargin |-> ViewMargin(<<>>), scrollMargin |-> ViewMargin(N("1250px"))], node)
            left == SetWebState(acc, [lazies |-> SelectSeq(WebState(acc).lazies, LAMBDA one : one # node)])
        IN IF found.isIn THEN WebInPage(left, WebPageOfNode(s, node), LAMBDA t : [s |-> WebAddTimer(t, PosZero, [kind |-> "lazy", element |-> node]).s]).s ELSE acc
  IN IF observers = <<>> /\ lazies = <<>> THEN s ELSE WebFold(Load, updated, lazies)
ViewCrossLater(s, doc) ==
  IF WebSlotOr(s, doc, "isCrossing", FALSE) THEN s ELSE WebInPage(SetSlots(s, doc, [isCrossing |-> TRUE]), WebPageOf(s, doc), LAMBDA t : [s |-> WebAddTimer(t, PosZero, [kind |-> "crossed", doc |-> doc]).s]).s
\* Tells the observers whose root is in a document (§3.2.4).
ViewCrossed(s, doc) ==
  LET Tell(t, one) ==
        LET slots == O(t, one).slots IN
        IF slots.queue = <<>> THEN t ELSE IF ViewRootDoc(t, slots.root, WebHomeOf(t, one)) # doc THEN t ELSE ViewCall(SetSlots(t, one, [queue |-> <<>>]), one, slots.queue)
  IN WebFold(Tell, SetSlots(s, doc, [isCrossing |-> FALSE]), WebState(s).intersectors)
\* An image or a frame that loads once it's near its viewport (HTML §2.5.7).
ViewLazy(s, element) == IF element \in Range(WebState(s).lazies) THEN s ELSE ViewWatch(SetWebState(s, [lazies |-> Append(WebState(s).lazies, element)]))
ViewLoad(s, element) == IF ImageIs(s, element) THEN ImageResume(s, element) ELSE IF MediaIs(s, element) THEN MediaSeen(s, element) ELSE WebFrameResume(s, element)
ViewObserved(s) ==
  LET pages == WebUnique(ConcatMap(WebState(s).resizers, LAMBDA one : IF O(s, one).slots.targets = <<>> THEN <<>> ELSE <<WebHomeOf(s, one)>>), 1, <<>>) IN ViewIntersecting(WebFold(LAMBDA t, page : ViewResizing(t, page, 0), s, pages))
