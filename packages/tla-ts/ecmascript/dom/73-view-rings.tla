\* What the sketch of a page has around a box besides its own fill and border: outlines (CSS UI 4 §2) and box shadows (CSS Backgrounds 4 §3).
\* A box of the sketch at a place of its own. Fields has what's different from a clear box without a border.
SketchBare(got, node, common, own, fields) ==
  LET size == <<LayoutNum(own.w), LayoutNum(own.h)>>
      Placed(field) ==
        CASE field[1] \in DOMAIN fields -> <<field[1], fields[field[1]]>> [] field[1] = N("quad") -> <<field[1], SketchPlace(got, node, own)>> [] field[1] = N("size") -> <<field[1], SketchNumbers(size)>>
          [] field[1] = N("clips") -> <<field[1], SketchClips(got, SketchNear(got, LayoutUps(got.s, node), own.clip))>> [] OTHER -> field
      clear == <<<<N("kind"), N("\"box\"")>>, <<N("fill"), N("\"transparent\"")>>, <<N("area"), N("\"border-box\"")>>, <<N("ground"), N("null")>>, <<N("contours"), N("null")>>, <<N("hole"), N("null")>>, <<N("radii"), N("[0,0,0,0,0,0,0,0]")>>, <<N("borders"), N("[0,0,0,0]")>>, <<N("paddings"), N("[0,0,0,0]")>>,
                 <<N("styles"), N("[\"\",\"\",\"\",\"\"]")>>, <<N("colors"), N("[\"\",\"\",\"\",\"\"]")>>, <<N("backdrop"), N("null")>>, <<N("frame"), N("null")>>, <<N("content"), N("null")>>, <<N("rest"), N("\"\"")>>>>
      all == common \o clear
  IN SketchObject([i \in DOMAIN all |-> Placed(all[i])] \o <<>>)
SketchFour(text) == SketchList(<<text, text, text, text>>)
\* The rectangle of a fragment with each side moved out by some amounts.
SketchSpread(frag, outs) == [frag EXCEPT !.x = @ - outs[4], !.y = @ - outs[1], !.w = @ + outs[2] + outs[4], !.h = @ + outs[1] + outs[3]]
SketchOutline(got, frag, at, common, Value(_)) ==
  LET node == frag.node
      style == Value(N("outline-style"))
      color == Value(N("outline-color"))
      wide == LayoutOr(LayoutLength(N("left"), Value(N("outline-width")), 0), 0)
      offset == LayoutOr(LayoutLength(N("left"), Value(N("outline-offset")), 0), 0)
      \* An outline within its box is at least as large as its own width on each side.
      Out(size) == LayoutMax(offset + wide, 0 - ((size - 2 * wide) \div 2))
      outs == <<Out(frag.h), Out(frag.w), Out(frag.h), Out(frag.w)>>
      s == got.s
      own == SketchSpread(frag, outs)
      Outs(less) == [i \in 1..4 |-> LayoutNum(outs[i] - less)] \o <<>>
      contours == SketchLoops(SketchContours(got, node, RimEdge(frag), <<Outs(0), Outs(wide), Outs(wide)>>, <<LayoutNum(own.x), LayoutNum(own.y)>>))
      key == ViewStand(got, node) \o <<0, -1, LayoutLimit>> \o ViewPlace(s, got, node) \o <<at>>
      fields == (N("key") :> SketchNumbers([i \in DOMAIN key |-> NumFromInt(key[i])] \o <<>>)) @@ (N("borders") :> SketchFour(CssNumberText(LayoutNum(wide)))) @@ (N("contours") :> contours) @@ (N("radii") :> SketchRadii(got, node, RimEdge(frag), Outs(0)))
                @@ (N("styles") :> SketchFour(QuoteJSONString(IF style = N("auto") THEN N("solid") ELSE style))) @@ (N("colors") :> SketchFour(QuoteJSONString(IF color = N("auto") THEN N("currentcolor") ELSE color)))
      drawn == (N("key") :> fields[N("key")]) @@ (N("fill") :> QuoteJSONString(IF color = N("auto") THEN N("currentcolor") ELSE color))
  IN IF style = N("none") \/ wide = 0 THEN <<>> ELSE IF ShapedIs(got, frag) THEN ShapedOutline(got, frag, common, SketchMasks(got, frag), style, LayoutNum(wide), LayoutNum(offset), drawn) ELSE <<SketchBare(got, node, common, own, fields)>>
\* A box's shadows inside or outside of it, the last one first, since the first one is on top.
SketchShadows(got, frag, common, Value(_), isInner) ==
  LET node == frag.node
      list == CssCommas(CssTokensOf(Value(N("box-shadow"))))
      edge == RimEdge(frag)
      IsWord(part) == part.t = "ident" /\ WebLower(part.v) = N("inset")
      ins == IF isInner THEN frag.border ELSE <<0, 0, 0, 0>>
      base == SketchSpread(frag, [i \in 1..4 |-> 0 - ins[i]] \o <<>>)
      Of(i) ==
        LET parts == CssNoSpace(list[Len(list) + 1 - i])
            lengths == SelectSeq(parts, LAMBDA part : part.t \in {"dimension", "number"})
            ink == SelectSeq(parts, LAMBDA part : part.t \notin {"dimension", "number"} /\ ~IsWord(part))
            Length(k) == IF k > Len(lengths) THEN 0 ELSE LayoutOr(LayoutLength(N("left"), CssRawText(<<lengths[k]>>), 0), 0)
            spread == IF isInner THEN 0 - Length(4) ELSE Length(4)
            grown == SketchSpread(base, <<spread, spread, spread, spread>>)
            cast == [grown EXCEPT !.x = @ + Length(1), !.y = @ + Length(2)]
            moved == RimEdge([frag EXCEPT !.x = @ + Length(1), !.y = @ + Length(2)])
            outs == [k \in 1..4 |-> LayoutNum(spread - ins[k])] \o <<>>
            blur == Length(3)
            \* A blurred shadow within a box is what's around its cast, as far as the blur reaches.
            far == 2 * blur + LayoutMax(LayoutMax(Length(1), 0 - Length(1)), LayoutMax(Length(2), 0 - Length(2)))
            shown == IF ~isInner THEN cast ELSE IF blur = 0 THEN base ELSE SketchSpread(base, <<far, far, far, far>>)
            corner == <<LayoutNum(shown.x), LayoutNum(shown.y)>>
            within == [k \in 1..4 |-> LayoutNum(0 - ins[k])] \o <<>>
            contours == IF blur # 0 /\ isInner THEN Absent ELSE IF isInner THEN SketchContours(got, node, edge, <<within, within, within>>, corner) ELSE SketchContours(got, node, moved, <<outs, outs, outs>>, corner)
            \* What the shadow is cut by: the box where the shadow is outside of it, or else the shadow's own edge.
            hole == IF ~isInner THEN IF blur # 0 THEN N("null") ELSE SketchHole(got, node, edge, RimFlat, corner) ELSE IF cast.w <= 0 \/ cast.h <= 0 THEN N("null") ELSE SketchHole(got, node, moved, outs, corner)
            fields == (N("contours") :> SketchLoops(contours)) @@ (N("hole") :> hole) @@ (N("fill") :> QuoteJSONString(IF ink = <<>> THEN N("currentcolor") ELSE CssRawText(ink))) @@ (N("rest") :> QuoteJSONString(<<>>))
                      @@ (N("radii") :> IF isInner /\ blur # 0 THEN N("[0,0,0,0,0,0,0,0]") ELSE SketchRadii(got, node, edge, IF isInner THEN within ELSE outs))
            isShaped == ShapedIs(got, frag)
            place == <<i, IF isInner THEN 1 ELSE 0, frag.x, frag.y>>
            own == LET subpaths == PathSubpaths(RimContour(got, node, edge, IF isInner THEN within ELSE RimFlat)) IN
                   SketchList(<<InkArea(FALSE, ~isInner, [k \in DOMAIN subpaths |-> SketchLoop([m \in DOMAIN subpaths[k].points |-> SketchTurned(got, node, subpaths[k].points[m])] \o <<>>)] \o <<>>, <<>>)>>)
            hazy == SketchHazy(got, node, common, place, blur, SketchList(Append(SketchMasks(got, frag), own)))
            paint == (N("fill") :> fields[N("fill")]) @@ (N("rest") :> fields[N("rest")])
        IN IF (\E k \in DOMAIN parts : IsWord(parts[k])) # isInner THEN <<>>
           ELSE IF isShaped THEN ShapedShadow(got, frag, common, SketchMasks(got, frag), isInner, <<LayoutNum(Length(1)), LayoutNum(Length(2))>>, LayoutNum(Length(4)), blur, place, paint)
           ELSE IF shown.w <= 0 \/ shown.h <= 0 THEN <<>> ELSE <<SketchBare(got, node, hazy, shown, IF blur = 0 THEN fields ELSE (N("clips") :> N("[]")) @@ fields)>>
  IN IF Value(N("box-shadow")) = N("none") THEN <<>> ELSE ConcatMap([i \in DOMAIN list |-> i] \o <<>>, Of)

\* An image of a style as [text, request], where the text is for the painter and only a file that has arrived has a request.
SketchSource(got, tokens) ==
  LET parts == CssNoSpace(tokens)
      image == IF Len(parts) # 1 THEN Absent ELSE StandImage(parts[1])
      request == StandRequest(got, image)
  IN IF image = Absent THEN [text |-> CssRawText(tokens), request |-> Absent] ELSE IF image.k # "image" THEN [text |-> image.paint, request |-> Absent]
     ELSE IF request.data = Absent THEN [text |-> N("none"), request |-> Absent] ELSE [text |-> N("url(\"") \o SketchUrl(request) \o N("\")"), request |-> request]
SketchVector(got, element, source, size) == IF ~source.request.data.isVector THEN N("null") ELSE SketchDrawing(got.s, element, source.request, size)
\* The image that a box has in place of its borders (CSS Backgrounds 3 §5), as a box of its own that the outset has grown.
SketchFrame(got, frag, element, common, Value(_)) ==
  LET source == SketchSource(got, CssTokensOf(Value(N("border-image-source"))))
      words == WebSplit(Value(N("border-image-outset")), 1, 1, <<>>)
      Word(side) == words[CASE Len(words) = 1 -> 1 [] Len(words) = 4 -> side [] side = 3 -> IF Len(words) = 3 THEN 3 ELSE 1 [] side = 1 -> 1 [] OTHER -> 2]
      Out(side) == LET token == CssTokensOf(Word(side))[1] IN IF token.t = "number" THEN LayoutUnits(NumMul(StrToNum(token.raw), LayoutNum(frag.border[side]))) ELSE LayoutOr(LayoutLength(N("left"), Word(side), 0), 0)
      own == SketchSpread(frag, [side \in 1..4 |-> Out(side)] \o <<>>)
      room == <<LayoutNum(own.w), LayoutNum(own.h)>>
      request == source.request
      size == IF request = Absent THEN room ELSE CanvasSize(request, room)
      isNatural == IF request = Absent THEN FALSE ELSE request.data.width # Absent /\ request.data.height # Absent
      told == SketchObject(<<<<N("image"), QuoteJSONString(source.text)>>, <<N("drawing"), IF request = Absent THEN N("null") ELSE SketchVector(got, element, source, size)>>, <<N("size"), SketchNumbers(size)>>, <<N("isNatural"), SketchTruth(isNatural)>>,
                <<N("borders"), SketchNumbers([side \in 1..4 |-> LayoutNum(frag.border[side])] \o <<>>)>>, <<N("widths"), QuoteJSONString(Value(N("border-image-width")))>>, <<N("slices"), QuoteJSONString(Value(N("border-image-slice")))>>, <<N("repeats"), QuoteJSONString(Value(N("border-image-repeat")))>>>>)
  IN IF Value(N("border-image-source")) = N("none") THEN <<>> ELSE IF source.text = N("none") \/ own.w <= 0 \/ own.h <= 0 THEN <<>> ELSE <<SketchBare(got, frag.node, common, own, N("frame") :> told)>>
SketchIsLocal(got, frag, word) == word = N("local") /\ frag.k = "box" /\ ViewIsScroller(got, frag.node)
\* The area that places a background image fixed to the viewport or to what a box scrolls (CSS Backgrounds 3 §2.5), from the corner of the
\* border box, or Absent. A transform fixes it to the box (CSS Transforms 1 §2).
SketchMooring(got, frag, element, word, origin) ==
  LET root == WebDocumentElement(got.s, got.doc)
      \* What announces a transform is painted as if it had one (CSS Will Change 1 §2).
      IsTurned(up) == LayoutTarget(up) \in got.turners \/ (LayoutTarget(up) \in DOMAIN got.cx.known /\ LayoutWillChange(LayoutValues(got, up), {N("transform")}))
      isTurned == element # root /\ \E up \in Range(LayoutUps(got.s, frag.node)) : IsTurned(up)
      own == RimOuts(frag, origin)
      area == IF word = N("fixed") /\ ~isTurned THEN <<0 - frag.x, 0 - frag.y, got.view[1], got.view[2]>> ELSE IF SketchIsLocal(got, frag, word) THEN SketchScrolled(frag, origin)
              ELSE IF "past" \notin DOMAIN frag THEN Absent ELSE LET Inset(i) == LayoutUnits(NumNeg(own[i])) IN <<Inset(4), Inset(1), LayoutMax(frag.w - Inset(2) - Inset(4), 0), LayoutMax(frag.h - Inset(1) - Inset(3), 0)>>
      \* Where the row of a shaped border starts before the box.
      past == IF "past" \in DOMAIN frag THEN frag.past ELSE <<0, 0>>
  IN IF area = Absent THEN Absent ELSE <<area[1] + past[1], area[2] + past[2], area[3], area[4]>>
\* The area that a box scrolls, or that area without its padding or with its border, from the corner of the border box.
SketchScrolled(frag, origin) ==
  LET Inset(k) == CASE origin = N("content-box") -> frag.padding[k] [] origin = N("border-box") -> 0 - frag.border[k] [] OTHER -> 0 IN
  <<frag.border[4] + frag.range[1] - frag.scroll[1] + Inset(4), frag.border[1] + frag.range[2] - frag.scroll[2] + Inset(1),
    LayoutMax(frag.w - frag.border[2] - frag.border[4] + frag.range[3] - frag.range[1] - Inset(2) - Inset(4), 0),
    LayoutMax(frag.h - frag.border[1] - frag.border[3] + frag.range[4] - frag.range[2] - Inset(1) - Inset(3), 0)>>
\* The background's images as the sketch has them. An image that's an SVG file is drawn here, at the size that its tiles have (CSS Backgrounds 3 §2.9).
SketchBackdrop(got, frag, element, kind, Value(_)) ==
  LET layers == CssCommas(CssTokensOf(Value(kind \o N("image"))))
      Nth(name, i) == LET list == CssListItems(Value(name)) IN list[((i - 1) % Len(list)) + 1]
      moorings == [i \in DOMAIN layers |-> IF kind = N("mask-") THEN Absent ELSE SketchMooring(got, frag, element, Nth(N("background-attachment"), i), Nth(N("background-origin"), i))] \o <<>>
      Room(i) ==
        LET word == Nth(kind \o N("origin"), i)
            Side(k) == IF word = N("border-box") THEN 0 ELSE frag.border[k] + (IF word = N("content-box") THEN frag.padding[k] ELSE 0)
        IN IF moorings[i] # Absent THEN <<LayoutNum(moorings[i][3]), LayoutNum(moorings[i][4])>> ELSE <<LayoutNum(LayoutMax(frag.w - Side(2) - Side(4), 0)), LayoutNum(LayoutMax(frag.h - Side(1) - Side(3), 0))>>
      sources == [i \in DOMAIN layers |-> SketchSource(got, layers[i])] \o <<>>
      Drawing(i) ==
        IF sources[i].request = Absent \/ FetchFind(Nth(kind \o N("repeat"), i), N("round"), 1) # 0 THEN N("null")
        ELSE SketchVector(got, element, sources[i], SketchTile(sources[i].request, WebSplit(Nth(kind \o N("size"), i), 1, 1, <<>>), Room(i)))
  IN SketchObject(<<<<N("images"), QuoteJSONString(SvgJoin([i \in DOMAIN layers |-> sources[i].text] \o <<>>, <<44>>))>>, <<N("drawings"), SketchList([i \in DOMAIN layers |-> Drawing(i)] \o <<>>)>>, <<N("moorings"), SketchList([i \in DOMAIN layers |-> IF moorings[i] = Absent THEN N("null") ELSE SketchNumbers([k \in 1..4 |-> LayoutNum(moorings[i][k])] \o <<>>)] \o <<>>)>>, <<N("across"), QuoteJSONString(IF kind = N("mask-") THEN <<>> ELSE Value(N("background-position-x")))>>, <<N("down"), QuoteJSONString(IF kind = N("mask-") THEN <<>> ELSE Value(N("background-position-y")))>>,
       <<N("sizes"), QuoteJSONString(Value(kind \o N("size")))>>, <<N("repeats"), QuoteJSONString(Value(kind \o N("repeat")))>>, <<N("origins"), QuoteJSONString(Value(kind \o N("origin")))>>>>)
\* What masks an element with images, or nothing where a mask needs an SVG element, which SketchMaskUrl tells.
SketchVeil(got, node) ==
  LET own == RimFrags(got, node)
      frag == IF own[1].k = "box" THEN own[1] ELSE LayoutOwnEdges(LayoutValues(got, node), 0) @@ own[1]
      Told(name) == RimValue(got, node, name)
      Sides(edges) == SketchNumbers([i \in 1..4 |-> LayoutNum(edges[i])] \o <<>>)
      Text(name) == QuoteJSONString(Told(N("mask-") \o name))
  IN IF Told(N("mask-image")) = N("none") THEN <<>> ELSE IF InkMaskOf(got, node) # Null THEN <<InkMask(got, node, InkMaskOf(got, node))>> ELSE IF SketchMaskUrl(got, node) # <<>> THEN <<>>
     ELSE <<SketchObject(<<<<N("kind"), N("\"images\"")>>, <<N("quad"), SketchPlace(got, node, frag)>>, <<N("size"), SketchNumbers(<<LayoutNum(frag.w), LayoutNum(frag.h)>>)>>, <<N("borders"), Sides(frag.border)>>, <<N("paddings"), Sides(frag.padding)>>, <<N("position"), Text(N("position"))>>,
            <<N("clips"), Text(N("clip"))>>, <<N("modes"), Text(N("mode"))>>, <<N("composites"), Text(N("composite"))>>, <<N("backdrop"), SketchBackdrop(got, frag, LayoutElement(node), N("mask-"), Told)>>>>)>>
SketchMaskUrl(got, node) ==
  LET text == RimValue(got, node, N("mask-image"))
      own == RimFrags(got, node)
  IN IF text = N("none") \/ InkMaskOf(got, node) # Null THEN <<>> ELSE IF WebHasNone(text, {35}) /\ ~RimIsDrawn(got.s, node) /\ Len(own) = 1 THEN <<>> ELSE N("mask-image:") \o text \o <<59>>
\* Where the painter finds an image: at its address where that's a file of the server's, or else in the address itself.
SketchUrl(request) ==
  LET url == request.url
      isFile == Len(url) > 4 /\ (IF Len(url) > 4 THEN SubSeq(url, Len(url) - 3, Len(url)) = N(".png") ELSE FALSE)
  IN IF isFile \/ request.data = Absent THEN url ELSE IF Len(request.data.bytes) < 2 THEN url ELSE IF SubSeq(request.data.bytes, 1, 2) # <<137, 80>> THEN url
     ELSE N("data:image/png;base64,") \o EncodeBase64(request.data.bytes, 1, Base64Digits, FALSE)
\* The size of an image's tiles for the words of a background size, in an area.
SketchTile(request, words, room) ==
  LET ratio == request.data.ratio
      Side(k) == IF k > Len(words) THEN Absent ELSE IF words[k] = N("auto") THEN Absent ELSE LayoutNum(LayoutOr(LayoutLength(N("left"), words[k], LayoutUnits(room[k])), 0))
      wide == Side(1)
      high == Side(2)
  IN CASE words[1] = N("contain") -> SketchFitted(request, room, N("contain")) [] words[1] = N("cover") -> SketchFitted(request, room, N("cover"))
       [] wide # Absent /\ high # Absent -> <<wide, high>> [] wide = Absent /\ high = Absent -> CanvasSize(request, room)
       [] wide # Absent -> <<wide, IF ratio # Absent THEN NumDiv(wide, ratio) ELSE IF request.data.height # Absent THEN request.data.height ELSE room[2]>>
       [] OTHER -> <<IF ratio # Absent THEN NumMul(high, ratio) ELSE IF request.data.width # Absent THEN request.data.width ELSE room[1], high>>

\* The lines that decorate a text fragment (CSS Text Decoration 4 §2), as the ones below its letters and the ones on them. Thickness and place
\* come from the font of the box that has the decoration, and lines don't skip ink, which the draft leaves open.
SketchDecorating(got, node) ==
  LET s == got.s
      ups == LayoutUps(s, node)
      IsApart(up) ==
        LET v == LayoutValues(got, up)
            display == v[N("display")]
        IN display # N("contents") /\ (v[N("float")] # N("none") \/ v[N("position")] \in {N("absolute"), N("fixed")} \/ (Len(display) > 7 /\ (IF Len(display) > 7 THEN SubSeq(display, 1, 7) = N("inline-") ELSE FALSE)))
      Step(acc, up) ==
        IF acc.isShut THEN acc ELSE
        LET line == RimValue(got, up, N("text-decoration-line")) IN
        [isShut |-> IsApart(up), out |-> IF line = N("none") \/ LayoutValues(got, up)[N("display")] = N("contents") THEN acc.out ELSE Append(acc.out, [node |-> up, lines |-> Range(WebTokens(line))])]
  IN WebFold(Step, [isShut |-> FALSE, out |-> <<>>], ups).out
SketchLines(got, frag, common, tint) ==
  LET list == SketchDecorating(got, IF frag.node.type = "pseudo" THEN frag.node ELSE ViewTaker(got.s, frag))
      \* A line keeps to the baseline of the box that decorates, whatever the text under it does (CSS Text Decoration 4 §2.1).
      BaseOf(node) ==
        LET own == {i \in DOMAIN frag.rises : frag.rises[i].node = node}
        IN frag.y + frag.font.ascent + (IF frag.rises = <<>> THEN 0 ELSE IF own = {} THEN frag.rises[1].by ELSE frag.rises[CHOOSE i \in own : TRUE].by)
      Whole(units) == LayoutMax((units + 32) \div 64, 1) * 64
      Of(one, line) ==
        LET Told(name) == RimValue(got, one.node, name)
            base == BaseOf(one.node)
            font == LayoutFont(LayoutValues(got, one.node))
            width == Told(N("text-decoration-thickness"))
            shift == Told(N("text-underline-offset"))
            style == Told(N("text-decoration-style"))
            isUnder == FetchFind(Told(N("text-underline-position")), N("under"), 1) # 0
            thick == Whole(IF width \in {N("auto"), N("from-font")} THEN font.size \div 10 ELSE LayoutOr(LayoutLength(N("left"), width, font.size), 0))
            offset == IF shift # N("auto") THEN LayoutOr(LayoutLength(N("left"), shift, font.size), 0) ELSE IF isUnder THEN 0 ELSE Whole(thick \div 2)
            y == CASE line = N("underline") -> base + offset + (IF isUnder THEN font.descent ELSE 0) [] line = N("overline") -> base - font.ascent - thick [] OTHER -> base - font.ascent \div 3 - thick \div 2
            isKnown == ~ModeIsTall(frag.mode) /\ "isCombined" \notin DOMAIN frag /\ line \in {N("underline"), N("overline"), N("line-through")} /\ style # N("wavy") /\ Told(N("text-decoration-skip-ink")) # N("all")
            isBroken == style \in {N("dotted"), N("dashed")}
            ink == IF tint # Absent THEN tint ELSE QuoteJSONString(Told(N("text-decoration-color")))
            clear == N("\"\"")
            Bar(top) ==
              SketchBare(got, frag.node, common, [frag EXCEPT !.y = top, !.h = thick],
                (N("color") :> IF tint # Absent THEN tint ELSE QuoteJSONString(Told(N("color")))) @@ (IF ~isBroken THEN N("fill") :> ink ELSE (N("borders") :> SketchList(<<CssNumberText(LayoutNum(thick)), N("0"), N("0"), N("0")>>)) @@ (N("styles") :> SketchList(<<QuoteJSONString(style), clear, clear, clear>>)) @@ (N("colors") :> SketchList(<<ink, clear, clear, clear>>))))
            bars == IF style # N("double") THEN <<y>> ELSE CASE line = N("underline") -> <<y, y + 2 * thick>> [] line = N("overline") -> <<y, y - 2 * thick>> [] OTHER -> <<y - thick, y + thick>>
        IN IF ~isKnown THEN <<SketchBare(got, frag.node, common, frag, N("rest") :> QuoteJSONString(N("text-decoration-line:") \o line \o <<32>> \o style))>> ELSE [i \in DOMAIN bars |-> Bar(bars[i])] \o <<>>
      Each(line) == ConcatMap([i \in DOMAIN list |-> list[Len(list) + 1 - i]] \o <<>>, LAMBDA one : IF line \in one.lines THEN Of(one, line) ELSE <<>>)
  IN IF list = <<>> \/ frag.w <= 0 THEN <<<<>>, <<>>>> ELSE <<Each(N("underline")) \o Each(N("overline")) \o Each(N("spelling-error")) \o Each(N("grammar-error")), Each(N("line-through"))>>
\* The emphasis marks of a text, whose row they take over.
SketchDots(got, frag, row, letters, tint, Value(_)) ==
  LET isCombined == "isCombined" \in DOMAIN frag
      square == [frag EXCEPT !.x = @ + frag.line[1], !.y = @ + frag.line[2], !.w = frag.line[3], !.h = frag.line[4], !.mode = frag.across]
      Of(place) ==
        LET own == [frag EXCEPT !.x = place[1], !.y = place[2], !.w = place[3], !.h = place[4]]
            wide == BidiAdvances(frag.dot.font, frag.dot.units)
            Dotted(field) ==
              CASE field[1] = N("quad") -> <<field[1], SketchPlace(got, frag.node, own)>> [] field[1] = N("size") -> <<field[1], SketchSize(own)>>
                [] field[1] = N("isTall") /\ isCombined -> <<field[1], N("true")>>
                [] field[1] = N("color") -> <<field[1], tint>> [] field[1] = N("letters") -> <<field[1], QuoteJSONString(frag.dot.units)>>
                [] field[1] = N("advances") -> <<field[1], SketchNumbers([i \in DOMAIN wide |-> LayoutNum(wide[i])] \o <<>>)>> [] field[1] = N("font") -> <<field[1], QuoteJSONString(frag.dot.size \o <<32>> \o Value(N("font-weight")) \o <<32>> \o Value(N("font-style")))>> [] OTHER -> field
        IN SketchObject([i \in DOMAIN row |-> Dotted(row[i])] \o <<>>)
  IN IF "dot" \notin DOMAIN frag THEN <<>> ELSE IF frag.dot = Absent THEN <<>> ELSE LET places == IF isCombined THEN EmphasisPlaces(square, <<65532>>) ELSE EmphasisPlaces(frag, letters) IN [i \in DOMAIN places |-> Of(places[i])] \o <<>>
\* The shadows of a text and its lines, the last one first (CSS Text Decoration 3 §4). A blurred one covers what it can reach.
SketchTextShadows(got, frag, common, told, letters, Value(_)) ==
  LET list == CssCommas(CssTokensOf(Value(N("text-shadow"))))
      Of(i) ==
        LET parts == CssNoSpace(list[Len(list) + 1 - i])
            lengths == SelectSeq(parts, LAMBDA part : part.t \in {"dimension", "number"})
            word == CssRawText(SelectSeq(parts, LAMBDA part : part.t \notin {"dimension", "number"}))
            Length(k) == IF k > Len(lengths) THEN 0 ELSE LayoutOr(LayoutLength(N("left"), CssRawText(<<lengths[k]>>), 0), 0)
            blur == Length(3)
            tint == QuoteJSONString(IF word = <<>> \/ WebLower(word) = N("currentcolor") THEN Value(N("color")) ELSE word)
            cast == [frag EXCEPT !.x = @ + Length(1), !.y = @ + Length(2)]
            hazy == SketchHazy(got, frag.node, common, <<i, 2, frag.x, frag.y, frag.from>>, blur, SketchList(SketchMasks(got, frag)))
            Cast(field) ==
              CASE field[1] = N("color") -> <<field[1], tint>> [] field[1] = N("quad") -> <<field[1], SketchPlace(got, frag.node, cast)>>
                [] field[1] = N("size") -> <<field[1], SketchNumbers(<<LayoutNum(cast.w), LayoutNum(cast.h)>>)>> [] OTHER -> field
            fields == [k \in DOMAIN hazy |-> Cast(hazy[k])] \o <<>>
            lines == SketchLines(got, cast, fields, tint)
        IN lines[1] \o (IF told = <<>> THEN <<>> ELSE <<SketchObject(fields \o told)>> \o SketchDots(got, cast, fields \o told, letters, tint, Value)) \o lines[2]
  IN IF Value(N("text-shadow")) = N("none") THEN <<>> ELSE ConcatMap([i \in DOMAIN list |-> i] \o <<>>, Of)

\* The collapsed borders of a table, which are over the backgrounds of all blocks in it and under its other content (CSS Tables 3 §4.3).
SketchRims(got, frag, at, common) ==
  LET way == frag.rims.way
      from == frag.rims.own
      base == ModeRect(way, from[1], from[2], from[3], from[4])
      IsWithin(i) == LET node == got.frags[i].node IN IF node = Null THEN TRUE ELSE frag.node \in Range(LayoutUps(got.s, node))
      Reach[i \in at..Len(got.frags)] == IF i = Len(got.frags) THEN i ELSE IF IsWithin(i + 1) THEN Reach[i + 1] ELSE i
      stand == ViewStand(got, frag.node)
      \* Cells that aren't painted with the rest of the table draw their halves of the borders themselves (§4.3.2).
      IsCell(i) == LET one == got.frags[i] IN IF one.k # "box" \/ one.node = Null THEN FALSE ELSE LayoutValues(got, one.node)[N("display")] = N("table-cell")
      TableOf(node) == LET ups == SelectSeq(LayoutUps(got.s, node), LAMBDA up : LayoutValues(got, up)[N("display")] \in {N("table"), N("inline-table")}) IN IF ups = <<>> THEN Null ELSE ups[1]
      Apart(i) ==
        LET one == got.frags[i]
            held == ViewStand(got, one.node)
        IN IF TableOf(one.node) # frag.node \/ held = stand THEN <<>> ELSE <<[key |-> held \o <<0, -3, i, 1>>, clip |-> Append(one.clip, <<Null, one.x, one.y, one.x + one.w, one.y + one.h>>)]>>
      \* The borders of a table are over those of the tables in it.
      layers == <<[key |-> stand \o <<0, -3, Reach[at], 1, 0 - at>>, clip |-> frag.clip]>> \o ConcatMap([i \in 1..(Reach[at] - at) |-> at + i] \o <<>>, LAMBDA i : IF IsCell(i) THEN Apart(i) ELSE <<>>)
      Told(layer, rim) ==
        LET rect == ModeRect(way, rim.x, rim.y, IF rim.axis = 1 THEN rim.to - rim.x ELSE rim.w, IF rim.axis = 1 THEN rim.w ELSE rim.to - rim.y)
            own == [frag EXCEPT !.x = @ + rect[1] - base[1], !.y = @ + rect[2] - base[2], !.w = rect[3], !.h = rect[4], !.clip = layer.clip]
            isTop == (rim.axis = 1) # way.isCrossed
            side == CHOOSE i \in 1..4 : ModeSides(way)[i] = rim.side
            style == CASE rim.style = N("inset") -> N("ridge") [] rim.style = N("outset") -> N("groove") [] OTHER -> rim.style
            Side(value, none) == SketchList(IF isTop THEN <<value, none, none, none>> ELSE <<none, none, none, value>>)
            fields == (N("key") :> SketchNumbers([i \in DOMAIN layer.key |-> NumFromInt(layer.key[i])] \o <<>>)) @@ (N("borders") :> Side(CssNumberText(LayoutNum(rim.w)), N("0"))) @@ (N("styles") :> Side(QuoteJSONString(style), N("\"\"")))
                      @@ (N("colors") :> Side(QuoteJSONString(RimValue(got, rim.node, N("border-") \o LayoutSides[side] \o N("-color"))), N("\"\""))) @@ (N("color") :> QuoteJSONString(RimValue(got, rim.node, N("color"))))
        IN IF own.w <= 0 \/ own.h <= 0 THEN <<>> ELSE <<SketchBare(got, frag.node, common, own, fields)>>
  IN ConcatMap(layers, LAMBDA layer : ConcatMap(frag.rims.lines, LAMBDA rim : Told(layer, rim)))
