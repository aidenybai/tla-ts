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
\* How far outside of its content a replaced box shows a picture, where any overflow but visible clips it.
SketchReach(got, frag, Value(_)) ==
  LET isHeld == Range(WebSplit(Value(N("contain")), 1, 1, <<>>)) \cap {N("paint"), N("strict"), N("content")} # {}
      Of(i) == IF ~isHeld /\ Value(IF i \in {1, 3} THEN N("overflow-y") ELSE N("overflow-x")) = N("visible") THEN LayoutLimit \div 64 ELSE frag.padding[i] + LayoutClipMargin(got, frag.node, i, frag, FALSE)
  IN [i \in 1..4 |-> Of(i)] \o <<>>
SketchOutline(got, frag, at, common, Value(_)) ==
  LET node == frag.node
      style == Value(N("outline-style"))
      color == Value(N("outline-color"))
      wide == LayoutOr(LayoutLength(N("left"), Value(N("outline-width")), 0), 0)
      offset == IF Value(N("outline-offset")) = N("inset") THEN 0 - wide ELSE LayoutOr(LayoutLength(N("left"), Value(N("outline-offset")), 0), 0)
      \* An outline within its box is at least as large as its own width on each side.
      Out(size) == LayoutMax(offset + wide, 0 - ((size - 2 * wide) \div 2))
      outs == <<Out(frag.h), Out(frag.w), Out(frag.h), Out(frag.w)>>
      s == got.s
      own == SketchSpread(frag, outs)
      Outs(less) == [i \in 1..4 |-> LayoutNum(outs[i] - less)] \o <<>>
      contours == SketchLoops(SketchContours(got, frag, RimEdge(frag), <<Outs(0), Outs(wide), Outs(wide)>>, <<LayoutNum(own.x), LayoutNum(own.y)>>))
      key == ViewStand(got, node) \o <<0, -1, LayoutLimit>> \o ViewPlace(s, got, node) \o <<at>>
      fields == (N("key") :> SketchNumbers([i \in DOMAIN key |-> NumFromInt(key[i])] \o <<>>)) @@ (N("borders") :> SketchFour(CssNumberText(LayoutNum(wide)))) @@ (N("contours") :> contours) @@ (N("radii") :> SketchRadii(got, frag, RimEdge(frag), Outs(0)))
                @@ (N("styles") :> SketchFour(QuoteJSONString(IF style = N("auto") THEN N("solid") ELSE style))) @@ (N("colors") :> SketchFour(QuoteJSONString(IF color = N("auto") THEN N("currentcolor") ELSE color)))
      drawn == (N("key") :> fields[N("key")]) @@ (N("fill") :> QuoteJSONString(IF color = N("auto") THEN N("currentcolor") ELSE color))
  \* Outlines don't apply to the columns of a table (CSS 2 §17.3).
  IN IF style = N("none") \/ wide = 0 \/ (LayoutValues(got, node)[N("display")] \in {N("table-column"), N("table-column-group")} /\ ~LayoutIsReplaced(s, node)) THEN <<>> ELSE IF ShapedIs(got, frag) THEN ShapedOutline(got, frag, common, SketchMasks(got, frag), style, LayoutNum(wide), LayoutNum(offset), drawn) ELSE <<SketchBare(got, node, common, own, fields)>>
\* A box's shadows inside or outside of it, the last one first, since the first one is on top.
SketchShadows(got, frag, common, Value(_), isInner) ==
  LET node == frag.node
      list == CssCommas(CssTokensOf(Value(N("box-shadow"))))
      cuts == IF LayoutValues(got, node)[N("box-decoration-break")] = N("clone") THEN {} ELSE RimCuts(got, frag)
      IsWord(part) == part.t = "ident" /\ WebLower(part.v) = N("inset")
      ins == IF isInner THEN frag.border ELSE <<0, 0, 0, 0>>
      Of(i) ==
        LET parts == CssNoSpace(list[Len(list) + 1 - i])
            lengths == SelectSeq(parts, LAMBDA part : part.t \in {"dimension", "number"})
            ink == SelectSeq(parts, LAMBDA part : part.t \notin {"dimension", "number"} /\ ~IsWord(part))
            Length(k) == IF k > Len(lengths) THEN 0 ELSE LayoutOr(LayoutLength(N("left"), CssRawText(<<lengths[k]>>), 0), 0)
            spread == IF isInner THEN 0 - Length(4) ELSE Length(4)
            blur == Length(3)
            far == 2 * blur + LayoutMax(LayoutMax(Length(1), 0 - Length(1)), LayoutMax(Length(2), 0 - Length(2)))
            past == far + LayoutMax(spread, 0 - spread) + 64
            \* The shadow of a whole box is cut where the box is.
            whole == IF cuts = {} THEN frag ELSE SketchSpread(frag, [k \in 1..4 |-> IF k \in cuts THEN past ELSE 0] \o <<>>)
            room == RimEdge(SketchSpread(frag, [k \in 1..4 |-> IF k \in cuts THEN 0 ELSE past] \o <<>>))
            kept == IF cuts = {} THEN <<>> ELSE <<SketchList(<<InkArea(FALSE, FALSE, <<SketchLoop([k \in 1..4 |-> SketchTurned(got, node, <<room[<<1, 3, 3, 1>>[k]], room[<<2, 2, 4, 4>>[k]]>>)] \o <<>>)>>, <<>>)>>)>>
            edge == RimEdge(whole)
            base == SketchSpread(whole, [k \in 1..4 |-> 0 - ins[k]] \o <<>>)
            grown == SketchSpread(base, <<spread, spread, spread, spread>>)
            cast == [grown EXCEPT !.x = @ + Length(1), !.y = @ + Length(2)]
            moved == RimEdge([whole EXCEPT !.x = @ + Length(1), !.y = @ + Length(2)])
            outs == [k \in 1..4 |-> LayoutNum(spread - ins[k])] \o <<>>
            \* A blurred shadow within a box is what's around its cast, as far as the blur reaches.
            shown == IF ~isInner THEN cast ELSE IF blur = 0 THEN base ELSE SketchSpread(base, <<far, far, far, far>>)
            corner == <<LayoutNum(shown.x), LayoutNum(shown.y)>>
            within == [k \in 1..4 |-> LayoutNum(0 - ins[k])] \o <<>>
            contours == IF blur # 0 /\ isInner THEN Absent ELSE IF isInner THEN SketchContours(got, frag, edge, <<within, within, within>>, corner) ELSE SketchContours(got, frag, moved, <<outs, outs, outs>>, corner)
            \* What the shadow is cut by: the box where the shadow is outside of it, or else the shadow's own edge.
            hole == IF ~isInner THEN IF blur # 0 THEN N("null") ELSE SketchHole(got, frag, edge, RimFlat, corner) ELSE IF cast.w <= 0 \/ cast.h <= 0 THEN N("null") ELSE SketchHole(got, frag, moved, outs, corner)
            fields == (N("contours") :> SketchLoops(contours)) @@ (N("hole") :> hole) @@ (N("fill") :> QuoteJSONString(IF ink = <<>> THEN N("currentcolor") ELSE CssRawText(ink))) @@ (N("rest") :> QuoteJSONString(<<>>))
                      @@ (N("radii") :> IF isInner /\ blur # 0 THEN N("[0,0,0,0,0,0,0,0]") ELSE SketchRadii(got, frag, edge, IF isInner THEN within ELSE outs))
            isShaped == ShapedIs(got, frag)
            place == <<i, IF isInner THEN 1 ELSE 0, frag.x, frag.y>>
            own == LET subpaths == PathSubpaths(RimContour(got, frag, edge, IF isInner THEN within ELSE RimFlat)) IN
                   SketchList(<<InkArea(FALSE, ~isInner, [k \in DOMAIN subpaths |-> SketchLoop([m \in DOMAIN subpaths[k].points |-> SketchTurned(got, node, subpaths[k].points[m])] \o <<>>)] \o <<>>, <<>>)>>)
            hazy == SketchHazy(got, node, common, place, blur, SketchList(Append(SketchMasks(got, frag), own) \o kept))
            paint == (N("fill") :> fields[N("fill")]) @@ (N("rest") :> fields[N("rest")])
        IN IF (\E k \in DOMAIN parts : IsWord(parts[k])) # isInner THEN <<>>
           ELSE IF isShaped THEN ShapedShadow(got, frag, common, SketchMasks(got, frag), isInner, <<LayoutNum(Length(1)), LayoutNum(Length(2))>>, LayoutNum(Length(4)), blur, place, paint)
           ELSE IF shown.w <= 0 \/ shown.h <= 0 THEN <<>> ELSE <<SketchBare(got, node, hazy, shown, IF blur = 0 THEN IF kept = <<>> THEN fields ELSE (N("masks") :> SketchList(SketchMasks(got, frag) \o kept)) @@ fields ELSE (N("clips") :> N("[]")) @@ fields)>>
  IN IF Value(N("box-shadow")) = N("none") THEN <<>> ELSE ConcatMap([i \in DOMAIN list |-> i] \o <<>>, Of)

\* An image of a style as [text, request], where the text is for the painter and only a file that has arrived has a request.
\* The key names a layer of a target for a paint worklet's image (CSS Painting API 1 §7).
SketchSource(got, key, tokens) ==
  LET parts == CssNoSpace(tokens)
      image == IF Len(parts) # 1 THEN Absent ELSE StandImage(parts[1])
      asked == StandRequest(got, image)
      request == FilmFaced(got, key[1], asked)
      word == IF Len(parts) # 1 THEN <<>> ELSE IF parts[1].t = "function" THEN WebLower(parts[1].v) ELSE <<>>
      isPaint == word = N("paint")
      painted == WebSlotOr(got.s, got.doc, "painted", <<>>)
      holder == IF key \in DOMAIN painted THEN painted[key].holder ELSE Null
  IN IF isPaint THEN [text |-> IF holder = Null THEN N("none") ELSE N("url(\"") \o CanvasUrl(got.s, holder) \o N("\")"), request |-> Absent]
     ELSE IF image = Absent THEN [text |-> IF word \in {N("image-set"), N("-webkit-image-set")} THEN N("none") ELSE CssRawText(tokens), request |-> Absent] ELSE IF image.k # "image" THEN [text |-> image.paint, request |-> Absent]
     ELSE IF request.data = Absent THEN [text |-> N("none"), request |-> Absent] ELSE [text |-> N("url(\"") \o SketchUrl(request) \o N("\")"), request |-> request]
SketchVector(got, element, source, size) == IF ~source.request.data.isVector THEN N("null") ELSE SketchDrawing(got.s, element, source.request, size)
\* The image that a box has in place of its borders (CSS Backgrounds 3 §5), as a box of its own that the outset has grown.
SketchFrame(got, frag, element, common, Value(_)) ==
  LET source == SketchSource(got, <<LayoutTarget(frag.node), N("border-image-source"), 1>>, CssTokensOf(Value(N("border-image-source"))))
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
\* border box, or Absent. A cell has the moor of a row or column whose background it shows. A transform fixes it to the box (CSS Transforms 1 §2).
SketchMooring(got, frag, element, word, origin) ==
  LET root == WebDocumentElement(got.s, got.doc)
      \* What announces a transform is painted as if it had one (CSS Will Change 1 §2).
      IsTurned(up) == LayoutTarget(up) \in got.turners \/ (LayoutTarget(up) \in DOMAIN got.cx.known /\ LayoutWillChange(LayoutValues(got, up), {N("transform")}))
      isTurned == element # root /\ \E up \in Range(LayoutUps(got.s, frag.node)) : IsTurned(up)
      own == RimOuts(frag, origin)
      area == IF word = N("fixed") /\ ~isTurned THEN <<0 - frag.x, 0 - frag.y, got.view[1], got.view[2]>> ELSE IF SketchIsLocal(got, frag, word) THEN SketchScrolled(frag, origin)
              ELSE IF "moor" \in DOMAIN frag THEN frag.moor
              ELSE IF "past" \in DOMAIN frag THEN LET Inset(i) == LayoutUnits(NumNeg(own[i])) IN <<Inset(4), Inset(1), LayoutMax(frag.w - Inset(2) - Inset(4), 0), LayoutMax(frag.h - Inset(1) - Inset(3), 0)>>
              ELSE LET all == RimUncut(got, frag)
                       Side(i) == IF origin = N("border-box") THEN 0 ELSE all.border[i] + (IF origin = N("content-box") THEN all.padding[i] ELSE 0)
                   IN IF all = Absent THEN Absent ELSE <<all.x + Side(4), all.y + Side(1), LayoutMax(all.w - Side(2) - Side(4), 0), LayoutMax(all.h - Side(1) - Side(3), 0)>>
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
            Side(k) == IF word = N("view-box") /\ "port" \in DOMAIN frag THEN frag.port[k] ELSE IF word \in {N("border-box"), N("stroke-box"), N("view-box")} THEN 0 ELSE frag.border[k] + (IF word = N("padding-box") THEN 0 ELSE frag.padding[k])
        IN IF moorings[i] # Absent THEN <<LayoutNum(moorings[i][3]), LayoutNum(moorings[i][4])>> ELSE <<LayoutNum(LayoutMax(frag.w - Side(2) - Side(4), 0)), LayoutNum(LayoutMax(frag.h - Side(1) - Side(3), 0))>>
      zoom == IF RimIsDrawn(got.s, element) THEN OneNum ELSE LayoutValues(got, frag.node)[N("-zoom")]
      Source(i) == LET source == SketchSource(got, <<LayoutTarget(frag.node), kind \o N("image"), i>>, layers[i]) IN IF zoom = OneNum \/ source.request = Absent THEN source ELSE [source EXCEPT !.request.density = NumDiv(@, zoom)]
      sources == [i \in DOMAIN layers |-> Source(i)] \o <<>>
      Words(name, i) == LET list == CssNoSpace(CssTokensOf(Nth(kind \o name, i))) IN [k \in DOMAIN list |-> CssRawText(<<list[k]>>)] \o <<>>
      tiles == [i \in DOMAIN layers |-> IF sources[i].request = Absent THEN Absent ELSE LET words == Words(N("size"), i) IN SketchRounded(SketchTile(sources[i].request, words, Room(i)), words, Words(N("repeat"), i), Room(i))] \o <<>>
      \* An image without a width or a height isn't shown (CSS Backgrounds 3 §2.9).
      Shown(i) == IF tiles[i] = Absent THEN sources[i].text ELSE IF NumIsZero(tiles[i][1]) \/ NumIsZero(tiles[i][2]) THEN N("none") ELSE sources[i].text
      \* What a set or zoom gives another density is as large as its tile, which the painter can't tell from the file.
      Sized(i) == IF sources[i].request = Absent THEN Nth(kind \o N("size"), i) ELSE IF sources[i].request.density = OneNum THEN Nth(kind \o N("size"), i) ELSE CssNumberText(tiles[i][1]) \o N("px ") \o CssNumberText(tiles[i][2]) \o N("px")
      Drawing(i) == IF tiles[i] = Absent THEN N("null") ELSE SketchVector(got, element, sources[i], tiles[i])
  IN SketchObject(<<<<N("images"), QuoteJSONString(SvgJoin([i \in DOMAIN layers |-> Shown(i)] \o <<>>, <<44>>))>>, <<N("drawings"), SketchList([i \in DOMAIN layers |-> Drawing(i)] \o <<>>)>>, <<N("moorings"), SketchList([i \in DOMAIN layers |-> IF moorings[i] = Absent THEN N("null") ELSE SketchNumbers([k \in 1..4 |-> LayoutNum(moorings[i][k])] \o <<>>)] \o <<>>)>>, <<N("across"), QuoteJSONString(IF kind = N("mask-") THEN <<>> ELSE Value(N("background-position-x")))>>, <<N("down"), QuoteJSONString(IF kind = N("mask-") THEN <<>> ELSE Value(N("background-position-y")))>>,
       <<N("blends"), QuoteJSONString(IF kind = N("mask-") THEN N("normal") ELSE Value(N("background-blend-mode")))>>, <<N("sizes"), QuoteJSONString(SvgJoin([i \in DOMAIN layers |-> Sized(i)] \o <<>>, <<44>>))>>, <<N("repeats"), QuoteJSONString(Value(kind \o N("repeat")))>>, <<N("origins"), QuoteJSONString(Value(kind \o N("origin")))>>>>)
\* What masks an element, or nothing where a mask isn't known, which SketchMaskUrl tells. A single layer without an image or a mask element masks
\* nothing of an SVG element (https://github.com/w3c/fxtf-drafts/issues/130#issuecomment-532981392).
SketchVeil(got, node) ==
  LET layers == CssCommas(CssTokensOf(RimValue(got, node, N("mask-image"))))
      masks == VectorMasks(got, node, RimValue(got, node, N("mask-image")))
      Nth(name, i) == LET list == CssListItems(RimValue(got, node, name)) IN list[((i - 1) % Len(list)) + 1]
      Masked(i) == InkMask(got, node, masks[i], Nth(N("mask-mode"), i))
      Layer(i) == IF masks[i] # Null THEN Masked(i) ELSE SketchVeils(got, node, LAMBDA name : IF name = N("mask-image") THEN CssRawText(layers[i]) ELSE Nth(name, i))
      isLost == InkIsShape(got, node) /\ Len(layers) = 1 /\ masks[1] = Null /\ SketchSource(got, <<LayoutTarget(node), N("mask-image"), 1>>, layers[1]).text = N("none")
  IN IF RimValue(got, node, N("mask-image")) = N("none") \/ RimFrags(got, node) = <<>> \/ isLost \/ SketchMaskUrl(got, node) # <<>> THEN <<>>
     ELSE IF Range(masks) = {Null} THEN <<SketchVeils(got, node, LAMBDA name : RimValue(got, node, name))>>
     ELSE IF Len(masks) = 1 THEN <<Masked(1)>>
     ELSE <<SketchObject(<<<<N("kind"), N("\"layers\"")>>, <<N("composites"), SketchList([i \in DOMAIN layers |-> QuoteJSONString(Nth(N("mask-composite"), i))] \o <<>>)>>, <<N("veils"), SketchList([i \in DOMAIN layers |-> Layer(i)] \o <<>>)>>>>)>>
\* The layers with images, for each fragment of an element. A fragment that a break cut has its part of the mask of the whole box.
SketchVeils(got, node, Told(_)) ==
  LET own == RimFrags(got, node)
      Text(name) == QuoteJSONString(Told(N("mask-") \o name))
      Veil(quad, size, frag, cut) ==
        LET Sides(edges) == SketchNumbers([i \in 1..4 |-> LayoutNum(edges[i])] \o <<>>)
        IN SketchObject(<<<<N("kind"), N("\"images\"")>>, <<N("quad"), quad>>, <<N("size"), size>>, <<N("borders"), Sides(frag.border)>>, <<N("paddings"), Sides(frag.padding)>>, <<N("position"), Text(N("position"))>>, <<N("clips"), Text(N("clip"))>>,
             <<N("ports"), IF "port" \in DOMAIN frag THEN Sides(frag.port) ELSE N("null")>>, <<N("modes"), Text(N("mode"))>>, <<N("composites"), Text(N("composite"))>>, <<N("backdrop"), SketchBackdrop(got, frag, LayoutElement(node), N("mask-"), Told)>>>> \o (IF cut = Absent THEN <<>> ELSE <<<<N("cut"), SketchNumbers(cut)>>>>))
      Piece(frag) ==
        LET edges == IF frag.k = "box" THEN frag ELSE LayoutOwnEdges(LayoutValues(got, node), 0) @@ frag
            all == RimUncut(got, frag)
            whole == IF all = Absent THEN edges ELSE [x |-> frag.x + all.x, y |-> frag.y + all.y, w |-> all.w, h |-> all.h, border |-> all.border, padding |-> all.padding] @@ frag
        IN Veil(SketchPlace(got, node, whole), SketchNumbers(<<LayoutNum(whole.w), LayoutNum(whole.h)>>), whole, IF Len(own) = 1 /\ all = Absent THEN Absent ELSE LET left == LayoutNum(frag.x - whole.x) top == LayoutNum(frag.y - whole.y) IN <<left, top, NumAdd(left, LayoutNum(frag.w)), NumAdd(top, LayoutNum(frag.h))>>)
      \* A shape's boxes are those of its fill and its stroke (CSS Masking 1 §7.6).
      view == InkView(got, node)
      fill == ShapeBoxIn(got, node, view, MatrixIdentity, ShapeHow)
      edge == ShapeBoxIn(got, node, view, MatrixIdentity, [ShapeHow EXCEPT !.stroke = TRUE])
      size == RimSize(edge)
      \* How far the box of the nearest viewport lies inside of a box.
      Port(box, own1) == <<LayoutUnits(NumSub(box[2], own1[2])), LayoutUnits(NumSub(own1[3], box[3])), LayoutUnits(NumSub(own1[4], box[4])), LayoutUnits(NumSub(box[1], own1[1]))>>
      port == RimBox(got, node, view, N("view-box"))
      room == [port |-> Port(port, edge), x |-> 0, y |-> 0, w |-> LayoutUnits(size[1]), h |-> LayoutUnits(size[2]), padding |-> LayoutFlush,
               border |-> <<LayoutUnits(NumSub(fill[2], edge[2])), LayoutUnits(NumSub(edge[3], fill[3])), LayoutUnits(NumSub(edge[4], fill[4])), LayoutUnits(NumSub(fill[1], edge[1]))>>] @@ own[1]
      corners == ConcatMap(CanvasCorners(edge[1], edge[2], size[1], size[2]), LAMBDA p : SketchTurned(got, node, SketchShaped(own[1], p)))
  IN IF RimIsDrawn(got.s, node) THEN Veil(SketchNumbers(IF edge = Absent THEN <<PosZero, PosZero, PosZero, PosZero, PosZero, PosZero, PosZero, PosZero>> ELSE corners), SketchNumbers(IF edge = Absent THEN <<PosZero, PosZero>> ELSE size), IF edge = Absent THEN [border |-> LayoutFlush, padding |-> LayoutFlush] @@ own[1] ELSE room, Absent)
     ELSE IF Len(own) = 1 THEN Piece(IF InkIsShape(got, node) THEN [port |-> Port(port, RimEdge(own[1]))] @@ own[1] ELSE own[1]) ELSE SketchObject(<<<<N("kind"), N("\"pieces\"")>>, <<N("veils"), SketchList([i \in DOMAIN own |-> Piece(own[i])] \o <<>>)>>>>)
SketchMaskUrl(got, node) ==
  LET text == RimValue(got, node, N("mask-image"))
      IsUnknown(mask) == mask # Null /\ ~VectorIsKnown(got, mask)
  IN IF text = N("none") THEN <<>> ELSE IF \E mask \in Range(VectorMasks(got, node, text)) : IsUnknown(mask) THEN N("mask-image:") \o text \o <<59>> ELSE <<>>
\* Where the painter finds an image: at its address where that's a file of the server's, or else in the address itself.
SketchUrl(request) ==
  LET url == request.url
      isFile == Len(url) > 4 /\ (IF Len(url) > 4 THEN SubSeq(url, Len(url) - 3, Len(url)) \in {N(".png"), N(".jpg")} ELSE FALSE)
      isKnown == IF Len(request.data.bytes) < 2 THEN FALSE ELSE SubSeq(request.data.bytes, 1, 2) \in {<<137, 80>>, <<255, 216>>}
      picture == FilmPicture(request.data)
      place == IF picture # Absent THEN N("data:image/png;base64,") \o EncodeBase64(CanvasFile(picture), 1, Base64Digits, FALSE) ELSE IF isFile \/ ~isKnown THEN url ELSE N("data:image/png;base64,") \o EncodeBase64(request.data.bytes, 1, Base64Digits, FALSE)
  IN IF request.data = Absent THEN url ELSE IF WebFieldOr(request.data, "isEncoded", FALSE) THEN place \o N("#as-encoded") ELSE place
\* The size of an image's tiles for the words of a background size, in an area.
SketchTile(request, words, room) ==
  LET ratio == request.data.ratio
      Side(k) == IF k > Len(words) THEN Absent ELSE IF words[k] = N("auto") THEN Absent ELSE LayoutNum(LayoutMax(LayoutOr(LayoutLength(N("left"), words[k], LayoutUnits(room[k])), 0), 0))
      Dense(side) == NumDiv(side, request.density)
      wide == Side(1)
      high == Side(2)
  IN CASE words[1] = N("contain") -> SketchFitted(request, room, N("contain")) [] words[1] = N("cover") -> SketchFitted(request, room, N("cover"))
       [] wide # Absent /\ high # Absent -> <<wide, high>> [] wide = Absent /\ high = Absent -> CanvasSize(request, room)
       [] wide # Absent -> <<wide, IF ratio # Absent THEN NumDiv(wide, ratio) ELSE IF request.data.height # Absent THEN Dense(request.data.height) ELSE room[2]>>
       [] OTHER -> <<IF ratio # Absent THEN NumMul(high, ratio) ELSE IF request.data.width # Absent THEN Dense(request.data.width) ELSE room[1], high>>
\* Tiles that fit a whole number of times where the repetition is round, which keeps their shape where the other side is automatic.
SketchRounded(tile, words, ways, room) ==
  LET Is(k) == ways[IntegerMin(k, Len(ways))] = N("round") /\ NumLess(PosZero, tile[k])
      Side(k) == IF Is(k) THEN NumDiv(room[k], MathMax2(OneNum, MathRound(NumDiv(room[k], tile[k])))) ELSE tile[k]
      IsFree(k) == IF words[1] \in {N("cover"), N("contain")} THEN FALSE ELSE IF k > Len(words) THEN TRUE ELSE words[k] = N("auto")
  IN CASE Is(1) /\ ~Is(2) /\ IsFree(2) -> <<Side(1), NumDiv(NumMul(tile[2], Side(1)), tile[1])>> [] Is(2) /\ ~Is(1) /\ IsFree(1) -> <<NumDiv(NumMul(tile[1], Side(2)), tile[2]), Side(2)>> [] OTHER -> <<Side(1), Side(2)>>

\* The lines that decorate a text fragment (CSS Text Decoration 4 §2), as the ones below its letters and the ones on them. Thickness and place
\* come from the font of the box that has the decoration.
SketchDecorating(got, node) ==
  LET s == got.s
      ups == LayoutUps(s, node)
      IsApart(up) ==
        LET v == LayoutValues(got, up)
            \* The lines go into a button that is an inline block for an inline one, as in browsers.
            display == IF up.type = "object" /\ WebIsHtml(s, up, {N("button")}) THEN CssComputed(s, got.cx, LayoutTarget(up), N("display")) ELSE v[N("display")]
        IN display # N("contents") /\ (ShapeIsOuter(s, up) \/ v[N("float")] # N("none") \/ v[N("position")] \in {N("absolute"), N("fixed")} \/ (Len(display) > 7 /\ (IF Len(display) > 7 THEN SubSeq(display, 1, 7) = N("inline-") ELSE FALSE)))
      Step(acc, up) ==
        IF acc.isShut THEN acc ELSE
        LET line == RimValue(got, up, N("text-decoration-line")) IN
        [isShut |-> IsApart(up), out |-> IF line = N("none") \/ LayoutValues(got, up)[N("display")] = N("contents") THEN acc.out ELSE Append(acc.out, [node |-> up, lines |-> Range(WebTokens(line))])]
  IN WebFold(Step, [isShut |-> FALSE, out |-> <<>>], ups).out
\* A fragment of a combined text as the one upright letter that it counts for (CSS Writing Modes 4 §9.1.2).
SketchUpright(frag) ==
  IF "upright" \notin DOMAIN frag THEN frag
  ELSE [frag EXCEPT !.x = @ + frag.line[1], !.y = @ + frag.line[2], !.w = frag.line[3], !.h = IF frag.upright.isFirst THEN frag.line[4] ELSE 0, !.mode = frag.upright.mode, !.font = frag.upright.font]
\* Where a line of a decorating box runs along a text fragment, as its two ends on the page, after its insets (CSS Text Decoration 4 §2.9.1). What
\* a line of text is too short for is taken off the next one. The lines
\* of each block have insets of their own, since they decorate an anonymous inline box in it (§2).
SketchInset(got, frag, node, told) ==
  LET v == LayoutValues(got, node)
      isTall == ModeIsTall(frag.mode)
      isBack == (v[N("direction")] = N("rtl")) # (frag.mode = N("sideways-lr"))
      From(one) == IF isTall THEN one.y ELSE one.x
      To(one) == From(one) + (IF isTall THEN one.h ELSE one.w)
      Ups(one) == LayoutUps(got.s, IF one.node.type = "pseudo" THEN one.node ELSE ViewTaker(got.s, one))
      Holder(one) == SelectSeq(Ups(one), LAMBDA up : LayoutValues(got, up)[N("display")] \notin {N("inline"), N("contents"), N("ruby")} \cup RubyInner)[1]
      texts == SelectSeq([i \in DOMAIN got.frags |-> IF got.frags[i].k = "text" THEN SketchUpright(got.frags[i]) ELSE got.frags[i]] \o <<>>,
                 LAMBDA one : IF one.k # "text" THEN FALSE ELSE To(one) > From(one) /\ \E i \in DOMAIN Ups(one) : Ups(one)[i] = node)
      Line(one) == IF "line" \in DOMAIN one THEN <<one.x + one.line[1], one.y + one.line[2]>> ELSE <<>>
      Join(acc, one) ==
        LET holder == Holder(one)
            isNew == IF acc.lines = <<>> THEN TRUE ELSE acc.holder # holder
            begun == IF ~isNew THEN acc ELSE IF acc.isFound THEN [acc EXCEPT !.isOver = TRUE] ELSE [acc EXCEPT !.holder = holder, !.lines = <<>>]
            i == Len(begun.lines)
            found == begun.isFound \/ (Line(one) = Line(frag) /\ holder = Holder(frag))
        IN IF begun.isOver THEN begun
           ELSE IF (IF i = 0 THEN TRUE ELSE begun.lines[i].line # Line(one)) THEN [begun EXCEPT !.isFound = found, !.lines = Append(@, [line |-> Line(one), from |-> From(one), to |-> To(one)])]
           ELSE [begun EXCEPT !.isFound = found, !.lines[i].from = LayoutMin(@, From(one)), !.lines[i].to = LayoutMax(@, To(one))]
      lines == WebFold(Join, [lines |-> <<>>, holder |-> Null, isFound |-> FALSE, isOver |-> FALSE], texts).lines
      at == CHOOSE i \in DOMAIN lines : lines[i].line = Line(frag)
      Sum(from, to) == WebFold(LAMBDA sum, i : IF i \in from..to THEN sum + lines[i].to - lines[i].from ELSE sum, 0, [i \in DOMAIN lines |-> i] \o <<>>)
      isCloned == v[N("box-decoration-break")] = N("clone")
      words == CssNoSpace(CssTokensOf(told))
      base == IF isCloned THEN lines[at].to - lines[at].from ELSE Sum(1, Len(lines))
      Asked(token) == LET word == CssRawText(<<token>>) IN IF word = N("auto") THEN LayoutMax(LayoutFont(v).size \div 1024, 1) * 64 ELSE LayoutOr(LayoutLength(N("left"), word, base), 0)
      Left(asked, isEdge, before) == IF isEdge \/ isCloned THEN asked ELSE LayoutMax(asked - before, 0)
      first == Left(Asked(words[1]), at = 1, Sum(1, at - 1))
      last == Left(Asked(words[Len(words)]), at = Len(lines), Sum(at + 1, Len(lines)))
      from == lines[at].from + (IF isBack THEN last ELSE first)
      to == lines[at].to - (IF isBack THEN first ELSE last)
  IN <<IF From(frag) = lines[at].from THEN from ELSE LayoutMax(From(frag), from), IF To(frag) = lines[at].to THEN to ELSE LayoutMin(To(frag), to)>>
\* Whether a line between two distances from the upper side of a letter in Ahem crosses its ink.
SketchIsInked(letter, font, from, to) ==
  CASE letter \in {32, 160} \/ letter \in 8192..8203 \/ letter = 12288 -> FALSE
    [] letter = 112 -> to > font.ascent /\ from < font.ascent + font.descent
    [] letter = 201 -> to > 0 /\ from < font.ascent
    [] OTHER -> to > 0 /\ from < font.ascent + font.descent
\* The lines are laid out as distances from the upper side of a text that runs to the right, and moved by the offset of a shadow. Solids has the
\* letters whose ink the lines skip. It's empty for a font whose outlines the painter doesn't know.
SketchLines(got, given, common, tint, by, solids) ==
  SketchLinesOf(got, given, common, tint, by, solids, SketchDecorating(got, IF given.node.type = "pseudo" THEN given.node ELSE ViewTaker(got.s, given)))
\* The lines of a list of decorations, where told has the values of one that isn't the element's own.
SketchLinesOf(got, given, common, tint, by, solids, list) ==
  LET frag == SketchUpright(given)
      isTall == ModeIsTall(frag.mode)
      isUpright == frag.mode \in {N("vertical-rl"), N("vertical-lr")} /\ frag.font.up # "none"
      \* A line keeps to the baseline of the box that decorates, whatever the text under it does (CSS Text Decoration 4 §2.1).
      BaseOf(node) ==
        LET own == {i \in DOMAIN frag.rises : frag.rises[i].node = node}
        IN frag.font.ascent + (IF frag.rises = <<>> THEN 0 ELSE IF own = {} THEN frag.rises[1].by ELSE frag.rises[CHOOSE i \in own : TRUE].by)
      Whole(units) == LayoutMax((units + 32) \div 64, 1) * 64
      \* A line's own thickness is a tenth of the font size in whole pixels, as in Chromium.
      Tenth(font) == LayoutMax(font.size \div 640, 1) * 64
      Of(one, line) ==
        LET Told(name) == IF (IF "told" \in DOMAIN one THEN name \in DOMAIN one.told ELSE FALSE) THEN one.told[name] ELSE RimValue(got, one.node, name)
            base == BaseOf(one.node)
            font == LayoutFont(LayoutValues(got, one.node))
            width == Told(N("text-decoration-thickness"))
            shift == Told(N("text-underline-offset"))
            style == Told(N("text-decoration-style"))
            sides == Range(WebSplit(Told(N("text-underline-position")), 1, 1, <<>>))
            isUnder == isUpright \/ N("under") \in sides
            \* Where no side is asked for, the line is on the right of Japanese, Korean and Mongolian, as in Firefox.
            isOver == isUpright /\ N("left") \notin sides /\ (N("right") \in sides \/ CssMatchesLang(<<N("ja"), N("ko"), N("mn")>>, WebLower(WebLanguage(got.s, LayoutElement(one.node)))))
            stroke == FontStroke(font)
            isOwn == N("from-font") \in sides /\ ~isUpright /\ stroke # Absent
            thick == Whole(IF width = N("from-font") /\ (IF stroke = Absent THEN FALSE ELSE stroke.thick # 0) THEN stroke.thick ELSE IF width = N("auto") \/ (width = N("from-font") /\ font.faces = <<>>) THEN Tenth(font)
                          ELSE IF width = N("from-font") THEN LayoutUnits(NumMul(LayoutNum(font.size \div 10), FontMain(font.faces).scale)) ELSE LayoutOr(LayoutLength(N("left"), width, font.size), 0))
            offset == IF shift # N("auto") THEN LayoutOr(LayoutLength(N("left"), shift, font.size), 0) ELSE IF isUnder \/ isOwn THEN 0 ELSE Whole(thick \div 2)
            isHigh == (line = N("overline")) # isOver
            outer == IF line = N("underline") THEN offset + (IF isOwn THEN stroke.down ELSE 0) ELSE 0
            y == CASE line = N("line-through") -> base - (IF isUpright THEN 0 ELSE font.ascent \div 3) - thick \div 2
                   [] isHigh -> base - font.ascent - outer - thick [] OTHER -> base + outer + (IF isUnder \/ line = N("overline") THEN font.descent ELSE 0)
            isKnown == line \in {N("underline"), N("overline"), N("line-through")} /\ (solids # <<>> \/ Told(N("text-decoration-skip-ink")) # N("all"))
            isWavy == style = N("wavy")
            \* A wave is as high as three lines, and goes on where the decorating box does (https://drafts.csswg.org/css-text-decor-4/#text-decoration-style-property).
            tall == IF isWavy THEN 3 * thick ELSE thick
            isBroken == isWavy \/ style \in {N("dotted"), N("dashed")}
            ink == IF tint # Absent THEN tint ELSE QuoteJSONString(Told(N("text-decoration-color")))
            clear == N("\"\"")
            inset == Told(N("text-decoration-inset"))
            span == IF inset \in {N("0"), N("0px")} THEN IF isTall THEN <<frag.y, frag.y + frag.h>> ELSE <<frag.x, frag.x + frag.w>> ELSE SketchInset(got, frag, one.node, inset)
            beside == SelectSeq(RimFrags(got, one.node), LAMBDA box : IF isTall THEN box.x < frag.x + frag.w /\ frag.x < box.x + box.w ELSE box.y < frag.y + frag.h /\ frag.y < box.y + box.h)
            start == IF beside = <<>> THEN span[1] ELSE IF isTall THEN beside[1].y ELSE beside[1].x
            Edge(own, other) == IF isTall THEN <<other, other, other, own>> ELSE <<own, other, other, other>>
            isSkipping == solids # <<>> /\ line # N("line-through") /\ Told(N("text-decoration-skip-ink")) # N("none")
            wide == IF isTall THEN frag.h ELSE frag.w
            Side(i) == (IF isTall THEN frag.y ELSE frag.x) + (wide * i) \div Len(solids)
            \* The parts of a line between inks, from where it is among the letters.
            Parts(top) ==
              LET Cut(from, to) == IF from < to THEN <<<<from, to>>>> ELSE <<>>
                  Step(acc, i) ==
                    IF SketchIsInked(solids[IF frag.mode = N("sideways-lr") THEN Len(solids) + 1 - i ELSE i], frag.font, top, top + tall) THEN [out |-> acc.out \o Cut(acc.from, LayoutMin(Side(i - 1), span[2])), from |-> LayoutMax(Side(i), span[1])] ELSE acc
                  done == WebFold(Step, [out |-> <<>>, from |-> span[1]], [i \in DOMAIN solids |-> i] \o <<>>)
              IN IF ~isSkipping THEN <<span>> ELSE done.out \o Cut(done.from, span[2])
            Bar(top, part) ==
              SketchBare(got, frag.node, IF isWavy THEN common \o <<<<N("phase"), CssNumberText(LayoutNum(part[1] - start))>>>> ELSE common,
                [(IF ~isTall THEN [frag EXCEPT !.x = part[1] + by[1], !.y = @ + top + by[2], !.w = part[2] - part[1], !.h = tall] ELSE [frag EXCEPT !.y = part[1] + by[2], !.h = part[2] - part[1], !.x = by[1] + (IF frag.mode = N("sideways-lr") THEN @ + top ELSE @ + frag.w - top - tall), !.w = tall]) EXCEPT !.mode = N("horizontal-tb")],
                (N("color") :> IF tint # Absent THEN tint ELSE QuoteJSONString(Told(N("color")))) @@ (IF ~isBroken THEN N("fill") :> ink ELSE (N("borders") :> SketchList(Edge(CssNumberText(LayoutNum(tall)), N("0")))) @@ (N("styles") :> SketchList(Edge(QuoteJSONString(style), clear))) @@ (N("colors") :> SketchList(Edge(ink, clear)))))
            bars == IF isWavy THEN <<CASE line = N("line-through") -> y - thick [] isHigh -> y - 2 * thick [] OTHER -> y>> ELSE IF style # N("double") THEN <<y>> ELSE IF line = N("line-through") THEN <<y - thick, y + thick>> ELSE <<y, IF isHigh THEN y - 2 * thick ELSE y + 2 * thick>>
        IN IF ~isKnown THEN <<SketchBare(got, frag.node, common, frag, N("rest") :> QuoteJSONString(N("text-decoration-line:") \o line \o <<32>> \o style))>> ELSE IF span[2] <= span[1] THEN <<>> ELSE ConcatMap(bars, LAMBDA top : LET parts == Parts(top) IN [i \in DOMAIN parts |-> Bar(top, parts[i])] \o <<>>)
      Each(line) == ConcatMap([i \in DOMAIN list |-> list[Len(list) + 1 - i]] \o <<>>, LAMBDA one : IF line \in one.lines THEN Of(one, line) ELSE <<>>)
  IN IF list = <<>> \/ (IF isTall THEN frag.h ELSE frag.w) <= 0 THEN <<<<>>, <<>>>> ELSE <<Each(N("underline")) \o Each(N("overline")) \o Each(N("spelling-error")) \o Each(N("grammar-error")), Each(N("line-through"))>>
\* The emphasis marks of a text, whose row they take over, but for what tells of its letters.
SketchDots(got, frag, whole, letters, tint, Value(_)) ==
  LET isCombined == "upright" \in DOMAIN frag
      row == SelectSeq(whole, LAMBDA field : field[1] \notin {N("outlines"), N("tones"), N("spacing")})
      Of(place) ==
        LET own == [frag EXCEPT !.x = place[1], !.y = place[2], !.w = place[3], !.h = place[4]]
            wide == BidiAdvances(frag.dot.font, frag.dot.units)
            Dotted(field) ==
              CASE field[1] = N("quad") -> <<field[1], SketchPlace(got, frag.node, own)>> [] field[1] = N("size") -> <<field[1], SketchSize(own)>>
                [] field[1] = N("isTall") /\ isCombined -> <<field[1], N("true")>>
                [] field[1] = N("rise") -> <<field[1], CssNumberText(LayoutNum(frag.dot.font.rise))>>
                [] field[1] = N("color") -> <<field[1], tint>> [] field[1] = N("letters") -> <<field[1], QuoteJSONString(frag.dot.units)>>
                [] field[1] = N("advances") -> <<field[1], SketchNumbers([i \in DOMAIN wide |-> LayoutNum(wide[i])] \o <<>>)>> [] field[1] = N("font") -> <<field[1], QuoteJSONString(frag.dot.size \o <<32>> \o Value(N("font-weight")) \o <<32>> \o Value(N("font-style")))>> [] OTHER -> field
        IN SketchObject([i \in DOMAIN row |-> Dotted(row[i])] \o <<>>)
  IN IF "dot" \notin DOMAIN frag THEN <<>> ELSE IF frag.dot = Absent THEN <<>> ELSE LET places == IF isCombined THEN EmphasisPlaces(SketchUpright(frag), <<65532>>, 0) ELSE EmphasisPlaces(frag, letters, SketchGap(frag, Value)) IN [i \in DOMAIN places |-> Of(places[i])] \o <<>>
\* The space after each letter of a text.
SketchGap(frag, Value(_)) == LayoutLetterSpace(N("letter-spacing") :> Value(N("letter-spacing")), frag.font)
\* The shadows of a text and its lines, the last one first (CSS Text Decoration 3 §4). A blurred one covers what it can reach.
SketchTextShadows(got, frag, common, told, letters, solids, Value(_)) ==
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
                [] field[1] = N("size") -> <<field[1], SketchSize(cast)>> [] OTHER -> field
            fields == [k \in DOMAIN hazy |-> Cast(hazy[k])] \o <<>>
            lines == SketchLines(got, frag, fields, tint, <<Length(1), Length(2)>>, solids)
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
