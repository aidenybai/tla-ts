\* What a border with shapes of its own paints and clips (CSS Borders 4 §7, border-shape). An area is a list of masks, which all have to hold a
\* point, and a mask is a list of outlines, of which one has to. An edge is a shape with how far from its path the edge lies, below zero inside.
ShapedMasks(got, node, edge, isOutside, moved) ==
  LET subpaths == PathSubpaths(edge.shape.pieces)
      lines == IF NumIsZero(edge.far) THEN <<>> ELSE CanvasStrokeLines(subpaths, RimPen(NumMul(NumFromInt(2), NumAbs(edge.far))), OneNum)
      Loop(points) == SketchNumbers(ConcatMap(points, LAMBDA p : SketchTurned(got, node, PathAdd(p, moved))))
      Fill(isHole) == InkArea(edge.shape.isEvenOdd, isHole, [i \in DOMAIN subpaths |-> Loop(subpaths[i].points)] \o <<>>, <<>>)
      Stroke(isHole) == InkArea(FALSE, isHole, [i \in DOMAIN lines |-> Loop(CanvasTurned(lines[i]))] \o <<>>, <<>>)
      Only(outline) == SketchList(<<outline>>)
      Either(one, other) == SketchList(<<one, other>>)
  IN IF NumIsZero(edge.far) THEN <<Only(Fill(isOutside))>>
     ELSE IF NumLess(PosZero, edge.far) THEN IF isOutside THEN <<Only(Fill(TRUE)), Only(Stroke(TRUE))>> ELSE <<Either(Fill(FALSE), Stroke(FALSE))>>
     ELSE IF isOutside THEN <<Either(Fill(TRUE), Stroke(FALSE))>> ELSE <<Only(Fill(FALSE)), Only(Stroke(TRUE))>>
\* The outer and the inner edge of a border. A lone shape has the border's stroke on its path.
ShapedEdges(got, frag) ==
  LET border == RimBorder(got, frag.node)
      half == IF Len(border) = 1 THEN NumMul(RimStroke(got, frag), PathHalf) ELSE PosZero
  IN [outer |-> [shape |-> RimBorderPart(got, frag, border[1]), far |-> half], inner |-> [shape |-> RimBorderPart(got, frag, border[Len(border)]), far |-> NumNeg(half)]]
ShapedGrown(edge, by) == [edge EXCEPT !.far = NumAdd(@, by)]
ShapedBetween(got, node, outer, inner) == ShapedMasks(got, node, outer, FALSE, PathOrigin) \o ShapedMasks(got, node, inner, TRUE, PathOrigin)
\* The rectangle around an edge, as a fragment.
ShapedRoom(frag, edge, moved) ==
  LET subpaths == PathSubpaths(edge.shape.pieces)
      points == ConcatMap(subpaths, LAMBDA subpath : subpath.points) \o (IF NumLess(PosZero, edge.far) THEN ConcatMap(CanvasStrokeLines(subpaths, RimPen(NumMul(NumFromInt(2), edge.far)), OneNum), CanvasTurned) ELSE <<>>)
      Least(axis) == NumAdd(WebFold(LAMBDA acc, p : MathMin2(acc, p[axis]), PosInf, points), moved[axis])
      Most(axis) == NumAdd(WebFold(LAMBDA acc, p : MathMax2(acc, p[axis]), NumNeg(PosInf), points), moved[axis])
      left == LayoutUnits(MathFloor(Least(1)))
      top == LayoutUnits(MathFloor(Least(2)))
  IN IF points = <<>> THEN [frag EXCEPT !.w = 0, !.h = 0] ELSE [frag EXCEPT !.x = left, !.y = top, !.w = LayoutUnits(MathCeil(Most(1))) - left, !.h = LayoutUnits(MathCeil(Most(2))) - top]
ShapedIs(got, frag) == frag.k = "box" /\ WebState(got.s).hasRims /\ RimBorder(got, frag.node) # <<>>
\* Whether what a clip leaves is within the shape of its element's border.
ShapedIsClip(got, clip) ==
  IF clip[1] = Null \/ ~WebState(got.s).hasRims THEN FALSE
  ELSE clip[2] > 0 - (LayoutLimit \div 2) /\ clip[3] > 0 - (LayoutLimit \div 2) /\ RimFrags(got, clip[1]) # <<>> /\ RimBorder(got, clip[1]) # <<>>
ShapedClip(got, clip) ==
  LET frag == RimFrags(got, clip[1])[1]
      spread == LayoutNum(frag.y + frag.border[1] - clip[3])
  IN ShapedMasks(got, clip[1], ShapedGrown(ShapedEdges(got, frag).inner, spread), FALSE, PathOrigin)
\* The background and the border of a box, and outlines for After. Masks has the ones that the box is in.
ShapedRow(got, frag, common, masks, room, area, fields) ==
  IF room.w <= 0 \/ room.h <= 0 THEN <<>> ELSE <<SketchBare(got, frag.node, common, room, fields @@ (N("masks") :> SketchList(masks \o area)))>>
ShapedGround(got, frag, element, common, masks, Value(_)) ==
  LET node == frag.node
      edges == ShapedEdges(got, frag)
      word == Value(N("background-clip"))
      content == RimOut(RimEdge(frag), RimOuts(frag, N("content-box")))
      within == ShapedMasks(got, node, edges.inner, FALSE, PathOrigin)
      Own(p) == p
      ring == ShapedBetween(got, node, edges.outer, edges.inner)
      area == CASE word = N("border-box") -> ShapedMasks(got, node, edges.outer, FALSE, PathOrigin) [] word = N("padding-box") -> within
                [] word = N("content-box") -> Append(within, SketchList(<<SketchPath(got, node, PathPieces(RimCorners(content, RimSquare)), FALSE, Own)>>)) [] OTHER -> ring
      room == ShapedRoom(frag, edges.outer, PathOrigin)
      placed == [past |-> <<frag.x - room.x, frag.y - room.y>>] @@ frag
      backdrop == IF Value(N("background-image")) = N("none") THEN N("null") ELSE SketchBackdrop(got, placed, element, N("background-"), Value)
      side == RimSide(got, frag)
      style == Value(N("border-") \o side \o N("-style"))
      isLone == Len(RimBorder(got, node)) = 1
      width == RimStroke(got, frag)
      third == NumNeg(NumDiv(width, NumFromInt(3)))
      Told(text) == QuoteJSONString(text)
      color == N("fill") :> Told(Value(N("border-") \o side \o N("-color")))
      isUnknown == isLone /\ style \in {N("dashed"), N("dotted")}
      border == IF isLone /\ NumIsZero(width) THEN <<>>
                ELSE IF isLone /\ style = N("double")
                THEN ShapedRow(got, frag, common, masks, room, ShapedBetween(got, node, edges.outer, ShapedGrown(edges.outer, third)), color)
                       \o ShapedRow(got, frag, common, masks, room, ShapedBetween(got, node, ShapedGrown(edges.inner, NumNeg(third)), edges.inner), color)
                ELSE ShapedRow(got, frag, common, masks, room, ring, color @@ (N("rest") :> Told(IF isUnknown THEN N("border-style:") \o style ELSE <<>>)))
  IN ShapedRow(got, frag, common, masks, room, area, (N("fill") :> Told(Value(N("background-color")))) @@ (N("backdrop") :> backdrop) @@ (N("rest") :> Told(IF SketchIsCut(got, node) THEN N("background-clip:") \o word ELSE <<>>))) \o border
ShapedShadow(got, frag, common, masks, isInner, by, spread, blur, place, fields) ==
  LET edges == ShapedEdges(got, frag)
      edge == IF isInner THEN edges.inner ELSE edges.outer
      cast == ShapedGrown(edge, IF isInner THEN NumNeg(spread) ELSE spread)
      own == ShapedMasks(got, frag.node, edge, ~isInner, PathOrigin)
      room == IF ~isInner THEN ShapedRoom(frag, cast, by) ELSE IF blur = 0 THEN ShapedRoom(frag, edge, PathOrigin) ELSE ShapedRoom(frag, ShapedGrown(edge, LayoutNum(2 * blur)), PathOrigin)
      area == ShapedMasks(got, frag.node, cast, isInner, by)
  IN IF blur = 0 THEN ShapedRow(got, frag, common, masks, room, own \o area, fields)
     ELSE ShapedRow(got, frag, SketchHazy(got, frag.node, common, place, blur, SketchList(masks \o own)), <<>>, room, area, (N("clips") :> N("[]")) @@ fields)
\* An outline along a shape has no light side, so all of its styles without gaps are solid ones (mine).
ShapedOutline(got, frag, common, masks, style, wide, offset, fields) ==
  LET near == ShapedGrown(ShapedEdges(got, frag).outer, offset)
      far == ShapedGrown(near, wide)
      third == NumDiv(wide, NumFromInt(3))
      Ring(outer, inner) == ShapedRow(got, frag, common, masks, ShapedRoom(frag, far, PathOrigin), ShapedBetween(got, frag.node, outer, inner), fields @@ (N("rest") :> QuoteJSONString(IF style \in {N("dashed"), N("dotted")} THEN N("outline-style:") \o style ELSE <<>>)))
  IN IF style = N("double") THEN Ring(far, ShapedGrown(far, NumNeg(third))) \o Ring(ShapedGrown(near, third), near) ELSE Ring(far, near)
