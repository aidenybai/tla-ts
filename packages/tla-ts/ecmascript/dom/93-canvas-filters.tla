\* SVG filters on canvases (Filter Effects 1 §9) as [k "graph", box, steps, isTelling], where a step is [kind, inputs, box, isLinear, ...]. Its inputs are
\* places in the steps from 0, -1 for what is filtered and -2 for its alpha. IsTelling tells that the result shows something of the page's styles.
\* The pixels whose middle is in a region <<left, top, right, bottom>>.
CanvasFrame(region) ==
  LET Edge(n) == CanvasCeil(NumSub(n, PathHalf)) IN
  <<Edge(region[1]), Edge(region[2]), IntegerMax(0, Edge(region[3]) - Edge(region[1])), IntegerMax(0, Edge(region[4]) - Edge(region[2]))>>
CanvasStep(got, space, step, image) ==
  LET element == step.element
      kind == step.kind
      base == [kind |-> kind, inputs |-> step.inputs, box |-> CanvasFrame(step.met), isLinear |-> step.isLinear]
      Ink(name) == LET ink == FilterInk(got, element, name) IN CanvasScaled(CanvasPixelOf(CssColorOfText(ink.color, CssAbsolute), image), MathMax2(PosZero, MathMin2(OneNum, ink.opacity)))
      Number(name) == FilterNumber(got, element, name, PosZero)
      Deviations(default) == FilterSized(space, FilterPair(got, element, N("stdDeviation"), default))
      Shift(default) == LET by == FilterBy(got, element, space, default) IN <<CanvasWhole(MathRound(by[1])), CanvasWhole(MathRound(by[2]))>>
      word == FilterWord(got, element, N("operator"), {N("over"), N("in"), N("out"), N("atop"), N("xor"), N("lighter"), N("arithmetic")}, N("over"))
      mode == FilterWord(got, element, N("mode"), CanvasBlends, N("source-over"))
      two == NumFromInt(2)
  IN CASE kind = N("feFlood") -> [ink |-> Ink(N("flood"))] @@ base
       [] kind = N("feColorMatrix") -> [m |-> CanvasMatrixOf(FilterRows(got, element))] @@ base
       [] kind = N("feComponentTransfer") -> [functions |-> FilterTransfers(got, element)] @@ base
       [] kind = N("feOffset") -> [by |-> Shift(PosZero)] @@ base
       [] kind = N("feBlend") -> [way |-> mode] @@ base
       [] kind = N("feComposite") -> [way |-> IF word \in {N("xor"), N("lighter"), N("arithmetic")} THEN word ELSE N("source-") \o word, factors |-> <<Number(N("k1")), Number(N("k2")), Number(N("k3")), Number(N("k4"))>>] @@ base
       [] kind = N("feGaussianBlur") -> [deviations |-> Deviations(PosZero)] @@ base
       [] kind = N("feDropShadow") -> [ink |-> Ink(N("flood")), deviations |-> Deviations(two), by |-> Shift(two)] @@ base
       [] kind = N("feTile") -> [tile |-> CanvasFrame(step.tile)] @@ base
       [] kind \in {N("feDiffuseLighting"), N("feSpecularLighting")} -> [ink |-> Ink(N("lighting")), shine |-> FilterShine(got, element, kind = N("feSpecularLighting")), light |-> FilterLight(got, element, space)] @@ base
       [] OTHER -> base
\* A filter whose lengths are under a matrix, for an element with a bounding box in a viewport.
CanvasGraph(got, filter, matrix, view, box, image) ==
  LET space == [matrix |-> matrix, whole |-> matrix.m, view |-> view, box |-> box, isBoxed |-> SmilSeen(got.s, filter, N("primitiveUnits")) = N("objectBoundingBox")]
      region == FilterRegion(got, filter, space)
      steps == FilterGraph(got, filter, space, region)
  IN [k |-> "graph", box |-> CanvasFrame(region), steps |-> [i \in DOMAIN steps |-> CanvasStep(got, space, steps[i], image)] \o <<>>, isTelling |-> IF steps = <<>> THEN FALSE ELSE steps[Len(steps)].isTelling]
CanvasIsUrl(part) == part.t = "url" \/ (IF part.t = "function" THEN WebLower(part.v) = N("url") ELSE FALSE)
\* The filters of a context, whose own box is its bitmap as in browsers. One that refers to no filter element does nothing at all (§5.1).
CanvasFilterList(s, this, image) ==
  LET filter == CanvasPen(s, this).filter
      spots == SelectSeq([i \in DOMAIN filter.list |-> i], LAMBDA i : CanvasIsUrl(filter.list[i]))
      urls == FilterUrls(filter.text)
      element == CanvasStyler(s, Slots(s, this).canvas)
      root == IF element = Null THEN Null ELSE WebDocumentElement(s, O(s, element).slots.doc)
      got == CssReady(s, root)
      found == [i \in DOMAIN spots |-> IF root = Null THEN Null ELSE FilterElement(got, root, urls[i])] \o <<>>
      size == <<NumFromInt(image.width), NumFromInt(image.height)>>
      Of(i) == LET at == {k \in DOMAIN spots : spots[k] = i} IN IF at = {} THEN CanvasFilterOf(filter.list[i], image) ELSE CanvasGraph(got, found[CHOOSE k \in at : TRUE], MatrixIdentity, size, <<PosZero, PosZero>> \o size, image)
  IN IF \E k \in DOMAIN found : found[k] = Null THEN <<>> ELSE [i \in DOMAIN filter.list |-> Of(i)] \o <<>>

\* The result of a filter on a box, which is clear where the filter has no primitives.
CanvasGraphed(op, i, graph, box, space) == IF graph.steps = <<>> THEN Repeat(CanvasNone, box[3] * box[4]) \o <<>> ELSE CanvasGraphAt(op, i, graph, Len(graph.steps) - 1, box, space)
\* What a step or an input of the filter at i shows on a box.
CanvasGraphAt(op, i, graph, n, box, space) ==
  LET met == CanvasMeet(box, IF n < 0 THEN graph.box ELSE graph.steps[n + 1].box)
      shown == IF n < 0 THEN CanvasStage(op, i - 1, met, space) ELSE CanvasWorked(op, i, graph, graph.steps[n + 1], met, space)
  IN CanvasInset(IF n = -2 THEN [k \in DOMAIN shown |-> <<PosZero, PosZero, PosZero, shown[k][4]>>] \o <<>> ELSE shown, met, box)
CanvasRespaced(pixels, from, to) == IF from = to THEN pixels ELSE [k \in DOMAIN pixels |-> IF pixels[k] = CanvasNone THEN CanvasNone ELSE CanvasSpaced(pixels[k], from, to)] \o <<>>
CanvasWorked(op, i, graph, step, box, space) ==
  LET work == IF step.isLinear THEN N("srgb-linear") ELSE N("srgb")
      Plain(k, at) == CanvasGraphAt(op, i, graph, step.inputs[k], at, space)
      From(k, at) == CanvasRespaced(Plain(k, at), space, work)
      first == From(1, box)
      second == From(2, box)
      Each(Of(_)) == CanvasRespaced([k \in 1..(box[3] * box[4]) |-> Of(k)] \o <<>>, work, space)
      Over(below, k) == LET above == From(k, box) IN [n \in DOMAIN above |-> CanvasMixed(N("source-over"), above[n], below[n])] \o <<>>
      clear == Repeat(CanvasNone, box[3] * box[4]) \o <<>>
      Moved(at) == <<at[1] - step.by[1], at[2] - step.by[2], at[3], at[4]>>
      shade == CanvasBlurred(Plain(1, CanvasGrown(Moved(box), step.deviations)), Moved(box), step.deviations)
      ink == CanvasSpaced(step.ink, space, work)
      tiled == Plain(1, step.tile)
      Wrapped(k) ==
        LET x == CanvasWrap(box[1] + ((k - 1) % box[3]) - step.tile[1], step.tile[3])
            y == CanvasWrap(box[2] + (k - 1) \div box[3] - step.tile[2], step.tile[4])
        IN tiled[y * step.tile[3] + x + 1]
  IN CASE step.kind = <<>> -> Plain(1, box)
       [] step.kind = N("feFlood") -> Repeat(step.ink, box[3] * box[4]) \o <<>>
       [] step.kind = N("feColorMatrix") -> Each(LAMBDA k : CanvasRecolored(step.m, first[k]))
       [] step.kind = N("feComponentTransfer") -> Each(LAMBDA k : CanvasTransferred(step.functions, first[k]))
       [] step.kind = N("feOffset") -> Plain(1, Moved(box))
       [] step.kind = N("feMerge") -> CanvasRespaced(WebFold(Over, clear, [k \in DOMAIN step.inputs |-> k]), work, space)
       [] step.kind = N("feBlend") -> Each(LAMBDA k : CanvasMixed(step.way, first[k], second[k]))
       [] step.kind = N("feComposite") -> Each(LAMBDA k : IF step.way = N("arithmetic") THEN CanvasCombined(step.factors, first[k], second[k]) ELSE CanvasMixed(step.way, first[k], second[k]))
       [] step.kind = N("feGaussianBlur") -> CanvasRespaced(CanvasBlurred(From(1, CanvasGrown(box, step.deviations)), box, step.deviations), work, space)
       [] step.kind = N("feDropShadow") -> Each(LAMBDA k : CanvasMixed(N("source-over"), first[k], CanvasScaled(ink, shade[k][4])))
       [] step.kind = N("feTile") -> IF step.tile[3] = 0 \/ step.tile[4] = 0 THEN clear ELSE [k \in 1..(box[3] * box[4]) |-> Wrapped(k)] \o <<>>
       [] step.kind \in {N("feDiffuseLighting"), N("feSpecularLighting")} -> IF step.light = Absent THEN clear ELSE CanvasRespaced(CanvasLit(step, CanvasStraight(ink), Plain(1, CanvasBeside(step.box, box)), box), work, space)
       [] OTHER -> WebStopWhere("a canvas filter with noise, a picture, a kernel, a displacement or a morphology")
\* The functions of a component transfer (§9.7.1) on the channels of a pixel.
CanvasTransferred(functions, p) ==
  LET c == CanvasStraight(p) \o <<p[4]>>
      Of(i) ==
        LET own == functions[i]
            n == c[i]
            count == Len(own.table)
            At(place) == own.table[IntegerMin(count, place + 1)]
            spot == NumMul(n, NumFromInt(IF own.type = N("discrete") THEN count ELSE count - 1))
            low == CanvasFloor(spot)
        IN CASE own.type = N("linear") -> NumAdd(NumMul(own.slope, n), own.intercept)
             [] own.type = N("gamma") -> NumAdd(NumMul(own.amplitude, NumExponentiate(n, own.exponent)), own.offset)
             [] own.type = N("identity") \/ count = 0 -> n
             [] own.type = N("discrete") -> At(low)
             [] OTHER -> NumAdd(At(low), NumMul(NumSub(spot, NumFromInt(low)), NumSub(At(low + 1), At(low))))
      Held(n) == MathMin2(OneNum, MathMax2(PosZero, n))
  IN CanvasMultiplied(<<Held(Of(1)), Held(Of(2)), Held(Of(3))>>, Held(Of(4)))
\* The arithmetic operator of a composite (§9.8), whose colors go up to their alpha.
CanvasCombined(factors, p, q) ==
  LET Of(i) == NumAdd(NumAdd(NumMul(NumMul(factors[1], p[i]), q[i]), NumMul(factors[2], p[i])), NumAdd(NumMul(factors[3], q[i]), factors[4]))
      alpha == MathMin2(OneNum, MathMax2(PosZero, Of(4)))
      Held(n) == MathMin2(alpha, MathMax2(PosZero, n))
  IN <<Held(Of(1)), Held(Of(2)), Held(Of(3)), alpha>>

\* Lighting (§9.10 and §9.19). The box with the pixels around it in the surface.
CanvasBeside(whole, box) == CanvasMeet(whole, <<box[1] - 1, box[2] - 1, box[3] + 2, box[4] + 2>>)
CanvasDot(v, w) == NumAdd(NumAdd(NumMul(v[1], w[1]), NumMul(v[2], w[2])), NumMul(v[3], w[3]))
CanvasUnitOf(v) == LET size == MathSqrt(CanvasDot(v, v)) IN IF NumIsZero(size) THEN v ELSE <<NumDiv(v[1], size), NumDiv(v[2], size), NumDiv(v[3], size)>>
\* How steep a surface is along an axis, by the pixels of three lines that are in it (§9.10).
CanvasSlope(Height(_, _), along, beside, first, last, top, bottom) ==
  LET before == IntegerMax(first, along - 1)
      after == IntegerMin(last, along + 1)
      lines == SelectSeq(<<beside - 1, beside, beside + 1>>, LAMBDA line : line \in top..bottom)
      Weight(line) == IF line = beside THEN 2 ELSE 1
      sum == WebFold(LAMBDA acc, line : NumAdd(acc, NumMul(NumFromInt(Weight(line)), NumSub(Height(after, line), Height(before, line)))), PosZero, lines)
      whole == WebFold(LAMBDA acc, line : acc + Weight(line), 0, lines)
  IN NumDiv(NumMul(sum, NumFromInt(IF after - before = 2 THEN 1 ELSE 2)), NumFromInt(whole))
CanvasLit(step, color, heights, box) ==
  LET whole == step.box
      near == CanvasBeside(whole, box)
      shine == step.shine
      light == step.light
      right == whole[1] + whole[3] - 1
      bottom == whole[2] + whole[4] - 1
      Height(x, y) == heights[(y - near[2]) * near[3] + x - near[1] + 1][4]
      Turned(y, x) == Height(x, y)
      scale == NumNeg(shine.surfaceScale)
      flat == MathCos(light.elevation)
      Source(x, y) ==
        IF light.kind = N("distant") THEN <<NumMul(MathCos(light.azimuth), flat), NumMul(MathSin(light.azimuth), flat), MathSin(light.elevation)>>
        ELSE CanvasUnitOf(<<NumSub(light.at[1], NumFromInt(x)), NumSub(light.at[2], NumFromInt(y)), NumSub(light.at[3], NumMul(shine.surfaceScale, Height(x, y)))>>)
      aim == CanvasUnitOf([i \in 1..3 |-> NumSub(light.aim[i], light.at[i])] \o <<>>)
      Strength(source) ==
        LET facing == NumNeg(CanvasDot(source, aim)) IN
        IF light.kind # N("spot") THEN OneNum ELSE IF ~NumLess(PosZero, facing) \/ (IF light.cone = Absent THEN FALSE ELSE NumLess(facing, MathCos(light.cone))) THEN PosZero ELSE NumExponentiate(facing, light.exponent)
      One(i) ==
        LET x == box[1] + ((i - 1) % box[3])
            y == box[2] + (i - 1) \div box[3]
            normal == CanvasUnitOf(<<NumMul(scale, CanvasSlope(Height, x, y, whole[1], right, whole[2], bottom)), NumMul(scale, CanvasSlope(Turned, y, x, whole[2], bottom, whole[1], right)), OneNum>>)
            source == Source(x, y)
            facing == MathMax2(PosZero, CanvasDot(normal, IF shine.isSpecular THEN CanvasUnitOf(<<source[1], source[2], NumAdd(source[3], OneNum)>>) ELSE source))
            share == NumMul(NumMul(shine.constant, IF shine.isSpecular THEN NumExponentiate(facing, shine.exponent) ELSE facing), Strength(source))
            c == [k \in 1..3 |-> MathMin2(OneNum, NumMul(color[k], share))] \o <<>>
        IN Append(c, IF shine.isSpecular THEN MathMax2(c[1], MathMax2(c[2], c[3])) ELSE OneNum)
  IN [i \in 1..(box[3] * box[4]) |-> One(i)] \o <<>>
