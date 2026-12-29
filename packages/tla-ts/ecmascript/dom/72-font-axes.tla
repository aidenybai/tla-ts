\* Variable fonts. A font at a place on its axes other than the default one has the place under spot: a Number from -1 to 1 for each axis.
FontFraction(bytes, at) == NumDiv(NumFromInt(FontSigned(bytes, at)), NumFromInt(16384))
\* Where a face stands on the axes that its font has, for what an element asks for (CSS Fonts 4 §7.2). The face's own ranges limit the wish, but
\* for those that are auto.
FontSpot(s, face, font, wish) ==
  LET bytes == font.bytes
      at == font.tables[N("fvar")].at
      start == at + FontShort(bytes, at + 4)
      Fixed(place) == NumAdd(NumFromInt(FontSigned(bytes, place)), NumDiv(NumFromInt(FontShort(bytes, place + 2)), NumFromInt(65536)))
      Within(value, span) == MathMin2(MathMax2(value, span[1]), span[2])
      Limited(value, field, Span(_)) == LET text == FontFaceRange(s, face, field) IN IF text = N("auto") THEN value ELSE Within(value, Span(text))
      Told(text) ==
        IF text = N("normal") THEN <<>> ELSE
        LET parts == CssCommas(CssTokensOf(text))
            Add(acc, part) == LET ts == CssNoSpace(part) IN (ts[1].v :> FontNumber(ts[2])) @@ acc
        IN WebFold(Add, <<>>, parts)
      isItalic == wish.slope.kind = "italic"
      Leaning(text) == LET slope == FontSlope(text) IN slope.span
      own == (N("wght") :> Limited(wish.weight, "weight", LAMBDA text : FontSpan(text, FontWeightIn))) @@ (N("wdth") :> Limited(wish.width, "width", LAMBDA text : FontSpan(text, FontPercentOf)))
             @@ (N("slnt") :> NumSub(PosZero, Limited(IF isItalic THEN NumFromInt(14) ELSE wish.slope.span[1], "style", Leaning))) @@ (N("ital") :> IF isItalic /\ FontFaceRange(s, face, "style") \in {N("auto"), N("italic")} THEN OneNum ELSE PosZero)
      told == Told(wish.variations) @@ Told(FontValue(s, face, "variationSettings")) @@ (IF wish.opticalSize = Absent THEN <<>> ELSE N("opsz") :> wish.opticalSize) @@ own
      Of(i) ==
        LET from == start + FontShort(bytes, at + 10) * (i - 1)
            tag == FontTag(bytes, from)
            low == Fixed(from + 4)
            middle == Fixed(from + 8)
            high == Fixed(from + 12)
            value == IF tag \in DOMAIN told THEN Within(told[tag], <<low, high>>) ELSE middle
        IN IF NumLess(value, middle) THEN NumDiv(NumSub(value, middle), NumSub(middle, low)) ELSE IF NumLess(middle, value) THEN NumDiv(NumSub(value, middle), NumSub(high, middle)) ELSE PosZero
      spot == [i \in 1..FontShort(bytes, at + 8) |-> Of(i)] \o <<>>
  IN IF N("fvar") \notin DOMAIN font.tables THEN <<>> ELSE IF \A i \in DOMAIN spot : NumIsZero(spot[i]) THEN <<>> ELSE IF N("avar") \in DOMAIN font.tables THEN FontWarped(font, spot) ELSE spot
\* A place after the font's own mapping of each axis (OpenType's avar table).
FontWarped(font, spot) ==
  LET bytes == font.bytes
      at == font.tables[N("avar")].at
      Starts[i \in 1..Len(spot)] == IF i = 1 THEN at + 8 ELSE Starts[i - 1] + 2 + 4 * FontShort(bytes, Starts[i - 1])
      Of(i) ==
        LET count == FontShort(bytes, Starts[i])
            From(k) == FontFraction(bytes, Starts[i] + 4 * k - 2)
            To(k) == FontFraction(bytes, Starts[i] + 4 * k)
            next == {k \in 1..count : NumLess(spot[i], From(k))}
            high == CHOOSE k \in next : \A other \in next : k <= other
        IN IF count < 2 \/ next \in {{}, 1..count} THEN spot[i]
           ELSE NumAdd(To(high - 1), NumMul(NumSub(To(high), To(high - 1)), NumDiv(NumSub(spot[i], From(high - 1)), NumSub(From(high), From(high - 1)))))
  IN [i \in DOMAIN spot |-> Of(i)] \o <<>>
\* What a font adds at its place to a value, which a pair of indices names in a store of variations (OpenType's item variation store).
FontDelta(font, store, outer, inner) ==
  LET bytes == font.bytes
      regions == store + FontLong(bytes, store + 2)
      axes == FontShort(bytes, regions)
      data == store + FontLong(bytes, store + 8 + 4 * outer)
      words == FontShort(bytes, data + 2)
      isLong == words > 32767
      wide == words % 32768
      count == FontShort(bytes, data + 4)
      size == IF isLong THEN 2 ELSE 1
      row == data + 6 + 2 * count + inner * size * (count + wide)
      Along(region, i) ==
        LET at == regions + 4 + 6 * (region * axes + i - 1)
            low == FontFraction(bytes, at)
            peak == FontFraction(bytes, at + 2)
            high == FontFraction(bytes, at + 4)
            here == font.spot[i]
        IN CASE NumIsZero(peak) \/ NumLess(peak, low) \/ NumLess(high, peak) \/ (NumLess(low, PosZero) /\ NumLess(PosZero, high)) \/ here = peak -> OneNum
             [] ~NumLess(low, here) \/ ~NumLess(here, high) -> PosZero
             [] NumLess(here, peak) -> NumDiv(NumSub(here, low), NumSub(peak, low))
             [] OTHER -> NumDiv(NumSub(high, here), NumSub(high, peak))
      Byte(at) == IF bytes[at + 1] > 127 THEN bytes[at + 1] - 256 ELSE bytes[at + 1]
      Step(acc, k) ==
        LET isWide == k <= wide
            at == row + size * (IF isWide THEN 2 * (k - 1) ELSE wide + k - 1)
            value == IF isLong /\ isWide THEN NumAdd(NumMul(NumFromInt(FontSigned(bytes, at)), NumFromInt(65536)), NumFromInt(FontShort(bytes, at + 2))) ELSE NumFromInt(IF isLong \/ isWide THEN FontSigned(bytes, at) ELSE Byte(at))
            share == WebFold(LAMBDA product, i : IF NumIsZero(product) THEN product ELSE NumMul(product, Along(FontShort(bytes, data + 4 + 2 * k), i)), OneNum, [i \in 1..axes |-> i] \o <<>>)
        IN NumAdd(acc, NumMul(share, value))
  IN IF outer >= FontShort(bytes, store + 6) THEN 0 ELSE IF inner >= FontShort(bytes, data) THEN 0 ELSE NumToInt(MathFloor(NumAdd(WebFold(Step, PosZero, [k \in 1..count |-> k] \o <<>>), NumDiv(OneNum, NumFromInt(2)))))
\* What a font adds at its place to a metric (OpenType's MVAR table).
FontShifted(font, tag) ==
  LET bytes == font.bytes
      at == font.tables[N("MVAR")].at
      Record(i) == at + 12 + FontShort(bytes, at + 6) * (i - 1)
      own == {i \in 1..FontShort(bytes, at + 8) : FontTag(bytes, Record(i)) = tag}
      record == Record(CHOOSE i \in own : TRUE)
  IN IF "spot" \notin DOMAIN font THEN 0 ELSE IF N("MVAR") \notin DOMAIN font.tables THEN 0 ELSE IF own = {} THEN 0 ELSE FontDelta(font, at + FontShort(bytes, at + 10), FontShort(bytes, record + 4), FontShort(bytes, record + 6))
\* What a font adds at its place to the width of a glyph (OpenType's HVAR table).
FontWidened(font, glyph) ==
  LET bytes == font.bytes
      at == font.tables[N("HVAR")].at
      map == at + FontLong(bytes, at + 8)
      isBig == bytes[map + 1] = 1
      count == IF isBig THEN FontLong(bytes, map + 2) ELSE FontShort(bytes, map + 2)
      format == bytes[map + 2]
      size == ((format \div 16) % 4) + 1
      entry == map + (IF isBig THEN 6 ELSE 4) + size * LayoutMin(glyph, count - 1)
      told == WebFold(LAMBDA acc, i : acc * 256 + bytes[entry + i], 0, [i \in 1..size |-> i] \o <<>>)
      split == 2 ^ ((format % 16) + 1)
  IN IF N("HVAR") \notin DOMAIN font.tables THEN 0 ELSE IF map = at THEN FontDelta(font, at + FontLong(bytes, at + 4), 0, glyph) ELSE FontDelta(font, at + FontLong(bytes, at + 4), told \div split, told % split)
\* A font at a place.
FontVaried(font, spot) ==
  LET placed == [spot |-> spot] @@ font IN
  IF spot = <<>> THEN font
  ELSE [placed EXCEPT !.ascent = @ + FontShifted(placed, N("hasc")), !.descent = @ - FontShifted(placed, N("hdsc")), !.gap = @ + FontShifted(placed, N("hlgp")), !.high = @ + FontShifted(placed, N("xhgt")), !.cap = @ + FontShifted(placed, N("cpht"))]
