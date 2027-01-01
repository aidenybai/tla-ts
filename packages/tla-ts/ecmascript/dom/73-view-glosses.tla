\* Highlights over text and images (CSS Pseudo-Elements 4 §3). A fragment that some of them cover has the field gloss, with their
\* pseudo-elements from the lowest one up, and a text is cut where they start and end.

\* The page's highlights from the lowest one up, each as [pseudo, ranges].
GlossLayers(got, id) ==
  LET s == got.s
      page == WebPageAt(s, id)
      Points(range) == [start |-> Slots(s, range).start, end |-> Slots(s, range).end]
      registry == WebSlotOr(s, WebWindowAt(s, id), "highlights", Null)
      marks == IF registry = Null THEN <<>> ELSE WebLikeItems(s, registry)
      Priority(mark) == Slots(s, mark.value).priority.value
      \* The last of those that have the same priority is over the others.
      Put(acc, mark) == LET below == Len(SelectSeq(acc, LAMBDA other : ~NumLess(Priority(mark), Priority(other)))) IN SubSeq(acc, 1, below) \o <<mark>> \o SubSeq(acc, below + 1, Len(acc))
      Custom(mark) == LET ranges == SelectSeq(WebLikeItems(s, mark.value), LAMBDA range : MarkIsValid(s, range, got.doc)) IN
        [pseudo |-> N("::highlight(") \o CssIdentText(mark.key.value) \o <<41>>, ranges |-> [i \in DOMAIN ranges |-> Points(ranges[i])] \o <<>>]
      customs == LET sorted == WebFold(Put, <<>>, marks) IN [i \in DOMAIN sorted |-> Custom(sorted[i])] \o <<>>
      found == SelectSeq(page.passage.marks, LAMBDA range : WebIsConnected(s, range.start.node) /\ WebIsConnected(s, range.end.node))
      isSelected == IF page.selected = Null THEN FALSE ELSE WebRangeRoot(s, page.selected) = got.doc
      targets == IF found = <<>> THEN <<>> ELSE <<[pseudo |-> N("::target-text"), ranges |-> found]>>
      selection == IF isSelected THEN <<[pseudo |-> N("::selection"), ranges |-> <<Points(page.selected)>>]>> ELSE <<>>
  IN SelectSeq(customs \o targets \o selection \o CaretLayer(got, id), LAMBDA layer : \E range \in Range(layer.ranges) : range.start # range.end)
GlossImages == {N("img"), N("canvas"), N("video")}
GlossShown(got, id) ==
  LET s == got.s
      layers == IF got.cx = Absent THEN <<>> ELSE GlossLayers(got, id)
      Whole(frag) ==
        LET own == SelectSeq(layers, LAMBDA layer : \E range \in Range(layer.ranges) : WebIsContained(s, frag.node, range.start, range.end))
        IN IF own = <<>> THEN <<frag>> ELSE <<[gloss |-> [i \in DOMAIN own |-> own[i].pseudo] \o <<>>] @@ frag>>
      Cut(frag) ==
        LET node == frag.node
            units == O(s, node).slots.data
            size == Len(units)
            up == WebFlatParent(s, node)
            Part(range) ==
              LET isOut == WebPosition(s, WebPoint(node, 0), range.end) = 1 \/ WebPosition(s, WebPoint(node, size), range.start) = -1
                  from == LayoutMax(1 + (IF node = range.start.node THEN range.start.offset ELSE 0), frag.from)
                  to == LayoutMin(1 + (IF node = range.end.node THEN range.end.offset ELSE size), frag.to)
              IN IF isOut \/ from >= to THEN <<>> ELSE <<<<from, to>>>>
            isBarred == \E layer \in Range(layers) : layer.pseudo = N("::selection") /\ UserIsUnselectable(s, got.cx, up)
            parts == [i \in DOMAIN layers |-> IF isBarred /\ layers[i].pseudo = N("::selection") THEN <<>> ELSE ConcatMap(layers[i].ranges, Part)] \o <<>>
            edges == {frag.from, frag.to} \cup UNION {{part[1], part[2]} : part \in Range(ConcatMap(parts, LAMBDA list : list))}
            cuts == SelectSeq([i \in 1..(frag.to - frag.from + 1) |-> frag.from + i - 1] \o <<>>, LAMBDA at : at \in edges)
            Over(from) == ConcatMap([i \in DOMAIN layers |-> i] \o <<>>, LAMBDA i : IF \E part \in Range(parts[i]) : part[1] <= from /\ from < part[2] THEN <<layers[i].pseudo>> ELSE <<>>)
            Piece(i) == LET over == Over(cuts[i]) IN (IF over = <<>> THEN <<>> ELSE [gloss |-> over]) @@ ViewTextCut(s, units, frag, cuts[i], cuts[i + 1])
        IN IF \A i \in DOMAIN parts : parts[i] = <<>> THEN <<frag>>
           \* A combined text is a single letter.
           ELSE IF "upright" \in DOMAIN frag THEN <<[gloss |-> Over(CHOOSE at \in edges : Over(at) # <<>>)] @@ frag>>
           ELSE [i \in 1..(Len(cuts) - 1) |-> Piece(i)] \o <<>>
      Each(frag) ==
        IF frag.node = Null THEN <<frag>> ELSE IF frag.node.type = "pseudo" THEN <<frag>>
        ELSE IF frag.k = "box" THEN IF WebIsHtml(s, frag.node, GlossImages) THEN Whole(frag) ELSE <<frag>>
        ELSE IF frag.k # "text" \/ ViewIsGap(frag) THEN <<frag>> ELSE IF ~WebIs(s, frag.node, "Text") THEN <<frag>>
        ELSE IF ShapeLocal(s, WebFlatParent(s, frag.node)) # <<>> THEN <<frag>> ELSE Cut(frag)
  IN CaretShown(IF layers = <<>> THEN got ELSE [got EXCEPT !.frags = ConcatMap(@, Each)], id)
\* Whether the page itself gives a highlight one of its two colors, which both have a default together (§3.3.1).
GlossIsAuthored(s, cx, target) ==
  LET Gives(one) == one.name \in {N("color"), N("background-color")} /\ WebLower(one.value) \notin CssRollbacks
      parent == PseudoHeir(s, target, N("color"))
  IN (\E match \in Range(CssMatchesOf(s, cx, target)) : match.origin # 0 /\ \E one \in Range(match.block) : Gives(one)) \/ (IF parent = Absent THEN FALSE ELSE GlossIsAuthored(s, cx, parent))
GlossDecorNames ==
  {N("text-decoration-line"), N("text-decoration-style"), N("text-decoration-color"), N("text-decoration-thickness"), N("text-underline-position"), N("text-underline-offset")}
\* The styles of the highlights over a fragment of an element, whose text has a color without them. Each is [ink, isInked, fill, shadow, line],
\* where currentcolor is the color of the highlight below (§3.6.3) and line is what decorates the text.
GlossStyles(got, element, pseudos, color) ==
  LET zoom == LayoutValues(got, element)[N("-zoom")]
      Of(pseudo, below) ==
        LET target == [node |-> element, pseudo |-> pseudo]
            pair == CASE pseudo = N("::selection") -> <<N("highlighttext"), N("highlight")>> [] pseudo = N("::target-text") -> <<N("marktext"), N("mark")>> [] OTHER -> Absent
            own == VisitGloss(got, target)
            isUsual == pair # Absent /\ ~GlossIsAuthored(own.s, own.cx, target)
            System(name, word) == CssComputedText(got.s, got.cx, target, name, word, WebBaseUrl(got.s, got.cx.doc))
            Settled(name, text, ink) == IF CssNeedsInk(name, text) THEN CssInkSettled(name, text, CssColorOfText(ink, CssAbsolute)) ELSE text
            Tint(name, under) ==
              LET now == Settled(name, CssComputed(own.s, own.cx, target, name), under)
                  was == Settled(name, CssComputed(got.s, got.cx, target, name), under)
              IN IF own.isVisited /\ name \in VisitNames THEN VisitMixed(now, was, was) ELSE was
            raw == IF isUsual THEN System(N("color"), pair[1]) ELSE CssComputed(own.s, own.cx, target, N("color"))
            ink == IF isUsual THEN Settled(N("color"), raw, below.ink) ELSE Tint(N("color"), below.ink)
            Told(name) == LET text == Tint(name, ink) IN IF zoom = OneNum THEN text ELSE LayoutZoomed(text, zoom)
            inks == CaretInks(got, element, TRUE, below.ink)
            told == (N("text-decoration-inset") :> N("0px")) @@ (N("color") :> ink) @@ [name \in GlossDecorNames |-> Told(name)]
        IN IF pseudo = N("-caret") THEN [ink |-> IF inks.ink = Absent THEN below.ink ELSE inks.ink, isInked |-> below.isInked \/ inks.ink # Absent, fill |-> inks.fill, shadow |-> N("none"), line |-> [node |-> element, told |-> <<>>, lines |-> {}]]
           ELSE [ink |-> ink, isInked |-> below.isInked \/ raw # N("currentcolor"), fill |-> IF isUsual THEN System(N("background-color"), pair[2]) ELSE Told(N("background-color")), shadow |-> Told(N("text-shadow")),
            line |-> [node |-> element, told |-> told, lines |-> Range(WebTokens(told[N("text-decoration-line")]))]]
      Step(acc, pseudo) == Append(acc, Of(pseudo, IF acc = <<>> THEN [ink |-> color, isInked |-> FALSE] ELSE acc[Len(acc)]))
  IN WebFold(Step, <<>>, pseudos)
GlossIsClear(fill) == CssColorOfText(fill, CssAbsolute) = CssColorOfText(N("transparent"), CssAbsolute)
\* A highlight's own row under a text, or over an image, which has to show through it (§3.6.4).
\* Whether a highlight goes on from one fragment of a text to the next, so that its background lies under the shadows of both.
GlossJoins(one, two) ==
  IF one.k # "text" \/ two.k # "text" \/ one.node # two.node \/ "gloss" \notin DOMAIN one \/ "gloss" \notin DOMAIN two THEN FALSE
  ELSE one.gloss = two.gloss /\ Len(one.gloss) = 1 /\ <<one.y, one.h, one.x + one.w>> = <<two.y, two.h, two.x>>
GlossSpan(frags, at, w) == IF at = Len(frags) THEN w ELSE IF GlossJoins(frags[at], frags[at + 1]) THEN GlossSpan(frags, at + 1, w + frags[at + 1].w) ELSE w
GlossGround(got, at, shown, common, fill) ==
  LET isJoined == IF at = 1 THEN FALSE ELSE GlossJoins(got.frags[at - 1], got.frags[at])
      span == GlossSpan(got.frags, at, got.frags[at].w)
      frag == IF span = got.frags[at].w THEN shown ELSE [shown EXCEPT !.w = span]
  IN IF GlossIsClear(fill) \/ isJoined THEN <<>> ELSE <<SketchBare(got, frag.node, common, [SketchUpright(frag) EXCEPT !.mode = N("horizontal-tb")], N("fill") :> QuoteJSONString(fill))>>
GlossWashes(got, frag, common, key, styles) ==
  LET Side(k) == frag.border[k] + frag.padding[k]
      own == [frag EXCEPT !.x = @ + Side(4), !.y = @ + Side(1), !.w = LayoutMax(@ - Side(2) - Side(4), 0), !.h = LayoutMax(@ - Side(1) - Side(3), 0)]
      Of(style) ==
        LET fill == IF GlossIsClear(style.fill) THEN style.ink ELSE style.fill
            isSolid == CssColorOfText(fill, CssAbsolute).alpha = OneNum
        IN IF GlossIsClear(style.fill) /\ ~style.isInked THEN <<>>
           ELSE <<SketchBare(got, frag.node, common, own, (N("key") :> SketchKey(key \o <<1>>)) @@ (N("fill") :> QuoteJSONString(fill)) @@ (N("alpha") :> IF isSolid THEN N("0.5") ELSE N("1")))>>
  IN ConcatMap(styles, Of)
