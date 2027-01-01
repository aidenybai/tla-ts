\* CSS Font Loading 3, https://drafts.csswg.org/css-font-loading-3, with what layout needs of a font file: its glyphs' widths and
\* its ascent and descent. A font's kerning by distances (OpenType's GPOS table) has no effect.

\* Font files (OpenType 1.9). A font is [bytes, tables, units, ascent, descent, gap, metrics, glyphs, map], whose map is the
\* place and format of the character map that it uses. Places in a file count from 0.
FontShort(bytes, at) == bytes[at + 1] * 256 + bytes[at + 2]
FontSigned(bytes, at) == LET n == FontShort(bytes, at) IN IF n > 32767 THEN n - 65536 ELSE n
FontLong(bytes, at) == IF bytes[at + 1] > 127 THEN 2147483647 ELSE FontShort(bytes, at) * 65536 + FontShort(bytes, at + 2)
FontTag(bytes, at) == SubSeq(bytes, at + 1, at + 4)
\* The host's own Ahem, whose file isn't read.
FontHost == [units |-> 0, tables |-> <<>>]
FontNeeded == {N("head"), N("hhea"), N("hmtx"), N("cmap"), N("maxp")}
FontTablesOf(bytes, start) ==
  LET count == FontShort(bytes, start + 4)
      Record(i) == start + 12 + 16 * (i - 1)
      IsIn(i) == FontLong(bytes, Record(i) + 8) <= Len(bytes) /\ FontLong(bytes, Record(i) + 12) <= Len(bytes) - FontLong(bytes, Record(i) + 8)
  IN IF Len(bytes) < start + 12 + 16 * count THEN Absent ELSE IF \E i \in 1..count : ~IsIn(i) THEN Absent
     ELSE [tag \in {FontTag(bytes, Record(i)) : i \in 1..count} |-> LET i == CHOOSE i \in 1..count : FontTag(bytes, Record(i)) = tag IN [at |-> FontLong(bytes, Record(i) + 8), size |-> FontLong(bytes, Record(i) + 12)]]
FontUnpacked(format, bytes) == LET done == PackRun(PackStart(format), bytes) IN IF done.mode = "bad" THEN Absent ELSE [i \in 1..done.out.size |-> HeapGet(done.out, i)] \o <<>>
\* The tables of a file in one of the web's formats, as [bytes, tables], where bytes joins the tables that were packed.
FontWoff(bytes) ==
  LET count == FontShort(bytes, 12)
      Step(acc, i) ==
        LET at == 44 + 20 * (i - 1)
            from == FontLong(bytes, at + 4)
            packed == FontLong(bytes, at + 8)
            size == FontLong(bytes, at + 12)
            raw == SubSeq(bytes, from + 1, from + packed)
            plain == IF packed = size THEN raw ELSE FontUnpacked("deflate", raw)
        IN IF acc = Absent THEN Absent ELSE IF FontTag(bytes, at) \notin FontNeeded \cup {N("OS/2"), N("fvar"), N("name"), N("COLR"), N("CPAL"), N("GSUB"), N("GPOS"), N("GDEF"), N("BASE"), N("vhea"), N("vmtx"), N("HVAR"), N("MVAR"), N("avar"), N("kern"), N("glyf"), N("loca"), N("gvar"), N("CFF "), N("MATH"), N("VORG")} THEN acc
           ELSE IF from > Len(bytes) \/ packed > Len(bytes) - from THEN Absent ELSE IF plain = Absent THEN Absent ELSE IF Len(plain) # size THEN Absent
           ELSE [bytes |-> acc.bytes \o plain, tables |-> (FontTag(bytes, at) :> [at |-> Len(acc.bytes), size |-> size]) @@ acc.tables]
  IN IF Len(bytes) < 44 THEN Absent ELSE IF Len(bytes) < 44 + 20 * count THEN Absent ELSE WebFold(Step, [bytes |-> <<>>, tables |-> <<>>], [i \in 1..count |-> i] \o <<>>)
FontKnownTags ==
  <<N("cmap"), N("head"), N("hhea"), N("hmtx"), N("maxp"), N("name"), N("OS/2"), N("post"), N("cvt "), N("fpgm"), N("glyf"), N("loca"), N("prep"), N("CFF "), N("VORG"), N("EBDT"), N("EBLC"), N("gasp"), N("hdmx"), N("kern"), N("LTSH"),
    N("PCLT"), N("VDMX"), N("vhea"), N("vmtx"), N("BASE"), N("GDEF"), N("GPOS"), N("GSUB"), N("EBSC"), N("JSTF"), N("MATH"), N("CBDT"), N("CBLC"), N("COLR"), N("CPAL"), N("SVG "), N("sbix"), N("acnt"), N("avar"), N("bdat"), N("bloc"),
    N("bsln"), N("cvar"), N("fdsc"), N("feat"), N("fmtx"), N("fvar"), N("gvar"), N("hsty"), N("just"), N("lcar"), N("mort"), N("morx"), N("opbd"), N("prop"), N("trak"), N("Zapf"), N("Silf"), N("Glat"), N("Gloc"), N("Feat"), N("Sill")>>
\* The character map to use: one of all of Unicode, or else one of its first plane.
FontMapOf(bytes, tables) ==
  LET at == tables[N("cmap")].at
      count == FontShort(bytes, at + 2)
      Of(i) ==
        LET record == at + 4 + 8 * (i - 1)
            place == at + FontLong(bytes, record + 4)
        IN [platform |-> FontShort(bytes, record), encoding |-> FontShort(bytes, record + 2), at |-> place, format |-> FontShort(bytes, place)]
      all == [i \in 1..count |-> Of(i)] \o <<>>
      wide == SelectSeq(all, LAMBDA one : one.format \in {12, 13} /\ one.platform \in {0, 3})
      near == SelectSeq(all, LAMBDA one : one.format = 4 /\ one.platform \in {0, 3})
      plain == SelectSeq(all, LAMBDA one : one.format \in {0, 6})
      best == wide \o near \o plain
  IN IF best = <<>> THEN Absent ELSE [best[1] EXCEPT !.encoding = IF best[1].platform = 3 /\ @ = 0 THEN "symbols" ELSE "unicode"]
\* The baselines that a font has for lines from left to right (OpenType's BASE table).
FontBases(bytes, at) ==
  LET axis == at + FontShort(bytes, at + 4)
      tags == axis + FontShort(bytes, axis)
      scripts == axis + FontShort(bytes, axis + 2)
      Script(i) == [tag |-> FontTag(bytes, scripts + 2 + 6 * (i - 1)), at |-> scripts + FontShort(bytes, scripts + 6 * i)]
      all == [i \in 1..FontShort(bytes, scripts) |-> Script(i)] \o <<>>
      best == SelectSeq(all, LAMBDA one : one.tag = N("DFLT")) \o SelectSeq(all, LAMBDA one : one.tag = N("latn")) \o all
      values == best[1].at + FontShort(bytes, best[1].at)
      Step(acc, i) == (FontTag(bytes, tags + 4 * i - 2) :> FontSigned(bytes, values + FontShort(bytes, values + 2 + 2 * i) + 2)) @@ acc
  IN IF FontShort(bytes, at + 4) = 0 THEN <<>> ELSE IF all = <<>> \/ FontShort(bytes, axis) = 0 THEN <<>> ELSE IF FontShort(bytes, best[1].at) = 0 THEN <<>> ELSE WebFold(Step, <<>>, [i \in 1..FontShort(bytes, tags) |-> i] \o <<>>)
FontRead(bytes) ==
  LET lead == IF Len(bytes) < 12 THEN <<>> ELSE FontTag(bytes, 0)
      file ==
        CASE lead \in {<<0, 1, 0, 0>>, N("OTTO"), N("true")} -> [bytes |-> bytes, tables |-> FontTablesOf(bytes, 0)]
          [] lead = N("ttcf") -> [bytes |-> bytes, tables |-> FontTablesOf(bytes, FontLong(bytes, 12))]
          [] lead = N("wOFF") -> FontWoff(bytes) [] lead = N("wOF2") -> FontWoff2(bytes) [] OTHER -> Absent
      tables == IF file = Absent THEN Absent ELSE file.tables
      all == file.bytes
      head == tables[N("head")].at
      hhea == tables[N("hhea")].at
      os2 == IF N("OS/2") \in DOMAIN tables THEN tables[N("OS/2")].at ELSE 0
      isTypo == IF N("OS/2") \in DOMAIN tables THEN (FontShort(all, os2 + 62) \div 128) % 2 = 1 ELSE FALSE
      isEmpty == FontSigned(all, hhea + 4) = 0 /\ FontSigned(all, hhea + 6) = 0 /\ N("OS/2") \in DOMAIN tables
      from == IF isTypo \/ isEmpty THEN os2 + 68 ELSE hhea + 4
      units == FontShort(all, head + 18)
      map == FontMapOf(all, tables)
  IN IF tables = Absent THEN Absent ELSE IF ~(FontNeeded \subseteq DOMAIN tables) THEN Absent ELSE IF units = 0 \/ map = Absent THEN Absent
     ELSE [bytes |-> all, tables |-> tables, units |-> units, ascent |-> FontSigned(all, from), descent |-> LET below == FontSigned(all, from + 2) IN IF below < 0 THEN 0 - below ELSE below, high |-> IF os2 = 0 THEN 0 ELSE IF FontShort(all, os2) < 2 THEN 0 ELSE FontSigned(all, os2 + 86), cap |-> IF os2 = 0 THEN 0 ELSE IF FontShort(all, os2) < 2 THEN 0 ELSE FontSigned(all, os2 + 88), gap |-> FontSigned(all, from + 4), bases |-> IF N("BASE") \in DOMAIN tables THEN FontBases(all, tables[N("BASE")].at) ELSE <<>>,
           metrics |-> FontShort(all, hhea + 34), glyphs |-> FontShort(all, tables[N("maxp")].at + 4), map |-> map]
\* The first of some sorted groups whose end isn't before a code point, by halves.
FontSearch(End(_), low, high, code) ==
  LET Halve[pair \in (low..high) \X (low..high)] == LET middle == (pair[1] + pair[2]) \div 2 IN IF pair[1] >= pair[2] THEN pair[1] ELSE IF End(middle) >= code THEN Halve[<<pair[1], middle>>] ELSE Halve[<<middle + 1, pair[2]>>]
  IN Halve[<<low, high>>]
\* The number of a code point's glyph, which is 0 for none.
FontMapped(font, code) ==
  LET bytes == font.bytes
      at == font.map.at
      double == FontShort(bytes, at + 6)
      EndNear(i) == FontShort(bytes, at + 14 + 2 * i)
      EndWide(i) == FontLong(bytes, at + 16 + 12 * i + 4)
      near == FontSearch(EndNear, 0, (double \div 2) - 1, code)
      start == FontShort(bytes, at + 16 + double + 2 * near)
      delta == FontShort(bytes, at + 16 + 2 * double + 2 * near)
      place == at + 16 + 3 * double + 2 * near
      offset == FontShort(bytes, place)
      raw == FontShort(bytes, place + offset + 2 * (code - start))
      groups == FontLong(bytes, at + 12)
      wide == FontSearch(EndWide, 0, groups - 1, code)
      first == FontLong(bytes, at + 16 + 12 * wide)
      low == FontShort(bytes, at + 6)
  IN CASE font.map.encoding = "symbols" /\ code < 256 -> LET plain == FontMapped([font EXCEPT !.map.encoding = "unicode"], code) IN IF plain # 0 THEN plain ELSE FontMapped([font EXCEPT !.map.encoding = "unicode"], 61440 + code)
       [] font.map.format \in {12, 13} -> IF groups = 0 THEN 0 ELSE IF code < first \/ code > EndWide(wide) THEN 0 ELSE FontLong(bytes, at + 16 + 12 * wide + 8) + (IF font.map.format = 12 THEN code - first ELSE 0)
       [] font.map.format = 4 -> IF code > 65535 \/ double = 0 THEN 0 ELSE IF code < start \/ code > EndNear(near) THEN 0 ELSE IF offset = 0 THEN (code + delta) % 65536 ELSE IF raw = 0 THEN 0 ELSE (raw + delta) % 65536
       [] font.map.format = 6 -> IF code < low \/ code >= low + FontShort(bytes, at + 8) THEN 0 ELSE FontShort(bytes, at + 10 + 2 * (code - low))
       [] OTHER -> IF code > 255 THEN 0 ELSE bytes[at + 7 + code]
\* A font without a non-breaking space or hyphen shows its other one, as in browsers.
FontGlyph(font, code) == LET own == FontMapped(font, code) IN IF own # 0 THEN own ELSE CASE code = 160 -> FontMapped(font, 32) [] code = 8209 -> FontMapped(font, 8208) [] OTHER -> 0
\* A glyph's width in the font's units.
FontWidth(font, glyph) == FontShort(font.bytes, font.tables[N("hmtx")].at + 4 * (IF glyph < font.metrics THEN glyph ELSE font.metrics - 1)) + (IF "spot" \in DOMAIN font THEN FontWidened(font, glyph) ELSE 0)

\* Fonts of text. A layout's values have under -faces the fonts that a text may use, in order, each [font, ranges, ascent, descent, scale],
\* or nothing where the host's own font does. A face without a font stands for the host's: Ahem, or the other one.
FontRanges(text) ==
  LET Bounds(token) ==
        LET ends == WebSplitOn(SubSeq(token, 3, Len(token)), 45)
            Hex(units, wild) == WebFold(LAMBDA acc, c : acc * 16 + (IF c = 63 THEN wild ELSE IF c \in 48..57 THEN c - 48 ELSE IF c \in 65..70 THEN c - 55 ELSE c - 87), 0, units)
        IN <<Hex(ends[1], 0), Hex(ends[Len(ends)], 15)>>
      parts == SelectSeq(WebSplitOn(SelectSeq(text, LAMBDA c : c # 32), 44), LAMBDA part : Len(part) > 2)
  IN [i \in DOMAIN parts |-> Bounds(parts[i])] \o <<>>
FontCovers(ranges, code) == ranges = <<>> \/ \E i \in DOMAIN ranges : code \in ranges[i][1]..ranges[i][2]
FontTakes(face, code) == (face.font = Absent /\ FontCovers(face.ranges, code)) \/ (FontCovers(face.ranges, code) /\ (IF face.font = Absent THEN FALSE ELSE FontGlyph(face.font, code) # 0))
\* What Ahem has glyphs for.
FontAhemRanges ==
  <<<<32, 38>>, <<40, 126>>, <<160, 255>>, <<305, 305>>, <<338, 339>>, <<376, 376>>, <<402, 402>>, <<710, 711>>, <<713, 713>>, <<728, 733>>, <<916, 916>>,
    <<933, 933>>, <<935, 935>>, <<937, 937>>, <<956, 956>>, <<960, 960>>, <<8194, 8198>>, <<8201, 8205>>, <<8208, 8209>>, <<8211, 8212>>, <<8216, 8218>>,
    <<8220, 8222>>, <<8224, 8226>>, <<8230, 8230>>, <<8240, 8240>>, <<8249, 8250>>, <<8260, 8260>>, <<8482, 8482>>, <<8486, 8486>>, <<8706, 8706>>,
    <<8710, 8710>>, <<8719, 8719>>, <<8721, 8722>>, <<8729, 8730>>, <<8734, 8734>>, <<8747, 8747>>, <<8776, 8776>>, <<8800, 8800>>, <<8804, 8805>>,
    <<8946, 8946>>, <<9674, 9674>>, <<12288, 12288>>, <<12295, 12295>>, <<19968, 19968>>, <<19971, 19971>>, <<19977, 19977>>, <<20061, 20061>>,
    <<20108, 20108>>, <<20116, 20116>>, <<20843, 20843>>, <<20845, 20845>>, <<21313, 21313>>, <<22231, 22231>>, <<22235, 22235>>, <<22303, 22303>>,
    <<26408, 26408>>, <<27178, 27178>>, <<27700, 27700>>, <<28779, 28779>>, <<32437, 32437>>, <<37329, 37329>>, <<61440, 61442>>>>
\* All characters but those for private use.
FontPublicRanges == <<<<0, 57343>>, <<63744, 983039>>>>
\* Whether a face's letters are squares, which Ahem and the fonts that tests make from it have.
FontIsBlocky(s, face) ==
  IF ~face.isOwn THEN face.isAhem ELSE LET src == O(s, face.face).slots.src IN face.isAhem \/ (IF src = Absent THEN FALSE ELSE FetchFind(WebLower(src), N("ahem"), 1) # 0)
\* How much of the font's size a square is wide.
FontBlock(face, code) ==
  LET font == face.font
      glyph == FontGlyph(font, code)
      outlines == FontOutlines(font)
      at == FontOutlineAt(font, outlines, glyph)
      isDrawn == IF outlines.kind \notin {"long", "short"} THEN FALSE ELSE FontOutlineAt(font, outlines, glyph + 1) > at
      wide == IF font = Absent THEN 0 ELSE IF isDrawn THEN FontSigned(font.bytes, at + 6) - FontSigned(font.bytes, at + 2) ELSE FontWidth(font, glyph)
  IN IF wide = 0 THEN face.scale ELSE NumMul(face.scale, NumDiv(NumFromInt(wide), NumFromInt(face.font.units)))
FontHidden == {173, 847, 1564, 65279} \cup 6155..6159 \cup 8203..8207 \cup 8234..8238 \cup 8288..8303 \cup 65024..65039 \cup 65520..65528
\* The first face with a letter for a code point, or the host's own.
FontFaceFor(faces, code) ==
  LET able == {i \in DOMAIN faces : FontTakes(faces[i], code)}
      last == [face |-> Null, name |-> N("sans-serif"), font |-> Absent, isAhem |-> FALSE, scale |-> OneNum, lookups |-> <<>>]
  IN IF able # {} THEN faces[CHOOSE i \in able : \A other \in able : i <= other] ELSE IF faces = <<>> THEN last ELSE IF faces[Len(faces)].font = Absent THEN faces[Len(faces)] ELSE last
\* The first available font: the first that a space may come from (CSS Fonts 4 §5.2).
FontMain(faces) == faces[CHOOSE i \in DOMAIN faces : FontCovers(faces[i].ranges, 32) /\ \A other \in 1..(i - 1) : ~FontCovers(faces[other].ranges, 32)]
\* How far upright letters go down a line: what their font tells for vertical text, or the height of a line's content.
FontDeep(font, codes) ==
  LET One(code) ==
        LET face == FontFaceFor(font.faces, code)
            own == face.font
            hasDepths == IF own = Absent THEN FALSE ELSE {N("vhea"), N("vmtx")} \subseteq DOMAIN own.tables
            count == FontShort(own.bytes, own.tables[N("vhea")].at + 34)
            glyph == FontSwapped(own, N("vert"), FontGlyph(own, code))
        IN IF ~hasDepths THEN font.ascent + font.descent
           ELSE LayoutUnits(NumDiv(NumMul(NumMul(LayoutNum(font.size), face.scale), NumFromInt(FontShort(own.bytes, own.tables[N("vmtx")].at + 4 * (IF glyph < count THEN glyph ELSE count - 1)))), NumFromInt(own.units)))
  IN LayoutSum([i \in DOMAIN codes |-> One(codes[i])])
\* How far below the baseline a font's own underline is and how thick, or Absent where the font doesn't tell.
FontStroke(font) ==
  LET main == FontMain(font.faces)
      Of(at, tag) == LayoutUnits(NumDiv(NumMul(NumMul(LayoutNum(font.size), main.scale), NumFromInt(FontSigned(main.font.bytes, main.font.tables[N("post")].at + at) + FontShifted(main.font, tag))), NumFromInt(main.font.units)))
      isTold == IF font.faces = <<>> THEN FALSE ELSE IF main.font = Absent THEN FALSE ELSE N("post") \in DOMAIN main.font.tables
  IN IF ~isTold THEN Absent ELSE [down |-> 0 - Of(8, N("undo")), thick |-> Of(10, N("unds"))]
\* How wide a glyph, a [face, code, glyph], is at a size, in units of layout.
FontGlyphWide(size, item) ==
  LET face == item.face
      code == item.code
  IN IF code \in FontHidden THEN 0 ELSE IF face.font = Absent /\ FontIsMark(code) THEN 0
     ELSE IF face.font = Absent THEN LayoutUnits(NumMul(LayoutNum(IF face.isAhem \/ LayoutIsWide(code) \/ code \in 131072..262143 THEN size ELSE size \div 2), face.scale))
     ELSE LayoutUnits(NumDiv(NumMul(NumMul(LayoutNum(size), face.scale), NumFromInt(FontWidth(face.font, item.glyph))), NumFromInt(face.font.units)))
\* How wide the code points of a text are at a size.
FontWide(faces, size, codes, around) ==
  LET Plain(code) == LET face == FontFaceFor(faces, code) IN FontGlyphWide(size, [face |-> face, code |-> code, glyph |-> IF face.font = Absent THEN 0 ELSE FontGlyph(face.font, code)])
      items == FontShaped(faces, codes, around)
  IN LayoutSum(IF (\A i \in DOMAIN faces : faces[i].lookups = <<>>) /\ ~\E i \in 2..Len(codes) : FontIsMark(codes[i]) THEN [i \in DOMAIN codes |-> Plain(codes[i])] ELSE [i \in DOMAIN items |-> FontGlyphWide(size, items[i]) + FontKerned(size, items[i])])
\* Whether a code point stands upright in a vertical line, where up is "all", "wide" for one of its own orientation, or "none".
FontRises(up, code) == up = "all" \/ (up = "wide" /\ code > 166 /\ WebClassOf(UprightClasses, code, "R") = "U")
FontRunWidth(font, units, first, end) ==
  LET Point(i) == IF units[i] \in 55296..56319 /\ i + 1 < end THEN (units[i] - 55296) * 1024 + units[i + 1] + 9216 ELSE units[i]
      Rises(i) == ~(units[i] \in 56320..57343 \/ units[i] \in FontHidden \/ units[i] = 173) /\ FontRises(font.up, Point(i))
      isPlain == IF font.up = "none" THEN TRUE ELSE \A i \in first..(end - 1) : ~Rises(i)
      lying == SelectSeq([i \in 1..(end - first) |-> first + i - 1] \o <<>>, LAMBDA i : ~Rises(i))
      rest == [i \in DOMAIN lying |-> units[lying[i]]] \o <<>>
  IN IF isPlain THEN FontFlatWidth(font, units, first, end) ELSE FontFlatWidth(font, rest, 1, Len(rest) + 1) + (IF font.faces = <<>> THEN (end - first - Len(rest)) * (font.ascent + font.descent)
             ELSE FontDeep(font, WebFold(LAMBDA acc, i : IF Rises(i) THEN Append(acc, Point(i)) ELSE acc, <<>>, [i \in 1..(end - first) |-> first + i - 1] \o <<>>)))
FontFlatWidth(font, units, first, end) ==
  IF font.faces = <<>> THEN
    LET count == LayoutHalves(font, units, first, end) IN IF font.exact = Absent THEN count * font.advance ELSE 0 - LayoutUnits(NumMul(NumFromInt(0 - count), font.exact))
  ELSE FontWide(font.faces, font.size, WebCodePoints(SubSeq(units, first, end - 1)), FontAround(font, units, first, end))

\* Faces. A FontFace's slots are the descriptors' values, or rule for the one of a style rule, whose descriptors they are, and src, bytes, status,
\* font, and capability, the promise of [[FontStatusPromise]].
FontDescriptors ==
  [family |-> N("font-family"), style |-> N("font-style"), weight |-> N("font-weight"), width |-> N("font-width"), unicodeRange |-> N("unicode-range"), variant |-> N("font-variant"), featureSettings |-> N("font-feature-settings"),
   variationSettings |-> N("font-variation-settings"), display |-> N("font-display"), ascentOverride |-> N("ascent-override"), descentOverride |-> N("descent-override"), lineGapOverride |-> N("line-gap-override"), sizeAdjust |-> N("size-adjust")]
FontDefaults ==
  [family |-> <<>>, style |-> N("normal"), weight |-> N("normal"), width |-> N("normal"), unicodeRange |-> N("U+0-10FFFF"), variant |-> N("normal"), featureSettings |-> N("normal"), variationSettings |-> N("normal"), display |-> N("auto"),
   ascentOverride |-> N("normal"), descentOverride |-> N("normal"), lineGapOverride |-> N("normal"), sizeAdjust |-> N("100%")]
FontValueOf(field, units) ==
  LET name == FontDescriptors[field]
      tokens == CssTokensOf(units)
      isVariant == field = "variant"
  IN IF isVariant THEN LET list == WebStyleValue(name, tokens) IN IF list = Absent THEN Absent ELSE CssRawText(CssTrim(tokens))
     ELSE CssDescriptorValue("@font-face", name, tokens)
FontOfRule(block, field) ==
  LET one == WebStyleFind(block, FontDescriptors[field]) IN IF one = Absent THEN FontDefaults[field] ELSE one.value
FontValue(s, face, field) == LET slots == O(s, face).slots IN IF slots.rule = Null THEN slots.values[field] ELSE FontOfRule(O(s, slots.rule).slots.block, field)
\* What a face tells about its weight, width or style. A rule that leaves it out has auto, which stands for normal where faces are picked.
FontFaceRange(s, face, field) == LET rule == O(s, face).slots.rule IN IF rule = Null THEN FontValue(s, face, field) ELSE IF WebStyleFind(O(s, rule).slots.block, FontDescriptors[field]) = Absent THEN N("auto") ELSE FontValue(s, face, field)
FontPickedBy(s, face, field) == LET text == FontValue(s, face, field) IN IF text = N("auto") THEN N("normal") ELSE text
\* A family's name without its quotes.
FontName(text) == LET first == CssTokensOf(text) IN IF first = <<>> THEN <<>> ELSE IF first[1].t = "string" THEN first[1].v ELSE LET words == SelectSeq(first, LAMBDA token : token.t = "ident") IN JoinUnits([i \in DOMAIN words |-> words[i].v], <<32>>)
FontCapability(s) == LET cap == NewPromiseCapability(s, Intrinsic(s, "Promise")) IN [s |-> StreamHandled(cap.s, Val(cap).promise), v |-> Val(cap)]
FontPromised(s, resolve, value) == WebLeaveScript(Call(WebEnterScript(s), resolve, Undefined, <<value>>)).s
FontSlots(cap) == [isClean |-> TRUE, rule |-> Null, values |-> FontDefaults, src |-> Absent, base |-> Absent, bytes |-> Absent, status |-> "unloaded", font |-> Absent, isOverdue |-> FALSE, capability |-> cap]
FontFace_new(s, this, a) ==
  LET cap == FontCapability(s)
      given == a[3]
      width == IF WebFieldOr(given, "width", Absent) = Absent THEN given["stretch"] ELSE given["width"]
      Given(field) == CASE field = "family" -> a[1].value [] field = "width" -> width.value [] field = "variant" -> FontDefaults[field] [] OTHER -> given[field].value
      values == [field \in DOMAIN FontDefaults |-> IF field # "family" /\ Given(field) = FontDefaults[field] THEN Given(field) ELSE FontValueOf(field, Given(field))]
      isText == a[2].type = "string"
      src == IF isText THEN CssDescriptorValue("@font-face", N("src"), CssTokensOf(a[2].value)) ELSE Absent
      isBad == (isText /\ src = Absent) \/ \E field \in DOMAIN values : values[field] = Absent
      failed == WebException(cap.s, "SyntaxError", N("The font face has a descriptor that isn't valid"))
      slots == [FontSlots(cap.v) EXCEPT !.values = values, !.src = src, !.base = WebBaseUrl(s, WebPage(s).document), !.bytes = IF isText THEN Absent ELSE WebSourceBytes(s, a[2])]
      made == SetSlots(cap.s, this, slots)
  IN IF isBad THEN Ok(FontPromised(SetSlots(failed.s, this, [slots EXCEPT !.values = [field \in DOMAIN values |-> <<>>], !.status = "error"]), cap.v.reject, failed.v), this)
     ELSE Ok(IF isText THEN made ELSE WebAddTimer(made, NumFromInt(0), [kind |-> "fontRead", face |-> this]).s, this)
FontGet(s, face, field) == Ok(s, Str(FontValue(s, face, field)))
FontSet(s, face, field, v) ==
  LET value == FontValueOf(field, v.value)
      slots == O(s, face).slots
      block == O(s, slots.rule).slots.block
  IN IF value = Absent THEN WebThrow(s, "SyntaxError") ELSE IF slots.rule = Null THEN Ok(SetSlots(s, face, [values |-> [slots.values EXCEPT ![field] = value]]), Undefined)
     ELSE Ok(SetSlots(s, slots.rule, [block |-> WebStylePut(block, [name |-> FontDescriptors[field], value |-> value], FALSE)]), Undefined)
FontFace_get_family(s, this) == Ok(s, IF FontValue(s, this, "family") = <<>> THEN EmptyStr ELSE Str(CssText(CssShortest(N("font-family"), <<[t |-> "string", v |-> FontName(FontValue(s, this, "family"))]>>))))
FontFace_set_family(s, this, v) == FontSet(s, this, "family", v)
FontFace_get_style(s, this) == FontGet(s, this, "style")
FontFace_set_style(s, this, v) == FontSet(s, this, "style", v)
FontFace_get_weight(s, this) == FontGet(s, this, "weight")
FontFace_set_weight(s, this, v) == FontSet(s, this, "weight", v)
FontFace_get_width(s, this) == FontGet(s, this, "width")
FontFace_set_width(s, this, v) == FontSet(s, this, "width", v)
FontFace_get_stretch(s, this) == FontGet(s, this, "width")
FontFace_set_stretch(s, this, v) == FontSet(s, this, "width", v)
FontFace_get_unicodeRange(s, this) == FontGet(s, this, "unicodeRange")
FontFace_set_unicodeRange(s, this, v) == FontSet(s, this, "unicodeRange", v)
FontFace_get_variant(s, this) == FontGet(s, this, "variant")
FontFace_set_variant(s, this, v) == FontSet(s, this, "variant", v)
FontFace_get_featureSettings(s, this) == FontGet(s, this, "featureSettings")
FontFace_set_featureSettings(s, this, v) == FontSet(s, this, "featureSettings", v)
FontFace_get_variationSettings(s, this) == FontGet(s, this, "variationSettings")
FontFace_set_variationSettings(s, this, v) == FontSet(s, this, "variationSettings", v)
FontFace_get_display(s, this) == FontGet(s, this, "display")
FontFace_set_display(s, this, v) == FontSet(s, this, "display", v)
FontFace_get_ascentOverride(s, this) == FontGet(s, this, "ascentOverride")
FontFace_set_ascentOverride(s, this, v) == FontSet(s, this, "ascentOverride", v)
FontFace_get_descentOverride(s, this) == FontGet(s, this, "descentOverride")
FontFace_set_descentOverride(s, this, v) == FontSet(s, this, "descentOverride", v)
FontFace_get_lineGapOverride(s, this) == FontGet(s, this, "lineGapOverride")
FontFace_set_lineGapOverride(s, this, v) == FontSet(s, this, "lineGapOverride", v)
FontFace_get_sizeAdjust(s, this) == FontGet(s, this, "sizeAdjust")
FontFace_set_sizeAdjust(s, this, v) == FontSet(s, this, "sizeAdjust", v)
FontFace_get_status(s, this) ==
  LET status == O(s, this).slots.status IN Ok(s, CASE status = "unloaded" -> SV("unloaded") [] status = "loading" -> SV("loading") [] status = "loaded" -> SV("loaded") [] OTHER -> SV("error"))
FontFace_get_loaded(s, this) == Ok(s, O(s, this).slots.capability.promise)
FontFace_load(s, this, a) == LET slots == O(s, this).slots IN Ok(IF slots.src = Absent \/ slots.status # "unloaded" THEN s ELSE FontLoad(s, this), slots.capability.promise)

\* Loads. The sources of a face are tried in order, and what comes of them is known when a task runs, at the time that the last answer takes.
FontFormats == {N("collection"), N("opentype"), N("truetype"), N("woff"), N("woff2"), N("opentype-variations"), N("truetype-variations"), N("woff-variations"), N("woff2-variations")}
FontTechs == {N("features-opentype"), N("variations"), N("variations-avarv2"), N("color-colrv0"), N("color-colrv1"), N("color-svg"), N("color-sbix"), N("color-cbdt"), N("palettes")}
FontTry(s, face, sources, ready) ==
  LET source == CssNoSpace(Head(sources))
      first == source[1]
      rule == O(s, face).slots.rule
      isLocal == first.t = "function" /\ WebLower(first.v) = N("local")
      name == IF isLocal THEN FontName(CssRawText(CssTrim(first.args))) ELSE <<>>
      address == IF first.t = "url" THEN first.v ELSE IF first.t = "function" /\ CssNoSpace(first.args) # <<>> THEN CssNoSpace(first.args)[1].v ELSE <<>>
      Named(token) == LET args == CssNoSpace(token.args) IN {WebLower(args[i].v) : i \in {j \in DOMAIN args : args[j].t \in {"string", "ident"}}}
      IsFit(token) == token.t # "function" \/ ((WebLower(token.v) = N("format") => Named(token) \subseteq FontFormats) /\ (WebLower(token.v) = N("tech") => Named(token) \subseteq FontTechs))
      isKnown == \A i \in 2..Len(source) : IsFit(source[i])
      url == WebParseUrl(address, O(s, face).slots.base)
      got == ScriptTimed(ScriptGet(s, url.url, CssRequested([mode |-> N("cors"), credentials |-> N("same-origin"), integrity |-> <<>>, destination |-> N("font")] @@ DrawnFrom(s, IF rule = Null THEN Absent ELSE O(s, rule).slots.sheet), CssModifiersOf(first)), ready), url.url, IF O(s, face).slots.isClean THEN N("css") ELSE Absent, ready, FALSE)
      isGood == IF got.r = Absent THEN FALSE ELSE got.r.status \in 200..299
      font == IF isGood THEN FontRead(got.r.bytes) ELSE Absent
  IN IF sources = <<>> THEN [s |-> s, font |-> Absent, ready |-> ready]
     ELSE IF isLocal THEN IF WebLower(name) = N("ahem") THEN [s |-> s, font |-> FontHost, ready |-> ready] ELSE FontTry(s, face, Tail(sources), ready)
     ELSE IF ~isKnown \/ address = <<>> \/ ~url.ok THEN FontTry(s, face, Tail(sources), ready)
     ELSE IF font = Absent THEN FontTry(got.s, face, Tail(sources), got.ready) ELSE [s |-> got.s, font |-> font, ready |-> got.ready]
FontLoad(s, face) ==
  LET slots == O(s, face).slots
      got == FontTry(FontBegun(s, face), face, CssCommas(CssTokensOf(slots.src)), WebState(s).time)
  IN WebAddTimer(got.s, NumFromInt(got.ready - WebState(s).time), [kind |-> "font", face |-> face, font |-> got.font, error |-> "NetworkError"]).s
\* Loads a face for a text, which goes without it once its block and swap periods are over (https://drafts.csswg.org/css-fonts-4/#font-display-timeline).
\* A rule without font-display has the one that @font-feature-values gives its family
\* (https://drafts.csswg.org/css-fonts-4/#font-display-font-feature-values).
FontSummon(s, face, facts) ==
  LET rule == O(s, face).slots.rule
      isSilent == IF rule = Null THEN FALSE ELSE WebStyleFind(O(s, rule).slots.block, N("font-display")) = Absent
      given == IF isSilent /\ facts # <<>> THEN CssFeatureDisplay(FontFactsOf(facts, FontName(FontValue(s, face, "family")))) ELSE Absent
      display == IF given = Absent THEN FontValue(s, face, "display") ELSE given
      period == CASE display = N("optional") -> 100 [] display = N("fallback") -> 3100 [] OTHER -> 0
      s1 == FontLoad(s, face)
  IN IF period = 0 THEN s1 ELSE WebAddTimer(s1, NumFromInt(period), [kind |-> "fontOverdue", face |-> face]).s
FontOverdue(s, task) == IF O(s, task.face).slots.status = "loaded" THEN s ELSE SetSlots(s, task.face, [isOverdue |-> TRUE])
\* The sets that a face is in, of the page.
FontSetsOf(s, face) == SelectSeq(WebPage(s).fontSets, LAMBDA set : LET slots == O(s, set).slots IN WebIndexIn(slots.connected, face) # 0 \/ WebIndexIn(slots.added, face) # 0)
FontBegun(s, face) == WebFold(LAMBDA t, set : FontSetPut(t, set, face), SetSlots(s, face, [status |-> "loading"]), FontSetsOf(s, face))
FontReadBytes(s, task) ==
  LET begun == FontBegun(s, task.face) IN WebAddTimer(begun, NumFromInt(0), [kind |-> "font", face |-> task.face, font |-> FontRead(O(s, task.face).slots.bytes), error |-> "SyntaxError"]).s
FontArrived(s, task) ==
  LET isGood == task.font # Absent
      cap == O(s, task.face).slots.capability
      failed == WebException(s, task.error, N("A font could not be loaded"))
      s1 == IF isGood THEN SetSlots(s, task.face, [status |-> "loaded", font |-> task.font]) ELSE SetSlots(failed.s, task.face, [status |-> "error"])
      Told(t, set) ==
        LET slots == O(t, set).slots
            left == SelectSeq(slots.loading, LAMBDA one : one # task.face)
            t1 == SetSlots(t, set, [loading |-> left] @@ (IF isGood THEN [loaded |-> Append(slots.loaded, task.face)] ELSE [failed |-> Append(slots.failed, task.face)]))
        IN IF left = <<>> THEN FontSetRest(t1, set) ELSE t1
      s2 == FontPromised(s1, IF isGood THEN cap.resolve ELSE cap.reject, IF isGood THEN task.face ELSE failed.v)
  IN WebFold(Told, s2, FontSetsOf(s2, task.face))

\* Sets. A set's slots are connected and added, the faces of its two kinds, loading, loaded and failed, the promise's capability with whether
\* it isSettled, and isStuck. What the set shows a script is in the Set of the slot backing.
FontFaceSource_get_fonts(s, this) == LET made == FontSetFor(s, this) IN Ok(WebFrameLater(made.s), made.v)
FontSetFor(s, source) ==
  LET cap == FontCapability(s)
      made == WebAlloc(cap.s, "FontFaceSet", [source |-> source, connected |-> <<>>, added |-> <<>>, loading |-> <<>>, loaded |-> <<>>, failed |-> <<>>, status |-> "loaded", capability |-> cap.v, isSettled |-> FALSE, isStuck |-> TRUE])
      kept == WebSlotOr(s, source, "fonts", Absent)
      s1 == SetSlots(made.s, source, [fonts |-> made.v])
  IN IF kept # Absent THEN [s |-> FontSetSync(s, kept), v |-> kept] ELSE [s |-> FontSetSync(SetWebPage(s1, [fontSets |-> Append(WebPage(s1).fontSets, made.v)]), made.v), v |-> made.v]
FontRulesOf(s, sheet, view) ==
  LET Within(rules) == ConcatMap(rules, LAMBDA rule : FontRulesIn(s, rule, view)) IN IF O(s, sheet).slots.isDisabled \/ ~CssMediaMetIn(O(s, sheet).slots.queries, view) THEN <<>> ELSE Within(O(s, sheet).slots.rules)
FontRulesIn(s, rule, view) ==
  LET slots == O(s, rule).slots
      inner == ConcatMap(slots.rules, LAMBDA one : FontRulesIn(s, one, view))
  IN CASE slots.k = "font-face" -> <<rule>> [] slots.k = "media" -> IF CssMediaMetIn(slots.queries, view) THEN inner ELSE <<>> [] slots.k = "supports" -> IF CssIsMet(slots, view) THEN inner ELSE <<>>
       [] slots.k \in {"layer", "starting", "container"} -> inner [] slots.k = "import" -> IF slots.imported = Null THEN <<>> ELSE FontRulesOf(s, slots.imported, view) [] OTHER -> <<>>
FontRules(s, doc) ==
  LET sheets == CssSheets(s, doc)
      all == sheets.v \o CssAdopted(sheets.s, doc)
      isBare == \A i \in DOMAIN all : \A k \in DOMAIN O(sheets.s, all[i]).slots.rules : O(sheets.s, O(sheets.s, all[i]).slots.rules[k]).slots.k \notin {"font-face", "media", "supports", "layer", "starting", "container", "import"}
  IN [s |-> sheets.s, v |-> IF isBare THEN <<>> ELSE LET view == CssViewOf(sheets.s, doc) IN SelectSeq(ConcatMap(all, LAMBDA sheet : FontRulesOf(sheets.s, sheet, view)), LAMBDA rule : FontIsWhole(O(sheets.s, rule).slots.block))]
FontIsWhole(block) == WebStyleFind(block, N("font-family")) # Absent /\ WebStyleFind(block, N("src")) # Absent
\* The face of a rule, which is a new one after the rule's src changes.
FontOfFaceRule(s, rule) ==
  LET slots == O(s, rule).slots
      src == WebStyleFind(slots.block, N("src")).value
      kept == WebSlotOr(s, rule, "face", Absent)
      cap == FontCapability(s)
      made == WebAlloc(cap.s, "FontFace", [FontSlots(cap.v) EXCEPT !.rule = rule, !.src = src, !.base = CssBaseOf(s, slots.sheet), !.isClean = O(s, slots.sheet).slots.isClean])
      isSame == IF kept = Absent THEN FALSE ELSE O(s, kept).slots.src = src /\ O(s, kept).slots.rule = rule
  IN IF isSame THEN [s |-> s, v |-> kept] ELSE [s |-> SetSlots(made.s, rule, [face |-> made.v]), v |-> made.v]
\* Brings the faces of a document's rules into its set, and lets go of those whose rules are gone.
FontSetSync(s, set) ==
  LET slots == O(s, set).slots
      isDocument == WebIs(s, slots.source, "Document")
      rules == IF isDocument THEN FontRules(s, slots.source) ELSE [s |-> s, v |-> <<>>]
      made == WebFold(LAMBDA acc, rule : LET one == FontOfFaceRule(acc.s, rule) IN [s |-> one.s, v |-> Append(acc.v, one.v)], [s |-> rules.s, v |-> <<>>], rules.v)
      gone == SelectSeq(slots.connected, LAMBDA face : WebIndexIn(made.v, face) = 0)
      Freed(t, face) == SetSlots(t, face, [rule |-> Null, values |-> [field \in DOMAIN FontDefaults |-> FontValue(t, face, field)]])
      s1 == WebFold(Freed, made.s, gone)
      Kept(list) == SelectSeq(list, LAMBDA face : WebIndexIn(gone, face) = 0)
      s2 == SetSlots(s1, set, [connected |-> made.v, loading |-> Kept(slots.loading), loaded |-> Kept(slots.loaded), failed |-> Kept(slots.failed)])
      s3 == IF slots.loading # <<>> /\ Kept(slots.loading) = <<>> THEN FontSetRest(s2, set) ELSE s2
  IN IF made.v = slots.connected THEN made.s ELSE s3
FontFacesIn(s, set) == LET slots == O(s, set).slots IN slots.connected \o slots.added
\* The faces with those of rules in the order of the cascade, where a later one goes before an earlier one like it.
FontOrdered(s, cx, set) ==
  LET slots == O(s, set).slots
      Face(fact) == LET face == IF fact.k = "font-face" THEN WebSlotOr(s, fact.self, "face", Null) ELSE Null IN IF WebIndexIn(slots.connected, face) = 0 THEN <<>> ELSE <<face>>
  IN ConcatMap(cx.facts, Face) \o slots.added
\* The Set that shows the entries, which changes only where they do so that an iterator keeps its place.
FontSetBacking(s, set) ==
  LET synced == FontSetSync(s, set)
      kept == WebSlotOr(synced, set, "backing", Absent)
      made == WebLikeNew(synced, FALSE)
      s1 == IF kept = Absent THEN SetSlots(made.s, set, [backing |-> made.v]) ELSE synced
      backing == O(s1, set).slots.backing
      faces == FontFacesIn(s1, set)
      data == SetData(s1, backing)
  IN [s |-> IF SelectSeq(data, LAMBDA one : one # Empty) = faces THEN s1 ELSE SetSlots(s1, backing, [setData |-> faces]), v |-> backing]
FontFaceSet_add(s, this, a) ==
  LET synced == FontSetSync(s, this)
      slots == O(synced, this).slots
      s1 == SetSlots(synced, this, [added |-> Append(slots.added, a[1])])
  IN IF WebIndexIn(FontFacesIn(synced, this), a[1]) # 0 THEN Ok(synced, this) ELSE IF O(synced, a[1]).slots.rule # Null THEN WebThrow(synced, "InvalidModificationError")
     ELSE Ok(WebFrameLater(IF O(s1, a[1]).slots.status = "loading" THEN FontSetPut(s1, this, a[1]) ELSE s1), this)
FontFaceSet_delete(s, this, a) ==
  LET synced == FontSetSync(s, this)
      slots == O(synced, this).slots
      Less(list) == SelectSeq(list, LAMBDA one : one # a[1])
      s1 == SetSlots(synced, this, [added |-> Less(slots.added), loading |-> Less(slots.loading), loaded |-> Less(slots.loaded), failed |-> Less(slots.failed)])
      isLast == slots.loading # <<>> /\ Less(slots.loading) = <<>>
  IN IF WebIndexIn(slots.added, a[1]) = 0 THEN Ok(synced, False) ELSE Ok(IF isLast THEN FontSetRest(s1, this) ELSE s1, True)
FontFaceSet_clear(s, this, a) ==
  LET synced == FontSetSync(s, this)
      slots == O(synced, this).slots
      Connected(list) == SelectSeq(list, LAMBDA one : WebIndexIn(slots.connected, one) # 0)
      s1 == SetSlots(synced, this, [added |-> <<>>, loading |-> <<>>, loaded |-> Connected(slots.loaded), failed |-> Connected(slots.failed)])
  IN Ok(IF slots.loading = <<>> THEN s1 ELSE FontSetRest(s1, this), Undefined)
FontFaceSet_get_status(s, this) == Ok(s, IF O(s, this).slots.status = "loading" THEN SV("loading") ELSE SV("loaded"))
\* A set that has settled first starts to load the fonts that its document's text uses now.
FontFaceSet_get_ready(s, this) ==
  LET s1 == IF O(s, this).slots.isSettled THEN WebInPage(s, WebHomeOf(s, this), LAMBDA t : [s |-> FontSettle(t, this)]).s ELSE s
  IN Ok(WebFrameLater(s1), O(s1, this).slots.capability.promise)
\* Switches a set to loading, with a face that it loads.
FontSetPut(s, set, face) ==
  LET slots == O(s, set).slots
      cap == FontCapability(s)
      s1 == IF slots.isSettled THEN SetSlots(cap.s, set, [capability |-> cap.v, isSettled |-> FALSE]) ELSE s
      s2 == WebAddTimer(SetSlots(s1, set, [status |-> "loading"]), NumFromInt(0), [kind |-> "fontEvent", set |-> set, type |-> N("loading"), faces |-> Absent]).s
  IN SetSlots(IF slots.loading = <<>> THEN s2 ELSE s, set, [loading |-> Append(slots.loading, face)])
\* Whether more loads may come from a document that is still in the making.
FontIsPending(s, set) == LET source == O(s, set).slots.source IN IF WebIs(s, source, "Document") THEN O(s, source).slots.readiness # "complete" ELSE FALSE
\* Switches a set to loaded.
FontSetRest(s, set) ==
  LET slots == O(s, set).slots
      s1 == SetSlots(s, set, [status |-> "loaded", isSettled |-> TRUE, isStuck |-> FALSE])
      s2 == IF slots.isSettled THEN s1 ELSE FontPromised(s1, slots.capability.resolve, set)
  IN IF FontIsPending(s, set) THEN SetSlots(s, set, [isStuck |-> TRUE]) ELSE WebAddTimer(s2, NumFromInt(0), [kind |-> "fontEvent", set |-> set, type |-> N("loadingdone"), faces |-> Absent]).s
FontTell(s, set, type, faces) ==
  LET inside == SelectSeq(faces, LAMBDA face : WebIndexIn(FontFacesIn(s, set), face) # 0) IN WebFireWith(s, set, "FontFaceSetLoadEvent", type, [fontfaces |-> inside]).s
FontEvent(s, task) ==
  LET slots == O(s, task.set).slots
      s1 == FontTell(SetSlots(s, task.set, [loaded |-> <<>>, failed |-> <<>>]), task.set, task.type, slots.loaded)
  IN IF task.type = N("loading") THEN FontTell(s, task.set, task.type, <<>>) ELSE IF slots.failed = <<>> THEN s1 ELSE FontTell(s1, task.set, N("loadingerror"), slots.failed)
WebLike_FontFaceSetLoadEvent == "Event"
FontFaceSetLoadEvent_get_fontfaces(s, this) == WebKeptArray(s, this, "fontfaces", WebFieldOr(O(s, this).slots.init, "fontfaces", <<>>))

\* Matching (CSS Fonts 4 §5). A wish is [families, weight, width, slope], whose slope is [kind, n] with an angle for an oblique one.
FontNumber(token) == IF token.t # "function" THEN StrToNum(token.raw) ELSE LET tree == CssSimplified(CssMathOf(token, "number"), <<>>) IN IF tree.k = "num" THEN tree.n ELSE NaN
FontPercentOf(first) == IF first.t = "ident" THEN StrToNum(CssWidths[WebLower(first.v)]) ELSE FontNumber(first)
FontPercent(text) == FontPercentOf(CssTokensOf(text)[1])
FontWeightFrom(first) == IF first.t = "ident" THEN NumFromInt(IF first.v \in {N("bold"), N("bolder")} THEN 700 ELSE IF first.v = N("lighter") THEN 100 ELSE 400) ELSE FontNumber(first)
FontWeightOf(text) == FontWeightFrom(CssTokensOf(text)[1])
\* A weight out of range is as the normal one.
FontWeightIn(first) == LET weight == FontWeightFrom(first) IN IF NumIsNaN(weight) \/ NumLess(weight, OneNum) \/ NumLess(NumFromInt(1000), weight) THEN NumFromInt(400) ELSE weight
\* A range that goes down is the same as the one that goes up (CSS Fonts 4 §4.4).
FontRising(one, other) == IF NumLess(other, one) THEN <<other, one>> ELSE <<one, other>>
FontSpan(text, Of(_)) == LET words == CssNoSpace(CssTokensOf(text)) IN FontRising(Of(words[1]), Of(words[Len(words)]))
FontSlope(text) ==
  LET ts == CssNoSpace(CssTokensOf(text))
      Angle(i) == StrToNum(ts[i].raw)
  IN CASE ts[1].v = N("italic") -> [kind |-> "italic", span |-> <<PosZero, PosZero>>] [] ts[1].v = N("oblique") -> [kind |-> "oblique", span |-> IF Len(ts) = 1 THEN <<NumFromInt(14), NumFromInt(14)>> ELSE FontRising(Angle(2), Angle(Len(ts)))]
       [] OTHER -> [kind |-> "oblique", span |-> <<PosZero, PosZero>>]
\* How far a span is from a wish, as <<rank, distance>>, where the rank tells the side that is searched first.
FontAway(span, wish, isUpFirst) ==
  IF ~NumLess(wish, span[1]) /\ ~NumLess(span[2], wish) THEN <<0, PosZero>> ELSE IF NumLess(wish, span[1]) THEN <<IF isUpFirst THEN 1 ELSE 2, NumSub(span[1], wish)>> ELSE <<IF isUpFirst THEN 2 ELSE 1, NumSub(wish, span[2])>>
FontWeightAway(span, wish) ==
  LET away == FontAway(span, wish, ~NumLess(wish, NumFromInt(400)))
      isMiddle == ~NumLess(wish, NumFromInt(400)) /\ ~NumLess(NumFromInt(500), wish)
  IN IF ~isMiddle \/ away[1] = 0 THEN away ELSE IF away[1] = 1 THEN <<IF NumLess(NumFromInt(500), span[1]) THEN 3 ELSE 1, away[2]>> ELSE away
\* Angles on the wish's own side of 0 come first, and those of 11 degrees or more are searched away from 0 first (CSS Fonts 4 §5.2).
FontSlopeAway(slope, wish) ==
  LET isItalic == wish.kind = "italic"
      angle == IF isItalic THEN NumFromInt(11) ELSE wish.span[1]
      isLeft == NumLess(angle, PosZero)
      span == IF isLeft THEN <<NumNeg(slope.span[2]), NumNeg(slope.span[1])>> ELSE slope.span
      steep == IF isLeft THEN NumNeg(angle) ELSE angle
      near == FontAway(span, steep, ~NumLess(steep, NumFromInt(11)))
      away == IF near[1] = 0 \/ NumLess(PosZero, span[2]) THEN near ELSE <<3, NumNeg(span[2])>>
  IN IF slope.kind = "italic" THEN <<IF isItalic THEN 0 ELSE 9, PosZero>> ELSE IF isItalic THEN <<away[1] + 4, away[2]>> ELSE away
FontIsNearer(one, other) == one[1] < other[1] \/ (one[1] = other[1] /\ NumLess(one[2], other[2]))
FontNearest(faces, Away(_)) == SelectSeq(faces, LAMBDA face : \A i \in DOMAIN faces : ~FontIsNearer(Away(faces[i]), Away(face)))
\* The faces of a family that a wish picks, which differ in their ranges only. The last ones come first.
FontPicked(s, faces, family, wish) ==
  LET named == SelectSeq(faces, LAMBDA face : WebLower(FontName(FontValue(s, face, "family"))) = WebLower(family))
      wide == FontNearest(named, LAMBDA face : FontAway(FontSpan(FontPickedBy(s, face, "width"), FontPercentOf), wish.width, NumLess(NumFromInt(100), wish.width)))
      sloped == FontNearest(wide, LAMBDA face : FontSlopeAway(FontSlope(FontPickedBy(s, face, "style")), wish.slope))
  IN Reverse(FontNearest(sloped, LAMBDA face : FontWeightAway(FontSpan(FontPickedBy(s, face, "weight"), FontWeightIn), wish.weight)))
FontFamilies(text) == LET parts == CssCommas(CssTokensOf(text)) IN [i \in DOMAIN parts |-> [name |-> FontName(CssRawText(CssTrim(parts[i]))), isGeneric |-> LET ts == CssTrim(parts[i]) IN Len(ts) = 1 /\ (IF ts[1].t = "function" THEN WebLower(ts[1].v) = N("generic") ELSE ts[1].t = "ident" /\ WebLower(ts[1].v) \in CssGenericFamilies)]] \o <<>>
FontIsHosted(family) == family.isGeneric \/ WebLower(family.name) = N("ahem")
\* Whether the first of some families that the host has is Ahem.
FontHasAhem(text) ==
  IF FetchFind(WebLower(text), N("ahem"), 1) = 0 THEN FALSE ELSE LET hosted == SelectSeq(FontFamilies(text), FontIsHosted) IN hosted # <<>> /\ (IF hosted = <<>> THEN FALSE ELSE ~hosted[1].isGeneric)
\* The faces that a font string names in a set, as [faces, isHosted], or Absent where it isn't one (§3.1).
FontMatching(s, set, units, text) ==
  LET tokens == CssTokensOf(units)
      words == {WebLower(tokens[i].v) : i \in {j \in DOMAIN tokens : tokens[j].t = "ident"}}
      list == WebStyleValue(N("font"), tokens)
      Of(name) == (CHOOSE one \in Range(list) : one.name = name).value
      isBad == words \cap (WebStyleWide \cup {N("default")}) # {} \/ CssHasSubstitution(tokens)
      codes == Range(WebCodePoints(text))
      wish == [weight |-> FontWeightOf(Of(N("font-weight"))), width |-> FontPercent(Of(N("font-width"))), slope |-> FontSlope(Of(N("font-style")))]
      families == FontFamilies(Of(N("font-family")))
      picked == ConcatMap(families, LAMBDA family : FontPicked(s, FontFacesIn(s, set), family.name, wish))
  IN IF isBad THEN Absent ELSE IF list = Absent THEN Absent ELSE [faces |-> SelectSeq(picked, LAMBDA face : \E code \in codes : FontCovers(FontRanges(FontValue(s, face, "unicodeRange")), code))]
FontFaceSet_check(s, this, a) ==
  LET synced == FontSetSync(s, this)
      found == FontMatching(synced, this, a[1].value, a[2].value)
  IN IF found = Absent THEN WebThrow(synced, "SyntaxError") ELSE Ok(synced, Bool(\A i \in DOMAIN found.faces : O(synced, found.faces[i]).slots.status = "loaded"))
FontFaceSet_load(s, this, a) ==
  LET synced == FontSetSync(s, this)
      found == FontMatching(synced, this, a[1].value, a[2].value)
      promise == NewPromiseCapability(synced, Intrinsic(synced, "Promise"))
      failed == WebException(promise.s, "SyntaxError", N("The font isn't valid"))
      asked == IF found = Absent THEN FontPromised(failed.s, Val(promise).reject, failed.v) ELSE WebAddTimer(promise.s, NumFromInt(0), [kind |-> "fontAll", faces |-> found.faces, capability |-> Val(promise)]).s
  IN Ok(asked, Val(promise).promise)
FontAll(s, task) ==
  LET Begun(t, face) == IF O(t, face).slots.status = "unloaded" /\ O(t, face).slots.src # Absent THEN FontLoad(t, face) ELSE t
      s1 == WebFold(Begun, s, task.faces)
      cell == Alloc(s1, MakeObject(Null, "ordinary", [left |-> task.faces, capability |-> task.capability, faces |-> task.faces]))
  IN FontAwait(cell.s, cell.v)
\* Waits for the faces of a load one after another, since one that failed settles the whole at once where it's reached.
FontAwait(s, cell) ==
  LET slots == O(s, cell).slots
      list == CreateArrayFromList(s, slots.faces)
  IN IF slots.left = <<>> THEN FontPromised(list.s, slots.capability.resolve, Val(list)) ELSE StreamUpon(s, O(s, Head(slots.left)).slots.capability.promise, "fontReady", "fontFailed", cell)
FontNext(s, cell) == FontAwait(SetSlots(s, cell, [left |-> Tail(O(s, cell).slots.left)]), cell)

\* What a page's text needs. The rendering step starts the loads of the faces that its text would use.
FontWish(s, cx, target) == [weight |-> FontWeightOf(CssComputed(s, cx, target, N("font-weight"))), width |-> FontPercent(CssComputed(s, cx, target, N("font-width"))), slope |-> FontSlope(CssComputed(s, cx, target, N("font-style"))),
  variations |-> CssComputed(s, cx, target, N("font-variation-settings")), opticalSize |-> IF CssComputed(s, cx, target, N("font-optical-sizing")) = N("none") THEN Absent ELSE CssFontSize(s, cx, target)]
FontNeeds(s, set) ==
  LET doc == O(s, set).slots.source
      fresh == SelectSeq(FontFacesIn(s, set), LAMBDA face : O(s, face).slots.status = "unloaded" /\ O(s, face).slots.src # Absent)
      names == {WebLower(FontName(FontValue(s, fresh[i], "family"))) : i \in DOMAIN fresh}
      got == EllipsisShown(ViewOf(s, doc))
      \* What generated content and ellipses say.
      Told(node) == UNION {Range(WebCodePoints(got.frags[i].told)) : i \in {j \in DOMAIN got.frags : got.frags[j].k = "text" /\ got.frags[j].node = node}}
      texts == {node \in {got.frags[i].node : i \in {j \in DOMAIN got.frags : got.frags[j].k = "text"}} : node.type = "pseudo" \/ WebIs(got.s, node, "Text")}
      \* An element or a first line with a box needs the first font that has a space, and those that its units measure letters of.
      holders == {node \in {got.frags[i].node : i \in DOMAIN got.frags} : IF node.type = "pseudo" THEN LayoutTarget(node) \in DOMAIN got.cx.known ELSE WebIs(got.s, node, "Element")}
      Wanted(node, isText) ==
        LET isPseudo == node.type = "pseudo"
            above == IF isPseudo \/ ~isText THEN node ELSE WebFlatParent(got.s, node)
            parent == IF above.type # "pseudo" /\ WebIsShadowRoot(got.s, above) THEN WebFlatParent(got.s, above) ELSE above
            target == IF isPseudo \/ ~isText THEN LayoutTarget(node) ELSE LayoutTarget(parent)
            faces == FontOrdered(got.s, got.cx, set)
            families == FontFamilies(got.cx.known[target].used[N("font-family")])
            matches == got.cx.known[target].matches
            sized == {text \in UNION {{match.block[k].value : k \in DOMAIN match.block} : match \in Range(matches)} : FetchFind(text, N("ch"), 1) + FetchFind(text, N("ic"), 1) # 0}
            units == UNION {CssTokenUnits(CssTokensOf(text)) : text \in sized}
            codes == IF ~isText THEN {32} \cup (IF N("ch") \in units THEN {48} ELSE {}) \cup (IF N("ic") \in units THEN {27700} ELSE {}) ELSE IF isPseudo THEN Told(node) ELSE Range(WebCodePoints(O(got.s, node).slots.data))
            wish == FontWish(got.s, got.cx, target)
        IN IF \A i \in DOMAIN families : WebLower(families[i].name) \notin names THEN {} ELSE FontReach(got.s, faces, families, 1, codes, wish)
      wanted == UNION ({Wanted(node, TRUE) : node \in texts} \cup {Wanted(node, FALSE) : node \in holders})
  IN IF fresh = <<>> THEN [s |-> s, v |-> <<>>, facts |-> <<>>] ELSE [s |-> got.s, v |-> SelectSeq(fresh, LAMBDA face : face \in wanted), facts |-> got.cx.facts]
\* The faces that a text uses, from the families in order until one covers all of it.
FontReach(s, faces, families, i, codes, wish) ==
  LET picked == FontPicked(s, faces, families[i].name, wish)
      \* A loaded face leaves the letters that it has no glyphs for to the next one.
      Drawn(font, code) == code < 33 \/ (IF font.units = 0 THEN FontCovers(FontAhemRanges, code) ELSE FontGlyph(font, code) # 0)
      Taken(face) ==
        LET slots == O(s, face).slots
            ranges == FontRanges(FontValue(s, face, "unicodeRange"))
        IN IF slots.status = "error" \/ slots.isOverdue THEN {} ELSE {code \in codes : FontCovers(ranges, code) /\ (slots.status # "loaded" \/ (IF slots.status # "loaded" THEN FALSE ELSE Drawn(slots.font, code)))}
      taken == [k \in DOMAIN picked |-> Taken(picked[k])] \o <<>>
      left == codes \ UNION Range(taken)
  IN IF i > Len(families) THEN {} ELSE IF left = {} /\ picked = <<>> THEN {}
     ELSE IF FontIsHosted(families[i]) /\ picked = <<>> THEN FontReach(s, faces, families, i + 1, {code \in left : IF families[i].isGeneric THEN ~FontCovers(FontPublicRanges, code) ELSE code > 31 /\ ~FontCovers(FontAhemRanges, code)}, wish)
     ELSE {picked[k] : k \in {j \in DOMAIN picked : taken[j] # {}}} \cup (IF left = {} THEN {} ELSE FontReach(s, faces, families, i + 1, left, wish))
FontSettle(s, set) ==
  LET synced == FontSetSync(s, set)
      needs == FontNeeds(synced, set)
      s1 == WebFold(LAMBDA t, face : FontSummon(t, face, needs.facts), needs.s, needs.v)
      slots == O(s1, set).slots
      isDocument == WebIs(s, slots.source, "Document")
      t == IF isDocument THEN s1 ELSE s
  IN IF isDocument /\ O(s, slots.source).slots.readiness = "loading" THEN s ELSE IF ~FontIsPending(s, set) /\ O(t, set).slots.isStuck /\ O(t, set).slots.loading = <<>> THEN FontSetRest(t, set) ELSE t
FontsSettled(s) == WebFold(LAMBDA t, id : IF WebPageAt(t, id).fontSets = <<>> THEN t ELSE WebInPage(t, id, LAMBDA u : [s |-> WebFold(FontSettle, u, WebPage(u).fontSets)]).s, FontsFound(s), FontPages(s))
\* The state with a set for each document whose sheets have faces.
FontsFound(s) ==
  LET Found(t, doc) == LET rules == FontRules(t, doc) IN IF WebSlotOr(t, doc, "fonts", Absent) # Absent THEN t ELSE IF rules.v = <<>> THEN rules.s ELSE WebInPage(rules.s, WebPageOf(t, doc), LAMBDA u : FontSetFor(u, doc)).s
  IN IF WebState(s).hasFaces THEN WebFold(Found, s, MotionDocuments(s)) ELSE s
FontPages(s) == SelectSeq([i \in DOMAIN s.realms |-> i], LAMBDA id : ~WebPageAt(s, id).isClosed)
\* How much of a font's size one of its metrics is, whatever the font's own size-adjust (CSS Fonts 5 §3.4).
FontMetric(face, basis) ==
  LET bare == <<[face EXCEPT !.scale = OneNum, !.lookups = <<>>]>>
      size == 64000
      Share(units) == NumDiv(NumFromInt(units), NumFromInt(size))
  IN CASE basis = N("ex-height") -> face.high [] basis = N("cap-height") -> face.cap [] basis = N("ch-width") -> Share(FontWide(bare, size, <<48>>, FontAlone))
       [] basis = N("ic-width") -> Share(FontWide(bare, size, <<27700>>, FontAlone)) [] OTHER -> Share(FontDeep([faces |-> bare, size |-> size, ascent |-> size, descent |-> 0], <<27700>>))
\* A font at the size that a value of font-size-adjust gives it, unless its metric is unknown.
FontAdjusted(face, text) ==
  LET asked == CssNoSpace(CssTokensOf(text))
      share == FontMetric(face, IF Len(asked) = 1 THEN N("ex-height") ELSE asked[1].v)
  IN IF text = N("none") THEN face ELSE IF NumIsZero(share) THEN face ELSE [face EXCEPT !.scale = NumDiv(StrToNum(asked[Len(asked)].raw), share)]
\* The fonts of a text before font-size-adjust.
FontUsed(s, cx, target, families) ==
  LET set == WebSlotOr(s, cx.doc, "fonts", Absent)
  IN FontFacesOf(s, IF set = Absent \/ ~WebFieldOr(cx, "hasFonts", TRUE) THEN <<>> ELSE FontOrdered(s, cx, set), families, FontWish(s, cx, target))
\* What from-font stands for.
FontMeant(s, cx, target, basis) == FontMetric(FontMain(FontUsed(s, cx, target, FontFamilies(CssComputed(s, cx, target, N("font-family"))))), basis)
\* How much smaller scripts and scripts in them are by the MATH table of a font, or Absent without one.
\* https://w3c.github.io/mathml-core/#the-math-script-level-property
FontScripts(s, cx, target) ==
  LET faces == FontUsed(s, cx, target, FontFamilies(CssComputed(s, cx, target, N("font-family"))))
      font == FontMain(faces).font
      at == font.tables[N("MATH")].at
      start == at + FontShort(font.bytes, at + 4)
      Share(i, default) == LET n == FontSigned(font.bytes, start + 2 * i) IN NumDiv(NumFromInt(IF n = 0 THEN default ELSE 100 * n), NumFromInt(10000))
  IN IF faces = <<>> THEN Absent ELSE IF font = Absent THEN Absent ELSE IF N("MATH") \notin DOMAIN font.tables THEN Absent ELSE <<Share(0, 7100), Share(1, 5041)>>
\* What a font's size is multiplied by from a depth of math to another one that is greater.
FontDeeper(from, to, scripts) ==
  LET two == NumFromInt(2)
      step == IF scripts = Absent THEN <<OneNum, 0>> ELSE IF ~NumLess(PosZero, from) /\ ~NumLess(to, two) THEN <<scripts[2], 2>> ELSE IF from = OneNum THEN <<NumDiv(scripts[2], scripts[1]), 1>> ELSE IF to = OneNum THEN <<scripts[1], 1>> ELSE <<OneNum, 0>>
  IN NumMul(step[1], NumExp(StrToNum(N("0.71")), NumSub(NumSub(to, from), NumFromInt(step[2]))))
\* The fonts of a layout's text, or none where they are the host's own.
FontFacesFor(s, cx, target, families) ==
  LET used == FontUsed(s, cx, target, families)
      hasFonts == WebFieldOr(cx, "hasFonts", WebSlotOr(s, cx.doc, "fonts", Absent) # Absent)
      asked == CssComputed(s, cx, target, N("font-size-adjust"))
      Featured(face) == IF face.font = Absent THEN face ELSE FontFeatured(face, FontAsks(s, cx, target, face), FontTongue(s, cx, target, face))
  IN IF asked = N("none") /\ (~hasFonts \/ ~\E i \in DOMAIN used : used[i].isOwn \/ (i > 1 /\ used[i].isAhem)) THEN <<>> ELSE [i \in DOMAIN used |-> Featured(FontAdjusted(used[i], asked))] \o <<>>
\* How much of the font's size a unit is (CSS Values 4 §6.1.1), by the first font that has a space.
FontShare(s, cx, target, unit) ==
  LET families == IF target = Absent THEN <<>> ELSE FontFamilies(CssComputed(s, cx, target, N("font-family")))
      faces == IF target = Absent THEN <<>> ELSE FontFacesFor(s, cx, target, families)
      main == FontMain(faces)
      hosted == SelectSeq(families, FontIsHosted)
      isAhem == IF faces # <<>> THEN main.isAhem ELSE IF hosted = <<>> THEN FALSE ELSE ~hosted[1].isGeneric
      font == IF faces = <<>> THEN Absent ELSE main.font
      scale == IF faces = <<>> THEN OneNum ELSE main.scale
      Tenths(n) == NumMul(scale, NumDiv(NumFromInt(n), NumFromInt(10)))
      code == IF unit = N("ic") THEN 27700 ELSE 48
      \* A letter that stands upright in a vertical line is as long as it's tall (CSS Values 4 §6.1.1).
      isUpright ==
        IF target = Absent \/ unit \notin {N("ch"), N("ic")} THEN FALSE
        ELSE /\ CssComputed(s, cx, target, N("writing-mode")) \in {N("vertical-rl"), N("vertical-lr")}
             /\ CssComputed(s, cx, target, N("text-orientation")) \in {N("upright")} \cup (IF unit = N("ic") THEN {N("mixed")} ELSE {})
      Upright(size) ==
        LET own == LayoutFont((N("-faces") :> faces) @@ [name \in {N("font-size"), N("font-family")} |-> CssComputed(s, cx, target, name)] @@ (N("line-height") :> N("normal")))
        IN NumDiv(LayoutNum(IF faces = <<>> THEN own.ascent + own.descent ELSE FontDeep(own, <<code>>)), LayoutNum(size))
      \* How wide a letter is in the font that shows it, or so many tenths in the host's own.
      Wide(tenths) ==
        LET face == FontFaceFor(faces, code) IN
        CASE faces = <<>> -> Tenths(tenths) [] face.isAhem -> face.scale
          [] face.font = Absent -> NumMul(face.scale, NumDiv(NumFromInt(tenths), NumFromInt(10)))
          [] OTHER -> NumMul(face.scale, NumDiv(NumFromInt(FontWidth(face.font, FontGlyph(face.font, code))), NumFromInt(face.font.units)))
  IN CASE isUpright -> LET size == LayoutUnits(CssFontSize(s, cx, target)) IN IF size = 0 THEN scale ELSE Upright(size)
       [] unit \in {N("ch"), N("ic")} -> Wide(IF isAhem \/ unit = N("ic") THEN 10 ELSE 5)
       [] isAhem -> Tenths(8)
       [] font = Absent -> Tenths(IF unit = N("cap") THEN 9 ELSE 5)
       [] unit = N("ex") -> NumMul(scale, main.high)
       [] OTHER -> NumMul(scale, main.cap)
\* The faces that a text in some families uses in order, up to the host's own.
FontFacesOf(s, faces, families, wish) ==
  LET Tenths(n) == NumDiv(NumFromInt(n), NumFromInt(10))
      Host(isAhem) == [face |-> Null, lookups |-> <<>>, name |-> IF isAhem THEN N("Ahem") ELSE N("sans-serif"), font |-> Absent, isAhem |-> isAhem, isOwn |-> FALSE, ranges |-> IF isAhem THEN FontAhemRanges ELSE FontPublicRanges, scale |-> OneNum, high |-> Tenths(IF isAhem THEN 8 ELSE 5), cap |-> Tenths(IF isAhem THEN 8 ELSE 9), ascent |-> Tenths(IF isAhem THEN 8 ELSE 9), descent |-> Tenths(2), gap |-> PosZero]
      Share(text, default) == IF text = N("normal") THEN default ELSE NumDiv(StrToNum(CssTokensOf(text)[1].raw), NumFromInt(100))
      Shown(face) ==
        LET bare == O(s, face).slots.font
            font == IF bare.units = 0 THEN bare ELSE FontVaried(bare, FontSpot(s, face, bare, [wish EXCEPT !.opticalSize = IF @ = Absent THEN Absent ELSE NumMul(@, Share(FontValue(s, face, "sizeAdjust"), OneNum))]))
            isAhem == font.units = 0
            ranges == FontRanges(FontValue(s, face, "unicodeRange"))
            Em(name) == IF isAhem THEN Host(TRUE)[name] ELSE NumDiv(NumFromInt(font[name]), NumFromInt(font.units))
        IN [face |-> face, lookups |-> <<>>, name |-> FontName(FontValue(s, face, "family")), font |-> IF isAhem THEN Absent ELSE font, isAhem |-> isAhem, isOwn |-> TRUE, ranges |-> IF isAhem /\ (ranges = <<>> \/ ranges = <<<<0, 1114111>>>>) THEN FontAhemRanges ELSE ranges, scale |-> Share(FontValue(s, face, "sizeAdjust"), OneNum), high |-> IF isAhem THEN Tenths(8) ELSE IF font.units = 0 THEN Tenths(5) ELSE IF font.high <= 0 THEN Tenths(5) ELSE NumDiv(NumFromInt(font.high), NumFromInt(font.units)), cap |-> IF isAhem THEN Tenths(8) ELSE NumDiv(NumFromInt(IF font.cap <= 0 THEN font.ascent ELSE font.cap), NumFromInt(font.units)), ascent |-> Share(FontValue(s, face, "ascentOverride"), Em("ascent")),
                 descent |-> Share(FontValue(s, face, "descentOverride"), Em("descent")), gap |-> Share(FontValue(s, face, "lineGapOverride"), Em("gap"))]
      Of(family) ==
        LET picked == SelectSeq(FontPicked(s, faces, family.name, wish), LAMBDA face : O(s, face).slots.status = "loaded" /\ ~O(s, face).slots.isOverdue)
        IN IF picked # <<>> THEN [i \in DOMAIN picked |-> Shown(picked[i])] \o <<>> ELSE IF FontIsHosted(family) THEN <<Host(~family.isGeneric)>> ELSE <<>>
      all == ConcatMap(families, Of)
      hosts == {i \in DOMAIN all : ~all[i].isOwn /\ ~all[i].isAhem}
      first == CHOOSE i \in hosts : \A other \in hosts : i <= other
      \* Characters for private use never come from a generic family (CSS Fonts 4 §5.4).
      used == IF hosts = {} THEN Append(all, Host(FALSE)) ELSE SubSeq(all, 1, first) \o SelectSeq(SubSeq(all, first + 1, Len(all)), LAMBDA face : face.isOwn \/ face.isAhem)
  IN used

\* What a font holds (§2.4).
FontAxes(font) ==
  LET at == font.tables[N("fvar")].at
      bytes == font.bytes
      start == at + FontShort(bytes, at + 4)
      Fixed(place) == NumAdd(NumFromInt(FontSigned(bytes, place)), NumDiv(NumFromInt(FontShort(bytes, place + 2)), NumFromInt(65536)))
      Axis(i) == LET from == start + FontShort(bytes, at + 10) * (i - 1) IN [axisTag |-> FontTag(bytes, from), minimumValue |-> Fixed(from + 4), defaultValue |-> Fixed(from + 8), maximumValue |-> Fixed(from + 12), name |-> FontNamed(font, FontShort(bytes, from + 18))]
  IN IF font = Absent THEN <<>> ELSE IF N("fvar") \notin DOMAIN font.tables THEN <<>> ELSE [i \in 1..FontShort(bytes, at + 8) |-> Axis(i)] \o <<>>
\* A name of the font's table of names, in English where there is one.
FontNamed(font, id) ==
  LET at == font.tables[N("name")].at
      bytes == font.bytes
      count == FontShort(bytes, at + 2)
      Record(i) == at + 6 + 12 * (i - 1)
      Text(i) == LET from == at + FontShort(bytes, at + 4) + FontShort(bytes, Record(i) + 10) IN [k \in 1..(FontShort(bytes, Record(i) + 8) \div 2) |-> FontShort(bytes, from + 2 * (k - 1))] \o <<>>
      fit == {i \in 1..count : FontShort(bytes, Record(i) + 6) = id /\ FontShort(bytes, Record(i)) \in {0, 3}}
      english == {i \in fit : FontShort(bytes, Record(i) + 4) = 1033}
  IN IF N("name") \notin DOMAIN font.tables \/ fit = {} THEN <<>> ELSE Text(CHOOSE i \in (IF english = {} THEN fit ELSE english) : TRUE)
FontFace_get_features(s, this) == WebSame(s, this, "features", "FontFaceFeatures", <<>>)
FontFace_get_variations(s, this) ==
  LET kept == WebSame(s, this, "variations", "FontFaceVariations", <<>>)
      axes == FontAxes(O(s, this).slots.font)
      made == WebFold(LAMBDA acc, axis : LET one == WebAlloc(acc.s, "FontFaceVariationAxis", axis) IN [s |-> one.s, v |-> Append(acc.v, one.v)], [s |-> kept.s, v |-> <<>>], axes)
      set == WebLikeNew(made.s, FALSE)
  IN IF WebSlotOr(kept.s, Val(kept), "backing", Absent) # Absent THEN kept ELSE Ok(SetSlots(SetSlots(set.s, set.v, [setData |-> made.v]), Val(kept), [backing |-> set.v]), Val(kept))
FontFaceVariationAxis_get_name(s, this) == Ok(s, Str(O(s, this).slots.name))
FontFaceVariationAxis_get_axisTag(s, this) == Ok(s, Str(O(s, this).slots.axisTag))
FontFaceVariationAxis_get_minimumValue(s, this) == Ok(s, Num(O(s, this).slots.minimumValue))
FontFaceVariationAxis_get_maximumValue(s, this) == Ok(s, Num(O(s, this).slots.maximumValue))
FontFaceVariationAxis_get_defaultValue(s, this) == Ok(s, Num(O(s, this).slots.defaultValue))
\* A font's palettes: each is [colors, isLight, isDark].
FontPalettes(font) ==
  LET at == font.tables[N("CPAL")].at
      bytes == font.bytes
      size == FontShort(bytes, at + 2)
      count == FontShort(bytes, at + 4)
      records == at + FontLong(bytes, at + 8)
      types == FontLong(bytes, at + 12 + 2 * count)
      Flags(i) == IF FontShort(bytes, at) = 0 \/ types = 0 THEN 0 ELSE bytes[at + types + 4 * i]
      Color(place) == [space |-> "rgb", r |-> bytes[place + 3], g |-> bytes[place + 2], b |-> bytes[place + 1], a |-> bytes[place + 4]]
      Of(i) == [colors |-> [k \in 1..size |-> FontColorText(Color(records + 4 * (FontShort(bytes, at + 12 + 2 * (i - 1)) + k - 1)))] \o <<>>, isLight |-> Flags(i) % 2 = 1, isDark |-> (Flags(i) \div 2) % 2 = 1]
  IN IF font = Absent THEN <<>> ELSE IF N("CPAL") \notin DOMAIN font.tables THEN <<>> ELSE [i \in 1..count |-> Of(i)] \o <<>>
FontColorText(color) ==
  LET Of(n) == NumToString(NumFromInt(n))
      rgb == Of(color.r) \o N(", ") \o Of(color.g) \o N(", ") \o Of(color.b)
  IN IF color.a = 255 THEN N("rgb(") \o rgb \o <<41>> ELSE N("rgba(") \o rgb \o N(", ") \o CssNumberText(NumDiv(MathRound(NumDiv(NumFromInt(color.a * 1000), NumFromInt(255))), NumFromInt(1000))) \o <<41>>
FontFace_get_palettes(s, this) ==
  LET kept == WebSame(s, this, "palettes", "FontFacePalettes", [list |-> <<>>])
      made == WebFold(LAMBDA acc, one : LET next == WebAlloc(acc.s, "FontFacePalette", one) IN [s |-> next.s, v |-> Append(acc.v, next.v)], [s |-> kept.s, v |-> <<>>], FontPalettes(O(s, this).slots.font))
  IN IF O(kept.s, Val(kept)).slots.list # <<>> THEN kept ELSE Ok(SetSlots(made.s, Val(kept), [list |-> made.v]), Val(kept))
FontFacePalettes_count(s, this) == Len(O(s, this).slots.list)
FontFacePalettes_at(s, this, i) == Ok(s, O(s, this).slots.list[i + 1])
FontFacePalettes_get_length(s, this) == Ok(s, IntV(Len(O(s, this).slots.list)))
FontFacePalette_count(s, this) == Len(O(s, this).slots.colors)
FontFacePalette_at(s, this, i) == Ok(s, Str(O(s, this).slots.colors[i + 1]))
FontFacePalette_get_length(s, this) == Ok(s, IntV(Len(O(s, this).slots.colors)))
FontFacePalette_get_usableWithLightBackground(s, this) == Ok(s, Bool(O(s, this).slots.isLight))
FontFacePalette_get_usableWithDarkBackground(s, this) == Ok(s, Bool(O(s, this).slots.isDark))
