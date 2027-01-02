\* OpenType features (CSS Fonts 4 §6 and §7). A text's letters become glyphs through the font's GSUB table (OpenType 1.9). Substitutions of
\* one glyph, choices among alternates and ligatures are read. Those that depend on their context aren't, nor are flags that pass over marks.
\* The distances between two glyphs and the places of marks come from the GPOS table, or an older kern table. Its lookups of marks have 100
\* more as their kind here.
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
\* The features that a variable font changes at its place, by their numbers from 0 on, and where the ones instead of them are.
FontSwitches(font, base) ==
  LET bytes == font.bytes
      at == base + FontLong(bytes, base + 10)
      Record(k) == at + 8 * k
      Here(axis) == IF "spot" \in DOMAIN font THEN font.spot[axis + 1] ELSE PosZero
      IsMet(k) ==
        LET set == at + FontLong(bytes, Record(k))
        IN \A i \in 1..FontShort(bytes, set) :
             LET one == set + FontLong(bytes, set + 4 * i - 2)
             IN FontShort(bytes, one) = 1 /\ ~NumLess(Here(FontShort(bytes, one + 2)), FontFraction(bytes, one + 4)) /\ ~NumLess(FontFraction(bytes, one + 6), Here(FontShort(bytes, one + 2)))
      met == SelectSeq([k \in 1..FontLong(bytes, at + 4) |-> k] \o <<>>, IsMet)
      own == at + FontLong(bytes, Record(met[1]) + 4)
      Add(acc, i) == (FontShort(bytes, own + 6 * i) :> (own + FontLong(bytes, own + 6 * i + 2))) @@ acc
  IN IF FontShort(bytes, base + 2) = 0 \/ at = base THEN <<>> ELSE IF met = <<>> THEN <<>> ELSE WebFold(Add, <<>>, [i \in 1..FontShort(bytes, own + 4) |-> i] \o <<>>)
\* What a font adds at its place to a distance, which a table of indices tells (OpenType's VariationIndex table).
FontNudge(font, at) ==
  LET known == font.tables[N("GDEF")].at
  IN IF "spot" \notin DOMAIN font THEN 0 ELSE IF N("GDEF") \notin DOMAIN font.tables \/ FontShort(font.bytes, at + 4) # 32768 THEN 0
     ELSE IF FontShort(font.bytes, known + 2) < 3 THEN 0 ELSE FontDelta(font, known + FontLong(font.bytes, known + 14), FontShort(font.bytes, at), FontShort(font.bytes, at + 2))
\* The lookups that a table of a font has for the features that a text asks for, in the order in which they apply, each [kind, tables, value, tags].
\* Only those of a language are read where the font tells the language apart from others. Else distances are read for every script, whose
\* glyphs differ.
FontLookupsIn(font, name, kinds, asks, tongue) ==
  LET all == font.bytes
      base == font.tables[name].at
      features == FontUnder(all, base, 6)
      lookups == FontUnder(all, base, 8)
      Tag(i) == FontTag(all, features + 6 * i - 4)
      switches == FontSwitches(font, base)
      Feature(i) == IF (i - 1) \in DOMAIN switches THEN switches[i - 1] ELSE FontUnder(all, features, 6 * i)
      told == IF tongue = <<>> THEN <<>> ELSE FontSystems(all, FontUnder(all, base, 4), tongue)
      own == IF told = <<>> THEN {} ELSE Range(FontListed(all, told[1] + 4))
      IsAsked(i) == IF told # <<>> THEN (i - 1) \in own /\ (IF Tag(i) \in DOMAIN asks THEN asks[Tag(i)] # 0 ELSE FALSE)
                    ELSE IF Tag(i) \notin DOMAIN asks \/ (IF i = 1 \/ name = N("GPOS") THEN FALSE ELSE Tag(i - 1) = Tag(i)) THEN FALSE ELSE asks[Tag(i)] # 0
      Add(acc, i) == WebFold(LAMBDA sum, index : (index :> [value |-> asks[Tag(i)], tags |-> (IF index \in DOMAIN sum THEN sum[index].tags ELSE {}) \cup {Tag(i)}]) @@ sum, acc, FontListed(all, Feature(i) + 2))
      asked == WebFold(Add, <<>>, SelectSeq([i \in 1..FontShort(all, features) |-> i] \o <<>>, IsAsked))
      Of(index) ==
        LET at == FontUnder(all, lookups, 2 + 2 * index)
            tables == LET offsets == FontListed(all, at + 4) IN [i \in DOMAIN offsets |-> at + offsets[i]] \o <<>>
            isFar == FontShort(all, at) = (IF name = N("GSUB") THEN 7 ELSE 9) /\ tables # <<>>
        IN IF index \notin DOMAIN asked THEN <<>>
           ELSE <<[kind |-> IF isFar THEN FontShort(all, tables[1] + 2) ELSE FontShort(all, at), tables |-> IF isFar THEN [i \in DOMAIN tables |-> tables[i] + FontLong(all, tables[i] + 4)] \o <<>> ELSE tables] @@ asked[index]>>
  IN IF name \notin DOMAIN font.tables THEN <<>> ELSE SelectSeq(ConcatMap([i \in 1..FontShort(all, lookups) |-> i - 1] \o <<>>, Of), LAMBDA lookup : lookup.kind \in kinds)
FontLookups(font, asks, tongue) ==
  LET pairs == FontLookupsIn(font, N("GPOS"), {2}, asks, tongue)
      isKerned == IF N("kern") \in DOMAIN asks THEN asks[N("kern")] # 0 ELSE FALSE
      marks == FontLookupsIn(font, N("GPOS"), {4, 6}, asks, tongue)
      own == FontLookupsIn(font, N("GSUB"), {1, 3, 4}, asks, tongue)
      IsEarly(lookup) == lookup.tags \cap {N("rvrn"), N("ccmp"), N("locl")} # {}
      IsForm(lookup) == ~IsEarly(lookup) /\ lookup.tags \cap FontForms # {}
      \* Letters join before other features see them, whatever the order in the font.
      staged == IF ~\E i \in DOMAIN own : IsForm(own[i]) THEN own ELSE SelectSeq(own, IsEarly) \o SelectSeq(own, IsForm) \o SelectSeq(own, LAMBDA lookup : ~IsEarly(lookup) /\ ~IsForm(lookup))
  IN staged \o ([i \in DOMAIN marks |-> [marks[i] EXCEPT !.kind = @ + 100]] \o <<>>) \o (IF pairs # <<>> \/ ~isKerned \/ N("kern") \notin DOMAIN font.tables THEN pairs ELSE FontOldPairs(font.bytes, font.tables[N("kern")].at))
\* The tables of pairs of an old kern table that are for lines, as a lookup of a kind of its own.
FontOldPairs(bytes, base) ==
  LET Step(acc, _index) == [at |-> acc.at + FontShort(bytes, acc.at + 2), list |-> IF FontShort(bytes, acc.at + 4) \in {1, 9} THEN Append(acc.list, acc.at + 6) ELSE acc.list]
      read == WebFold(Step, [at |-> base + 4, list |-> <<>>], [i \in 1..FontShort(bytes, base + 2) |-> i] \o <<>>)
  IN IF FontShort(bytes, base) # 0 \/ read.list = <<>> THEN <<>> ELSE <<[kind |-> 0, tables |-> read.list, value |-> 1, tags |-> {N("kern")}]>>
\* The class of a glyph, which is 0 where a table tells none.
FontClass(bytes, at, glyph) ==
  LET first == FontShort(bytes, at + 2)
      near == FontSearch(LAMBDA i : FontShort(bytes, at + 6 + 6 * i), 0, first - 1, glyph)
      range == at + 4 + 6 * near
  IN IF FontShort(bytes, at) = 1 THEN IF glyph < first \/ glyph >= first + FontShort(bytes, at + 4) THEN 0 ELSE FontShort(bytes, at + 6 + 2 * (glyph - first))
     ELSE IF first = 0 THEN 0 ELSE IF glyph < FontShort(bytes, range) \/ glyph > FontShort(bytes, range + 2) THEN 0 ELSE FontShort(bytes, range + 4)
\* How much further from a glyph the next one is by a lookup, in the font's units.
FontApart(font, lookup, one, other) ==
  LET bytes == font.bytes
      Bits(format, last) == Cardinality({k \in 0..last : (format \div 2 ^ k) % 2 = 1})
      Advance(at, format, table) ==
        LET index == IF (format \div 64) % 2 = 0 THEN 0 ELSE FontShort(bytes, at + 2 * Bits(format, 5))
        IN (IF (format \div 4) % 2 = 0 THEN 0 ELSE FontSigned(bytes, at + 2 * Bits(format, 1))) + (IF index = 0 THEN 0 ELSE FontNudge(font, table + index))
      Told(at) ==
        LET format == FontShort(bytes, at + 4)
            size == 2 * (Bits(format, 7) + Bits(FontShort(bytes, at + 6), 7))
            place == FontCovered(bytes, FontUnder(bytes, at, 2), one)
            set == FontUnder(bytes, at, 10 + 2 * place)
            count == FontShort(bytes, set)
            near == set + 2 + (2 + size) * FontSearch(LAMBDA i : FontShort(bytes, set + 2 + (2 + size) * i), 0, count - 1, other)
            row == FontClass(bytes, FontUnder(bytes, at, 8), one) * FontShort(bytes, at + 14) + FontClass(bytes, FontUnder(bytes, at, 10), other)
        IN IF place < 0 THEN <<>> ELSE IF FontShort(bytes, at) = 2 THEN <<Advance(at + 16 + size * row, format, at)>>
           ELSE IF count = 0 THEN <<>> ELSE IF FontShort(bytes, near) # other THEN <<>> ELSE <<Advance(near + 2, format, set)>>
      Old(at) ==
        LET Pair(i) == at + 8 + 6 * i
            Order(i) == LET lead == FontShort(bytes, Pair(i)) IN IF lead > one \/ (lead = one /\ FontShort(bytes, Pair(i) + 2) >= other) THEN 1 ELSE 0
            count == FontShort(bytes, at)
            near == Pair(FontSearch(Order, 0, count - 1, 1))
        IN IF count = 0 THEN <<>> ELSE IF FontShort(bytes, near) # one \/ FontShort(bytes, near + 2) # other THEN <<>> ELSE <<FontSigned(bytes, near + 4)>>
      found == ConcatMap(lookup.tables, LAMBDA at : IF lookup.kind = 0 THEN Old(at) ELSE Told(at))
  IN IF found = <<>> THEN 0 ELSE found[1]
\* Where a lookup puts a mark on another glyph, as the distance between their origins in the font's units, or Absent.
FontAnchored(font, lookup, base, mark) ==
  LET bytes == font.bytes
      Place(at, axis) == FontSigned(bytes, at + 2 * axis) + (IF FontShort(bytes, at) # 3 THEN 0 ELSE LET index == FontShort(bytes, at + 4 + 2 * axis) IN IF index = 0 THEN 0 ELSE FontNudge(font, at + index))
      Told(at) ==
        LET marks == FontUnder(bytes, at, 8)
            bases == FontUnder(bytes, at, 10)
            k == FontCovered(bytes, FontUnder(bytes, at, 2), mark)
            i == FontCovered(bytes, FontUnder(bytes, at, 4), base)
            class == FontShort(bytes, marks + 2 + 4 * k)
            offset == FontShort(bytes, bases + 2 + 2 * (i * FontShort(bytes, at + 6) + class))
            own == FontUnder(bytes, marks, 4 + 4 * k)
        IN IF k < 0 \/ i < 0 THEN <<>> ELSE IF offset = 0 THEN <<>>
           ELSE <<<<Place(bases + offset, 1) - Place(own, 1), Place(bases + offset, 2) - Place(own, 2)>>>>
      found == ConcatMap(lookup.tables, Told)
  IN IF found = <<>> THEN Absent ELSE found[1]
\* What a glyph's distance from the next one adds at a size, in units of layout.
FontKerned(size, item) == IF item.apart = 0 THEN 0 ELSE LayoutUnits(NumDiv(NumMul(NumMul(LayoutNum(size), item.face.scale), NumFromInt(item.apart)), NumFromInt(item.face.font.units)))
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
FontSwapped(font, feature, glyph) == WebFold(LAMBDA acc, lookup : IF lookup.kind = 4 THEN acc ELSE FontInstead(font.bytes, lookup, acc), glyph, FontLookupsIn(font, N("GSUB"), {1, 3, 4}, feature :> 1, <<>>))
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
FontIsMark(code) == IF code < 768 THEN FALSE ELSE WebClassOf(BidiClasses, code, "L") = "NSM"
\* Marks that change their letter, which come before others (Unicode Standard Annex #53 §3.2, where 33 is the class of a shadda).
FontModifiers == {1620, 1621, 1624, 1756, 1763, 1767, 1768, 2250, 2251, 2253, 2254, 2255, 2259, 2291, 69364, 69366, 69369}
FontMarked(codes) ==
  LET class == [i \in DOMAIN codes |-> CombiningClass(codes[i])]
      IsAhead(i, wanted) == class[i] = wanted /\ \A k \in 1..i : class[k] = wanted => codes[k] \in FontModifiers
      Rank(i) == CASE i = 1 -> 0 [] IsAhead(i, 220) -> 1 [] IsAhead(i, 230) -> 2 [] class[i] = 33 -> 3 [] OTHER -> 4
      Ranked(rank) == ConcatMap([i \in DOMAIN codes |-> i], LAMBDA i : IF Rank(i) = rank THEN <<codes[i]>> ELSE <<>>)
  IN IF Range(codes) \cap (FontModifiers \cup {1617}) = {} \/ \E i \in 2..Len(codes) : class[i] = 0 THEN codes ELSE ConcatMap(<<0, 1, 2, 3, 4>>, Ranked)
\* The code points that a text's glyphs are looked up by, each as [code, count] with how many of the text it stands for. A letter and its marks
\* give the characters that they're canonically equivalent to, where the first font that has either has those (CSS Fonts 4 §5.3).
FontClusters(faces, codes) ==
  LET marks == {i \in 2..Len(codes) : FontIsMark(codes[i])}
      Alone(i) == [code |-> codes[i], count |-> 1]
      Takes(face, list) == \A i \in DOMAIN list : FontTakes(face, list[i])
      Of(i) ==
        LET end == CHOOSE k \in i..Len(codes) : k + 1 \notin marks /\ \A j \in (i + 1)..k : j \in marks
            run == SubSeq(codes, i, end)
            whole == FontMarked(StringToCodePoints(Normalize(CodePointsToUnits(run), "NFC")))
            able == {k \in DOMAIN faces : Takes(faces[k], run) \/ Takes(faces[k], whole)}
            isWhole == Len(whole) <= Len(run) /\ (IF able = {} THEN FALSE ELSE Takes(faces[CHOOSE k \in able : \A other \in able : k <= other], whole))
        IN IF i \in marks THEN <<>> ELSE IF i + 1 \notin marks THEN <<Alone(i)>> ELSE IF ~isWhole THEN [k \in 1..Len(run) |-> Alone(i + k - 1)]
           ELSE [k \in DOMAIN whole |-> [code |-> whole[k], count |-> IF k = 1 THEN Len(run) - Len(whole) + 1 ELSE 1]]
  IN IF marks = {} THEN [i \in DOMAIN codes |-> Alone(i)] \o <<>> ELSE ConcatMap([i \in DOMAIN codes |-> i], Of)
\* The features of the letters that join their neighbors, and which of them each of a text's code points takes (Unicode Standard §9.2.4).
FontForms == {N("isol"), N("fina"), N("medi"), N("init")}
\* The letters beside a text are the last one before it and the first one after it, as two lists, which are empty where nothing joins there.
FontAlone == <<<<>>, <<>>>>
FontNear(codes, step) ==
  LET solid == SelectSeq(codes, LAMBDA code : code < 1536 \/ WebClassOf(WebJoiningTypes, code, "U") # "T") IN IF solid = <<>> THEN <<>> ELSE <<solid[IF step = 1 THEN 1 ELSE Len(solid)]>>
FontAround(font, units, first, end) ==
  LET known == IF "beside" \in DOMAIN font THEN font.beside ELSE FontAlone
      before == FontNear(WebCodePoints(SubSeq(units, 1, first - 1)), -1)
      after == FontNear(WebCodePoints(SubSeq(units, end, Len(units))), 1)
  IN IF \A i \in first..(end - 1) : units[i] < 1536 THEN FontAlone ELSE <<IF before = <<>> THEN known[1] ELSE before, IF after = <<>> THEN known[2] ELSE after>>
FontFormOf(codes, i) ==
  LET type == WebClassOf(WebJoiningTypes, codes[i], "U")
      isAfter == type \in {"D", "R"} /\ WebJoinsAt(codes, i - 1, -1, {"D", "L", "C"})
      isBefore == type \in {"D", "L"} /\ WebJoinsAt(codes, i + 1, 1, {"D", "R", "C"})
  IN CASE codes[i] < 1536 \/ type \notin {"D", "L", "R"} -> <<>> [] isAfter /\ isBefore -> N("medi") [] isAfter -> N("fina") [] isBefore -> N("init") [] OTHER -> N("isol")
\* The glyphs of a text in order, each [code, face, glyph, count, apart, anchor], which stands for as many code points as its count, the first of them
\* code. The next glyph is apart further than the glyph's width. A mark's anchor is [back, x, y]: its place from that of the glyph so far back.
FontShaped(faces, codes, around) ==
  LET Item(one) == LET face == FontFaceFor(faces, one.code) IN [code |-> one.code, face |-> face, glyph |-> IF face.font = Absent THEN 0 ELSE FontGlyph(face.font, one.code), count |-> one.count, apart |-> 0, anchor |-> Absent]
      clusters == FontClusters(faces, codes)
      letters == around[1] \o ([i \in DOMAIN clusters |-> clusters[i].code] \o <<>>) \o around[2]
      given == [i \in DOMAIN clusters |-> [form |-> FontFormOf(letters, Len(around[1]) + i)] @@ Item(clusters[i])]
      IsOf(items, i, face) == IF i > Len(items) THEN FALSE ELSE items[i].face.face = face.face
      IsMeant(item, lookup) == lookup.tags \cap FontForms = {} \/ item.form \in lookup.tags \/ ~lookup.tags \subseteq FontForms
      Apart(items, face, lookup) == [i \in DOMAIN items |-> IF IsOf(items, i, face) /\ IsOf(items, i + 1, face) THEN [items[i] EXCEPT !.apart = @ + FontApart(face.font, lookup, items[i].glyph, items[i + 1].glyph)] ELSE items[i]] \o <<>>
      Anchored(items, face, lookup) ==
        LET Of(i) ==
              LET under == {k \in 1..(i - 1) : lookup.kind = 106 \/ ~FontIsMark(items[k].code)}
                  k == CHOOSE one \in under : \A other \in under : other <= one
                  place == FontAnchored(face.font, lookup, items[k].glyph, items[i].glyph)
              IN IF ~IsOf(items, i, face) \/ ~FontIsMark(items[i].code) \/ under = {} THEN items[i] ELSE IF ~IsOf(items, k, face) \/ place = Absent THEN items[i]
                 ELSE [items[i] EXCEPT !.anchor = [back |-> i - k, x |-> place[1], y |-> place[2]]]
        IN [i \in DOMAIN items |-> Of(i)] \o <<>>
      Apply(items, face, lookup) ==
        IF lookup.kind \in {0, 2} THEN Apart(items, face, lookup) ELSE IF lookup.kind > 100 THEN Anchored(items, face, lookup) ELSE IF lookup.kind = 4 THEN FontJoined(face.font.bytes, lookup, face.face, items, 1, <<>>)
        ELSE [i \in DOMAIN items |-> IF items[i].face.face = face.face /\ IsMeant(items[i], lookup) THEN [items[i] EXCEPT !.glyph = FontInstead(face.font.bytes, lookup, @)] ELSE items[i]] \o <<>>
  IN WebFold(LAMBDA acc, face : WebFold(LAMBDA items, lookup : Apply(items, face, lookup), acc, face.lookups), given \o <<>>, faces)
\* A text's glyphs as they show from left to right. One that goes back from right to left has its marks after their letter still, from whose
\* left edge those without an anchor start.
FontShown(faces, units, isBack, around) ==
  LET items == FontShaped(faces, WebCodePoints(units), around)
      Step(acc, item) ==
        IF ~FontIsMark(item.code) \/ acc.last = <<>> THEN [out |-> acc.last \o acc.out, last |-> <<item>>]
        ELSE [acc EXCEPT !.last = Append(@, IF item.anchor = Absent THEN [item EXCEPT !.anchor = [back |-> Len(acc.last), x |-> 0, y |-> 0]] ELSE item)]
      done == WebFold(Step, [out |-> <<>>, last |-> <<>>], items)
  IN IF isBack THEN done.last \o done.out ELSE items

\* The features that a text has by default, and those that the values of font-variant stand for.
FontUsual == [tag \in {N("rvrn"), N("ccmp"), N("rlig"), N("calt"), N("clig"), N("liga"), N("rclt"), N("mark"), N("mkmk"), N("curs"), N("dist")} \cup FontForms |-> 1]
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
\* What the rules for a family's feature values hold.
FontFactsOf(facts, family) ==
  LET IsOwn(fact) == IF fact.k # "font-feature-values" THEN FALSE ELSE \E i \in DOMAIN FontFamilies(fact.family) : WebLower(FontFamilies(fact.family)[i].name) = WebLower(family)
  IN ConcatMap(SelectSeq(facts, IsOwn), LAMBDA fact : fact.values)
FontAlternates(cx, family, text) ==
  LET blocks == FontFactsOf(cx.facts, family)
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
\* OpenType's name for a language, or nothing for one whose letters are drawn as usual.
FontTongueOf(language) ==
  LET words == WebSplitOn(WebLower(language), 45) IN IF words = <<>> THEN <<>> ELSE IF words[1] \in DOMAIN FontTongues THEN FontTongues[words[1]] ELSE <<>>
\* The language that a face's features are of: the one that a style names, or that of the element (CSS Fonts 4 §6.13).
FontTongue(s, cx, target, face) ==
  LET Quoted(text) == LET ts == CssTokensOf(text) IN IF ts = <<>> THEN <<>> ELSE IF ts[1].t = "string" THEN SubSeq(ts[1].v \o N("    "), 1, 4) ELSE <<>>
      asked == Quoted(CssComputed(s, cx, target, N("font-language-override")))
      rule == IF face.isOwn THEN O(s, face.face).slots.rule ELSE Null
      told == IF rule = Null THEN Absent ELSE WebStyleFind(O(s, rule).slots.block, N("font-language-override"))
      own == IF told = Absent THEN <<>> ELSE Quoted(told.value)
  IN IF asked # <<>> THEN asked ELSE IF own # <<>> THEN own ELSE FontTongueOf(WebLanguage(s, target.node))
\* A face with the lookups that it has for some features.
FontFeatured(face, asks, tongue) ==
  IF face.font = Absent THEN face ELSE IF {N("GSUB"), N("GPOS"), N("kern")} \cap DOMAIN face.font.tables = {} THEN face ELSE [face EXCEPT !.lookups = FontLookups(face.font, asks, tongue)]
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
\* Where the outline of a glyph starts. The next glyph's start is its end.
FontOutlines(font) ==
  LET bytes == font.bytes
  IN IF N("CFF ") \in DOMAIN font.tables THEN LET compact == FontCompact(font) IN [kind |-> "index", at |-> compact.base + compact.top[17][1]]
     ELSE IF {N("glyf"), N("loca")} \subseteq DOMAIN font.tables THEN [kind |-> IF FontShort(bytes, font.tables[N("head")].at + 50) = 1 THEN "long" ELSE "short", at |-> font.tables[N("loca")].at]
     ELSE [kind |-> "none", at |-> 0]
FontOutlineAt(font, outlines, glyph) ==
  CASE outlines.kind = "index" -> FontIndexed(font.bytes, outlines.at, glyph) [] outlines.kind = "long" -> FontLong(font.bytes, outlines.at + 4 * glyph) + font.tables[N("glyf")].at
    [] outlines.kind = "short" -> 2 * FontShort(font.bytes, outlines.at + 2 * glyph) + font.tables[N("glyf")].at [] OTHER -> glyph
FontLooksLike(font, outlines, one, other) ==
  LET At(glyph) == FontOutlineAt(font, outlines, glyph)
      size == At(one + 1) - At(one)
  IN one = other \/ (outlines.kind # "none" /\ size > 0 /\ size = At(other + 1) - At(other) /\ SubSeq(font.bytes, At(one) + 1, At(one) + size) = SubSeq(font.bytes, At(other) + 1, At(other) + size))
\* What the glyphs of a text show, as letters that tell them apart: the first ASCII character whose own glyph looks the same, or else the text's own
\* character, or for another glyph than that has, one of a plane for private use. With each letter comes how wide it is.
FontPrivatePlane == 983040
FontSeen(font, items) ==
  LET Letter(item) ==
        LET own == item.face.font
            outlines == FontOutlines(own)
            alike == {code \in 33..126 : LET glyph == FontGlyph(own, code) IN glyph # 0 /\ FontLooksLike(own, outlines, glyph, item.glyph)}
        IN IF item.face.lookups = <<>> \/ item.glyph = 0 \/ item.code \in FontHidden \cup {32, 160} THEN item.code
           ELSE IF alike # {} THEN CHOOSE code \in alike : \A other \in alike : code <= other ELSE IF FontGlyph(own, item.code) = item.glyph THEN item.code ELSE FontPrivatePlane + item.glyph
      Wide(item) == LET own == CodePointsToUnits(<<item.code>>) IN IF font.up = "none" THEN FontGlyphWide(font.size, item) ELSE FontRunWidth(font, own, 1, Len(own) + 1)
  IN [letters |-> CodePointsToUnits([i \in DOMAIN items |-> Letter(items[i])] \o <<>>), advances |-> [i \in DOMAIN items |-> Wide(items[i]) + FontKerned(font.size, items[i])] \o <<>>]
