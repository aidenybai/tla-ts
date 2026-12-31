\* The text of a canvas (HTML §4.12.5.1.4). A context's font is [size, style, weight, width, isSmall, family, text], with text its serialized form.
CanvasFontStart == [size |-> NumFromInt(10), style |-> N("normal"), weight |-> N("400"), width |-> N("normal"), isSmall |-> FALSE, family |-> N("sans-serif"), text |-> N("10px sans-serif")]
\* The object whose styles and fonts a context's text uses: its canvas element, or Null.
CanvasStyler(s, canvas) == IF WebIs(s, canvas, "HTMLCanvasElement") THEN canvas ELSE Null
\* The size of a length unit in pixels, by the font of the canvas element or by 10 pixels.
CanvasUnits(s, canvas) ==
  LET element == CanvasStyler(s, canvas)
      isStyled == CanvasIsStyled(s, element)
      ready == CssReady(s, element)
      target == [node |-> element, pseudo |-> <<>>]
      size == IF isStyled THEN CssFontSize(ready.s, ready.cx, target) ELSE NumFromInt(IF canvas = Null THEN 16 ELSE 10)
      root == IF isStyled THEN CssFontSize(ready.s, ready.cx, [node |-> WebDocumentElement(s, O(s, element).slots.doc), pseudo |-> <<>>]) ELSE NumFromInt(16)
      Of(n) == <<n, N("px")>>
      relative == [unit \in WebLengthUnits \cap CssRelativeUnits |->
                     Of(CASE unit = N("em") -> size [] unit = N("rem") -> root [] unit \in {N("ex"), N("ch"), N("cap")} -> NumMul(size, PathHalf) [] unit = N("ic") -> size
                          [] isStyled -> CssUnitSize(ready.s, ready.cx, target, N("width"), unit) [] OTHER -> size)]
      weight == IF isStyled THEN CssComputed(ready.s, ready.cx, target, N("font-weight")) ELSE N("400")
  IN [units |-> relative @@ (N("%") :> Of(NumDiv(size, NumFromInt(100)))) @@ CssAbsolute, size |-> size, weight |-> StrToNum(weight)]
\* A font's text as the properties of a font, or Absent where it isn't one.
CanvasFontOf(s, canvas, text) ==
  LET tokens == CssTokensOf(text)
      words == {WebLower(tokens[i].v) : i \in {j \in DOMAIN tokens : tokens[j].t = "ident"}}
      list == WebStyleValue(N("font"), tokens)
      isSystem == "from" \in DOMAIN list[1]
      Of(name) == IF isSystem THEN CssSystemFont(name) ELSE (CHOOSE one \in Range(list) : one.name = name).value
      held == CanvasUnits(s, canvas)
      sized == CssPartsOfText(N("font-size"), Of(N("font-size")))
      size == CssEachComputed(sized, held.units, Empty, FALSE)[1]
      word == IF sized[1].t = "word" THEN sized[1].v ELSE <<>>
      pixels == CASE word = N("larger") -> NumMul(held.size, CssRatio(6, 5)) [] word = N("smaller") -> NumDiv(held.size, CssRatio(6, 5)) [] word = N("math") -> held.size [] word \in DOMAIN CssFontSizes -> NumFromInt(CssFontSizes[word])
                  [] size.unit = <<37>> -> NumMul(held.size, NumDiv(size.n, NumFromInt(100))) [] OTHER -> size.n
      Less(than) == NumLess(held.weight, NumFromInt(than))
      asked == Of(N("font-weight"))
      weight == CASE asked = N("normal") -> N("400") [] asked = N("bold") -> N("700")
                  [] asked = N("bolder") -> IF Less(350) THEN N("400") ELSE IF Less(550) THEN N("700") ELSE N("900")
                  [] asked = N("lighter") -> IF Less(550) THEN N("100") ELSE IF Less(750) THEN N("400") ELSE N("700") [] OTHER -> asked
      style == Of(N("font-style"))
      width == Of(N("font-width"))
      isSmall == Of(N("font-variant-caps")) = N("small-caps")
      Part(shown, units) == IF shown THEN units \o <<32>> ELSE <<>>
      family == Of(N("font-family"))
      isBad == words \cap (WebStyleWide \cup {N("default")}) # {} \/ CssHasSubstitution(tokens)
  IN IF isBad THEN Absent ELSE IF list = Absent THEN Absent
     ELSE [size |-> pixels, style |-> style, weight |-> weight, width |-> width, isSmall |-> isSmall, family |-> family,
           text |-> Part(style # N("normal"), style) \o Part(isSmall, N("small-caps")) \o Part(weight # N("400"), IF weight = N("700") THEN N("bold") ELSE weight) \o Part(width # N("normal"), width)
                    \o CssNumberText(pixels) \o N("px ") \o family]

\* The outlines of a TrueType font (https://learn.microsoft.com/typography/opentype/spec/glyf), as pieces of a path in the font's units with y up.
GlyphContour(points) ==
  LET n == Len(points)
      At(i) == points[((i - 1) % n) + 1]
      Middle(p, q) == PathMix(p, q, PathHalf)
      on == {i \in 1..n : points[i].isOn}
      first == IF on = {} THEN 1 ELSE CHOOSE i \in on : \A other \in on : i <= other
      start == IF on = {} THEN Middle(points[n].p, points[1].p) ELSE points[first].p
      Step(pieces, k) ==
        LET i == first + k - (IF on = {} THEN 1 ELSE 0)
            point == At(i)
            next == At(i + 1)
            to == IF k = n THEN start ELSE IF next.isOn THEN next.p ELSE Middle(point.p, next.p)
        IN CASE point.isOn /\ k < n -> IF At(i - 1).isOn THEN CanvasPiece(pieces, "line", <<point.p>>) ELSE pieces
             [] point.isOn -> pieces
             [] OTHER -> CanvasPiece(pieces, "curve", PathElevated(CanvasLast(pieces), point.p, to))
  IN IF n = 0 THEN <<>> ELSE CanvasClose(WebFold(Step, CanvasMove(<<>>, start), [k \in 1..n |-> k]))
GlyphFlags(bytes, at, count, acc) ==
  LET flag == bytes[at + 1]
      times == IF (flag \div 8) % 2 = 1 THEN bytes[at + 2] + 1 ELSE 1
  IN IF Len(acc) >= count THEN [at |-> at, list |-> SubSeq(acc, 1, count)] ELSE GlyphFlags(bytes, IF times > 1 THEN at + 2 ELSE at + 1, count, acc \o Repeat(flag, times))
\* The coordinates of an axis, whose bits in a flag tell that one is short, and that it's positive or the same.
GlyphPlaces(bytes, at, flags, short, same) ==
  LET Step(acc, flag) ==
        LET isShort == (flag \div short) % 2 = 1
            isSame == (flag \div same) % 2 = 1
            by == IF isShort THEN IF isSame THEN bytes[acc.at + 1] ELSE 0 - bytes[acc.at + 1] ELSE IF isSame THEN 0 ELSE FontSigned(bytes, acc.at)
            now == acc.now + by
        IN [at |-> acc.at + (IF isShort THEN 1 ELSE IF isSame THEN 0 ELSE 2), now |-> now, list |-> Append(acc.list, now)]
  IN WebFold(Step, [at |-> at, now |-> 0, list |-> <<>>], flags)
GlyphPieces(font, glyph, depth) ==
  LET bytes == font.bytes
      isLong == FontShort(bytes, font.tables[N("head")].at + 50) = 1
      loca == font.tables[N("loca")].at
      Offset(i) == IF isLong THEN FontLong(bytes, loca + 4 * i) ELSE 2 * FontShort(bytes, loca + 2 * i)
      at == font.tables[N("glyf")].at + Offset(glyph)
      count == FontSigned(bytes, at)
      End(i) == FontShort(bytes, at + 8 + 2 * i) + 1
      total == End(count)
      flags == GlyphFlags(bytes, at + 12 + 2 * count + FontShort(bytes, at + 10 + 2 * count), total, <<>>)
      across == GlyphPlaces(bytes, flags.at, flags.list, 2, 16)
      up == GlyphPlaces(bytes, across.at, flags.list, 4, 32)
      Contour(i) == GlyphContour([k \in 1..(End(i) - (IF i = 1 THEN 0 ELSE End(i - 1))) |-> LET j == k + (IF i = 1 THEN 0 ELSE End(i - 1)) IN [p |-> <<NumFromInt(across.list[j]), NumFromInt(up.list[j])>>, isOn |-> flags.list[j] % 2 = 1]] \o <<>>)
  IN IF N("CFF ") \in DOMAIN font.tables THEN FontScript(font, glyph) ELSE IF N("glyf") \notin DOMAIN font.tables THEN <<>>
     ELSE IF depth > 8 \/ Offset(glyph) = Offset(glyph + 1) THEN <<>> ELSE IF count >= 0 THEN FoldLeftSeq([i \in 1..count |-> Contour(i)] \o <<>>) ELSE GlyphParts(font, at + 10, depth, <<>>)
\* The parts of a glyph that is made of others.
GlyphParts(font, at, depth, acc) ==
  LET bytes == font.bytes
      flags == FontShort(bytes, at)
      Has2(bit) == (flags \div bit) % 2 = 1
      Octet(i) == LET n == bytes[i + 1] IN IF n > 127 THEN n - 256 ELSE n
      isWide == Has2(1)
      dx == IF ~Has2(2) THEN 0 ELSE IF isWide THEN FontSigned(bytes, at + 4) ELSE Octet(at + 4)
      dy == IF ~Has2(2) THEN 0 ELSE IF isWide THEN FontSigned(bytes, at + 6) ELSE Octet(at + 5)
      from == IF isWide THEN at + 8 ELSE at + 6
      Fixed(i) == NumDiv(NumFromInt(FontSigned(bytes, from + 2 * i)), NumFromInt(16384))
      m == CASE Has2(8) -> <<Fixed(0), PosZero, PosZero, Fixed(0)>> [] Has2(64) -> <<Fixed(0), PosZero, PosZero, Fixed(1)>> [] Has2(128) -> <<Fixed(0), Fixed(1), Fixed(2), Fixed(3)>> [] OTHER -> <<OneNum, PosZero, PosZero, OneNum>>
      next == from + (IF Has2(8) THEN 2 ELSE IF Has2(64) THEN 4 ELSE IF Has2(128) THEN 8 ELSE 0)
      all == acc \o PathMappedAll(MatrixOf2D(m \o <<NumFromInt(dx), NumFromInt(dy)>>), GlyphPieces(font, FontShort(bytes, at + 2), depth + 1))
  IN IF Has2(32) THEN GlyphParts(font, next, depth, all) ELSE all
\* A baseline of a font's BASE table in its units, or Absent.
GlyphBaseline(font, tag) ==
  LET bytes == font.bytes
      table == font.tables[N("BASE")].at
      axis == table + FontShort(bytes, table + 4)
      tags == axis + FontShort(bytes, axis)
      scripts == axis + FontShort(bytes, axis + 2)
      places == {i \in 1..FontShort(bytes, tags) : FontTag(bytes, tags + 4 * i - 2) = tag}
      script == scripts + FontShort(bytes, scripts + 6)
      values == script + FontShort(bytes, script)
      place == CHOOSE i \in places : TRUE
      coordinate == values + FontShort(bytes, values + 2 + 2 * place)
  IN IF N("BASE") \notin DOMAIN font.tables THEN Absent ELSE IF FontShort(bytes, table + 4) = 0 THEN Absent ELSE IF FontShort(bytes, axis) = 0 \/ places = {} THEN Absent
     ELSE IF FontShort(bytes, scripts) = 0 \/ FontShort(bytes, script) = 0 THEN Absent ELSE NumFromInt(FontSigned(bytes, coordinate + 2))

\* A box as a glyph of the host's fonts, in ems. Ahem's p has only a descent, its E with an acute only an ascent, and its spaces nothing.
CanvasHostGlyph(code, isAhem) ==
  LET Tenth(n) == NumDiv(NumFromInt(n), NumFromInt(10))
      Box(width, low, high) == CanvasOutlined(CanvasCorners(PosZero, Tenth(low), Tenth(width), Tenth(high - low)))
  IN IF code \in {32, 160, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 12288} \cup FontHidden \cup 0..31 THEN <<>>
     ELSE IF ~isAhem THEN Box(5, 0, 5) ELSE Box(10, IF code = 201 THEN 0 ELSE -2, IF code = 112 THEN 0 ELSE 8)
CanvasOutlined(corners) == CanvasClose(WebFold(CanvasLine, CanvasMove(<<>>, corners[1]), Tail(corners)))
\* The fonts of a context's text, whose own faces start to load where the text needs them.
CanvasFonts(s, canvas, pen, codes) ==
  LET element == CanvasStyler(s, canvas)
      source == IF element # Null THEN O(s, element).slots.doc ELSE IF WebPage(s).worker # Absent THEN Intrinsic(s, "GlobalObject") ELSE WebPage(s).document
      set == FontSetFor(s, source)
      faces == FontFacesIn(set.s, set.v)
      font == pen.font
      width == IF pen.stretch = N("normal") THEN font.width ELSE pen.stretch
      wish == [weight |-> FontWeightOf(font.weight), width |-> FontPercent(width), slope |-> FontSlope(font.style), variations |-> N("normal"), opticalSize |-> font.size]
      families == FontFamilies(font.family)
      IsWanted(face) == /\ O(set.s, face).slots.status = "unloaded" /\ O(set.s, face).slots.src # Absent
                        /\ \E code \in Range(codes) : FontCovers(FontRanges(FontValue(set.s, face, "unicodeRange")), code)
      wanted == SelectSeq(ConcatMap(families, LAMBDA family : FontPicked(set.s, faces, family.name, wish)), IsWanted)
  IN [s |-> WebFold(FontLoad, set.s, wanted), faces |-> FontFacesOf(set.s, faces, families, wish)]
CanvasDirection(s, canvas, pen) ==
  LET element == CanvasStyler(s, canvas)
      root == WebDocumentElement(s, WebPage(s).document)
  IN IF pen.direction # N("inherit") THEN pen.direction ELSE IF element # Null THEN WebDirection(s, element) ELSE IF WebPage(s).worker # Absent THEN N("ltr") ELSE IF root = Null THEN N("ltr") ELSE WebDirection(s, root)
CanvasLanguage(s, canvas, pen) ==
  LET element == CanvasStyler(s, canvas)
  IN IF pen.lang # N("inherit") THEN pen.lang ELSE IF element # Null THEN WebLanguage(s, element) ELSE IF WebPage(s).worker # Absent THEN <<>> ELSE WebLanguage(s, WebDocumentElement(s, WebPage(s).document))
\* The text preparation algorithm: [s, glyphs, width, shift, up, font], where a glyph is [pieces, x, scale] with pieces in ems of a font whose units are scale, shift
\* moves the text's left edge to the anchor point, and up its baseline.
CanvasTextLine(s, canvas, pen, given) ==
  LET text == [i \in DOMAIN given |-> IF given[i] \in WebAsciiSpace THEN 32 ELSE given[i]] \o <<>>
      codes == WebCodePoints(text)
      fonts == CanvasFonts(s, canvas, pen, codes)
      size == pen.font.size
      units == CanvasUnits(s, canvas).units
      near == [unit \in {N("em"), N("ic")} |-> size] @@ [unit \in {N("ex"), N("ch"), N("cap")} |-> NumMul(size, PathHalf)]
      Length(length) == NumMul(length.n, IF length.unit \in DOMAIN near THEN near[length.unit] ELSE units[length.unit][1])
      letter == Length(pen.letter)
      word == Length(pen.word)
      asks == (IF pen.kerning = N("none") THEN <<>> ELSE N("kern") :> 1) @@ (IF NumIsZero(letter) THEN <<>> ELSE FontEach(FontOptional, 0)) @@ FontUsual
      tongue == FontTongueOf(CanvasLanguage(s, canvas, pen))
      faces == [i \in DOMAIN fonts.faces |-> FontFeatured(fonts.faces[i], asks, tongue)] \o <<>>
      \* Small capitals are capitals of seven tenths of the size, as in Chromium.
      caps == IF pen.caps = N("normal") /\ pen.font.isSmall THEN N("small-caps") ELSE pen.caps
      isSmall == caps \in {N("small-caps"), N("petite-caps"), N("all-small-caps"), N("all-petite-caps")}
      Raised(written) == LET upper == IF isSmall THEN WebCodePoints(ToUppercase(CodePointsToUnits(<<written>>))) ELSE <<written>> IN IF Len(upper) = 1 THEN upper[1] ELSE written
      items == FontShaped(faces, [i \in DOMAIN codes |-> Raised(codes[i])] \o <<>>)
      \* The place in the text of the character that each glyph starts with.
      starts == WebFold(LAMBDA acc, item : Append(acc, acc[Len(acc)] + item.count), <<1>>, items)
      One(i) ==
        LET item == items[i]
            code == item.code
            isLess == code # codes[starts[i]] \/ (caps \in {N("all-small-caps"), N("all-petite-caps")} /\ WebLower(<<code>>) # <<code>>)
            face == item.face
            glyph == item.glyph
            em == IF face.font = Absent THEN OneNum ELSE NumFromInt(face.font.units)
            scale == NumDiv(NumMul(IF isLess THEN NumMul(size, CssRatio(7, 10)) ELSE size, face.scale), em)
            wide == IF code \in FontHidden THEN PosZero ELSE IF face.font # Absent THEN NumFromInt(FontWidth(face.font, glyph) + item.apart) ELSE IF face.isAhem \/ LayoutIsWide(code) \/ code = 12288 THEN OneNum ELSE PathHalf
        IN [face |-> face.name, pieces |-> IF face.font = Absent THEN CanvasHostGlyph(code, face.isAhem) ELSE GlyphPieces(face.font, glyph, 0), scale |-> scale,
            width |-> NumAdd(NumAdd(NumMul(wide, scale), IF code \in FontHidden \/ FontIsMark(code) THEN PosZero ELSE letter), IF code \in {32, 160} THEN word ELSE PosZero)]
      side == WebStrongSide(text)
      isBack == side = N("rtl")
      shown == [i \in DOMAIN items |-> One(IF isBack THEN Len(items) + 1 - i ELSE i)] \o <<>>
      Place(acc, glyph) == [x |-> NumAdd(acc.x, glyph.width), list |-> Append(acc.list, [x |-> acc.x, y |-> PosZero] @@ glyph)]
      placed == WebFold(Place, [x |-> PosZero, list |-> <<>>], shown)
      \* A mark goes where the glyph that it's on has its anchor, which may be a mark that has moved itself.
      Anchor(list, i) ==
        LET at == IF isBack THEN Len(items) + 1 - i ELSE i
            anchor == items[i].anchor
            base == list[IF isBack THEN at + anchor.back ELSE at - anchor.back]
        IN IF anchor = Absent THEN list ELSE [list EXCEPT ![at].x = NumAdd(base.x, NumMul(NumFromInt(anchor.x), list[at].scale)), ![at].y = NumAdd(base.y, NumMul(NumFromInt(anchor.y), list[at].scale))]
      anchored == WebFold(Anchor, placed.list, [i \in DOMAIN items |-> i] \o <<>>)
      direction == CanvasDirection(s, canvas, pen)
      align == CASE pen.align = N("start") -> IF direction = N("rtl") THEN N("right") ELSE N("left") [] pen.align = N("end") -> IF direction = N("rtl") THEN N("left") ELSE N("right") [] OTHER -> pen.align
      main == FontMain(faces)
      Em(n) == NumMul(NumMul(n, main.scale), size)
      high == NumDiv(main.ascent, NumAdd(main.ascent, main.descent))
      Based(tag, default) == LET own == IF main.font = Absent THEN Absent ELSE GlyphBaseline(main.font, tag) IN IF own = Absent THEN Em(default) ELSE Em(NumDiv(own, NumFromInt(main.font.units)))
      hanging == Based(N("hang"), NumMul(main.ascent, CssRatio(4, 5)))
      low == Based(N("ideo"), NumNeg(main.descent))
      top == NumMul(size, high)
      bottom == NumSub(top, size)
  IN [s |-> fonts.s, glyphs |-> anchored, width |-> placed.x, ascent |-> Em(main.ascent), descent |-> Em(main.descent), top |-> top, bottom |-> bottom, hanging |-> hanging, low |-> low,
      shift |-> CASE align = N("left") -> PosZero [] align = N("right") -> NumNeg(placed.x) [] OTHER -> NumNeg(NumMul(placed.x, PathHalf)),
      up |-> CASE pen.baseline = N("top") -> top [] pen.baseline = N("hanging") -> hanging [] pen.baseline = N("middle") -> NumMul(NumAdd(top, bottom), PathHalf) [] pen.baseline = N("ideographic") -> low
               [] pen.baseline = N("bottom") -> bottom [] OTHER -> PosZero]
\* The outlines of a line of text in pixels, from its anchor point, squeezed to a width.
CanvasTextPieces(line, squeeze) ==
  ConcatMap(line.glyphs, LAMBDA glyph : PathMappedAll(MatrixOf2D(<<NumMul(glyph.scale, squeeze), PosZero, PosZero, NumNeg(glyph.scale), NumMul(NumAdd(glyph.x, line.shift), squeeze), NumSub(line.up, glyph.y)>>), glyph.pieces))
CanvasDrawText(s, this, a, isStroked) ==
  LET slots == Slots(s, this)
      pen == slots.pen
      most == IF Len(a) > 3 THEN a[4] ELSE Absent
      line == CanvasTextLine(s, slots.canvas, pen, a[1].value)
      squeeze == IF most = Absent THEN OneNum ELSE IF NumLess(most.value, line.width) THEN NumDiv(most.value, line.width) ELSE OneNum
      pieces == PathMappedAll(MatrixTimes(pen.matrix, MatrixMove(a[2].value, a[3].value, PosZero)), CanvasTextPieces(line, squeeze))
      isNone == IF most = Absent THEN FALSE ELSE ~NumLess(PosZero, most.value)
  IN IF ~CanvasAreFinite(SubSeq(a, 2, 3)) \/ isNone \/ (IF most = Absent THEN FALSE ELSE NumIsNaN(most.value)) THEN Ok(s, Undefined)
     ELSE IF isStroked THEN CanvasStroked(line.s, this, pieces) ELSE CanvasFilled(line.s, this, pieces, FALSE)
CanvasText_fillText(s, this, a) == CanvasDrawText(s, this, a, FALSE)
CanvasText_strokeText(s, this, a) == CanvasDrawText(s, this, a, TRUE)
CanvasText_measureText(s, this, a) ==
  LET slots == Slots(s, this)
      line == CanvasTextLine(s, slots.canvas, slots.pen, a[1].value)
      box == PathBox(CanvasTextPieces(line, OneNum))
      Side(i, sign) == Num(IF box = Absent THEN PosZero ELSE IF sign < 0 THEN NumSub(PosZero, box[i]) ELSE box[i])
      Above(n) == Num(NumSub(n, line.up))
      Below(n) == Num(NumAdd(n, line.up))
      made == WebAlloc(line.s, "TextMetrics",
                [width |-> Num(line.width), actualBoundingBoxLeft |-> Side(1, -1), actualBoundingBoxRight |-> Side(3, 1), actualBoundingBoxAscent |-> Side(2, -1), actualBoundingBoxDescent |-> Side(4, 1),
                 fontBoundingBoxAscent |-> Above(line.ascent), fontBoundingBoxDescent |-> Below(line.descent), emHeightAscent |-> Above(line.top), emHeightDescent |-> Below(NumNeg(line.bottom)),
                 hangingBaseline |-> Above(line.hanging), alphabeticBaseline |-> Above(PosZero), ideographicBaseline |-> Above(line.low)])
  IN Ok(made.s, made.v)
WebSlots_TextMetrics ==
  {"width", "actualBoundingBoxLeft", "actualBoundingBoxRight", "actualBoundingBoxAscent", "actualBoundingBoxDescent", "fontBoundingBoxAscent", "fontBoundingBoxDescent", "emHeightAscent", "emHeightDescent",
   "hangingBaseline", "alphabeticBaseline", "ideographicBaseline"}
