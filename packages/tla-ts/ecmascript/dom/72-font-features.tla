\* OpenType features (CSS Fonts 4 §6 and §7). A text's letters become glyphs through the font's GSUB table (OpenType 1.9). Substitutions of
\* one glyph, choices among alternates and ligatures are read. Those that depend on their context aren't, nor are flags that pass over marks.
FontUnder(bytes, at, offset) == at + FontShort(bytes, at + offset)
FontListed(bytes, at) == [i \in 1..FontShort(bytes, at) |-> FontShort(bytes, at + 2 * i)] \o <<>>
\* The place of a glyph among those that a table covers, or -1.
FontCovered(bytes, at, glyph) ==
  LET count == FontShort(bytes, at + 2)
      isRanged == FontShort(bytes, at) = 2
      End(i) == FontShort(bytes, IF isRanged THEN at + 6 + 6 * i ELSE at + 4 + 2 * i)
      near == FontSearch(End, 0, count - 1, glyph)
      first == IF isRanged THEN FontShort(bytes, at + 4 + 6 * near) ELSE End(near)
  IN IF count = 0 THEN -1 ELSE IF glyph < first \/ glyph > End(near) THEN -1 ELSE IF isRanged THEN FontShort(bytes, at + 8 + 6 * near) + glyph - first ELSE near
\* Where a font keeps the features of a language, one place for each script that has it.
FontSystems(bytes, scripts, tongue) ==
  LET Of(i) ==
        LET script == FontUnder(bytes, scripts, 6 * i)
            Own(k) == IF FontTag(bytes, script + 6 * k - 2) = tongue THEN <<FontUnder(bytes, script, 6 * k + 2)>> ELSE <<>>
        IN ConcatMap([k \in 1..FontShort(bytes, script + 2) |-> k] \o <<>>, Own)
  IN ConcatMap([i \in 1..FontShort(bytes, scripts) |-> i] \o <<>>, Of)
\* The lookups that a font has for the features that a text asks for, in the order in which they apply, each [kind, tables, value].
\* Only those of a language are read where the font tells the language apart from others.
FontLookups(font, asks, tongue) ==
  LET all == font.bytes
      base == font.tables[N("GSUB")].at
      features == FontUnder(all, base, 6)
      lookups == FontUnder(all, base, 8)
      Tag(i) == FontTag(all, features + 6 * i - 4)
      told == IF tongue = <<>> THEN <<>> ELSE FontSystems(all, FontUnder(all, base, 4), tongue)
      own == IF told = <<>> THEN {} ELSE Range(FontListed(all, told[1] + 4))
      IsAsked(i) == IF told # <<>> THEN (i - 1) \in own /\ (IF Tag(i) \in DOMAIN asks THEN asks[Tag(i)] # 0 ELSE FALSE)
                    ELSE IF Tag(i) \notin DOMAIN asks \/ (IF i = 1 THEN FALSE ELSE Tag(i - 1) = Tag(i)) THEN FALSE ELSE asks[Tag(i)] # 0
      Add(acc, i) == WebFold(LAMBDA sum, index : (index :> asks[Tag(i)]) @@ sum, acc, FontListed(all, FontUnder(all, features, 6 * i) + 2))
      asked == WebFold(Add, <<>>, SelectSeq([i \in 1..FontShort(all, features) |-> i] \o <<>>, IsAsked))
      Of(index) ==
        LET at == FontUnder(all, lookups, 2 + 2 * index)
            tables == LET offsets == FontListed(all, at + 4) IN [i \in DOMAIN offsets |-> at + offsets[i]] \o <<>>
            isFar == FontShort(all, at) = 7 /\ tables # <<>>
        IN IF index \notin DOMAIN asked THEN <<>>
           ELSE <<[kind |-> IF isFar THEN FontShort(all, tables[1] + 2) ELSE FontShort(all, at), tables |-> IF isFar THEN [i \in DOMAIN tables |-> tables[i] + FontLong(all, tables[i] + 4)] \o <<>> ELSE tables, value |-> asked[index]]>>
  IN IF N("GSUB") \notin DOMAIN font.tables THEN <<>> ELSE SelectSeq(ConcatMap([i \in 1..FontShort(all, lookups) |-> i - 1] \o <<>>, Of), LAMBDA lookup : lookup.kind \in {1, 3, 4})
\* The glyph in place of one by a lookup of kind 1 or 3.
FontInstead(bytes, lookup, glyph) ==
  LET covering == SelectSeq(lookup.tables, LAMBDA at : FontCovered(bytes, FontUnder(bytes, at, 2), glyph) >= 0)
      at == covering[1]
      place == FontCovered(bytes, FontUnder(bytes, at, 2), glyph)
      others == FontListed(bytes, FontUnder(bytes, at, 6 + 2 * place))
  IN IF covering = <<>> THEN glyph
     ELSE IF lookup.kind = 3 THEN (IF lookup.value > Len(others) THEN glyph ELSE others[lookup.value])
     ELSE IF FontShort(bytes, at) = 1 THEN (glyph + FontShort(bytes, at + 4)) % 65536 ELSE FontShort(bytes, at + 6 + 2 * place)
\* The glyph that a font has in place of one for a feature.
FontSwapped(font, feature, glyph) == WebFold(LAMBDA acc, lookup : IF lookup.kind = 4 THEN acc ELSE FontInstead(font.bytes, lookup, acc), glyph, FontLookups(font, feature :> 1, <<>>))
\* The items of a text from one on, where those of a face that a lookup joins are one.
FontJoined(bytes, lookup, which, items, i, acc) ==
  LET item == items[i]
      IsPart(k, glyph) == IF k > Len(items) THEN FALSE ELSE items[k].face.face = which /\ items[k].glyph = glyph
      Fits(at) == LET count == FontShort(bytes, at + 2) IN \A k \in 1..(count - 1) : IsPart(i + k, FontShort(bytes, at + 2 + 2 * k))
      Found(table) ==
        LET place == FontCovered(bytes, FontUnder(bytes, table, 2), item.glyph)
            set == FontUnder(bytes, table, 6 + 2 * place)
        IN IF place < 0 THEN <<>> ELSE SelectSeq(LET offsets == FontListed(bytes, set) IN [k \in DOMAIN offsets |-> set + offsets[k]] \o <<>>, Fits)
      fit == IF item.face.face # which THEN <<>> ELSE ConcatMap(lookup.tables, Found)
      size == FontShort(bytes, fit[1] + 2)
  IN IF i > Len(items) THEN acc ELSE IF fit = <<>> THEN FontJoined(bytes, lookup, which, items, i + 1, Append(acc, item))
     ELSE FontJoined(bytes, lookup, which, items, i + size, Append(acc, [item EXCEPT !.glyph = FontShort(bytes, fit[1]), !.count = LayoutSum([k \in 1..size |-> items[i + k - 1].count])]))
\* The glyphs of a text in order, each [code, face, glyph, count], which stands for as many code points as its count, the first of them code.
FontShaped(faces, codes) ==
  LET Item(code) == LET face == FontFaceFor(faces, code) IN [code |-> code, face |-> face, glyph |-> IF face.font = Absent THEN 0 ELSE FontGlyph(face.font, code), count |-> 1]
      Apply(items, face, lookup) ==
        IF lookup.kind = 4 THEN FontJoined(face.font.bytes, lookup, face.face, items, 1, <<>>)
        ELSE [i \in DOMAIN items |-> IF items[i].face.face = face.face THEN [items[i] EXCEPT !.glyph = FontInstead(face.font.bytes, lookup, @)] ELSE items[i]] \o <<>>
  IN WebFold(LAMBDA acc, face : WebFold(LAMBDA items, lookup : Apply(items, face, lookup), acc, face.lookups), [i \in DOMAIN codes |-> Item(codes[i])] \o <<>>, faces)

\* The features that a text has by default, and those that the values of font-variant stand for.
FontUsual == [tag \in {N("ccmp"), N("rlig"), N("calt"), N("clig"), N("liga"), N("rclt"), N("mark"), N("mkmk"), N("curs"), N("dist")} |-> 1]
FontOptional == {N("liga"), N("clig"), N("dlig"), N("hlig")}
FontEach(tags, value) == [tag \in tags |-> value]
FontVariants ==
  (N("common-ligatures") :> FontEach({N("liga"), N("clig")}, 1)) @@ (N("no-common-ligatures") :> FontEach({N("liga"), N("clig")}, 0))
  @@ (N("discretionary-ligatures") :> FontEach({N("dlig")}, 1)) @@ (N("no-discretionary-ligatures") :> FontEach({N("dlig")}, 0))
  @@ (N("historical-ligatures") :> FontEach({N("hlig")}, 1)) @@ (N("no-historical-ligatures") :> FontEach({N("hlig")}, 0))
  @@ (N("contextual") :> FontEach({N("calt")}, 1)) @@ (N("no-contextual") :> FontEach({N("calt")}, 0)) @@ (N("none") :> FontEach(FontOptional \cup {N("calt")}, 0))
  @@ (N("small-caps") :> FontEach({N("smcp")}, 1)) @@ (N("all-small-caps") :> FontEach({N("smcp"), N("c2sc")}, 1))
  @@ (N("petite-caps") :> FontEach({N("pcap")}, 1)) @@ (N("all-petite-caps") :> FontEach({N("pcap"), N("c2pc")}, 1))
  @@ (N("unicase") :> FontEach({N("unic")}, 1)) @@ (N("titling-caps") :> FontEach({N("titl")}, 1))
  @@ (N("lining-nums") :> FontEach({N("lnum")}, 1)) @@ (N("oldstyle-nums") :> FontEach({N("onum")}, 1)) @@ (N("proportional-nums") :> FontEach({N("pnum")}, 1))
  @@ (N("tabular-nums") :> FontEach({N("tnum")}, 1)) @@ (N("diagonal-fractions") :> FontEach({N("frac")}, 1)) @@ (N("stacked-fractions") :> FontEach({N("afrc")}, 1))
  @@ (N("ordinal") :> FontEach({N("ordn")}, 1)) @@ (N("slashed-zero") :> FontEach({N("zero")}, 1))
  @@ (N("jis78") :> FontEach({N("jp78")}, 1)) @@ (N("jis83") :> FontEach({N("jp83")}, 1)) @@ (N("jis90") :> FontEach({N("jp90")}, 1)) @@ (N("jis04") :> FontEach({N("jp04")}, 1))
  @@ (N("simplified") :> FontEach({N("smpl")}, 1)) @@ (N("traditional") :> FontEach({N("trad")}, 1)) @@ (N("full-width") :> FontEach({N("fwid")}, 1))
  @@ (N("proportional-width") :> FontEach({N("pwid")}, 1)) @@ (N("ruby") :> FontEach({N("ruby")}, 1))
  @@ (N("sub") :> FontEach({N("subs")}, 1)) @@ (N("super") :> FontEach({N("sups")}, 1)) @@ (N("historical-forms") :> FontEach({N("hist")}, 1))
\* What a value of font-feature-settings asks for.
FontSettings(text) ==
  LET Of(part) ==
        LET ts == CssNoSpace(part)
        IN ts[1].v :> (IF Len(ts) = 1 THEN 1 ELSE IF ts[2].t = "ident" THEN (IF WebLower(ts[2].v) = N("off") THEN 0 ELSE 1) ELSE NumToInt(FontNumber(ts[2])))
  IN IF text = N("normal") THEN <<>> ELSE WebFold(LAMBDA acc, part : Of(part) @@ acc, <<>>, CssCommas(CssTokensOf(text)))
\* The features of a number that a family's rules give a name (CSS Fonts 4 §6.9).
FontNumbered(kind, values) ==
  LET first == NumToInt(values[1])
      Tagged(lead, n) == lead \o <<48 + (n \div 10), 48 + (n % 10)>>
  IN CASE kind = N("stylistic") -> N("salt") :> first [] kind = N("swash") -> FontEach({N("swsh"), N("cswh")}, first)
       [] kind = N("ornaments") -> N("ornm") :> first [] kind = N("annotation") -> N("nalt") :> first
       [] kind = N("styleset") -> LET sets == {NumToInt(values[i]) : i \in DOMAIN values} \cap (1..20) IN FontEach({Tagged(N("ss"), n) : n \in sets}, 1)
       [] OTHER -> IF first \notin 1..99 THEN <<>> ELSE Tagged(N("cv"), first) :> (IF Len(values) = 1 THEN 1 ELSE NumToInt(values[2]))
FontAlternates(cx, family, text) ==
  LET IsOwn(fact) == IF fact.k # "font-feature-values" THEN FALSE ELSE \E i \in DOMAIN FontFamilies(fact.family) : WebLower(FontFamilies(fact.family)[i].name) = WebLower(family)
      blocks == ConcatMap(SelectSeq(cx.facts, IsOwn), LAMBDA fact : fact.values)
      Named(kind, name) ==
        LET entries == SelectSeq(ConcatMap(SelectSeq(blocks, LAMBDA block : block.kind = kind), LAMBDA block : block.entries), LAMBDA entry : entry.name = name)
        IN IF entries = <<>> THEN <<>> ELSE FontNumbered(kind, entries[Len(entries)].values)
      Of(token) ==
        LET names == SelectSeq(token.args, LAMBDA arg : arg.t = "ident")
        IN IF token.t = "function" THEN WebFold(LAMBDA acc, name : Named(WebLower(token.v), name.v) @@ acc, <<>>, names) ELSE IF token.v \in DOMAIN FontVariants THEN FontVariants[token.v] ELSE <<>>
  IN WebFold(LAMBDA acc, token : Of(token) @@ acc, <<>>, CssNoSpace(CssTokensOf(text)))
\* OpenType's names for the languages whose letters fonts draw in a way of their own.
FontTongues ==
  (N("tr") :> N("TRK ")) @@ (N("az") :> N("AZE ")) @@ (N("crh") :> N("CRT ")) @@ (N("nl") :> N("NLD ")) @@ (N("ro") :> N("ROM ")) @@ (N("mo") :> N("MOL ")) @@ (N("ca") :> N("CAT "))
  @@ (N("pl") :> N("PLK ")) @@ (N("de") :> N("DEU ")) @@ (N("sr") :> N("SRB ")) @@ (N("mk") :> N("MKD ")) @@ (N("bg") :> N("BGR ")) @@ (N("hi") :> N("HIN ")) @@ (N("mr") :> N("MAR "))
  @@ (N("ne") :> N("NEP ")) @@ (N("ja") :> N("JAN ")) @@ (N("ko") :> N("KOR ")) @@ (N("vi") :> N("VIT ")) @@ (N("ar") :> N("ARA ")) @@ (N("fa") :> N("FAR ")) @@ (N("ur") :> N("URD ")) @@ (N("sd") :> N("SND "))
\* The language that a face's features are of: the one that a style names, or that of the element (CSS Fonts 4 §6.13).
FontTongue(s, cx, target, face) ==
  LET Quoted(text) == LET ts == CssTokensOf(text) IN IF ts = <<>> THEN <<>> ELSE IF ts[1].t = "string" THEN SubSeq(ts[1].v \o N("    "), 1, 4) ELSE <<>>
      asked == Quoted(CssComputed(s, cx, target, N("font-language-override")))
      rule == IF face.isOwn THEN O(s, face.face).slots.rule ELSE Null
      told == IF rule = Null THEN Absent ELSE WebStyleFind(O(s, rule).slots.block, N("font-language-override"))
      own == IF told = Absent THEN <<>> ELSE Quoted(told.value)
      tag == WebLower(WebLanguage(s, target.node))
      base == LET words == WebSplitOn(tag, 45) IN IF words = <<>> THEN <<>> ELSE words[1]
  IN IF asked # <<>> THEN asked ELSE IF own # <<>> THEN own ELSE IF base \in DOMAIN FontTongues THEN FontTongues[base] ELSE <<>>
\* What an element's styles ask of the fonts of a family, from the least to the most important (CSS Fonts 4 §7.2).
FontAsks(s, cx, target, face) ==
  LET Value(name) == CssComputed(s, cx, target, name)
      Words(name) == WebFold(LAMBDA acc, word : IF word \in DOMAIN FontVariants THEN FontVariants[word] @@ acc ELSE acc, <<>>, WebSplit(Value(name), 1, 1, <<>>))
      isUpright == Value(N("writing-mode")) \in {N("vertical-rl"), N("vertical-lr")} /\ Value(N("text-orientation")) = N("upright")
      isSpaced == Value(N("letter-spacing")) \notin {N("normal"), N("0px")}
      own == Words(N("font-variant-ligatures")) @@ Words(N("font-variant-caps")) @@ Words(N("font-variant-numeric")) @@ Words(N("font-variant-east-asian")) @@ Words(N("font-variant-position"))
             @@ FontAlternates(cx, face.name, Value(N("font-variant-alternates")))
      kern == IF isUpright THEN N("vkrn") ELSE N("kern")
      kerned == CASE Value(N("font-kerning")) = N("auto") -> <<>> [] Value(N("font-kerning")) = N("none") -> FontEach({N("kern"), N("vkrn")}, 0) [] OTHER -> kern :> 1
  IN FontSettings(Value(N("font-feature-settings"))) @@ (IF isSpaced THEN FontEach(FontOptional, 0) ELSE <<>>) @@ kerned @@ own @@ FontSettings(FontValue(s, face.face, "featureSettings")) @@ (kern :> 1) @@ FontUsual

\* How the letters of a face from a file look: the weight and slope of the file, the face's place on its axes, and what the host adds where the
\* face lacks what the text asks for (https://drafts.csswg.org/css-fonts-4/#font-synthesis-intro).
FontLook(s, face, Value(_)) ==
  LET font == face.font
      axes == {axis.axisTag : axis \in Range(FontAxes(font))}
      weight == IF N("OS/2") \in DOMAIN font.tables THEN FontShort(font.bytes, font.tables[N("OS/2")].at + 4) ELSE 400
      isItalic == (FontShort(font.bytes, font.tables[N("head")].at + 44) \div 2) % 2 = 1
      \* A descriptor keeps the font from using an axis past its range.
      IsFixed(tags, field) == axes \cap tags = {} \/ FontFaceRange(s, face.face, field) # N("auto")
      bold == NumFromInt(600)
      steep == NumFromInt(14)
      slope == FontSlope(Value(N("font-style")))
      own == FontSlope(FontPickedBy(s, face.face, "style"))
      isBolder == Value(N("font-synthesis-weight")) = N("auto") /\ weight < 600 /\ IsFixed({N("wght")}, "weight") /\ ~NumLess(FontWeightOf(Value(N("font-weight"))), bold)
                  /\ NumLess(FontSpan(FontPickedBy(s, face.face, "weight"), FontWeightIn)[2], bold)
      isLeaning == ~isItalic /\ (Value(N("font-synthesis-style")) = N("auto") \/ (Value(N("font-synthesis-style")) = N("oblique-only") /\ slope.kind = "oblique")) /\ IsFixed({N("slnt"), N("ital")}, "style")
                   /\ (slope.kind = "italic" \/ ~NumLess(slope.span[1], steep)) /\ own.kind = "oblique" /\ NumLess(own.span[2], steep)
      spot == IF "spot" \in DOMAIN font THEN font.spot ELSE <<>>
  IN IntUnits(weight) \o (IF isBolder THEN N("+") ELSE <<>>) \o (IF isItalic \/ isLeaning THEN N(" italic") ELSE N(" normal")) \o (IF \A i \in DOMAIN spot : NumIsZero(spot[i]) THEN <<>> ELSE SketchNumbers(spot))

\* The outlines of a font's glyphs, by which glyphs that look the same are known. A Compact Font Format table's items count from 0, and the
\* place of one past the last is where they end.
FontIndexed(bytes, at, i) ==
  LET size == bytes[at + 3]
      Whole(first) == WebFold(LAMBDA acc, byte : acc * 256 + byte, 0, SubSeq(bytes, first + 1, first + size))
  IN IF FontShort(bytes, at) = 0 THEN at + 2 ELSE at + 2 + size * (FontShort(bytes, at) + 1) + Whole(at + 3 + size * i)
\* The last operand of an operator in a dictionary.
FontOperand(bytes, at, end, operator, last) ==
  LET byte == bytes[at + 1]
      Next(size, value) == FontOperand(bytes, at + size, end, operator, value)
      realEnd == CHOOSE i \in (at + 2)..end : bytes[i] % 16 = 15 /\ \A k \in (at + 2)..(i - 1) : bytes[k] % 16 # 15
  IN CASE at >= end -> Absent [] byte = operator -> last [] byte = 12 -> Next(2, Absent) [] byte <= 21 -> Next(1, Absent)
       [] byte = 28 -> Next(3, FontSigned(bytes, at + 1)) [] byte = 29 -> Next(5, FontLong(bytes, at + 1)) [] byte = 30 -> Next(realEnd - at, Absent)
       [] byte <= 246 -> Next(1, byte - 139) [] byte <= 250 -> Next(2, (byte - 247) * 256 + bytes[at + 2] + 108) [] OTHER -> Next(2, 0 - (byte - 251) * 256 - bytes[at + 2] - 108)
\* Where the outline of a glyph starts. The next glyph's start is its end.
FontOutlines(font) ==
  LET bytes == font.bytes
      base == font.tables[N("CFF ")].at
      names == base + bytes[base + 3]
      tops == FontIndexed(bytes, names, FontShort(bytes, names))
  IN IF N("CFF ") \in DOMAIN font.tables THEN [kind |-> "index", at |-> base + FontOperand(bytes, FontIndexed(bytes, tops, 0), FontIndexed(bytes, tops, 1), 17, Absent)]
     ELSE IF {N("glyf"), N("loca")} \subseteq DOMAIN font.tables THEN [kind |-> IF FontShort(bytes, font.tables[N("head")].at + 50) = 1 THEN "long" ELSE "short", at |-> font.tables[N("loca")].at]
     ELSE [kind |-> "none", at |-> 0]
FontOutlineAt(font, outlines, glyph) ==
  CASE outlines.kind = "index" -> FontIndexed(font.bytes, outlines.at, glyph) [] outlines.kind = "long" -> FontLong(font.bytes, outlines.at + 4 * glyph) + font.tables[N("glyf")].at
    [] outlines.kind = "short" -> 2 * FontShort(font.bytes, outlines.at + 2 * glyph) + font.tables[N("glyf")].at [] OTHER -> glyph
FontLooksLike(font, outlines, one, other) ==
  LET At(glyph) == FontOutlineAt(font, outlines, glyph)
      size == At(one + 1) - At(one)
  IN one = other \/ (outlines.kind # "none" /\ size > 0 /\ size = At(other + 1) - At(other) /\ SubSeq(font.bytes, At(one) + 1, At(one) + size) = SubSeq(font.bytes, At(other) + 1, At(other) + size))
\* What a text shows, as letters that tell its glyphs apart: the first ASCII character whose own glyph looks the same, or else the text's own
\* character, or for another glyph than that has, one of a plane for private use. With each letter comes how wide it is.
FontPrivatePlane == 983040
FontSeen(font, units) ==
  LET codes == WebCodePoints(units)
      items == FontShaped(font.faces, codes)
      Letter(item) ==
        LET own == item.face.font
            outlines == FontOutlines(own)
            alike == {code \in 33..126 : LET glyph == FontGlyph(own, code) IN glyph # 0 /\ FontLooksLike(own, outlines, glyph, item.glyph)}
        IN IF item.face.lookups = <<>> \/ item.glyph = 0 \/ item.code \in FontHidden \cup {32, 160} THEN item.code
           ELSE IF alike # {} THEN CHOOSE code \in alike : \A other \in alike : code <= other ELSE IF FontGlyph(own, item.code) = item.glyph THEN item.code ELSE FontPrivatePlane + item.glyph
      Step(acc, item) ==
        LET own == CodePointsToUnits(SubSeq(codes, acc.at, acc.at + item.count - 1))
        IN [at |-> acc.at + item.count, letters |-> Append(acc.letters, Letter(item)), advances |-> Append(acc.advances, FontRunWidth(font, own, 1, Len(own) + 1))]
      shown == WebFold(Step, [at |-> 1, letters |-> <<>>, advances |-> <<>>], items)
  IN [letters |-> CodePointsToUnits(shown.letters), advances |-> shown.advances]
