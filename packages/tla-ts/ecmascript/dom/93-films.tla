\* Moving images (CSS Image Animation 1). A page's films has the time of its last frame, and for each target and the address of a moving image that it
\* shows [way, start, held]: its image-animation, when it started, and how far it got where it's paused. Null and an address have what runs normally.
FilmStart == [now |-> PosZero, seen |-> <<>>]
FilmPngMoves(bytes, at) ==
  LET size == ImageBig(bytes, at + 1, 3)
      name == SubSeq(bytes, at + 4, at + 7)
  IN IF at + 8 + size > Len(bytes) \/ name = N("IDAT") THEN FALSE ELSE name = N("acTL") \/ FilmPngMoves(bytes, at + 12 + size)
\* The frames of an image that has several, as StillScan gives them, or Absent.
FilmOf(data) ==
  LET bytes == data.bytes
      kind == IF FetchStarts(bytes, N("GIF8")) THEN "gif" ELSE IF FetchStarts(bytes, <<137, 80, 78, 71>>) THEN IF FilmPngMoves(bytes, 9) THEN "png" ELSE "none" ELSE IF WebpIsFile(bytes) THEN "webp" ELSE "none"
      seen == IF kind = "none" THEN Absent ELSE StillScan(kind, bytes, TRUE)
  IN IF data.isVector \/ seen = Absent THEN Absent ELSE IF Len(seen.frames) < 2 THEN Absent ELSE [kind |-> kind] @@ seen
FilmMoves(data) == IF data.isVector THEN \E word \in {N("<animate"), N("<set")} : FetchFind(data.bytes, word, 1) # 0 ELSE FilmOf(data) # Absent
\* Notes a page that has a moving image, whose frames keep its films from then on.
FilmNoted(s, data) ==
  IF data = Absent THEN s ELSE IF s.realmId \in Range(WebState(s).filming) THEN s ELSE IF ~FilmMoves(data) THEN s ELSE SetWebState(s, [filming |-> Append(WebState(s).filming, s.realmId)])
\* Whether :animated-image matches an element (§3).
FilmMatches(s, element) ==
  LET holder == IF ImageIs(s, element) THEN element ELSE IF WebIsHtml(s, element, WebLoaders) THEN EmbedPicture(s, element) ELSE Null
      data == IF holder = Null THEN Absent ELSE ImageOf(s, holder).current.data
  IN data # Absent /\ (IF data = Absent THEN FALSE ELSE FilmMoves(data))

FilmNames == <<N("background-image"), N("border-image-source"), N("mask-image"), N("list-style-image"), N("content")>>
\* The moving images that a target shows, as [key, way].
FilmAsks(got, target) ==
  LET element == target.node
      isElement == target.pseudo = <<>>
      Told(one, name) == CssComputed(got.s, got.cx, one, name)
      own == IF ~isElement THEN Null ELSE IF ImageIs(got.s, element) THEN element ELSE IF WebIsHtml(got.s, element, WebLoaders) THEN EmbedPicture(got.s, element) ELSE Null
      poster == IF ~isElement THEN Absent ELSE IF WebIsHtml(got.s, element, {N("video")}) THEN MediaPosterShown(got.s, element) ELSE Absent
      \* An image in place of a box's content is a box of its own.
      mark == Len(target.pseudo) - Len(N("::-image"))
      holder == IF mark < 0 THEN target ELSE IF WebFrom(target.pseudo, mark + 1) = N("::-image") THEN [target EXCEPT !.pseudo = SubSeq(@, 1, mark)] ELSE target
      root == [node |-> WebDocumentElement(got.s, got.doc), pseudo |-> <<>>]
      \* The canvas shows the background of the body in the root element's way (§2).
      isGround == isElement /\ element = WebTrueBody(got.s, got.doc) /\ Told(root, N("background-image")) = N("none") /\ Told(root, N("background-color")) = N("rgba(0, 0, 0, 0)")
                  /\ \A one \in {target, root} : Told(one, N("contain")) = N("none")
      Layer(name, layer) ==
        LET parts == CssNoSpace(layer)
            image == IF Len(parts) # 1 THEN Absent ELSE StandImage(parts[1])
        IN IF image = Absent THEN <<>> ELSE IF image.k # "image" THEN <<>> ELSE <<[name |-> name] @@ StandRequest(got, image)>>
      Drawn(name) == LET text == Told(IF name = N("content") THEN holder ELSE target, name) IN IF FetchFind(text, N("url("), 1) = 0 THEN <<>> ELSE ConcatMap(CssCommas(CssTokensOf(text)), LAMBDA layer : Layer(name, layer))
      requests == (IF own = Null THEN <<>> ELSE <<[name |-> N("src")] @@ ImageOf(got.s, own).current>>) \o (IF poster = Absent THEN <<>> ELSE <<[name |-> N("poster"), url |-> poster.url, data |-> poster]>>) \o ConcatMap(FilmNames, Drawn)
      moving == SelectSeq(requests, LAMBDA one : IF one.data = Absent THEN FALSE ELSE FilmMoves(one.data))
  IN [i \in DOMAIN moving |-> [key |-> <<target, moving[i].url>>, way |-> Told(IF isGround /\ moving[i].name = N("background-image") THEN root ELSE target, N("image-animation"))]] \o <<>>
\* How far an animation is at a time.
FilmPlace(film, now) == IF film.way \in {N("normal"), N("running")} THEN NumSub(now, film.start) ELSE film.held
FilmsRun(s) == WebFold(LAMBDA t, id : IF WebPageAt(t, id).isClosed THEN t ELSE WebInPage(t, id, LAMBDA u : [s |-> FilmsPage(u)]).s, s, WebState(s).filming)
FilmsPage(s) ==
  LET doc == WebPage(s).document
      root == WebDocumentElement(s, doc)
      got == ViewOf(CssReadyFor(s, root, LayoutTrees(s, root)).s, root)
      now == WebNowNumber(s)
      old == WebPage(s).films.seen
      shown == SelectSeq(got.frags, LAMBDA one : one.node # Null /\ one.k # "text")
      targets == SetToSeqFrom({LayoutTarget(shown[i].node) : i \in DOMAIN shown}, <<>>)
      asks == ConcatMap(targets, LAMBDA target : FilmAsks(got, target))
      Next(seen, ask) ==
        LET group == <<Null, ask.key[2]>>
            start == IF group \in DOMAIN old THEN old[group].start ELSE now
            before == IF ask.key \in DOMAIN old THEN old[ask.key] ELSE [way |-> N("stopped"), start |-> now, held |-> PosZero]
            place == FilmPlace(before, now)
            film == CASE ask.way = N("normal") -> [way |-> ask.way, start |-> start, held |-> PosZero]
                      [] ask.way = N("running") -> [way |-> ask.way, start |-> IF before.way = ask.way THEN before.start ELSE NumSub(now, place), held |-> PosZero]
                      [] ask.way = N("paused") -> [way |-> ask.way, start |-> now, held |-> place]
                      [] OTHER -> [way |-> ask.way, start |-> now, held |-> PosZero]
        IN (ask.key :> film) @@ (IF ask.way = N("normal") THEN group :> film ELSE <<>>) @@ seen
  IN IF root = Null THEN s ELSE NoteWebPage(got.s, [films |-> [now |-> now, seen |-> WebFold(Next, <<>>, asks)]])
\* The first frames of an image up to the one that shows after some milliseconds. Like browsers, this shows a frame of up to 10 ms for 100 ms.
FilmShown(film, place) ==
  LET Span(i) == LET delay == film.frames[i].delay IN IF delay = Absent THEN NumFromInt(100) ELSE IF NumLess(NumFromInt(10000), delay) THEN NumDiv(delay, NumFromInt(1000)) ELSE NumFromInt(100)
      ends == WebFold(LAMBDA acc, i : Append(acc, NumAdd(IF acc = <<>> THEN PosZero ELSE acc[Len(acc)], Span(i))), <<>>, [i \in DOMAIN film.frames |-> i])
      whole == ends[Len(ends)]
      turns == MathFloor(NumDiv(place, whole))
      rest == NumSub(place, NumMul(turns, whole))
      isOver == NumLess(film.loops, turns)
      last == Len(ends)
  IN SubSeq(film.frames, 1, IF isOver THEN last ELSE CHOOSE i \in 1..last : NumLess(rest, ends[i]) /\ (IF i = 1 THEN TRUE ELSE ~NumLess(rest, ends[i - 1])))
\* A target's image as the painter shows it, with the place of its animation.
FilmFaced(g, target, request) ==
  LET data == ImageFacing(g, target, request.data)
      page == WebPageOf(g.s, g.cx.doc)
      films == IF page = 0 THEN FilmStart ELSE WebPageAt(g.s, page).films
      key == <<target, request.url>>
  IN [request EXCEPT !.data = IF data = Absent \/ key \notin DOMAIN films.seen THEN data ELSE [place |-> FilmPlace(films.seen[key], films.now)] @@ data]
\* The picture of an image that the painter doesn't read itself, or Absent.
FilmPicture(data) ==
  LET film == FilmOf(data)
  IN IF film # Absent THEN StillShown(film.kind, data.bytes, FilmShown(film, WebFieldOr(data, "place", PosZero)), NumToInt(data.width), NumToInt(data.height))
     ELSE IF data.isVector THEN Absent ELSE IF FetchStarts(data.bytes, N("BM")) \/ WebpIsFile(data.bytes) THEN PictureDecode(data.bytes) ELSE Absent
