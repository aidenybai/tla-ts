\* The Web Open Font Format 2, https://www.w3.org/TR/WOFF2/.

\* A UIntBase128 number, as [v, at], or Absent for one that isn't allowed.
FontBase128(bytes, at) ==
  LET rest == Len(bytes) - at
      last == {i \in 1..LayoutMin(5, rest) : bytes[at + i] < 128 /\ \A k \in 1..(i - 1) : bytes[at + k] > 127}
      size == CHOOSE i \in last : TRUE
  IN IF last = {} THEN Absent ELSE IF bytes[at + 1] = 128 \/ (size = 5 /\ bytes[at + 1] > 135) THEN Absent
     ELSE [v |-> WebFold(LAMBDA acc, i : acc * 128 + (bytes[at + i] % 128), 0, [i \in 1..size |-> i] \o <<>>), at |-> at + size]
\* A 255UInt16 number, as [v, at].
Font255(bytes, at) ==
  LET byte == bytes[at + 1]
  IN CASE byte = 253 -> [v |-> FontShort(bytes, at + 1), at |-> at + 3] [] byte = 254 -> [v |-> 506 + bytes[at + 2], at |-> at + 2] [] byte = 255 -> [v |-> 253 + bytes[at + 2], at |-> at + 2] [] OTHER -> [v |-> byte, at |-> at + 1]
FontBytes(n) == LET whole == IF n < 0 THEN n + 65536 ELSE n IN <<whole \div 256, whole % 256>>
\* The step to a point from the one before it, as [x, y, size], where size is how many bytes tell it (§5.2).
FontHop(bytes, at, flag) ==
  LET kind == flag % 128
      Byte(i) == bytes[at + i]
      Across(n) == IF kind % 2 = 1 THEN n ELSE 0 - n
      Up(n) == IF (kind \div 2) % 2 = 1 THEN n ELSE 0 - n
      short == kind - 20
      long == kind - 84
  IN CASE kind < 10 -> [x |-> 0, y |-> Across((kind \div 2) * 256 + Byte(1)), size |-> 1]
       [] kind < 20 -> [x |-> Across(((kind - 10) \div 2) * 256 + Byte(1)), y |-> 0, size |-> 1]
       [] kind < 84 -> [x |-> Across(1 + (short \div 16) * 16 + Byte(1) \div 16), y |-> Up(1 + ((short \div 4) % 4) * 16 + (Byte(1) % 16)), size |-> 1]
       [] kind < 120 -> [x |-> Across(1 + (long \div 12) * 256 + Byte(1)), y |-> Up(1 + ((long % 12) \div 4) * 256 + Byte(2)), size |-> 2]
       [] kind < 124 -> [x |-> Across(Byte(1) * 16 + Byte(2) \div 16), y |-> Up((Byte(2) % 16) * 256 + Byte(3)), size |-> 3]
       [] OTHER -> [x |-> Across(Byte(1) * 256 + Byte(2)), y |-> Up(Byte(3) * 256 + Byte(4)), size |-> 4]
\* Where the parts of a composite glyph end, and whether instructions follow them.
FontPartsEnd(bytes, at, isTold) ==
  LET flags == FontShort(bytes, at)
      IsOn(bit) == (flags \div bit) % 2 = 1
      next == at + (IF IsOn(1) THEN 8 ELSE 6) + (IF IsOn(8) THEN 2 ELSE IF IsOn(64) THEN 4 ELSE IF IsOn(128) THEN 8 ELSE 0)
  IN IF IsOn(32) THEN FontPartsEnd(bytes, next, isTold \/ IsOn(256)) ELSE [at |-> next, isTold |-> isTold \/ IsOn(256)]
\* The glyphs of a transformed table as they were, each in bytes, without instructions (§5.1), or Absent. Nothing here reads a glyph's box, which
\* is left empty.
FontGlyphsOf(bytes, table) ==
  LET count == FontShort(bytes, table + 4)
      Starts(i) == WebFold(LAMBDA acc, k : acc + FontLong(bytes, table + 4 + 4 * k), table + 36, [k \in 1..i |-> k] \o <<>>)
      boxes == Starts(5)
      empty == Repeat(0, 8)
      HasBox(i) == (bytes[boxes + (i - 1) \div 8 + 1] \div 2 ^ (7 - ((i - 1) % 8))) % 2 = 1
      Simple(acc, contours) ==
        LET Contour(list, k) == LET told == Font255(bytes, list.at) IN [at |-> told.at, end |-> list.end + told.v, bytes |-> list.bytes \o FontBytes(list.end + told.v - 1)]
            ends == WebFold(Contour, [at |-> acc.points, end |-> 0, bytes |-> <<>>], [k \in 1..contours |-> k] \o <<>>)
            Point(list, k) ==
              LET flag == bytes[acc.flags + k]
                  hop == FontHop(bytes, list.at, flag)
              IN [at |-> list.at + hop.size, flags |-> Append(list.flags, IF flag < 128 THEN 1 ELSE 0), across |-> list.across \o FontBytes(hop.x), up |-> list.up \o FontBytes(hop.y)]
            points == WebFold(Point, [at |-> acc.glyph, flags |-> <<>>, across |-> <<>>, up |-> <<>>], [k \in 1..ends.end |-> k] \o <<>>)
        IN [acc EXCEPT !.points = ends.at, !.flags = @ + ends.end, !.glyph = LET hints == Font255(bytes, points.at) IN hints.at,
              !.list = Append(@, FontBytes(contours) \o empty \o ends.bytes \o <<0, 0>> \o points.flags \o points.across \o points.up)]
      Step(acc, i) ==
        LET contours == FontSigned(bytes, table + 36 + 2 * (i - 1))
            parts == FontPartsEnd(bytes, acc.composite, FALSE)
        IN IF acc = Absent THEN Absent
           ELSE IF contours = 0 THEN IF HasBox(i) THEN Absent ELSE [acc EXCEPT !.list = Append(@, <<>>)]
           ELSE IF contours > 0 THEN Simple(acc, contours)
           ELSE IF ~HasBox(i) THEN Absent
           ELSE [acc EXCEPT !.composite = parts.at, !.glyph = IF parts.isTold THEN LET hints == Font255(bytes, @) IN hints.at ELSE @, !.list = Append(@, FontBytes(contours) \o empty \o SubSeq(bytes, acc.composite + 1, parts.at))]
      start == [points |-> Starts(1), flags |-> Starts(2), glyph |-> Starts(3), composite |-> Starts(4), list |-> <<>>]
      done == WebFold(Step, start, [i \in 1..count |-> i] \o <<>>)
  IN IF done = Absent THEN Absent ELSE done.list
\* A file's bytes with the tables that were transformed as they were, or Absent. Its glyphs are told by long places, which its head must say.
FontRestored(bytes, tables, packed) ==
  LET table == packed[N("glyf")]
      list == FontGlyphsOf(bytes, table.at)
      ends == WebFold(LAMBDA acc, one : Append(acc, acc[Len(acc)] + Len(one)), <<0>>, list)
      place == ConcatMap(ends, LAMBDA end : <<0>> \o <<end \div 65536>> \o FontBytes(end % 65536))
      glyphs == FoldLeftSeq(list)
      head == tables[N("head")].at + 50
      width == packed[N("hmtx")].at
      count == FontShort(bytes, tables[N("hhea")].at + 34)
      widths == ConcatMap([i \in 1..count |-> i] \o <<>>, LAMBDA i : SubSeq(bytes, width + 2 * i, width + 2 * i + 1) \o <<0, 0>>)
      hasGlyphs == N("glyf") \in DOMAIN packed
      hasWidths == N("hmtx") \in DOMAIN packed
      whole == IF ~hasGlyphs THEN bytes ELSE [bytes EXCEPT ![head + 1] = 0, ![head + 2] = 1] \o glyphs \o place
      isBad == \/ hasGlyphs # (N("loca") \in DOMAIN packed)
               \/ (hasGlyphs /\ (packed[N("loca")].size # 0 \/ packed[N("loca")].told # (FontShort(bytes, table.at + 4) + 1) * (IF FontShort(bytes, table.at + 6) = 0 THEN 2 ELSE 4)))
               \/ (hasWidths /\ (~hasGlyphs \/ bytes[width + 1] \notin 1..3))
  IN IF isBad THEN Absent ELSE IF ~hasGlyphs THEN [bytes |-> bytes, tables |-> tables] ELSE IF list = Absent THEN Absent
     ELSE LET known == (N("glyf") :> [at |-> Len(bytes), size |-> Len(glyphs)]) @@ (N("loca") :> [at |-> Len(bytes) + Len(glyphs), size |-> Len(place)]) @@ tables
          IN IF hasWidths THEN [bytes |-> whole \o widths, tables |-> (N("hmtx") :> [at |-> Len(whole), size |-> Len(widths)]) @@ known] ELSE [bytes |-> whole, tables |-> known]
\* The fonts of a collection, each as the places of its tables in the directory (§4.2), as [at, fonts].
FontCollected(bytes, start) ==
  LET count == Font255(bytes, start + 4)
      Listed(acc, k) == LET told == Font255(bytes, acc.at) IN [at |-> told.at, list |-> Append(acc.list, told.v + 1)]
      One(acc, i) ==
        LET size == Font255(bytes, acc.at)
            read == WebFold(Listed, [at |-> size.at + 4, list |-> <<>>], [k \in 1..size.v |-> k] \o <<>>)
        IN [at |-> read.at, fonts |-> Append(acc.fonts, read.list)]
  IN WebFold(One, [at |-> count.at, fonts |-> <<>>], [i \in 1..count.v |-> i] \o <<>>)
\* A file's own font, or the first one of its collection, whose blocks each start where the one before it ends (§6, §7).
FontWoff2(bytes) ==
  LET count == FontShort(bytes, 12)
      Step(acc, i) ==
        LET flags == bytes[acc.at + 1]
            isNamed == flags % 64 = 63
            tag == IF isNamed THEN FontTag(bytes, acc.at + 1) ELSE FontKnownTags[(flags % 64) + 1]
            version == flags \div 64
            size == FontBase128(bytes, acc.at + (IF isNamed THEN 5 ELSE 1))
            isDrawn == tag \in {N("glyf"), N("loca")}
            isChanged == IF isDrawn THEN version # 3 ELSE version # 0
            kept == IF isChanged THEN FontBase128(bytes, size.at) ELSE size
        IN IF acc = Absent THEN Absent ELSE IF acc.at >= Len(bytes) THEN Absent ELSE IF size = Absent THEN Absent ELSE IF kept = Absent THEN Absent
           ELSE IF isChanged /\ version # (IF tag = N("hmtx") THEN 1 ELSE 0) THEN Absent
           ELSE [at |-> kept.at, from |-> acc.from + kept.v, list |-> Append(acc.list, [tag |-> tag, isChanged |-> isChanged, at |-> acc.from, size |-> kept.v, told |-> size.v])]
      listed == WebFold(Step, [at |-> 48, from |-> 0, list |-> <<>>], [i \in 1..count |-> i] \o <<>>)
      entries == listed.list
      collected == IF FontTag(bytes, 4) = N("ttcf") THEN FontCollected(bytes, listed.at) ELSE [at |-> listed.at, fonts |-> <<[i \in 1..count |-> i] \o <<>>>>]
      \* A collection has each table of places right after that of its glyphs (§5.5).
      IsPaired(font) == \A i \in Range(font) : entries[i].tag # N("glyf") \/ (i + 1 \in Range(font) /\ (IF i < count THEN entries[i + 1].tag = N("loca") ELSE FALSE))
      Tables(isChanged) ==
        LET own == {i \in Range(collected.fonts[1]) : entries[i].isChanged = isChanged}
        IN [tag \in {entries[i].tag : i \in own} |-> entries[CHOOSE i \in own : entries[i].tag = tag]]
      end == collected.at + FontLong(bytes, 20)
      Padded(n) == ((n + 3) \div 4) * 4
      meta == <<FontLong(bytes, 28), FontLong(bytes, 32)>>
      private == <<FontLong(bytes, 40), FontLong(bytes, 44)>>
      afterMeta == IF meta[2] = 0 THEN end ELSE meta[1] + meta[2]
      last == IF private[2] = 0 THEN afterMeta ELSE private[1] + private[2]
      isWhole == /\ FontLong(bytes, 8) = Len(bytes) /\ count > 0
                 /\ (meta[2] = 0 \/ meta[1] = Padded(end)) /\ (private[2] = 0 \/ private[1] = Padded(afterMeta)) /\ Len(bytes) \in {last, Padded(last)}
      plain == FontUnpacked("brotli", SubSeq(bytes, collected.at + 1, end))
  IN IF Len(bytes) < 48 THEN Absent ELSE IF listed = Absent THEN Absent ELSE IF collected.fonts = <<>> \/ ~isWhole THEN Absent
     ELSE IF Len(collected.fonts) > 1 /\ ~\A i \in DOMAIN collected.fonts : IsPaired(collected.fonts[i]) THEN Absent
     ELSE IF plain = Absent THEN Absent ELSE IF Len(plain) # listed.from THEN Absent ELSE FontRestored(plain, Tables(FALSE), Tables(TRUE))
