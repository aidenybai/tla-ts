\* What the containers of a page painted (Container Timing). A page keeps regions: inputs counts its user's scrolls and inputs, before says
\* where the last frame showed each content, left holds the nodes that have left their places since then, and roots are the records of the containers, as [root, identifier, inputs, rects, best,
\* largest, first, latest], where rects are the painted region without overlaps and best is the largest contentful paint so far.
RegionStart == [inputs |-> 0, before |-> <<>>, left |-> {}, roots |-> <<>>]
RegionInputs == {N("scroll"), N("keydown"), N("mousedown"), N("pointerdown"), N("click")}
RegionInput(s, type) == IF type \in RegionInputs THEN NoteWebPage(s, [regions |-> [WebPage(s).regions EXCEPT !.inputs = @ + 1]]) ELSE s
\* Forgets the containers that a node holds as it leaves its place (§3.6), or the one whose attribute changed (§3.5).
RegionLeft(s, node) ==
  LET kept == RegionKeep(s, node, LAMBDA root : ~WebIsInclusiveAncestor(s, node, root))
      id == WebPageOfNode(s, node)
  IN IF ~WebState(s).isTiming \/ id = 0 THEN s ELSE IF WebPageAt(s, id).regions.before = <<>> THEN s ELSE NoteWebPageAt(kept, id, [regions |-> [WebPageAt(kept, id).regions EXCEPT !.left = @ \cup {node}]])
RegionChanged(s, node) == RegionKeep(s, node, LAMBDA root : root # node)
RegionKeep(s, node, Test(_)) ==
  LET id == WebPageOfNode(s, node)
      regions == WebPageAt(s, id).regions
  IN IF ~WebState(s).isTiming \/ id = 0 THEN s ELSE IF regions.roots = <<>> THEN s ELSE NoteWebPageAt(s, id, [regions |-> [regions EXCEPT !.roots = SelectSeq(@, LAMBDA one : Test(one.root))]])
\* The container that an element's paints count for, or Null (§3.10).
RegionRoot(s, element) ==
  IF element = Null THEN Null ELSE IF O(s, element).slots.ns # WebHtmlNamespace THEN RegionRoot(s, RegionParent(s, element))
  ELSE IF WebHasAttr(s, element, N("containertiming")) THEN element ELSE IF WebHasAttr(s, element, N("containertimingignore")) THEN Null ELSE RegionRoot(s, RegionParent(s, element))
RegionParent(s, element) == LET parent == O(s, element).slots.parent IN IF parent = Null THEN Null ELSE IF WebIs(s, parent, "Element") THEN parent ELSE Null
\* The containers that an element's paints count for, the innermost first.
RegionRoots(s, element) ==
  LET root == RegionRoot(s, element) IN
  IF root = Null THEN <<>> ELSE IF WebHasAttr(s, root, N("containertimingignore")) THEN <<root>> ELSE <<root>> \o RegionRoots(s, RegionParent(s, root))

\* Every content that a frame shows: images, texts and what else is contentful, such as a canvas.
RegionShown(got, pictures, texts) ==
  LET s == got.s
      frags == SelectSeq(got.frags, LAMBDA one : IF ~SightIsBoxed(got, one) THEN FALSE ELSE SightIsFull(got, one.node))
      nodes == WebUnique([i \in DOMAIN frags |-> frags[i].node] \o <<>>, 1, <<>>)
      Of(node) == LET rect == SightShown(got, SelectSeq(frags, LAMBDA one : one.node = node)) IN IF rect = Absent THEN <<>> ELSE <<[element |-> node, paint |-> N("other"), rect |-> rect, sight |-> Absent]>>
      \* The page's canvas paints the background of the root element, or else that of the body.
      IsCanvas(sight) ==
        LET root == WebDocumentElement(s, got.doc) IN
        WebFieldOr(sight, "isGround", FALSE) /\ (sight.element = root \/ (sight.element = WebBody(s, got.doc) /\ SightStyle(got, root, N("background-image")) = N("none") /\ SightIsClear(SightStyle(got, root, N("background-color")))))
  IN ConcatMap(pictures, LAMBDA sight : IF IsCanvas(sight) THEN <<>> ELSE <<[element |-> sight.element, paint |-> sight.key, rect |-> sight.rect, sight |-> sight]>>)
     \o [i \in DOMAIN texts |-> [element |-> texts[i].element, paint |-> N("text "), rect |-> texts[i].rect, sight |-> texts[i]]] \o ConcatMap(nodes, Of)

\* Tells the containers of what a frame painted: the contents that the last frame didn't show in the same place (§3.7 to §3.9).
RegionsRun(s, got, pictures, texts, now) ==
  LET shown == RegionShown(got, pictures, texts)
      regions == WebPage(s).regions
      Place(one) == <<one.element, one.paint>>
      HasLeft(element) == IF regions.left = {} THEN FALSE ELSE \E node \in regions.left : WebIsIncludingAncestor(s, node, element)
      IsSame(rect, other) == \A i \in 1..4 : NumEqual(rect[i], other[i])
      painted == SelectSeq(shown, LAMBDA one : IF Place(one) \notin DOMAIN regions.before THEN TRUE ELSE ~IsSame(regions.before[Place(one)], one.rect) \/ HasLeft(one.element))
      counted == SelectSeq(painted, LAMBDA one : WebRoot(s, one.element) = got.doc)
      Within(roots, one) == WebFold(LAMBDA list, root : RegionPut(s, list, root, one), roots, RegionRoots(s, one.element))
      roots == WebFold(Within, [i \in DOMAIN regions.roots |-> regions.roots[i] @@ RegionFrame] \o <<>>, counted)
      started == NoteWebPage(s, [regions |-> [regions EXCEPT !.before = WebFold(LAMBDA map, one : (Place(one) :> one.rect) @@ map, <<>>, shown), !.left = {}, !.roots = <<>>]])
      told == WebFold(LAMBDA acc, record : RegionTold(acc, got, record, now), [s |-> started, roots |-> <<>>, largest |-> <<>>, entries |-> <<>>], roots)
      kept == NoteWebPage(told.s, [regions |-> [WebPage(told.s).regions EXCEPT !.roots = told.roots]])
      Queue(t, entry) ==
        LET here == PerfHere(t)
            old == entry.old
        IN PerfQueue(IF old = Null THEN here.s ELSE SetSlots(here.s, here.v, [buffer |-> SelectSeq(Slots(here.s, here.v).buffer, LAMBDA v : v # old)]), here.v, entry.v)
  IN WebFold(Queue, kept, told.entries)
\* What a record holds during a frame: the images and texts that may be its largest one, the areas added and the content that added most.
RegionFrame == [fresh |-> <<>>, added |-> <<>>, most |-> PosZero, newest |-> Absent]
RegionPut(s, roots, root, one) ==
  LET inputs == WebPage(s).regions.inputs
      at == {i \in DOMAIN roots : roots[i].root = root}
      made == [root |-> root, identifier |-> WebAttrOr(s, root, N("containertiming"), <<>>), inputs |-> inputs, rects |-> <<>>, best |-> Absent, largest |-> Null, first |-> Null, latest |-> Null] @@ RegionFrame
      known == IF at = {} THEN Append(roots, made) ELSE roots
      i == IF at = {} THEN Len(known) ELSE CHOOSE k \in at : TRUE
      record == known[i]
      whole == <<MathFloor(one.rect[1]), MathFloor(one.rect[2]), MathCeil(one.rect[3]), MathCeil(one.rect[4])>>
      area == ShiftArea(ShiftCut(<<whole>>, record.rects))
      seen == IF RegionIsFirst(s, one) THEN [record EXCEPT !.fresh = Append(@, one.sight)] ELSE record
      grown == [seen EXCEPT !.added = Append(@, whole)]
      led == IF NumLess(record.most, area) THEN [grown EXCEPT !.most = area, !.newest = one @@ [size |-> ViewArea(whole)]] ELSE grown
  IN IF record.inputs # inputs THEN known ELSE [known EXCEPT ![i] = IF NumIsZero(area) THEN seen ELSE led]
\* Whether a frame paints an image or an element's text for the first time.
RegionIsFirst(s, one) ==
  LET sights == WebPage(s).sights IN
  IF one.sight = Absent THEN FALSE ELSE IF "key" \in DOMAIN one.sight THEN <<one.element, one.sight.key>> \notin sights.done ELSE one.element \notin sights.texts
\* Ends a container's frame with an entry if its region grew. Containers with the same largest content share its entry.
RegionTold(acc, got, record, now) ==
  LET best == IF record.fresh = <<>> THEN Absent ELSE SightBest(got, record.best, record.fresh)
      key == <<best.sight.element, IF "key" \in DOMAIN best.sight THEN best.sight.key ELSE N("text ")>>
      isShared == IF best = Absent THEN FALSE ELSE key \in DOMAIN acc.largest
      large == IF best = Absent THEN [s |-> acc.s, v |-> record.largest] ELSE IF isShared THEN [s |-> acc.s, v |-> acc.largest[key]] ELSE SightPaint(acc.s, best, now)
      isGrown == record.added # <<>>
      first == IF ~isGrown \/ record.first # Null THEN [s |-> large.s, v |-> record.first] ELSE PerfEntry(large.s, "PerformancePaintTiming", N("first-contentful-paint"), N("paint"), now, PosZero, <<>>)
      rects == IF isGrown THEN record.rects \o ShiftCut(ShiftJoin(record.added), record.rects) ELSE record.rects
      newest == record.newest
      picture == IF newest.sight = Absent THEN Absent ELSE IF "key" \in DOMAIN newest.sight THEN newest.sight ELSE Absent
      natural == IF picture = Absent THEN [width |-> PosZero, height |-> PosZero] ELSE ImageSizeOf(picture.data, picture.density)
      paint == PerfEntry(first.s, "ContentfulPaint", <<>>, N("contentful-paint"), now, PosZero,
                         [SightTold(first.s, IF picture = Absent THEN [element |-> newest.element] ELSE picture, now) EXCEPT !.url = SightUrl(@)] @@ [size |-> newest.size, width |-> ImageWhole(natural.width), height |-> ImageWhole(natural.height)])
      entry == PerfEntry(paint.s, "PerformanceContainerTiming", <<>>, N("container"), now, PosZero,
                         [identifier |-> record.identifier, root |-> record.root, size |-> ShiftArea(rects), newest |-> paint.v, largest |-> large.v, first |-> first.v])
      kept == [root |-> record.root, identifier |-> record.identifier, inputs |-> record.inputs, rects |-> rects, best |-> IF best = Absent THEN record.best ELSE [size |-> best.size, width |-> best.width, height |-> best.height],
               largest |-> large.v, first |-> first.v, latest |-> IF isGrown THEN entry.v ELSE record.latest]
  IN [s |-> IF isGrown THEN entry.s ELSE first.s, roots |-> Append(acc.roots, kept), largest |-> IF best = Absent THEN acc.largest ELSE (key :> large.v) @@ acc.largest,
      entries |-> IF isGrown THEN Append(acc.entries, [old |-> record.latest, v |-> entry.v]) ELSE acc.entries]

PerformanceContainerTiming_get_identifier(s, this) == Ok(s, Str(PerfMore(s, this).identifier))
PerformanceContainerTiming_get_rootElement(s, this) == SightGiven(s, PerfMore(s, this).root)
PerformanceContainerTiming_get_size(s, this) == Ok(s, Num(PerfMore(s, this).size))
PerformanceContainerTiming_get_largestNewElementPaint(s, this) == Ok(s, PerfMore(s, this).newest)
PerformanceContainerTiming_get_largestContentfulPaint(s, this) == Ok(s, PerfMore(s, this).largest)
PerformanceContainerTiming_get_firstContentfulPaint(s, this) == Ok(s, PerfMore(s, this).first)
ContentfulPaint_get_loadTime(s, this) == LargestContentfulPaint_get_loadTime(s, this)
ContentfulPaint_get_size(s, this) == LargestContentfulPaint_get_size(s, this)
ContentfulPaint_get_naturalWidth(s, this) == PerformanceElementTiming_get_naturalWidth(s, this)
ContentfulPaint_get_naturalHeight(s, this) == PerformanceElementTiming_get_naturalHeight(s, this)
ContentfulPaint_get_id(s, this) == LargestContentfulPaint_get_id(s, this)
ContentfulPaint_get_element(s, this) == LargestContentfulPaint_get_element(s, this)
ContentfulPaint_get_url(s, this) == Ok(s, Str(PerfMore(s, this).url))
Performance_getContainerTiming(s, this, a) ==
  LET doc == WebPageAt(s, WebHomeOf(s, this)).document
      at == SelectSeq(WebPageAt(s, WebHomeOf(s, this)).regions.roots, LAMBDA one : one.root = a[1])
  IN Ok(s, IF O(s, a[1]).slots.doc # doc \/ at = <<>> THEN Null ELSE at[1].latest)
