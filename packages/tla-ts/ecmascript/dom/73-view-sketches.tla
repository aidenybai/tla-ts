
\* What a page shows, as a list for a test runner that paints it: its boxes, borders and words with their places in the viewport, the
\* boxes that clip them, and their order. What only a renderer can draw is given by name, so that two pages can be compared.
SketchKinds == {N("img"), N("canvas"), N("video"), N("audio"), N("iframe"), N("object"), N("embed"), N("input"), N("select"), N("textarea"), N("meter"), N("progress")}
SketchShapes == {N("rect"), N("circle"), N("ellipse"), N("line"), N("polyline"), N("polygon"), N("path")}
\* The elements that only hold what's painted.
SketchPlain == {N("svg"), <<103>>, <<97>>, N("switch"), N("text"), N("tspan"), N("textPath")}
SketchList(items) == <<91>> \o JoinUnits(items, <<44>>) \o <<93>>
SketchNumbers(items) == SketchList([i \in DOMAIN items |-> CssNumberText(items[i])] \o <<>>)
\* Whether a box reaches behind the viewer, where its corners have no place.
SketchIsPast(got, node, frag) ==
  LET turn == LayoutTurnOf(got, got.frags, node, Null)
      Depth(p) == NumAdd(NumAdd(NumMul(turn.m[4], p[1]), NumMul(turn.m[8], p[2])), turn.m[16])
  IN IF turn = Absent THEN FALSE ELSE IF turn.is2D THEN FALSE ELSE LET corners == LayoutCorners(Absent, frag) IN \E i \in 1..4 : ~NumLess(PosZero, Depth(corners[i]))
SketchPlace(got, node, frag) ==
  LET turn == IF WebFieldOr(frag, "node", Null) = node THEN LayoutTurnOne(got, got.frags, frag, Null) ELSE LayoutTurnOf(got, got.frags, node, Null)
      view == got.cx.view
      corners == IF "spin" \in DOMAIN frag THEN [i \in 1..4 |-> SketchTurned(got, node, PathMapped(frag.spin, LayoutCorners(Absent, frag)[i]))] \o <<>> ELSE LayoutCorners(turn, frag)
  IN IF SketchIsPast(got, node, frag) THEN SketchNumbers(<<PosZero, PosZero, view[1], PosZero, view[1], view[2], PosZero, view[2]>>) ELSE
  SketchNumbers(ConcatMap(IF SketchRunsUp(frag) THEN <<corners[4], corners[1], corners[2], corners[3]>> ELSE corners, LAMBDA point : point))
\* A text that runs from the bottom to the top has its corners and its size in the order of its letters.
SketchRunsUp(frag) == IF "mode" \in DOMAIN frag THEN frag.mode = N("sideways-lr") ELSE FALSE
SketchSize(frag) == IF SketchRunsUp(frag) THEN SketchNumbers(<<LayoutNum(frag.h), LayoutNum(frag.w)>>) ELSE SketchNumbers(<<LayoutNum(frag.w), LayoutNum(frag.h)>>)
SketchTurned(got, node, p) == LET turn == LayoutTurnOf(got, got.frags, node, Null) IN IF turn = Absent THEN p ELSE LayoutPointAt(turn, p[1], p[2])
\* A shape as the corners of its loops in the viewport. Own maps the shape's points to those of a page without its turns.
SketchPath(got, node, pieces, isEvenOdd, Own(_)) ==
  LET loops == PathSubpaths(pieces)
      Loop(loop) == SketchNumbers(ConcatMap(loop.points, LAMBDA p : SketchTurned(got, node, Own(p))))
  IN InkOutline(isEvenOdd, [i \in DOMAIN loops |-> Loop(loops[i])] \o <<>>, <<>>)
SketchShaped(frag, p) == LET offset == PathMinus(p, frag.at) IN PathAdd(<<LayoutNum(frag.x), LayoutNum(frag.y)>>, PathMapped(frag.lin, offset))
\* What clip and clip-path leave of an element, as a list that is empty without them.
SketchMask(got, node) ==
  LET cut == RimCut(got, node)
      Own(p) == p
  IN (IF cut = Absent THEN <<>> ELSE <<SketchList(<<SketchPath(got, node, PathPieces(RimCorners(cut, RimSquare)), FALSE, Own)>>)>>) \o SketchPathMask(got, node)
SketchPathMask(got, node) ==
  LET isDrawn == RimIsDrawn(got.s, node)
      text == IF isDrawn THEN ShapeValue(got, node, N("clip-path")) ELSE LayoutValues(got, node)[N("clip-path")]
      own == RimFrags(got, node)
      shape == RimClipped(got, node, InkView(got, node), text, IF isDrawn THEN OneNum ELSE LayoutValues(got, node)[N("-zoom")])
      Own(p) == IF isDrawn THEN SketchShaped(own[1], p) ELSE p
      clip == InkClipOf(got, node)
  IN IF text = N("none") \/ own = <<>> THEN <<>> ELSE IF ShapeUrl(text) = <<>> THEN <<SketchList(<<SketchPath(got, node, shape.pieces, shape.isEvenOdd, Own)>>)>>
     ELSE IF InkIsClip(got, clip) THEN InkClips(got, node, clip, InkView(got, node), InkWhole(got, node), {clip}) ELSE <<>>
\* A clipping path that isn't drawn. One that isn't there clips nothing (CSS Masking 1 §5.1).
SketchClipUrl(got, node) ==
  LET clip == InkClipOf(got, node) IN IF ShapeLocal(got.s, clip) # N("clipPath") \/ InkIsClip(got, clip) THEN <<>> ELSE N("clip-path:") \o LayoutValues(got, node)[N("clip-path")] \o <<59>>
\* The radii of the corners of a fragment whose edges lie outside its border edges by some amounts.
SketchRadii(got, frag, edge, outs) == LET pairs == IF WebState(got.s).hasRims THEN RimRadii(got, frag, RimSize(edge)) ELSE RimSquare IN SketchNumbers(ConcatMap(IF pairs = RimSquare THEN pairs ELSE RimGrown(pairs, RimSize(edge), outs), LAMBDA pair : pair))
\* The clips of a fragment that boxes make, and the masks of its elements and of clips that shapes make.
SketchClips(got, clips) ==
  LET boxes == SelectSeq(clips, LAMBDA clip : ~ShapedIsClip(got, clip)) IN SketchList([i \in DOMAIN boxes |-> SketchClip(got, boxes[i])] \o <<>>)
SketchMasks(got, frag) == LET ups == MorphUps(got, frag.node) IN SketchMasksOf(got, SketchInner(got, ups), SketchNear(got, ups, frag.clip))
\* The points of a border's contours at edges outside of it by some amounts, from a corner, or Absent where the radii tell them.
SketchContours(got, frag, edge, outs, corner) ==
  LET pairs == RimRadii(got, frag, RimSize(edge))
      curves == RimCurves(got, frag.node)
  IN IF ~WebState(got.s).hasRims THEN Absent ELSE IF pairs = RimSquare THEN Absent ELSE IF RimIsRound(pairs, curves) /\ RimIsNested(pairs, RimSize(edge), outs) THEN Absent
     ELSE [i \in DOMAIN outs |-> LET points == RimOutline(edge, pairs, curves, outs[i]) IN [k \in DOMAIN points |-> PathMinus(points[k], corner)] \o <<>>] \o <<>>
SketchHole(got, frag, edge, outs, corner) ==
  LET loops == PathSubpaths(RimContour(got, frag, edge, outs)) IN SketchList([i \in DOMAIN loops |-> SketchLoop([k \in DOMAIN loops[i].points |-> PathMinus(loops[i].points[k], corner)] \o <<>>)] \o <<>>)
SketchLoop(points) == SketchNumbers(ConcatMap(points, LAMBDA point : point))
SketchLoops(contours) == IF contours = Absent THEN N("null") ELSE SketchList([i \in DOMAIN contours |-> SketchLoop(contours[i])] \o <<>>)
SketchClip(got, clip) ==
  LET box == [x |-> clip[2], y |-> clip[3], w |-> clip[4] - clip[2], h |-> clip[5] - clip[3]]
      own == IF clip[1] = Null THEN <<>> ELSE RimFrags(got, clip[1])
      frag == RimClipper(got, clip)
      edge == RimEdge(frag)
      isRound == own # <<>> /\ clip[2] > 0 - (LayoutLimit \div 2) /\ clip[3] > 0 - (LayoutLimit \div 2) /\ (IF own = <<>> THEN FALSE ELSE ~RimIsDrawn(got.s, clip[1]))
      outs == <<NumSub(edge[2], LayoutNum(clip[3])), NumSub(LayoutNum(clip[4]), edge[3]), NumSub(LayoutNum(clip[5]), edge[4]), NumSub(edge[1], LayoutNum(clip[2]))>>
      contours == IF isRound THEN SketchContours(got, frag, edge, <<outs>>, <<LayoutNum(clip[2]), LayoutNum(clip[3])>>) ELSE Absent
  IN N("{\"contour\":") \o (IF contours = Absent THEN N("null") ELSE SketchLoop(contours[1])) \o N(",\"quad\":") \o SketchPlace(got, clip[1], box) \o N(",\"size\":") \o SketchNumbers(<<LayoutNum(box.w), LayoutNum(box.h)>>) \o N(",\"radii\":") \o (IF isRound THEN SketchRadii(got, frag, edge, outs) ELSE N("[0,0,0,0,0,0,0,0]")) \o <<125>>
SketchTruth(isSo) == IF isSo THEN N("true") ELSE N("false")
SketchKey(order) == SketchNumbers([i \in DOMAIN order |-> NumFromInt(order[i])] \o <<>>)
\* The parts of a text whose letters come from fonts that the host draws in ways of their own, each as a fragment.
SketchRuns(s, frag) ==
  LET faces == frag.font.faces
      isTall == ModeIsTall(frag.mode)
      units == SubSeq(frag.told, frag.from, frag.to - 1)
      Kind(code) == LET face == FontFaceFor(faces, code) IN IF FontIsBlocky(s, face) THEN <<TRUE, FontBlock(face, code)>> ELSE <<FALSE, face.scale>>
      Step(acc, code) ==
        LET size == IF code > 65535 THEN 2 ELSE 1
            kind == IF code \in FontHidden \cup {32} \/ WebClassOf(BidiClasses, code, "L") = "NSM" THEN acc.kind ELSE Kind(code)
            isNew == acc.kind # <<>> /\ kind # acc.kind
        IN [kind |-> kind, at |-> acc.at + size, starts |-> IF isNew THEN Append(acc.starts, acc.at) ELSE acc.starts]
      starts == WebFold(Step, [kind |-> <<>>, at |-> 1, starts |-> <<1>>], WebCodePoints(units)).starts
      End(i) == IF i = Len(starts) THEN Len(units) + 1 ELSE starts[i + 1]
      wide == FontRunWidth(frag.font, units, 1, Len(units) + 1)
      spare == IF frag.hyphen # 0 THEN 0 ELSE (IF isTall THEN frag.h ELSE frag.w) - wide
      Along(at) == FontRunWidth(frag.font, units, 1, at) + (spare * (at - 1)) \div Len(units)
      Run(i) ==
        LET start == IF i = 1 THEN 0 ELSE Along(starts[i])
            long == (IF i = Len(starts) THEN (IF isTall THEN frag.h ELSE frag.w) ELSE Along(End(i))) - start
            own == [frag EXCEPT !.from = frag.from + starts[i] - 1, !.to = frag.from + End(i) - 1, !.hyphen = IF i = Len(starts) THEN @ ELSE 0]
        IN IF isTall THEN [own EXCEPT !.y = @ + start, !.h = long, !.line[2] = @ - start] ELSE [own EXCEPT !.x = @ + start, !.w = long, !.line[1] = @ - start]
  IN IF Len(faces) < 2 \/ frag.isBack \/ units = <<>> \/ "scale" \in DOMAIN frag \/ SketchRunsUp(frag) THEN <<frag>>
     ELSE IF Len(starts) = 1 THEN <<frag>> ELSE [i \in DOMAIN starts |-> Run(i)] \o <<>>
SketchFrag(got, at) ==
  LET frag == got.frags[at]
      ground == frag.ground
      Cell(cell) ==
        LET own == ModeRect(ground.way, ground.own[1], ground.own[2], ground.own[3], ground.own[4])
            rect == ModeRect(ground.way, cell.x, cell.y, cell.w, cell.h)
        IN [x |-> frag.x + rect[1] - own[1], y |-> frag.y + rect[2] - own[2], w |-> rect[3], h |-> rect[4]]
      Piece(cell) ==
        LET is == Cell(cell) IN
        IF cell[ground.name] \notin ground.first..ground.final THEN <<>>
        ELSE SketchPiece(got, at, [moor |-> <<frag.x - is.x, frag.y - is.y, frag.w, frag.h>>] @@ is @@ frag)
  IN IF "ground" \in DOMAIN frag THEN ConcatMap(ground.cells, Piece) ELSE IF frag.k = "text" THEN ConcatMap(SketchRuns(got.s, frag), LAMBDA run : SketchPiece(got, at, run)) ELSE SketchPiece(got, at, frag)
\* Whether an element's background shows in its text.
SketchIsCut(got, node) == IF LayoutTarget(node) \notin DOMAIN got.cx.known THEN FALSE ELSE FetchFind(LayoutValues(got, node)[N("background-clip")], N("text"), 1) # 0
\* The names of the elements whose background shows in a text, which is in their flow or in a float there.
SketchCutters(got, node) ==
  LET Step(acc, up) ==
        IF acc.isShut THEN acc
        ELSE [isShut |-> LayoutValues(got, up)[N("position")] \in {N("absolute"), N("fixed")}, out |-> IF SketchIsCut(got, up) THEN Append(acc.out, QuoteJSONString(SketchGroupName(up))) ELSE acc.out]
  IN WebFold(Step, [isShut |-> FALSE, out |-> <<>>], LayoutUps(got.s, node)).out
SketchPiece(got, at, frag) ==
  LET s == got.s
      folded == IF frag.k = "text" /\ frag.node.type # "pseudo" THEN LayoutOver(s, frag.node) ELSE Null
      node == IF folded = Null THEN frag.node ELSE IF folded.type = "pseudo" THEN folded ELSE ViewTaker(s, frag)
      element == LayoutElement(node)
      name == ShapeLocal(s, element)
      isShape == "lin" \in DOMAIN frag /\ name # N("foreignObject")
      isText == frag.k = "text"
      worn == IF "worn" \in DOMAIN frag THEN frag.worn ELSE Absent
      Value(prop) == IF (IF worn = Absent THEN FALSE ELSE prop \in DOMAIN worn) THEN worn[prop] ELSE IF isShape \/ (isText /\ name \notin {<<>>, N("foreignObject")}) THEN ShapeValue(got, node, prop) ELSE IF worn = Absent THEN RimValue(got, node, prop) ELSE RimWorn(got, node, prop, worn[N("color")])
      ups == ViewLetters(frag) \o MorphUps(got, node)
      inkText == Value(N("-webkit-text-fill-color"))
      \* Letters that are painted as shapes are.
      isInk == isText /\ name \notin {<<>>, N("foreignObject")}
      \* Letters with a paint server or a stroke are drawn by their outlines.
      isTraced == IF ~isInk THEN FALSE ELSE (Value(N("stroke")) # N("none") \/ ShapeUrl(Value(N("fill"))) # <<>>) /\ InkIsText(got, node)
      cover == (IF SketchIsPast(got, frag.node, frag) THEN N("a box that reaches behind the viewer: ") \o SketchNumbers(LayoutTurnOf(got, got.frags, frag.node, Null).m) \o SketchNumbers(<<LayoutNum(frag.x), LayoutNum(frag.y), LayoutNum(frag.w), LayoutNum(frag.h)>>) \o Value(N("background-color")) \o <<59>> ELSE <<>>) \o ConcatMap(ups, LAMBDA up : SketchClipUrl(got, up) \o SketchMaskUrl(got, up)) \o (IF ~isInk \/ isTraced THEN <<>> ELSE IF Value(N("stroke")) = N("none") THEN <<>> ELSE N("stroke:") \o Value(N("stroke")))
      \* A fragment that a line break or the order of its text cut off has no border on that side.
      IsCut(i) == i \in RimCuts(got, frag)
      Rims == [i \in 1..4 |-> LET Of(part) == Value(N("border-") \o LayoutSides[i] \o part) IN IF Of(N("-style")) \in {N("none"), N("hidden")} \/ IsCut(i) THEN PosZero ELSE CssPixelsOf(Of(N("-width")))] \o <<>>
      Insets == [i \in 1..4 |-> LET one == N("padding-") \o LayoutSides[i] IN CssPixelsOf(ViewUsed(got, frag.node, one, Value(one)))] \o <<>>
      \* A piece of an inline box with the edges that no line break cut off.
      edged ==
        IF "border" \in DOMAIN frag THEN frag
        ELSE LET edges == LayoutOwnEdges(LayoutValues(got, node), 0)
                 Kept(sides) == [i \in 1..4 |-> IF IsCut(i) THEN 0 ELSE sides[i]] \o <<>>
             IN [border |-> Kept(edges.border), padding |-> Kept(edges.padding)] @@ frag
      Sides(kind, end) == SketchList([i \in 1..4 |-> QuoteJSONString(Value(kind \o LayoutSides[i] \o end))] \o <<>>)
      local == IF name = <<>> THEN O(s, element).slots.local ELSE name
      stands == IF "stands" \in DOMAIN frag THEN frag.stands ELSE Absent
      isPainted == IF stands = Absent THEN FALSE ELSE stands.k = "paint"
      isShot == IF stands = Absent THEN FALSE ELSE stands.k = "morph"
      shown == IF node.type # "pseudo" /\ WebIsHtml(s, element, WebLoaders) THEN EmbedPicture(s, element) ELSE Null
      isVideo == IF node.type = "pseudo" THEN FALSE ELSE WebIsHtml(s, element, {N("video")})
      poster == IF isVideo THEN MediaPosterShown(s, element) ELSE Absent
      \* A video without a frame or a poster shows nothing, nor does a canvas without a context.
      isIdle == IF isVideo THEN poster = Absent /\ MediaOf(s, element).ready < 2 ELSE IF node.type = "pseudo" THEN FALSE ELSE IF WebIsHtml(s, element, {N("canvas")}) THEN CanvasOf(s, element).mode = "none" ELSE FALSE
      asked == IF poster # Absent THEN [url |-> poster.url, density |-> OneNum, state |-> "available", data |-> poster] ELSE IF stands # Absent THEN StandRequest(got, stands) ELSE ImageOf(s, IF shown = Null THEN element ELSE shown).current
      request == FilmFaced(got, LayoutTarget(node), asked)
      isButton == IF node.type = "pseudo" \/ ~WebIsHtml(s, element, {N("input")}) THEN FALSE ELSE WebInputType(s, element) = N("image") /\ ImageOf(s, element).current.data # Absent
      hasRequest == ~isPainted /\ ~isShot /\ (stands # Absent \/ poster # Absent \/ local \in {N("img"), N("image")} \/ shown # Null \/ isButton)
      source == IF isPainted THEN <<>> ELSE IF hasRequest THEN SketchUrl(request) ELSE IF local = N("canvas") THEN CanvasUrl(s, element) ELSE WebAttrOf(s, element, N("src")) \o WebAttrOf(s, element, N("value"))
      aspect == SketchAspect(SvgAspectSeen(s, element))
      fit == IF name = N("image") THEN aspect[1] ELSE Value(N("object-fit"))
      spot == IF name # N("image") THEN Value(N("object-position")) ELSE aspect[2]
      view == IF isShape \/ frag.k # "box" THEN LayoutWholeView ELSE LayoutViewOf(got, node, stands)
      isBare == SkipOf(LayoutValues(got, node), N("-skips")) \in {"hidden", "auto"}
      isHoused == IF ~hasRequest \/ frag.k # "box" \/ isShape \/ isBare THEN FALSE ELSE IF request.data = Absent THEN FALSE ELSE request.data.isVector /\ ~VectorIsPlain(request.data.bytes)
      frame == IF node.type = "pseudo" \/ stands # Absent \/ shown # Null THEN 0 ELSE WebFrameOf(s, element)
      isPicture == ~isBare /\ ~isShot /\ ~isIdle /\ (stands # Absent \/ poster # Absent \/ ((local \in {N("img"), N("canvas"), N("image")} \/ shown # Null \/ isButton) /\ node.type # "pseudo"))
      drawn == CASE node.type = "pseudo" \/ isBare -> <<>> [] isShape -> IF name \in SketchPlain \/ isPicture THEN <<>> ELSE name
                 [] FieldShows(s, element) -> IF local = N("textarea") /\ Value(N("resize")) # N("none") THEN N("a handle to resize;") ELSE <<>>
                 [] GaugeKind(s, element) # "none" \/ (GaugeIsTick(s, element) /\ Value(N("appearance")) = N("none")) -> <<>>
                 [] WebIsHtml(s, element, SketchKinds) /\ ~isPicture /\ frame = 0 /\ ~isIdle /\ ~EmbedIsPlain(s, element) -> local \o <<58>> \o source \o GaugeUnpainted(s, element, Value(N("writing-mode")), Value(N("accent-color"))) [] OTHER -> <<>>
      Texts(fields) == <<123>> \o JoinUnits([i \in DOMAIN fields |-> <<34>> \o fields[i][1] \o <<34, 58>> \o QuoteJSONString(fields[i][2])] \o <<>>, <<44>>) \o <<125>>
      Room(i, one, other) == LayoutNum(LayoutMax((IF i = 1 THEN frag.w ELSE frag.h) - frag.border[one] - frag.border[other] - frag.padding[one] - frag.padding[other], 0))
      drawing == IF ~hasRequest \/ frag.k # "box" THEN N("null") ELSE LET box == <<Room(1, 2, 4), Room(2, 1, 3)>> IN IF request.data = Absent \/ NumIsZero(box[1]) \/ NumIsZero(box[2]) THEN N("null") ELSE SketchDrawing(s, element, request, SketchSpanned(request, box, fit, view))
      picture == IF isText \/ ~isPicture \/ isHoused THEN N("null") ELSE IF (IF isPainted \/ (stands = Absent /\ ~isShape) THEN FALSE ELSE request.data = Absent) THEN N("null")
                 ELSE SketchObject(<<<<N("source"), QuoteJSONString(source)>>, <<N("paint"), QuoteJSONString(IF isPainted THEN stands.paint ELSE <<>>)>>, <<N("fit"), QuoteJSONString(fit)>>, <<N("position"), QuoteJSONString(spot)>>, <<N("view"), SketchNumbers(view)>>, <<N("drawing"), drawing>>>>)
      \* Containment on either element keeps the background of the body off the canvas (CSS Containment 2 §2).
      isShared == \A one \in {element, WebDocumentElement(s, got.doc)} : IF LayoutTarget(one) \in DOMAIN got.cx.known THEN LayoutValues(got, one)[N("contain")] = N("none") ELSE TRUE
      side == IF element = WebDocumentElement(s, got.doc) THEN N("root") ELSE IF element = WebTrueBody(s, got.doc) /\ isShared THEN N("body") ELSE N("box")
      isShaped == ~isShape /\ side = N("box") /\ ShapedIs(got, frag)
      masks == SketchMasks(got, frag)
      backdrop == IF isShape \/ isText \/ isShaped THEN N("null") ELSE IF Value(N("background-image")) = N("none") THEN N("null") ELSE SketchBackdrop(got, edged, element, N("background-"), Value)
      isCollapsed == Value(N("border-collapse")) = N("collapse") /\ Value(N("display")) \in {N("table"), N("inline-table"), N("table-cell")}
      isLocal == ~isShape /\ ~isText /\ Value(N("background-clip")) \in {N("border-box"), N("padding-box"), N("content-box")} /\ (LET words == CssListItems(Value(N("background-attachment"))) IN SketchIsLocal(got, frag, words[Len(words)]))
      fill == IF isShape \/ isShaped THEN N("transparent") ELSE Value(N("background-color"))
      native == IF frag.k # "box" \/ isShape \/ isShaped \/ node.type = "pseudo" THEN Absent ELSE GaugeFrame(got, node)
      place == IF frag.k = "box" /\ ~isShape THEN <<SketchNumbers([i \in 1..4 |-> IF native = Absent THEN LayoutNum(frag.border[i]) ELSE LayoutValues(got, node)[N("-zoom")]] \o <<>>), SketchNumbers([i \in 1..4 |-> LayoutNum(frag.padding[i])] \o <<>>)>> ELSE IF frag.k = "inline" THEN <<SketchNumbers(Rims), SketchNumbers(Insets)>> ELSE <<N("[0,0,0,0]"), N("[0,0,0,0]")>>
      given == SubSeq(frag.told, frag.from, frag.to - 1)
      cased == CasingOf(frag.told, frag.case, CasingLanguage(s, frag.node), ~frag.isShut)
      cast == IF frag.case = N("none") THEN given ELSE CasingJoined(cased, frag.from, frag.to - 1)
      mark == IF ~isText THEN <<>> ELSE IF frag.hyphen = 0 THEN <<>> ELSE BreakHyphen(Value(N("hyphenate-character")))
      letters == IF frag.isBack THEN mark \o BidiShown(cast) ELSE cast \o mark
      codes == SelectSeq(WebCodePoints(letters), LAMBDA code : code # 32 /\ code \notin FontHidden)
      face == IF isText THEN FontFaceFor(frag.font.faces, IF codes = <<>> THEN 32 ELSE codes[1]) ELSE Absent
      isAhem == IF ~isText THEN FALSE ELSE IF frag.font.faces = <<>> THEN FontHasAhem(Value(N("font-family"))) ELSE FontIsBlocky(s, face)
      size == IF ~isText THEN OneNum ELSE IF isAhem /\ frag.font.faces # <<>> /\ codes # <<>> THEN FontBlock(face, codes[1]) ELSE face.scale
      isFeatured == isText /\ (IF ~isText THEN FALSE ELSE \E i \in DOMAIN frag.font.faces : frag.font.faces[i].lookups # <<>>)
      glyphs == FontShown(frag.font.faces, IF frag.isBack THEN BidiMirrored(cast) \o mark ELSE letters, frag.isBack, FontAround(frag.font, frag.told, frag.from, frag.to))
      seen == FontSeen(frag.font, glyphs)
      look == IF face.font = Absent THEN Value(N("font-weight")) \o <<32>> \o Value(N("font-style")) ELSE FontLook(s, face, Value)
      tones == IF ~isText THEN <<>> ELSE FontTones(got.cx, frag.font.faces, WebCodePoints(letters), Value(N("font-palette")))
      isOutlined == IF ~isText \/ isAhem \/ tones # <<>> THEN FALSE ELSE IF face.font = Absent THEN FALSE ELSE FontIsOutlined(frag.font.faces, WebCodePoints(letters), look)
      scale == IF isText /\ "scale" \in DOMAIN frag THEN frag.scale ELSE <<OneNum, OneNum>>
      Own(p) == SketchShaped(frag, p)
      radii == IF native # Absent THEN SketchNumbers(Repeat(NumMul(StrToNum(native.radius), LayoutValues(got, node)[N("-zoom")]), 8)) ELSE IF isShape \/ frag.k = "text" THEN N("[0,0,0,0,0,0,0,0]") ELSE SketchRadii(got, frag, RimEdge(frag), <<PosZero, PosZero, PosZero, PosZero>>)
      contours == IF isShape \/ isText THEN N("null") ELSE LET corner == <<LayoutNum(frag.x), LayoutNum(frag.y)>> IN SketchLoops(SketchContours(got, frag, RimEdge(frag), [i \in 1..3 |-> RimOuts(edged, <<N("border-box"), N("padding-box"), N("content-box")>>[i])] \o <<>>, corner))
      order == ViewOrder(got, frag, at, LAMBDA one : ViewStand(got, one))
      bare == <<<<N("key"), SketchKey(order)>>, <<N("quad"), SketchPlace(got, frag.node, frag)>>, <<N("size"), SketchSize(frag)>>,
                  <<N("groups"), SketchGroups(got, ups)>>, <<N("clips"), SketchClips(got, SketchNear(got, ups, frag.clip))>>, <<N("masks"), SketchList(IF ~isShaped \/ ~isPicture THEN masks ELSE masks \o ShapedMasks(got, node, ShapedEdges(got, frag).inner, FALSE, PathOrigin))>>, <<N("veils"), SketchList(ConcatMap(SketchInner(got, ups), LAMBDA up : SketchVeil(got, up)))>>, <<N("cover"), QuoteJSONString(cover)>>, <<N("color"), QuoteJSONString(IF ~isInk THEN IF ~isText \/ inkText = N("currentcolor") THEN Value(N("color")) ELSE inkText ELSE IF Value(N("fill")) = N("none") THEN N("transparent") ELSE IF Value(N("fill")) = N("currentcolor") THEN Value(N("color")) ELSE Value(N("fill")))>>>>
      paged == IF isShot THEN <<<<N("shot"), MorphShot(got, stands, fit, spot, view, LayoutValues(got, node))>>>> ELSE IF isHoused THEN LET box == <<Room(1, 2, 4), Room(2, 1, 3)>> IN IF NumIsZero(box[1]) \/ NumIsZero(box[2]) THEN <<>> ELSE <<<<N("page"), SketchHoused(s, element, request, SketchSpanned(request, box, fit, view), spot, view)>>>>
               ELSE IF frame = 0 \/ isBare \/ frag.k # "box" THEN <<>> ELSE <<<<N("page"), SketchFramed(s, frame, spot, view, LayoutValues(got, node)[N("-zoom")])>>>>
      \* How far a picture that overflows shows outside of its box's content (CSS Overflow 4 §3.1).
      reach == IF node.type = "pseudo" \/ ~isPicture THEN LayoutFlush ELSE IF fit \notin {N("none"), N("cover")} /\ spot = N("50% 50%") THEN LayoutFlush ELSE SketchReach(got, frag, Value)
      isApart == IF frag.k # "box" \/ isShape \/ isShaped \/ node.type = "pseudo" \/ (picture = N("null") /\ paged = <<>> /\ drawn = <<>>) THEN FALSE ELSE reach # LayoutFlush \/ ~ViewStartsLayer(got, node)
      common == bare \o <<<<N("alpha"), CssNumberText(IF isInk THEN VectorNumber(got, node, N("fill-opacity")) ELSE OneNum)>>>>
      framed == IF isShape \/ frag.k = "text" \/ isCollapsed THEN <<>> ELSE SketchFrame(got, edged, element, common, Value)
      told == IF isText THEN <<<<N("kind"), N("\"text\"")>>, <<N("letters"), QuoteJSONString(IF isFeatured \/ isOutlined THEN seen.letters ELSE letters)>>, <<N("advances"), IF frag.font.faces = <<>> /\ ~\E i \in DOMAIN letters : LayoutIsWide(letters[i]) \/ LayoutIsWidePair(letters, i) THEN N("[]") ELSE LET wide == IF isFeatured \/ isOutlined THEN seen.advances ELSE BidiAdvances(frag.font, letters) IN SketchNumbers([i \in DOMAIN wide |-> NumMul(LayoutNum(wide[i]), scale[1])] \o <<>>)>>, <<N("font"), QuoteJSONString((IF scale = <<OneNum, OneNum>> /\ size = OneNum THEN Value(N("font-size")) ELSE CssNumberText(NumMul(NumMul(CssPixelsOf(Value(N("font-size"))), size), scale[IF isAhem THEN 1 ELSE 2])) \o N("px")) \o <<32>> \o look)>>, <<N("rise"), CssNumberText(WebFieldOr(frag, "mount", LayoutNum(frag.font.rise)))>>, <<N("isAhem"), SketchTruth(isAhem)>>, <<N("isTall"), SketchTruth(ModeIsTall(frag.mode) /\ ~SketchRunsUp(frag))>>>>
                \o (IF scale[1] = scale[2] THEN <<>> ELSE <<<<N("stretch"), CssNumberText(NumDiv(scale[2], scale[1]))>>>>)
                \o (IF ~isOutlined THEN <<>> ELSE <<<<N("outlines"), FontContours(glyphs, CssPixelsOf(Value(N("font-size"))), scale, look, frag.font.up)>>>>)
                \o (IF ~isOutlined THEN <<>> ELSE IF frag.font.up = "none" THEN <<>> ELSE <<<<N("middle"), CssNumberText(LayoutNum(frag.font.ascent))>>>>)
                \o (IF SketchGap(frag, Value) = 0 THEN <<>> ELSE <<<<N("spacing"), CssNumberText(NumMul(LayoutNum(SketchGap(frag, Value)), scale[1]))>>>>)
                \o (IF "grown" \notin DOMAIN frag THEN <<>> ELSE <<<<N("blank"), CssNumberText(NumMul(LayoutNum(IF frag.isBack THEN 0 - frag.grown ELSE frag.grown), scale[1]))>>>>)
                \o (IF tones = <<>> THEN <<>> ELSE <<<<N("tones"), SketchList([i \in DOMAIN tones |-> SketchList([k \in DOMAIN tones[i] |-> QuoteJSONString(tones[i][k])] \o <<>>)] \o <<>>)>>>>)
              ELSE <<<<N("kind"), QuoteJSONString(IF node.type = "pseudo" THEN N("box") ELSE side)>>, <<N("fill"), QuoteJSONString(fill)>>, <<N("corner"), SketchNumbers(<<LayoutNum(frag.x), LayoutNum(frag.y)>>)>>, <<N("area"), QuoteJSONString(IF isShape THEN N("border-box") ELSE IF isLocal THEN N("padding-box") ELSE Value(N("background-clip")))>>, <<N("ground"), IF ~isLocal \/ Value(N("background-clip")) # N("content-box") THEN N("null") ELSE LET moored == SketchScrolled(frag, N("content-box")) IN SketchNumbers([i \in 1..4 |-> LayoutNum(moored[i])] \o <<>>)>>, <<N("contours"), contours>>, <<N("hole"), N("null")>>, <<N("radii"), radii>>, <<N("borders"), place[1]>>, <<N("paddings"), place[2]>>,
                <<N("styles"), IF isShape THEN N("[\"none\",\"none\",\"none\",\"none\"]") ELSE IF isCollapsed \/ isShaped \/ framed # <<>> \/ native # Absent THEN SketchFour(N("\"solid\"")) ELSE Sides(N("border-"), N("-style"))>>, <<N("colors"), IF isShape THEN N("[\"\",\"\",\"\",\"\"]") ELSE IF native # Absent THEN SketchFour(QuoteJSONString(native.ink)) ELSE IF isCollapsed \/ isShaped \/ framed # <<>> THEN SketchFour(N("\"transparent\"")) ELSE Sides(N("border-"), N("-color"))>>,
                <<N("backdrop"), backdrop>>, <<N("frame"), N("null")>>, <<N("content"), IF isApart THEN N("null") ELSE picture>>>> \o (IF isApart THEN <<>> ELSE paged) \o (IF side = N("root") THEN <<<<N("surface"), QuoteJSONString(SketchSurface(got, element))>>>> ELSE <<>>) \o <<
                <<N("rest"), QuoteJSONString((IF isShape \/ isShaped THEN <<>> ELSE IF ShapedIs(got, frag) THEN N("border-shape;") ELSE <<>>) \o IF isApart THEN <<>> ELSE drawn)>>>> \o (IF isShape \/ isShaped \/ ~SketchIsCut(got, node) THEN <<>> ELSE <<<<N("name"), QuoteJSONString(SketchGroupName(node))>>>>)
      framing == IF reach = LayoutFlush THEN (N("borders") :> place[1]) @@ (N("paddings") :> place[2]) @@ (N("radii") :> radii) @@ (N("contours") :> contours) ELSE N("paddings") :> SketchNumbers([i \in 1..4 |-> LayoutNum(reach[i])] \o <<>>)
      inside == IF ~isApart THEN <<>> ELSE <<SketchBare(got, node, common \o paged \o (IF reach = LayoutFlush THEN <<>> ELSE <<<<N("isOpen"), SketchTruth(TRUE)>>>>), SketchSpread(frag, [i \in 1..4 |-> IF reach = LayoutFlush THEN 0 ELSE reach[i] - LayoutInset(frag, i)]),
                  (N("key") :> SketchKey(IF ViewStartsLayer(got, node) THEN order \o <<0>> ELSE ViewWithLines(s, got, node, ViewStand(got, node)) \o <<0, at>>)) @@ framing @@ (N("content") :> picture) @@ (N("rest") :> QuoteJSONString(drawn)))>>
      solids == IF isAhem THEN letters ELSE <<>>
      glosses == IF "gloss" \in DOMAIN frag THEN GlossStyles(got, element, frag.gloss, Value(N("color"))) ELSE <<>>
      top == glosses[Len(glosses)]
      isInked == glosses # <<>> /\ (IF glosses = <<>> THEN FALSE ELSE top.isInked)
      cutters == IF ~isText \/ isInk THEN <<>> ELSE SketchCutters(got, node)
      traced == IF cutters = <<>> THEN common ELSE Append(common, <<N("cutters"), SketchList(cutters)>>)
      inked == IF ~isInked THEN traced ELSE [i \in DOMAIN traced |-> IF traced[i][1] = N("color") THEN <<traced[i][1], QuoteJSONString(top.ink)>> ELSE traced[i]] \o <<>>
      lines == SketchLines(got, frag, traced, IF isInked THEN QuoteJSONString(top.ink) ELSE Absent, <<0, 0>>, solids)
      glossed == [i \in DOMAIN glosses |-> SketchLinesOf(got, frag, common, Absent, <<0, 0>>, solids, <<glosses[i].line>>)] \o <<>>
      Lined(k) == lines[k] \o ConcatMap(glossed, LAMBDA own : own[k])
      row == IF (frag.isShut /\ (frag.w = 0 \/ ~isOutlined)) \/ letters = <<>> THEN <<>> ELSE IF isTraced THEN InkLetters(got, frag, node, bare) ELSE <<SketchObject(inked \o told)>> \o SketchDots(got, frag, traced \o told, letters, LET ink == Value(N("text-emphasis-color")) IN QuoteJSONString(IF isInked THEN top.ink ELSE IF ink = N("currentcolor") THEN Value(N("color")) ELSE ink), Value)
      shades == IF ~isText \/ isInk THEN <<>> ELSE SketchTextShadows(got, frag, common, IF row = <<>> THEN <<>> ELSE told, letters, solids, Value)
      Ground(gloss) == GlossGround(got, at, frag, common, gloss.fill) \o SketchTextShadows(got, frag, common, IF row = <<>> THEN <<>> ELSE told, letters, solids, LAMBDA prop : IF prop = N("text-shadow") THEN gloss.shadow ELSE IF prop = N("color") THEN gloss.ink ELSE Value(prop))
      \* What a filter works on even where the element shows nothing itself. An element without a size isn't rendered.
      isUnsized == IF ~isShape THEN FALSE ELSE IF name \in ShapeGeometry THEN ShapePieces(got, node, ShapeSpace(got, node).view) = <<>> ELSE name = N("image") /\ (frag.w = 0 \/ frag.h = 0)
      isFiltered == frag.k = "box" /\ FetchFind(FilterSeen(got, node, N("filter")), N("url("), 1) # 0
      base == IF ~isFiltered THEN <<>> ELSE <<SketchObject(bare \o <<<<N("alpha"), N("1")>>, <<N("kind"), N("\"shape\"")>>, <<N("outline"), InkOutline(FALSE, <<>>, <<>>)>>, <<N("paint"), N("{\"kind\":\"color\",\"color\":[0,0,0,0]}")>>>>)>>
      ringed == IF isShape /\ frag.k = "box" THEN SketchOutline(got, frag, at, common, Value) ELSE <<>>
  IN IF frag.k = "marker" \/ ViewIsAway(got, frag.node) \/ (isFiltered /\ isUnsized) THEN <<>>
     ELSE IF Value(N("visibility")) # N("visible") THEN base
     ELSE IF isShape /\ name \in SketchPlain THEN base \o ringed
     ELSE IF isShape /\ name \in SketchShapes THEN base \o InkRows(got, node, bare, OneNum, Own) \o ringed
     ELSE IF (IF isShape THEN name = N("use") /\ VectorIsKnown(got, node) ELSE FALSE) THEN base \o InkUse(got, node, bare, OneNum) \o ringed
     \* Letters of an unknown shape fill their whole boxes, so that the lines must be on them.
     ELSE IF isText THEN shades \o ConcatMap(glosses, Ground) \o (IF isAhem THEN Lined(1) \o row \o Lined(2) ELSE row \o Lined(1) \o Lined(2)) \o (IF "caret" \in DOMAIN frag THEN <<CaretRow(got, frag, common)>> ELSE <<>>)
     ELSE IF isShaped THEN SketchShadows(got, frag, common, Value, FALSE) \o ShapedGround(got, frag, element, common, masks, Value) \o SketchShadows(got, frag, common, Value, TRUE) \o <<SketchObject(common \o told)>> \o SketchOutline(got, frag, at, common, Value)
     ELSE (IF isShape THEN <<>> ELSE SketchShadows(got, frag, common, Value, FALSE)) \o <<SketchObject(common \o told)>> \o (IF isShape THEN <<>> ELSE SketchShadows(got, edged, common, Value, TRUE) \o framed \o SketchOutline(got, frag, at, common, Value)) \o (IF "rims" \in DOMAIN frag THEN SketchRims(got, frag, at, common) ELSE <<>>) \o (IF "decor" \in DOMAIN frag THEN SketchDecor(got, frag, common, Value) ELSE <<>>) \o (IF isShape \/ frag.k # "box" \/ node.type = "pseudo" \/ isBare THEN <<>> ELSE SketchGauge(got, frag, common, Value)) \o inside \o (IF glosses = <<>> THEN <<>> ELSE GlossWashes(got, frag, common, IF isApart THEN ViewWithLines(s, got, node, ViewStand(got, node)) \o <<0, at>> ELSE order, glosses))
\* The size that an image is drawn at in a content box, before "object-position" places it (CSS Images 3 §4.5).
SketchAspect(aspect) ==
  <<IF aspect[1] = 1 THEN N("fill") ELSE IF aspect[2] = 2 THEN N("cover") ELSE N("contain"),
    IF aspect[1] < 2 THEN N("0% 0%") ELSE CssNumberText(NumFromInt(50 * ((aspect[1] - 2) % 3))) \o N("% ") \o CssNumberText(NumFromInt(50 * ((aspect[1] - 2) \div 3))) \o <<37>>>>
SketchFramed(s, id, spot, view, zoom) ==
  LET isNear == NavSameOrigin(NavOriginAt(s, id), NavOriginAt(s, WebPageOfNode(s, WebPageAt(s, id).container)))
  IN N("{\"isGuarded\":") \o SketchTruth(~isNear) \o N(",\"size\":") \o SketchNumbers(CssViewSize(s, WebPageAt(s, id).document)) \o N(",\"scale\":") \o CssNumberText(zoom) \o N(",\"position\":") \o QuoteJSONString(spot) \o N(",\"view\":") \o SketchNumbers(view) \o N(",\"rows\":") \o Val(SketchOf(s, id)).value \o <<125>>
\* An SVG image that holds more than shapes, as a page that is as large as the image.
SketchHoused(s, element, request, size, spot, view) ==
  LET housed == VectorHoused(s, CanvasVector(s, element, request, size), size)
  IN N("{\"isGuarded\":false,\"size\":") \o SketchNumbers(size) \o N(",\"scale\":1,\"position\":") \o QuoteJSONString(spot) \o N(",\"view\":") \o SketchNumbers(view) \o N(",\"rows\":") \o Val(SketchOf(housed, Len(housed.realms))).value \o <<125>>
\* The canvas under a root whose color scheme isn't that of the element around its page, or nothing (CSS Color Adjustment 1 §2.4).
\* The page that a frame starts with has none either (https://github.com/w3c/csswg-drafts/issues/9624).
SketchSurface(got, root) ==
  LET container == IF WebIsActive(got.s, got.doc) THEN WebPageAt(got.s, WebPageOf(got.s, got.doc)).container ELSE Null
      outer == CssReadyFor(got.s, container, {})
      own == CssSchemeOf(got.s, got.cx, LayoutTarget(root))
      around == IF container = Null THEN 1 ELSE CssSchemeOf(outer.s, outer.cx, LayoutTarget(container))
  IN IF (IF container = Null THEN FALSE ELSE WebPageAt(got.s, WebPageOf(got.s, got.doc)).isInitial) THEN <<>> ELSE IF own = around THEN <<>> ELSE CssColorText(IF own = 2 THEN CssDarkColors[N("canvas")] ELSE CssNamedColors[N("canvas")])
SketchFitted(request, box, fit) ==
  LET ratio == request.data.ratio
      natural == CanvasSize(request, box)
      Whole(isCover) == IF ratio = Absent THEN box ELSE IF NumLess(NumDiv(box[1], box[2]), ratio) # isCover THEN <<box[1], NumDiv(box[1], ratio)>> ELSE <<NumMul(box[2], ratio), box[2]>>
  IN CASE fit = N("contain") -> Whole(FALSE) [] fit = N("cover") -> Whole(TRUE) [] fit = N("none") -> natural
       [] fit = N("scale-down") -> IF NumLess(Whole(FALSE)[1], natural[1]) THEN Whole(FALSE) ELSE natural [] OTHER -> box
\* The size that all of an image is drawn at where only the view of it is fitted.
SketchSpanned(request, box, fit, view) ==
  LET wide == NumMul(request.data.width, view[3])
      high == NumMul(request.data.height, view[4])
      shown == SketchFitted([request EXCEPT !.data = [width |-> wide, height |-> high, ratio |-> NumDiv(wide, high)] @@ @], box, fit)
  IN IF view = LayoutWholeView THEN SketchFitted(request, box, fit) ELSE <<NumDiv(shown[1], view[3]), NumDiv(shown[2], view[4])>>
\* What an SVG image draws, as shapes of edges like those of a canvas, or null where it needs more than those.
SketchDrawing(s, element, request, size) ==
  LET sides == <<IntegerMax(1, CanvasCeil(size[1])), IntegerMax(1, CanvasCeil(size[2]))>>
      ops == VectorPicture(s, [isInk |-> TRUE] @@ CanvasVector(s, element, request, size), size, sides[1], sides[2], N("srgb")).ops
      isShown == IF request.data = Absent \/ request.state = "broken" THEN FALSE ELSE request.data.isVector /\ NumLess(PosZero, size[1]) /\ NumLess(PosZero, size[2]) /\ VectorIsPlain(request.data.bytes)
  IN IF ~isShown THEN N("null") ELSE IF VectorMisses(ops) THEN N("null") ELSE InkDrawing(ops, size, <<NumFromInt(sides[1]), NumFromInt(sides[2])>>)
SketchObject(fields) == <<123>> \o JoinUnits([i \in DOMAIN fields |-> <<34>> \o fields[i][1] \o <<34, 58>> \o fields[i][2]] \o <<>>, <<44>>) \o <<125>>
\* Gap decorations, each as the left or the top border of a box.
SketchDecor(got, frag, common, Value(_)) ==
  LET way == frag.decor.way
      piece == IF "piece" \in DOMAIN frag THEN frag.piece ELSE <<0, frag.h>>
      whole == ModeSize(ModeBack(way), <<frag.w, piece[2]>>)
      base == ModeRect(way, 0, 0, whole[1], whole[2])
      hides == LayoutScrolls(LayoutValues(got, frag.node))
      inner == <<frag.node, frag.x + frag.border[4], frag.y + frag.border[1], frag.x + frag.w - frag.border[2], frag.y + frag.h - frag.border[3]>>
      Told(rule) ==
        LET rect == ModeRect(way, rule.x, rule.y, rule.w, rule.h)
            down == rect[2] - base[2] - piece[1]
            low == IF piece[1] = 0 THEN down ELSE LayoutMax(down, 0)
            high == IF piece[1] + frag.h >= piece[2] THEN down + rect[4] ELSE LayoutMin(down + rect[4], frag.h)
            isTop == (rule.axis = 2) # way.isCrossed
            own == [frag EXCEPT !.x = @ + rect[1] - base[1] - frag.scroll[1], !.y = @ + low - frag.scroll[2], !.w = rect[3], !.h = high - low, !.clip = IF hides THEN Append(@, inner) ELSE @]
            Side(value) == IF isTop THEN N("[") \o QuoteJSONString(value) \o N(",\"\",\"\",\"\"]") ELSE N("[\"\",\"\",\"\",") \o QuoteJSONString(value) \o N("]")
            wide == LayoutNum(IF isTop THEN own.h ELSE own.w)
            borders == SketchNumbers(IF isTop THEN <<wide, PosZero, PosZero, PosZero>> ELSE <<PosZero, PosZero, PosZero, wide>>)
        IN IF high <= low THEN <<>> ELSE <<SketchBare(got, frag.node, common, own, (N("borders") :> borders) @@ (N("styles") :> Side(rule.style)) @@ (N("colors") :> Side(rule.color)))>>
  IN ConcatMap(DecorRects(frag.decor, Value), Told)
\* Whether a fragment is the part of a table's own box around a caption, which paints nothing.
SketchIsAround(got, frag) == IF frag.k # "inline" THEN FALSE ELSE LayoutValues(got, frag.node)[N("display")] \in {N("table"), N("inline-table")}
\* Whether a cell has nothing in it, so that empty-cells hides its background and borders (CSS 2 §17.6.1.1).
SketchIsHollow(got, frag) ==
  IF frag.k # "box" THEN FALSE
  ELSE LayoutValues(got, frag.node)[N("display")] = N("table-cell") /\ RimValue(got, frag.node, N("empty-cells")) = N("hide") /\ RimValue(got, frag.node, N("border-collapse")) = N("separate")
       /\ ~\E i \in DOMAIN got.frags : got.frags[i].node # frag.node /\ frag.node \in Range(LayoutUps(got.s, got.frags[i].node))
SketchOf(s, id) ==
  LET held == MorphHeld(s, id)
      shown == GlossShown(EllipsisShown(Visited(ViewOf(s, WebPageAt(s, id).document))), id)
      known == IF shown.cx = Absent THEN <<>> ELSE shown.cx.known
      isMixed == \E target \in DOMAIN known : IF "values" \notin DOMAIN known[target] THEN FALSE ELSE IF N("mix-blend-mode") \notin DOMAIN known[target].values THEN FALSE ELSE known[target].values[N("mix-blend-mode")] # N("normal") \/ known[target].values[N("backdrop-filter")] # N("none")
      got == [isMixed |-> isMixed] @@ shown
  IN IF held # Absent THEN Ok(s, Str(held)) ELSE Ok(got.s, Str(SketchRows(got, {at \in DOMAIN got.frags : ~MorphHides(got, got.frags[at])})))
SketchRows(got, shown) ==
  SketchList(ConcatMap([at \in DOMAIN got.frags |-> at] \o <<>>, LAMBDA at : IF SkipAt(got, got.frags[at].node) # "none" \/ SketchIsAround(got, got.frags[at]) \/ SketchIsHollow(got, got.frags[at]) THEN <<>> ELSE IF at \notin shown THEN <<>> ELSE SketchFrag(got, at)))
