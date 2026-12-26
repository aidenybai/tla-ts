\* Font Metrics API. A text is measured as one line, and an element's by its computed styles.
MeasureNames == {N("font-style"), N("font-weight"), N("font-size"), N("font-family"), N("font-width"), N("font-variant-caps"), N("letter-spacing"), N("word-spacing"), N("direction"), N("text-align")}
WebSlots_Baseline == {"name", "value"}
WebSlots_Font == {"name", "glyphsRendered"}
WebSlots_FontMetrics ==
  {"width", "advances", "boundingBoxLeft", "boundingBoxRight", "height", "emHeightAscent", "emHeightDescent", "boundingBoxAscent", "boundingBoxDescent", "fontBoundingBoxAscent", "fontBoundingBoxDescent", "dominantBaseline",
   "baselines", "fonts"}
\* The pen that draws in some styles, each its text or Absent.
MeasurePen(s, styles) ==
  LET Or(name, default) == IF styles[name] = Absent THEN default ELSE styles[name]
      start == CanvasPenStart
      font == CanvasFontOf(s, Null, Or(N("font-style"), N("normal")) \o <<32>> \o Or(N("font-weight"), N("400")) \o <<32>> \o Or(N("font-size"), N("medium")) \o <<32>> \o Or(N("font-family"), N("sans-serif")))
      units == [CanvasUnits(s, Null).units EXCEPT ![N("em")] = <<font.size, N("px")>>]
      Length(name) == LET one == CssEachComputed(CssPartsOfText(name, Or(name, N("normal"))), units, Empty, FALSE)[1] IN IF one.t = "word" THEN start.letter ELSE [n |-> one.n, unit |-> N("px")]
      align == Or(N("text-align"), N("start"))
  IN [start EXCEPT !.font = font, !.stretch = Or(N("font-width"), N("normal")), !.caps = Or(N("font-variant-caps"), N("normal")), !.letter = Length(N("letter-spacing")), !.word = Length(N("word-spacing")),
                   !.direction = Or(N("direction"), N("ltr")), !.align = IF align \in {N("left"), N("right"), N("center"), N("end")} THEN align ELSE N("start")]
MeasureMake(s, list, fonts, fields) ==
  LET lines == TypedEach(s, list, LAMBDA t, one : WebAlloc(t, "Baseline", [name |-> Str(one.name), value |-> Num(one.value)]))
      used == TypedEach(lines.s, fonts, LAMBDA t, one : WebAlloc(t, "Font", [name |-> Str(one.name), glyphsRendered |-> IntV(one.count)]))
      advances == WebFrozenArray(used.s, fields.advances)
      baselines == WebFrozenArray(advances.s, lines.v)
      faces == WebFrozenArray(baselines.s, used.v)
      made == WebAlloc(faces.s, "FontMetrics", [advances |-> Val(advances), baselines |-> Val(baselines), fonts |-> Val(faces), dominantBaseline |-> lines.v[1]] @@ fields)
  IN Ok(made.s, made.v)
MeasureBaseline(name, value) == [name |-> name, value |-> value]
MeasureNothing(s) == MeasureMake(s, <<MeasureBaseline(N("alphabetic"), PosZero)>>, <<>>, [advances |-> <<>>] @@ [name \in {"width", "boundingBoxLeft", "boundingBoxRight", "height", "emHeightAscent", "emHeightDescent", "boundingBoxAscent", "boundingBoxDescent", "fontBoundingBoxAscent", "fontBoundingBoxDescent"} |-> Num(PosZero)])
MeasureText(s, text, styles) ==
  LET line == CanvasTextLine(s, Null, MeasurePen(s, styles), text)
      box == PathBox(CanvasTextPieces(line, OneNum))
      Side(i, sign) == Num(IF box = Absent THEN PosZero ELSE IF sign < 0 THEN NumSub(PosZero, box[i]) ELSE box[i])
      Count(acc, glyph) ==
        LET known == {i \in DOMAIN acc : acc[i].name = glyph.face} IN IF glyph.pieces = <<>> THEN acc ELSE IF known = {} THEN Append(acc, [name |-> glyph.face, count |-> 1]) ELSE [acc EXCEPT ![CHOOSE i \in known : TRUE].count = @ + 1]
      baselines == <<MeasureBaseline(N("alphabetic"), PosZero), MeasureBaseline(N("hanging"), NumSub(PosZero, line.hanging)), MeasureBaseline(N("ideographic"), NumSub(PosZero, line.low))>>
      fields == [width |-> Num(line.width), advances |-> [i \in DOMAIN line.glyphs |-> Num(line.glyphs[i].width)] \o <<>>, boundingBoxLeft |-> Side(1, -1), boundingBoxRight |-> Side(3, 1), boundingBoxAscent |-> Side(2, -1),
                 boundingBoxDescent |-> Side(4, 1), height |-> Num(NumSub(line.top, line.bottom)), emHeightAscent |-> Num(line.top), emHeightDescent |-> Num(line.bottom), fontBoundingBoxAscent |-> Num(line.ascent),
                 fontBoundingBoxDescent |-> Num(line.descent)]
  IN MeasureMake(line.s, baselines, WebFold(Count, <<>>, line.glyphs), fields)
Document_measureText(s, this, a) == MeasureText(s, a[1].value, [name \in MeasureNames |-> TypedHeld(s, a[2], name).v])
Document_measureElement(s, this, a) ==
  LET element == a[1]
      ready == CssReady(s, element)
      target == [node |-> element, pseudo |-> <<>>]
      text == IF WebIs(s, element, "HTMLElement") THEN Val(HTMLElement_get_innerText(ready.s, element)).value ELSE Val(Node_get_textContent(s, element)).value
  IN IF ~WebIsConnected(s, element) THEN MeasureNothing(s) ELSE IF ~CssHasStyle(s, target) THEN MeasureNothing(s) ELSE IF ~CssIsShown(ready.s, ready.cx, target) THEN MeasureNothing(ready.s)
     ELSE MeasureText(ready.s, text, [name \in MeasureNames |-> CssComputed(ready.s, ready.cx, target, name)])
