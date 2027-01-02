\* Text as shapes (SVG 2 §11), for what clips, masks or fills other elements, and for pictures. g is a layout, and view the viewport of a text element.
\* The outlines of a text element's letters in its user space, each [up, node, at, pieces], where up is the element that they are in.
TextShapes(g, node, view) ==
  LET letters == ShapeText(g, node, view)
      Of(i) ==
        LET one == letters[i]
            end == ShapeTailed(letters, i + 1)
            size == ShapeFontSize(g, one.up)
            items == ConcatMap(SubSeq(letters, i, end), LAMBDA letter : letter.glyphs)
            first == WebCodePoints(ConcatMap(SubSeq(letters, i, end), LAMBDA letter : letter.shown))[1]
            isAhem == FontHasAhem(ShapeValue(g, one.up, N("font-family")))
            faces == one.font.faces
            plain == LET face == FontFaceFor(faces, first) IN [code |-> first, face |-> IF faces = <<>> THEN [font |-> Absent, isAhem |-> isAhem, scale |-> OneNum] ELSE face, glyph |-> IF faces = <<>> \/ face.font = Absent THEN 0 ELSE FontGlyph(face.font, first), apart |-> 0, anchor |-> Absent]
            Step(acc, item) ==
              LET font == item.face.font
                  scale == NumDiv(NumMul(size, item.face.scale), IF font = Absent THEN OneNum ELSE NumFromInt(font.units))
                  Em(n) == NumMul(NumFromInt(n), scale)
                  wide == IF item.code \in FontHidden THEN PosZero ELSE IF font # Absent THEN Em(FontWidth(font, item.glyph) + item.apart) ELSE IF item.face.isAhem \/ LayoutIsWide(item.code) THEN scale ELSE NumMul(scale, PathHalf)
                  back == IF item.anchor = Absent THEN 0 ELSE Len(acc.spots) + 1 - item.anchor.back
                  spot == IF back < 1 THEN <<acc.x, PosZero>> ELSE PathAdd(acc.spots[back], <<Em(item.anchor.x), Em(item.anchor.y)>>)
                  drawn == IF item.code \in FontHidden THEN <<>> ELSE IF font = Absent THEN CanvasHostGlyph(item.code, item.face.isAhem) ELSE GlyphPieces(font, item.glyph, 0)
              IN [x |-> NumAdd(acc.x, wide), spots |-> Append(acc.spots, spot), pieces |-> acc.pieces \o PathMappedAll(MatrixOf2D(<<scale, PosZero, PosZero, NumNeg(scale), spot[1], NumNeg(spot[2])>>), drawn)]
            whole == WebFold(Step, [x |-> PosZero, spots |-> <<>>, pieces |-> <<>>], IF items = <<>> THEN <<plain>> ELSE items)
            top == NumSub(one.rise, one.over)
            base == IF one.font.up = "none" THEN one.rise ELSE NumAdd(top, LayoutNum(one.font.rise))
            main == FontMain(faces)
            rise == NumMul(size, IF faces # <<>> THEN NumMul(main.ascent, main.scale) ELSE CssRatio(IF isAhem THEN 8 ELSE 9, 10))
            \* An upright letter of vertical text stands with its middle on the line.
            own == IF one.turn = one.way THEN MatrixTimes(MatrixMove(PosZero, base, PosZero), MatrixScale(one.wide, OneNum, OneNum))
                   ELSE MatrixTimes(MatrixTimes(MatrixMove(rise, NumMul(NumAdd(top, NumAdd(one.rise, one.under)), PathHalf), PosZero), MatrixTurn(NumFromInt(-90))), MatrixMove(NumNeg(NumMul(whole.x, PathHalf)), PosZero, PosZero))
            turn == IF NumIsZero(one.way) THEN MatrixIdentity ELSE MatrixTurn(one.way)
        IN [up |-> one.up, node |-> one.node, at |-> one.at, pieces |-> PathMappedAll(MatrixTimes(MatrixTimes(MatrixMove(one.x, one.y, PosZero), turn), own), whole.pieces)]
      seen == SelectSeq([i \in DOMAIN letters |-> i] \o <<>>, LAMBDA i : letters[i].isOpen /\ ~letters[i].isTail /\ ~letters[i].isHidden)
  IN [i \in DOMAIN seen |-> Of(seen[i])] \o <<>>
\* Whether the letters of a text element have outlines, and whether it shows nothing else.
TextIsOutlined(g, node) ==
  LET spans == SelectSeq(WebInclusiveDescendants(g.s, node), LAMBDA one : ShapeLocal(g.s, one) \in ShapeSpans \cup {N("text")})
      IsOf(face) == IF face.font = Absent THEN TRUE ELSE ~FontIsColored(face) /\ FontOutlines(face.font).kind # "none"
      Faces(one) == IF g.cx = Absent THEN <<>> ELSE FontFacesFor(g.s, g.cx, LayoutTarget(one), FontFamilies(ShapeValue(g, one, N("font-family"))))
  IN \A one \in Range(spans) : \A face \in Range(Faces(one)) : IsOf(face)
TextIsShaped(g, node) ==
  /\ \A one \in Range(WebInclusiveDescendants(g.s, node)) : ShapeLocal(g.s, one) = <<>> \/ \A name \in {N("text-decoration-line"), N("text-shadow")} : ShapeValue(g, one, name) = N("none")
  /\ TextIsOutlined(g, node)
\* The outline that an element of a clipPath element gives it (CSS Masking 1 §5.1).
TextOrShape(g, node, view) ==
  LET shown == SelectSeq(TextShapes(g, node, view), LAMBDA one : ShapeValue(g, one.up, N("visibility")) = N("visible"))
  IN IF ShapeLocal(g.s, node) = N("text") THEN ConcatMap(shown, LAMBDA one : one.pieces) ELSE ShapePieces(g, node, view)
\* What some letters of a text element draw, by the elements that they are in. The matrix pen is what strokes that don't scale are turned by.
TextInks(g, letters, view, m, pen, image) ==
  LET Step(runs, one) == IF (IF runs = <<>> THEN TRUE ELSE runs[Len(runs)].up # one.up) THEN Append(runs, one) ELSE [runs EXCEPT ![Len(runs)].pieces = @ \o one.pieces]
      Run(run) ==
        LET pieces == PathMappedAll(m, run.pieces)
            isFixed == ShapeIsFixed(g, run.up)
            Part(name, shape) == VectorDraw(shape, VectorPaint(g, run.up, view, m, name, image), VectorNumber(g, run.up, name \o N("-opacity")))
            filled == Part(N("fill"), CanvasFillShape(pieces, FALSE))
            stroked == IF ShapeIsStroked(g, run.up) THEN Part(N("stroke"), CanvasStrokeShape(pieces, ShapeStroke(g, run.up, view), IF isFixed THEN pen ELSE m)) ELSE <<>>
        IN IF ShapeValue(g, run.up, N("visibility")) # N("visible") THEN <<>> ELSE ConcatMap(VectorOrder(g, run.up), LAMBDA part : IF part = N("fill") THEN filled ELSE IF part = N("stroke") THEN stroked ELSE <<>>)
  IN ConcatMap(WebFold(Step, <<>>, letters), Run)
\* A paint server's bounding box is that of the whole text element (SVG 2 §8.10).
TextOwner(g, node) == IF ShapeLocal(g.s, node) \in ShapeSpans THEN ShapeTextRoot(g.s, node) ELSE node
