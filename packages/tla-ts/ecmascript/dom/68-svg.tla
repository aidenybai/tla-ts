\* The SVG DOM's data types (SVG §4.5 to §4.9). A live object's slot source is the attribute it reflects,
\* [kind |-> "attr", element, local, name], the list or transform that holds it, or Null once it's detached,
\* and isFixed tells one that a script reads through animVal. An element's slot live lists the objects that
\* its attributes update.
SvgFloat(n) ==
  LET rounded == MathFround(n)
      most == StrToNum(N("3.4028234663852886e+38"))
  IN IF NumIsFinite(rounded) \/ NumIsNaN(rounded) THEN rounded ELSE IF NumLess(rounded, PosZero) THEN NumNeg(most) ELSE most
SvgZero == [n |-> PosZero, unit |-> <<>>]
SvgNumberText(n) ==
  LET text == NumToPrecision(n, 6)
      e == WebFind(text, {101}, 1)
      digits == SubSeq(text, 1, e - 1)
  IN IF NumIsZero(n) \/ ~NumIsFinite(n) THEN NumToString(n) ELSE (IF 46 \in Range(digits) THEN SvgTrimZeros(digits, Len(digits)) ELSE digits) \o WebFrom(text, e)
SvgTrimZeros(units, i) == IF units[i] = 48 THEN SvgTrimZeros(units, i - 1) ELSE SubSeq(units, 1, IF units[i] = 46 THEN i - 1 ELSE i)

\* What the live attributes of each element reflect: the content attribute, a pair's part and the initial value.
SvgLocals ==
  [className |-> N("class"), in1 |-> N("in"), orientType |-> N("orient"), orientAngle |-> N("orient"), animatedPoints |-> N("points"),
   kernelUnitLengthX |-> N("kernelUnitLength"), kernelUnitLengthY |-> N("kernelUnitLength"), stdDeviationX |-> N("stdDeviation"),
   stdDeviationY |-> N("stdDeviation"), baseFrequencyX |-> N("baseFrequency"), baseFrequencyY |-> N("baseFrequency"), orderX |-> N("order"),
   orderY |-> N("order"), radiusX |-> N("radius"), radiusY |-> N("radius")]
SvgFirsts == {"kernelUnitLengthX", "stdDeviationX", "baseFrequencyX", "orderX", "radiusX"}
SvgSeconds == {"kernelUnitLengthY", "stdDeviationY", "baseFrequencyY", "orderY", "radiusY"}
SvgInitials ==
  ("SVGFilterElement.x" :> N("-10%")) @@ ("SVGFilterElement.y" :> N("-10%")) @@ ("SVGFilterElement.width" :> N("120%")) @@ ("SVGFilterElement.height" :> N("120%"))
  @@ ("SVGMaskElement.x" :> N("-10%")) @@ ("SVGMaskElement.y" :> N("-10%")) @@ ("SVGMaskElement.width" :> N("120%")) @@ ("SVGMaskElement.height" :> N("120%"))
  @@ ("SVGLinearGradientElement.x1" :> N("0%")) @@ ("SVGLinearGradientElement.y1" :> N("0%")) @@ ("SVGLinearGradientElement.x2" :> N("100%"))
  @@ ("SVGLinearGradientElement.y2" :> N("0%")) @@ ("SVGMarkerElement.markerWidth" :> N("3")) @@ ("SVGMarkerElement.markerHeight" :> N("3"))
  @@ ("SVGRadialGradientElement.cx" :> N("50%")) @@ ("SVGRadialGradientElement.cy" :> N("50%")) @@ ("SVGRadialGradientElement.r" :> N("50%"))
  @@ ("SVGRadialGradientElement.fx" :> N("50%")) @@ ("SVGRadialGradientElement.fy" :> N("50%")) @@ ("SVGRadialGradientElement.fr" :> N("0%"))
  @@ ("SVGSVGElement.width" :> N("100%")) @@ ("SVGSVGElement.height" :> N("100%")) @@ ("SVGFEDropShadowElement.dx" :> N("2")) @@ ("SVGFEDropShadowElement.dy" :> N("2"))
  @@ ("SVGFEDropShadowElement.stdDeviationX" :> N("2")) @@ ("SVGFEDropShadowElement.stdDeviationY" :> N("2")) @@ (".slope" :> N("1")) @@ (".amplitude" :> N("1"))
  @@ (".exponent" :> N("1")) @@ (".divisor" :> N("1")) @@ (".diffuseConstant" :> N("1")) @@ (".surfaceScale" :> N("1")) @@ (".specularConstant" :> N("1"))
  @@ (".specularExponent" :> N("1")) @@ (".numOctaves" :> N("1")) @@ (".orderX" :> N("3")) @@ (".orderY" :> N("3")) @@ (".in1" :> <<>>)
SvgFilterInitials == [x |-> N("0%"), y |-> N("0%"), width |-> N("100%"), height |-> N("100%")]
SvgInitial(s, element, name) ==
  LET iface == O(s, element).slots.iface
      key == iface \o "." \o name
      isPrimitive == Len(iface) > 5 /\ SubSeq(iface, 1, 5) = "SVGFE" /\ iface \notin {"SVGFEPointLightElement", "SVGFESpotLightElement"}
  IN IF key \in DOMAIN SvgInitials THEN SvgInitials[key] ELSE IF isPrimitive /\ name \in DOMAIN SvgFilterInitials THEN SvgFilterInitials[name]
     ELSE IF "." \o name \in DOMAIN SvgInitials THEN SvgInitials["." \o name] ELSE N("0")
SvgUnitWords == <<N("userSpaceOnUse"), N("objectBoundingBox")>>
SvgEdgeWords == <<N("duplicate"), N("wrap"), N("none")>>
SvgChannelWords == <<N("R"), N("G"), N("B"), N("A")>>
\* The keywords of each enumerated attribute, by number, and the number of its initial value.
SvgKeywords ==
  (".lengthAdjust" :> <<<<N("spacing"), N("spacingAndGlyphs")>>, 1>>) @@ (".method" :> <<<<N("align"), N("stretch")>>, 1>>) @@ (".spacing" :> <<<<N("auto"), N("exact")>>, 2>>)
  @@ (".side" :> <<<<N("left"), N("right")>>, 1>>) @@ (".markerUnits" :> <<<<N("userSpaceOnUse"), N("strokeWidth")>>, 2>>) @@ (".orientType" :> <<<<N("auto"), <<48>>, N("auto-start-reverse")>>, 2>>)
  @@ (".gradientUnits" :> <<SvgUnitWords, 2>>) @@ (".patternUnits" :> <<SvgUnitWords, 2>>) @@ (".patternContentUnits" :> <<SvgUnitWords, 1>>) @@ (".clipPathUnits" :> <<SvgUnitWords, 1>>)
  @@ (".maskUnits" :> <<SvgUnitWords, 2>>) @@ (".maskContentUnits" :> <<SvgUnitWords, 1>>) @@ (".filterUnits" :> <<SvgUnitWords, 2>>) @@ (".primitiveUnits" :> <<SvgUnitWords, 1>>)
  @@ (".spreadMethod" :> <<<<N("pad"), N("reflect"), N("repeat")>>, 1>>)
  @@ (".mode" :> <<<<N("normal"), N("multiply"), N("screen"), N("darken"), N("lighten"), N("overlay"), N("color-dodge"), N("color-burn"), N("hard-light"), N("soft-light"),
                     N("difference"), N("exclusion"), N("hue"), N("saturation"), N("color"), N("luminosity")>>, 1>>)
  @@ ("SVGFEColorMatrixElement.type" :> <<<<N("matrix"), N("saturate"), N("hueRotate"), N("luminanceToAlpha")>>, 1>>)
  @@ ("SVGFETurbulenceElement.type" :> <<<<N("fractalNoise"), N("turbulence")>>, 2>>) @@ (".type" :> <<<<N("identity"), N("table"), N("discrete"), N("linear"), N("gamma")>>, 1>>)
  @@ ("SVGFECompositeElement.operator" :> <<<<N("over"), N("in"), N("out"), N("atop"), N("xor"), N("arithmetic")>>, 1>>) @@ (".operator" :> <<<<N("erode"), N("dilate")>>, 1>>)
  @@ ("SVGFEGaussianBlurElement.edgeMode" :> <<SvgEdgeWords, 3>>) @@ (".edgeMode" :> <<SvgEdgeWords, 1>>) @@ (".stitchTiles" :> <<<<N("stitch"), N("noStitch")>>, 2>>)
  @@ (".xChannelSelector" :> <<SvgChannelWords, 4>>) @@ (".yChannelSelector" :> <<SvgChannelWords, 4>>)
SvgKeywordsOf(s, element, name) ==
  LET key == O(s, element).slots.iface \o "." \o name IN IF key \in DOMAIN SvgKeywords THEN SvgKeywords[key] ELSE SvgKeywords["." \o name]

\* Parsing: a length or an angle as [n, unit], where a percentage's unit is a percent sign.
SvgLengthUnits == <<<<>>, <<37>>, N("em"), N("ex"), N("px"), N("cm"), N("mm"), N("in"), N("pt"), N("pc")>>
SvgAngleUnits == <<<<>>, N("deg"), N("rad"), N("grad")>>
SvgOtherUnits == {N("ch"), N("rem"), N("cap"), N("ic"), N("lh"), N("rlh"), N("vw"), N("vh"), N("vmin"), N("vmax"), N("q")}
SvgTokens(units) == CssTokens(CssPrepared(units), 1, 0, <<>>).v
SvgMeasure(token, known) ==
  LET unit == IF token.t = "percentage" THEN <<37>> ELSE WebLower(token.v)
      tree == CssMathOf(token, IF <<>> \in known THEN "length" ELSE "angle")
      sum == IF tree = Absent THEN [k |-> "none"] ELSE CssSimplified(tree, <<>>)
      isSum == IF sum.k = "num" THEN sum.unit \in known ELSE FALSE
  IN IF token.t = "function" THEN IF unit \in CssMathNames THEN IF isSum THEN [n |-> SvgFloat(sum.n), unit |-> sum.unit] ELSE Absent ELSE Absent
  ELSE IF token.t \notin {"number", "dimension", "percentage"} THEN Absent
  ELSE IF unit \in known THEN [n |-> SvgFloat(StrToNum(token.raw)), unit |-> unit] ELSE Absent
SvgParseOne(units, known) == LET tokens == CssTrim(SvgTokens(units)) IN IF Len(tokens) # 1 THEN Absent ELSE SvgMeasure(tokens[1], known)
SvgAllLengths == Range(SvgLengthUnits) \cup SvgOtherUnits
SvgParseLength(units) == SvgParseOne(units, SvgAllLengths)
SvgAllAngles == Range(SvgAngleUnits) \cup {N("turn")}
SvgParseAngle(units) == SvgParseOne(units, SvgAllAngles)
\* A list's tokens, between which may be one comma, or Absent where commas are wrong.
SvgListed(tokens, i, isAfterComma, acc) ==
  IF i > Len(tokens) THEN IF isAfterComma THEN Absent ELSE acc
  ELSE IF tokens[i].t = "space" THEN SvgListed(tokens, i + 1, isAfterComma, acc)
  ELSE IF CssIsChar(tokens, i, 44) THEN IF isAfterComma \/ acc = <<>> THEN Absent ELSE SvgListed(tokens, i + 1, TRUE, acc)
  ELSE SvgListed(tokens, i + 1, FALSE, Append(acc, tokens[i]))
SvgParseMany(units, known) ==
  LET tokens == SvgListed(SvgTokens(units), 1, FALSE, <<>>)
      list == [i \in DOMAIN tokens |-> SvgMeasure(tokens[i], known)]
  IN IF tokens = Absent THEN Absent ELSE IF \E i \in DOMAIN list : list[i] = Absent THEN Absent ELSE list
SvgParseNumbers(units) == LET list == SvgParseMany(units, {<<>>}) IN IF list = Absent THEN Absent ELSE [i \in DOMAIN list |-> list[i].n]
SvgFunctionNames == <<N("matrix"), N("translate"), N("scale"), N("rotate"), N("skewX"), N("skewY")>>
SvgFunctionCounts == <<{6}, {1, 2}, {1, 2}, {1, 3}, {1}, {1}>>
SvgFunctionNumber(name) == LET at == {i \in 1..6 : WebLower(SvgFunctionNames[i]) = WebLower(name)} IN IF at = {} THEN 0 ELSE CHOOSE i \in at : TRUE
SvgParseTransform(token) ==
  LET kind == SvgFunctionNumber(token.v)
      tokens == SvgListed(token.args, 1, FALSE, <<>>)
      Argument(i) ==
        IF tokens[i].t = "number" THEN StrToNum(tokens[i].raw) ELSE IF kind = 2 \/ (kind = 4 /\ i > 1) THEN MatrixLength(tokens[i]) ELSE IF kind \in 4..6 /\ i = 1 THEN MatrixAngle(tokens[i]) ELSE Absent
      args == [i \in DOMAIN tokens |-> Argument(i)]
      other == MatrixFunction(token)
  IN IF token.t # "function" THEN Absent
     ELSE IF kind = 0 THEN IF other = Absent THEN Absent ELSE [kind |-> 0, args |-> <<>>, matrix |-> other]
     ELSE IF tokens = Absent \/ Len(tokens) \notin SvgFunctionCounts[kind] \/ \E i \in DOMAIN args : args[i] = Absent THEN Absent
     ELSE [kind |-> kind, args |-> args, matrix |-> SvgMatrixOf(kind, args)]
SvgMatrixOf(kind, args) ==
  LET Second(default) == IF Len(args) > 1 THEN args[2] ELSE default IN
  CASE kind = 1 -> MatrixOf2D(args)
    [] kind = 2 -> MatrixMove(args[1], Second(PosZero), PosZero)
    [] kind = 3 -> MatrixScale(args[1], Second(args[1]), OneNum)
    [] kind = 4 -> IF Len(args) = 1 THEN MatrixTurn(args[1]) ELSE MatrixAround(MatrixIdentity, MatrixTurn(args[1]), args[2], args[3], PosZero)
    [] kind = 5 -> MatrixSkew(args[1], PosZero)
    [] OTHER -> MatrixSkew(PosZero, args[1])
SvgParseTransforms(units) ==
  LET tokens == SvgListed(SvgTokens(units), 1, FALSE, <<>>)
      list == [i \in DOMAIN tokens |-> SvgParseTransform(tokens[i])]
  IN CASE tokens = Absent -> Absent
       [] Len(tokens) = 1 /\ CssIsWord(tokens, 1, N("none")) -> <<>>
       [] \E i \in DOMAIN list : list[i] = Absent -> Absent
       [] OTHER -> list
SvgPairsOf(numbers) == IF numbers = Absent THEN Absent ELSE [i \in 1..(Len(numbers) \div 2) |-> [x |-> Num(numbers[2 * i - 1]), y |-> Num(numbers[2 * i])]]

\* The live objects. SvgFields gives what an attribute's text says that an object holds, and SvgText the reverse.
SvgPositive == {N("width"), N("height"), N("r"), N("rx"), N("ry"), N("fr"), N("markerWidth"), N("markerHeight"), N("textLength")}
SvgIsValid(local, value) == value # Absent /\ ~(local \in SvgPositive /\ NumLess(value.n, PosZero))
SvgLengthOf(s, source, text) ==
  LET value == IF text = Absent THEN Absent ELSE SvgParseLength(text)
  IN IF SvgIsValid(source.local, value) THEN value ELSE SvgParseLength(SvgInitial(s, source.element, source.name))
SvgItems(s, iface, source, text) ==
  LET numbers == IF text = Absent THEN Absent ELSE SvgParseNumbers(text)
      lengths == SvgParseMany(text, SvgAllLengths)
      list == CASE text = Absent -> Absent
                [] iface = "SVGNumberList" -> IF numbers = Absent THEN Absent ELSE [i \in DOMAIN numbers |-> [n |-> numbers[i]]]
                [] iface = "SVGLengthList" -> lengths
                [] iface = "SVGPointList" -> SvgPairsOf(numbers)
                [] iface = "SVGTransformList" -> SvgParseTransforms(text)
                [] OTHER -> LET words == IF source.local = N("systemLanguage") THEN SvgCommaWords(text) ELSE WebSplit(text, 1, 1, <<>>) IN [i \in DOMAIN words |-> Str(words[i])]
  IN IF list = Absent THEN <<>> ELSE list
SvgCommaWords(text) == LET parts == WebSplitOn(text, 44) IN [i \in DOMAIN parts |-> WebStrip(parts[i])]
SvgItemInterfaces == [SVGNumberList |-> "SVGNumber", SVGLengthList |-> "SVGLength", SVGPointList |-> "DOMPoint", SVGTransformList |-> "SVGTransform"]
SvgJoin(list, separator) == ConcatMap([i \in DOMAIN list |-> i], LAMBDA i : IF i = 1 THEN list[1] ELSE separator \o list[i])
SvgText(s, v) ==
  LET slots == O(s, v).slots IN
  CASE slots.iface \in {"SVGLength", "SVGAngle"} -> SvgNumberText(slots.n) \o slots.unit
    [] slots.iface = "SVGNumber" -> SvgNumberText(slots.n)
    [] slots.iface = "DOMPoint" -> SvgNumberText(slots.x.value) \o <<44>> \o SvgNumberText(slots.y.value)
    [] slots.iface = "DOMRect" -> SvgJoin(<<SvgNumberText(slots.x.value), SvgNumberText(slots.y.value), SvgNumberText(slots.width.value), SvgNumberText(slots.height.value)>>, <<32>>)
    [] slots.iface = "SVGTransform" -> MatrixText(MatrixSlots(s, slots.matrix))
    [] slots.iface = "SVGStringList" -> SvgJoin([i \in DOMAIN slots.items |-> slots.items[i].value], IF slots.source.local = N("systemLanguage") THEN <<44>> ELSE <<32>>)
    [] OTHER -> SvgJoin([i \in DOMAIN slots.items |-> SvgText(s, slots.items[i])], <<32>>)
SvgMakeTransform(s, fields, source, isFixed) ==
  LET made == WebAlloc(s, "SVGTransform", [kind |-> fields.kind, args |-> fields.args, matrix |-> Null, source |-> source, isFixed |-> isFixed])
      matrix == WebAlloc(made.s, "DOMMatrix", fields.matrix @@ [source |-> [kind |-> "transform", of |-> made.v], isFixed |-> isFixed])
  IN [s |-> SetSlots(matrix.s, made.v, [matrix |-> matrix.v]), v |-> made.v]
SvgMakeItem(s, list, fields) ==
  LET slots == O(s, list).slots
      source == [kind |-> "list", of |-> list]
      point == [x |-> IntV(0), y |-> IntV(0), z |-> IntV(0), w |-> IntV(1), source |-> source, isFixed |-> slots.isFixed]
  IN CASE slots.iface = "SVGTransformList" -> SvgMakeTransform(s, fields, source, slots.isFixed)
       [] slots.iface = "SVGPointList" -> WebAlloc(s, "DOMPoint", fields @@ point)
       [] OTHER -> WebAlloc(s, SvgItemInterfaces[slots.iface], fields @@ [source |-> source, isFixed |-> slots.isFixed, name |-> slots.source.name, element |-> slots.source.element])
SvgSetItem(s, item, fields) ==
  IF "matrix" \notin DOMAIN fields THEN SetSlots(s, item, fields)
  ELSE SetSlots(SetSlots(s, item, [kind |-> fields.kind, args |-> fields.args]), O(s, item).slots.matrix, fields.matrix)
SvgDetach(s, item) ==
  LET slots == O(s, item).slots
      s1 == SetSlots(s, item, [source |-> Null, isFixed |-> FALSE, element |-> Null, name |-> ""])
  IN IF item.type = "string" THEN s ELSE IF slots.iface = "SVGTransform" THEN SetSlots(s1, slots.matrix, [isFixed |-> FALSE]) ELSE s1
SvgDetachAll(s, items) == IF items = <<>> THEN s ELSE SvgDetachAll(SvgDetach(s, Head(items)), Tail(items))
SvgFillList(s, list, values, i, acc) ==
  LET items == O(s, list).slots.items
      made == SvgMakeItem(s, list, values[i])
  IN CASE i > Len(values) -> SetSlots(SvgDetachAll(s, WebFrom(items, i)), list, [items |-> acc])
       [] i <= Len(items) -> SvgFillList(SvgSetItem(s, items[i], values[i]), list, values, i + 1, Append(acc, items[i]))
       [] OTHER -> SvgFillList(made.s, list, values, i + 1, Append(acc, made.v))
SvgRefresh(s, v) ==
  LET slots == O(s, v).slots
      source == slots.source
      text == IF slots.isFixed THEN SmilSeen(s, source.element, source.local) ELSE WebAttrOrAbsent(s, source.element, source.local)
      items == SvgItems(s, slots.iface, source, text)
      angle == IF text = Absent THEN Absent ELSE SvgParseAngle(text)
      box == IF text = Absent THEN Absent ELSE SvgParseNumbers(text)
      isBox == IF box = Absent THEN FALSE ELSE Len(box) = 4 /\ ~NumLess(box[3], PosZero) /\ ~NumLess(box[4], PosZero)
      Side(i) == IF isBox THEN Num(box[i]) ELSE IntV(0)
      s1 == SetSlots(s, v, [text |-> text])
  IN CASE slots.text = text /\ slots.iface = "SVGLength" -> IF text = Absent \/ SvgIsValid(source.local, [n |-> slots.n]) THEN s ELSE SetSlots(s, v, SvgLengthOf(s, source, Absent))
       [] slots.text = text -> s
       [] slots.iface = "SVGLength" -> SetSlots(s1, v, SvgLengthOf(s, source, text))
       [] slots.iface = "SVGAngle" -> SetSlots(s1, v, IF angle = Absent THEN SvgZero ELSE angle)
       [] slots.iface = "DOMRect" -> SetSlots(s1, v, [x |-> Side(1), y |-> Side(2), width |-> Side(3), height |-> Side(4)])
       [] slots.iface = "SVGStringList" -> SetSlots(s1, v, [items |-> items])
       [] OTHER -> SvgFillList(s1, v, items, 1, <<>>)
SvgSync(s, live, local) ==
  IF live = <<>> THEN s ELSE SvgSync(IF O(s, Head(live)).slots.source.local = local THEN SvgRefresh(s, Head(live)) ELSE s, Tail(live), local)
SvgAttrChanged(s, element, local) == LET slots == O(s, element).slots IN IF "live" \in DOMAIN slots THEN SvgSync(s, slots.live, local) ELSE s
\* Writes what an object holds back to its attribute.
SvgCommit(s, v) ==
  LET slots == O(s, v).slots
      source == slots.source
      text == SvgText(s, v)
      matrix == MatrixSlots(s, v)
      plane == [i \in 1..6 |-> matrix.m[MatrixPlane[i]]]
  IN CASE source = Null -> s
       [] source.kind = "list" -> SvgCommit(s, source.of)
       [] source.kind = "port" -> SetSlots(s, source.of, [pan |-> <<slots.x.value, slots.y.value>>])
       [] source.kind = "transform" -> SvgCommit(SetSlots(s, source.of, [kind |-> IF matrix.is2D THEN 1 ELSE 0, args |-> IF matrix.is2D THEN plane ELSE <<>>]), source.of)
       [] OTHER -> WebPutAttr(SetSlots(s, v, [text |-> text]), source.element, Null, Null, source.local, text)
SvgIsFixed(s, this) == LET slots == O(s, this).slots IN "isFixed" \in DOMAIN slots /\ slots.isFixed
SvgWrite(s, this, fields, value) ==
  LET s1 == SetSlots(s, this, fields) IN
  IF "source" \notin DOMAIN O(s, this).slots THEN Ok(s1, value) ELSE IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE Ok(SvgCommit(s1, this), value)

\* The objects that an element's attributes give, each made once.
SvgLive(s, element, key, iface, name, local, isFixed) ==
  LET same == O(s, element).slots
      source == [kind |-> "attr", element |-> element, local |-> local, name |-> name]
      made == WebAlloc(s, iface, SvgZero @@ [items |-> <<>>, text |-> Empty, source |-> source, isFixed |-> isFixed, element |-> element, name |-> name])
      s1 == WebRemember(made.s, element, (key :> made.v) @@ [live |-> Append(WebSlotOr(s, element, "live", <<>>), made.v)])
  IN IF key \in DOMAIN same THEN Ok(s, same[key]) ELSE Ok(SvgRefresh(s1, made.v), made.v)
SvgLocal(name, units) == IF name \in DOMAIN SvgLocals THEN SvgLocals[name] ELSE units
SvgAnimated(s, this, name, units, type) ==
  LET local == SvgLocal(name, units) IN
  IF type \in {"SVGPointList", "SVGStringList"} THEN SvgLive(s, this, "svg " \o name, type, name, local, name = "animatedPoints")
  ELSE WebSame(s, this, "svg " \o name, type, [element |-> this, name |-> name, local |-> local])
SvgHref(s, element) ==
  LET i == WebAttrAt(s, element, SV("http://www.w3.org/1999/xlink"), N("href")) IN IF WebAttrOrAbsent(s, element, N("href")) = Absent THEN i ELSE 0
SVGAnimatedString_get(s, this, name) ==
  LET slots == O(s, this).slots
      i == IF slots.name = "href" THEN SvgHref(s, slots.element) ELSE 0
      shown == IF name = "animVal" THEN SmilAttr(s, slots.element, slots.local, <<>>) ELSE Absent
  IN Ok(s, Str(IF shown # Absent THEN shown ELSE IF i = 0 THEN WebAttrOf(s, slots.element, slots.local) ELSE O(s, slots.element).slots.attrs[i].value))
SVGAnimatedString_set(s, this, name, v) ==
  LET slots == O(s, this).slots IN
  IF slots.name = "href" /\ WebIs(s, slots.element, "SVGScriptElement") THEN TrustThen(s, WebHomeOf(s, this), "TrustedScriptURL", v, N("SVGScriptElement href"), LAMBDA t, text : SvgSetText(t, this, text.value))
  ELSE SvgSetText(s, this, TrustUnits(s, v))
SvgSetText(s, this, text) ==
  LET slots == O(s, this).slots IN IF slots.name = "href" THEN SvgSetHref(s, slots.element, slots.local, text) ELSE Ok(WebPutAttr(s, slots.element, Null, Null, slots.local, text), Undefined)
SvgSetHref(s, element, local, text) ==
  LET i == SvgHref(s, element) IN Ok(IF i = 0 THEN WebPutAttr(s, element, Null, Null, local, text) ELSE WebChangeAttr(s, element, i, text), Undefined)
WebSlots_SVGAnimatedString == {"baseVal", "animVal"}
WebSlots_SVGAnimatedBoolean == {"baseVal", "animVal"}
SVGAnimatedBoolean_get(s, this, name) == LET slots == O(s, this).slots IN Ok(s, Bool(SvgSource(s, slots, name) = N("true")))
SVGAnimatedBoolean_set(s, this, name, v) ==
  LET slots == O(s, this).slots IN WebSetText(s, slots.element, slots.local, IF v = True THEN N("true") ELSE N("false"))
WebSlots_SVGAnimatedEnumeration == {"baseVal", "animVal"}
SVGAnimatedEnumeration_get(s, this, name) ==
  LET slots == O(s, this).slots
      text == SvgSource(s, slots, name)
      words == SvgKeywordsOf(s, slots.element, slots.name)
      at == {i \in DOMAIN words[1] : words[1][i] = text}
  IN Ok(s, IntV(CASE text = Absent -> words[2] [] at = {} -> words[2] [] OTHER -> CHOOSE i \in at : TRUE))
SVGAnimatedEnumeration_set(s, this, name, v) ==
  LET slots == O(s, this).slots
      words == SvgKeywordsOf(s, slots.element, slots.name)[1]
  IN IF v.value.i \notin DOMAIN words THEN ThrowTypeError(s) ELSE WebSetText(s, slots.element, slots.local, words[v.value.i])
\* A number or an integer, which may be a part of a pair, whose second one is the first unless it's given.
SvgSource(s, slots, name) == IF name = "animVal" THEN SmilSeen(s, slots.element, slots.local) ELSE WebAttrOrAbsent(s, slots.element, slots.local)
SvgPart(s, slots, isWhole, name) ==
  LET text == SvgSource(s, slots, name)
      parsed == IF text = Absent THEN Absent ELSE SvgParseNumbers(text)
      isPair == slots.name \in SvgFirsts \cup SvgSeconds
      share == IF text = Absent THEN Absent ELSE IF slots.name = "offset" THEN SvgParseOne(text, {<<>>, <<37>>}) ELSE Absent
      isGood == IF parsed = Absent THEN FALSE ELSE /\ Len(parsed) \in (IF isPair THEN {1, 2} ELSE {1}) /\ (~isWhole \/ \A i \in DOMAIN parsed : NumIsIntegral(parsed[i]))
      initial == StrToNum(SvgInitial(s, slots.element, slots.name))
  IN CASE share # Absent -> <<IF share.unit = <<>> THEN share.n ELSE SvgFloat(NumDiv(share.n, NumFromInt(100)))>> [] isGood -> IF Len(parsed) = 1 /\ isPair THEN <<parsed[1], parsed[1]>> ELSE parsed
       [] OTHER -> <<initial, initial>>
SvgPartGet(s, this, isWhole, name) == LET slots == O(s, this).slots IN Ok(s, Num(SvgPart(s, slots, isWhole, name)[IF slots.name \in SvgSeconds THEN 2 ELSE 1]))
SvgPartSet(s, this, v, isWhole) ==
  LET slots == O(s, this).slots
      part == SvgPart(s, slots, isWhole, "baseVal")
      text == SvgNumberText(v.value)
      other == SvgNumberText(part[IF slots.name \in SvgSeconds THEN 1 ELSE 2])
  IN WebSetText(s, slots.element, slots.local, IF slots.name \in SvgFirsts THEN text \o <<32>> \o other ELSE IF slots.name \in SvgSeconds THEN other \o <<32>> \o text ELSE text)
WebSlots_SVGAnimatedInteger == {"baseVal", "animVal"}
SVGAnimatedInteger_get(s, this, name) == SvgPartGet(s, this, TRUE, name)
SVGAnimatedInteger_set(s, this, name, v) == SvgPartSet(s, this, v, TRUE)
\* Sets both deviations of a filter primitive (Filter Effects 1 §9.12).
SVGFEGaussianBlurElement_setStdDeviation(s, this, a) == WebSetText(s, this, N("stdDeviation"), SvgNumberText(a[1].value) \o <<32>> \o SvgNumberText(a[2].value))
SVGFEDropShadowElement_setStdDeviation(s, this, a) == SVGFEGaussianBlurElement_setStdDeviation(s, this, a)
WebSlots_SVGAnimatedNumber == {"baseVal", "animVal"}
SVGAnimatedNumber_get(s, this, name) == SvgPartGet(s, this, FALSE, name)
SVGAnimatedNumber_set(s, this, name, v) == SvgPartSet(s, this, v, FALSE)
SvgInner(s, this, name, iface) == LET slots == O(s, this).slots IN SvgLive(s, slots.element, "svg " \o slots.name \o " " \o name, iface, slots.name, slots.local, name = "animVal")
WebSlots_SVGAnimatedLength == {"baseVal", "animVal"}
SVGAnimatedLength_get(s, this, name) == SvgInner(s, this, name, "SVGLength")
WebSlots_SVGAnimatedAngle == {"baseVal", "animVal"}
SVGAnimatedAngle_get(s, this, name) == SvgInner(s, this, name, "SVGAngle")
WebSlots_SVGAnimatedRect == {"baseVal", "animVal"}
SVGAnimatedRect_get(s, this, name) == SvgInner(s, this, name, "DOMRect")
WebSlots_SVGAnimatedNumberList == {"baseVal", "animVal"}
SVGAnimatedNumberList_get(s, this, name) == SvgInner(s, this, name, "SVGNumberList")
WebSlots_SVGAnimatedLengthList == {"baseVal", "animVal"}
SVGAnimatedLengthList_get(s, this, name) == SvgInner(s, this, name, "SVGLengthList")
WebSlots_SVGAnimatedTransformList == {"baseVal", "animVal"}
SVGAnimatedTransformList_get(s, this, name) == SvgInner(s, this, name, "SVGTransformList")
WebSlots_SVGAnimatedPreserveAspectRatio == {"baseVal", "animVal"}
SVGAnimatedPreserveAspectRatio_get(s, this, name) ==
  LET slots == O(s, this).slots IN WebSame(s, this, name, "SVGPreserveAspectRatio", [element |-> slots.element, isFixed |-> name = "animVal"])

SVGNumber_get_value(s, this) == Ok(s, Num(O(s, this).slots.n))
SVGNumber_set_value(s, this, v) == SvgWrite(s, this, [n |-> v.value], Undefined)

\* Lengths (§4.6.2). A percentage is of the nearest viewport's size, and em of the element's font size.
SvgAxisOf(name) ==
  CASE name \in {"x", "width", "cx", "rx", "x1", "x2", "fx", "dx", "refX", "markerWidth"} -> "x" [] name \in {"y", "height", "cy", "ry", "y1", "y2", "fy", "dy", "refY", "markerHeight"} -> "y" [] OTHER -> "both"
SvgViewportOf(s, element) ==
  LET parent == O(s, element).slots.parent IN IF parent = Null THEN Null ELSE IF SvgIs(s, parent, {N("svg")}) THEN parent ELSE SvgViewportOf(s, parent)
SvgIs(s, node, names) == WebIs(s, node, "SVGElement") /\ O(s, node).slots.local \in names
\* What the address of an SVG document says after its hash about its root, or nothing.
SvgAimed(s, element) ==
  LET doc == O(s, element).slots.doc
      isRoot == IF ~WebIsActive(s, doc) THEN FALSE ELSE O(s, doc).slots.contentType = N("image/svg+xml") /\ WebDocumentElement(s, doc) = element
  IN IF isRoot THEN VectorAim(O(s, doc).slots.url).view ELSE <<>>
SvgLinked(s, element, name) ==
  LET text == SvgAimed(s, element)
      told == IF text = <<>> THEN Absent ELSE VectorLink(s, element, text)[name]
  IN IF told # Absent THEN told ELSE SmilSeenOr(s, element, name, <<>>)
SvgBoxOf(s, element) == SvgBoxRead(SvgLinked(s, element, N("viewBox")))
SvgBoxRead(text) ==
  LET box == SvgParseNumbers(text) IN
  IF box = Absent THEN Absent ELSE IF Len(box) # 4 THEN Absent ELSE IF NumLess(box[3], PosZero) \/ NumLess(box[4], PosZero) THEN Absent ELSE box
SvgSideOf(s, element, local, name) ==
  LET own == SvgLengthOf(s, [element |-> element, local |-> local, name |-> name], WebAttrOrAbsent(s, element, local)) IN SvgUserUnits(s, element, name, own.n, own.unit)
SvgViewportSize(s, element) ==
  LET box == SvgBoxOf(s, element)
      got == ViewOf(s, element)
      laid == IF got.cx = Absent \/ ~ShapeIsOuter(s, element) THEN Absent ELSE ShapeContent(got, element)
  IN IF box # Absent THEN <<box[3], box[4]>> ELSE IF laid # Absent THEN <<laid[3], laid[4]>> ELSE <<SvgSideOf(s, element, N("width"), "width"), SvgSideOf(s, element, N("height"), "height")>>
SvgPercentBase(s, element, name) ==
  LET viewport == IF element = Null THEN Null ELSE SvgViewportOf(s, element)
      size == SvgViewportSize(s, viewport)
      axis == SvgAxisOf(name)
  IN CASE element = Null -> NumFromInt(100)
       [] viewport = Null -> IF O(s, WebRoot(s, element)).class = "" \/ ~WebIsConnected(s, element) THEN PosZero ELSE
              LET up == WebFlatParent(s, element)
                  got == ViewOf(s, up)
              IN IF WebIs(s, up, "Element") /\ got.own # <<>> THEN LET inner == ShapeContent(got, up) IN IF inner = Absent THEN PosZero ELSE IF axis = "x" THEN inner[3] ELSE IF axis = "y" THEN inner[4] ELSE ShapeDiagonal(<<inner[3], inner[4]>>)
                 ELSE LET window == CssViewOf(s, O(s, element).slots.doc) IN IF axis = "x" THEN window[1] ELSE IF axis = "y" THEN window[2] ELSE ShapeDiagonal(window)
       [] axis = "x" -> size[1]
       [] axis = "y" -> size[2]
       [] OTHER -> NumDiv(MathHypot(size), MathSqrt(NumFromInt(2)))
SvgFontSize(s, element) == IF element = Null \/ ~WebIsConnected(s, element) THEN NumFromInt(16) ELSE LET ready == CssReady(s, element) IN CssFontSize(ready.s, ready.cx, LayoutTarget(element))
SvgUserUnits(s, element, name, n, unit) ==
  LET ratio == MatrixUnits[unit] IN
  CASE unit = <<>> -> n
    [] unit = <<37>> -> SvgFloat(NumDiv(NumMul(n, SvgPercentBase(s, element, name)), NumFromInt(100)))
    [] unit = N("em") -> SvgFloat(NumMul(n, SvgFontSize(s, element)))
    [] unit = N("ex") -> SvgFloat(NumDiv(NumMul(n, SvgFontSize(s, element)), NumFromInt(2)))
    [] unit \in DOMAIN MatrixUnits -> SvgFloat(NumDiv(NumMul(n, NumFromInt(ratio[1])), NumFromInt(ratio[2])))
    [] OTHER -> IF element = Null \/ ~WebIsConnected(s, element) THEN PosZero ELSE LET ready == CssReady(s, element) IN SvgFloat(ShapeMeasured(ready, element, n, unit, PosZero))
SvgFromUser(s, element, name, value, unit) ==
  LET ratio == MatrixUnits[unit] IN
  CASE unit = <<>> -> value
    [] unit = <<37>> -> SvgFloat(NumDiv(NumMul(value, NumFromInt(100)), SvgPercentBase(s, element, name)))
    [] unit = N("em") -> SvgFloat(NumDiv(value, SvgFontSize(s, element)))
    [] unit = N("ex") -> SvgFloat(NumDiv(NumMul(value, NumFromInt(2)), SvgFontSize(s, element)))
    [] OTHER -> SvgFloat(NumDiv(NumMul(value, NumFromInt(ratio[2])), NumFromInt(ratio[1])))
SvgUnitNumber(units, unit) == LET at == {i \in DOMAIN units : units[i] = unit} IN IF at = {} THEN 0 ELSE CHOOSE i \in at : TRUE
SVGLength_get_unitType(s, this) == Ok(s, IntV(SvgUnitNumber(SvgLengthUnits, O(s, this).slots.unit)))
SvgLengthValue(s, this) == LET slots == O(s, this).slots IN SvgUserUnits(s, WebSlotOr(s, this, "element", Null), WebSlotOr(s, this, "name", ""), slots.n, slots.unit)
SVGLength_get_value(s, this) == Ok(s, Num(SvgLengthValue(s, this)))
SvgConverted(s, this, value, unit) == [n |-> SvgFromUser(s, WebSlotOr(s, this, "element", Null), WebSlotOr(s, this, "name", ""), value, unit), unit |-> unit]
SVGLength_set_value(s, this, v) ==
  LET unit == O(s, this).slots.unit IN
  IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError")
  ELSE SvgWrite(s, this, IF SvgUnitNumber(SvgLengthUnits, unit) = 0 THEN [n |-> v.value, unit |-> <<>>] ELSE SvgConverted(s, this, v.value, unit), Undefined)
SVGLength_get_valueInSpecifiedUnits(s, this) == Ok(s, Num(O(s, this).slots.n))
SVGLength_set_valueInSpecifiedUnits(s, this, v) == SvgWrite(s, this, [n |-> v.value], Undefined)
SVGLength_get_valueAsString(s, this) == Ok(s, Str(SvgText(s, this)))
SVGLength_set_valueAsString(s, this, v) ==
  LET value == SvgParseLength(v.value) IN
  IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF value = Absent THEN WebThrow(s, "SyntaxError") ELSE SvgWrite(s, this, value, Undefined)
SvgSetUnits(s, this, a, units, fields) ==
  IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF a[1].value.i \notin DOMAIN units THEN WebThrow(s, "NotSupportedError") ELSE SvgWrite(s, this, fields, Undefined)
SVGLength_newValueSpecifiedUnits(s, this, a) == SvgSetUnits(s, this, a, SvgLengthUnits, [n |-> a[2].value, unit |-> SvgLengthUnits[a[1].value.i]])
SVGLength_convertToSpecifiedUnits(s, this, a) == SvgSetUnits(s, this, a, SvgLengthUnits, SvgConverted(s, this, SvgLengthValue(s, this), SvgLengthUnits[a[1].value.i]))
\* Angles (§4.6.3).
SvgDegrees(n, unit) ==
  CASE unit = N("rad") -> SvgFloat(NumDiv(NumMul(n, NumFromInt(180)), MatrixPi)) [] unit = N("grad") -> SvgFloat(NumDiv(NumMul(n, NumFromInt(9)), NumFromInt(10)))
    [] unit = N("turn") -> SvgFloat(NumMul(n, NumFromInt(360))) [] OTHER -> n
SvgFromDegrees(n, unit) ==
  CASE unit = N("rad") -> SvgFloat(NumDiv(NumMul(n, MatrixPi), NumFromInt(180))) [] unit = N("grad") -> SvgFloat(NumDiv(NumMul(n, NumFromInt(10)), NumFromInt(9))) [] OTHER -> n
SVGAngle_get_unitType(s, this) == Ok(s, IntV(SvgUnitNumber(SvgAngleUnits, O(s, this).slots.unit)))
SVGAngle_get_value(s, this) == LET slots == O(s, this).slots IN Ok(s, Num(SvgDegrees(slots.n, slots.unit)))
SVGAngle_set_value(s, this, v) == SvgWrite(s, this, [n |-> v.value, unit |-> <<>>], Undefined)
SVGAngle_get_valueInSpecifiedUnits(s, this) == SVGLength_get_valueInSpecifiedUnits(s, this)
SVGAngle_set_valueInSpecifiedUnits(s, this, v) == SVGLength_set_valueInSpecifiedUnits(s, this, v)
SVGAngle_get_valueAsString(s, this) == SVGLength_get_valueAsString(s, this)
SVGAngle_set_valueAsString(s, this, v) ==
  LET value == SvgParseAngle(v.value) IN
  IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF value = Absent THEN WebThrow(s, "SyntaxError") ELSE SvgWrite(s, this, value, Undefined)
SVGAngle_newValueSpecifiedUnits(s, this, a) == SvgSetUnits(s, this, a, SvgAngleUnits, [n |-> a[2].value, unit |-> SvgAngleUnits[a[1].value.i]])
SVGAngle_convertToSpecifiedUnits(s, this, a) ==
  LET slots == O(s, this).slots
      unit == SvgAngleUnits[a[1].value.i]
  IN SvgSetUnits(s, this, a, SvgAngleUnits, [n |-> SvgFromDegrees(SvgDegrees(slots.n, slots.unit), unit), unit |-> unit])

\* Lists (§4.6.4).
SVGNumberList_count(s, this) == Len(O(s, this).slots.items)
SVGNumberList_at(s, this, i) == Ok(s, O(s, this).slots.items[i + 1])
SVGNumberList_setAt(s, this, i, v) == SVGNumberList_replaceItem(s, this, <<v, IntV(i)>>)
SVGNumberList_get_length(s, this) == Ok(s, IntV(SVGNumberList_count(s, this)))
SVGNumberList_get_numberOfItems(s, this) == SVGNumberList_get_length(s, this)
SvgListSet(s, this, items, value) == Ok(SvgCommit(SetSlots(s, this, [items |-> items]), this), value)
SvgItemFields(s, item) ==
  LET slots == O(s, item).slots IN
  CASE slots.iface = "SVGTransform" -> [kind |-> slots.kind, args |-> slots.args, matrix |-> MatrixSlots(s, slots.matrix)]
    [] slots.iface = "DOMPoint" -> [x |-> slots.x, y |-> slots.y, z |-> slots.z, w |-> slots.w]
    [] slots.iface = "SVGNumber" -> [n |-> slots.n]
    [] OTHER -> [n |-> slots.n, unit |-> slots.unit]
\* Attaches an item to a list, or a copy of one that's attached already.
SvgAttach(s, list, item) ==
  LET slots == O(s, item).slots
      isFree == IF "source" \in DOMAIN slots THEN slots.source = Null ELSE TRUE
      owner == O(s, list).slots.source
      s1 == SetSlots(s, item, [source |-> [kind |-> "list", of |-> list], isFixed |-> FALSE, element |-> owner.element, name |-> owner.name])
  IN IF item.type = "string" THEN [s |-> s, v |-> item] ELSE IF isFree THEN [s |-> s1, v |-> item] ELSE SvgMakeItem(s, list, SvgItemFields(s, item))
SVGNumberList_clear(s, this, a) ==
  LET s1 == SvgDetachAll(s, O(s, this).slots.items) IN IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE SvgListSet(s1, this, <<>>, Undefined)
SVGNumberList_initialize(s, this, a) ==
  LET made == SvgAttach(SvgDetachAll(s, O(s, this).slots.items), this, a[1])
  IN IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE SvgListSet(made.s, this, <<made.v>>, made.v)
SvgListIndex(s, this, index) == IF index.value.k = "int" /\ index.value.i < SVGNumberList_count(s, this) THEN index.value.i + 1 ELSE 0
SVGNumberList_getItem(s, this, a) == LET i == SvgListIndex(s, this, a[1]) IN IF i = 0 THEN WebThrow(s, "IndexSizeError") ELSE Ok(s, O(s, this).slots.items[i])
SVGNumberList_insertItemBefore(s, this, a) ==
  LET i == SvgListIndex(s, this, a[2])
      items == O(s, this).slots.items
      made == SvgAttach(s, this, a[1])
      at == IF i = 0 THEN Len(items) + 1 ELSE i
  IN IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE SvgListSet(made.s, this, SubSeq(items, 1, at - 1) \o <<made.v>> \o WebFrom(items, at), made.v)
SVGNumberList_replaceItem(s, this, a) ==
  LET i == SvgListIndex(s, this, a[2])
      items == O(s, this).slots.items
      made == SvgAttach(s, this, a[1])
  IN IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF i = 0 THEN WebThrow(s, "IndexSizeError")
     ELSE SvgListSet(SvgDetach(made.s, items[i]), this, [items EXCEPT ![i] = made.v], made.v)
SVGNumberList_removeItem(s, this, a) ==
  LET i == SvgListIndex(s, this, a[1])
      items == O(s, this).slots.items
  IN IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF i = 0 THEN WebThrow(s, "IndexSizeError")
     ELSE SvgListSet(SvgDetach(s, items[i]), this, SubSeq(items, 1, i - 1) \o WebFrom(items, i + 1), items[i])
SVGNumberList_appendItem(s, this, a) == SVGNumberList_insertItemBefore(s, this, <<a[1], IntV(SVGNumberList_count(s, this))>>)
WebLike_SVGLengthList == "SVGNumberList"
WebLike_SVGPointList == "SVGNumberList"
WebLike_SVGStringList == "SVGNumberList"
WebLike_SVGTransformList == "SVGNumberList"

\* Transforms (§8.13).
SVGTransform_get_type(s, this) == Ok(s, IntV(O(s, this).slots.kind))
SVGTransform_get_matrix(s, this) == Ok(s, O(s, this).slots.matrix)
SVGTransform_get_angle(s, this) == LET slots == O(s, this).slots IN Ok(s, Num(IF slots.kind \in 4..6 THEN SvgFloat(slots.args[1]) ELSE PosZero))
SvgTransformTo(s, this, kind, args, matrix) ==
  IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE Ok(SvgCommit(SvgSetItem(s, this, [kind |-> kind, args |-> args, matrix |-> matrix]), this), Undefined)
SvgMatrixFields(matrix) == [kind |-> IF matrix.is2D THEN 1 ELSE 0, args |-> IF matrix.is2D THEN [i \in 1..6 |-> matrix.m[MatrixPlane[i]]] ELSE <<>>, matrix |-> matrix]
SVGTransform_setMatrix(s, this, a) ==
  LET matrix == MatrixOfInit(a[1])
      fields == SvgMatrixFields(matrix)
  IN IF matrix = Absent THEN ThrowTypeError(s) ELSE SvgTransformTo(s, this, fields.kind, fields.args, matrix)
SvgTransformBy(s, this, kind, args) == SvgTransformTo(s, this, kind, args, SvgMatrixOf(kind, args))
SVGTransform_setTranslate(s, this, a) == SvgTransformBy(s, this, 2, <<a[1].value, a[2].value>>)
SVGTransform_setScale(s, this, a) == SvgTransformBy(s, this, 3, <<a[1].value, a[2].value>>)
SVGTransform_setRotate(s, this, a) == SvgTransformBy(s, this, 4, <<a[1].value, a[2].value, a[3].value>>)
SVGTransform_setSkewX(s, this, a) == SvgTransformBy(s, this, 5, <<a[1].value>>)
SVGTransform_setSkewY(s, this, a) == SvgTransformBy(s, this, 6, <<a[1].value>>)
SVGTransformList_createSVGTransformFromMatrix(s, this, a) ==
  LET matrix == MatrixOfInit(a[1])
      made == SvgMakeTransform(s, SvgMatrixFields(matrix), Null, FALSE)
  IN IF matrix = Absent THEN ThrowTypeError(s) ELSE Ok(made.s, made.v)
SVGTransformList_consolidate(s, this, a) ==
  LET items == O(s, this).slots.items
      product == WebFold(LAMBDA acc, item : MatrixTimes(acc, MatrixSlots(s, O(s, item).slots.matrix)), MatrixIdentity, items)
      made == SvgMakeItem(SvgDetachAll(s, items), this, SvgMatrixFields(product))
  IN IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF items = <<>> THEN Ok(s, Null) ELSE SvgListSet(made.s, this, <<made.v>>, made.v)

\* How an image fits its viewport (§8.14).
SvgAligns ==
  <<N("none"), N("xMinYMin"), N("xMidYMin"), N("xMaxYMin"), N("xMinYMid"), N("xMidYMid"), N("xMaxYMid"), N("xMinYMax"), N("xMidYMax"), N("xMaxYMax")>>
SvgFits == <<N("meet"), N("slice")>>
SvgAspect(s, element) == SvgAspectOf(WebAttrOf(s, element, N("preserveAspectRatio")))
SvgAspectSeen(s, element) == SvgAspectOf(SvgLinked(s, element, N("preserveAspectRatio")))
SvgAspectOf(text) ==
  LET words == WebSplit(text, 1, 1, <<>>)
      align == IF words = <<>> THEN 0 ELSE SvgUnitNumber(SvgAligns, words[1])
      fit == IF Len(words) = 1 THEN 1 ELSE IF Len(words) = 2 THEN SvgUnitNumber(SvgFits, words[2]) ELSE 0
  IN IF align = 0 \/ fit = 0 THEN <<6, 1>> ELSE <<align, fit>>
SvgAspectHeld(s, this) == IF SvgIsFixed(s, this) THEN SvgAspectSeen(s, O(s, this).slots.element) ELSE SvgAspect(s, O(s, this).slots.element)
SVGPreserveAspectRatio_get_align(s, this) == Ok(s, IntV(SvgAspectHeld(s, this)[1]))
SVGPreserveAspectRatio_get_meetOrSlice(s, this) == Ok(s, IntV(SvgAspectHeld(s, this)[2]))
SvgSetAspect(s, this, v, words, align, fit) ==
  IF SvgIsFixed(s, this) THEN WebThrow(s, "NoModificationAllowedError") ELSE IF v.value.i \notin DOMAIN words THEN ThrowTypeError(s)
  ELSE WebSetText(s, O(s, this).slots.element, N("preserveAspectRatio"), SvgAligns[align] \o <<32>> \o SvgFits[fit])
SVGPreserveAspectRatio_set_align(s, this, v) == SvgSetAspect(s, this, v, SvgAligns, v.value.i, SvgAspect(s, O(s, this).slots.element)[2])
SVGPreserveAspectRatio_set_meetOrSlice(s, this, v) == SvgSetAspect(s, this, v, SvgFits, SvgAspect(s, O(s, this).slots.element)[1], v.value.i)

\* The element interfaces (§4.5, §5, §13).
SVGElement_get_viewportElement(s, this) == Ok(s, SvgAncestor(s, this, {N("svg"), N("symbol")}))
SVGElement_get_ownerSVGElement(s, this) == Ok(s, SvgAncestor(s, this, {N("svg")}))
SvgAncestor(s, node, names) ==
  LET parent == O(s, node).slots.parent IN IF parent = Null \/ SvgIs(s, parent, names) THEN parent ELSE IF ~WebIs(s, parent, "SVGElement") THEN Null ELSE SvgAncestor(s, parent, names)
Document_get_rootElement(s, this) == LET root == WebDocumentElement(s, this) IN Ok(s, IF root = Null THEN Null ELSE IF SvgIs(s, root, {N("svg")}) THEN root ELSE Null)
SVGSVGElement_get_currentScale(s, this) == Ok(s, WebSlotOr(s, this, "scale", IntV(1)))
SVGSVGElement_set_currentScale(s, this, v) == Ok(IF ShapeIsOuter(s, this) THEN SetSlots(s, this, [scale |-> v]) ELSE s, Undefined)
SvgPointAt(x, y) == [x |-> x, y |-> y, z |-> IntV(0), w |-> IntV(1)]
SVGSVGElement_get_currentTranslate(s, this) == WebSame(s, this, "svg currentTranslate", "DOMPoint", SvgPointAt(IntV(0), IntV(0)) @@ [source |-> [kind |-> "port", of |-> this], isFixed |-> ~ShapeIsOuter(s, this)])
SVGSVGElement_deselectAll(s, this, a) ==
  LET selection == Document_getSelection(s, O(s, this).slots.doc, <<>>) IN IF Val(selection) = Null THEN Ok(selection.s, Undefined) ELSE Selection_removeAllRanges(selection.s, Val(selection), <<>>)
SvgDetached == [source |-> Null, isFixed |-> FALSE]
SVGSVGElement_createSVGNumber(s, this, a) == GeometryMake(s, "SVGNumber", [n |-> PosZero] @@ SvgDetached)
SVGSVGElement_createSVGLength(s, this, a) == GeometryMake(s, "SVGLength", SvgZero @@ SvgDetached)
SVGSVGElement_createSVGAngle(s, this, a) == GeometryMake(s, "SVGAngle", SvgZero @@ SvgDetached)
SVGSVGElement_createSVGPoint(s, this, a) == GeometryMake(s, "DOMPoint", SvgPointAt(IntV(0), IntV(0)))
SVGSVGElement_createSVGMatrix(s, this, a) == GeometryMake(s, "DOMMatrix", MatrixIdentity)
SVGSVGElement_createSVGRect(s, this, a) == GeometryMake(s, "DOMRect", [x |-> IntV(0), y |-> IntV(0), width |-> IntV(0), height |-> IntV(0)])
SVGSVGElement_createSVGTransform(s, this, a) == LET made == SvgMakeTransform(s, SvgMatrixFields(MatrixIdentity), Null, FALSE) IN Ok(made.s, made.v)
SVGSVGElement_createSVGTransformFromMatrix(s, this, a) == SVGTransformList_createSVGTransformFromMatrix(s, this, a)
SVGSVGElement_getElementById(s, this, a) ==
  LET found == SelectSeq(WebDescendants(s, this), LAMBDA node : WebIs(s, node, "Element") /\ WebAttrOf(s, node, N("id")) = a[1].value) IN Ok(s, IF found = <<>> \/ a[1].value = <<>> THEN Null ELSE found[1])
SVGSVGElement_suspendRedraw(s, this, a) == Ok(s, IntV(0))
SVGSVGElement_unsuspendRedraw(s, this, a) == Ok(s, Undefined)
SVGSVGElement_unsuspendRedrawAll(s, this, a) == Ok(s, Undefined)
SVGSVGElement_forceRedraw(s, this, a) == Ok(s, Undefined)
SVGMarkerElement_get_orient(s, this) == Ok(s, Str(WebAttrOf(s, this, N("orient"))))
SVGMarkerElement_set_orient(s, this, v) == WebSetText(s, this, N("orient"), v.value)
SVGMarkerElement_setOrientToAuto(s, this, a) == WebSetText(s, this, N("orient"), N("auto"))
SVGMarkerElement_setOrientToAngle(s, this, a) == WebSetText(s, this, N("orient"), SvgText(s, a[1]))
SVGImageElement_get_crossOrigin(s, this) == HTMLLinkElement_get_crossOrigin(s, this)
SVGImageElement_set_crossOrigin(s, this, v) == HTMLLinkElement_set_crossOrigin(s, this, v)
SVGScriptElement_get_crossOrigin(s, this) == HTMLLinkElement_get_crossOrigin(s, this)
SVGScriptElement_set_crossOrigin(s, this, v) == HTMLLinkElement_set_crossOrigin(s, this, v)
SVGImageElement_get_referrerPolicy(s, this) == WebKnown(s, this, N("referrerpolicy"), WebReferrerPolicies)
SVGImageElement_set_referrerPolicy(s, this, v) == WebSetText(s, this, N("referrerpolicy"), v.value)
SVGScriptElement_get_referrerPolicy(s, this) == SVGImageElement_get_referrerPolicy(s, this)
SVGScriptElement_set_referrerPolicy(s, this, v) == SVGImageElement_set_referrerPolicy(s, this, v)
SVGAElement_get_referrerPolicy(s, this) == SVGImageElement_get_referrerPolicy(s, this)
SVGAElement_set_referrerPolicy(s, this, v) == SVGImageElement_set_referrerPolicy(s, this, v)
