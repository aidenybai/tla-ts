\* SVG images on canvases (SVG 2 §3 and §13). A vector image is [k "vector", width, height, bytes, view, params] until it's drawn, when its shapes become the operations of
\* a picture with as many pixels as it takes there. g is a layout of the image's own document, m the matrix to that picture, and image the picture.
\* What an address says after its hash, and the directive after that.
\* The view that an address asks for, its link parameters, and the time to start at (SVG 2 §16.3.2).
VectorAim(url) ==
  LET fragment == WebFrom(url, WebFirstOf(url, {35}, 1) + 1)
      at == FetchFind(fragment, N(":~:"), 1)
      Read(text) == WebUtf8Decode(WebPercentDecode(WebUtf8Encode(text)))
      parts == WebSplitOn(Read(IF at = 0 THEN fragment ELSE SubSeq(fragment, 1, at - 1)), 38)
      IsTime(part) == FetchStarts(part, N("t="))
      times == SelectSeq(parts, IsTime)
      span == WebSplitOn(WebFrom(times[1], IF FetchStarts(times[1], N("t=npt:")) THEN 7 ELSE 3), 44)[1]
      start == IF times = <<>> THEN Absent ELSE SmilClock(span)
  IN [view |-> SvgJoin(SelectSeq(parts, LAMBDA part : ~IsTime(part)), <<38>>), rest |-> IF at = 0 THEN <<>> ELSE Read(WebFrom(fragment, at + 3)), start |-> IF start = Absent THEN PosZero ELSE start]
CanvasVector(s, element, request, size) ==
  LET aim == VectorAim(WebFieldOr(request.data, "url", request.url))
      isHeld == WebIsConnected(s, element)
      own == IF isHeld THEN VectorOwn(s, element) ELSE <<>>
  IN [k |-> "vector", isDark |-> IF isHeld THEN CssIsDarkIn(CssReady(s, element), LayoutTarget(element)) ELSE FALSE, place |-> NumAdd(aim.start, IF request.data = Absent THEN PosZero ELSE WebFieldOr(request.data, "place", PosZero)), isStretched |-> ImageIsSvg(s, element), width |-> CanvasCeil(size[1]), height |-> CanvasCeil(size[2]), bytes |-> request.data.bytes, view |-> aim.view, params |-> VectorParams(CssTokensOf(aim.rest), LAMBDA name : Absent) @@ own]
\* The link parameters of an element, whose own properties have the values that they don't tell.
VectorOwn(s, element) ==
  LET ready == CssReady(s, element)
      Of(name) == CssComputed(ready.s, ready.cx, LayoutTarget(element), name)
      text == Of(N("link-parameters"))
  IN IF text = N("none") THEN <<>> ELSE VectorParams(CssTokensOf(text), LAMBDA name : CssTokensOf(Of(name)))
\* The concrete object size of an image (CSS Images 3 §4.3), where room is the default one, or Absent for none.
CanvasSize(request, room) ==
  LET data == request.data
      Dense(side) == IF side = Absent THEN Absent ELSE NumDiv(side, request.density)
      wide == Dense(data.width)
      high == Dense(data.height)
      ratio == data.ratio
      isWide == NumLess(NumDiv(room[1], room[2]), ratio)
  IN CASE wide # Absent /\ high # Absent -> <<wide, high>>
       [] wide # Absent /\ ratio # Absent -> <<wide, NumDiv(wide, ratio)>>
       [] high # Absent /\ ratio # Absent -> <<NumMul(high, ratio), high>>
       [] room = Absent -> Absent
       [] wide # Absent -> <<wide, room[2]>>
       [] high # Absent -> <<room[1], high>>
       [] ratio = Absent -> room
       [] OTHER -> IF isWide THEN <<room[1], NumDiv(room[1], ratio)>> ELSE <<NumMul(room[2], ratio), room[2]>>
\* The source of an image with its shapes drawn to a picture whose pixels are scale[1] by scale[2] to one of CSS, in a color space.
CanvasSolid(s, source, scale, space) ==
  LET Side(i) == IntegerMax(1, IntegerMin(16384, CanvasCeil(NumSub(NumMul(source.sides[i], scale[i]), PathSlack)))) IN
  IF source.image.k # "vector" THEN source ELSE [source EXCEPT !.image = VectorPicture(s, source.image, source.sides, Side(1), Side(2), space)]
\* The values that param() functions give to names (CSS Linked Parameters 1 §2), of which the last one counts.
VectorParams(tokens, Own(_)) ==
  LET Add(acc, token) ==
        LET read == IF token.t # "function" THEN Absent ELSE IF WebLower(token.v) # N("param") THEN Absent ELSE CssParamRead(token.args)
            value == IF read.value = Absent THEN Own(read.name) ELSE read.value
        IN IF read = Absent THEN acc ELSE IF value = Absent THEN acc
           ELSE IF (IF read.type.node = Empty THEN FALSE ELSE CssAll(read.type.node, CssNoSpace(value)) = Absent) THEN acc ELSE (read.name :> value) @@ acc
  IN WebFold(Add, <<>>, tokens)
\* The attributes that an SVG view specification or the name of a view sets on the root element (SVG 2 §16.3.2). Each is Absent where it says nothing.
VectorNamed(s, root, text) ==
  LET isSpec == FetchStarts(text, N("svgView("))
      views == IF isSpec THEN <<>> ELSE SelectSeq(WebDescendants(s, root), LAMBDA one : SvgIs(s, one, {N("view")}) /\ WebAttrOf(s, one, N("id")) = text)
      given == IF isSpec THEN VectorSpec(text) ELSE [name \in {N("viewBox"), N("preserveAspectRatio")} |-> IF views = <<>> THEN Absent ELSE WebAttrOrAbsent(s, views[1], name)]
      box == WebFieldOr(given, N("viewBox"), Absent)
  IN [name \in {N("viewBox"), N("preserveAspectRatio"), N("transform")} |-> IF name # N("viewBox") THEN WebFieldOr(given, name, Absent) ELSE IF box = Absent THEN Absent ELSE IF SvgBoxRead(box) = Absent THEN Absent ELSE box]
\* The attributes of a view specification, none for one with a space between them or with one of them twice.
VectorSpec(text) ==
  LET parts == IF text[Len(text)] # 41 THEN <<>> ELSE WebSplitOn(SubSeq(text, 9, Len(text) - 1), 59)
      Name(part) == SubSeq(part, 1, WebFirstOf(part, {40}, 1) - 1)
      names == [i \in DOMAIN parts |-> Name(parts[i])] \o <<>>
      isFit == \A i \in DOMAIN parts : names[i] \in {N("viewBox"), N("preserveAspectRatio"), N("transform"), N("zoomAndPan"), N("viewTarget")} /\ (IF parts[i] = <<>> THEN FALSE ELSE parts[i][Len(parts[i])] = 41) /\ \A k \in 1..(i - 1) : names[k] # names[i]
  IN IF ~isFit THEN <<>> ELSE WebFold(LAMBDA acc, part : (Name(part) :> SubSeq(part, Len(Name(part)) + 2, Len(part) - 1)) @@ acc, <<>>, parts)
\* The view box of a space segment (Media Fragments URI 1.0 §4.2.2), which is clipped to the image, or Absent for one that isn't valid.
VectorSpace(s, root, segment) ==
  LET sides == ImageVectorSides(s, root, <<>>)
      size == CanvasSize([data |-> sides, density |-> OneNum], <<NumFromInt(300), NumFromInt(150)>>)
      isShare == FetchStarts(segment, N("percent:"))
      words == WebSplitOn(IF isShare THEN WebFrom(segment, 9) ELSE IF FetchStarts(segment, N("pixel:")) THEN WebFrom(segment, 7) ELSE segment, 44)
      isWritten == Len(words) = 4 /\ \A i \in DOMAIN words : words[i] # <<>> /\ Range(words[i]) \subseteq 48..57
      n == [i \in 1..4 |-> StrToNum(words[i])] \o <<>>
      Sum(i) == NumAdd(n[i], n[i + 2])
      Told(i) == IF isShare THEN NumDiv(NumMul(n[i], size[IF i % 2 = 1 THEN 1 ELSE 2]), NumFromInt(100)) ELSE n[i]
      Limit(i) == IF i = 1 THEN sides.width ELSE sides.height
      IsPast(i) == IF isShare THEN NumLess(NumFromInt(100), Sum(i)) ELSE IF Limit(i) = Absent THEN FALSE ELSE ~NumLess(n[i], Limit(i))
      Clipped(i) == IF isShare THEN Told(i + 2) ELSE IF Limit(i) = Absent THEN n[i + 2] ELSE MathMin2(n[i + 2], NumSub(Limit(i), n[i]))
  IN IF ~isWritten \/ sides = Absent THEN Absent ELSE IF NumIsZero(n[3]) \/ NumIsZero(n[4]) \/ IsPast(1) \/ IsPast(2) THEN Absent
     ELSE SvgJoin([i \in 1..4 |-> CssNumberText(IF i < 3 THEN Told(i) ELSE Clipped(i - 2))] \o <<>>, <<32>>)
VectorLink(s, root, text) ==
  LET parts == WebSplitOn(text, 38)
      IsTime(part) == FetchStarts(part, N("t="))
      IsSpace(part) == FetchStarts(part, N("xywh="))
      isMedia == \A i \in DOMAIN parts : IsTime(parts[i]) \/ IsSpace(parts[i])
      Latest(acc, part) == LET box == IF IsSpace(part) THEN VectorSpace(s, root, WebFrom(part, 6)) ELSE Absent IN IF box = Absent THEN acc ELSE box
      named == VectorNamed(s, root, parts[1])
  IN IF isMedia THEN [named EXCEPT ![N("viewBox")] = WebFold(Latest, Absent, parts)] ELSE IF \A i \in 2..Len(parts) : IsTime(parts[i]) THEN named ELSE VectorNamed(s, root, text)
VectorViewed(s, root, text) ==
  LET link == VectorLink(s, root, text)
      Taken(state, name) == IF link[name] = Absent THEN state ELSE WebSetText(state, root, name, link[name]).s
  IN IF text = <<>> THEN s ELSE WebFold(Taken, s, <<N("viewBox"), N("preserveAspectRatio")>>)
\* A state where the document of an image is that of a page, whose layout its root fills. The page is the last one.
VectorHoused(s, vector, size) ==
  LET opened == VectorOpened(s, vector, size)
      id == Len(s.realms) + 1
      Sized(t, name, i) == WebSetText(t, opened.root, name, CssNumberText(size[i])).s
      sized == Sized(Sized(opened.s, N("width"), 1), N("height"), 2)
      cell == Alloc(sized, MakeObject(Null, "cell", [WebPageStart EXCEPT !.document = opened.doc, !.isInitial = FALSE]))
      s1 == [cell.s EXCEPT !.realms = Append(@, [s.realms[s.realmId] EXCEPT !.intrinsics = [@ EXCEPT !["WebAgent"] = cell.v.id]])]
  IN WebInPage(SetSlots(s1, opened.doc, [page |-> id]), id, LAMBDA t : [s |-> SkipFind(t, opened.doc)]).s
\* An image without a view box has one made from its sides (SVG 2 §8.13).
VectorBoxed(s, root) ==
  LET sides == ImageVectorSides(s, root, <<>>)
      isBare == IF WebAttrOrAbsent(s, root, N("viewBox")) # Absent \/ sides = Absent THEN FALSE ELSE sides.width # Absent /\ sides.height # Absent
  IN IF ~isBare THEN s ELSE WebSetText(s, root, N("viewBox"), N("0 0 ") \o CssNumberText(sides.width) \o <<32>> \o CssNumberText(sides.height)).s
\* Whether the painter can draw a vector image, by what its text has.
VectorIsPlain(bytes) == LET text == WebUtf8Decode(bytes) IN \A word \in {N("text-decoration"), N("text-shadow"), N("@font-face"), N("filter"), N("mask:"), N("mask-image"), N("<foreignObject")} : FetchFind(text, word, 1) = 0
\* Whether the painter can draw what an image element shows.
VectorIsRead(s, node) ==
  LET data == ImageOf(s, node).current.data IN
  IF data = Absent THEN TRUE ELSE IF data.isVector THEN VectorIsPlain(data.bytes) ELSE \E start \in {<<137, 80, 78, 71>>, <<255, 216, 255>>, N("GIF8")} : FetchStarts(data.bytes, start)
VectorMisses(ops) == \E i \in DOMAIN ops : LET paint == ops[i].paint IN CASE paint.k = "unknown" -> TRUE [] paint.k = "image" -> paint.image.k = "ops" /\ VectorMisses(paint.image.ops) [] OTHER -> FALSE
\* A document in an image shows only the pictures that its addresses hold themselves (SVG Integration §3.6).
VectorLoaded(s, doc) ==
  LET Load(acc, node) ==
        LET parsed == WebParseUrl(ImageSrcOr(acc, node), Empty)
            resource == IF ~parsed.ok THEN Absent ELSE IF parsed.url.scheme # N("data") THEN Absent ELSE WebResourceOf(parsed.url)
            address == WebWriteUrl(parsed.url)
            data == IF resource = Absent THEN Absent ELSE ImageData(acc, [bytes |-> resource.bytes, list |-> <<<<N("content-type"), resource.type>>>>], address)
        IN IF data = Absent THEN acc ELSE SetSlots(acc, node, [image |-> [ImageOf(acc, node) EXCEPT !.current = [@ EXCEPT !.state = "complete", !.url = address, !.data = [isShared |-> TRUE] @@ data]]])
  IN WebFold(Load, s, SelectSeq(WebDescendants(s, doc), LAMBDA one : ImageIs(s, one)))
\* What an image element draws. The painter reads the pixels of its picture, and a canvas needs them here.
VectorImage(g, node, view, m, image) ==
  LET own == ImageOf(g.s, node).current
      request == FilmFaced(g, LayoutTarget(node), own)
      data == request.data
      isInk == "isInk" \in DOMAIN image
      room == <<ShapeExtent(g, node, N("width"), view), ShapeExtent(g, node, N("height"), view)>>
      aspect == SvgAspectSeen(g.s, node)
      size == SketchFitted(request, room, SketchAspect(aspect)[1])
      corner == <<ShapeSide(g, node, <<120>>, view), ShapeSide(g, node, <<121>>, view)>>
      Share(i) == IF aspect[1] < 2 THEN 0 ELSE IF i = 1 THEN (aspect[1] - 2) % 3 ELSE (aspect[1] - 2) \div 3
      At(i) == NumAdd(corner[i], NumDiv(NumMul(NumSub(room[i], size[i]), NumFromInt(Share(i))), NumFromInt(2)))
      Low(i) == MathMax2(corner[i], At(i))
      High(i) == MathMin2(NumAdd(corner[i], room[i]), NumAdd(At(i), size[i]))
      Scale(i) == MathHypot(<<m.m[4 * i - 3], m.m[4 * i - 2]>>)
      natural == ImageSizeOf(data, OneNum)
      Whole(n) == IntegerMax(1, CanvasCeil(n))
      vector == CanvasVector(g.s, node, request, size) @@ (IF isInk THEN [isInk |-> TRUE] ELSE <<>>)
      picture == IF data.isVector THEN CanvasSolid(g.s, [image |-> vector, sides |-> size], <<Scale(1), Scale(2)>>, image.space).image
                 ELSE IF isInk THEN CanvasImage(Whole(natural.width), Whole(natural.height), CanvasPlain) ELSE PictureDecode(data.bytes)
      pixels == <<NumFromInt(picture.width), NumFromInt(picture.height)>>
      placed == MatrixTimes(m, MatrixTimes(MatrixMove(At(1), At(2), PosZero), MatrixScale(NumDiv(size[1], pixels[1]), NumDiv(size[2], pixels[2]), OneNum)))
      paint == [k |-> "image", image |-> picture, inverse |-> MatrixInverse(placed), repeats |-> <<FALSE, FALSE>>, isCut |-> FALSE, frame |-> <<PosZero, PosZero, pixels[1], pixels[2]>>]
      told == CASE ~isInk -> paint [] ~VectorIsRead(g.s, node) -> [k |-> "unknown", what |-> N("a picture in an SVG image")] [] data.isVector -> paint [] OTHER -> [source |-> SketchUrl(request)] @@ paint
      isEmpty == \E i \in 1..2 : ~NumLess(PosZero, room[i]) \/ (IF data = Absent THEN TRUE ELSE ~NumLess(PosZero, size[i]))
  IN IF data = Absent \/ isEmpty \/ CanvasIsFlat(m) THEN <<>> ELSE IF (IF isInk THEN FALSE ELSE picture = Absent) THEN <<>>
     ELSE VectorDraw(CanvasBoxShape(m, Low(1), Low(2), NumSub(High(1), Low(1)), NumSub(High(2), Low(2))), told, OneNum)
\* The picture of a vector image for a viewport of some size, whose media queries and viewport units are of that.
\* An image's document at a time of its animations.
VectorPlayed(s, doc, place) ==
  LET movers == SelectSeq(WebDescendants(s, doc), LAMBDA one : SmilIs(s, one))
      Paged(t, page) == SetSlots(t, doc, [page |-> page])
      begun == SetSlots(Paged(s, s.realmId), doc, [smilAt |-> NumSub(SmilFrame(s), place)])
  IN IF movers = <<>> THEN s ELSE Paged(SmilEntered(begun, movers), 0)
VectorOpened(s, vector, size) ==
  LET read == XmlParseDocument(s, WebUtf8Decode(vector.bytes), N("image/svg+xml"), <<>>)
      root == WebDocumentElement(read.s, read.v)
      aimed == SelectSeq(WebDescendants(read.s, read.v), LAMBDA one : vector.view # <<>> /\ WebIs(read.s, one, "Element") /\ WebAttrOr(read.s, one, N("id"), <<>>) = vector.view)
      viewed == VectorViewed(VectorBoxed(read.s, root), root, vector.view)
      \* An image element places the picture itself (SVG 2 §12.3).
      placed == IF vector.isStretched THEN WebSetText(viewed, root, N("preserveAspectRatio"), N("none")).s ELSE viewed
      s1 == SetSlots(VectorLoaded(placed, read.v), read.v, [sides |-> size, params |-> vector.params, isDark |-> vector.isDark, pointed |-> IF aimed = <<>> THEN Null ELSE aimed[1]])
  IN [s |-> VectorPlayed(s1, read.v, vector.place),
      doc |-> read.v, root |-> root, turns |-> IF vector.view = <<>> THEN Absent ELSE VectorLink(viewed, root, vector.view)[N("transform")]]
VectorPicture(s, vector, size, width, height, space) ==
  LET opened == VectorOpened(s, vector, size)
      root == opened.root
      ready == CssReadyFor(opened.s, root, {})
      g == [s |-> ready.s, cx |-> ready.cx, frags |-> <<>>, own |-> <<>>, doc |-> opened.doc]
      turns == opened.turns
      turned == IF turns = Absent THEN Absent ELSE SvgParseTransforms(turns)
      shown == ShapeViewport(g.s, root, size)
      port == IF turned = Absent \/ shown.m = Absent THEN shown ELSE [shown EXCEPT !.m = WebFold(LAMBDA m, one : MatrixTimes(m, one.matrix), @, turned)]
      scale == MatrixScale(NumDiv(NumFromInt(width), size[1]), NumDiv(NumFromInt(height), size[2]), OneNum)
      image == CanvasImage(width, height, [CanvasPlain EXCEPT !.space = space]) @@ (IF "isInk" \in DOMAIN vector THEN [isInk |-> TRUE] ELSE <<>>)
      Ground(name) == CssComputed(g.s, g.cx, LayoutTarget(root), name)
      ink == CssColorOfText(Ground(N("background-color")), (CssChannelKey(N("currentcolor")) :> CssColorOfText(Ground(N("color")), CssAbsolute)) @@ CssAbsolute)
      ground == IF NumIsZero(CanvasAlphaOf(ink)) THEN <<>> ELSE VectorDraw(CanvasBoxShape(MatrixIdentity, PosZero, PosZero, NumFromInt(width), NumFromInt(height)), [k |-> "color", c |-> CanvasPixelOf(ink, image)], OneNum)
  IN IF Ground(N("background-image")) # N("none") THEN WebStopWhere("a canvas with an SVG image that has a background image")
     ELSE [image EXCEPT !.ops = ground \o (IF port.m = Absent THEN <<>> ELSE VectorKids(g, root, port.view, MatrixTimes(scale, port.m), {}, image))]
VectorKids(g, node, view, m, users, image) ==
  LET Kid(kid) == LET own == ShapeOwn(g, kid, view) IN IF own.m = Absent THEN <<>> ELSE VectorOps(g, kid, own.view, MatrixTimes(m, own.m), users, image) IN
  ConcatMap(ShapeKids(g, node), Kid)
VectorNumber(g, node, name) == LET ts == CssTokensOf(ShapeValue(g, node, name)) IN IF ts[1].t = "percentage" THEN NumDiv(StrToNum(ts[1].raw), NumFromInt(100)) ELSE StrToNum(ts[1].raw)
VectorDraw(shape, paint, alpha) ==
  IF paint = Absent \/ shape.box = Absent THEN <<>>
  ELSE <<[k |-> "draw", shape |-> shape, paint |-> paint, alpha |-> alpha, way |-> N("source-over"), clips |-> <<>>, shadow |-> Absent, filters |-> <<>>, reach |-> shape.box, isSmooth |-> TRUE]>>
\* What an element draws, whose own transforms are in m already.
VectorOps(g, node, view, m, users, image) ==
  LET local == ShapeLocal(g.s, node)
      pieces == ShapePieces(g, node, view)
      filled == VectorDraw(CanvasFillShape(PathMappedAll(m, pieces), ShapeValue(g, node, N("fill-rule")) = N("evenodd")), VectorPaint(g, node, view, m, N("fill"), image), VectorNumber(g, node, N("fill-opacity")))
      isFixed == ShapeIsFixed(g, node)
      stroke == CanvasStrokeShape(PathMappedAll(m, pieces), ShapeStroke(g, node, view), IF isFixed THEN MatrixIdentity ELSE m)
      stroked == IF ~ShapeIsStroked(g, node) THEN <<>> ELSE VectorDraw(stroke, VectorPaint(g, node, view, m, N("stroke"), image), VectorNumber(g, node, N("stroke-opacity")))
      isHidden == ShapeValue(g, node, N("visibility")) # N("visible")
      box == CanvasBoxShape(MatrixIdentity, PosZero, PosZero, NumFromInt(image.width), NumFromInt(image.height))
      frame == CanvasBoxShape(m, view[1], view[2], PosZero, PosZero)
      ops == CASE local \in ShapeGeometry -> IF isHidden THEN <<>> ELSE ConcatMap(VectorOrder(g, node), LAMBDA part : IF part = N("fill") THEN filled ELSE IF part = N("stroke") THEN stroked ELSE VectorMarkers(g, node, view, m, users, image))
               [] local \in ShapeGroups -> VectorKids(g, node, view, m, users, image)
               [] local = N("use") -> VectorUse(g, node, view, m, users, image)
               [] local = N("text") -> TextInks(g, TextShapes(g, node, view), view, m, MatrixIdentity, image)
               [] local = N("foreignObject") /\ LayoutKids(g.s, node) = <<>> -> <<>>
               [] local = N("image") -> IF isHidden THEN <<>> ELSE VectorImage(g, node, view, m, image)
               [] OTHER -> WebStopWhere("a canvas with an SVG image of a foreignObject")
      opacity == MathMax2(PosZero, MathMin2(OneNum, VectorNumber(g, node, N("opacity"))))
      clips == VectorClips(g, node, view, m, {})
      Layer(inner) == [k |-> "image", image |-> [image EXCEPT !.ops = inner], inverse |-> MatrixIdentity, repeats |-> <<FALSE, FALSE>>, isCut |-> FALSE, frame |-> <<PosZero, PosZero, NumFromInt(image.width), NumFromInt(image.height)>>]
      filter == ShapeValue(g, node, N("filter"))
      isFiltered == filter # N("none") /\ ("isInk" \notin DOMAIN image \/ "isVeil" \in DOMAIN image)
      filtered == IF isFiltered THEN VectorFiltered(g, node, view, m, filter, VectorDraw(box, Layer(ops), OneNum), image) ELSE ops
      clipped == IF clips = <<>> THEN filtered ELSE [i \in DOMAIN filtered |-> [filtered[i] EXCEPT !.clips = @ \o clips]] \o <<>>
      layer == Layer(clipped)
      masks == VectorMasks(g, node, ShapeValue(g, node, N("mask-image")))
      isMasked == Range(masks) \ {Null} # {} /\ Range(masks) \cap users = {}
      isLocal == Len(masks) < 2 /\ \A i \in DOMAIN masks : masks[i] # Null \/ (LET url == ShapeUrl(ShapeValue(g, node, N("mask-image"))) IN IF url = <<>> THEN FALSE ELSE url[1] = 35)
      isPlain == (filter = N("none") \/ isFiltered) /\ isLocal /\ (~isMasked \/ "isInk" \in DOMAIN image)
      Masked(op) == [veil |-> VectorMask(g, ShapeBoxIn(g, node, view, MatrixIdentity, ShapeHow), masks[1], ShapeValue(g, node, N("mask-mode")), view, m, users, image)] @@ op
  IN IF ops = <<>> /\ ~isFiltered THEN <<>> ELSE IF isPlain /\ isMasked THEN LET drawn == VectorDraw(box, layer, opacity) IN [i \in DOMAIN drawn |-> Masked(drawn[i])] \o <<>> ELSE IF ~isPlain THEN WebStopWhere("a canvas with an SVG image that has filters or masks") ELSE IF opacity = OneNum THEN clipped ELSE VectorDraw(box, layer, opacity)
\* A group of operations under the filters of an element. One that refers to no filter element does nothing at all (Filter Effects 1 §5.1).
VectorFiltered(g, node, view, m, text, drawn, image) ==
  LET tokens == CssNoSpace(CssTokensOf(text))
      urls == FilterUrls(text)
      found == [i \in DOMAIN urls |-> FilterElement(g, node, urls[i])] \o <<>>
      own == ShapeBoxIn(g, node, view, MatrixIdentity, ShapeHow)
      box == IF own = Absent THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE own
      filters == [i \in DOMAIN urls |-> CanvasGraph(g, found[i], m, view, box, image)] \o <<>>
      isFlat == NumIsZero(m.m[2]) /\ NumIsZero(m.m[5]) /\ ~NumIsZero(m.m[1]) /\ ~NumIsZero(m.m[6])
      space == [matrix |-> m, whole |-> m.m, view |-> view, box |-> box, isFlat |-> isFlat]
      ink == [k |-> "filtered", text |-> text, axes |-> <<m.m[1], m.m[2], m.m[5], m.m[6]>>, references |-> [i \in DOMAIN found |-> FilterReferenceIn(g, found[i], space)] \o <<>>, ops |-> drawn[1].paint.image.ops]
  IN IF \E i \in DOMAIN found : found[i] = Null THEN drawn[1].paint.image.ops
     ELSE IF "isVeil" \in DOMAIN image THEN <<[drawn[1] EXCEPT !.paint = ink]>>
     ELSE IF Len(tokens) # Len(urls) \/ ~isFlat THEN WebStopWhere("a canvas with an SVG image that has filter functions or a turned filter")
     ELSE [i \in DOMAIN drawn |-> [drawn[i] EXCEPT !.filters = filters, !.reach = CanvasReach(drawn[i].shape, filters, Absent)]] \o <<>>
\* The mask elements that the layers of a mask name, with Null for a layer that names none.
VectorMasks(g, node, text) ==
  LET layers == CssCommas(CssTokensOf(text))
      Of(layer) == LET url == ShapeUrl(CssRawText(CssNoSpace(layer))) IN IF url = <<>> \/ node.type = "pseudo" THEN Null ELSE LET mask == ShapeReferent(g.s, node, url) IN IF ShapeLocal(g.s, mask) = N("mask") THEN mask ELSE Null
  IN IF text = N("none") THEN <<>> ELSE [i \in DOMAIN layers |-> Of(layers[i])] \o <<>>
\* What a mask element shows for an element with a bounding box (CSS Masking 1 §6), where a mask in itself masks nothing.
VectorMask(g, own, mask, mode, view, m, users, image) ==
  LET Given(name, default) == SmilSeenOr(g.s, mask, name, default)
      isBoxed == Given(N("maskUnits"), <<>>) # N("userSpaceOnUse")
      room == IF isBoxed THEN <<OneNum, OneNum>> ELSE view
      At(name, default) == LET length == SvgParseLength(Given(name, default)) IN ShapeMeasured(g, mask, length.n, length.unit, ShapeBase(name, room))
      unit == MatrixTimes(m, VectorUnit(own))
  IN [region |-> CanvasBoxShape(IF isBoxed THEN unit ELSE m, At(<<120>>, N("-10%")), At(<<121>>, N("-10%")), At(N("width"), N("120%")), At(N("height"), N("120%"))),
      isLight |-> mode = N("luminance") \/ (mode = N("match-source") /\ ShapeValue(g, mask, N("mask-type")) # N("alpha")),
      ops |-> VectorKids(g, mask, view, IF Given(N("maskContentUnits"), <<>>) = N("objectBoundingBox") THEN unit ELSE m, users \cup {mask}, image)]
\* What a use element shows, which inherits from it (SVG 2 §5.5.3). A symbol and an svg element clip what is out of their viewport.
\* Rules see no element above the one it shows, whose document they are of (SVG 2 §5.5.3).
VectorInstance(g, node, of) ==
  LET inner == Range(WebInclusiveDescendants(g.s, of))
      borne == WebRemember(g.s, of, [parent |-> O(g.s, of).slots.doc, borne |-> node])
  IN [g EXCEPT !.s = borne, !.cx.known = [target \in {one \in DOMAIN g.cx.known : one.node \notin inner} |-> g.cx.known[target]] @@ <<>>]
VectorUse(g, node, view, m, users, image) ==
  LET use == ShapeUse(g, node, view, users)
      inside == [context |-> [g |-> g, node |-> node, view |-> view, m |-> m]] @@ VectorInstance(g, node, use.of)
      within == users \cup {node}
      whole == MatrixTimes(m, use.m)
      kids == VectorKids(inside, use.of, use.view, whole, within, image)
      isOpen == ShapeValue(inside, use.of, N("overflow-x")) = N("visible")
  IN IF use = Absent THEN <<>> ELSE IF use.port = Absent THEN VectorOps(inside, use.of, use.view, whole, within, image)
     ELSE IF isOpen THEN kids ELSE VectorCut(kids, MatrixTimes(m, use.port.m), use.port.size)
\* The shapes that clip an element. Where the shapes of a clipPath have clips too, or rules of their own, they are a shape of any of some parts,
\* each a list of shapes that all hold its points. Within has the clipPath elements that the reference is in.
VectorClips(g, node, view, m, within) ==
  LET text == ShapeValue(g, node, N("clip-path"))
      clip == IF text = N("none") THEN Null ELSE ShapeReferent(g.s, node, ShapeUrl(text))
      own == ShapeBoxIn(g, node, view, MatrixIdentity, ShapeHow)
      isBoxed == SmilSeen(g.s, clip, N("clipPathUnits")) = N("objectBoundingBox")
      inner == MatrixTimes(IF isBoxed THEN MatrixTimes(m, VectorUnit(own)) ELSE m, ShapeTurn(g, clip, view))
      kids == ShapeKids(g, clip)
      Turned(kid) == MatrixTimes(inner, ShapeTurn(g, kid, view))
      Pieces(kid) == PathMappedAll(Turned(kid), TextOrShape(g, kid, view))
      Rule(kid) == ShapeValue(g, kid, N("clip-rule"))
      isFlat == \A kid \in Range(kids) : ShapeValue(g, kid, N("clip-path")) = N("none") /\ Rule(kid) = Rule(kids[1])
      Part(kid) == <<CanvasFillShape(Pieces(kid), Rule(kid) = N("evenodd"))>> \o VectorClips(g, kid, view, Turned(kid), within \cup {clip})
      basic == RimClipped(g, node, view, text, OneNum)
  IN IF text = N("none") THEN <<>> ELSE IF ShapeUrl(text) = <<>> THEN <<CanvasFillShape(PathMappedAll(m, basic.pieces), basic.isEvenOdd)>> ELSE IF ShapeLocal(g.s, clip) # N("clipPath") \/ clip \in within THEN <<>>
     ELSE (IF isFlat THEN <<CanvasFillShape(ConcatMap(kids, Pieces), IF kids = <<>> THEN FALSE ELSE Rule(kids[1]) = N("evenodd"))>> ELSE <<[any |-> [i \in DOMAIN kids |-> Part(kids[i])] \o <<>>]>>) \o VectorClips(g, clip, view, m, within \cup {clip})
VectorUnit(box) == MatrixTimes(MatrixMove(box[1], box[2], PosZero), MatrixScale(NumSub(box[3], box[1]), NumSub(box[4], box[2]), OneNum))
\* Paints (§13.2). Absent paints nothing.
VectorPaint(g, node, view, m, name, image) ==
  LET text == ShapeValue(g, node, name)
      ink == CssColorOfText(ShapeValue(g, node, N("color")), CssAbsolute)
      Colored(words) == CanvasPixelOf(CssColorOfText(words, (CssChannelKey(N("currentcolor")) :> ink) @@ CssAbsolute), image)
      url == ShapeUrl(text)
      server == ShapeReferent(g.s, node, url)
      kind == ShapeLocal(g.s, server)
      \* A reference to nothing that paints leaves the color after it, or none (SVG 2 §13.2).
      rest == CssTrim(Tail(CssTokensOf(text)))
      IsFlat(kinds) == CanvasIsFlat(VectorTurn(g, VectorServers(g, server, kinds, <<>>), view))
      context == g.context
  IN CASE text = N("none") -> Absent
       \* The paints of the element that refers to this one (§13.2).
       [] text \in {N("context-fill"), N("context-stroke")} -> IF "context" \notin DOMAIN g THEN Absent ELSE VectorPaint(context.g, context.node, context.view, context.m, IF text = N("context-fill") THEN N("fill") ELSE N("stroke"), image)
       [] url = <<>> -> [k |-> "color", c |-> Colored(text)]
       [] kind \in VectorGradients /\ ~IsFlat(VectorGradients) -> VectorGradient(g, node, server, view, m, image)
       [] kind = N("pattern") /\ ~IsFlat({kind}) -> VectorPattern(g, node, server, view, m, image)
       [] rest = <<>> \/ CssRawText(rest) = N("none") -> Absent
       [] OTHER -> [k |-> "color", c |-> Colored(CssRawText(rest))]
VectorGradients == {N("linearGradient"), N("radialGradient")}
\* The value that the first of some paint servers gives to an attribute.
VectorAsked(g, chain, name, default) == LET found == SelectSeq(chain, LAMBDA one : SmilSeen(g.s, one, name) # Absent) IN IF found = <<>> THEN default ELSE SmilSeen(g.s, found[1], name)
VectorTurn(g, chain, view) == LET found == SelectSeq(chain, LAMBDA one : ShapeValue(g, one, N("transform")) # N("none")) IN IF found = <<>> THEN MatrixIdentity ELSE ShapeTurn(g, found[1], view)
\* Patterns (§14.3), as images whose tiles have about as many pixels as they take in the picture. The tile's corner is where its content starts.
VectorPattern(g, node, server, view, m, image) ==
  LET chain == VectorServers(g, server, {N("pattern")}, <<>>)
      Asked(name, default) == VectorAsked(g, chain, name, default)
      isBoxed == Asked(N("patternUnits"), <<>>) # N("userSpaceOnUse")
      isShared == Asked(N("patternContentUnits"), <<>>) = N("objectBoundingBox")
      own == ShapeBoxIn(g, TextOwner(g, node), view, MatrixIdentity, ShapeHow)
      At(name) == LET length == SvgParseLength(Asked(name, N("0"))) IN ShapeMeasured(g, server, length.n, length.unit, ShapeBase(name, IF isBoxed THEN <<OneNum, OneNum>> ELSE view))
      unit == VectorUnit(own)
      corner == IF isBoxed THEN PathMapped(unit, <<At(<<120>>), At(<<121>>)>>) ELSE <<At(<<120>>), At(<<121>>)>>
      size == IF isBoxed THEN <<NumMul(At(N("width")), NumSub(own[3], own[1])), NumMul(At(N("height")), NumSub(own[4], own[2]))>> ELSE <<At(N("width")), At(N("height"))>>
      whole == MatrixTimes(MatrixTimes(m, VectorTurn(g, chain, view)), MatrixMove(corner[1], corner[2], PosZero))
      Pixels(i) == IntegerMax(1, IntegerMin(4096, CanvasCeil(NumSub(NumMul(size[i], MathHypot(<<whole.m[4 * i - 3], whole.m[4 * i - 2]>>)), PathSlack))))
      scale == MatrixScale(NumDiv(NumFromInt(Pixels(1)), size[1]), NumDiv(NumFromInt(Pixels(2)), size[2]), OneNum)
      boxes == SelectSeq(chain, LAMBDA one : SvgBoxOf(g.s, one) # Absent)
      holders == SelectSeq(chain, LAMBDA one : ShapeKids(g, one) # <<>>)
      port == IF boxes = <<>> THEN [m |-> IF isShared THEN MatrixScale(NumSub(own[3], own[1]), NumSub(own[4], own[2]), OneNum) ELSE MatrixIdentity, view |-> view] ELSE ShapeViewport(g.s, boxes[1], size)
      tile == [image EXCEPT !.width = Pixels(1), !.height = Pixels(2)]
      isNone == ((isBoxed \/ (isShared /\ boxes = <<>>)) /\ ShapeIsEmpty(own)) \/ holders = <<>> \/ ~(NumLess(PosZero, size[1]) /\ NumLess(PosZero, size[2]))
  IN IF isNone THEN Absent ELSE IF port.m = Absent \/ CanvasIsFlat(whole) THEN Absent
     ELSE [k |-> "image", image |-> [tile EXCEPT !.ops = VectorKids(g, holders[1], port.view, MatrixTimes(scale, port.m), {}, tile)], inverse |-> MatrixTimes(scale, MatrixInverse(whole)),
           repeats |-> <<TRUE, TRUE>>, isCut |-> TRUE, frame |-> <<PosZero, PosZero, NumFromInt(Pixels(1)), NumFromInt(Pixels(2))>>]
VectorGradient(g, node, server, view, m, image) ==
  LET chain == VectorServers(g, server, VectorGradients, <<>>)
      Asked(name, default) == VectorAsked(g, chain, name, default)
      isBoxed == Asked(N("gradientUnits"), N("objectBoundingBox")) # N("userSpaceOnUse")
      own == ShapeBoxIn(g, TextOwner(g, node), view, MatrixIdentity, ShapeHow)
      room == IF isBoxed THEN <<OneNum, OneNum>> ELSE view
      At(name, default) == LET length == SvgParseLength(Asked(name, default)) IN ShapeMeasured(g, server, length.n, length.unit, ShapeBase(name, room))
      whole == MatrixTimes(IF isBoxed THEN MatrixTimes(m, VectorUnit(own)) ELSE m, VectorTurn(g, chain, view))
      holders == SelectSeq(chain, LAMBDA one : VectorStops(g, one) # <<>>)
      Stop(acc, one) ==
        LET words == WebStrip(SmilSeenOr(g.s, one, N("offset"), N("0")))
            isShare == IF words = <<>> THEN FALSE ELSE words[Len(words)] = 37
            n == WebParseFloat(words)
            at == MathMin2(OneNum, MathMax2(IF acc = <<>> THEN PosZero ELSE acc[Len(acc)].at, IF n = Absent THEN PosZero ELSE IF isShare THEN NumDiv(n, NumFromInt(100)) ELSE n))
            color == CssColorOfText(ShapeValue(g, one, N("stop-color")), (CssChannelKey(N("currentcolor")) :> CssColorOfText(ShapeValue(g, one, N("color")), CssAbsolute)) @@ CssAbsolute)
        IN Append(acc, [at |-> at, c |-> CanvasChannels(color, image.space), alpha |-> NumMul(CanvasAlphaOf(color), VectorNumber(g, one, N("stop-opacity")))])
      stops == IF holders = <<>> THEN <<>> ELSE WebFold(Stop, <<>>, VectorStops(g, holders[1]))
      isLinear == ShapeLocal(g.s, server) = N("linearGradient")
      half == N("50%")
      cx == Asked(N("cx"), half)
      cy == Asked(N("cy"), half)
      from == IF isLinear THEN <<At(N("x1"), N("0%")), At(N("y1"), N("0%"))>> ELSE <<At(N("fx"), cx), At(N("fy"), cy)>>
      to == IF isLinear THEN <<At(N("x2"), N("100%")), At(N("y2"), N("0%"))>> ELSE <<At(N("cx"), half), At(N("cy"), half)>>
      isFlat == isBoxed /\ ShapeIsEmpty(own)
      last == stops[Len(stops)]
      spread == Asked(N("spreadMethod"), N("pad"))
  IN IF stops = <<>> \/ isFlat THEN Absent
     ELSE IF isLinear /\ from = to THEN [k |-> "color", c |-> CanvasMultiplied(last.c, last.alpha)]
     ELSE [k |-> IF isLinear THEN "linear" ELSE "radial", from |-> from, to |-> to, start |-> IF isLinear THEN PosZero ELSE At(N("fr"), N("0%")), end |-> IF isLinear THEN PosZero ELSE At(<<114>>, half), stops |-> stops, spread |-> IF spread \in {N("reflect"), N("repeat")} THEN spread ELSE N("pad"), inverse |-> MatrixInverse(whole)]
\* A paint server with the ones that it takes attributes and content from.
VectorServers(g, server, kinds, acc) ==
  LET at == SvgHref(g.s, server)
      href == IF at = 0 THEN WebAttrOrAbsent(g.s, server, N("href")) ELSE O(g.s, server).slots.attrs[at].value
      next == IF href = Absent THEN Null ELSE ShapeReferent(g.s, server, href)
  IN IF server \in Range(acc) THEN acc ELSE IF ShapeLocal(g.s, next) \notin kinds THEN Append(acc, server) ELSE VectorServers(g, next, kinds, Append(acc, server))
VectorStops(g, server) == SelectSeq(WebChildren(g.s, server), LAMBDA one : SvgIs(g.s, one, {N("stop")}))
