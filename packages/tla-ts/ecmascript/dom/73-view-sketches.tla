
\* What a page shows, as a list for a test runner that paints it: its boxes, borders and words with their places in the viewport, the
\* boxes that clip them, and their order. What only a renderer can draw is given by name, so that two pages can be compared.
SketchKinds == {N("img"), N("canvas"), N("video"), N("audio"), N("iframe"), N("object"), N("embed"), N("input"), N("select"), N("textarea"), N("meter"), N("progress")}
SketchShapes == {N("rect"), N("circle"), N("ellipse"), N("line"), N("polyline"), N("polygon"), N("path")}
SketchCovers == <<<<N("filter"), N("none")>>, <<N("mix-blend-mode"), N("normal")>>, <<N("backdrop-filter"), N("none")>>>>
SketchList(items) == <<91>> \o JoinUnits(items, <<44>>) \o <<93>>
SketchNumbers(items) == SketchList([i \in DOMAIN items |-> CssNumberText(items[i])] \o <<>>)
SketchPlace(got, node, frag) == SketchNumbers(ConcatMap(LayoutCorners(LayoutTurnOf(got, got.frags, node, Null), frag), LAMBDA point : point))
\* The values of some properties that aren't their initial ones, as text.
SketchUnusual(got, node, pairs) ==
  LET Told(pair) == LET text == RimValue(got, node, pair[1]) IN IF text = pair[2] \/ text = N("blur(0px)") THEN <<>> ELSE pair[1] \o <<58>> \o text \o <<59>> IN ConcatMap(pairs, Told)
SketchTurned(got, node, p) == LET turn == LayoutTurnOf(got, got.frags, node, Null) IN IF turn = Absent THEN p ELSE LayoutPointAt(turn, p[1], p[2])
\* A shape as the corners of its loops in the viewport. Own maps the shape's points to those of a page without its turns.
SketchPath(got, node, pieces, isEvenOdd, Own(_)) ==
  LET loops == PathSubpaths(pieces)
      Loop(loop) == SketchNumbers(ConcatMap(loop.points, LAMBDA p : SketchTurned(got, node, Own(p))))
  IN N("{\"isEvenOdd\":") \o SketchTruth(isEvenOdd) \o N(",\"loops\":") \o SketchList([i \in DOMAIN loops |-> Loop(loops[i])] \o <<>>) \o <<125>>
SketchShaped(frag, p) == LET offset == PathMinus(p, frag.at) IN PathAdd(<<LayoutNum(frag.x), LayoutNum(frag.y)>>, IF frag.turn # Absent THEN offset ELSE PathMapped(frag.lin, offset))
\* What clip-path leaves of an element, as a list that is empty without one.
SketchMask(got, node) ==
  LET isDrawn == RimIsDrawn(got.s, node)
      text == IF isDrawn THEN ShapeValue(got, node, N("clip-path")) ELSE LayoutValues(got, node)[N("clip-path")]
      own == RimFrags(got, node)
      tokens == CssNoSpace(CssTokensOf(text))
      shapes == SelectSeq(tokens, LAMBDA one : one.t = "function")
      words == SelectSeq(tokens, LAMBDA one : one.t = "ident")
      box == RimBox(got, node, IF isDrawn THEN ShapeSpace(got, node).view ELSE <<PosZero, PosZero>>, IF words = <<>> THEN N("border-box") ELSE WebLower(words[1].v))
      edge == RimBox(got, node, <<PosZero, PosZero>>, N("border-box"))
      outs == <<NumSub(edge[2], box[2]), NumSub(box[3], edge[3]), NumSub(box[4], edge[4]), NumSub(edge[1], box[1])>>
      shape == IF shapes # <<>> THEN RimShape(shapes[1], box, IF isDrawn THEN OneNum ELSE LayoutValues(got, node)[N("-zoom")])
               ELSE [pieces |-> PathPieces(RimCorners(<<PosZero, PosZero>> \o RimSize(box), IF isDrawn THEN RimSquare ELSE RimGrown(RimRadii(got, node, RimSize(edge)), RimSize(edge), outs))), isEvenOdd |-> FALSE]
      Own(p) == LET at == IF shapes # <<>> THEN p ELSE PathAdd(p, <<box[1], box[2]>>) IN IF isDrawn THEN SketchShaped(own[1], at) ELSE at
  IN IF text = N("none") \/ ShapeUrl(text) # <<>> \/ own = <<>> THEN <<>> ELSE <<SketchPath(got, node, shape.pieces, shape.isEvenOdd, Own)>>
SketchClipUrl(got, node) == LET text == LayoutValues(got, node)[N("clip-path")] IN IF ShapeUrl(text) = <<>> THEN <<>> ELSE N("clip-path:") \o text \o <<59>>
\* The radii of the corners of a node's box whose edges lie outside its border edges by some amounts.
SketchRadii(got, node, edge, outs) == LET pairs == IF WebState(got.s).hasRims THEN RimRadii(got, node, RimSize(edge)) ELSE RimSquare IN SketchNumbers(ConcatMap(IF pairs = RimSquare THEN pairs ELSE RimGrown(pairs, RimSize(edge), outs), LAMBDA pair : pair))
SketchCurves(got, node) == IF ~WebState(got.s).hasRims THEN <<>> ELSE (IF RimIsRound(RimSquare, RimCurves(got, node)) /\ \A i \in 1..4 : RimCurves(got, node)[i] = OneNum THEN <<>> ELSE N("corner-shape;")) \o (IF RimBorder(got, node) = <<>> THEN <<>> ELSE N("border-shape;"))
SketchClip(got, clip) ==
  LET box == [x |-> clip[2], y |-> clip[3], w |-> clip[4] - clip[2], h |-> clip[5] - clip[3]]
      own == IF clip[1] = Null THEN <<>> ELSE RimFrags(got, clip[1])
      edge == RimEdge(own[1])
      isRound == own # <<>> /\ clip[2] > 0 - (LayoutLimit \div 2) /\ clip[3] > 0 - (LayoutLimit \div 2) /\ (IF own = <<>> THEN FALSE ELSE ~RimIsDrawn(got.s, clip[1]))
      outs == <<NumSub(edge[2], LayoutNum(clip[3])), NumSub(LayoutNum(clip[4]), edge[3]), NumSub(LayoutNum(clip[5]), edge[4]), NumSub(edge[1], LayoutNum(clip[2]))>>
  IN N("{\"quad\":") \o SketchPlace(got, clip[1], box) \o N(",\"size\":") \o SketchNumbers(<<LayoutNum(box.w), LayoutNum(box.h)>>) \o N(",\"radii\":") \o (IF isRound THEN SketchRadii(got, clip[1], edge, outs) ELSE N("[0,0,0,0,0,0,0,0]")) \o <<125>>
SketchTruth(isSo) == IF isSo THEN N("true") ELSE N("false")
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
        ELSE SketchPiece(got, at, IF RimValue(got, frag.node, N("background-image")) = N("none") THEN is @@ frag ELSE [frag EXCEPT !.clip = Append(@, <<frag.node, is.x, is.y, is.x + is.w, is.y + is.h>>)])
  IN IF "ground" \in DOMAIN frag THEN ConcatMap(ground.cells, Piece) ELSE SketchPiece(got, at, frag)
SketchPiece(got, at, frag) ==
  LET s == got.s
      node == IF frag.k = "text" /\ frag.node.type # "pseudo" THEN ViewTaker(s, frag) ELSE frag.node
      element == LayoutElement(node)
      isShape == "lin" \in DOMAIN frag
      isText == frag.k = "text"
      worn == IF "worn" \in DOMAIN frag THEN frag.worn ELSE Absent
      Value(name) == IF (IF worn = Absent THEN FALSE ELSE name \in DOMAIN worn) THEN worn[name] ELSE IF isShape \/ (isText /\ ShapeLocal(s, element) # <<>>) THEN ShapeValue(got, node, name) ELSE RimValue(got, node, name)
      ups == LayoutUps(s, node)
      alpha == WebFold(LAMBDA product, up : NumMul(product, MatrixFactor(CssTokensOf(LayoutValues(got, up)[N("opacity")])[1])), OneNum, ups)
      cover == ConcatMap(ups, LAMBDA up : SketchUnusual(got, up, SketchCovers) \o SketchClipUrl(got, up) \o SketchMaskUrl(got, up))
      \* A fragment that a line break or the order of its text cut off has no border on that side.
      IsCut(i) == LET way == Value(N("writing-mode")) IN i \in {IF ~frag.ends[1] THEN IF way = N("horizontal-tb") THEN 4 ELSE IF way = N("sideways-lr") THEN 3 ELSE 1 ELSE 0, IF ~frag.ends[2] THEN IF way = N("horizontal-tb") THEN 2 ELSE IF way = N("sideways-lr") THEN 1 ELSE 3 ELSE 0}
      Rims == [i \in 1..4 |-> LET Of(part) == Value(N("border-") \o LayoutSides[i] \o part) IN IF Of(N("-style")) \in {N("none"), N("hidden")} \/ IsCut(i) THEN PosZero ELSE CssPixelsOf(Of(N("-width")))] \o <<>>
      Insets == [i \in 1..4 |-> LET one == N("padding-") \o LayoutSides[i] IN CssPixelsOf(ViewUsed(got, frag.node, one, Value(one)))] \o <<>>
      Sides(kind, end) == SketchList([i \in 1..4 |-> QuoteJSONString(Value(kind \o LayoutSides[i] \o end))] \o <<>>)
      name == O(s, element).slots.local
      stands == IF "stands" \in DOMAIN frag THEN frag.stands ELSE Absent
      isPainted == IF stands = Absent THEN FALSE ELSE stands.k = "paint"
      request == IF stands # Absent THEN StandRequest(got, stands) ELSE ImageOf(s, element).current
      hasRequest == ~isPainted /\ (stands # Absent \/ name = N("img"))
      source == IF isPainted THEN <<>> ELSE IF hasRequest THEN SketchUrl(request) ELSE IF name = N("canvas") THEN CanvasUrl(s, element) ELSE WebAttrOf(s, element, N("src")) \o WebAttrOf(s, element, N("value"))
      isBare == SkipOf(LayoutValues(got, node), N("-skips")) \in {"hidden", "auto"}
      isPicture == ~isBare /\ (stands # Absent \/ (name \in {N("img"), N("canvas")} /\ node.type # "pseudo"))
      drawn == CASE node.type = "pseudo" \/ isBare -> <<>> [] isShape -> IF name \in SketchShapes \cup {N("svg"), <<103>>} /\ (Value(N("stroke")) = N("none") \/ name \notin SketchShapes) THEN <<>> ELSE name \o <<58>> \o Value(N("fill")) \o Value(N("stroke"))
                 [] name \in SketchKinds /\ ~isPicture -> name \o <<58>> \o source [] OTHER -> <<>>
      Texts(fields) == <<123>> \o JoinUnits([i \in DOMAIN fields |-> <<34>> \o fields[i][1] \o <<34, 58>> \o QuoteJSONString(fields[i][2])] \o <<>>, <<44>>) \o <<125>>
      Room(i, one, other) == LayoutNum(LayoutMax((IF i = 1 THEN frag.w ELSE frag.h) - frag.border[one] - frag.border[other] - frag.padding[one] - frag.padding[other], 0))
      drawing == IF ~hasRequest \/ frag.k # "box" THEN N("null") ELSE LET box == <<Room(1, 2, 4), Room(2, 1, 3)>> IN IF request.data = Absent \/ NumIsZero(box[1]) \/ NumIsZero(box[2]) THEN N("null") ELSE SketchDrawing(s, element, request, SketchFitted(request, box, Value(N("object-fit"))))
      picture == IF isShape \/ isText \/ ~isPicture THEN N("null") ELSE IF (IF stands = Absent \/ isPainted THEN FALSE ELSE request.data = Absent) THEN N("null")
                 ELSE SketchObject(<<<<N("source"), QuoteJSONString(source)>>, <<N("paint"), QuoteJSONString(IF isPainted THEN stands.paint ELSE <<>>)>>, <<N("fit"), QuoteJSONString(Value(N("object-fit")))>>, <<N("position"), QuoteJSONString(Value(N("object-position")))>>, <<N("drawing"), drawing>>>>)
      backdrop == IF isShape \/ isText THEN N("null") ELSE IF Value(N("background-image")) = N("none") THEN N("null") ELSE SketchBackdrop(got, frag, element, N("background-"), Value)
      isCollapsed == Value(N("border-collapse")) = N("collapse") /\ Value(N("display")) \in {N("table"), N("inline-table"), N("table-cell")}
      fill == IF isShape THEN IF name \in SketchShapes THEN Value(N("fill")) ELSE N("transparent") ELSE Value(N("background-color"))
      place == IF frag.k = "box" /\ ~isShape THEN <<SketchNumbers([i \in 1..4 |-> LayoutNum(frag.border[i])] \o <<>>), SketchNumbers([i \in 1..4 |-> LayoutNum(frag.padding[i])] \o <<>>)>> ELSE IF frag.k = "inline" THEN <<SketchNumbers(Rims), SketchNumbers(Insets)>> ELSE <<N("[0,0,0,0]"), N("[0,0,0,0]")>>
      given == SubSeq(frag.told, frag.from, frag.to - 1)
      cased == CasingOf(frag.told, frag.case, CasingLanguage(s, frag.node), FALSE, ~frag.isShut)
      cast == IF frag.case = N("none") THEN given ELSE CasingJoined(cased, frag.from, frag.to - 1)
      mark == IF ~isText THEN <<>> ELSE IF frag.hyphen = 0 THEN <<>> ELSE BreakHyphen(Value(N("hyphenate-character")))
      letters == IF frag.isBack THEN mark \o BidiShown(cast) ELSE cast \o mark
      isAhem == FetchFind(WebLower(Value(N("font-family"))), N("ahem"), 1) # 0
      Own(p) == SketchShaped(frag, p)
      outline == IF isShape /\ name \in SketchShapes THEN SketchPath(got, node, ShapePieces(got, node, ShapeSpace(got, node).view), ShapeValue(got, node, N("fill-rule")) = N("evenodd"), Own) ELSE N("null")
      radii == IF isShape \/ frag.k = "text" THEN N("[0,0,0,0,0,0,0,0]") ELSE SketchRadii(got, node, RimEdge(frag), <<PosZero, PosZero, PosZero, PosZero>>)
      side == IF element = WebDocumentElement(s, got.doc) THEN N("root") ELSE IF element = WebBody(s, got.doc) THEN N("body") ELSE N("box")
      order == ViewOrder(got, frag, at)
      common == <<<<N("key"), SketchNumbers([i \in DOMAIN order |-> NumFromInt(order[i])] \o <<>>)>>, <<N("quad"), SketchPlace(got, frag.node, frag)>>, <<N("size"), SketchNumbers(<<LayoutNum(frag.w), LayoutNum(frag.h)>>)>>,
                  <<N("clips"), SketchList([i \in DOMAIN frag.clip |-> SketchClip(got, frag.clip[i])] \o <<>>)>>, <<N("alpha"), CssNumberText(alpha)>>, <<N("masks"), SketchList(ConcatMap(ups, LAMBDA up : SketchMask(got, up)))>>, <<N("veils"), SketchList(ConcatMap(ups, LAMBDA up : SketchVeil(got, up)))>>, <<N("cover"), QuoteJSONString(cover)>>, <<N("color"), QuoteJSONString(Value(N("color")))>>>>
      framed == IF isShape \/ frag.k = "text" \/ isCollapsed THEN <<>> ELSE SketchFrame(got, frag, element, common, Value)
      told == IF isText THEN <<<<N("kind"), N("\"text\"")>>, <<N("letters"), QuoteJSONString(letters)>>, <<N("advances"), IF frag.font.faces = <<>> THEN N("[]") ELSE LET wide == BidiAdvances(frag.font, letters) IN SketchNumbers([i \in DOMAIN wide |-> LayoutNum(wide[i])] \o <<>>)>>, <<N("font"), QuoteJSONString(Value(N("font-size")) \o <<32>> \o Value(N("font-weight")) \o <<32>> \o Value(N("font-style")))>>, <<N("isAhem"), SketchTruth(isAhem)>>, <<N("isTall"), SketchTruth(ModeIsTall(frag.mode))>>>>
              ELSE <<<<N("kind"), QuoteJSONString(IF node.type = "pseudo" THEN N("box") ELSE side)>>, <<N("fill"), QuoteJSONString(fill)>>, <<N("area"), QuoteJSONString(IF isShape THEN N("border-box") ELSE Value(N("background-clip")))>>, <<N("radii"), radii>>, <<N("outline"), outline>>, <<N("borders"), place[1]>>, <<N("paddings"), place[2]>>,
                <<N("styles"), IF isShape THEN N("[\"none\",\"none\",\"none\",\"none\"]") ELSE IF isCollapsed \/ framed # <<>> THEN SketchFour(N("\"solid\"")) ELSE Sides(N("border-"), N("-style"))>>, <<N("colors"), IF isShape THEN N("[\"\",\"\",\"\",\"\"]") ELSE IF isCollapsed \/ framed # <<>> THEN SketchFour(N("\"transparent\"")) ELSE Sides(N("border-"), N("-color"))>>,
                <<N("backdrop"), backdrop>>, <<N("frame"), N("null")>>, <<N("content"), picture>>,
                <<N("rest"), QuoteJSONString((IF isShape THEN <<>> ELSE SketchCurves(got, node)) \o drawn)>>>>
      lines == SketchLines(got, frag, common)
      row == IF frag.isShut \/ letters = <<>> THEN <<>> ELSE <<SketchObject(common \o told)>>
  IN IF frag.k = "marker" \/ Value(N("visibility")) # N("visible") THEN <<>>
     \* Letters of an unknown shape fill their whole boxes, so that the lines must be on them.
     ELSE IF isText THEN IF isAhem THEN lines[1] \o row \o lines[2] ELSE row \o lines[1] \o lines[2]
     ELSE (IF isShape THEN <<>> ELSE SketchShadows(got, frag, common, Value, FALSE)) \o <<SketchObject(common \o told)>> \o (IF isShape THEN <<>> ELSE SketchShadows(got, frag, common, Value, TRUE) \o framed \o SketchOutline(got, frag, at, common, Value)) \o (IF "rims" \in DOMAIN frag THEN SketchRims(got, frag, at, common) ELSE <<>>) \o (IF "decor" \in DOMAIN frag THEN SketchDecor(got, frag, common, Value) ELSE <<>>)
\* The size that an image is drawn at in a content box, before "object-position" places it (CSS Images 3 §4.5).
SketchFitted(request, box, fit) ==
  LET ratio == request.data.ratio
      natural == CanvasSize(request, box)
      Whole(isCover) == IF ratio = Absent THEN box ELSE IF NumLess(NumDiv(box[1], box[2]), ratio) # isCover THEN <<box[1], NumDiv(box[1], ratio)>> ELSE <<NumMul(box[2], ratio), box[2]>>
  IN CASE fit = N("contain") -> Whole(FALSE) [] fit = N("cover") -> Whole(TRUE) [] fit = N("none") -> natural
       [] fit = N("scale-down") -> IF NumLess(Whole(FALSE)[1], natural[1]) THEN Whole(FALSE) ELSE natural [] OTHER -> box
\* What an SVG image draws, as shapes of edges like those of a canvas, or null where it needs more than plain colors.
SketchDrawing(s, element, request, size) ==
  LET sides == <<IntegerMax(1, CanvasCeil(size[1])), IntegerMax(1, CanvasCeil(size[2]))>>
      text == WebUtf8Decode(request.data.bytes)
      isKnown == \A word \in {N("<text"), N("<image"), N("<pattern"), N("filter"), N("mask"), N("clip-path"), N("<foreignObject")} : FetchFind(text, word, 1) = 0
      ops == VectorPicture(s, CanvasVector(s, element, request, size), size, sides[1], sides[2], N("srgb")).ops
      Shape(shape) == <<<<N("isEvenOdd"), SketchTruth(shape.isEvenOdd)>>, <<N("edges"), SketchList([i \in DOMAIN shape.edges |-> LET edge == shape.edges[i] IN SketchNumbers(<<edge.top, edge.bottom, edge.x, edge.run, NumFromInt(edge.way)>>)] \o <<>>)>>>>
      Drawn(op) == LET octets == CanvasOctets(op.paint.c) IN SketchObject(Shape(op.shape) \o <<<<N("color"), SketchNumbers([i \in 1..4 |-> NumFromInt(octets[i])] \o <<>>)>>, <<N("alpha"), CssNumberText(op.alpha)>>>>)
      isShown == IF request.data = Absent \/ request.state = "broken" THEN FALSE ELSE request.data.isVector /\ NumLess(PosZero, size[1]) /\ NumLess(PosZero, size[2]) /\ isKnown
  IN IF ~isShown THEN N("null") ELSE IF \E i \in DOMAIN ops : ops[i].paint.k # "color" THEN N("null")
     ELSE SketchObject(<<<<N("size"), SketchNumbers(size)>>, <<N("pixels"), SketchNumbers(<<NumFromInt(sides[1]), NumFromInt(sides[2])>>)>>, <<N("shapes"), SketchList([i \in DOMAIN ops |-> Drawn(ops[i])] \o <<>>)>>>>)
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
  LET got == EllipsisShown(ViewOf(s, WebPageAt(s, id).document))
  IN Ok(got.s, Str(SketchList(ConcatMap([at \in DOMAIN got.frags |-> at] \o <<>>, LAMBDA at : IF SkipAt(got, got.frags[at].node) # "none" \/ SketchIsAround(got, got.frags[at]) \/ SketchIsHollow(got, got.frags[at]) THEN <<>> ELSE SketchFrag(got, at)))))
