\* The outlines of a Compact Font Format table's glyphs (Adobe technical notes 5176 and 5177), as pieces of a path in the font's units with y up.

\* The operands of each operator in a dictionary, whose escaped operators count from 1200. A real number reads as 0.
FontDictionary(bytes, at, end, operands, known) ==
  LET byte == bytes[at + 1]
      Put(size, n) == FontDictionary(bytes, at + size, end, Append(operands, n), known)
      Name(size, operator) == FontDictionary(bytes, at + size, end, <<>>, (operator :> operands) @@ known)
      realEnd == CHOOSE i \in (at + 2)..end : bytes[i] % 16 = 15 /\ \A k \in (at + 2)..(i - 1) : bytes[k] % 16 # 15
  IN CASE at >= end -> known [] byte = 12 -> Name(2, 1200 + bytes[at + 2]) [] byte <= 21 -> Name(1, byte)
       [] byte = 28 -> Put(3, FontSigned(bytes, at + 1)) [] byte = 29 -> Put(5, FontLong(bytes, at + 1)) [] byte = 30 -> Put(realEnd - at, 0)
       [] byte <= 246 -> Put(1, byte - 139) [] byte <= 250 -> Put(2, (byte - 247) * 256 + bytes[at + 2] + 108) [] OTHER -> Put(2, 0 - (byte - 251) * 256 - bytes[at + 2] - 108)
\* A font's own dictionaries: where its glyphs and its shared subroutines are, and the dictionary of one glyph's private subroutines.
FontCompact(font) ==
  LET bytes == font.bytes
      base == font.tables[N("CFF ")].at
      After(index) == FontIndexed(bytes, index, FontShort(bytes, index))
      tops == After(base + bytes[base + 3])
  IN [base |-> base, shared |-> After(After(tops)), top |-> FontDictionary(bytes, FontIndexed(bytes, tops, 0), FontIndexed(bytes, tops, 1), <<>>, <<>>)]
FontPrivate(font, compact, glyph) ==
  LET bytes == font.bytes
      Table(operator) == compact.base + compact.top[operator][1]
      select == Table(1237)
      \* The dictionaries of a font with character ids are each for some ranges of glyphs.
      Range3(i) == select + 3 + 3 * (i - 1)
      part == IF bytes[select + 1] = 0 THEN bytes[select + 2 + glyph]
              ELSE bytes[Range3(CHOOSE i \in 1..FontShort(bytes, select + 1) : FontShort(bytes, Range3(i)) <= glyph /\ glyph < FontShort(bytes, Range3(i + 1))) + 3]
      dictionary == IF 1230 \notin DOMAIN compact.top THEN compact.top ELSE FontDictionary(bytes, FontIndexed(bytes, Table(1236), part), FontIndexed(bytes, Table(1236), part + 1), <<>>, <<>>)
      start == compact.base + dictionary[18][2]
      own == FontDictionary(bytes, start, start + dictionary[18][1], <<>>, <<>>)
  IN IF 18 \notin DOMAIN dictionary THEN Absent ELSE IF 19 \notin DOMAIN own THEN Absent ELSE start + own[19][1]
\* The lines and curves that an operator draws with the numbers before it, each as the steps from point to point.
FontMoves(operator, all) ==
  LET count == Len(all)
      Curve(from) == SubSeq(all, from, from + 5)
      Curves(from, times) == [i \in 1..times |-> Curve(from + 6 * (i - 1))] \o <<>>
      Lines(times) == [i \in 1..times |-> <<all[2 * i - 1], all[2 * i]>>] \o <<>>
      \* Lines or curves that run across and up in turn.
      InTurn(isAcross) == [i \in 1..count |-> IF (i % 2 = 1) = isAcross THEN <<all[i], PosZero>> ELSE <<PosZero, all[i]>>] \o <<>>
      Turning(isAcross) ==
        LET times == count \div 4
            One(i) ==
              LET k == 4 * (i - 1)
                  extra == IF i = times /\ count % 4 = 1 THEN all[count] ELSE PosZero
              IN IF (i % 2 = 1) = isAcross THEN <<all[k + 1], PosZero, all[k + 2], all[k + 3], extra, all[k + 4]>> ELSE <<PosZero, all[k + 1], all[k + 2], all[k + 3], all[k + 4], extra>>
        IN [i \in 1..times |-> One(i)] \o <<>>
      odd == count % 4
      Level(isAcross) ==
        LET One(i) ==
              LET k == odd + 4 * (i - 1)
                  lead == IF i = 1 /\ odd = 1 THEN all[1] ELSE PosZero
              IN IF isAcross THEN <<all[k + 1], lead, all[k + 2], all[k + 3], all[k + 4], PosZero>> ELSE <<lead, all[k + 1], all[k + 2], all[k + 3], PosZero, all[k + 4]>>
        IN [i \in 1..(count \div 4) |-> One(i)] \o <<>>
      Sum(places) == WebFold(LAMBDA acc, i : NumAdd(acc, all[i]), PosZero, places)
      wide == Sum(<<1, 3, 5, 7, 9>>)
      high == Sum(<<2, 4, 6, 8, 10>>)
  IN CASE operator = 5 -> Lines(count \div 2)
       [] operator = 6 -> InTurn(TRUE)
       [] operator = 7 -> InTurn(FALSE)
       [] operator = 8 -> Curves(1, count \div 6)
       [] operator = 24 -> Append(Curves(1, (count - 2) \div 6), <<all[count - 1], all[count]>>)
       [] operator = 25 -> Append(Lines((count - 6) \div 2), Curve(count - 5))
       [] operator = 26 -> Level(FALSE)
       [] operator = 27 -> Level(TRUE)
       [] operator = 30 -> Turning(FALSE)
       [] operator = 31 -> Turning(TRUE)
       [] operator = 1234 -> <<<<all[1], PosZero, all[2], all[3], all[4], PosZero>>, <<all[5], PosZero, all[6], NumNeg(all[3]), all[7], PosZero>>>>
       [] operator = 1235 -> Curves(1, 2)
       [] operator = 1236 -> <<<<all[1], all[2], all[3], all[4], all[5], PosZero>>, <<all[6], PosZero, all[7], all[8], all[9], NumNeg(Sum(<<2, 4, 8>>))>>>>
       [] operator = 1237 -> <<Curve(1), SubSeq(all, 7, 10) \o (IF NumLess(NumAbs(high), NumAbs(wide)) THEN <<all[11], NumNeg(high)>> ELSE <<NumNeg(wide), all[11]>>)>>
       [] OTHER -> <<>>
FontMoved(drawn, steps) ==
  LET one == PathAdd(drawn.p, <<steps[1], steps[2]>>)
      other == PathAdd(one, <<steps[3], steps[4]>>)
      to == PathAdd(other, <<steps[5], steps[6]>>)
  IN IF Len(steps) = 2 THEN [drawn EXCEPT !.p = one, !.pieces = CanvasLine(@, one)] ELSE [drawn EXCEPT !.p = to, !.pieces = CanvasPiece(CanvasBegun(@, drawn.p), "curve", <<one, other, to>>)]
\* One number or operator of a glyph's program. Its frames are the program and the subroutines that it's in, each as its place and its end.
FontScriptStep(bytes, shared, own, state) ==
  LET deep == Len(state.frames)
      at == state.frames[deep][1]
      byte == bytes[at + 1]
      all == state.stack
      count == Len(all)
      To(size) == [state EXCEPT !.frames[deep][1] = at + size]
      Put(size, n) == [To(size) EXCEPT !.stack = Append(@, n)]
      Bare(size) == [To(size) EXCEPT !.stack = <<>>]
      Move(across, up) == LET p == PathAdd(state.p, <<across, up>>) IN [Bare(1) EXCEPT !.p = p, !.pieces = CanvasMove(CanvasClose(@), p)]
      Draw(size, operator) == WebFold(FontMoved, Bare(size), FontMoves(operator, all))
      hints == state.hints + count \div 2
      Enter(index) ==
        LET size == FontShort(bytes, index)
            i == NumToInt(all[count]) + (IF size < 1240 THEN 107 ELSE IF size < 33900 THEN 1131 ELSE 32768)
        IN [To(1) EXCEPT !.stack = SubSeq(@, 1, count - 1), !.frames = Append(@, <<FontIndexed(bytes, index, i), FontIndexed(bytes, index, i + 1)>>)]
      Out == IF deep = 1 THEN [state EXCEPT !.isDone = TRUE] ELSE [state EXCEPT !.frames = SubSeq(@, 1, deep - 1)]
  IN CASE state.isDone -> state
       [] at >= state.frames[deep][2] \/ byte = 11 -> Out
       [] byte = 14 -> [state EXCEPT !.isDone = TRUE]
       [] byte = 28 -> Put(3, NumFromInt(FontSigned(bytes, at + 1)))
       [] byte = 255 -> Put(5, NumDiv(NumFromInt(FontSigned(bytes, at + 1) * 65536 + FontShort(bytes, at + 3)), NumFromInt(65536)))
       [] byte >= 251 -> Put(2, NumFromInt(0 - (byte - 251) * 256 - bytes[at + 2] - 108))
       [] byte >= 247 -> Put(2, NumFromInt((byte - 247) * 256 + bytes[at + 2] + 108))
       [] byte >= 32 -> Put(1, NumFromInt(byte - 139))
       [] byte \in {1, 3, 18, 23} -> [Bare(1) EXCEPT !.hints = hints]
       [] byte \in {19, 20} -> [Bare(1 + (hints + 7) \div 8) EXCEPT !.hints = hints]
       [] byte = 21 -> Move(all[count - 1], all[count])
       [] byte = 22 -> Move(all[count], PosZero)
       [] byte = 4 -> Move(PosZero, all[count])
       [] byte = 10 -> Enter(own)
       [] byte = 29 -> Enter(shared)
       [] byte = 12 -> Draw(2, 1200 + bytes[at + 2])
       [] OTHER -> Draw(1, byte)
FontScriptRun(bytes, shared, own, state) ==
  LET next == WebFold(LAMBDA acc, i : FontScriptStep(bytes, shared, own, acc), state, [i \in 1..256 |-> i] \o <<>>)
  IN IF next.isDone THEN next ELSE FontScriptRun(bytes, shared, own, next)
FontScript(font, glyph) ==
  LET compact == FontCompact(font)
      glyphs == compact.base + compact.top[17][1]
      start == [frames |-> <<<<FontIndexed(font.bytes, glyphs, glyph), FontIndexed(font.bytes, glyphs, glyph + 1)>>>>, stack |-> <<>>, hints |-> 0, p |-> <<PosZero, PosZero>>, pieces |-> <<>>, isDone |-> FALSE]
  IN CanvasClose(FontScriptRun(font.bytes, compact.shared, FontPrivate(font, compact, glyph), start).pieces)
\* The point of a glyph that a vertical line starts at, halfway across it and as high as the font tells, which is its ascent for one that
\* doesn't (https://learn.microsoft.com/en-us/typography/opentype/spec/vorg).
FontOrigin(font, glyph) ==
  LET bytes == font.bytes
      own == {i \in 0..(FontShort(bytes, font.tables[N("VORG")].at + 6) - 1) : FontShort(bytes, font.tables[N("VORG")].at + 8 + 4 * i) = glyph}
      depths == FontShort(bytes, font.tables[N("vhea")].at + 34)
      bearing == IF glyph < depths THEN 4 * glyph + 2 ELSE 4 * depths + 2 * (glyph - depths)
      high == IF N("VORG") \in DOMAIN font.tables THEN FontSigned(bytes, font.tables[N("VORG")].at + (IF own = {} THEN 4 ELSE 10 + 4 * (CHOOSE i \in own : TRUE)))
              ELSE IF {N("vhea"), N("vmtx"), N("glyf")} \subseteq DOMAIN font.tables THEN FontSigned(bytes, font.tables[N("vmtx")].at + bearing) + FontSigned(bytes, FontOutlineAt(font, FontOutlines(font), glyph) + 8)
              ELSE FontSigned(bytes, font.tables[N("hhea")].at + 4)
  IN <<NumDiv(NumFromInt(FontWidth(font, glyph)), NumFromInt(2)), NumFromInt(high)>>
\* The outline of each glyph of a text, for the painter: how large a unit of the font is in pixels, and the contours, each as its first point and
\* its curves. A letter that the host makes bold is smeared across the line. One that it slants has no outline here. One that stands upright in a vertical line has the point of it that the line starts at.
\* A space shows only where its font draws something for it.
FontIsBlank(faces, code) == LET font == FontFaceFor(faces, code).font IN code \in {32, 160} /\ (IF font = Absent THEN TRUE ELSE GlyphPieces(font, FontGlyph(font, code), 0) = <<>>)
FontIsOutlined(faces, codes, look) ==
  /\ FetchFind(look, N("italic"), 1) = 0
  /\ \E code \in Range(codes) : code \notin FontHidden /\ ~FontIsBlank(faces, code)
  /\ \A code \in {one.code : one \in Range(FontClusters(faces, codes))} : code \in FontHidden \cup {32, 160} \/ LET font == FontFaceFor(faces, code).font IN IF font = Absent THEN FALSE ELSE FontOutlines(font).kind # "none"
FontContours(items, size, scale, look, up) ==
  LET Told(p) == <<CssNumberText(p[1]), CssNumberText(p[2])>>
      Step(acc, piece) ==
        CASE piece.kind = "move" -> Append(acc, Told(piece.points[1]))
          [] piece.kind = "curve" -> [acc EXCEPT ![Len(acc)] = @ \o Told(piece.points[1]) \o Told(piece.points[2]) \o Told(piece.points[3])]
          [] OTHER -> [acc EXCEPT ![Len(acc)] = @ \o Told(piece.from) \o Told(piece.points[1]) \o Told(piece.points[1])]
      One(item) ==
        LET own == NumDiv(NumMul(size, item.face.scale), NumFromInt(item.face.font.units))
            isStanding == FontRises(up, item.code)
            glyph == IF isStanding THEN FontSwapped(item.face.font, N("vert"), item.glyph) ELSE item.glyph
            loops == WebFold(Step, <<>>, GlyphPieces(item.face.font, glyph, 0))
        IN IF item.code \in FontHidden \/ FontIsBlank(<<item.face>>, item.code) THEN N("null")
           ELSE SketchObject(<<<<N("scale"), SketchNumbers(<<NumMul(own, scale[1]), NumMul(own, scale[2])>>)>>, <<N("contours"), SketchList([i \in DOMAIN loops |-> <<91>> \o JoinUnits(loops[i], <<44>>) \o <<93>>] \o <<>>)>>>>
                 \o (IF 43 \notin Range(look) THEN <<>> ELSE <<<<N("smear"), CssNumberText(NumMul(NumDiv(size, NumFromInt(24)), scale[1]))>>>>)
                 \o (IF ~isStanding THEN <<>> ELSE <<<<N("origin"), SketchNumbers(FontOrigin(item.face.font, glyph))>>>>)
                 \o (IF item.anchor = Absent THEN <<>> ELSE <<<<N("anchor"), SketchNumbers(<<NumFromInt(item.anchor.back), NumFromInt(item.anchor.x), NumFromInt(item.anchor.y)>>)>>>>))
  IN SketchList([i \in DOMAIN items |-> One(items[i])] \o <<>>)
