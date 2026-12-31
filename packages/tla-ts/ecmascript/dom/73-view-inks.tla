
\* What the shapes of a page paint (SVG 2 §13), with their strokes, gradients and patterns, and the clipping paths and masks that hide parts of
\* elements (CSS Masking 1 §5 and §6), for the test runner that paints a page.
\* Whether an element is one of an SVG image, whose user space its references are about.
InkIsShape(got, node) == RimIsDrawn(got.s, node) \/ (IF node.type = "pseudo" THEN FALSE ELSE ShapeLocal(got.s, node) = N("foreignObject"))
\* The matrix from the coordinates of an element to those of the viewport.
InkWhole(got, node) ==
  LET turn == LayoutTurnOf(got, got.frags, node, Null)
      frag == RimFrags(got, node)[1]
      moved == MatrixMove(LayoutNum(frag.x), LayoutNum(frag.y), PosZero)
      own == IF ~InkIsShape(got, node) THEN moved
             ELSE MatrixTimes(moved, MatrixTimes(frag.lin, MatrixMove(NumNeg(frag.at[1]), NumNeg(frag.at[2]), PosZero)))
  IN IF turn = Absent THEN own ELSE MatrixTimes(turn, own)
\* What percentages in user space are of. No draft tells it for a box of CSS, for which browsers take its own size.
InkView(got, node) == IF InkIsShape(got, node) THEN ShapeSpace(got, node).view ELSE LET box == InkBox(got, node, Absent) IN <<NumSub(box[3], box[1]), NumSub(box[4], box[2])>>
\* The box that objectBoundingBox is about. That of an element in several boxes holds them all.
InkBox(got, node, view) ==
  IF InkIsShape(got, node) THEN ShapeBoxIn(got, node, view, MatrixIdentity, ShapeHow)
  ELSE LET frags == RimFrags(got, node)
           edge == RimEdge(frags[1])
           whole == WebFold(LAMBDA acc, frag : PathUnion(acc, RimEdge(frag)), edge, Tail(frags))
       IN <<NumSub(whole[1], edge[1]), NumSub(whole[2], edge[2]), NumSub(whole[3], edge[1]), NumSub(whole[4], edge[2])>>
InkImage == [isInk |-> TRUE] @@ CanvasImage(1, 1, CanvasPlain)

\* Shapes of edges, paints and drawings as the runner reads them.
InkShape(shape) == <<<<N("isEvenOdd"), SketchTruth(shape.isEvenOdd)>>, <<N("edges"), SketchList([i \in DOMAIN shape.edges |-> LET edge == shape.edges[i] IN SketchNumbers(<<edge.top, edge.bottom, edge.x, edge.run, NumFromInt(edge.way)>>)] \o <<>>)>>>>
InkColor(p) == LET octets == CanvasOctets(p) IN SketchNumbers([i \in 1..4 |-> NumFromInt(octets[i])] \o <<>>)
InkPaint(paint) ==
  LET Kind(word) == <<N("kind"), QuoteJSONString(word)>>
      inverse == <<N("inverse"), SketchNumbers(paint.inverse.m)>>
      Stop(stop) == SketchNumbers(<<stop.at>> \o [i \in 1..3 |-> NumMul(stop.c[i], CanvasByte)] \o <<stop.alpha>>)
      size == <<NumFromInt(paint.image.width), NumFromInt(paint.image.height)>>
      \* A paint whose space is squeezed flat has no color anywhere.
      isFlat == paint.k \notin {"color", "unknown"} /\ (IF paint.k \in {"color", "unknown"} THEN FALSE ELSE \E i \in DOMAIN paint.inverse.m : ~NumIsFinite(paint.inverse.m[i]))
  IN CASE isFlat -> SketchObject(<<Kind(N("color")), <<N("color"), N("[0,0,0,0]")>>>>)
       [] paint.k = "color" -> SketchObject(<<Kind(N("color")), <<N("color"), InkColor(paint.c)>>>>)
       [] paint.k = "unknown" -> SketchObject(<<Kind(N("unknown")), <<N("what"), QuoteJSONString(paint.what)>>>>)
       [] paint.k = "image" /\ "source" \in DOMAIN paint -> SketchObject(<<Kind(N("picture")), inverse, <<N("size"), SketchNumbers(size)>>, <<N("source"), QuoteJSONString(paint.source)>>>>)
       [] paint.k = "image" /\ (IF paint.k = "image" THEN VectorMisses(paint.image.ops) ELSE FALSE) -> SketchObject(<<Kind(N("unknown")), <<N("what"), QuoteJSONString(N("a picture in an SVG image"))>>>>)
       [] paint.k = "image" -> SketchObject(<<Kind(N("image")), inverse, <<N("isRepeated"), SketchTruth(paint.repeats[1])>>, <<N("drawing"), InkDrawing(paint.image.ops, size, size)>>>>)
       [] OTHER -> SketchObject(<<Kind(IF paint.k = "linear" THEN N("linear") ELSE N("radial")), inverse, <<N("from"), SketchNumbers(paint.from)>>, <<N("to"), SketchNumbers(paint.to)>>, <<N("start"), CssNumberText(paint.start)>>, <<N("end"), CssNumberText(paint.end)>>,
                                <<N("spread"), QuoteJSONString(paint.spread)>>, <<N("stops"), SketchList([i \in DOMAIN paint.stops |-> Stop(paint.stops[i])] \o <<>>)>>>>)
InkCut(clip) ==
  IF "any" \notin DOMAIN clip THEN SketchObject(InkShape(clip))
  ELSE SketchObject(<<<<N("any"), SketchList([i \in DOMAIN clip.any |-> SketchList([k \in DOMAIN clip.any[i] |-> InkCut(clip.any[i][k])] \o <<>>)] \o <<>>)>>>>)
InkDrawing(ops, size, pixels) ==
  LET Drawn(op) == SketchObject(InkShape(op.shape) \o <<<<N("paint"), InkPaint(op.paint)>>, <<N("alpha"), CssNumberText(op.alpha)>>, <<N("clips"), SketchList([i \in DOMAIN op.clips |-> InkCut(op.clips[i])] \o <<>>)>>>>)
  IN SketchObject(<<<<N("size"), SketchNumbers(size)>>, <<N("pixels"), SketchNumbers(pixels)>>, <<N("shapes"), SketchList([i \in DOMAIN ops |-> Drawn(ops[i])] \o <<>>)>>>>)

\* What fills or strokes a shape, or a paint that isn't known where text or other images are in it.
InkOf(got, node, name) ==
  LET text == ShapeValue(got, node, name)
      own == TextOwner(got, node)
      server == IF ShapeUrl(text) = <<>> THEN Null ELSE ShapeReferent(got.s, node, ShapeUrl(text))
      isPattern == ShapeLocal(got.s, server) = N("pattern")
  IN IF isPattern /\ ~\A one \in Range(VectorServers(got, server, {N("pattern")}, <<>>)) : VectorIsKnown(got, one) THEN [k |-> "unknown", what |-> N("a pattern of text or images")]
     ELSE VectorPaint(got, node, ShapeSpace(got, own).view, InkWhole(got, own), name, InkImage)
\* What a use element shows and a shape's markers, as drawings in the coordinates of the viewport.
InkSheet == [InkImage EXCEPT !.width = 16384, !.height = 16384]
InkUse(got, node, common, alpha) == InkDrawn(VectorUse(got, node, ShapeSpace(got, node).view, InkWhole(got, node), {}, InkSheet), common, alpha)
\* Whether the outlines and paints of an element's letters are known, and the ones of a fragment of it, as a drawing.
InkIsText(got, node) ==
  LET IsOf(name) == LET ink == InkOf(got, node, name) IN IF ink = Absent THEN TRUE ELSE ink.k # "unknown" IN
  TextIsShaped(got, ShapeTextRoot(got.s, node)) /\ IsOf(N("fill")) /\ IsOf(N("stroke"))
InkLetters(got, frag, node, common) ==
  LET root == ShapeTextRoot(got.s, node)
      space == ShapeSpace(got, root)
      whole == InkWhole(got, root)
      host == ShapeHost(got, root, space.m)
      letters == SelectSeq(TextShapes(got, root, space.view), LAMBDA one : one.node = frag.node /\ one.at + 1 >= frag.from /\ one.at + 1 < frag.to)
  IN InkDrawn(TextInks(got, letters, space.view, whole, IF CanvasIsFlat(host) THEN whole ELSE MatrixTimes(whole, MatrixInverse(host)), InkSheet), common, OneNum)
InkDrawn(ops, common, alpha) ==
  LET size == <<NumFromInt(16384), NumFromInt(16384)>>
      Corners(box) == SketchNumbers(ConcatMap(CanvasCorners(box[1], box[2], NumSub(box[3], box[1]), NumSub(box[4], box[2])), LAMBDA p : p))
      boxes == [i \in DOMAIN ops |-> LET box == ops[i].shape.box IN <<NumFromInt(box[1]), NumFromInt(box[2]), NumFromInt(box[1] + box[3]), NumFromInt(box[2] + box[4])>>] \o <<>>
      whole == WebFold(PathUnion, Absent, boxes)
      place == <<<<N("quad"), Corners(whole)>>, <<N("size"), SketchNumbers(<<NumSub(whole[3], whole[1]), NumSub(whole[4], whole[2])>>)>>>>
      kept == SelectSeq(common, LAMBDA field : field[1] \notin {N("quad"), N("size")})
      paint == SketchObject(<<<<N("kind"), N("\"image\"")>>, <<N("inverse"), SketchNumbers(MatrixIdentity.m)>>, <<N("isRepeated"), N("false")>>, <<N("drawing"), InkDrawing(ops, size, size)>>>>)
  IN IF ops = <<>> THEN <<>> ELSE <<SketchObject(kept \o place \o <<<<N("alpha"), CssNumberText(alpha)>>, <<N("kind"), N("\"shape\"")>>, <<N("outline"), InkOutline(FALSE, [i \in DOMAIN boxes |-> Corners(boxes[i])] \o <<>>, <<>>)>>, <<N("paint"), paint>>>>)>>
InkRows(got, node, common, alpha, Own(_)) ==
  LET space == ShapeSpace(got, node)
      view == space.view
      pieces == ShapePieces(got, node, view)
      isFixed == ShapeIsFixed(got, node)
      filled == SketchPath(got, node, pieces, ShapeValue(got, node, N("fill-rule")) = N("evenodd"), Own)
      host == ShapeHost(got, node, space.m)
      back == MatrixInverse(host)
      m == (IF isFixed THEN MatrixTimes(InkWhole(got, node), back) ELSE InkWhole(got, node)).m
      lines == IF isFixed /\ CanvasIsFlat(host) THEN <<>>
               ELSE CanvasStrokeLines(PathSubpaths(IF isFixed THEN PathMappedAll(host, pieces) ELSE pieces), ShapeStroke(got, node, view), MathMax2(MathHypot(<<m[1], m[2]>>), MathHypot(<<m[5], m[6]>>)))
      Loop(line) == SketchNumbers(ConcatMap(CanvasTurned(line), LAMBDA p : SketchTurned(got, node, Own(IF isFixed THEN PathMapped(back, p) ELSE p))))
      stroked == InkOutline(FALSE, [i \in DOMAIN lines |-> Loop(lines[i])] \o <<>>, <<>>)
      Row(outline, paint, share) ==
        IF paint = Absent THEN <<>> ELSE <<SketchObject(common \o <<<<N("alpha"), CssNumberText(NumMul(alpha, VectorNumber(got, node, share)))>>, <<N("kind"), N("\"shape\"")>>, <<N("outline"), outline>>, <<N("paint"), InkPaint(paint)>>>>)>>
      fill == Row(filled, InkOf(got, node, N("fill")), N("fill-opacity"))
      stroke == IF ShapeIsStroked(got, node) THEN Row(stroked, InkOf(got, node, N("stroke")), N("stroke-opacity")) ELSE <<>>
      areKnown == \A one \in Range(MarkersOf(got, node)) \ {Null} : VectorIsKnown(got, one)
      markers == IF areKnown THEN InkDrawn(VectorMarkers(got, node, view, InkWhole(got, node), {}, InkSheet), common, alpha) ELSE Row(filled, [k |-> "unknown", what |-> N("the text or images in markers")], N("fill-opacity"))
  IN ConcatMap(VectorOrder(got, node), LAMBDA part : IF part = N("fill") THEN fill ELSE IF part = N("stroke") THEN stroke ELSE markers)

\* Outlines are loops of points in the viewport, with the masks that cut them.
InkOutline(isEvenOdd, loops, masks) == InkArea(isEvenOdd, FALSE, loops, masks)
\* An outline that holds the points in its loops, or the ones outside of them.
InkArea(isEvenOdd, isOutside, loops, masks) == SketchObject(<<<<N("isEvenOdd"), SketchTruth(isEvenOdd)>>, <<N("isOutside"), SketchTruth(isOutside)>>, <<N("loops"), SketchList(loops)>>, <<N("masks"), SketchList(masks)>>>>)
\* What the clipPath element of an element leaves of it, as masks. Each is a list of outlines, of which one must hold a point. Within has the
\* elements that the reference is in.
InkClips(got, node, clip, view, m, within) ==
  LET own == InkBox(got, node, view)
      isBoxed == SmilSeen(got.s, clip, N("clipPathUnits")) = N("objectBoundingBox")
      inner == MatrixTimes(IF isBoxed THEN MatrixTimes(m, VectorUnit(own)) ELSE m, ShapeTurn(got, clip, view))
      Next(one) == ShapeReferent(got.s, one, ShapeUrl(ShapeValue(got, one, N("clip-path"))))
      Nested(one, matrix) == IF ShapeValue(got, one, N("clip-path")) = N("none") THEN <<>> ELSE IF ShapeLocal(got.s, Next(one)) # N("clipPath") \/ Next(one) \in within THEN <<>> ELSE InkClips(got, node, Next(one), view, matrix, within \cup {Next(one)})
      Drawn(kid) ==
        LET use == IF ShapeLocal(got.s, kid) = N("use") THEN ShapeUse(got, kid, view, {}) ELSE [of |-> kid, m |-> MatrixIdentity, view |-> view]
            matrix == MatrixTimes(inner, ShapeTurn(got, kid, view))
            \* A use element in a clipping path refers to a shape itself (CSS Masking 1 §5.1).
            pieces == IF use = Absent THEN <<>> ELSE IF ShapeLocal(got.s, use.of) \notin ShapeGeometry \cup {N("text")} THEN <<>> ELSE PathMappedAll(MatrixTimes(matrix, use.m), TextOrShape(got, use.of, use.view))
            loops == PathSubpaths(pieces)
        IN IF use = Absent THEN <<>> ELSE IF ShapeValue(got, kid, N("visibility")) # N("visible") THEN <<>>
           ELSE <<InkOutline(ShapeValue(got, use.of, N("clip-rule")) = N("evenodd"), [i \in DOMAIN loops |-> SketchNumbers(ConcatMap(loops[i].points, LAMBDA p : p))] \o <<>>, Nested(kid, matrix))>>
      kids == IF isBoxed /\ (IF own = Absent THEN TRUE ELSE ShapeIsEmpty(own)) THEN <<>> ELSE ShapeKids(got, clip)
  IN <<SketchList(ConcatMap(kids, Drawn))>> \o Nested(clip, m)
InkClipOf(got, node) ==
  LET text == IF RimIsDrawn(got.s, node) THEN ShapeValue(got, node, N("clip-path")) ELSE LayoutValues(got, node)[N("clip-path")]
  IN IF node.type = "pseudo" THEN Null ELSE IF ShapeUrl(text) = <<>> THEN Null ELSE ShapeReferent(got.s, node, ShapeUrl(text))
\* Whether the shapes of a clipPath element, and of the ones that clip those, are known. What isn't a shape, such as a group, holds nothing.
InkIsClip(got, clip) ==
  IF ShapeLocal(got.s, clip) # N("clipPath") THEN FALSE
  ELSE \A kid \in Range(ShapeKids(got, clip)) \cup {clip} :
         LET use == IF ShapeLocal(got.s, kid) = N("use") THEN ShapeUse(got, kid, <<PosZero, PosZero>>, {}) ELSE Absent IN
         /\ (IF ShapeLocal(got.s, kid) = N("text") THEN TextIsOutlined(got, kid) ELSE TRUE)
         /\ (IF use = Absent THEN TRUE ELSE IF ShapeLocal(got.s, use.of) = N("text") THEN TextIsOutlined(got, use.of) ELSE TRUE)
         /\ ShapeValue(got, kid, N("clip-path")) = N("none") \/ ShapeUrl(ShapeValue(got, kid, N("clip-path"))) # <<>>
\* The mask element of an element, or Null where it has no such mask that is known.
InkMaskOf(got, node) ==
  LET text == RimValue(got, node, N("mask-image"))
      mask == IF node.type = "pseudo" \/ text = N("none") THEN Null ELSE IF ShapeUrl(text) = <<>> THEN Null ELSE ShapeReferent(got.s, node, ShapeUrl(text))
  IN IF ShapeLocal(got.s, mask) # N("mask") \/ RimFrags(got, node) = <<>> THEN Null ELSE IF VectorIsKnown(got, mask) THEN mask ELSE Null
InkMask(got, node, mask) ==
  LET view == InkView(got, node)
      whole == InkWhole(got, node)
      own == InkBox(got, node, view)
      Given(name, default) == SmilSeenOr(got.s, mask, name, default)
      isBoxed == Given(N("maskUnits"), <<>>) # N("userSpaceOnUse")
      room == IF isBoxed THEN <<OneNum, OneNum>> ELSE view
      At(name, default) == LET length == SvgParseLength(Given(name, default)) IN ShapeMeasured(got, mask, length.n, length.unit, ShapeBase(name, room))
      unit == MatrixTimes(whole, VectorUnit(own))
      region == CanvasBoxShape(IF isBoxed THEN unit ELSE whole, At(<<120>>, N("-10%")), At(<<121>>, N("-10%")), At(N("width"), N("120%")), At(N("height"), N("120%")))
      ops == VectorKids(got, mask, view, IF Given(N("maskContentUnits"), <<>>) = N("objectBoundingBox") THEN unit ELSE whole, {}, InkSheet)
      mode == RimValue(got, node, N("mask-mode"))
      isLight == mode = N("luminance") \/ (mode = N("match-source") /\ ShapeValue(got, mask, N("mask-type")) # N("alpha"))
  IN SketchObject(<<<<N("kind"), N("\"drawing\"")>>, <<N("region"), SketchObject(InkShape(region))>>, <<N("isLuminous"), SketchTruth(isLight)>>, <<N("drawing"), InkDrawing(ops, <<OneNum, OneNum>>, <<OneNum, OneNum>>)>>>>)
