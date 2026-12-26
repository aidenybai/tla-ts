\* Display features, which divide the viewport of a top page into segments (CSS Viewport 1 and CSS Environment Variables 1). The host's display has
\* none, but a driver can set some. A crease is [isTall, at, length], where a tall one parts the segments to its left from those to its right.
\* The ends of the segments along an axis of a size.
CreaseSpans(creases, isTall, size) ==
  LET own == SelectSeq(creases, LAMBDA one : one.isTall = isTall)
      Put(acc, one) == SelectSeq(acc, LAMBDA other : ~NumLess(one.at, other.at)) \o <<one>> \o SelectSeq(acc, LAMBDA other : NumLess(one.at, other.at))
      sorted == WebFold(Put, <<>>, own)
      Start(i) == IF i = 1 THEN PosZero ELSE NumAdd(sorted[i - 1].at, sorted[i - 1].length)
  IN [i \in 1..(Len(own) + 1) |-> <<Start(i), IF i > Len(own) THEN size ELSE sorted[i].at>>] \o <<>>
CreasesOf(s, doc) == IF WebIsActive(s, doc) THEN WebPageAt(s, WebPageOf(s, doc)).creases ELSE <<>>
CreaseText(one) == (IF one.isTall THEN N("vertical ") ELSE N("horizontal ")) \o NumToString(one.at) \o <<32>> \o NumToString(one.length)
\* The words that a view has for the features of a document.
CreaseWords(s, doc) ==
  LET creases == CreasesOf(s, doc)
      Count(isTall) == NumToString(NumFromInt(Len(CreaseSpans(creases, isTall, PosZero))))
  IN IF creases = <<>> THEN <<>>
     ELSE <<N("horizontal-viewport-segments:") \o Count(TRUE), N("vertical-viewport-segments:") \o Count(FALSE), N("creases:") \o JoinUnits([i \in DOMAIN creases |-> CreaseText(creases[i])], <<44>>)>>
CreaseCount(view, name) ==
  LET told == {i \in 3..Len(view) : FetchStarts(view[i], name \o <<58>>)} IN IF told = {} THEN OneNum ELSE StrToNum(WebFrom(view[CHOOSE i \in told : TRUE], Len(name) + 2))
\* An environment variable of a segment, whose name comes before its column and its row, or Absent.
CreaseEnv(s, doc, lead) ==
  LET creases == CreasesOf(s, doc)
      size == CssViewSize(s, doc)
      name == lead[1].v
      At(i) == IF lead[i].t # "number" THEN -1 ELSE LET n == WebParseInteger(lead[i].raw) IN IF n = Absent THEN -1 ELSE IF n.k = "int" THEN n.i ELSE -1
      columns == CreaseSpans(creases, TRUE, size[1])
      rows == CreaseSpans(creases, FALSE, size[2])
      column == columns[At(2) + 1]
      row == rows[At(3) + 1]
  IN IF Len(lead) # 3 \/ creases = <<>> THEN Absent
     ELSE IF At(2) \notin 0..(Len(columns) - 1) \/ At(3) \notin 0..(Len(rows) - 1) THEN Absent
     ELSE CASE name = N("viewport-segment-width") -> NumSub(column[2], column[1]) [] name = N("viewport-segment-height") -> NumSub(row[2], row[1])
            [] name = N("viewport-segment-left") -> column[1] [] name = N("viewport-segment-right") -> column[2]
            [] name = N("viewport-segment-top") -> row[1] [] name = N("viewport-segment-bottom") -> row[2] [] OTHER -> Absent
\* Sets the features of a page from a driver's text, which has the orientation, the offset and the length of each.
CreaseSet(s, id, text) ==
  LET top == WebTopPage(s, id)
      size == CssViewSize(s, WebPageAt(s, top).document)
      words == [i \in DOMAIN WebSplitOn(text, 44) |-> WebSplitOn(WebSplitOn(text, 44)[i], 32)] \o <<>>
      Read(word) == [isTall |-> word[1] = N("vertical"), at |-> StrToNum(word[2]), length |-> StrToNum(word[3])]
      IsLength(n) == IF NumIsNaN(n) THEN FALSE ELSE ~NumLess(n, PosZero) /\ NumLess(n, PosInf)
      IsWell(word) ==
        /\ word[1] \in {N("vertical"), N("horizontal")} /\ IsLength(StrToNum(word[2])) /\ IsLength(StrToNum(word[3]))
        /\ ~NumLess(size[IF word[1] = N("vertical") THEN 1 ELSE 2], NumAdd(StrToNum(word[2]), StrToNum(word[3])))
      creases == IF text = <<>> THEN <<>> ELSE [i \in DOMAIN words |-> Read(words[i])] \o <<>>
  IN IF text # <<>> /\ \E i \in DOMAIN words : ~IsWell(words[i]) THEN ThrowTypeError(s) ELSE Ok(WebFrameLater(SetWebPageAt(s, top, [creases |-> creases])), Undefined)
Window_get_viewport(s, this) == WebSame(s, WebPage(s).document, "viewport", "Viewport", [realm |-> s.realmId])
Viewport_get_segments(s, this) ==
  LET id == WebHomeOf(s, this)
      page == WebPageAt(s, id)
      size == CssViewSize(s, page.document)
      columns == CreaseSpans(page.creases, TRUE, size[1])
      rows == CreaseSpans(page.creases, FALSE, size[2])
      boxes == ConcatMap(rows, LAMBDA row : [i \in DOMAIN columns |-> <<columns[i][1], row[1], columns[i][2], row[2]>>] \o <<>>)
      made == WebFold(LAMBDA acc, box : LET rect == ViewRect(acc.s, box) IN [s |-> rect.s, list |-> Append(acc.list, rect.v)], [s |-> s, list |-> <<>>], boxes)
  IN IF ~DeviceIsLive(s, id) \/ page.container # Null THEN Ok(s, Null) ELSE WebFrozenArray(made.s, made.list)
