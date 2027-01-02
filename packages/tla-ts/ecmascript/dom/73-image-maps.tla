\* Image maps (HTML §4.8.14): the areas that take what happens on an image.
\* The rules for parsing a list of floating-point numbers (§2.3.4.6).
MapNumbers(units, i, acc) ==
  LET from == WebSkip(units, i, MapBreaks)
      end == WebFirstOf(units, MapBreaks, from)
      start == WebFirstOf(units, 48..57 \cup {45, 46}, from)
      n == WebParseFloat(SubSeq(units, start, end - 1))
  IN IF from > Len(units) THEN acc ELSE MapNumbers(units, end, Append(acc, IF start >= end \/ n = Absent THEN PosZero ELSE n))
MapBreaks == {9, 10, 12, 13, 32, 44, 59}
MapOf(s, image) ==
  LET text == WebAttrOr(s, image, N("usemap"), <<>>)
      hash == WebFirstOf(text, {35}, 1)
      name == WebFrom(text, hash + 1)
      found == SelectSeq(WebDescendants(s, WebRoot(s, image)), LAMBDA node : WebIsHtml(s, node, {N("map")}) /\ (WebAttrOrAbsent(s, node, N("id")) = name \/ WebAttrOrAbsent(s, node, N("name")) = name))
  IN IF hash >= Len(text) \/ found = <<>> THEN Null ELSE found[1]
MapAreas(s, map) == SelectSeq(WebDescendants(s, map), LAMBDA node : WebIsHtml(s, node, {N("area")}))
\* Whether an area's shape covers a point of its image.
MapCovers(s, area, x, y) ==
  LET word == WebLower(WebAttrOr(s, area, N("shape"), <<>>))
      at == MapNumbers(WebAttrOr(s, area, N("coords"), <<>>), 1, <<>>)
      Within(n, one, other) == ~NumLess(n, MathMin2(one, other)) /\ NumLess(n, MathMax2(one, other))
      Side(i) == <<at[2 * i - 1], at[2 * i]>>
      size == Len(at) \div 2
      Crosses(i) ==
        LET one == Side(i)
            other == Side((i % size) + 1)
        IN NumLess(y, one[2]) # NumLess(y, other[2]) /\ NumLess(x, NumAdd(one[1], NumDiv(NumMul(NumSub(y, one[2]), NumSub(other[1], one[1])), NumSub(other[2], one[2]))))
      IsOn(i) ==
        LET one == Side(i)
            other == Side((i % size) + 1)
            turn == NumSub(NumMul(NumSub(other[1], one[1]), NumSub(y, one[2])), NumMul(NumSub(other[2], one[2]), NumSub(x, one[1])))
            Between(n, left, right) == ~NumLess(n, MathMin2(left, right)) /\ ~NumLess(MathMax2(left, right), n)
        IN NumIsZero(turn) /\ Between(x, one[1], other[1]) /\ Between(y, one[2], other[2])
  IN CASE word = N("default") -> TRUE
       [] word \in {N("circle"), N("circ")} -> Len(at) >= 3 /\ (IF Len(at) >= 3 THEN NumLess(PosZero, at[3]) /\ NumLess(MathHypot(<<NumSub(x, at[1]), NumSub(y, at[2])>>), at[3]) ELSE FALSE)
       [] word \in {N("poly"), N("polygon")} -> size >= 3 /\ (Cardinality({i \in 1..size : Crosses(i)}) % 2 = 1 \/ \E i \in 1..size : IsOn(i))
       [] OTHER -> Len(at) >= 4 /\ (IF Len(at) >= 4 THEN Within(x, at[1], at[3]) /\ Within(y, at[2], at[4]) ELSE FALSE)
\* The area of an image at a point in the image's own coordinates, or the image.
MapHit(got, image, frag, point) ==
  LET s == got.s
      map == IF WebIsHtml(s, image, {N("img")}) /\ frag.k = "box" THEN MapOf(s, image) ELSE Null
      x == NumSub(point[1], LayoutNum(frag.x + frag.border[4] + frag.padding[4]))
      y == NumSub(point[2], LayoutNum(frag.y + frag.border[1] + frag.padding[1]))
      isIn == ~NumLess(x, PosZero) /\ ~NumLess(y, PosZero) /\ NumLess(x, LayoutNum(frag.w - frag.border[2] - frag.border[4] - frag.padding[2] - frag.padding[4])) /\ NumLess(y, LayoutNum(frag.h - frag.border[1] - frag.border[3] - frag.padding[1] - frag.padding[3]))
      areas == IF map = Null \/ ~isIn THEN <<>> ELSE SelectSeq(MapAreas(s, map), LAMBDA area : MapCovers(s, area, x, y))
  IN IF map = Null THEN image ELSE IF areas = <<>> THEN image ELSE areas[1]
\* Whether an image that shows uses the map of an area, which is what makes the area focusable.
MapIsShown(s, area) ==
  LET map == WebAncestor(s, area, {N("map")}) IN
  IF map = Null THEN FALSE ELSE \E node \in Range(WebDescendants(s, WebRoot(s, area))) : WebIsHtml(s, node, {N("img")}) /\ WebHasAttr(s, node, N("usemap")) /\ MapOf(s, node) = map /\ WebIsRendered(s, node)
