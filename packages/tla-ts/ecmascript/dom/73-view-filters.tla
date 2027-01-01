\* SVG filters (Filter Effects 1 §7 to §9) as lists of primitives for the painter, with every length in pixels of the viewport.
FilterPrimitives == {N("feBlend"), N("feColorMatrix"), N("feComponentTransfer"), N("feComposite"), N("feConvolveMatrix"), N("feDiffuseLighting"), N("feDisplacementMap"), N("feDropShadow"), N("feFlood"), N("feGaussianBlur"),
                     N("feImage"), N("feMerge"), N("feMorphology"), N("feOffset"), N("feSpecularLighting"), N("feTile"), N("feTurbulence")}
\* The inputs that aren't results, whose place is a negative one for the painter.
FilterStandard == (N("SourceGraphic") :> -1) @@ (N("SourceAlpha") :> -2)
FilterIsUrl(token) == IF token.t = "url" THEN TRUE ELSE token.t = "function" /\ WebLower(token.v) = N("url")
FilterUrls(text) == LET tokens == SelectSeq(CssTokensOf(text), FilterIsUrl) IN [i \in DOMAIN tokens |-> ShapeUrl(CssRawText(<<tokens[i]>>))] \o <<>>
\* The element that a filter refers to in its document, or Null.
FilterElement(got, node, url) == IF url = <<>> THEN Null ELSE LET found == ShapeReferent(got.s, LayoutElement(node), url) IN IF ShapeLocal(got.s, found) = N("filter") THEN found ELSE Null
\* A filter that refers to no filter element does nothing at all (§5.1). Its lengths aren't zoomed, since the axes of its group are.
FilterSeen(got, node, name) ==
  LET text == RimPlain(got, node, name)
      urls == FilterUrls(text)
  IN IF \E i \in DOMAIN urls : FilterElement(got, node, urls[i]) = Null THEN N("none") ELSE text
FilterList(got, node, text) ==
  LET urls == FilterUrls(text)
      Of(url) == LET filter == FilterElement(got, node, url) IN IF filter = Null \/ RimFrags(got, node) = <<>> THEN N("null") ELSE FilterReference(got, node, filter)
  IN SketchList([i \in DOMAIN urls |-> Of(urls[i])] \o <<>>)
FilterChildren(s, node) == SelectSeq(WebChildren(s, node), LAMBDA kid : WebIs(s, kid, "SVGElement"))
FilterNumbers(got, element, name, default) == LET list == SvgParseNumbers(SmilSeenOr(got.s, element, name, <<>>)) IN IF list = Absent THEN default ELSE IF list = <<>> THEN default ELSE list
FilterNumber(got, element, name, default) == FilterNumbers(got, element, name, <<default>>)[1]
FilterPair(got, element, name, default) == LET list == FilterNumbers(got, element, name, <<default>>) IN <<list[1], list[IF Len(list) = 1 THEN 1 ELSE 2]>>
FilterWord(got, element, name, words, default) == LET text == SmilSeenOr(got.s, element, name, default) IN IF text \in words THEN text ELSE default
\* The color of a primitive as text, and its opacity.
FilterInk(got, element, kind) ==
  LET text == ShapeValue(got, element, kind \o N("-color"))
  IN [color |-> IF FetchFind(text, N("currentcolor"), 1) = 0 THEN text ELSE CssInkSettled(kind \o N("-color"), text, CssColorOfText(ShapeValue(got, element, N("color")), CssAbsolute)),
      opacity |-> IF kind = N("flood") THEN VectorNumber(got, element, N("flood-opacity")) ELSE OneNum]
SketchInk(ink) == SketchObject(<<<<N("color"), QuoteJSONString(ink.color)>>, <<N("opacity"), CssNumberText(ink.opacity)>>>>)
FilterMeet(one, other) == <<MathMax2(one[1], other[1]), MathMax2(one[2], other[2]), MathMin2(one[3], other[3]), MathMin2(one[4], other[4])>>
\* A length or a sum of them in a side's attribute, or Absent.
FilterLength(got, element, text, base) ==
  LET length == SvgParseLength(text)
      token == CssTokensOf(text)[1]
      tree == CssWorkedOut(CssSimplified(CssMathOf(token, "percentage"), (<<37>> :> <<NumDiv(base, NumFromInt(100)), N("px")>>) @@ (N("em") :> <<ShapeFontSize(got, element), N("px")>>) @@ CssAbsolute))
      isMath == IF text = <<>> THEN FALSE ELSE IF token.t # "function" THEN FALSE ELSE IF WebLower(token.v) \notin CssMathNames THEN FALSE ELSE CssMathOf(token, "percentage") # Absent
  IN IF length # Absent THEN ShapeMeasured(got, element, length.n, length.unit, base) ELSE IF ~isMath THEN Absent ELSE IF tree.k = "num" THEN tree.n ELSE Absent
\* What the lengths of a filter are measured by. A box's own coordinates start at its border box, or at the corner of all of them for a split inline
\* (https://github.com/w3c/csswg-drafts/issues/13964).
FilterSpace(got, node) ==
  LET zoom == IF InkIsShape(got, node) THEN OneNum ELSE LayoutValues(got, node)[N("-zoom")]
      full == InkView(got, node)
      view == <<NumDiv(full[1], zoom), NumDiv(full[2], zoom)>>
      edge == IF InkIsShape(got, node) THEN <<PosZero, PosZero>> ELSE InkBox(got, node, Absent)
      matrix == MatrixTimes(InkWhole(got, node), MatrixTimes(MatrixMove(edge[1], edge[2], PosZero), MatrixScale(zoom, zoom, OneNum)))
      whole == matrix.m
      box == IF InkIsShape(got, node) THEN InkBox(got, node, view) ELSE [i \in 1..4 |-> NumDiv(NumSub(edge[i], edge[2 - (i % 2)]), zoom)] \o <<>>
  IN [matrix |-> matrix, whole |-> whole, view |-> view, box |-> IF box = Absent THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE box,
      isFlat |-> NumIsZero(whole[2]) /\ NumIsZero(whole[5]) /\ ~NumIsZero(whole[1]) /\ ~NumIsZero(whole[6])]
\* A side of a region in pixels, where i is 1 to 4 for x, y, width and height. Room is what a percentage without a box is of.
FilterSide(got, element, space, isBoxed, i, default) ==
  LET name == <<<<120>>, <<121>>, N("width"), N("height")>>[i]
      axis == 2 - (i % 2)
      size == NumSub(space.box[axis + 2], space.box[axis])
      base == IF isBoxed THEN OneNum ELSE space.view[axis]
      given == FilterLength(got, element, SmilSeenOr(got.s, element, name, default), base)
      n == IF given = Absent THEN FilterLength(got, element, default, base) ELSE given
      own == IF ~isBoxed THEN n ELSE IF i < 3 THEN NumAdd(space.box[axis], NumMul(n, size)) ELSE NumMul(n, size)
      scale == space.whole[IF axis = 1 THEN 1 ELSE 6]
  IN IF i < 3 THEN NumAdd(NumMul(own, scale), space.whole[12 + axis]) ELSE NumMul(own, scale)
\* A rectangle from a corner and a size, which is a negative one along a mirrored axis.
FilterRoom(left, top, width, height) ==
  LET right == NumAdd(left, width)
      bottom == NumAdd(top, height)
  IN <<MathMin2(left, right), MathMin2(top, bottom), MathMax2(left, right), MathMax2(top, bottom)>>
\* The region that a filter paints in (§8), as <<left, top, right, bottom>>.
FilterRegion(got, filter, space) ==
  LET isBoxed == SmilSeen(got.s, filter, N("filterUnits")) # N("userSpaceOnUse")
      Side(i, default) == FilterSide(got, filter, space, isBoxed, i, default)
  IN FilterRoom(Side(1, N("-10%")), Side(2, N("-10%")), Side(3, N("120%")), Side(4, N("120%")))
\* Where a primitive finds what an attribute names: the last earlier primitive with that result, or else the one before it (§9.2).
FilterInput(got, element, done, name) ==
  LET word == SmilSeenOr(got.s, element, name, <<>>)
      at == {i \in DOMAIN done : done[i].name = word /\ word # <<>>}
  IN IF word \in DOMAIN FilterStandard THEN FilterStandard[word] ELSE IF at # {} THEN (CHOOSE i \in at : \A other \in at : other <= i) - 1 ELSE IF done = <<>> THEN -1 ELSE Len(done) - 1
FilterInputs(got, element, done, kind) ==
  CASE kind \in {N("feFlood"), N("feTurbulence"), N("feImage")} -> <<>>
    [] kind = N("feMerge") -> LET nodes == SelectSeq(FilterChildren(got.s, element), LAMBDA kid : ShapeLocal(got.s, kid) = N("feMergeNode")) IN [i \in DOMAIN nodes |-> FilterInput(got, nodes[i], done, N("in"))] \o <<>>
    [] kind \in {N("feBlend"), N("feComposite"), N("feDisplacementMap")} -> <<FilterInput(got, element, done, N("in")), FilterInput(got, element, done, N("in2"))>>
    [] OTHER -> <<FilterInput(got, element, done, N("in"))>>
\* The subregion of a primitive (§9.4).
FilterSubregion(got, element, space, region, done, inputs, kind) ==
  LET Union(acc, i) == PathUnion(acc, done[i + 1].region)
      isWhole == inputs = <<>> \/ kind = N("feTile") \/ \E i \in DOMAIN inputs : inputs[i] < 0
      base == IF isWhole THEN region ELSE WebFold(Union, Absent, inputs)
      Has1(name) == FilterLength(got, element, SmilSeenOr(got.s, element, name, <<>>), OneNum) # Absent
      Side(i, default) == IF Has1(<<<<120>>, <<121>>, N("width"), N("height")>>[i]) THEN FilterSide(got, element, space, space.isBoxed, i, <<48>>) ELSE default
      Edge(axis) == NumLess(space.whole[IF axis = 1 THEN 1 ELSE 6], PosZero)
      Near(axis) == base[IF Edge(axis) THEN axis + 2 ELSE axis]
      Length(axis) == LET size == NumSub(base[axis + 2], base[axis]) IN IF Edge(axis) THEN NumNeg(size) ELSE size
  IN FilterRoom(Side(1, Near(1)), Side(2, Near(2)), Side(3, Length(1)), Side(4, Length(2)))
\* The primitives whose results tell something about the page (§15.1), which mustn't steer a displacement (§15.2).
FilterIsTelling(got, element, kind) ==
  LET Needs(name) == FetchFind(ShapeValue(got, element, name), N("currentcolor"), 1) # 0
  IN CASE kind \in {N("feFlood"), N("feDropShadow")} -> Needs(N("flood-color")) [] kind \in {N("feDiffuseLighting"), N("feSpecularLighting")} -> Needs(N("lighting-color")) [] OTHER -> kind = N("feImage")
\* The primitives of a filter in order, each with its inputs, its own subregion and the part of it in the filter's region.
FilterGraph(got, filter, space, region) ==
  LET Next(done, element) ==
        LET local == ShapeLocal(got.s, element)
            named == FilterInputs(got, element, done, local)
            IsTainted(i) == IF i < 0 THEN TRUE ELSE done[i + 1].isTainted
            isOwn == FilterIsTelling(got, element, local)
            isHeld == IF local = N("feDisplacementMap") THEN IsTainted(named[2]) ELSE FALSE
            kind == IF isHeld THEN <<>> ELSE local
            inputs == IF isHeld THEN <<named[1]>> ELSE named
            own == FilterSubregion(got, element, space, region, done, inputs, kind)
            linear == ShapeValue(got, element, N("color-interpolation-filters"))
        IN Append(done, [name |-> SmilSeenOr(got.s, element, N("result"), <<>>), element |-> element, kind |-> kind, inputs |-> inputs, region |-> own, met |-> FilterMeet(region, own),
                         tile |-> IF inputs = <<>> THEN region ELSE IF inputs[1] < 0 THEN region ELSE done[inputs[1] + 1].region, isLinear |-> linear # N("sRGB") /\ WebLower(linear) # N("srgb"),
                         isTainted |-> isOwn \/ \E i \in DOMAIN named : IsTainted(named[i]), isTelling |-> isOwn \/ \E i \in DOMAIN named : IF named[i] < 0 THEN FALSE ELSE done[named[i] + 1].isTelling])
  IN WebFold(Next, <<>>, SelectSeq(FilterChildren(got.s, filter), LAMBDA kid : ShapeLocal(got.s, kid) \in FilterPrimitives))
FilterReference(got, node, filter) == FilterReferenceIn(got, filter, FilterSpace(got, node))
FilterReferenceIn(got, filter, given) ==
  LET space == [isBoxed |-> SmilSeen(got.s, filter, N("primitiveUnits")) = N("objectBoundingBox")] @@ given
      region == FilterRegion(got, filter, space)
      list == FilterGraph(got, filter, space, region)
      Text(step) ==
        SketchObject(<<<<N("inputs"), SketchNumbers([i \in DOMAIN step.inputs |-> NumFromInt(step.inputs[i])] \o <<>>)>>, <<N("region"), SketchNumbers(step.met)>>, <<N("isLinear"), SketchTruth(step.isLinear)>>>>
                     \o FilterWork(got, step.element, space, step.region, step.tile, step.kind))
  IN IF ~space.isFlat THEN N("null") ELSE SketchObject(<<<<N("region"), SketchNumbers(region)>>, <<N("primitives"), SketchList([i \in DOMAIN list |-> Text(list[i])] \o <<>>)>>>>)
FilterKind(word) == <<N("kind"), QuoteJSONString(word)>>
\* The rows that a feColorMatrix multiplies each color and one with (§9.6).
FilterRows(got, element) ==
  LET type == FilterWord(got, element, N("type"), {N("matrix"), N("saturate"), N("hueRotate"), N("luminanceToAlpha")}, N("matrix"))
      given == FilterNumbers(got, element, N("values"), <<>>)
      plain == [row \in 1..4 |-> [i \in 1..5 |-> IF i = row THEN OneNum ELSE PosZero] \o <<>>] \o <<>>
      P(n) == NumDiv(NumFromInt(n), NumFromInt(1000))
      weights == <<P(213), P(715), P(72)>>
      Weighed(row, share, turn) == [i \in 1..5 |-> IF i > 3 THEN PosZero ELSE NumAdd(NumAdd(weights[i], NumMul(share, NumSub(IF i = row THEN OneNum ELSE PosZero, weights[i]))), turn[i])] \o <<>>
      still == <<PosZero, PosZero, PosZero>>
      angle == NumDiv(NumMul(IF given = <<>> THEN PosZero ELSE given[1], MatrixPi), NumFromInt(180))
      Turn(row) == LET sines == <<<<P(-213), P(-715), P(928)>>, <<P(143), P(140), P(-283)>>, <<P(-787), P(715), P(72)>>>>[row] IN [i \in 1..3 |-> NumMul(MathSin(angle), sines[i])] \o <<>>
      share == IF given = <<>> THEN OneNum ELSE given[1]
      clear == <<PosZero, PosZero, PosZero, PosZero, PosZero>>
      light == <<P(2125), P(7154), P(721)>>
      rows == CASE type = N("luminanceToAlpha") -> <<clear, clear, clear, [i \in 1..5 |-> IF i > 3 THEN PosZero ELSE NumDiv(light[i], NumFromInt(10))] \o <<>>>>
                [] type = N("saturate") -> [row \in 1..4 |-> IF row = 4 THEN plain[4] ELSE Weighed(row, share, still)] \o <<>>
                [] type = N("hueRotate") -> [row \in 1..4 |-> IF row = 4 THEN plain[4] ELSE Weighed(row, MathCos(angle), Turn(row))] \o <<>>
                [] OTHER -> IF Len(given) # 20 THEN plain ELSE [row \in 1..4 |-> SubSeq(given, 5 * row - 4, 5 * row)] \o <<>>
  IN rows
\* The function of a channel (§9.7.1), whose element is the last one of its name.
FilterTransfer(got, element, name) ==
  LET all == SelectSeq(FilterChildren(got.s, element), LAMBDA kid : ShapeLocal(got.s, kid) = name)
      own == all[Len(all)]
      Number(word, default) == FilterNumber(got, own, word, default)
  IN IF all = <<>> THEN [type |-> N("identity"), table |-> <<>>, slope |-> OneNum, intercept |-> PosZero, amplitude |-> OneNum, exponent |-> OneNum, offset |-> PosZero]
     ELSE [type |-> FilterWord(got, own, N("type"), {N("identity"), N("table"), N("discrete"), N("linear"), N("gamma")}, N("identity")), table |-> FilterNumbers(got, own, N("tableValues"), <<>>),
           slope |-> Number(N("slope"), OneNum), intercept |-> Number(N("intercept"), PosZero), amplitude |-> Number(N("amplitude"), OneNum), exponent |-> Number(N("exponent"), OneNum), offset |-> Number(N("offset"), PosZero)]
FilterTransfers(got, element) == [i \in 1..4 |-> FilterTransfer(got, element, <<N("feFuncR"), N("feFuncG"), N("feFuncB"), N("feFuncA")>>[i])] \o <<>>
SketchTransfer(own) ==
  SketchObject(<<<<N("type"), QuoteJSONString(own.type)>>, <<N("table"), SketchNumbers(own.table)>>, <<N("slope"), CssNumberText(own.slope)>>, <<N("intercept"), CssNumberText(own.intercept)>>,
                 <<N("amplitude"), CssNumberText(own.amplitude)>>, <<N("exponent"), CssNumberText(own.exponent)>>, <<N("offset"), CssNumberText(own.offset)>>>>)
\* A length of a primitive in pixels, and a place.
FilterScale(space, axis) == NumMul(space.whole[IF axis = 1 THEN 1 ELSE 6], IF space.isBoxed THEN NumSub(space.box[axis + 2], space.box[axis]) ELSE OneNum)
FilterScaled(space, pair) == <<NumMul(pair[1], FilterScale(space, 1)), NumMul(pair[2], FilterScale(space, 2))>>
FilterSized(space, pair) == <<NumMul(pair[1], NumAbs(FilterScale(space, 1))), NumMul(pair[2], NumAbs(FilterScale(space, 2)))>>
FilterPlace(space, n, axis) == NumAdd(NumMul(IF space.isBoxed THEN NumAdd(space.box[axis], NumMul(n, NumSub(space.box[axis + 2], space.box[axis]))) ELSE n, space.whole[IF axis = 1 THEN 1 ELSE 6]), space.whole[12 + axis])
FilterBy(got, element, space, default) == FilterScaled(space, <<FilterNumber(got, element, N("dx"), default), FilterNumber(got, element, N("dy"), default)>>)
\* The light source of a lighting primitive (§9.10.1 on), whose place is in pixels, or Absent.
FilterLight(got, element, space) ==
  LET kids == SelectSeq(FilterChildren(got.s, element), LAMBDA kid : ShapeLocal(got.s, kid) \in {N("feDistantLight"), N("fePointLight"), N("feSpotLight")})
      own == kids[1]
      kind == ShapeLocal(got.s, own)
      Number(name) == FilterNumber(got, own, name, PosZero)
      Angle(name) == NumDiv(NumMul(Number(name), MatrixPi), NumFromInt(180))
      Point(names) == <<FilterPlace(space, Number(names[1]), 1), FilterPlace(space, Number(names[2]), 2), NumMul(Number(names[3]), NumAbs(FilterScale(space, 1)))>>
      at == Point(<<<<120>>, <<121>>, <<122>>>>)
      hasCone == SvgParseNumbers(SmilSeenOr(got.s, own, N("limitingConeAngle"), <<>>)) \notin {Absent, <<>>}
  IN IF kids = <<>> THEN Absent
     ELSE IF kind = N("feDistantLight") THEN [kind |-> N("distant"), azimuth |-> Angle(N("azimuth")), elevation |-> Angle(N("elevation"))]
     ELSE IF kind = N("fePointLight") THEN [kind |-> N("point"), at |-> at]
     ELSE [kind |-> N("spot"), at |-> at, aim |-> Point(<<N("pointsAtX"), N("pointsAtY"), N("pointsAtZ")>>), exponent |-> FilterNumber(got, own, N("specularExponent"), OneNum), cone |-> IF hasCone THEN NumAbs(Angle(N("limitingConeAngle"))) ELSE Absent]
SketchLight(light) ==
  LET at == <<N("at"), SketchNumbers(light.at)>> IN
  IF light = Absent THEN N("null")
  ELSE CASE light.kind = N("distant") -> SketchObject(<<FilterKind(light.kind), <<N("azimuth"), CssNumberText(light.azimuth)>>, <<N("elevation"), CssNumberText(light.elevation)>>>>)
         [] light.kind = N("point") -> SketchObject(<<FilterKind(light.kind), at>>)
         [] OTHER -> SketchObject(<<FilterKind(light.kind), at, <<N("aim"), SketchNumbers(light.aim)>>, <<N("exponent"), CssNumberText(light.exponent)>>, <<N("cone"), IF light.cone = Absent THEN N("null") ELSE CssNumberText(light.cone)>>>>)
\* What a lighting primitive multiplies its light by, and a specular one's exponent.
FilterShine(got, element, isSpecular) ==
  [isSpecular |-> isSpecular, surfaceScale |-> FilterNumber(got, element, N("surfaceScale"), OneNum), constant |-> MathMax2(PosZero, FilterNumber(got, element, IF isSpecular THEN N("specularConstant") ELSE N("diffuseConstant"), OneNum)),
   exponent |-> FilterNumber(got, element, N("specularExponent"), OneNum)]
FilterWork(got, element, space, own, tile, kind) ==
  LET Sized(pair) == SketchNumbers(FilterSized(space, pair))
      Of(name, default) == FilterNumber(got, element, name, default)
      blur == <<N("deviations"), Sized(FilterPair(got, element, N("stdDeviation"), PosZero))>>
      two == NumFromInt(2)
      By(default) == <<N("by"), SketchNumbers(FilterBy(got, element, space, default))>>
      Lighting(isSpecular) ==
        LET shine == FilterShine(got, element, isSpecular) IN
        <<FilterKind(N("light")), <<N("ink"), SketchInk(FilterInk(got, element, N("lighting")))>>,
          <<N("lighting"), SketchObject(<<<<N("isSpecular"), SketchTruth(isSpecular)>>, <<N("surfaceScale"), CssNumberText(shine.surfaceScale)>>, <<N("constant"), CssNumberText(shine.constant)>>,
                                          <<N("exponent"), CssNumberText(shine.exponent)>>, <<N("light"), SketchLight(FilterLight(got, element, space))>>>>)>>>>
  IN CASE kind = <<>> -> <<FilterKind(N("source"))>>
       [] kind = N("feFlood") -> <<FilterKind(N("flood")), <<N("ink"), SketchInk(FilterInk(got, element, N("flood")))>>>>
       [] kind = N("feColorMatrix") -> <<FilterKind(N("matrix")), <<N("rows"), SketchList(ConcatMap(FilterRows(got, element), LAMBDA row : <<SketchNumbers(row)>>))>>>>
       [] kind = N("feComponentTransfer") -> <<FilterKind(N("transfer")), <<N("functions"), SketchList(ConcatMap(FilterTransfers(got, element), LAMBDA one : <<SketchTransfer(one)>>))>>>>
       [] kind = N("feOffset") -> <<FilterKind(N("offset")), By(PosZero)>>
       [] kind = N("feMerge") -> <<FilterKind(N("merge"))>>
       [] kind = N("feBlend") -> <<FilterKind(N("blend")), <<N("mode"), QuoteJSONString(FilterWord(got, element, N("mode"), CanvasBlends, N("normal")))>>>>
       [] kind = N("feComposite") -> <<FilterKind(N("composite")), <<N("operator"), QuoteJSONString(FilterWord(got, element, N("operator"), {N("over"), N("in"), N("out"), N("atop"), N("xor"), N("lighter"), N("arithmetic")}, N("over")))>>,
                                       <<N("factors"), SketchNumbers(<<Of(N("k1"), PosZero), Of(N("k2"), PosZero), Of(N("k3"), PosZero), Of(N("k4"), PosZero)>>)>>>>
       [] kind = N("feGaussianBlur") -> <<FilterKind(N("blur")), blur>>
       [] kind = N("feDropShadow") -> <<FilterKind(N("shadow")), <<N("deviations"), Sized(FilterPair(got, element, N("stdDeviation"), two))>>, By(two), <<N("ink"), SketchInk(FilterInk(got, element, N("flood")))>>>>
       [] kind = N("feMorphology") -> <<FilterKind(N("morphology")), <<N("isDilating"), SketchTruth(SmilSeen(got.s, element, N("operator")) = N("dilate"))>>, <<N("radii"), Sized(FilterPair(got, element, N("radius"), PosZero))>>>>
       [] kind = N("feTile") -> <<FilterKind(N("tile")), <<N("tile"), SketchNumbers(tile)>>>>
       [] kind = N("feDisplacementMap") ->
            LET Channel(name) == LET at == {i \in 1..4 : <<<<82>>, <<71>>, <<66>>, <<65>>>>[i] = SmilSeenOr(got.s, element, name, <<65>>)} IN NumFromInt(IF at = {} THEN 3 ELSE (CHOOSE i \in at : TRUE) - 1)
                scale == Of(N("scale"), PosZero)
            IN <<FilterKind(N("displacement")), <<N("scales"), SketchNumbers(FilterScaled(space, <<scale, scale>>))>>, <<N("channels"), SketchNumbers(<<Channel(N("xChannelSelector")), Channel(N("yChannelSelector"))>>)>>>>
       [] kind = N("feConvolveMatrix") -> FilterConvolve(got, element, space)
       [] kind = N("feDiffuseLighting") -> Lighting(FALSE)
       [] kind = N("feSpecularLighting") -> Lighting(TRUE)
       [] kind = N("feTurbulence") ->
            LET frequencies == FilterPair(got, element, N("baseFrequency"), PosZero)
                whole == space.whole
                User(n, axis) == NumDiv(NumSub(n, whole[12 + axis]), whole[IF axis = 1 THEN 1 ELSE 6])
                left == User(own[1], 1)
                top == User(own[2], 2)
                tiled == IF SmilSeen(got.s, element, N("stitchTiles")) # N("stitch") THEN N("null") ELSE SketchNumbers(<<left, top, NumSub(User(own[3], 1), left), NumSub(User(own[4], 2), top)>>)
                noise == SketchObject(<<<<N("frequencies"), SketchNumbers(<<MathMax2(PosZero, frequencies[1]), MathMax2(PosZero, frequencies[2])>>)>>, <<N("octaves"), CssNumberText(MathMin2(MathMax2(PosZero, Of(N("numOctaves"), OneNum)), NumFromInt(10)))>>, <<N("seed"), CssNumberText(Of(N("seed"), PosZero))>>,
                                        <<N("isFractal"), SketchTruth(SmilSeen(got.s, element, N("type")) = N("fractalNoise"))>>, <<N("tile"), tiled>>>>)
            IN <<FilterKind(N("noise")), <<N("noise"), noise>>, <<N("from"), SketchNumbers(<<whole[13], whole[14]>>)>>, <<N("scales"), SketchNumbers(<<whole[1], whole[6]>>)>>>>
       [] kind = N("feImage") -> FilterImage(got, element, space, own)
\* The element in a document that a feImage element shows, Null for a missing one, or Absent where it shows a picture.
FilterImageOf(s, element) ==
  LET at == SvgHref(s, element)
      href == IF at = 0 THEN WebAttrOr(s, element, N("href"), <<>>) ELSE O(s, element).slots.attrs[at].value
  IN IF href = <<>> THEN Null ELSE IF href[1] = 35 THEN ShapeReferent(s, element, href) ELSE Absent
\* Where the primitive's region starts, in the units of its element. Browsers draw an element that a feImage without a place names from there.
FilterStart(space, own, axis) ==
  LET scale == space.whole[IF axis = 1 THEN 1 ELSE 6]
      at == NumDiv(NumSub(own[IF NumLess(scale, PosZero) THEN axis + 2 ELSE axis], space.whole[12 + axis]), scale)
      size == NumSub(space.box[axis + 2], space.box[axis])
  IN IF ~space.isBoxed THEN at ELSE IF NumIsZero(size) THEN PosZero ELSE NumDiv(NumSub(at, space.box[axis]), size)
\* An image primitive (§9.15), whose picture fills its subregion as one in an image element does.
FilterImage(got, element, space, own) ==
  LET of == FilterImageOf(got.s, element)
      asked == ImageOf(got.s, element).current
      request == FilmFaced(got, LayoutTarget(element), asked)
      clear == <<FilterKind(N("merge"))>>
      Side(name, axis) == LET n == FilterLength(got, element, SmilSeenOr(got.s, element, name, <<>>), IF space.isBoxed THEN OneNum ELSE space.view[axis]) IN IF n = Absent THEN FilterStart(space, own, axis) ELSE n
      inner == MatrixTimes(IF space.isBoxed THEN MatrixTimes(space.matrix, VectorUnit(space.box)) ELSE space.matrix, MatrixMove(Side(<<120>>, 1), Side(<<121>>, 2), PosZero))
      shape == ShapeOwn(got, of, space.view)
      ops == IF shape.m = Absent THEN <<>> ELSE VectorOps(got, of, shape.view, MatrixTimes(inner, shape.m), {}, InkSheet)
      aspect == SketchAspect(SvgAspectSeen(got.s, element))
      size == RimSize(own)
      hasSize == NumLess(PosZero, size[1]) /\ NumLess(PosZero, size[2])
      drawing == SketchDrawing(got.s, element, request, SketchFitted(request, size, aspect[1]))
      content == SketchObject(<<<<N("source"), QuoteJSONString(SketchUrl(request))>>, <<N("paint"), N("\"\"")>>, <<N("fit"), QuoteJSONString(aspect[1])>>, <<N("position"), QuoteJSONString(aspect[2])>>, <<N("view"), SketchNumbers(LayoutWholeView)>>, <<N("drawing"), drawing>>>>)
  IN IF of = Absent THEN IF request.data = Absent \/ ~hasSize THEN clear ELSE <<FilterKind(N("picture")), <<N("content"), content>>, <<N("area"), SketchNumbers(own)>>>>
     ELSE IF ShapeLocal(got.s, of) \notin ShapeDrawn THEN clear
     ELSE IF ~VectorIsKnown(got, of) THEN <<FilterKind(N("unknown")), <<N("what"), N("\"feImage of text or images\"")>>>>
     ELSE <<FilterKind(N("drawing")), <<N("drawing"), InkDrawing(ops, <<OneNum, OneNum>>, <<OneNum, OneNum>>)>>>>
\* A convolution (§9.9). One with a wrong attribute passes on what it's given.
FilterConvolve(got, element, space) ==
  LET order == [i \in 1..2 |-> MathTrunc(FilterPair(got, element, N("order"), NumFromInt(3))[i])] \o <<>>
      kernel == FilterNumbers(got, element, N("kernelMatrix"), <<>>)
      sum == WebFold(LAMBDA acc, n : NumAdd(acc, n), PosZero, kernel)
      divisor == FilterNumber(got, element, N("divisor"), PosZero)
      Middle(n) == MathFloor(NumDiv(n, NumFromInt(2)))
      target == <<FilterNumber(got, element, N("targetX"), Middle(order[1])), FilterNumber(got, element, N("targetY"), Middle(order[2]))>>
      isGood == /\ \A i \in 1..2 : NumLess(PosZero, order[i]) /\ ~NumLess(target[i], PosZero) /\ NumLess(target[i], order[i])
                /\ NumMul(order[1], order[2]) = NumFromInt(Len(kernel))
      \* A mirrored element has a mirrored kernel.
      IsMirrored(axis) == NumLess(space.whole[IF axis = 1 THEN 1 ELSE 6], PosZero)
      Turned(n, axis) == IF IsMirrored(axis) THEN NumToInt(order[axis]) - 1 - n ELSE n
      Cell(i) == kernel[Turned((i - 1) \div NumToInt(order[1]), 2) * NumToInt(order[1]) + Turned((i - 1) % NumToInt(order[1]), 1) + 1]
      shown == IF IsMirrored(1) \/ IsMirrored(2) THEN [i \in DOMAIN kernel |-> Cell(i)] \o <<>> ELSE kernel
      aim == [axis \in 1..2 |-> NumFromInt(Turned(NumToInt(target[axis]), axis))] \o <<>>
  IN IF ~isGood THEN <<FilterKind(N("source"))>>
     ELSE <<FilterKind(N("convolve")), <<N("order"), SketchNumbers(order)>>, <<N("kernel"), SketchNumbers(shown)>>, <<N("divisor"), CssNumberText(IF ~NumIsZero(divisor) THEN divisor ELSE IF NumIsZero(sum) THEN OneNum ELSE sum)>>,
            <<N("bias"), CssNumberText(FilterNumber(got, element, N("bias"), PosZero))>>, <<N("target"), SketchNumbers(aim)>>, <<N("edge"), QuoteJSONString(FilterWord(got, element, N("edgeMode"), {N("duplicate"), N("wrap"), N("mirror"), N("none")}, N("duplicate")))>>,
            <<N("isAlphaKept"), SketchTruth(SmilSeen(got.s, element, N("preserveAlpha")) = N("true"))>>>>
