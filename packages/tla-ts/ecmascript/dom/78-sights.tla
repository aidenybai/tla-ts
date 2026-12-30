\* What a page shows and when (Paint Timing, Largest Contentful Paint and Element Timing). A page keeps sights:
\* told is the names of the reported paints, done the images that were painted as <<element, key>>, texts the elements whose text was,
\* largest the largest candidate as [size, width, height], and isOver says that the user scrolled or acted, which ends the search for it.
SightStart == [told |-> {}, done |-> {}, texts |-> {}, largest |-> Absent, isOver |-> FALSE]
\* Frames are timed from the start of a page whose files name these interfaces, else once a script does.
WebIsTimed == FALSE
SightNoticed(s, units) == IF WebState(s).isTiming THEN s ELSE IF FetchFind(units, N("PerformanceObserver"), 1) = 0 /\ FetchFind(units, N("getEntries"), 1) = 0 THEN s ELSE SightsTimed(s)
SightsTimed(s) == IF WebState(s).isTiming THEN s ELSE WebFrameLater(SetWebState(s, [isTiming |-> TRUE]))
SightsOver(s) == NoteWebPage(s, [sights |-> [WebPage(s).sights EXCEPT !.isOver = TRUE]])
SightsRun(s, styled) ==
  LET Run(t, id) ==
        LET page == WebPageAt(t, id) IN
        IF page.isClosed \/ page.worker # Absent \/ page.document = Null THEN t ELSE IF DeviceIsHidden(t, id) THEN WebInPage(t, id, LAMBDA u : [s |-> DeedsUnseen(u)]).s
        ELSE IF SightIsBlocked(t, page.document) THEN t ELSE WebInPage(t, id, LAMBDA u : [s |-> LoafShown(DeedsShown(SightPage(u), WebNowNumber(u)), styled)]).s
  IN WebFold(Run, s, [i \in 1..Len(s.realms) |-> i] \o <<>>)
\* A document renders nothing until its body is there and the sheets of its head are.
SightIsBlocked(s, doc) ==
  LET IsWaiting(task) == task.kind = "sheet" /\ (IF task.kind = "sheet" THEN O(s, task.element).slots.doc = doc /\ WebFlag(s, task.element, "isBlocking") ELSE FALSE)
      tasks == WebState(s).tasks
  IN (O(s, doc).slots.contentType = N("text/html") /\ WebBody(s, doc) = Null) \/ \E i \in DOMAIN tasks : IsWaiting(tasks[i].task)

\* Marks what a document's frame painted (Paint Timing §4.2.4), unless nothing changed since the last one.
SightPage(s) ==
  LET doc == WebPage(s).document
      got == ViewOf(s, doc)
      isSame == IF doc \in DOMAIN WebState(s).layouts THEN "isMarked" \in DOMAIN WebState(s).layouts[doc] ELSE FALSE
      allPictures == SightPictures(got)
      allTexts == SightTexts(got)
      pictures == SelectSeq(allPictures, LAMBDA sight : <<sight.element, sight.key>> \notin WebPage(s).sights.done)
      texts == SelectSeq(allTexts, LAMBDA text : text.element \notin WebPage(s).sights.texts)
      isContentful == pictures # <<>> \/ SightHasText(got) \/ SightIsContentful(got)
      isPainted == isContentful \/ SightIsPainted(got)
      now == WebNowNumber(s)
      Tell(t, name) ==
        LET here == PerfHere(NoteWebPage(t, [sights |-> [WebPage(t).sights EXCEPT !.told = @ \cup {name}]]))
            entry == PerfEntry(here.s, "PerformancePaintTiming", name, N("paint"), now, PosZero, <<>>)
        IN IF name \in WebPage(t).sights.told THEN t ELSE PerfQueue(entry.s, here.v, entry.v)
      started == IF {N("first-paint"), N("first-contentful-paint")} \subseteq WebPage(s).sights.told \/ ~isPainted THEN got.s
                 ELSE IF isContentful THEN Tell(Tell(got.s, N("first-paint")), N("first-contentful-paint")) ELSE Tell(got.s, N("first-paint"))
      timed == WebFold(LAMBDA t, sight : SightElement(t, sight, now), RegionsRun(TrailsRun(SightLargest(started, got, pictures, texts, now), got, allPictures, allTexts, now), got, allPictures, allTexts, now), pictures \o texts)
      sights == WebPage(timed).sights
      noted == NoteWebPage(timed, [sights |-> [sights EXCEPT !.done = @ \cup {<<pictures[i].element, pictures[i].key>> : i \in DOMAIN pictures}, !.texts = @ \cup {texts[i].element : i \in DOMAIN texts}]])
      settled == ShiftsRun(noted, got, now)
      layouts == WebState(settled).layouts
  IN IF isSame THEN s ELSE IF got.cx = Absent THEN got.s
     ELSE IF doc \in DOMAIN layouts THEN SetWebState(settled, [layouts |-> (doc :> ([isMarked |-> TRUE] @@ layouts[doc])) @@ layouts]) ELSE settled

SightStyle(got, node, name) == CssComputed(got.s, got.cx, LayoutTarget(node), name)
\* The element or pseudo-element whose styles a fragment has.
SightHolder(got, one) == IF one.node.type = "pseudo" /\ LayoutTarget(one.node) \in DOMAIN got.cx.known THEN one.node ELSE ViewTaker(got.s, one)
SightIsOpaque(got, node) == \A up \in Range(LayoutUps(got.s, node)) : ~NumIsZero(MatrixFactor(CssTokensOf(LayoutValues(got, up)[N("opacity")])[1]))
SightIsShown(got, node) == LayoutValues(got, node)[N("visibility")] = N("visible") /\ SightIsOpaque(got, node)
SightIsClear(color) ==
  LET size == Len(color) IN color = N("transparent") \/ (size > 5 /\ (IF size > 5 THEN SubSeq(color, size - 2, size) = N(" 0)") /\ (FetchStarts(color, N("rgba(")) \/ color[size - 3] = 47) ELSE FALSE))
SightView(got) == ViewNums(0, 0, got.view[1], got.view[2])
\* What the viewport shows of a rectangle, or Absent if that is nothing.
SightMet(rect, other) == LET met == ViewCross([rect |-> rect, isIn |-> TRUE], other) IN IF ~met.isIn THEN Absent ELSE IF ViewIsThin(met.rect) THEN Absent ELSE met.rect
SightShown(got, frags) ==
  LET met == ViewClipped(got, [rect |-> ViewBounds(ViewBoxes(got, frags)), isIn |-> TRUE], frags[1].clip, Null, Absent) IN IF met.isIn THEN SightMet(met.rect, SightView(got)) ELSE Absent

\* The images that a frame shows, as [element, key, url, at, data, density, size, rect, place, turn], where size is that of its
\* bytes and place is that of the whole
\* image before the transforms.
SightPictures(got) ==
  LET frags == SelectSeq(got.frags, LAMBDA one : one.node # Null /\ one.k \in {"box", "inline"})
      nodes == WebUnique(ConcatMap(frags, LAMBDA one : IF SightMay(got, one.node) THEN <<one.node>> ELSE <<>>), 1, <<>>)
      Of(node) ==
        LET element == IF node.type = "pseudo" THEN node.of ELSE node
            box == ViewPlain(SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k # "marker"))
            sights == SightOwn(got, node, box) \o SightGrounds(got, node, box)
            rect == SightShown(got, SelectSeq(got.frags, LAMBDA one : one.node = node /\ one.k # "marker"))
        IN IF sights = <<>> \/ rect = Absent THEN <<>> ELSE IF ~SightIsShown(got, node) THEN <<>>
           ELSE [i \in DOMAIN sights |-> [element |-> element, rect |-> rect, turn |-> LayoutTurnOf(got, got.frags, node, Null)] @@ sights[i]] \o <<>>
  IN ConcatMap(nodes, Of)
SightMay(got, node) ==
  LET matches == CssKnown(got.cx, LayoutTarget(node)).matches IN
  \/ (IF node.type = "pseudo" THEN FALSE ELSE "image" \in DOMAIN O(got.s, node).slots \/ MediaIs(got.s, node))
  \/ (WebState(got.s).hasDrawings /\ \E i \in DOMAIN matches : DrawnIsNamed(matches[i].block))
SightInner(box, isPadded) ==
  LET isBox == box.k = "box"
      Side(i) == IF ~isBox THEN 0 ELSE box.border[i] + (IF isPadded THEN box.padding[i] ELSE 0)
  IN <<box.x + Side(4), box.y + Side(1), box.w - Side(4) - Side(2), box.h - Side(1) - Side(3)>>
\* The image that an element is, or its poster.
SightOwn(got, node, box) ==
  LET s == got.s
      slots == O(s, node).slots
      request == ImageOf(s, node).current
      media == MediaOf(s, node)
      area == SightInner(box, TRUE)
      Words(name) == CssNoSpace(CssTokensOf(SightStyle(got, node, name)))
      Made(key, url, at, data, density, bytes) ==
        LET natural == ImageSizeOf(data, density)
            fit == IF WebIs(s, node, "SVGElement") THEN N("contain") ELSE SightStyle(got, node, N("object-fit"))
            sides == SightFit(fit, natural, <<LayoutNum(area[3]), LayoutNum(area[4])>>)
        IN <<[key |-> key, url |-> url, at |-> at, data |-> data, density |-> density, size |-> bytes, place |-> SightPlace(area, sides, Words(N("object-position")))]>>
  IN IF node.type = "pseudo" THEN <<>>
     ELSE IF "image" \in DOMAIN slots THEN IF request.state = "complete" /\ request.data # Absent THEN Made(<<request.id>>, request.url, request.at, request.data, request.density, Len(request.data.bytes)) ELSE <<>>
     ELSE IF WebSlotOr(s, node, "poster", Absent) # Absent
     THEN IF media.hasPoster \/ media.ready < 2 THEN Made(N("poster ") \o slots.poster.url, slots.poster.url, slots.poster.at, slots.poster, OneNum, Len(slots.poster.bytes)) ELSE <<>>
     ELSE IF media.ready < 2 THEN <<>> ELSE IF media.file.width = 0 \/ media.source = <<>> THEN <<>>
     ELSE Made(N("video ") \o media.source, media.source, Absent, [width |-> NumFromInt(media.file.width), height |-> NumFromInt(media.file.height), ratio |-> PosZero], OneNum, media.file.size)
\* The size that an image gets in an area (CSS Images 3 §4.5).
SightFit(fit, natural, sides) ==
  LET x == NumDivide(sides[1], natural.width)
      y == NumDivide(sides[2], natural.height)
      Scaled(n) == <<NumMul(natural.width, n), NumMul(natural.height, n)>>
      least == MathMin2(x, y)
  IN IF NumIsZero(natural.width) \/ NumIsZero(natural.height) THEN <<PosZero, PosZero>>
     ELSE CASE fit = N("contain") -> Scaled(least) [] fit = N("cover") -> Scaled(MathMax2(x, y)) [] fit = N("none") -> Scaled(OneNum) [] fit = N("scale-down") -> Scaled(MathMin2(least, OneNum)) [] OTHER -> sides
\* The place of an image with a size in an area of units, by a position's words for each axis.
SightPlace(area, sides, words) ==
  LET Offset(i) ==
        LET free == NumSub(LayoutNum(area[i + 2]), sides[i])
            token == words[LayoutMin(i, Len(words))]
        IN IF token.t = "percentage" THEN NumDivide(NumMul(free, StrToNum(token.raw)), NumFromInt(100)) ELSE LayoutNum(LayoutOr(LayoutLength(N("left"), CssRawText(<<token>>), LayoutUnits(free)), 0))
      x == NumAdd(LayoutNum(area[1]), Offset(1))
      y == NumAdd(LayoutNum(area[2]), Offset(2))
  IN <<x, y, NumAdd(x, sides[1]), NumAdd(y, sides[2])>>
\* The background images of a box, each as large as one tile.
SightGrounds(got, node, box) ==
  LET pictures == WebPage(got.s).pictures
      Layers(name) == LET layers == CssCommas(CssTokensOf(SightStyle(got, node, name))) IN [i \in DOMAIN layers |-> CssNoSpace(layers[i])] \o <<>>
      images == Layers(N("background-image"))
      Layer(name, i) == LET layers == Layers(name) IN layers[((i - 1) % Len(layers)) + 1]
      Of(i) ==
        LET parts == DrawnIn(images[i])
            url == WebParseUrl(parts[1].url, WebBaseUrl(got.s, got.doc))
            text == WebWriteUrl(url.url)
            picture == pictures[text]
            data == ImageData(got.s, ImageParted(picture.r), text)
            area == SightInner(box, Layer(N("background-origin"), i)[1].v = N("content-box"))
            sides == SightTile(Layer(N("background-size"), i), ImageSizeOf(data, OneNum), <<LayoutNum(area[3]), LayoutNum(area[4])>>)
        IN IF parts = <<>> \/ pictures = <<>> THEN <<>> ELSE IF ~url.ok THEN <<>> ELSE IF text \notin DOMAIN pictures THEN <<>> ELSE IF data = Absent THEN <<>> ELSE IF NumIsZero(sides[1]) \/ NumIsZero(sides[2]) THEN <<>>
           ELSE <<[isGround |-> node.type # "pseudo", key |-> text, url |-> text, at |-> picture.at, data |-> data, density |-> OneNum, size |-> Len(data.bytes), place |-> SightPlace(area, sides, Layer(N("background-position-x"), i) \o Layer(N("background-position-y"), i))]>>
  IN IF box.k \notin {"box", "inline"} THEN <<>> ELSE ConcatMap([i \in DOMAIN images |-> i], Of)
SightTile(size, natural, sides) ==
  LET Side(i) ==
        LET token == size[i] IN
        CASE i > Len(size) -> Absent [] token.t = "ident" -> Absent [] token.t = "percentage" -> NumDivide(NumMul(sides[i], StrToNum(token.raw)), NumFromInt(100))
          [] OTHER -> LayoutNum(LayoutOr(LayoutLength(N("left"), CssRawText(<<token>>), LayoutUnits(sides[i])), 0))
      w == Side(1)
      h == Side(2)
      isWord == size[1].t = "ident" /\ (IF size[1].t = "ident" THEN size[1].v \in {N("cover"), N("contain")} ELSE FALSE)
  IN CASE isWord -> SightFit(size[1].v, natural, sides)
       [] w = Absent /\ h = Absent -> <<natural.width, natural.height>>
       [] w = Absent -> <<NumDivide(NumMul(natural.width, h), natural.height), h>>
       [] h = Absent -> <<w, NumDivide(NumMul(natural.height, w), natural.width)>>
       [] OTHER -> <<w, h>>

\* The elements whose text a frame shows, as [element, nodes, rect, isClear], by the block that holds the text.
SightTexts(got) ==
  LET Add(acc, one) ==
        LET block == SightBlock(got, SightHolder(got, one))
            at == {i \in DOMAIN acc : acc[i].element = block}
        IN IF block = Null THEN acc
           ELSE IF at = {} THEN Append(acc, [element |-> block, frags |-> <<one>>]) ELSE LET i == CHOOSE i \in at : TRUE IN [acc EXCEPT ![i].frags = Append(@, one)]
      IsIn(one) == LET met == ViewClipped(got, [rect |-> ViewAround(got, one), isIn |-> TRUE], one.clip, Null, Absent) IN IF met.isIn THEN SightMet(met.rect, SightView(got)) # Absent ELSE FALSE
      Of(block) ==
        LET rect == SightMet(ViewBounds(ViewBoxes(got, block.frags)), SightView(got)) IN
        IF rect = Absent \/ ~\E i \in DOMAIN block.frags : IsIn(block.frags[i]) THEN <<>> ELSE <<[element |-> block.element, nodes |-> WebUnique(ConcatMap(block.frags, LAMBDA one : IF one.node.type = "pseudo" THEN <<>> ELSE <<one.node>>), 1, <<>>), rect |-> rect, isClear |-> SightIsBare(got, block.element)]>>
      \* A control shows its value in the area of its content.
      Inner(one) ==
        LET area == SightInner(one, TRUE)
            block == [element |-> one.node, frags |-> <<[one EXCEPT !.x = area[1], !.y = area[2], !.w = area[3], !.h = area[4]]>>]
        IN IF one.k # "box" THEN <<>> ELSE IF ~SightIsControl(got.s, one.node) THEN <<>> ELSE IF SightIsFull(got, one.node) /\ SightIsShown(got, one.node) THEN Of(block) ELSE <<>>
  IN ConcatMap(WebFold(Add, <<>>, SelectSeq(got.frags, LAMBDA one : SightIsText(got, one))), Of) \o ConcatMap(got.frags, Inner)
SightIsText(got, one) ==
  IF one.k # "text" THEN FALSE ELSE IF one.isShut \/ one.node = Null THEN FALSE
  ELSE IF one.node.type # "pseudo" /\ SightLetters(got, one) = <<>> THEN FALSE
  ELSE SightIsShown(got, SightHolder(got, one)) /\ ~(one.node.type # "pseudo" /\ SightIsLetter(got, one))
\* The letters of a text node that a fragment shows. A line break has none.
SightIsControl(s, node) == IF node = Null THEN FALSE ELSE IF node.type = "pseudo" THEN FALSE ELSE WebIsHtml(s, node, {N("input"), N("textarea")})
SightLetters(got, one) ==
  LET slots == IF one.node.type = "pseudo" THEN <<>> ELSE O(got.s, one.node).slots IN IF "data" \notin DOMAIN slots THEN <<>> ELSE WebStripSpaces(SubSeq(slots.data, one.from, LayoutMin(one.to, Len(slots.data))))
\* Whether a fragment is no more than the first letter of its block, which hides it.
SightIsLetter(got, one) ==
  LET block == SightBlock(got, SightHolder(got, one)) IN
  IF Len(SightLetters(got, one)) # 1 \/ block = Null THEN FALSE ELSE IF WebStripSpaces(Val(Node_get_textContent(got.s, block)).value) # SightLetters(got, one) THEN FALSE
  ELSE NumIsZero(MatrixFactor(CssTokensOf(CssComputed(got.s, got.cx, [node |-> block, pseudo |-> N("::first-letter")], N("opacity")))[1]))
SightBlock(got, node) ==
  LET ups == LayoutUps(got.s, node)
      IsBlock(up) == LayoutValues(got, up)[N("display")] \notin {N("inline"), N("contents")} \/ (IF up.type = "pseudo" THEN FALSE ELSE WebIs(got.s, up, "SVGTextElement") \/ O(got.s, up).slots.ns = SanitizerMath)
      at == {i \in DOMAIN ups : IsBlock(ups[i])}
      up == ups[CHOOSE i \in at : \A k \in at : i <= k]
  IN IF at = {} THEN Null ELSE IF up.type = "pseudo" THEN up.of ELSE up
\* Whether an element's text can't be seen (Largest Contentful Paint §4.3).
SightIsBare(got, node) ==
  LET stroke == CssTokensOf(SightStyle(got, node, N("-webkit-text-stroke-width")))[1] IN
  SightIsClear(SightStyle(got, node, N("color"))) /\ SightStyle(got, node, N("text-shadow")) = N("none") /\ SightIsClear(SightStyle(got, node, N("stroke-color")))
  /\ (NumIsZero(StrToNum(stroke.raw)) \/ SightIsClear(SightStyle(got, node, N("-webkit-text-stroke-color"))))

\* First paint and first contentful paint (Paint Timing §4.2.2 and §4.2.3), whose boxes only need to be where a user can scroll to.
SightReach(got) == ViewNums(got.range[1] - got.scroll[1], got.range[2] - got.scroll[2], got.view[1] + got.range[3] - got.scroll[1], got.view[2] + got.range[4] - got.scroll[2])
SightIsReached(got, one) == SightMet(ViewAround(got, one), SightReach(got)) # Absent
SightHasText(got) == \E i \in DOMAIN got.frags : IF SightIsText(got, got.frags[i]) THEN SightIsReached(got, got.frags[i]) ELSE FALSE
\* The backgrounds of the root element and of the body fill the whole canvas (CSS Backgrounds 3 §2.11.2).
SightIsBoxed(got, one) ==
  IF one.node = Null \/ one.k # "box" THEN FALSE ELSE IF one.node \in {WebDocumentElement(got.s, got.doc), WebBody(got.s, got.doc)} \/ SightIsReached(got, one) THEN SightIsShown(got, one.node) ELSE FALSE
\* Whether an element shows content of its own that is there.
SightIsFull(got, node) ==
  LET s == got.s IN
    CASE node.type = "pseudo" -> FALSE
      [] WebIs(s, node, "HTMLImageElement") -> ImageOf(s, node).current.state = "complete" /\ ImageOf(s, node).current.data # Absent
      [] WebIs(s, node, "HTMLCanvasElement") -> CanvasOf(s, node).mode # "none"
      [] WebIs(s, node, "HTMLVideoElement") -> WebSlotOr(s, node, "poster", Absent) # Absent \/ MediaOf(s, node).ready >= 2
      [] WebIs(s, node, "HTMLInputElement") -> WebInputType(s, node) \notin {N("checkbox"), N("radio"), N("range"), N("color"), N("file"), N("image")} /\ WebStripSpaces(WebControlValue(s, node)) # <<>>
      [] WebIs(s, node, "HTMLTextAreaElement") -> WebStripSpaces(WebControlValue(s, node)) # <<>>
      [] WebIs(s, node, "SVGGraphicsElement") -> ShapeLocal(s, node) \notin {N("svg"), N("g"), N("a"), N("switch"), N("foreignObject"), N("image")}
      [] OTHER -> FALSE
SightIsContentful(got) ==
  LET s == got.s
      IsFramed(node) ==
        LET parts == DrawnIn(CssTokensOf(SightStyle(got, node, N("border-image-source"))))
            url == WebParseUrl(parts[1].url, WebBaseUrl(s, got.doc))
            widths == CssNoSpace(CssTokensOf(SightStyle(got, node, N("border-image-width"))))
        IN SightMay(got, node) /\ (IF ~SightMay(got, node) THEN FALSE ELSE IF parts = <<>> THEN FALSE ELSE url.ok /\ WebWriteUrl(url.url) \in DOMAIN WebPage(s).pictures /\ \E i \in DOMAIN widths : widths[i].t = "ident" \/ ~NumIsZero(StrToNum(widths[i].raw)))
      Is(one) == IF ~SightIsBoxed(got, one) THEN FALSE ELSE SightIsFull(got, one.node) \/ IsFramed(one.node) \/ (IF SightMay(got, one.node) THEN SightGrounds(got, one.node, one) # <<>> ELSE FALSE)
  IN \E i \in DOMAIN got.frags : Is(got.frags[i])
SightIsPainted(got) ==
  LET s == got.s
      Is(one) ==
        IF ~SightIsBoxed(got, one) THEN FALSE
        ELSE (\E i \in 1..4 : one.border[i] > 0) \/ ~SightIsClear(SightStyle(got, one.node, N("background-color"))) \/ SightStyle(got, one.node, N("background-image")) # N("none")
             \/ (IF one.node.type = "pseudo" THEN FALSE ELSE WebIsHtml(s, one.node, {N("iframe"), N("input"), N("button"), N("select"), N("textarea"), N("audio"), N("video"), N("meter"), N("progress")}))
  IN \E i \in DOMAIN got.frags : Is(got.frags[i])

\* Reports a new largest contentful paint (Largest Contentful Paint §4.2).
SightLargest(s, got, pictures, texts, now) ==
  LET sights == WebPage(s).sights
      best == SightBest(got, sights.largest, pictures \o texts)
      here == PerfHere(NoteWebPage(s, [sights |-> [sights EXCEPT !.largest = [size |-> best.size, width |-> best.width, height |-> best.height]]]))
      entry == SightPaint(here.s, best, now)
  IN IF sights.isOver THEN s ELSE IF best = Absent THEN s ELSE PerfQueue(entry.s, here.v, entry.v)
SightPaint(s, best, now) == PerfEntry(s, "LargestContentfulPaint", <<>>, N("largest-contentful-paint"), now, PosZero, SightTold(s, best.sight, now) @@ [size |-> best.size])
\* What of some images and texts is larger than the current largest one, as [sight, size, width, height], or Absent.
SightBest(got, current, sights) ==
  LET Better(acc, sight) ==
        LET sized == SightSized(got, sight)
            isClear == IF "key" \in DOMAIN sight THEN FALSE ELSE sight.isClear
        IN IF isClear THEN acc ELSE IF ~SightIsIn(got.s, sight.element, got.doc) THEN acc ELSE IF sized = Absent THEN acc ELSE IF ~NumLess(acc.size, sized.size) THEN acc ELSE sized @@ [sight |-> sight]
      best == WebFold(Better, [size |-> IF current = Absent THEN PosZero ELSE current.size, sight |-> Absent], sights)
      three == NumFromInt(3)
      isNear == IF current = Absent THEN FALSE ELSE ~NumLess(three, NumSub(best.width, current.width)) /\ ~NumLess(three, NumSub(best.height, current.height))
  IN IF best.sight = Absent THEN Absent ELSE IF isNear THEN Absent ELSE best
\* What an entry tells of an image or a text (of no element where that is typed into a control), whose element had no load time if it wasn't in a document then.
SightTold(s, sight, now) ==
  LET isPicture == "key" \in DOMAIN sight
      isInner == ~isPicture /\ EditIsText(s, sight.element)
  IN
  [element |-> IF isInner THEN Null ELSE sight.element, id |-> IF isInner THEN <<>> ELSE WebAttrOr(s, sight.element, N("id"), <<>>), url |-> IF isPicture THEN sight.url ELSE <<>>, at |-> IF ~isPicture THEN PosZero ELSE IF sight.at = Absent THEN now ELSE sight.at]
\* The effective visual size (§4.3), or Absent for what fills the window, holds too little data or has no size of its own.
SightSized(got, sight) ==
  LET Wide(rect) == MathCeil(NumSub(rect[3], rect[1]))
      High(rect) == MathCeil(NumSub(rect[4], rect[2]))
      Area(rect) == ViewArea(rect)
      width == Wide(sight.rect)
      height == High(sight.rect)
      top == ViewSizeAt(got.s, WebTopPage(got.s, got.s.realmId))
      isWhole == NumEqual(NumMul(width, height), NumMul(top[1], top[2]))
      data == sight.data
      isLight == NumLess(NumFromInt(sight.size), NumMul(Area(sight.place), NumDivide(NumFromInt(4), NumFromInt(1000))))
      shown == IF sight.turn = Absent THEN sight.place ELSE ViewMapped(sight.turn, sight.place)
      met == SightMet(shown, sight.rect)
      natural == ImageSizeOf(data, sight.density)
      own == NumMul(natural.width, natural.height)
      size == NumMul(Wide(met), High(met))
      scaled == IF NumLess(own, Area(shown)) THEN NumDivide(NumMul(size, own), Area(shown)) ELSE size
  IN IF isWhole THEN Absent ELSE IF "key" \notin DOMAIN sight THEN [size |-> NumMul(width, height), width |-> width, height |-> height]
     ELSE IF isLight \/ met = Absent \/ NumIsZero(own) THEN Absent ELSE [size |-> MathFloor(scaled), width |-> Wide(met), height |-> High(met)]

\* Reports an element that asks for its timing (Element Timing §3.3 and §3.4).
SightElement(s, sight, now) ==
  LET identifier == WebAttrOrAbsent(s, sight.element, N("elementtiming"))
      isPicture == "key" \in DOMAIN sight
      natural == IF isPicture THEN ImageSizeOf(sight.data, sight.density) ELSE [width |-> PosZero, height |-> PosZero]
      rect == sight.rect
      here == PerfHere(s)
      made == WebAlloc(here.s, "DOMRectReadOnly", [x |-> Num(rect[1]), y |-> Num(rect[2]), width |-> Num(NumSub(rect[3], rect[1])), height |-> Num(NumSub(rect[4], rect[2]))])
      entry == PerfEntry(made.s, "PerformanceElementTiming", IF isPicture THEN N("image-paint") ELSE N("text-paint"), N("element"), now, PosZero,
                         SightTold(s, sight, now) @@ [identifier |-> identifier, rect |-> made.v, width |-> ImageWhole(natural.width), height |-> ImageWhole(natural.height)])
  IN IF identifier = Absent \/ ("key" \notin DOMAIN sight /\ EditIsText(s, sight.element)) \/ ~SightIsIn(s, sight.element, WebPage(s).document) THEN s ELSE PerfQueue(entry.s, here.v, entry.v)

\* Whether an entry may still give an element (Paint Timing §4.2.8).
SightIsIn(s, element, doc) == WebRoot(s, element) = doc /\ WebIsActive(s, doc)
SightGiven(s, element) == IF element = Null THEN Ok(s, Null) ELSE Ok(s, IF SightIsIn(s, element, WebPageAt(s, WebHomeOf(s, element)).document) THEN element ELSE Null)
LargestContentfulPaint_get_loadTime(s, this) == Ok(s, Num(PerfMore(s, this).at))
LargestContentfulPaint_get_size(s, this) == Ok(s, Num(PerfMore(s, this).size))
LargestContentfulPaint_get_id(s, this) == Ok(s, Str(PerfMore(s, this).id))
LargestContentfulPaint_get_url(s, this) == Ok(s, Str(SightUrl(PerfMore(s, this).url)))
LargestContentfulPaint_get_element(s, this) == SightGiven(s, PerfMore(s, this).element)
PerformanceElementTiming_get_loadTime(s, this) == LargestContentfulPaint_get_loadTime(s, this)
PerformanceElementTiming_get_intersectionRect(s, this) == Ok(s, PerfMore(s, this).rect)
PerformanceElementTiming_get_identifier(s, this) == Ok(s, Str(PerfMore(s, this).identifier))
PerformanceElementTiming_get_naturalWidth(s, this) == Ok(s, Num(PerfMore(s, this).width))
PerformanceElementTiming_get_naturalHeight(s, this) == Ok(s, Num(PerfMore(s, this).height))
PerformanceElementTiming_get_id(s, this) == LargestContentfulPaint_get_id(s, this)
PerformanceElementTiming_get_element(s, this) == LargestContentfulPaint_get_element(s, this)
PerformanceElementTiming_get_url(s, this) == LargestContentfulPaint_get_url(s, this)
SightUrl(url) == IF FetchStarts(url, N("data:")) /\ Len(url) > 100 THEN SubSeq(url, 1, 100) ELSE url
PaintTimingMixin_get_paintTime(s, this) == IF "paint" \in DOMAIN PerfMore(s, this) THEN Ok(s, Num(PerfMore(s, this).paint)) ELSE PerformanceEntry_get_startTime(s, this)
PaintTimingMixin_get_presentationTime(s, this) == Ok(s, Null)
PaintTimingMixin_get_renderTime(s, this) == PaintTimingMixin_get_paintTime(s, this)
