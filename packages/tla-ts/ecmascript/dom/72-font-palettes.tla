\* The palettes of color fonts (https://drafts.csswg.org/css-fonts-4/#font-palette-prop). A COLR table's glyphs have layers, each with the
\* index of its color in a palette, or 65535 for the color of the text. A glyph that only the table's later version has can use every color.
FontTinted(font, code, count) ==
  LET at == font.tables[N("COLR")].at
      bytes == font.bytes
      base == at + FontLong(bytes, at + 4)
      layers == at + FontLong(bytes, at + 8)
      Record(i) == base + 6 * (i - 1)
      glyph == FontGlyph(font, code)
      own == {i \in 1..FontShort(bytes, at + 2) : FontShort(bytes, Record(i)) = glyph}
      record == Record(CHOOSE i \in own : TRUE)
      first == FontShort(bytes, record + 2)
      later == at + FontLong(bytes, at + 14)
  IN IF own # {} THEN {FontShort(bytes, layers + 4 * i + 2) : i \in first..(first + FontShort(bytes, record + 4) - 1)}
     ELSE IF FontShort(bytes, at) = 0 THEN {} ELSE IF \E i \in 1..FontLong(bytes, later) : FontShort(bytes, later + 6 * i - 2) = glyph THEN 0..(count - 1) ELSE {}
\* The colors that a font-palette gives a face's palette, from the first one on.
FontPaletteOf(cx, face, palettes, token) ==
  LET normal == palettes[1].colors
      Marked(list) == IF list = <<>> THEN normal ELSE list[1].colors
      IsOwn(fact) ==
        IF fact.k # "font-palette-values" THEN FALSE
        ELSE LET found == WebStyleFind(fact.block, N("font-family"))
             IN IF fact.name # token.v \/ found = Absent THEN FALSE ELSE \E family \in Range(FontFamilies(found.value)) : WebLower(family.name) = WebLower(face.name)
      rules == SelectSeq(cx.facts, IsOwn)
      Told(name) == LET found == WebStyleFind(rules[Len(rules)].block, name) IN IF found = Absent THEN <<>> ELSE CssNoSpace(CssTokensOf(found.value))
      Whole(one) == NumToInt(IF one.t = "number" THEN StrToNum(one.raw) ELSE CssWorkedOut(CssSimplified(CssMathOf(one, "number"), CssMediaUnits(cx.view))).n)
      based == Told(N("base-palette"))
      base == IF based = <<>> THEN normal ELSE IF based[1].t = "ident" THEN FontPaletteOf(cx, face, palettes, [based[1] EXCEPT !.v = WebLower(@)])
              ELSE LET i == Whole(based[1]) + 1 IN IF i \in DOMAIN palettes THEN palettes[i].colors ELSE normal
      Overridden(acc, pair) ==
        LET isLed == pair[1].t = "number" \/ (pair[1].t = "function" /\ (IF pair[1].t = "function" THEN WebLower(pair[1].v) \in CssMathNames ELSE FALSE))
            i == Whole(pair[IF isLed THEN 1 ELSE Len(pair)]) + 1
            color == IF isLed THEN Tail(pair) ELSE SubSeq(pair, 1, Len(pair) - 1)
        IN IF i \notin DOMAIN acc THEN acc ELSE [acc EXCEPT ![i] = CssRawText(color)]
      \* A mix of palettes is one of each color.
      layers == CssCommas(token.args)
      method == IF CssIsWord(token.args, 1, N("in")) THEN CssRawText(layers[1]) \o N(", ") ELSE <<>>
      items == IF method = <<>> THEN layers ELSE Tail(layers)
      IsShare(one) == one.t = "percentage" \/ (one.t = "function" /\ (IF one.t = "function" THEN WebLower(one.v) # N("palette-mix") ELSE FALSE))
      mixed == [i \in DOMAIN items |-> [colors |-> FontPaletteOf(cx, face, palettes, SelectSeq(items[i], LAMBDA one : ~IsShare(one))[1]), share |-> CssRawText(SelectSeq(items[i], IsShare))]] \o <<>>
      Mixed(k) == N("color-mix(") \o method \o JoinUnits([i \in DOMAIN mixed |-> mixed[i].colors[k] \o <<32>> \o mixed[i].share] \o <<>>, N(", ")) \o <<41>>
  IN CASE token.t = "function" -> [k \in DOMAIN normal |-> Mixed(k)] \o <<>>
       [] token.v = N("light") -> Marked(SelectSeq(palettes, LAMBDA one : one.isLight))
       [] token.v = N("dark") -> Marked(SelectSeq(palettes, LAMBDA one : one.isDark))
       [] OTHER -> IF token.v = N("normal") \/ rules = <<>> THEN normal
            ELSE LET pairs == Told(N("override-colors")) IN IF pairs = <<>> THEN base ELSE WebFold(Overridden, base, CssCommas(pairs))
\* The colors of its own that each character shows in, or nothing where no font has any.
FontIsColored(face) == IF face.font = Absent THEN FALSE ELSE {N("COLR"), N("CPAL")} \subseteq DOMAIN face.font.tables
FontTones(cx, faces, codes, text) ==
  LET token == CssNoSpace(CssTokensOf(text))[1]
      Of(code) ==
        LET face == FontFaceFor(faces, code)
            palettes == IF ~FontIsColored(face) THEN <<>> ELSE FontPalettes(face.font)
            used == IF palettes = <<>> THEN {} ELSE FontTinted(face.font, code, Len(palettes[1].colors))
            colors == IF used = {} THEN <<>> ELSE FontPaletteOf(cx, face, palettes, token)
            shown == SelectSeq([i \in DOMAIN colors |-> i] \o <<>>, LAMBDA i : (i - 1) \in used)
        IN [k \in DOMAIN shown |-> CssColorText(CssColorOfText(colors[shown[k]], CssAbsolute))] \o <<>>
  IN IF ~\E i \in DOMAIN faces : FontIsColored(faces[i]) THEN <<>> ELSE [i \in DOMAIN codes |-> Of(codes[i])] \o <<>>
