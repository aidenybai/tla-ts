\* Layout (CSS 2 §8 to §10). Lengths are integers of 1/64 pixel, whose percentages round down.

\* Lengths.
LayoutLimit == 268435456
LayoutUnits(n) ==
  LET scaled == NumMul(n, NumFromInt(64)) IN
  IF NumIsNaN(n) THEN 0 ELSE IF ~NumLess(scaled, NumFromInt(LayoutLimit)) THEN LayoutLimit ELSE IF ~NumLess(NumFromInt(0 - LayoutLimit), scaled) THEN 0 - LayoutLimit ELSE NumToInt(MathFloor(scaled))
LayoutNum(units) == NumDiv(NumFromInt(units), NumFromInt(64))
LayoutMax(x, y) == IF x > y THEN x ELSE y
LayoutMin(x, y) == IF x < y THEN x ELSE y
LayoutSum(list) == WebFold(LAMBDA acc, item : acc + item, 0, list)
\* A computed value's length, whose percentages are of base. It's Absent for a word such as auto and for a percentage of no known base.
LayoutLength(name, text, base) ==
  LET ts == CssTokensOf(text)
      parts == CssPartsOfText(name, text)
      units == (<<37>> :> <<IF base = Absent THEN NaN ELSE NumDiv(LayoutNum(base), NumFromInt(100)), N("px")>>) @@ CssAbsolute
      tree == CssSimplified(parts[1].tree, units)
  IN CASE ts[1].t = "dimension" -> LayoutUnits(StrToNum(ts[1].raw))
       [] ts[1].t = "number" -> 0
       [] ts[1].t = "percentage" -> IF base = Absent THEN Absent ELSE LayoutUnits(NumMul(LayoutNum(base), NumDiv(StrToNum(ts[1].raw), NumFromInt(100))))
       [] ts[1].t = "function" -> IF parts = Absent THEN Absent ELSE IF parts[1].t # "math" THEN Absent ELSE IF tree.k # "num" THEN Absent ELSE IF NumIsNaN(tree.n) THEN IF base = Absent THEN Absent ELSE 0 ELSE LayoutUnits(tree.n)
       [] OTHER -> Absent
LayoutOr(length, default) == IF length = Absent THEN default ELSE length
LayoutOfSide(v, before, side, after, base) == LayoutLength(before \o side \o after, v[before \o side \o after], base)
\* The margins, borders and paddings of a box, in the order top, right, bottom, left. An auto margin is Absent.
LayoutSides == <<N("top"), N("right"), N("bottom"), N("left")>>
LayoutEdges(v, base) == LET own == LayoutOwnEdges(v, base) IN IF LayoutIsJoined(v) THEN [margin |-> own.margin, border |-> [i \in 1..4 |-> own.border[i] \div 2] \o <<>>, padding |-> <<0, 0, 0, 0>>] ELSE own
\* Whether a table's borders join those of its cells, which leaves half of them outside of its grid (CSS Tables §3.6).
LayoutIsJoined(v) == v[N("border-collapse")] = N("collapse") /\ v[N("display")] \in {N("table"), N("inline-table")}
LayoutOwnEdges(v, base) ==
  [margin |-> [i \in 1..4 |-> LayoutOfSide(v, N("margin-"), LayoutSides[i], <<>>, base)] \o <<>>,
   border |-> [i \in 1..4 |-> IF v[N("border-") \o LayoutSides[i] \o N("-style")] \in {N("none"), N("hidden")} THEN 0 ELSE LayoutOr(LayoutOfSide(v, N("border-"), LayoutSides[i], N("-width"), 0), 0)] \o <<>>,
   padding |-> [i \in 1..4 |-> LayoutMax(LayoutOr(LayoutOfSide(v, N("padding-"), LayoutSides[i], <<>>, base), 0), 0)] \o <<>>]
LayoutInset(edges, i) == edges.border[i] + edges.padding[i]
\* The content size that makes the margin box of a box as large as stretch() tells, with its margins on a side and the one after the next (CSS Sizing 4 §3), or Absent.
LayoutStretched(v, name, base, extra, side) ==
  LET Told(i) == LayoutOr(LayoutOfSide(v, N("margin-"), LayoutSides[i], <<>>, base), 0)
      length == LayoutLength(name, CssRawText(CssTokensOf(v[name])[1].args), base)
  IN IF ~FetchStarts(v[name], N("stretch(")) /\ ~FetchStarts(v[name], N("fit-content(")) THEN Absent ELSE IF length = Absent THEN Absent ELSE LayoutMax(length - Told(side) - Told(((side + 1) % 4) + 1) - extra, 0)
\* The content size that a size property asks for.
LayoutSize(v, name, base, extra) ==
  LET size == LayoutLength(name, v[name], base)
      isAny == v[name] = N("any") \/ (name \in {N("min-width"), N("min-height")} /\ v[name] = N("auto") /\ name \in DOMAIN v[N("-calcs")])
      asked == IF size = Absent THEN IF isAny THEN 0 ELSE LayoutStretched(v, name, base, extra, IF name \in {N("height"), N("min-height"), N("max-height")} THEN 1 ELSE 2) ELSE IF v[N("box-sizing")] = N("border-box") THEN LayoutMax(size - extra, 0) ELSE LayoutMax(size, 0)
  IN IF asked = Absent THEN Absent ELSE LayoutCalced(v, name, asked, base, extra)
LayoutClamp(v, size, side, base, extra) ==
  LET most == LayoutSize(v, N("max-") \o side, base, extra)
      least == LayoutSize(v, N("min-") \o side, base, extra)
      high == IF most = Absent THEN size ELSE LayoutMin(size, most)
  IN IF least = Absent THEN high ELSE LayoutMax(high, least)

\* The same for a height whose limits can be the height of the content.
LayoutContentWords == {N("min-content"), N("max-content"), N("fit-content")}
LayoutClampTall(v, size, natural, base, extra) == LayoutClampTo(v, size, N("height"), natural, base, extra)
LayoutClampTo(v, size, side, natural, base, extra) ==
  LET Limit(name) == IF v[name] \in LayoutContentWords THEN LayoutCalced(v, name, natural, base, extra) ELSE LayoutSize(v, name, base, extra)
      most == Limit(N("max-") \o side)
      least == Limit(N("min-") \o side)
      high == IF most = Absent THEN size ELSE LayoutMin(size, most)
  IN IF least = Absent THEN high ELSE LayoutMax(high, least)
\* The host's fonts: Ahem, whose glyphs are squares, and one whose glyphs are half as wide as they're tall.
LayoutFont(v) ==
  LET size == LayoutUnits(CssPixelsOf(v[N("font-size")]))
      isAhem == FontHasAhem(v[N("font-family")])
      faces == IF N("-faces") \in DOMAIN v THEN v[N("-faces")] ELSE <<>>
      main == FontMain(faces)
      Of(share) == LayoutUnits(NumMul(NumMul(LayoutNum(size), main.scale), share))
      Whole(units) == ((units + 32) \div 64) * 64
      ascent == Whole(IF faces # <<>> THEN Of(main.ascent) ELSE IF isAhem THEN (size * 4) \div 5 ELSE (size * 9) \div 10)
      descent == Whole(IF faces # <<>> THEN Of(main.descent) ELSE size \div 5)
      text == v[N("line-height")]
      ts == CssTokensOf(text)
      \* Text whose glyphs stand upright in vertical lines aligns by the middle of them (CSS Writing Modes 4 §4.4).
      up == IF N("text-orientation") \notin DOMAIN v THEN "none" ELSE IF v[N("writing-mode")] \notin {N("vertical-rl"), N("vertical-lr")} \/ v[N("text-orientation")] = N("sideways") THEN "none" ELSE IF v[N("text-orientation")] = N("upright") THEN "all" ELSE "wide"
      whole == ascent + descent
      height == IF text = N("normal") THEN ascent + descent + (IF faces = <<>> THEN 0 ELSE Whole(Of(main.gap))) ELSE IF ts[1].t = "number" THEN LayoutUnits(NumMul(LayoutNum(size), StrToNum(ts[1].raw))) ELSE LayoutUnits(StrToNum(ts[1].raw))
      \* The exact width of a glyph of the host's fonts, where it isn't a whole number of units.
      share == IF isAhem THEN 1 ELSE 2
      isWhole == faces # <<>> \/ (size % share = 0 /\ LayoutNum(size) = CssPixelsOf(v[N("font-size")]))
  IN [size |-> size, faces |-> faces, exact |-> IF isWhole THEN Absent ELSE NumDiv(CssPixelsOf(v[N("font-size")]), NumFromInt(share)), advance |-> IF faces # <<>> THEN FontWide(faces, size, <<48>>, FontAlone) ELSE IF isAhem THEN size ELSE size \div 2, rise |-> ascent, ascent |-> IF up = "none" THEN ascent ELSE whole - (whole \div 128) * 64, descent |-> IF up = "none" THEN descent ELSE (whole \div 128) * 64, line |-> height, up |-> up, high |-> IF faces # <<>> THEN Of(main.high) ELSE IF isAhem THEN (size * 4) \div 5 ELSE size \div 2] @@ (IF N("-beside") \in DOMAIN v THEN [beside |-> v[N("-beside")]] ELSE <<>>)
\* Half of a line's leading, which goes above its text, and which the host rounds down so that baselines stay on whole pixels.
LayoutHeadroom(font) == ((font.line - font.ascent - font.descent) \div 128) * 64
\* How far a text's glyphs reach above and below its baseline where its line height is normal, which counts every font that they come from
\* (CSS Inline 3 §2.2), or nothing where that's only the first one.
LayoutGlyphSides(v, font, units) ==
  LET isMixed == Len(font.faces) > 1 /\ font.up = "none" /\ v[N("line-height")] = N("normal")
      Sides(face) ==
        LET Of(share) == ((LayoutUnits(NumMul(NumMul(LayoutNum(font.size), face.scale), share)) + 32) \div 64) * 64
            own == [ascent |-> Of(face.ascent), descent |-> Of(face.descent), line |-> Of(face.ascent) + Of(face.descent) + Of(face.gap)]
            above == own.ascent + LayoutHeadroom(own)
        IN <<above, own.line - above>>
      Wider(acc, code) == IF code \in FontHidden THEN acc ELSE LET sides == Sides(FontFaceFor(font.faces, code)) IN IF acc = <<>> THEN sides ELSE <<LayoutMax(acc[1], sides[1]), LayoutMax(acc[2], sides[2])>>
  IN IF ~isMixed THEN <<>> ELSE WebFold(Wider, <<>>, WebCodePoints(units))

\* What an anonymous box has in place of the values that aren't inherited (CSS 2 §9.2.1.1).
LayoutBare == (N("-calcs") :> <<>>) @@ WebFold(LAMBDA acc, name : (name :> CssInitialOf(name)) @@ acc, <<>>, SetToSeqFrom({name \in LayoutNames : ~WebStyles[name].isInherited}, <<>>))
\* Boxes. A box is [k, node, v, kids], whose kind is block, inline, atom, text or break. An anonymous block has no node.
\* A block's flow tells whether it's in the flow, floats or is positioned.
LayoutEmbedded == {N("img"), N("iframe"), N("frame"), N("frameset"), N("canvas"), N("video"), N("embed"), N("object"), N("input"), N("textarea"), N("select"), N("meter"), N("progress"), N("audio"), N("portal")} \cup GateNames \cup CaptureButtons
LayoutValues(g, node) == g.cx.known[LayoutTarget(node)].used
\* How a box aligns in its line: its shift, or its baseline where it has none.
LayoutAlign(v) == IF v[N("baseline-shift")] \in {N("0"), N("0px"), N("0%")} THEN v[N("alignment-baseline")] ELSE v[N("baseline-shift")]
LayoutFlow(v) ==
  CASE v[N("position")] \in {N("absolute"), N("fixed")} -> "positioned" [] v[N("float")] # N("none") -> "float" [] OTHER -> "flow"
LayoutIsBlock(box) == box.k = "block" /\ box.flow = "flow"
LayoutIsLoose(box) == box.k = "block" /\ box.flow # "flow"
LayoutIsSpace(unit) == unit \in {9, 10, 13, 32}
LayoutCollapses(v) == v[N("white-space-collapse")] \in {N("collapse"), N("preserve-breaks")}
LayoutIsBlank(box) == box.k = "text" /\ LayoutCollapses(box.v) /\ \A i \in box.start..Len(box.units) : LayoutIsSpace(box.units[i])
LayoutIsAllSpace(box) == IF LayoutIsDress(box) THEN LayoutIsAllSpace(box.kids[1]) ELSE box.k = "text" /\ \A i \in box.start..Len(box.units) : LayoutIsSpace(box.units[i])
LayoutIsDress(box) == box.k = "inline" /\ box.node = Null
LayoutIsVoid(box) == LayoutIsBlank(box) \/ LayoutIsLoose(box)
\* The values of an anonymous block, whose lines are those of the block around it.
LayoutLent(v) ==
  LET kept == {name \in {N("text-overflow"), N("unicode-bidi")} : v[name] # LayoutBare[name]}
  IN IF kept = {} THEN LayoutBare @@ v ELSE [name \in kept |-> v[name]] @@ LayoutBare @@ v
\* An anonymous block of some kids that comes after other boxes.
LayoutAnonymous(out, run, v) ==
  [k |-> "block", node |-> Null, v |-> LayoutLent(v), kids |-> run, flow |-> "flow", display |-> N("anonymous")] @@ (IF \E i \in DOMAIN out : LayoutIsBlock(out[i]) THEN [isLater |-> TRUE] ELSE <<>>)
\* Runs of kids that a block interrupts, each as the kids of an anonymous block.
LayoutRuns(kids, v) ==
  LET Close(out, run) == IF \A i \in DOMAIN run : LayoutIsVoid(run[i]) THEN SelectSeq(run, LayoutIsLoose) ELSE <<LayoutAnonymous(out, run, v)>>
      done == WebFold(LAMBDA acc, kid : IF LayoutIsBlock(kid) THEN [out |-> acc.out \o Close(acc.out, acc.run) \o <<kid>>, run |-> <<>>] ELSE [acc EXCEPT !.run = Append(@, kid)], [out |-> <<>>, run |-> <<>>], kids)
  IN IF \E i \in DOMAIN kids : LayoutIsBlock(kids[i]) THEN done.out \o Close(done.out, done.run) ELSE kids
\* Run-in boxes go into the block after them, or start an anonymous one (https://drafts.csswg.org/css-display-4/#run-in-layout).
LayoutRanInto(g, box, run) ==
  LET isMarked == IF box.kids = <<>> THEN FALSE ELSE IF box.kids[1].node = Null THEN FALSE ELSE box.kids[1].node.type = "pseudo" /\ (IF box.kids[1].node.type = "pseudo" THEN box.kids[1].node.name = N("::marker") ELSE FALSE)
      mark == IF isMarked THEN <<box.kids[1]>> ELSE <<>>
      rest == SubSeq(box.kids, Len(mark) + 1, Len(box.kids))
      solid == {i \in DOMAIN rest : ~LayoutIsVoid(rest[i])}
      first == CHOOSE i \in solid : \A other \in solid : i <= other
      isBlocky == \E i \in DOMAIN rest : LayoutIsBlock(rest[i])
      isDeeper == isBlocky /\ (IF isBlocky THEN LayoutIsBlock(rest[first]) /\ ~LayoutIsRoot(g, rest[first]) ELSE FALSE)
  IN [box EXCEPT !.kids = mark \o (IF isDeeper THEN <<LayoutRanInto(g, rest[first], run \o SelectSeq(SubSeq(rest, 1, first - 1), LayoutIsLoose))>> \o SubSeq(rest, first + 1, Len(rest))
                                   ELSE (IF isBlocky THEN <<LayoutAnonymous(<<>>, run, box.v)>> ELSE run) \o rest)]
LayoutRunIn(g, kids, v) ==
  LET IsRunIn(kid) == "isRunIn" \in DOMAIN kid
      Close(acc) == IF acc.run = <<>> THEN acc.out \o acc.rest ELSE Append(acc.out, LayoutAnonymous(acc.out, acc.run \o acc.rest, v))
      Step(acc, kid) ==
        LET isNext == acc.run # <<>> /\ \A i \in DOMAIN acc.rest : LayoutIsVoid(acc.rest[i])
        IN CASE IsRunIn(kid) -> IF isNext THEN [acc EXCEPT !.run = @ \o acc.rest \o <<kid>>, !.rest = <<>>] ELSE [out |-> Close(acc), run |-> <<kid>>, rest |-> <<>>]
             [] LayoutIsBlock(kid) -> [out |-> IF isNext /\ ~LayoutIsRoot(g, kid) THEN Append(acc.out, LayoutRanInto(g, kid, acc.run \o SelectSeq(acc.rest, LayoutIsLoose))) ELSE Append(Close(acc), kid), run |-> <<>>, rest |-> <<>>]
             [] OTHER -> [acc EXCEPT !.rest = Append(@, kid)]
  IN IF \E i \in DOMAIN kids : IsRunIn(kids[i]) THEN Close(WebFold(Step, [out |-> <<>>, run |-> <<>>, rest |-> <<>>], kids)) ELSE kids
\* The texts of an element without a box keep its style in inline boxes of their own (CSS Display 3 §2.5).
LayoutDressed(kids, v) == [i \in DOMAIN kids |-> IF kids[i].k = "text" /\ ~LayoutIsBlank(kids[i]) THEN [k |-> "inline", node |-> Null, v |-> LayoutBare @@ v, kids |-> <<kids[i]>>, isFirst |-> TRUE, isLast |-> TRUE] ELSE kids[i]] \o <<>>
\* The inline boxes that contain what's absolute and what's fixed in an inline box, given those around it.
LayoutWithins(box, outer) ==
  LET v == box.v
      isAll == v[N("filter")] # N("none") \/ v[N("backdrop-filter")] # N("none") \/ LayoutWillChange(v, {N("filter"), N("backdrop-filter")})
  IN <<IF isAll \/ v[N("position")] # N("static") THEN box.node ELSE outer[1], IF isAll THEN box.node ELSE outer[2]>>
LayoutNowhere == <<Null, Null>>
\* An inline box that a block interrupts is split around it (CSS 2 §9.2.1.1). The block knows the inline boxes that contain boxes in it, and
\* moves with those that are relatively positioned.
LayoutSplit(box) ==
  LET holders == LayoutWithins(box, LayoutNowhere)
      Inner(kid) == IF holders = LayoutNowhere THEN kid ELSE LET was == IF "within" \in DOMAIN kid THEN kid.within ELSE LayoutNowhere IN [nudges |-> (IF "nudges" \in DOMAIN kid THEN kid.nudges ELSE <<>>) \o <<box.v>>, within |-> [i \in 1..2 |-> IF was[i] = Null THEN holders[i] ELSE was[i]] \o <<>>] @@ kid
      done == WebFold(LAMBDA acc, kid : IF LayoutIsBlock(kid) THEN [out |-> acc.out \o <<[box EXCEPT !.kids = acc.run, !.isLast = FALSE, !.isFirst = acc.isFirst], Inner(kid)>>, run |-> <<>>, isFirst |-> FALSE] ELSE [acc EXCEPT !.run = Append(@, kid)],
                      [out |-> <<>>, run |-> <<>>, isFirst |-> TRUE], box.kids)
  IN IF \E i \in DOMAIN box.kids : LayoutIsBlock(box.kids[i]) THEN Append(done.out, [box EXCEPT !.kids = done.run, !.isFirst = FALSE]) ELSE <<box>>
\* The boxes of a ::before or ::after pseudo-element.
LayoutGenerated(g, node, name) ==
  LET target == [node |-> node, pseudo |-> name]
      made == LayoutPseudo(node, name)
      v == LayoutValues(g, made)
      pieces == IF target \in DOMAIN g.tallies THEN g.tallies[target].pieces ELSE TallyContent(g, target, <<>>, 0, FALSE).pieces
  IN IF target \notin DOMAIN g.cx.known THEN <<>> ELSE IF v[N("content")] \in {N("none"), N("normal")} THEN <<>>
     ELSE LayoutBoxesOf(g, made, v, LayoutValues(g, node)[N("writing-mode")], (IF TallyIsInside(v) THEN TallyMark(g, made) ELSE <<>>) \o TallyBoxes(g, made, v, pieces))
LayoutListForms == {N("list-item"), N("flow-root list-item"), N("inline list-item"), N("inline flow-root list-item")}
\* What is in a details element: its first summary or a text that stands for it, and the rest in its slot (HTML §15.5.5).
LayoutIsUnsummed(s, node) == IF WebIsHtml(s, node, {N("details")}) THEN WebHtmlFrom(s, O(s, node).slots.first, {N("summary")}) = Null ELSE FALSE
LayoutFolded(g, node, v, Boxes(_)) ==
  LET isOpen == WebHasAttr(g.s, node, N("open"))
      summary == WebHtmlFrom(g.s, O(g.s, node).slots.first, {N("summary")})
      rest == ConcatMap(SelectSeq(LayoutKids(g.s, node), LAMBDA kid : kid # summary), Boxes)
      Block(kids) == <<[k |-> "block", node |-> Null, v |-> LayoutBare @@ v, kids |-> LayoutRuns(RubyAdopted(kids, N("block"), v), v), flow |-> "flow", display |-> N("anonymous")]>>
      slot == LayoutPseudo(node, DetailsContent)
      told == [k |-> "text", node |-> LayoutPseudo(node, N("::marker")), v |-> v, start |-> 1, units |-> <<IF isOpen THEN 9662 ELSE 9656, 32>> \o N("Details")]
  IN (IF summary = Null THEN Block(<<told>>) ELSE Boxes(summary)) \o LayoutBoxesOf(g, slot, LayoutValues(g, slot), v[N("writing-mode")], rest)
LayoutBoxes(g, node, up) ==
  LET v == LayoutValues(g, node)
      text == O(g.s, node).slots.data
      marker == IF TallyIsInside(v) THEN TallyMark(g, node) ELSE <<>>
      isFolding == IF WebIsHtml(g.s, node, {N("details")}) THEN WebShadowOf(g.s, node) = Null ELSE FALSE
      Boxes(kid) == IF kid \in g.tops THEN <<>> ELSE LayoutBoxes(g, kid, v)
      raw == IF node \in g.cx.open THEN <<>> ELSE marker \o LayoutGenerated(g, node, N("::before")) \o (IF isFolding THEN LayoutFolded(g, node, v, Boxes) ELSE IF ImageIsText(g.s, node) THEN <<[k |-> "text", node |-> LayoutPseudo(node, N("::marker")), v |-> v, start |-> 1, units |-> WebAttrOf(g.s, node, N("alt"))]>> ELSE PickBoxes(g, node, v, Boxes)) \o LayoutGenerated(g, node, N("::after"))
      \* An editing host without content is as tall as a line, as in browsers.
      isLined == IF ~\A i \in DOMAIN raw : LayoutIsIdle(raw[i]) THEN FALSE ELSE IF WebAttrOrAbsent(g.s, node, N("contenteditable")) = Absent THEN FALSE
        ELSE v[N("display")] \in {N("block"), N("inline-block"), N("list-item"), N("flow-root"), N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes"), N("table-cell"), N("table-caption")} /\ WebIsEditingHost(g.s, node) /\ CaretHost(g.s, node) = node
      lined == IF ~isLined THEN raw ELSE Append(raw, [k |-> "text", node |-> LayoutPseudo(node, <<>>), v |-> v, start |-> 1, units |-> <<8203>>])
  IN IF WebIs(g.s, node, "Text") THEN IF text = <<>> THEN <<>> ELSE <<[k |-> "text", node |-> node, v |-> IF up[N("text-transform")] = N("none") THEN up ELSE [up EXCEPT ![N("text-transform")] = TextCase(g.s, g.cx, node, @)], start |-> 1, units |-> text]>> ELSE IF WebIs(g.s, node, "Element") THEN LayoutBoxesOf(g, node, v, IF up = Absent THEN g.mode ELSE up[N("writing-mode")], lined) ELSE <<>>
\* Whether a box gives a line no content.
LayoutIsIdle(box) == IF box.k = "text" THEN box.v[N("white-space-collapse")] = N("collapse") /\ \A i \in DOMAIN box.units : LayoutIsSpace(box.units[i]) ELSE IF box.k = "inline" THEN \A i \in DOMAIN box.kids : LayoutIsIdle(box.kids[i]) ELSE FALSE
\* The boxes of a node with its values in the page and its kids' boxes, as the space that it's in sees them.
LayoutBoxesOf(g, node, given, space, raw) ==
  LET isElement == node.type # "pseudo"
      display == given[N("display")]
      \* Without its native look, a checkbox or a radio button keeps its size but shows what is in it.
      isTick == IF raw = <<>> \/ ~isElement \/ display = N("inline") THEN FALSE ELSE IF ~WebIsHtml(g.s, node, {N("input")}) THEN FALSE ELSE WebInputType(g.s, node) \in {N("checkbox"), N("radio")} /\ CssComputed(g.s, g.cx, LayoutTarget(node), N("appearance")) = N("none")
      isTable == display \in {N("table"), N("inline-table")}
      isImage == isElement /\ (IF isElement THEN ShapeIsOuter(g.s, node) ELSE FALSE)
      stands == IF isElement THEN StandOf(node, given) ELSE IF MorphIs(node.name) THEN MorphStand(g.s, node) ELSE StandOf(node, given)
      isEmbedded == stands # Absent \/ isImage \/ (isElement /\ (IF isElement THEN WebIsHtml(g.s, node, LayoutEmbedded) /\ ~EmbedIsPlain(g.s, node) /\ ~isTick ELSE FALSE))
      isControl == isEmbedded /\ stands = Absent /\ ~isImage /\ (IF isElement THEN WebIsHtml(g.s, node, {N("input"), N("textarea"), N("select"), N("meter"), N("progress")} \cup GateNames \cup CaptureButtons) ELSE FALSE)
      mode == IF isEmbedded /\ ~isControl THEN N("horizontal-tb") ELSE given[N("writing-mode")]
      way == ModeWay(mode, space)
      v == LET turned == ModeValues(ModeWay(N("horizontal-tb"), mode), given) IN IF mode = given[N("writing-mode")] THEN turned ELSE [turned EXCEPT ![N("writing-mode")] = mode] @@ (N("-tall") :> TRUE)
      held == IF display = N("contents") THEN raw ELSE RubyAdopted(LayoutLed(g, node, raw), display, v)
      kids == IF isTable \/ display \in TableParts \ {N("table-cell"), N("table-caption")} \/ display = N("contents") THEN held ELSE TableAdopted(held, v, display \in {N("inline"), N("inline list-item"), N("ruby")} \cup RubyInner)
      \* A cell is one of its table, with what is in it turned.
      Seen(box) ==
        IF box.k = "part" /\ display = N("table-cell") THEN [box EXCEPT !.v = ModeValues(way, v), !.kids = <<ModeSeen([k |-> "block", node |-> Null, v |-> LayoutLent(v), kids |-> box.kids, flow |-> "flow", display |-> N("anonymous")], way)>>]
        ELSE IF box.k \in {"block", "atom", "part"} THEN ModeSeen(IF mode = space THEN box ELSE [box EXCEPT !.display = ModeRooted(@)], way) ELSE box
      flow == LayoutFlow(v)
      marker == IF display \notin LayoutListForms \/ TallyIsInside(v) THEN <<>> ELSE LET mark == TallyMark(g, node) IN IF mark = <<>> THEN <<>> ELSE [mark |-> mark[1]]
      Made(kind) == [k |-> kind, node |-> node, v |-> v, kids |-> LayoutRuns(LayoutRunIn(g, kids, v), v), flow |-> flow, display |-> display] @@ marker @@ (IF isTick THEN [held |-> LET side == LayoutUnits(NumMul(NumFromInt(13), v[N("-zoom")])) IN <<side, side>>] ELSE <<>>) @@ (IF ~isElement THEN <<>> ELSE IF PickIsList(g.s, node) THEN [rows |-> NumToInt(WebDisplaySize(g.s, node))] ELSE <<>>)
      Part(inside) == <<[Made("part") EXCEPT !.kids = inside]>>
      plain == LayoutPlainBoxes(g, node, v, held, kids, isElement, IF stands # Absent THEN [stands |-> stands] ELSE IF isEmbedded THEN <<>> ELSE Absent, Made, Part)
      lettered == IF ~isElement \/ g.cx.pseudos \cap {N("::first-letter"), N("::first-line")} = {} THEN plain ELSE [i \in DOMAIN plain |-> LetterFitted(g, node, plain[i])] \o <<>>
      trimmed == IF v[N("text-box-trim")] = N("none") THEN lettered ELSE [i \in DOMAIN lettered |-> TrimFitted(lettered[i])] \o <<>>
      boxes == IF N("-runs-in") \notin DOMAIN given THEN trimmed ELSE [i \in DOMAIN trimmed |-> [isRunIn |-> TRUE] @@ trimmed[i]] \o <<>>
  IN IF display = N("none") THEN <<>> ELSE IF mode = space \/ display = N("contents") THEN boxes ELSE [i \in DOMAIN boxes |-> Seen(boxes[i])] \o <<>>
\* The boxes in a fieldset, of which the rendered legend comes first (HTML §15.3.12).
LayoutLed(g, node, kids) ==
  LET i == LayoutLegend(g, [node |-> node, kids |-> kids]) IN IF i <= 1 THEN kids ELSE <<kids[i]>> \o SubSeq(kids, 1, i - 1) \o SubSeq(kids, i + 1, Len(kids))
\* Whether a control stretches as a box with content does.
LayoutFills(g, node) == WebIsHtml(g.s, node, {N("textarea"), N("select")}) \/ (IF WebIsHtml(g.s, node, {N("input")}) THEN WebInputType(g.s, node) \notin {N("image"), N("color")} ELSE FALSE)
LayoutBlockLevel == {N("block"), N("flow-root"), N("list-item"), N("flow-root list-item"), N("flex"), N("grid"), N("grid-lanes"), N("table"), N("block ruby")}
LayoutPlainBoxes(g, node, v, raw, kids, isElement, embedded, Made(_), Part(_)) ==
  LET display == v[N("display")]
      isEmbedded == embedded # Absent
      isTable == display \in {N("table"), N("inline-table")}
      flow == LayoutFlow(v)
      isInline == display \in {N("inline"), N("inline list-item")} /\ flow = "flow"
  IN CASE display = N("none") -> <<>>
       \* The elements that display: contents hides (CSS Display 3 appendix B).
       [] display = N("contents") /\ (IF isElement THEN WebIsHtml(g.s, node, LayoutEmbedded \cup {N("br"), N("wbr")}) ELSE FALSE) -> <<>>
       [] (IF isElement THEN WebIsHtml(g.s, node, {N("br")}) /\ node # g.root ELSE FALSE) -> <<[k |-> "break", node |-> node, v |-> v]>>
       \* A break opportunity acts as a zero width space, whatever its display (https://html.spec.whatwg.org/multipage/rendering.html#phrasing-content-3).
       [] (IF isElement THEN WebIsHtml(g.s, node, {N("wbr")}) /\ node # g.root ELSE FALSE) ->
            <<[k |-> "inline", node |-> node, v |-> IF isInline THEN v ELSE LayoutBare @@ v, kids |-> <<[k |-> "text", node |-> LayoutPseudo(node, <<>>), v |-> v, start |-> 1, units |-> <<8203>>]>>, isFirst |-> TRUE, isLast |-> TRUE]>>
       [] display = N("contents") -> LayoutDressed(kids, v)
       [] isEmbedded -> <<[Made(IF display \in LayoutBlockLevel \/ flow # "flow" \/ WebIsHtml(g.s, node, {N("frame"), N("frameset")}) THEN "block" ELSE "atom") EXCEPT !.kids = <<>>, !.display = N("embedded")] @@ (IF embedded = <<>> /\ LayoutFills(g, node) THEN [isFilling |-> TRUE] ELSE embedded) @@ (IF ~isElement \/ embedded # <<>> THEN <<>> ELSE IF FieldName(g.s, node) = Absent THEN <<>> ELSE [isField |-> TRUE])>>
       [] (IF isElement THEN O(g.s, node).slots.ns = WebSvgNamespace ELSE FALSE) -> <<>>
       [] isInline -> LayoutSplit([k |-> "inline", node |-> node, v |-> v, kids |-> kids, isFirst |-> TRUE, isLast |-> TRUE])
       [] display \in {N("block"), N("flow-root"), N("list-item"), N("flow-root list-item")} -> <<Made("block")>>
       [] display = N("ruby") -> <<[k |-> "inline", node |-> node, v |-> v, kids |-> RubyKids(kids, v), isFirst |-> TRUE, isLast |-> TRUE]>>
       [] display = N("block ruby") -> <<[Made("block") EXCEPT !.kids = RubyKids(kids, LayoutBare @@ v)]>>
       [] display \in RubyInner -> <<[Made("ruby") EXCEPT !.kids = IF display \in RubyNotes THEN RubyUnbroken(kids) ELSE kids]>>
       [] display \in {N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")} -> <<[Made(IF display \in {N("flex"), N("grid"), N("grid-lanes")} THEN "block" ELSE "atom") EXCEPT !.kids = kids]>>
       [] display \in {N("inline-block"), N("inline flow-root list-item")} -> <<Made("atom")>>
       [] isTable -> LET box == [Made(IF display = N("table") THEN "block" ELSE "atom") EXCEPT !.kids = TableRootKids(raw, v)] IN <<IF display = N("table") THEN QuirkTable(g, node, box) ELSE box>>
       [] display \in TableGroups -> Part(TableFixed(raw, {N("table-row")}, N("table-row"), v))
       [] display = N("table-row") -> Part(TableFixed(raw, {N("table-cell")}, N("table-cell"), v))
       [] display \in {N("table-cell"), N("table-caption")} -> <<Made("part")>>
       [] display = N("table-column-group") -> Part(SelectSeq(raw, LAMBDA kid : TableIsNamed(kid, {N("table-column")})))
       [] display = N("table-column") -> Part(<<>>)
       [] OTHER -> WebStopWhere("a page that lays out a box of another display type")

\* The size on an axis that a box has without its content, or Absent where that is what gives it one (CSS Containment 2 §3.1).
LayoutHeldSize(box, axis) ==
  LET words == Range(WebSplit(box.v[N("contain")] \o <<32>> \o box.v[N("container-type")], 1, 1, <<>>))
      across == IF N("-tall") \in DOMAIN box.v THEN 2 ELSE 1
      isHeld == words \cap {N("size"), N("strict")} # {} \/ (axis = across /\ N("inline-size") \in words)
      given == WebSplit(box.v[IF axis = 1 THEN N("contain-intrinsic-width") ELSE N("contain-intrinsic-height")], 1, 1, <<>>)
  IN IF "held" \in DOMAIN box THEN box.held[axis] ELSE IF box.k \notin {"block", "atom"} \/ LayoutIsTable(box) THEN Absent ELSE IF box.node = Null THEN Absent ELSE IF ~isHeld THEN Absent ELSE LayoutOr(LayoutLength(N("left"), given[Len(given)], Absent), 0)
\* Whether a grid's tracks without its items give it a size on an axis, since it contains that size (CSS Containment 2 §3.1).
LayoutIsTracked(box, axis) ==
  IF ~LayoutIsGrid(box) THEN FALSE ELSE LayoutHeldSize(box, axis) # Absent /\ TypedEnds(box.v[IF axis = 1 THEN N("contain-intrinsic-width") ELSE N("contain-intrinsic-height")], N("none"))
\* Whether containment gives a box a formatting context of its own.
LayoutIsApart(box) ==
  IF box.node = Null \/ box.k \notin {"block", "atom"} THEN FALSE
  ELSE Range(WebSplit(box.v[N("contain")], 1, 1, <<>>)) \cap {N("strict"), N("content"), N("layout"), N("paint")} # {} \/ Range(WebSplit(box.v[N("container-type")], 1, 1, <<>>)) \cap {N("size"), N("inline-size")} # {}
\* Whether layout containment hides a box's baselines and the forced breaks at its edges (CSS Containment 2 §3.2).
LayoutIsBaseless(box) == IF box.node = Null THEN FALSE ELSE Range(WebSplit(box.v[N("contain")], 1, 1, <<>>)) \cap {N("layout"), N("strict"), N("content")} # {}
\* Whether a block starts a block formatting context of its own (CSS 2 §9.4.1).
LayoutIsFlex(box) == box.display \in {N("flex"), N("inline-flex")}
\* Whether a box scrolls on an axis, 1 across or 2 down, and on either one (CSS Overflow 3 §3.1).
LayoutScrollsOn(v, i) == v[N("overflow-") \o <<119 + i>>] \notin {N("visible"), N("clip")}
LayoutScrolls(v) == LayoutScrollsOn(v, 1) \/ LayoutScrollsOn(v, 2)
LayoutIsScroller(g, box) == IF box.node = Null \/ (box.display = N("embedded") /\ "isField" \notin DOMAIN box) THEN FALSE ELSE LayoutScrolls(box.v) /\ box.node \notin g.spread
\* Whether a box hides what overflows it on an axis without being a scroll container.
\* How far outside of its padding edge a box clips on a side (CSS Overflow 4 §3.2).
LayoutClipMargin(g, node, i, edges, isScroller) ==
  LET name == N("overflow-clip-margin-") \o LayoutSides[i]
      text == CssComputed(g.s, g.cx, LayoutTarget(node), name)
      tokens == CssNoSpace(CssTokensOf(LayoutZoomed(text, LayoutValues(g, node)[N("-zoom")])))
      words == SelectSeq(tokens, LAMBDA one : one.t = "ident")
      lengths == SelectSeq(tokens, LAMBDA one : one.t # "ident")
      word == IF words = <<>> THEN N("padding-box") ELSE WebLower(words[1].v)
      margin == IF lengths = <<>> THEN 0 ELSE LayoutOr(LayoutLength(name, CssRawText(<<lengths[1]>>), 0), 0)
      from == IF word = N("border-box") THEN edges.border[i] ELSE IF word = N("content-box") THEN 0 - edges.padding[i] ELSE 0
  IN IF node = Null THEN 0 ELSE IF text = N("0px") THEN 0 ELSE IF ~isScroller THEN from + margin ELSE IF word = N("border-box") THEN 0 ELSE LayoutMin(0, from + margin)
LayoutHidesOn(box, axis) == IF box.node = Null THEN FALSE ELSE box.v[axis] = N("clip") \/ Range(WebSplit(box.v[N("contain")], 1, 1, <<>>)) \cap {N("paint"), N("strict"), N("content")} # {}
\* Where align-content puts the content of a block container, as [way, isSafe], or Absent where it doesn't apply (CSS Align 3 §5.1.1).
LayoutPacked(box) ==
  LET text == box.v[N("align-content")]
      word == LayoutWord(box.v, N("align-content"))
      way == CASE word \in {N("center"), N("space-around"), N("space-evenly")} -> "middle" [] word \in {N("end"), N("flow-end"), N("flex-end")} \/ text = N("last baseline") -> "high" [] OTHER -> "low"
      isPlain == box.k \in {"block", "atom"} /\ (box.display \notin {N("embedded"), N("table-cell")} \/ "isField" \in DOMAIN box) /\ ~LayoutIsFlex(box) /\ ~LayoutIsGrid(box) /\ ~LayoutIsTable(box)
  IN IF box.node = Null THEN Absent ELSE IF text = N("normal") \/ ~isPlain THEN Absent
     ELSE [way |-> way, isSafe |-> FetchStarts(text, N("safe ")) \/ (~FetchStarts(text, N("unsafe ")) /\ (~LayoutScrollsOn(box.v, 2) \/ word \notin {N("center"), N("end"), N("flow-end"), N("flex-end")}))]
LayoutIsRoot(g, box) ==
  \/ LayoutIsApart(box) \/ box.k = "atom" \/ box.flow # "flow" \/ box.display \in {N("flow-root"), N("flow-root list-item"), N("embedded")} \/ LayoutIsFlex(box) \/ LayoutIsGrid(box) \/ LayoutIsTable(box)
  \/ LayoutIsScroller(g, box) \/ LayoutPacked(box) # Absent \/ (box.node # Null /\ (IF box.node = Null THEN FALSE ELSE box.node.type # "pseudo" /\ WebIsHtml(g.s, box.node, {N("fieldset")})))
  \/ ColumnsIsHolder(box) \/ ColumnsIsSpanner(box) \/ ClampIs(box)

\* Margins that collapse are [most, least], with the largest positive one and the smallest negative one (CSS 2 §8.3.1).
LayoutNoMargin == [most |-> 0, least |-> 0]
LayoutMargin(n) == [most |-> LayoutMax(n, 0), least |-> LayoutMin(n, 0)]
LayoutJoin(one, other) == [most |-> LayoutMax(one.most, other.most), least |-> LayoutMin(one.least, other.least)]
LayoutCollapsed(margin) == margin.most + margin.least
LayoutHasLines(box) == \E i \in DOMAIN box.kids : ~LayoutIsVoid(box.kids[i]) /\ ~LayoutIsBlock(box.kids[i])
\* Whether an inline box, a run of text or an atom makes a line that isn't empty.
LayoutIsSolid(box, base) ==
  CASE box.k = "text" -> ~LayoutIsBlank(box)
    [] box.k = "inline" -> (LET edges == LayoutEdges(box.v, base) IN \E i \in {2, 4} : LayoutOr(edges.margin[i], 0) # 0 \/ LayoutInset(edges, i) # 0) \/ \E i \in DOMAIN box.kids : LayoutIsSolid(box.kids[i], base)
    [] box.k = "block" -> FALSE
    [] OTHER -> TRUE
LayoutIsOpenBox(g, box) == ~ModeIsTurned(box) /\ (IF box.node = Null THEN ~LayoutIsTable(box) ELSE ~LayoutIsRoot(g, box))
\* Whether the margins of a block collapse through it.
LayoutIsHollow(g, box, base) ==
  LET edges == LayoutEdges(box.v, base)
      flowing == SelectSeq(box.kids, LAMBDA kid : ~LayoutIsLoose(kid))
      hasNoSize == box.node = Null \/ (AspectOf(box) = Absent /\ LayoutOr(LayoutHeldSize(box, 2), 0) = 0 /\ N("height") \notin DOMAIN box.v[N("-calcs")] /\ LayoutOr(LayoutLength(N("height"), box.v[N("height")], Absent), 0) = 0 /\ LayoutOr(LayoutLength(N("min-height"), box.v[N("min-height")], Absent), 0) = 0
                                       /\ LayoutInset(edges, 1) = 0 /\ LayoutInset(edges, 3) = 0)
  IN LayoutIsOpenBox(g, box) /\ box.node # g.root /\ "mark" \notin DOMAIN box /\ hasNoSize /\ \A i \in DOMAIN flowing : IF LayoutIsBlock(flowing[i]) THEN LayoutIsHollowIn(g, box, flowing[i], base) ELSE ~LayoutIsSolid(flowing[i], base)
\* A block that stretches in a container with a height of its own isn't empty.
LayoutIsHollowIn(g, box, kid, base) ==
  LET isFilling == IF box.node = Null \/ ~LayoutReaches(kid) THEN FALSE ELSE (kid.v[N("height")] = N("stretch") \/ kid.v[N("min-height")] = N("stretch")) /\ LayoutOr(LayoutLength(N("height"), box.v[N("height")], Absent), 0) # 0
  IN ~isFilling /\ LayoutIsHollow(g, kid, base)
LayoutSideOf(kid) == IF kid.v[N("float")] = N("left") THEN "left" ELSE "right"
LayoutClears(kid, sides) == IF kid.node = Null \/ sides = {} THEN FALSE ELSE LET clear == kid.v[N("clear")] IN clear = N("both") \/ (clear = N("left") /\ "left" \in sides) \/ (clear = N("right") /\ "right" \in sides)
\* The floats that a block may have to clear: the sides of all of them, those whose place depends on the margins that are still open, and
\* whether a block that these margins collapse through has cleared one.
LayoutFree == [sides |-> {}, near |-> <<>>, isCleared |-> FALSE]
LayoutPast(kids, past) ==
  LET Step(acc, kid) ==
        IF acc.isCleared \/ kid.k \in {"text", "break"} THEN acc
        ELSE IF LayoutIsLoose(kid) THEN IF kid.flow = "float" THEN [acc EXCEPT !.sides = @ \cup {LayoutSideOf(kid)}, !.near = Append(@, kid)] ELSE acc
        ELSE IF LayoutIsBlock(kid) /\ LayoutClears(kid, acc.sides) THEN [acc EXCEPT !.isCleared = TRUE] ELSE IF LayoutIsBlock(kid) \/ kid.k = "inline" THEN LayoutPast(kid.kids, acc) ELSE acc
  IN WebFold(Step, past, kids)
\* Whether a formatting context has no room beside floats, so that its margin can't move them (CSS 2 §9.5).
LayoutIsSqueezed(g, box, kid, near, base) ==
  LET alone == [i \in DOMAIN near |-> LayoutAlone(g, near[i], base, Absent)] \o <<>>
      edges == LayoutEdges(kid.v, base)
  IN near # <<>> /\ LayoutSum([i \in DOMAIN alone |-> IF alone[i].h > 0 THEN alone[i].w ELSE 0] \o <<>>) + LayoutOr(edges.margin[2], 0) + LayoutOr(edges.margin[4], 0) + LayoutLeast(g, box, kid, edges, base, Absent) > base
\* The width that the margins of a block's kids take their percentages of.
LayoutRoom(g, box, base) == IF box.node = Null THEN base ELSE LayoutBlockWidth(g, box, box, LayoutEdges(box.v, base), base, Absent).w
\* The margin above a block, together with those of the kids that it collapses with.
LayoutLead(g, box, base, past) ==
  LET edges == LayoutEdges(box.v, base)
      own == IF box.node = Null THEN LayoutNoMargin ELSE LayoutMargin(LayoutOr(edges.margin[1], 0))
      room == LayoutRoom(g, box, base)
      Under(acc, kid) ==
        LET after == LayoutPast(<<kid>>, acc.past) IN
        IF acc.isDone THEN acc ELSE IF ~LayoutIsBlock(kid) \/ LayoutIsLoose(kid) THEN [acc EXCEPT !.isDone = ~LayoutIsLoose(kid) /\ LayoutIsSolid(kid, room), !.past = after]
        ELSE IF LayoutClears(kid, acc.past.sides) THEN [acc EXCEPT !.isDone = TRUE]
        ELSE IF LayoutIsHollowIn(g, box, kid, room) /\ ~after.isCleared THEN [acc EXCEPT !.margin = LayoutJoin(@, LayoutThrough(g, kid, room)), !.past = after]
        ELSE IF ~LayoutIsOpenBox(g, kid) /\ LayoutIsSqueezed(g, box, kid, acc.past.near, room) THEN [acc EXCEPT !.isDone = TRUE] ELSE [acc EXCEPT !.margin = LayoutJoin(@, LayoutLead(g, kid, room, acc.past)), !.isDone = TRUE]
  IN IF LayoutIsOpenTop(g, box, edges) THEN WebFold(Under, [margin |-> own, isDone |-> FALSE, past |-> past], MarginTrimKids(g, box, room)).margin ELSE own
LayoutIsOpenTop(g, box, edges) == LayoutIsOpenBox(g, box) /\ box.node # g.root /\ (box.node = Null \/ LayoutInset(edges, 1) = 0)
LayoutThrough(g, box, base) ==
  LET edges == LayoutEdges(box.v, base)
      room == LayoutRoom(g, box, base)
  IN
  WebFold(LAMBDA acc, kid : IF LayoutIsBlock(kid) THEN LayoutJoin(acc, LayoutThrough(g, kid, room)) ELSE acc,
          IF box.node = Null THEN LayoutNoMargin ELSE LayoutJoin(LayoutMargin(LayoutOr(edges.margin[1], 0)), LayoutMargin(LayoutOr(edges.margin[3], 0))), MarginTrimKids(g, box, room))

\* Fragments are [node, k, x, y, w, h, clip], whose k is box, inline, text or marker, relative to the block formatting context that they're in.
\* A text's line is the box of the line that it is in, as [x, y, w, h] from its own corner.
\* A clip lists the boxes that hide what is outside of them, each as [node, x, y, right, bottom]. A box's fragment also has its border and
\* padding, the area that it can scroll to, the range [left, top, right, bottom] of its scroll position, and that position.
LayoutShift(frags, dx, dy) ==
  LET Clip(clip) == IF clip = <<>> THEN clip ELSE [i \in DOMAIN clip |-> <<clip[i][1], clip[i][2] + dx, clip[i][3] + dy, clip[i][4] + dx, clip[i][5] + dy>>] \o <<>> IN
  IF dx = 0 /\ dy = 0 THEN frags ELSE [i \in DOMAIN frags |-> [frags[i] EXCEPT !.x = @ + dx, !.y = @ + dy, !.clip = Clip(@)]] \o <<>>
\* The color that an inline box has in its line, or Absent where the page styles no first line.
LayoutWorn(v) == IF N("color") \in DOMAIN v THEN N("color") :> v[N("color")] ELSE Absent
LayoutBorderBox(node, x, y, w, h) == [node |-> node, k |-> "inline", x |-> x, y |-> y, w |-> w, h |-> h, clip |-> <<>>, ends |-> <<TRUE, TRUE>>, edges |-> Absent]
LayoutFrame(node, v, x, y, w, h, edges) ==
  [node |-> node, k |-> "box", x |-> x, y |-> y, w |-> w, h |-> h, clip |-> <<>>, border |-> edges.border, padding |-> edges.padding, margin |-> [i \in 1..4 |-> LayoutOr(edges.margin[i], 0)] \o <<>>, after |-> <<0, 0>>,
   area |-> <<w - edges.border[2] - edges.border[4], h - edges.border[1] - edges.border[3]>>, range |-> <<0, 0, 0, 0>>, scroll |-> <<0, 0>>, v |-> v]
LayoutFlush == <<0, 0, 0, 0>>
\* Gives the first box of some fragments the margins that its container settled.
LayoutMargined(frags, margin) == IF frags = <<>> THEN frags ELSE IF frags[1].k # "box" THEN frags ELSE [frags EXCEPT ![1].margin = margin]
\* Whether a box has no area, so that nothing scrolls to it (https://github.com/w3c/csswg-drafts/issues/4791). Its place in the flow can still count.
LayoutIsNought(one) == one.k \in {"box", "inline"} /\ (one.w = 0 \/ one.h = 0)
\* Where the content of a scroll container can be scrolled to, as bounds, which leave out the sides before its start.
LayoutOpen(bounds, isLeftward, isUpward) ==
  <<IF isLeftward THEN 0 - LayoutLimit ELSE bounds[1], IF isUpward THEN 0 - LayoutLimit ELSE bounds[2], IF isLeftward THEN bounds[3] ELSE LayoutLimit, IF isUpward THEN bounds[4] ELSE LayoutLimit>>
LayoutUnbound == <<0 - LayoutLimit, 0 - LayoutLimit, LayoutLimit, LayoutLimit>>
\* The rectangle that some fragments reach around a box, as [x, y, right, bottom], without what other boxes hide and the boxes
\* that are wholly outside of the open bounds.
LayoutReach(g, frags, node, box, open) ==
  LET framed == RouteFramed(g, frags, node, box)
      Join(acc, one, x, y, right, bottom) == IF one.k = "box" /\ ((x < open[1] /\ right <= open[1]) \/ (y < open[2] /\ bottom <= open[2]) \/ (right > open[3] /\ x >= open[3]) \/ (bottom > open[4] /\ y >= open[4])) THEN acc ELSE <<LayoutMin(acc[1], x), LayoutMin(acc[2], y), LayoutMax(acc[3], right), LayoutMax(acc[4], bottom)>>
      Step(acc, one) ==
        LET turn == LayoutTurnOf(g, framed, one.node, node)
            whole == IF "out" \in DOMAIN one THEN LayoutOut(one) ELSE one
            around == LayoutAround(LayoutCorners(turn, whole))
        IN IF one.clip # <<>> \/ one.k = "marker" \/ LayoutIsNought(one) THEN acc ELSE IF (IF g.inks = {} THEN FALSE ELSE LayoutIsWithin(g.s, LayoutUp(g.s, one.node), g.inks \ {node})) THEN acc ELSE IF turn = Absent THEN Join(acc, whole, whole.x, whole.y, whole.x + whole.w, whole.y + whole.h)
           ELSE Join(acc, whole, LayoutUnits(around[1]), LayoutUnits(around[2]), LayoutUnits(around[3]), LayoutUnits(around[4]))
  IN WebFold(Step, box, IF FieldIsHinted(g.s, node) THEN <<>> ELSE frags)
\* A box with what it shows outside of its border box, though it clips on some side.
LayoutOut(one) == [one EXCEPT !.x = @ - one.out[4], !.y = @ - one.out[1], !.w = @ + one.out[2] + one.out[4], !.h = @ + one.out[1] + one.out[3]]
\* The range of a scroll position, whose content overflows on the end sides of a box as [isLeftward, isUpward] tells.
LayoutRange(reach, box, isLeftward, isUpward) ==
  <<IF isLeftward THEN reach[1] - box[1] ELSE 0, IF isUpward THEN reach[2] - box[2] ELSE 0, IF isLeftward THEN 0 ELSE reach[3] - box[3], IF isUpward THEN 0 ELSE reach[4] - box[4]>>
LayoutWithin(at, range) == <<LayoutMax(range[1], LayoutMin(at[1], range[3])), LayoutMax(range[2], LayoutMin(at[2], range[4]))>>
LayoutScrollOf(g, node, range) == LayoutWithin(ModePoint(ModeWay(N("horizontal-tb"), g.mode), IF node.type = "pseudo" THEN WebFieldOr(WebSlotOr(g.s, node.of, "innerScrolls", <<>>), node.name, <<0, 0>>) ELSE WebSlotOr(g.s, node, "scroll", <<0, 0>>)), range)
LayoutStick(past, beyond, from, to, down, up) ==
  LET low == IF from = Absent THEN 0 ELSE LayoutMax(0, LayoutMin(past, down))
      high == IF to = Absent THEN 0 ELSE LayoutMax(0, LayoutMin(beyond, up))
  IN IF low # 0 THEN low ELSE 0 - high
\* The rectangle around fragments, those without a size too.
LayoutJoined(frags) ==
  LET low(axis) == WebFold(LAMBDA least, one : LayoutMin(least, IF axis = 1 THEN one.x ELSE one.y), MaxOrder, frags)
      high(axis) == WebFold(LAMBDA most, one : LayoutMax(most, IF axis = 1 THEN one.x + one.w ELSE one.y + one.h), 0 - MaxOrder, frags)
  IN [x |-> low(1), y |-> low(2), w |-> high(1) - low(1), h |-> high(2) - low(2)]
\* Moves the sticky boxes of a scroll container so that they stay in view (CSS Positioned Layout 3 §3.4). A sticky
\* box's stuck tells for each axis how far it's moved, the insets that move it, and how far they can to either side, or is Absent
\* until the container that scrolls on the axis is laid out. A box moves after those that it's in. View gives the rectangle that a box
\* keeps to, and pads are the paddings of the container.
LayoutStuck(g, frags, View(_), area, pads, axes) ==
  LET Position(one) == IF one.k = "box" THEN one.v[N("position")] ELSE IF one.k = "inline" THEN LayoutValues(g, one.node)[N("position")] ELSE <<>>
      Owes(one) == [i \in 1..2 |-> axes[i] /\ (IF "stuck" \in DOMAIN one THEN one.stuck[i] = Absent ELSE TRUE)]
      found == WebUnique(ConcatMap(frags, LAMBDA one : IF TRUE \in Range(Owes(one)) /\ Position(one) = N("sticky") THEN <<one.node>> ELSE <<>>), 1, <<>>)
      Depth(node) == Len(LayoutUps(g.s, node))
      Sorted(acc, node) == LET before == SelectSeq(acc, LAMBDA one : Depth(one) <= Depth(node)) IN before \o <<node>> \o SelectSeq(acc, LAMBDA one : Depth(one) > Depth(node))
      nodes == WebFold(Sorted, <<>>, found)
      Holder(node) == SelectSeq(Tail(LayoutUps(g.s, node)), LAMBDA up : LayoutValues(g, up)[N("display")] \notin TableParts \cup {N("inline"), N("contents")})[1]
      Stick(acc, node) ==
        LET view == View(node)
            At(of) == SelectSeq(acc, LAMBDA one : one.node = of /\ one.k = "box")
            own == IF At(node) # <<>> THEN At(node)[1] ELSE LayoutJoined(SelectSeq(acc, LAMBDA one : one.node = node /\ one.k = "inline"))
            v == ModeOwn(g, node)
            around == At(Holder(node))
            edges == LayoutEdges(v, view[3] - view[1])
            \* A container that scrolls holds its boxes in all that it scrolls to, without its paddings.
            room == IF around = <<>> THEN <<LayoutMin(view[1], area[1]) + pads[4], LayoutMin(view[2], area[2]) + pads[1], LayoutMax(view[3], area[3]) - pads[2], LayoutMax(view[4], area[4]) - pads[3]>> ELSE LET box == around[1] IN <<box.x + box.border[4] + box.padding[4], box.y + box.border[1] + box.padding[1], box.x + box.w - box.border[2] - box.padding[2], box.y + box.h - box.border[3] - box.padding[3]>>
            Inset(name, base) == LayoutLength(name, v[name], base)
            isRight == IF around = <<>> THEN FALSE ELSE around[1].v[N("direction")] = N("rtl")
            \* Insets that leave less than the box's size yield at the end of its container.
            Side(start, size, low, high, before, after, near, far, margins, isBack) ==
              LET lack == IF near = Absent /\ far = Absent THEN 0 ELSE LayoutMax(size - high + low + LayoutOr(near, 0) + LayoutOr(far, 0), 0)
                  from == IF near = Absent \/ ~isBack THEN near ELSE near - lack
                  to == IF far = Absent \/ isBack THEN far ELSE far - lack
                  down == LayoutMax(0, after - margins[2] - start - size)
                  up == LayoutMax(0, start - margins[1] - before)
              IN [shift |-> LayoutStick(low + from - start, start + size - high + to, from, to, down, up), from |-> from, to |-> to, down |-> down, up |-> up]
            dx == Side(own.x, own.w, view[1], view[3], room[1], room[3], Inset(N("left"), view[3] - view[1]), Inset(N("right"), view[3] - view[1]), <<LayoutOr(edges.margin[4], 0), LayoutOr(edges.margin[2], 0)>>, isRight)
            dy == Side(own.y, own.h, view[2], view[4], room[2], room[4], Inset(N("top"), view[4] - view[2]), Inset(N("bottom"), view[4] - view[2]), <<LayoutOr(edges.margin[1], 0), LayoutOr(edges.margin[3], 0)>>, FALSE)
            told == SelectSeq(acc, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})[1]
            owes == Owes(told)
            stuck == <<IF owes[1] THEN dx ELSE IF "stuck" \in DOMAIN told THEN told.stuck[1] ELSE Absent, IF owes[2] THEN dy ELSE IF "stuck" \in DOMAIN told THEN told.stuck[2] ELSE Absent>>
            Told(one) == IF one.node = node /\ one.k \in {"box", "inline"} THEN [stuck |-> stuck] @@ one ELSE one
            \* What clips the box from outside of it stays where it is.
            Moved(one) ==
              LET at == LayoutShift(<<Told(one)>>, IF owes[1] THEN dx.shift ELSE 0, IF owes[2] THEN dy.shift ELSE 0)[1]
              IN IF one.clip = <<>> THEN at ELSE [at EXCEPT !.clip = [i \in DOMAIN one.clip |-> IF LayoutIsWithin(g.s, one.clip[i][1], {node}) THEN @[i] ELSE one.clip[i]] \o <<>>]
        IN [i \in DOMAIN acc |-> IF LayoutIsWithin(g.s, acc[i].node, {node}) THEN Moved(acc[i]) ELSE acc[i]] \o <<>>
  IN WebFold(Stick, frags, nodes)

\* A box's fragments with its sticky ones where they'll be as it scrolls, or as the page does for its root, in what is seen of it at first.
LayoutStood(g, frags, box, seen, area, pads) ==
  LET isRoot == box.node = g.root
      port == IF isRoot THEN <<0, 0, g.view[1], g.view[2]>> ELSE seen
      scroll == LayoutScrollOf(g, IF isRoot THEN g.cx.doc ELSE box.node, <<area[1] - port[1], area[2] - port[2], area[3] - port[3], area[4] - port[4]>>)
  IN LayoutStuck(g, frags, LAMBDA node : <<port[1] + scroll[1], port[2] + scroll[2], port[3] + scroll[1], port[4] + scroll[2]>>, area, IF isRoot THEN LayoutFlush ELSE pads, <<isRoot \/ LayoutScrollsOn(box.v, 1), isRoot \/ LayoutScrollsOn(box.v, 2)>>)

\* Floats, each [side, x, y, w, h, contour] with its margins (CSS 2 §9.5).
LayoutBand(floats, y, h, left, right) ==
  LET near == SelectSeq(floats, LAMBDA one : one.y < y + LayoutMax(h, 1) /\ y < one.y + one.h) IN
  WebFold(LAMBDA acc, one : IF one.side = "left" THEN <<LayoutMax(acc[1], one.x + one.w), acc[2]>> ELSE <<acc[1], LayoutMin(acc[2], one.x)>>, <<left, right>>, near)
\* What is left between the floats for a line, which wraps around their shapes.
LayoutWrap(floats, y, h, left, right) ==
  LET Step(acc, one) ==
        LET reach == IF one.contour # Absent THEN ContourReach(one, y, h) ELSE IF one.side = "left" THEN one.x + one.w ELSE one.x
        IN IF one.y >= y + LayoutMax(h, 1) \/ y >= one.y + one.h THEN acc ELSE IF reach = Absent THEN acc ELSE IF one.side = "left" THEN <<LayoutMax(acc[1], reach), acc[2]>> ELSE <<acc[1], LayoutMin(acc[2], reach)>>
  IN WebFold(Step, <<left, right>>, floats)
\* Where a line that doesn't fit may go next. Beside a shape it moves by a pixel.
LayoutOnward(floats, y, h) ==
  LET next == LayoutBelow(floats, y)
      isShaped == \E i \in DOMAIN floats : floats[i].contour # Absent /\ floats[i].y < y + LayoutMax(h, 1) /\ y < floats[i].y + floats[i].h
  IN IF next # Absent /\ isShaped THEN LayoutMin(next, y + 64) ELSE next
LayoutBelow(floats, y) == LET ends == {floats[i].y + floats[i].h : i \in DOMAIN floats} IN LET later == {end \in ends : end > y} IN IF later = {} THEN Absent ELSE CHOOSE end \in later : \A other \in later : end <= other
LayoutFit(floats, y, w, h, left, right) ==
  LET band == LayoutBand(floats, y, h, left, right)
      next == LayoutBelow(floats, y)
  IN IF band[2] - band[1] >= w \/ (band[1] = left /\ band[2] = right) \/ next = Absent THEN [y |-> y, left |-> band[1], right |-> band[2]] ELSE LayoutFit(floats, next, w, h, left, right)
LayoutCleared(floats, clear, y) ==
  WebFold(LAMBDA acc, one : IF clear \in {N("both"), IF one.side = "left" THEN N("left") ELSE N("right")} THEN LayoutMax(acc, one.y + one.h) ELSE acc, y, IF clear = N("none") THEN <<>> ELSE floats)

\* What quirks mode changes (Quirks Mode §3.3 to §3.13). In a layout, quirks is the document's mode, body its body element, and tall the
\* height that a percentage is of where the container has none, or Absent.
QuirkIsAuto(v) == v[N("height")] = N("auto") /\ N("height") \notin DOMAIN v[N("-calcs")]
\* The content height that the html and body elements have at least, or Absent.
QuirkFill(g, box, edges) ==
  LET isBody == box.k = "block" /\ box.v[N("position")] \notin {N("absolute"), N("fixed")} /\ box.v[N("float")] = N("none")
      taken == LayoutOr(edges.margin[1], 0) + LayoutOr(edges.margin[3], 0) + LayoutInset(edges, 1) + LayoutInset(edges, 3)
  IN IF g.tall = Absent \/ box.node = Null THEN Absent ELSE IF box.node \notin {g.root, g.body} THEN Absent
     ELSE IF ~QuirkIsAuto(box.v) \/ ~(box.node = g.root \/ isBody) THEN Absent ELSE LayoutMax(g.tall - taken, 0)
\* What a box makes of the height that percentages are of.
QuirkInside(g, box, h, fill) ==
  LET ends == IF box.node = Null THEN FALSE ELSE ~QuirkIsAuto(box.v) \/ box.v[N("position")] = N("absolute")
      tall == IF h # Absent THEN h ELSE IF ends \/ LayoutIsFlex(box) \/ LayoutIsGrid(box) THEN Absent ELSE IF fill # Absent THEN fill ELSE g.tall
  IN IF g.quirks # "quirks" \/ tall = g.tall THEN g ELSE [g EXCEPT !.tall = tall]
\* The height that a box's own height is a percentage of.
QuirkBase(g, v, base) ==
  LET size == v[N("height")]
      isPart == size[Len(size)] = 37 /\ WebHasNone(size, {40})
  IN IF base # Absent \/ g.tall = Absent THEN base ELSE IF isPart /\ v[N("position")] \in {N("static"), N("relative"), N("sticky")} THEN g.tall ELSE base
\* A table without rows, captions and columns collapses.
QuirkTable(g, node, box) ==
  LET isBare == ~\E i \in DOMAIN box.kids : TableIsNamed(box.kids[i], TableParts \ {N("table-column-group")}) \/ (TableIsNamed(box.kids[i], {N("table-column-group")}) /\ (IF TableIsNamed(box.kids[i], {N("table-column-group")}) THEN box.kids[i].kids # <<>> ELSE FALSE))
      none == (N("height") :> N("0px")) @@ (N("border-top-width") :> N("0px")) @@ (N("border-right-width") :> N("0px")) @@ (N("border-bottom-width") :> N("0px")) @@ (N("border-left-width") :> N("0px"))
  IN IF g.quirks = "quirks" /\ node.type # "pseudo" /\ isBare THEN IF WebIsHtml(g.s, node, {N("table")}) THEN [box EXCEPT !.v = none @@ @] ELSE box ELSE box
\* Whether an image is in the lines of a table cell without a width, where it can't wrap when the cell is measured.
QuirkIsHeld(g, node) ==
  LET up == LayoutUp(g.s, node)
      v == LayoutValues(g, up)
  IN IF up = Null THEN FALSE ELSE IF v[N("display")] \in {N("inline"), N("contents")} THEN QuirkIsHeld(g, up) ELSE v[N("display")] = N("table-cell") /\ v[N("width")] = N("auto")
QuirkUnwrapped(g, items) ==
  LET isImage == [i \in DOMAIN items |-> IF items[i].k # "atom" THEN FALSE ELSE IF items[i].box.node = Null THEN FALSE ELSE IF items[i].box.node.type = "pseudo" THEN FALSE ELSE WebIsHtml(g.s, items[i].box.node, {N("img")}) /\ QuirkIsHeld(g, items[i].box.node)] \o <<>>
      Near(i, step) == LET Next[k \in 0..(Len(items) + 1)] == IF k = 0 \/ k > Len(items) THEN FALSE ELSE IF LayoutIsMark(items[k]) \/ items[k].k = "space" THEN Next[k + step] ELSE isImage[k] IN Next[i + step]
  IN IF g.quirks # "quirks" \/ ~\E i \in DOMAIN items : isImage[i] THEN items
     ELSE [i \in DOMAIN items |-> IF items[i].isEnd /\ items[i].k # "break" /\ (isImage[i] \/ Near(i, 1) \/ (items[i].k = "space" /\ Near(i, -1))) THEN [items[i] EXCEPT !.isEnd = FALSE] ELSE items[i]] \o <<>>

\* Lays a box out with its border box at a place of its block formatting context. A result is [frags, pending, floats, bottom, trail, first, last]:
\* its fragments, the positioned boxes that wait for their containing block, the context's floats, the end of its border box, the margin
\* that is left to collapse below it, and its first and last baselines, or Absent.
LayoutPlace(g, box, x, y, w, h, floats, room) ==
  IF g.strip = Absent THEN LayoutPlaced(g, box, x, y, w, h, floats, room) ELSE IF StripIsWhole(g, box) THEN LayoutPlaced(StripFree(g), box, x, y, w, h, floats, room) ELSE IF g.strip.longs = <<>> THEN LayoutPlaced(g, box, x, y, w, h, floats, room) ELSE StripAside(g, box, x, y, w, h, floats, room, g.strip.longs)
LayoutPlaced(g, box, x, y, w, h, floats, room) ==
  IF h = Absent /\ AspectOf(box) # Absent /\ (IF box.node = Null THEN FALSE ELSE AspectIsOpen(box)) THEN AspectPlace(g, box, x, y, w, floats, room)
  ELSE IF ModeIsTurned(box) THEN ModePlace(StripFree(g), box, x, y, w, h, floats, room) ELSE IF LayoutIsTable(box) THEN TablePlace(g, box, x, y, w, h, floats, room) ELSE IF StripClones(g, box) THEN StripPlaced(g, box, x, y, w, h, floats, room) ELSE IF g.clamp = Absent /\ box.v[N("continue")] = N("normal") THEN LayoutPlaceBlock(g, box, x, y, w, h, floats, room) ELSE ClampPlace(g, box, x, y, w, h, floats, room)
\* What a box shows of its content: moved by its scroll position, stuck, and clipped. bounds is its padding box, reach the rectangle that
\* the content reaches, and spare how far that is outside of the box, as [frags, area, range, scroll, out].
LayoutPorted(g, box, content, bounds, reach, spare, edges) ==
  LET isScroller == LayoutIsScroller(g, box)
      range == IF ~isScroller THEN spare ELSE [k \in 1..4 |-> IF LayoutScrollsOn(box.v, IF k \in {1, 3} THEN 1 ELSE 2) THEN spare[k] ELSE 0] \o <<>>
      scroll == LayoutScrollOf(g, box.node, range)
      Hides(axis) == isScroller \/ (box.node \notin g.spread /\ LayoutHidesOn(box, axis))
      Edge(i) == LayoutClipMargin(g, box.node, i, edges, isScroller)
      clip == <<box.node, IF Hides(N("overflow-x")) THEN bounds[1] - Edge(4) ELSE 0 - LayoutLimit, IF Hides(N("overflow-y")) THEN bounds[2] - Edge(1) ELSE 0 - LayoutLimit, IF Hides(N("overflow-x")) THEN bounds[3] + Edge(2) ELSE LayoutLimit, IF Hides(N("overflow-y")) THEN bounds[4] + Edge(3) ELSE LayoutLimit>>
      out == IF isScroller \/ ~(Hides(N("overflow-x")) \/ Hides(N("overflow-y"))) THEN LayoutFlush ELSE
             <<LayoutMax(0, bounds[2] - edges.border[1] - LayoutMax(reach[2], clip[3])), LayoutMax(0, LayoutMin(reach[3], clip[4]) - bounds[3] - edges.border[2]), LayoutMax(0, LayoutMin(reach[4], clip[5]) - bounds[4] - edges.border[3]), LayoutMax(0, bounds[1] - edges.border[4] - LayoutMax(reach[1], clip[2]))>>
      moved == IF isScroller THEN LayoutShift(LayoutStuck(g, content, LAMBDA node : <<bounds[1] + scroll[1], bounds[2] + scroll[2], bounds[3] + scroll[1], bounds[4] + scroll[2]>>, reach, edges.padding, <<LayoutScrollsOn(box.v, 1), LayoutScrollsOn(box.v, 2)>>), 0 - scroll[1], 0 - scroll[2]) ELSE content
      shown == IF Hides(N("overflow-x")) \/ Hides(N("overflow-y")) THEN [k \in DOMAIN moved |-> [moved[k] EXCEPT !.clip = Append(@, clip)]] \o <<>> ELSE content
  IN [frags |-> shown, area |-> <<bounds[3] - bounds[1] + spare[3] - spare[1], bounds[4] - bounds[2] + spare[4] - spare[2]>>, range |-> range, scroll |-> IF isScroller THEN scroll ELSE <<0, 0>>, out |-> out]
LayoutPlaceBlock(g, box, x, y, w, given, floats, room) ==
  LET plain == LayoutEdges(box.v, room)
      legend == LayoutLegend(g, box)
      titled == LayoutAlone(g, box.kids[legend], w, given)
      \* What a fieldset's legend needs beyond the border that it's in.
      more == IF legend = 0 THEN 0 ELSE LayoutMax(titled.h - plain.border[1], 0)
      isTold == LayoutHeldSize(box, 2) # Absent
      spill == IF isTold THEN 0 ELSE more
      edges == IF spill = 0 THEN plain ELSE [plain EXCEPT !.border[1] = @ + spill]
      alone == IF given # Absent THEN Absent ELSE IF "rows" \in DOMAIN box THEN PickTall(g, box) ELSE IF LayoutIsTracked(box, 2) THEN LayoutGrid(StripFree(g), [box EXCEPT !.kids = <<>>], 0, 0, w, Absent, <<>>).bottom ELSE LayoutHeldSize(box, 2)
      h == IF alone = Absent THEN IF given = Absent THEN given ELSE LayoutMax(given - spill, 0) ELSE LayoutClamp(box.v, alone, N("height"), Absent, LayoutInset(edges, 1) + LayoutInset(edges, 3))
      left == x + LayoutInset(edges, 4)
      top == y + LayoutInset(edges, 1) + (IF isTold THEN more ELSE 0)
      sides == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      isRoot == ~LayoutIsOpenBox(g, box) \/ box.node = g.root
      isOpen == LayoutIsOpenTop(g, box, edges)
      fill == IF h # Absent THEN Absent ELSE QuirkFill(g, box, edges)
      within == StripShut(g, box, top, h)
      filled == LayoutInlined(g, box, StripKept(g, within, LayoutFill(QuirkInside(ModeKnown(within, box, h, sides), box, h, fill), IF legend = 0 THEN LayoutPadded(box, room) ELSE [LayoutPadded(box, room) EXCEPT !.kids = SubSeq(@, 1, legend - 1) \o SubSeq(@, legend + 1, Len(@))], left, top, w, IF LayoutIsFlex(box) \/ LayoutIsGrid(box) THEN h ELSE IF "base" \in DOMAIN box THEN box.base ELSE IF "isLoose" \in DOMAIN box THEN Absent ELSE h, IF isRoot THEN <<>> ELSE floats, isOpen)))
      floor == IF isRoot THEN WebFold(LAMBDA acc, one : LayoutMax(acc, one.y + one.h), filled.bottom + LayoutCollapsed(filled.trail), IF g.clamp = Absent THEN filled.floats ELSE <<>>) ELSE filled.bottom
      isShut == "isHeld" \in DOMAIN filled \/ LayoutHeldSize(box, 2) # Absent \/ isRoot \/ h # Absent \/ LayoutInset(edges, 3) # 0
      hasMark == "mark" \in DOMAIN box
      marked == LayoutAlone(g, box.mark, w, Absent)
      isTrimmed == IF "trims" \in DOMAIN box THEN box.trims.start ELSE box.v[N("text-box-trim")] \in {N("trim-start"), N("trim-both")}
      \* A marker that rises above the first line pushes the content down, as in browsers, but not where that line is trimmed.
      lift == IF ~hasMark \/ isTrimmed THEN 0 ELSE IF filled.first = Absent THEN 0 ELSE LayoutMax(LayoutOr(marked.base, marked.h) - (filled.first - top), 0)
      \* A marker beside no line takes the place of one.
      natural == LayoutMax(lift + (IF isShut /\ ~isRoot THEN filled.bottom + LayoutCollapsed(filled.trail) ELSE floor) - top, IF ~hasMark THEN 0 - LayoutLimit ELSE IF filled.first = Absent THEN marked.h ELSE 0 - LayoutLimit)
      height == IF h # Absent THEN h ELSE LayoutClampTall(box.v, LayoutCalced(box.v, N("height"), LayoutMax(natural, LayoutOr(fill, 0)), Absent, sides), LayoutMax(natural, 0), Absent, sides)
      packed == LayoutPacked(box)
      over == height - LayoutMax(natural, 0)
      \* No draft says how the fragments of a box that breaks align their content, which then stays at the start.
      isBroken == IF g.strip = Absent THEN FALSE ELSE ~g.strip.isWhole /\ StripAt(g.strip, top).i # StripAt(g.strip, top + LayoutMax(height, 1) - 1).i
      drop == IF packed = Absent \/ isBroken THEN 0 ELSE IF packed.way = "low" \/ (over < 0 /\ packed.isSafe) THEN 0 ELSE IF packed.way = "middle" THEN over \div 2 ELSE over
      cut == ClampCut(g, box, filled, top + height)
      sunk == drop + lift
      inner == IF sunk = 0 THEN cut ELSE [cut EXCEPT !.frags = LayoutShift(@, 0, sunk), !.pending = LayoutShiftWaiting(@, 0, sunk), !.bottom = @ + sunk,
                 !.first = IF @ = Absent THEN @ ELSE @ + sunk, !.last = IF @ = Absent THEN @ ELSE @ + sunk]
      grid == IF LayoutIsGrid(box) THEN inner.grid ELSE Absent
      px == x + edges.border[4]
      py == y + edges.border[1]
      pw == w + edges.padding[2] + edges.padding[4]
      ph == height + edges.padding[1] + edges.padding[3]
      bounds == <<px, py, px + pw, py + ph>>
      isScroller == LayoutIsScroller(g, box)
      isFlex == LayoutIsFlex(box)
      isStacked == IF isFlex THEN box.v[N("flex-direction")] \in {N("column"), N("column-reverse")} ELSE FALSE
      isTurned == IF isFlex THEN box.v[N("flex-wrap")] = N("wrap-reverse") ELSE FALSE
      isUpward == IF ~isFlex THEN FALSE ELSE IF isStacked THEN box.v[N("flex-direction")] = N("column-reverse") ELSE isTurned
      isBackward == IF ~isFlex THEN FALSE ELSE IF isStacked THEN isTurned ELSE box.v[N("flex-direction")] = N("row-reverse")
      isLeftward == (box.v[N("direction")] = N("rtl")) # isBackward
      isLeft == ~isShut /\ (box.node = Null \/ height = LayoutMax(natural, 0))
      \* The area that a box scrolls has the margins of its kids and its own padding after them, but no margin that collapses with its own.
      \* What only overflows a box that doesn't scroll has no padding after it, and the margins of its blocks and floats don't count.
      isRanged == isScroller \/ "isField" \in DOMAIN box
      pads == IF isRanged THEN edges.padding ELSE LayoutFlush
      floating == {box.kids[i].node : i \in {k \in DOMAIN box.kids : IF LayoutIsLoose(box.kids[k]) THEN box.kids[k].flow # "positioned" ELSE FALSE}}
      placing == {box.kids[i].node : i \in {k \in DOMAIN box.kids : ~LayoutIsLoose(box.kids[k]) /\ (isRanged \/ isFlex \/ LayoutIsGrid(box) \/ box.kids[k].k = "atom")}}
      flowing == placing \cup (IF isRanged THEN floating \cup FieldScrolled(g.s, box) ELSE {})
      Ends(acc, one) ==
        LET isBox == one.k = "box"
            past == IF "out" \in DOMAIN one /\ ~isBox THEN one.out ELSE LayoutFlush
            kid == box.kids[CHOOSE i \in DOMAIN box.kids : box.kids[i].node = one.node]
            \* The margins of blocks can collapse, so that the last one's are those that the container's end has. A negative one still moves its box's end.
            isFollowed == kid.k = "block" /\ ~isFlex /\ ~LayoutIsGrid(box) /\ one.node \notin floating
            shift == LayoutNudge(kid.v, w, h)
            drift == LayoutNudged(kid, w, h)
            nudge == IF one.node \notin placing \cup floating THEN <<0, 0>> ELSE IF kid.k = "text" THEN <<0, 0>> ELSE <<shift[1] + drift[1], shift[2] + drift[2]>>
            fromX == one.x - nudge[1]
            fromY == one.y - nudge[2]
            before == IF isLeftward THEN fromX - past[4] - (IF isBox THEN one.margin[4] ELSE 0) - pads[4] ELSE acc[1]
            above == IF isUpward THEN fromY - (IF isBox THEN one.margin[1] ELSE 0) - pads[1] ELSE acc[2]
            right == fromX + one.w + past[2] + (IF isBox THEN one.after[1] ELSE 0) + pads[2]
            bottom == IF isBox THEN fromY + one.h + (IF one.node \notin placing \cup floating THEN 0 ELSE IF isFollowed THEN LayoutMin(one.after[2], 0) ELSE one.after[2]) + pads[3] ELSE acc[4]
        IN IF one.k = "marker" \/ one.node \notin flowing \/ one.clip # <<>> THEN acc ELSE <<LayoutMin(acc[1], before), LayoutMin(acc[2], above), LayoutMax(acc[3], right), LayoutMax(acc[4], bottom)>>
      tracks == IF grid = Absent THEN bounds ELSE GridReach(grid, bounds, edges.padding)
      rested == IF ~isRanged THEN (IF LayoutHasLines(box) THEN [bounds EXCEPT ![4] = LayoutMax(@, inner.bottom)] ELSE bounds) ELSE <<tracks[1], tracks[2], tracks[3], LayoutMax(tracks[4], inner.bottom + (IF isLeft THEN 0 ELSE LayoutCollapsed(inner.trail)) + edges.padding[3])>>
      begun == IF box.node = Null THEN bounds ELSE WebFold(Ends, rested, inner.frags)
      isHolder == IF box.node = Null THEN FALSE ELSE LayoutHolds(box.v) \/ box.node = g.root
      \* What an anchored box is placed in, which is all that the box scrolls to.
      scrollable ==
        IF ~(box.node = g.root \/ LayoutIsScroller(g, box)) \/ ~\E i \in DOMAIN inner.pending : inner.pending[i].box.v[N("-anchored")] THEN Absent
        ELSE IF box.node = g.root THEN <<LayoutMin(0, px), LayoutMin(0, py), LayoutMax(g.view[1], px + pw), LayoutMax(g.view[2], py + ph)>>
        ELSE LET range == LayoutRange(ModeReach(g, inner.frags, box.node, begun, LayoutOpen(bounds, isLeftward, isUpward)), bounds, isLeftward, isUpward)
             IN <<px + range[1], py + range[2], pw + range[3] - range[1], ph + range[4] - range[2]>>
      held == IF isHolder THEN LayoutHeld(g, box, inner.pending, px, py, pw, ph, grid, [frags |-> IF scrollable = Absent THEN inner.frags ELSE LayoutStood(g, inner.frags, box, bounds, <<scrollable[1], scrollable[2], scrollable[1] + scrollable[3], scrollable[2] + scrollable[4]>>, edges.padding), port |-> scrollable]) ELSE [frags |-> <<>>, pending |-> inner.pending]
      \* The legend is outside of what scrolls in the fieldset, and what it holds is placed in the fieldset's own padding box.
      title == IF legend = 0 THEN [frags |-> <<>>, pending |-> <<>>] ELSE LayoutTitled(box, titled, box.kids[legend], left, y + LayoutMax(plain.border[1] - titled.h, 0) \div 2, w)
      titles == IF isHolder THEN LayoutHeld(g, box, title.pending, px, y + plain.border[1], pw, ph + spill, Absent, [frags |-> inner.frags \o held.frags, port |-> Absent]) ELSE [frags |-> <<>>, pending |-> title.pending]
      content == inner.frags \o held.frags
      reach == ModeReach(g, content, box.node, begun, IF isScroller THEN LayoutOpen(bounds, isLeftward, isUpward) ELSE LayoutUnbound)
      ranged == LayoutRange(reach, bounds, isLeftward, isUpward)
      spare == IF drop >= 0 THEN ranged ELSE [ranged EXCEPT ![2] = LayoutMin(@, drop)]
      ported == LayoutPorted(g, box, content, bounds, reach, spare, edges)
      marker == IF ~hasMark THEN <<>> ELSE LayoutPorted(g, box, LayoutShift(marked.frags, IF box.v[N("direction")] = N("rtl") THEN px + pw + edges.border[2] ELSE x - marked.w, IF inner.first = Absent THEN top + drop ELSE inner.first - LayoutOr(marked.base, marked.h)), bounds, reach, spare, edges).frags
      own == IF box.node = Null THEN <<>> ELSE <<(IF "stands" \in DOMAIN box THEN [stands |-> box.stands] ELSE <<>>) @@ [LayoutFrame(box.node, box.v, x, y, pw + edges.border[2] + edges.border[4], height + sides, edges) EXCEPT !.after = <<LayoutOr(edges.margin[2], 0), LayoutOr(edges.margin[3], 0)>>, !.border = plain.border,
               !.area = ported.area, !.range = ported.range, !.scroll = ported.scroll] @@ (IF grid = Absent THEN <<>> ELSE [grid |-> grid]) @@ (IF "flexed" \notin DOMAIN filled THEN <<>> ELSE [flexed |-> filled.flexed]) @@ (IF legend = 0 THEN <<>> ELSE [titled |-> edges.border[1]]) @@ (IF "decor" \notin DOMAIN filled THEN <<>> ELSE IF filled.decor.gaps = <<>> THEN <<>> ELSE [decor |-> GapsShifted(filled.decor, 0 - x, 0 - y)]) @@ (IF ported.out = LayoutFlush THEN <<>> ELSE [out |-> ported.out])>> \o marker
      margin == IF box.node = Null THEN LayoutNoMargin ELSE LayoutMargin(LayoutOr(edges.margin[3], 0))
      \* A box with layout containment has no baseline (CSS Containment 2 §3.2), and a scroll container keeps its own in its border box (CSS Align §9.1).
      isBaseless == LayoutIsBaseless(box)
      Control == IF isBaseless THEN Absent ELSE LayoutControlBase(g, box, edges, w, y + height + sides, height)
      Based(base) == IF box.display = N("embedded") THEN Control ELSE IF base = Absent \/ isBaseless THEN Absent ELSE IF ~isScroller THEN base ELSE LayoutMax(y, LayoutMin(base, y + height + sides))
  IN [frags |-> own \o title.frags \o titles.frags \o ported.frags, pending |-> titles.pending \o held.pending, floats |-> IF isRoot THEN floats ELSE inner.floats, bottom |-> y + height + sides,
      trail |-> IF isLeft THEN LayoutJoin(margin, inner.trail) ELSE margin, first |-> Based(inner.first), last |-> Based(inner.last)] @@ (IF "early" \in DOMAIN filled THEN [early |-> filled.early] ELSE <<>>) @@ (IF "asks" \in DOMAIN filled /\ ~isBaseless THEN [asks |-> filled.asks] ELSE <<>>) @@ (IF "clamp" \in DOMAIN filled THEN [clamp |-> [tall |-> natural] @@ filled.clamp] ELSE <<>>)
\* A fieldset's first legend in its flow, which is in its border, or 0.
LayoutLegend(g, box) ==
  LET found == {i \in DOMAIN box.kids : box.kids[i].k = "block" /\ (IF box.kids[i].k # "block" THEN FALSE ELSE ~LayoutIsLoose(box.kids[i]) /\ box.kids[i].node # Null /\ WebIsHtml(g.s, box.kids[i].node, {N("legend")}))} IN
  IF box.node = Null \/ box.node.type = "pseudo" THEN 0 ELSE IF ~WebIsHtml(g.s, box.node, {N("fieldset")}) \/ found = {} THEN 0 ELSE CHOOSE i \in found : \A other \in found : i <= other
LayoutTitled(box, titled, legend, x, y, w) ==
  LET spare == LayoutMax(w - titled.w, 0)
      isRight == box.v[N("direction")] = N("rtl")
      word == legend.v[N("justify-self")]
      autos == <<legend.v[N("margin-left")] = N("auto"), legend.v[N("margin-right")] = N("auto")>>
      by == CASE autos[1] /\ autos[2] -> spare \div 2 [] autos[1] -> spare [] autos[2] -> 0 [] word = N("center") -> spare \div 2 [] word = N("right") -> spare [] word = N("left") -> 0 [] word \in {N("end"), N("flow-end"), N("self-end")} -> IF isRight THEN 0 ELSE spare [] OTHER -> IF isRight THEN spare ELSE 0
  IN [frags |-> LayoutShift(titled.frags, x + by, y), pending |-> LayoutShiftWaiting(titled.pending, x + by, y)]
LayoutDone(frags, pending, floats, bottom, trail, first, last) == [frags |-> frags, pending |-> pending, floats |-> floats, bottom |-> bottom, trail |-> trail, first |-> first, last |-> last]
LayoutFill(g, box, x, y, w, h, floats, isOpen) == LayoutFilled(g, IF MarginTrimSides(box) = {} THEN box ELSE [box EXCEPT !.kids = MarginTrimKids(g, box, w)], x, y, w, h, floats, isOpen)
LayoutFilled(g, box, x, y, w, h, floats, isOpen) ==
  IF "isField" \in DOMAIN box THEN FieldFilled(g, box, x, y, w, floats)
  ELSE IF box.display = N("embedded") THEN LayoutDone(IF WebIsHtml(g.s, box.node, {N("frameset")}) THEN FramesetBoxes(g, box.node, x, y, w, LayoutOr(h, 0)) ELSE ShapesOf(StripFree(g), box, x, y, w, LayoutOr(h, 0)), <<>>, floats, y, LayoutNoMargin, Absent, Absent)
  ELSE IF LayoutIsFlex(box) THEN LayoutFlex(g, box, x, y, w, h, floats)
  ELSE IF LayoutIsGrid(box) THEN LayoutGrid(g, box, x, y, w, h, floats)
  ELSE IF ColumnsIsHolder(box) THEN ColumnsFill(g, box, x, y, w, h)
  ELSE IF LayoutHasLines(box) THEN LayoutLines(g, box, x, y, w, h, floats)
  ELSE LET Ready(kid) == LayoutSettled(IF kid.k = "block" /\ LayoutReaches(kid) /\ kid.flow # "positioned" THEN LayoutStretch(kid, w, IF h = Absent /\ box.node \in {Null, g.root, g.body} THEN g.tall ELSE h, LayoutMutes(g, box, kid, w)) ELSE kid, w, h)
           begun == LayoutDone(<<>>, <<>>, floats, y, LayoutNoMargin, Absent, Absent) @@ [isOpen |-> isOpen, start |-> Absent, early |-> Absent, asks |-> <<{}, {}>>]
           paged == WebFold(LAMBDA state, kid : StripNext(g, box, state, Ready(kid), x, w, h), [acc |-> begun, paged |-> IF LayoutIsBaseless(box) THEN [StripBegun EXCEPT !.asks = <<{}, {}>>] ELSE StripBegun], box.kids)
       IN IF g.clamp # Absent THEN ClampFill(g, box, begun, [i \in DOMAIN box.kids |-> Ready(box.kids[i])] \o <<>>, x, w, h) ELSE IF g.strip = Absent THEN WebFold(LAMBDA acc, kid : LayoutNext(g, box, acc, Ready(kid), x, w, h), begun, box.kids) ELSE [StripEnded(g.strip, paged.acc) EXCEPT !.early = paged.paged.early, !.asks = LayoutOr(paged.paged.asks, @)]
\* A container of items with its padding as lengths, since its limits can count that padding too.
LayoutPadded(box, base) ==
  LET names == IF box.node = Null THEN {} ELSE {name \in {N("padding-") \o LayoutSides[i] : i \in 1..4} : FetchFind(box.v[name], <<37>>, 1) # 0}
  IN IF names = {} THEN box ELSE [box EXCEPT !.v = [name \in names |-> LayoutKnownText(name, box.v[name], base)] @@ @]
\* A box whose percentages that limit its size, or give its height, are lengths, where what they're of is known.
LayoutKnownText(name, text, base) ==
  LET call == WebFirstOf(<<FetchStarts(text, N("stretch(")), FetchStarts(text, N("fit-content("))>>, {TRUE}, 1)
      Known(length) == CssNumberText(LayoutNum(LayoutLength(name, length, base))) \o N("px")
      Inner(word) == word \o Known(CssRawText(CssTokensOf(text)[1].args)) \o <<41>>
  IN CASE call = 1 -> Inner(N("stretch(")) [] call = 2 -> Inner(N("fit-content(")) [] OTHER -> Known(text)
LayoutSettled(kid, w, h) == LayoutSettledIn(IF kid.k \in {"text", "break"} \/ kid.flow = "positioned" THEN kid ELSE IF LayoutReaches(kid) THEN LayoutStretch(kid, w, h, <<FALSE, FALSE>>) ELSE kid, w, h)
LayoutReaches(kid) ==
  IF kid.k \notin {"block", "atom"} \/ kid.node = Null THEN FALSE
  ELSE kid.v[N("height")] = N("stretch") \/ kid.v[N("min-height")] = N("stretch") \/ kid.v[N("max-height")] = N("stretch")
       \/ (kid.display = N("embedded") /\ (kid.v[N("width")] = N("stretch") \/ kid.v[N("min-width")] = N("stretch") \/ kid.v[N("max-width")] = N("stretch")))
\* Whether the top and bottom margins of a block count as nothing where it stretches, since they can be those of its container (CSS Sizing 3 §5.3).
LayoutMutes(g, box, kid, w) ==
  LET edges == LayoutEdges(box.v, w)
      isIn == LayoutIsBlock(kid) /\ LayoutIsOpenBox(g, box) /\ box.node # g.root
  IN IF ~isIn THEN <<FALSE, FALSE>> ELSE IF box.node = Null THEN <<TRUE, TRUE>> ELSE <<LayoutInset(edges, 1) = 0, LayoutInset(edges, 3) = 0>>
\* A box whose sizes that stretch are lengths, or what they behave as where the space isn't definite.
LayoutStretch(kid, w, h, mutes) ==
  LET edges == LayoutEdges(kid.v, LayoutOr(w, 0))
      Margin(i) == LayoutOr(edges.margin[i], 0)
      margins == <<Margin(2) + Margin(4), (IF mutes[1] THEN 0 ELSE Margin(1)) + (IF mutes[2] THEN 0 ELSE Margin(3))>>
      Sized(axis) == LET extra == FlexExtra(edges)[axis] IN CssNumberText(LayoutNum(LayoutMax((IF axis = 1 THEN w ELSE h) - margins[axis] - extra, 0) + (IF kid.v[N("box-sizing")] = N("border-box") THEN extra ELSE 0))) \o N("px")
      Of(name, axis, default) == IF kid.v[name] # N("stretch") THEN <<>> ELSE name :> IF (IF axis = 1 THEN w ELSE h) = Absent THEN default ELSE Sized(axis)
      across == IF kid.display # N("embedded") THEN <<>> ELSE Of(N("width"), 1, N("auto")) @@ Of(N("min-width"), 1, N("0px")) @@ Of(N("max-width"), 1, N("none"))
  IN [kid EXCEPT !.v = across @@ Of(N("height"), 2, N("auto")) @@ Of(N("min-height"), 2, N("0px")) @@ Of(N("max-height"), 2, N("none")) @@ @]
LayoutSettledIn(kid, w, h) ==
  LET Of(name, base) == IF base = Absent \/ kid.flow = "positioned" THEN <<>> ELSE IF FetchFind(kid.v[name], <<37>>, 1) = 0 THEN <<>> ELSE name :> LayoutKnownText(name, kid.v[name], base)
      isTold == \E name \in {N("height"), N("min-height"), N("max-height")} : FetchStarts(kid.v[name], N("stretch("))
      margins == IF ~isTold THEN <<>> ELSE Of(N("margin-top"), w) @@ Of(N("margin-bottom"), w)
      calcs == kid.v[N("-calcs")]
      Base(name) == IF kid.flow = "positioned" THEN Absent ELSE CASE name \in {N("min-width"), N("max-width")} -> w [] name \in {N("height"), N("min-height"), N("max-height")} -> h [] OTHER -> Absent
      Known(name) == IF Base(name) = Absent THEN calcs[name] ELSE CssSimplified(calcs[name], <<37>> :> <<NumDiv(LayoutNum(Base(name)), NumFromInt(100)), N("px")>>)
      shares == IF calcs = <<>> THEN <<>> ELSE N("-calcs") :> [name \in DOMAIN calcs |-> Known(name)]
      own == shares @@ Of(N("min-width"), w) @@ Of(N("max-width"), w) @@ Of(N("min-height"), h) @@ Of(N("max-height"), h) @@ Of(N("height"), h) @@ margins
  \* Percentages in an anonymous block are of the height of the box around it (CSS 2 §9.2.1.1).
  IN IF kid.k \in {"text", "break"} THEN kid ELSE IF kid.node = Null THEN IF kid.display = N("anonymous") /\ h # Absent THEN [base |-> h] @@ kid ELSE kid ELSE IF own = <<>> THEN kid ELSE [kid EXCEPT !.v = own @@ @]
\* The next kid of a block container that holds blocks.
LayoutNext(g, box, acc, kid, x, w, h) ==
  LET edges == LayoutEdges(kid.v, w)
      isAnonymous == kid.node = Null
      Low(margin) == IF acc.isOpen THEN acc.bottom ELSE acc.bottom + LayoutCollapsed(LayoutJoin(acc.trail, margin))
      \* Only floats that end below where a block would be without clearance make it clear them (CSS 2 §9.5.2).
      free == LayoutLead(g, kid, w, LayoutFree)
      past == [LayoutFree EXCEPT !.sides = {acc.floats[i].side : i \in {k \in DOMAIN acc.floats : acc.floats[k].y + acc.floats[k].h > Low(free)}}]
      lead == IF past.sides = {} THEN free ELSE LayoutLead(g, kid, w, past)
      isHollow == LayoutIsHollow(g, kid, w) /\ ~LayoutPast(kid.kids, past).isCleared
      above == LayoutCollapsed(acc.trail)
      plain == Low(lead)
      clear == IF isAnonymous THEN N("none") ELSE kid.v[N("clear")]
      cleared == IF g.hasInitials THEN InitialCleared(g, acc.floats, kid, LayoutCleared(acc.floats, clear, plain)) ELSE LayoutCleared(acc.floats, clear, plain)
      isCleared == cleared > plain
      isRoot == ~LayoutIsOpenBox(g, kid)
      whole == LayoutBlockWidth(g, box, kid, edges, w, h)
      Placed(fit, used) == [fit |-> fit, used |-> used, placed |-> LayoutPlace(g, kid, fit.left + used.x, fit.y, used.w, IF isAnonymous THEN Absent ELSE LayoutBlockHeight(g, kid, edges, used.w, h), acc.floats, w)]
      alone == Placed([y |-> cleared, left |-> x, right |-> x + w], whole)
      set == IF isRoot /\ acc.floats # <<>> THEN LayoutBeside(g, box, kid, edges, acc.floats, cleared, x, w, h, whole, Placed) ELSE alone
      used == set.used
      placed == set.placed
      \* A block that scrolls has its last baseline at its end.
      isEnded == LayoutIsScroller(g, kid) /\ ~ModeIsCrossed(kid) /\ ~LayoutIsFlex(kid) /\ ~LayoutIsGrid(kid)
      movedTo == LayoutMoved(kid, placed, w, h)
      placedAt == IF g.strip = Absent \/ isAnonymous THEN movedTo ELSE [movedTo EXCEPT !.frags = StripNudged(@, LayoutNudge(kid.v, w, h)[2])]
      \* An automatic margin reaches the container's edge, also past a float (CSS 2 §10.3.3).
      before == set.fit.left - x + used.x
      settled == <<LayoutOr(edges.margin[1], 0), w - before - used.w - LayoutInset(edges, 2) - LayoutInset(edges, 4), LayoutOr(edges.margin[3], 0), before>>
      moved == IF edges.margin[2] # Absent /\ edges.margin[4] # Absent THEN placedAt ELSE [placedAt EXCEPT !.frags = LayoutMargined(@, [settled EXCEPT ![2] = LayoutOr(edges.margin[2], @), ![4] = LayoutOr(edges.margin[4], @)])]
  IN CASE kid.k = "text" -> acc
       [] kid.flow = "positioned" -> [acc EXCEPT !.pending = Append(@, IF FetchStarts(kid.v[N("-display")], N("inline")) THEN LayoutStaticInline(box, kid, acc.floats, x, acc.bottom + (IF acc.isOpen THEN 0 ELSE above), w) ELSE LayoutStatic(box, kid, x, acc.bottom + (IF acc.isOpen THEN 0 ELSE above), w))]
       [] kid.flow = "float" -> LayoutFloat(g, acc, kid, x, acc.bottom + (IF acc.isOpen THEN 0 ELSE above), w, h) @@ [isOpen |-> acc.isOpen, start |-> Absent, early |-> Absent, asks |-> <<{}, {}>>] @@ acc
       [] isHollow /\ ~isCleared -> [acc EXCEPT !.frags = @ \o moved.frags, !.pending = @ \o moved.pending, !.floats = placed.floats, !.start = Absent, !.asks = <<{}, {}>>, !.trail = IF acc.isOpen THEN @ ELSE LayoutJoin(@, LayoutThrough(g, kid, w))]
       \* The margins of an empty block with clearance collapse with those that follow, but not with its container's (CSS 2 §8.3.1).
       [] isHollow -> [acc EXCEPT !.frags = @ \o moved.frags, !.pending = @ \o moved.pending, !.floats = placed.floats, !.start = cleared, !.asks = <<{}, {}>>, !.bottom = cleared - LayoutCollapsed(lead), !.trail = LayoutThrough(g, kid, w), !.isOpen = FALSE] @@ [isHeld |-> TRUE]
       [] OTHER -> [frags |-> acc.frags \o moved.frags, pending |-> acc.pending \o moved.pending, floats |-> placed.floats, bottom |-> placed.bottom, trail |-> placed.trail, first |-> IF acc.first = Absent THEN placed.first ELSE acc.first, last |-> IF isEnded THEN placed.bottom + LayoutOr(edges.margin[3], 0) ELSE IF placed.last = Absent THEN acc.last ELSE placed.last, isOpen |-> FALSE, start |-> set.fit.y, early |-> IF "early" \in DOMAIN placed THEN placed.early ELSE Absent, asks |-> IF "asks" \in DOMAIN placed THEN placed.asks ELSE <<{}, {}>>] @@ (IF "clamp" \in DOMAIN placed THEN [clamp |-> placed.clamp] ELSE <<>>)
\* The least width that a formatting context's border box needs beside floats.
LayoutLeast(g, box, kid, edges, w, h) == LayoutInset(edges, 2) + LayoutInset(edges, 4) + LayoutBlockWidth(g, box, kid, edges, IF kid.display = N("embedded") THEN w ELSE 0, h).w
\* A formatting context beside floats (CSS 2 §9.5), which goes where the least that it needs fits. The floats take up its margins. Its height
\* shows whether it reaches floats further down.
LayoutBeside(g, box, kid, edges, given, y, x, w, h, whole, Placed(_, _)) ==
  LET \* A float whose margin box has no width leaves nothing to overlap.
      floats == SelectSeq(given, LAMBDA one : one.w > 0)
      isBack == box.v[N("direction")] = N("rtl")
      \* A margin at the end of the line may run past its container, and an automatic width takes up negative margins.
      isOpen == kid.v[N("width")] \in {N("auto"), N("stretch")}
      Room(margin, isEnd) == LET own == LayoutOr(margin, 0) IN IF own < 0 THEN IF isOpen THEN 0 ELSE own ELSE IF isEnd THEN 0 ELSE own
      isShare == FetchFind(kid.v[N("width")], <<37>>, 1) # 0
      width == LayoutLength(N("width"), kid.v[N("width")], w)
      own == IF ~isShare \/ width = Absent THEN kid ELSE [kid EXCEPT !.v = (N("width") :> CssNumberText(LayoutNum(width)) \o N("px")) @@ @]
      \* Beside a float, an automatic width only fills what is left in the container, even where a negative margin would take it further.
      Left(margin, taken) == IF margin = Absent THEN margin ELSE IF taken = 0 /\ (margin >= 0 \/ ~isOpen) THEN margin ELSE LayoutMax(margin - taken, 0)
      reaching == IF kid.display # N("embedded") THEN {} ELSE FlexReaching([node |-> kid.node, v |-> LayoutValues(g, kid.node)], 1)
      Reached(sides, space) == IF reaching = {} THEN own ELSE FlexLined(own, reaching, sides, 1, space)
      Wide(from, to) == LET sides == [edges EXCEPT !.margin[4] = Left(@, from - x), !.margin[2] = Left(@, x + w - to)] IN LayoutBlockWidth(g, box, Reached(sides, to - from), sides, to - from, h)
      least == LayoutLeast(g, box, Reached(edges, 0), edges, w, h)
      Fitted(tall) == LET spot == LayoutFit(floats, y, least, tall, x + Room(edges.margin[4], isBack), x + w - Room(edges.margin[2], ~isBack))
                          band == LayoutBand(floats, spot.y, tall, x, x + w)
                          fit == [y |-> spot.y, left |-> band[1], right |-> band[2]]
                      IN Placed(fit, IF fit.left = x /\ fit.right = x + w THEN whole ELSE Wide(fit.left, fit.right))
      begun == Fitted(1)
      tall == LayoutMax(begun.placed.bottom - begun.fit.y, 1)
      band == LayoutBand(floats, begun.fit.y, tall, x, x + w)
  IN IF band[1] = begun.fit.left /\ band[2] = begun.fit.right THEN begun ELSE Fitted(tall)
\* A positioned box at its static position in a block container, whose rectangle there has no height (CSS Positioned Layout 3 §3.5.3).
LayoutStatic(box, kid, x, y, w) ==
  LET \* No block follows an align-items of its container (csswg issue 12121).
      bare == [box EXCEPT !.v[N("align-items")] = N("normal")]
      aligns == <<LayoutToward(box, kid, 1), LayoutToward(bare, kid, 2)>>
      isPlain == aligns[1].isStretched /\ aligns[2].isStretched
  IN [box |-> kid, x |-> x, y |-> y, right |-> x + w, isRight |-> isPlain /\ box.v[N("direction")] = N("rtl"), within |-> Null, rect |-> IF isPlain THEN Absent ELSE [w |-> w, h |-> 0, node |-> Null, aligns |-> aligns]]
\* The same for a box that would have been inline, alone on a line.
LayoutStaticInline(box, kid, floats, x, y, w) ==
  LET free == LayoutBand(floats, y, 1, x, x + w)
      isRight == box.v[N("direction")] = N("rtl")
      Precedes(i) == LayoutIsBlock(box.kids[i]) /\ \E k \in (i + 1)..Len(box.kids) : box.kids[k] = kid
      isLater == IF box.v[N("text-indent")] = N("0px") THEN FALSE ELSE \E i \in DOMAIN box.kids : Precedes(i)
      indent == LayoutIndent((IF isLater THEN [isLater |-> TRUE] ELSE <<>>) @@ box, w, "first")
      band == IF isRight THEN <<free[1], free[2] - indent>> ELSE <<free[1] + indent, free[2]>>
      align == box.v[N("text-align")]
      at == CASE align \in {N("center"), N("-webkit-center")} -> (band[1] + band[2]) \div 2
              [] align \in {N("left"), N("-webkit-left")} -> band[1]
              [] align \in {N("right"), N("-webkit-right")} -> band[2]
              [] OTHER -> IF (align = N("end")) = isRight THEN band[1] ELSE band[2]
  IN [LayoutStatic(box, kid, x, y, w) EXCEPT !.x = at, !.right = at, !.isRight = isRight, !.rect = Absent]
\* A relatively positioned box moves after its layout (CSS 2 §9.4.3).
LayoutNudged(box, w, h) ==
  LET Add(acc, v) == LET one == LayoutNudge(v, w, h) IN <<acc[1] + one[1], acc[2] + one[2]>> IN IF "nudges" \in DOMAIN box THEN WebFold(Add, <<0, 0>>, box.nudges) ELSE <<0, 0>>
LayoutMoved(box, placed, w, h) ==
  LET own == IF box.node = Null THEN <<0, 0>> ELSE LayoutNudge(box.v, w, h)
      up == LayoutNudged(box, w, h)
      by == <<own[1] + up[1], own[2] + up[2]>>
  IN
  IF by = <<0, 0>> THEN [frags |-> placed.frags, pending |-> placed.pending] ELSE [frags |-> LayoutShift(placed.frags, by[1], by[2]), pending |-> LayoutShiftWaiting(placed.pending, by[1], by[2])]
LayoutNudge(v, w, h) ==
  LET Side(name, base) == LayoutLength(name, v[name], base)
      left == Side(N("left"), w)
      right == Side(N("right"), w)
      top == Side(N("top"), h)
      \* The side that wins is the start of the containing block (CSS 2 §9.4.3).
      isBack == right # Absent /\ (IF N("-ahead") \in DOMAIN v THEN v[N("-ahead")] ELSE v[N("direction")]) = N("rtl")
  IN IF v[N("position")] # N("relative") THEN <<0, 0>> ELSE <<IF left # Absent /\ ~isBack THEN left ELSE 0 - LayoutOr(right, 0), IF top # Absent THEN top ELSE 0 - LayoutOr(Side(N("bottom"), h), 0)>>
LayoutShiftWaiting(pending, dx, dy) == [i \in DOMAIN pending |-> [pending[i] EXCEPT !.x = @ + dx, !.right = @ + dx, !.y = @ + dy]] \o <<>>

\* The content width that a size property asks for, whose words ask for the box's content or the free width (CSS Sizing 3 §5 and 4 §6).
LayoutWide(g, box, name, base, extra, free) ==
  LET word == box.v[name]
      isLimited == FetchStarts(word, N("fit-content("))
      span == LayoutSpan(g, IF base = Absent THEN box ELSE LayoutPadded(box, base))
      Fit(size) == LayoutMin(LayoutMax(span[1], size), span[2])
      Made(size) == LayoutCalced(box.v, name, size, base, extra)
      isLed == name = N("width") /\ box.display # N("embedded") /\ AspectIsLed(box, base)
      \* A percentage of a width that isn't known yet is of zero in a minimum (https://drafts.csswg.org/css-sizing-3/#cyclic-percentage-contribution).
      whole == IF base = Absent /\ name = N("min-width") THEN IF FetchFind(word, <<37>>, 1) # 0 THEN 0 ELSE base ELSE base
  IN CASE isLed -> Made(AspectWide(box, N("height"), base, extra))
       [] box.display = N("embedded") \/ ~(isLimited \/ word \in {N("min-content"), N("max-content"), N("fit-content"), N("stretch")}) -> LET size == LayoutSize(box.v, name, whole, extra) IN IF size = Absent \/ ~LayoutIsTable(box) THEN size ELSE size + TableOver(g, box)
       [] word = N("min-content") -> Made(span[1]) [] word = N("max-content") -> Made(span[2])
       [] isLimited -> LET room == LayoutStretched(box.v, name, base, extra, 2) IN IF room = Absent THEN Absent ELSE Made(Fit(room))
       [] free = Absent -> Absent [] word = N("stretch") -> Made(free) [] OTHER -> Made(Fit(free))
\* A button or a select is as wide as its content where another block fills its container (HTML §15.5.3, §15.5.16).
LayoutWideOf(g, box, base, extra, free) ==
  LET isFitting == IF box.node = Null \/ box.v[N("width")] # N("auto") THEN FALSE ELSE box.node.type = "object" /\ (WebIsHtml(g.s, box.node, {N("button"), N("select")}) \/ (WebIsHtml(g.s, box.node, {N("input")}) /\ WebInputType(g.s, box.node) \in {N("button"), N("reset"), N("submit")}))
  IN LayoutWide(g, IF isFitting THEN [box EXCEPT !.v[N("width")] = N("fit-content")] ELSE box, N("width"), base, extra, free)
LayoutBoundWide(g, box, size, base, extra, free) ==
  LET most == LayoutWide(g, box, N("max-width"), base, extra, free)
      least == LayoutWide(g, box, N("min-width"), base, extra, free)
      high == IF most = Absent THEN size ELSE LayoutMin(size, most)
  IN IF least = Absent THEN high ELSE LayoutMax(high, least)
\* The same with the limits that a ratio brings from the height.
LayoutClampWide(g, box, size, base, extra, free) ==
  IF box.v[N("aspect-ratio")] = N("auto") THEN LayoutBoundWide(g, box, size, base, extra, free)
  ELSE IF AspectIsLoose(box, N("width")) \/ (base = Absent /\ AspectIsLed(box, base)) THEN AspectClamp(g, box, size, base, extra, LayoutWide(g, box, N("min-width"), base, extra, free), LayoutWide(g, box, N("max-width"), base, extra, free))
  ELSE LayoutMax(LayoutBoundWide(g, box, size, base, extra, free), IF box.v[N("min-width")] \in LayoutContentWords THEN LayoutOr(AspectWide(box, N("height"), base, extra), 0) ELSE 0)
\* Where an align attribute above a block puts it, or the text alignment that browsers have for that, or Absent (HTML §15.3.2).
LayoutLean(s, box, node) ==
  LET word == box.v[N("text-align")]
      Told(of) == LET align == WebLower(WebAttrOr(s, of, N("align"), <<>>)) IN
        CASE of.type = "pseudo" -> Absent [] WebIsHtml(s, of, {N("center")}) -> N("center") [] ~WebIsHtml(s, of, {N("div")} \cup CssTableParts) -> Absent
          [] align \in {N("center"), N("middle")} -> N("center") [] align = N("justify") -> N("left") [] align \in {N("left"), N("right")} -> align [] OTHER -> Absent
      isOwn == node.type # "pseudo" /\ WebIsHtml(s, node, {N("table"), N("hr")}) /\ WebHasAttr(s, node, N("align"))
      above == SelectSeq(Tail(LayoutUps(s, node)), LAMBDA up : Told(up) # Absent)
  IN IF FetchStarts(word, N("-webkit-")) THEN SubSeq(word, 9, Len(word)) ELSE IF isOwn \/ above = <<>> THEN Absent ELSE Told(above[1])
\* The word of a block's justify-self, which an anonymous box and a box in one don't have. The justify-items of an inline box applies to nothing.
LayoutAsked(g, box, kid) ==
  LET word == IF kid.node = Null THEN N("normal") ELSE GridAlign(box, kid, 1).word
      up == SelectSeq(Tail(LayoutUps(g.s, kid.node)), LAMBDA one : LayoutValues(g, one)[N("display")] # N("contents"))[1]
  IN IF word = N("normal") \/ kid.v[N("justify-self")] # N("auto") THEN word ELSE IF box.node = Null THEN N("normal") ELSE IF LayoutValues(g, up)[N("display")] = N("inline") THEN N("normal") ELSE word
\* The used width and place of a block in the flow (CSS 2 §10.3.3 and CSS Align 3 §6.1.1).
LayoutBlockWidth(g, box, kid, edges, room, h) ==
  LET extra == LayoutInset(edges, 2) + LayoutInset(edges, 4)
      left == edges.margin[4]
      right == edges.margin[2]
      natural == IF kid.display = N("embedded") THEN LayoutEmbeddedSize(g, kid, edges, room, h).w ELSE Absent
      free == LayoutMax(room - extra - LayoutOr(left, 0) - LayoutOr(right, 0), 0)
      asked == IF kid.node = Null THEN Absent ELSE LayoutWideOf(g, kid, room, extra, free)
      given == IF natural # Absent THEN natural ELSE asked
      span == LayoutPlacedSpan(g, ModeEdged(kid, edges))
      word == LayoutAsked(g, box, kid)
      isStretched == word = N("stretch") /\ left # Absent /\ right # Absent
      isFit == IF word = N("normal") THEN LayoutIsTable(kid) \/ ModeIsCrossed(kid) ELSE ~isStretched
      stretched == IF isFit THEN LayoutMin(LayoutMax(span[1], free), span[2]) ELSE free
      size == IF natural # Absent THEN natural ELSE LET bound == LayoutClampWide(g, kid, IF asked # Absent THEN asked ELSE LayoutCalced(kid.v, N("width"), stretched, room, extra), room, extra, free) IN IF LayoutIsTable(kid) THEN LayoutMax(bound, span[1]) ELSE bound
      spare == LayoutMax(room - extra - size - LayoutOr(left, 0) - LayoutOr(right, 0), 0)
      isRight == box.v[N("direction")] = N("rtl")
      isAuto == given = Absent /\ size = stretched /\ ~isFit
      toward == LayoutToward(box, kid, 1)
      over == room - extra - size - LayoutOr(left, 0) - LayoutOr(right, 0)
      isMoved == word \notin {N("normal"), N("stretch")} /\ left # Absent /\ right # Absent
      lean == IF word # N("normal") \/ left = Absent \/ right = Absent \/ spare = 0 THEN Absent ELSE LayoutLean(g.s, box, kid.node)
      offset == IF isMoved THEN left + (IF GridAlign(box, kid, 1).isSafe /\ over < 0 THEN IF isRight THEN over ELSE 0 ELSE CASE toward.way = "middle" -> over \div 2 [] toward.way = "high" -> over [] OTHER -> 0)
                ELSE IF lean # Absent THEN left + (CASE lean = N("center") -> spare \div 2 [] lean = N("right") -> spare [] OTHER -> 0)
                ELSE IF isAuto /\ (~isRight \/ over >= 0) THEN LayoutOr(left, 0) ELSE IF left = Absent THEN IF right = Absent THEN spare \div 2 ELSE spare ELSE IF isRight /\ right # Absent THEN room - extra - size - right ELSE left
  IN IF kid.node = Null THEN [x |-> 0, w |-> IF LayoutIsTable(kid) THEN LayoutMin(LayoutMax(span[1], room), span[2]) ELSE room] ELSE [x |-> offset, w |-> size]
LayoutBlockHeight(g, kid, edges, w, base) ==
  LET extra == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      asked == LayoutSize(kid.v, N("height"), QuirkBase(g, kid.v, base), extra)
      free == [kid EXCEPT !.v = (N("height") :> N("auto")) @@ (N("min-height") :> N("0px")) @@ (N("max-height") :> N("none")) @@ LayoutUncalced(kid.v, {N("height"), N("min-height"), N("max-height")}) @@ @]
      content == FlexTall(g, free, edges, w, <<w, base>>)
      \* The height of a table is a minimum for its content (https://drafts.csswg.org/css-tables-3/#computing-the-table-height).
      natural == IF asked # Absent /\ LayoutIsTable(kid) THEN LayoutMax(content, asked) ELSE content
      whole == IF kid.v[N("box-sizing")] = N("border-box") THEN w + LayoutInset(edges, 2) + LayoutInset(edges, 4) ELSE w
      \* A width that follows from a calculated height isn't what that height is calculated from.
      isLed == kid.v[N("width")] = N("auto") /\ N("height") \in DOMAIN kid.v[N("-calcs")]
      told == IF isLed THEN kid ELSE [kid EXCEPT !.v = (N("width") :> CssNumberText(LayoutNum(whole)) \o N("px")) @@ (N("min-width") :> N("0px")) @@ (N("max-width") :> N("none")) @@ (IF kid.v[N("width")] = N("auto") THEN N("-natural") :> TRUE ELSE <<>>) @@ LayoutUncalced(kid.v, {N("width"), N("min-width"), N("max-width")}) @@ @]
  IN IF kid.display = N("embedded") THEN LayoutEmbeddedSize(g, told, edges, w, base).h
     ELSE IF asked = Absent THEN Absent ELSE LayoutClampTall(kid.v, asked, natural, base, extra)
\* The content size of an image, a frame or a control (CSS 2 §10.3.2 and §10.6.2).
LayoutEmbeddedSize(g, kid, edges, room, base) == IF ModeIsTurned(kid) THEN ModeEmbeddedSize(g, kid, edges, room, base) ELSE LayoutPlainSize(g, kid, edges, room, base)
LayoutPlainSize(g, kid, edges, room, base) ==
  LET v == kid.v
      wide == LayoutInset(edges, 2) + LayoutInset(edges, 4)
      tall == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      w == LayoutSize(v, N("width"), room, wide)
      own == LayoutNatural(g, kid)
      isHeld == LayoutHeldSize(kid, 1) # Absent \/ LayoutHeldSize(kid, 2) # Absent
      natural == IF ~isHeld THEN own ELSE [w |-> IF LayoutHeldSize(kid, 1) = Absent THEN own.w ELSE LayoutHeldSize(kid, 1) + (IF TypedEnds(v[N("contain-intrinsic-width")], N("none")) THEN PickArrow(g, kid.node) ELSE 0), h |-> IF LayoutHeldSize(kid, 2) = Absent \/ (kid.v[N("contain-intrinsic-height")] = N("none") /\ WebIsHtml(g.s, kid.node, {N("select")})) THEN own.h ELSE LayoutHeldSize(kid, 2), isScaled |-> FALSE]
      shares == WebFieldOr(natural, "shares", <<natural.w, natural.h>>)
      hasOwn == natural.isScaled /\ shares[1] > 0 /\ shares[2] > 0
      told == AspectOf(kid)
      ratio == IF told = Absent THEN Absent ELSE IF told.isAuto /\ hasOwn THEN Absent ELSE told
      isScaled == hasOwn \/ ratio # Absent
      asked == LayoutSize(v, N("height"), QuirkBase(g, v, base), tall)
      h == IF asked = Absent /\ w = Absent /\ N("height") \in DOMAIN v[N("-calcs")] THEN LayoutCalced(v, N("height"), natural.h, base, tall) ELSE asked
      Scaled(size, one, other) == LayoutUnits(NumDiv(NumMul(LayoutNum(size), LayoutNum(one)), LayoutNum(other)))
      Across(size) == IF ratio = Absent THEN Scaled(size, shares[1], shares[2]) ELSE AspectAcross(v, ratio, size, wide, tall)
      Down(size) == IF ratio = Absent THEN Scaled(size, shares[2], shares[1]) ELSE AspectDown(v, ratio, size, wide, tall)
      margins == LayoutOr(edges.margin[2], 0) + LayoutOr(edges.margin[4], 0)
      \* An image with a ratio but no size of its own is as wide as its container.
      isFilling == isScaled /\ room # Absent /\ w = Absent /\ h = Absent /\ WebFieldOr(natural, "isFilling", FALSE)
      Wide(size) == LayoutCalced(v, N("width"), size, room, wide)
      Bounded(size) == LayoutClampTo(v, size, N("width"), IF asked # Absent /\ isScaled THEN Across(LayoutClampTall(v, asked, natural.h, base, tall)) ELSE natural.w, room, wide)
      \* The automatic minimum of a control whose height gives its width.
      isFloored == ratio # Absent /\ w = Absent /\ h # Absent /\ "isField" \in DOMAIN kid /\ v[N("min-width")] = N("auto") /\ ~LayoutScrollsOn(v, 1)
      usedWide == Bounded(LayoutMax(IF isFloored THEN natural.w ELSE 0, IF isFilling THEN Wide(LayoutMax(0, WebFieldOr(kid, "room", room) - wide - margins)) ELSE IF w # Absent THEN w ELSE Wide(IF h # Absent /\ isScaled THEN Across(LayoutClampTall(v, h, natural.h, base, tall)) ELSE natural.w)))
      high == IF h # Absent THEN h ELSE LayoutCalced(v, N("height"), IF isScaled /\ ~((w = Absent \/ N("-natural") \in DOMAIN v) /\ ratio = Absent /\ ~isFilling /\ usedWide = natural.w) THEN Down(usedWide) ELSE IF FieldIsFree(g, kid.node) THEN FieldTall(g, kid, usedWide) ELSE natural.h, base, tall)
      usedTall == LayoutClampTall(v, high, IF isScaled /\ w # Absent THEN Down(usedWide) ELSE natural.h, base, tall)
      \* A limit on the height of an image without a width scales its width too (CSS 2 §10.4).
      isPulled == isScaled /\ w = Absent /\ h = Absent /\ usedTall # high
  IN [w |-> IF isPulled THEN LayoutClamp(v, Wide(Across(usedTall)), N("width"), room, wide) ELSE usedWide, h |-> usedTall]
\* Whether an image has a ratio but nothing that gives it a size, so that its container does (CSS Sizing 3 §5.1).
LayoutIsUnsized(g, box) ==
  IF box.display # N("embedded") THEN FALSE ELSE IF box.v[N("width")] # N("auto") \/ box.v[N("height")] # N("auto") \/ LayoutHeldSize(box, 1) # Absent THEN FALSE
  ELSE LET natural == LayoutNatural(g, box) IN WebFieldOr(natural, "isFilling", FALSE) /\ (natural.isScaled \/ AspectOf(box) # Absent)
\* The width of a number of characters, from the average and the widest one of a font, in whole pixels (HTML §15.5.6).
LayoutCharacters(font, count) == LET Whole(units) == ((units + 32) \div 64) * 64 IN (count - 1) * Whole(font.advance) + LayoutMax(Whole(font.advance), Whole(font.size))
LayoutSizedTypes == {N("text"), N("search"), N("tel"), N("url"), N("email"), N("password")}
\* Natural sizes. HTML leaves those of controls to the host.
LayoutNatural(g, kid) ==
  LET own == LayoutOwnNatural(g, kid)
      view == LayoutView(kid.v, own)
  IN IF view = LayoutWholeView THEN own ELSE [own EXCEPT !.w = LayoutUnits(NumMul(LayoutNum(@), view[3])), !.h = LayoutUnits(NumMul(LayoutNum(@), view[4]))]
\* The part of an element's content that stands for all of it, as its left, top, width and height in shares of the natural size (CSS Images 5 §5.1).
\* A part without an area changes nothing, as in browsers.
LayoutWholeView == <<PosZero, PosZero, OneNum, OneNum>>
LayoutView(v, own) ==
  LET size == <<LayoutNum(own.w), LayoutNum(own.h)>>
      shape == CssNoSpace(CssTokensOf(v[N("object-view-box")]))[1]
      box == RimEdges(WebLower(shape.v), CssNoSpace(shape.args), size)
  IN IF v[N("object-view-box")] = N("none") \/ ~WebFieldOr(own, "isSized", FALSE) \/ own.w <= 0 \/ own.h <= 0 THEN LayoutWholeView
     ELSE IF ~NumLess(box[1], box[3]) \/ ~NumLess(box[2], box[4]) THEN LayoutWholeView
     ELSE <<NumDiv(box[1], size[1]), NumDiv(box[2], size[2]), NumDiv(NumSub(box[3], box[1]), size[1]), NumDiv(NumSub(box[4], box[2]), size[2])>>
LayoutViewOf(g, node, stands) ==
  LET v == LayoutValues(g, node)
      kid == [node |-> node, v |-> v]
  IN IF v[N("object-view-box")] = N("none") THEN LayoutWholeView ELSE LayoutView(v, LayoutOwnNatural(g, IF stands = Absent THEN kid ELSE [stands |-> stands] @@ kid))
LayoutOwnNatural(g, kid) ==
  LET node == kid.node
      font == LayoutFont(kid.v)
      image == ImageShown(g, node)
      video == MediaNatural(g.s, node)
      type == WebLower(WebAttrOr(g.s, node, N("type"), N("text")))
      zoom == kid.v[N("-zoom")]
      Sized(w, h, isScaled) == [w |-> w, h |-> h, isScaled |-> isScaled]
      Zoomed(w, h, isScaled) == IF zoom = OneNum THEN Sized(w, h, isScaled) ELSE Sized(LayoutUnits(NumMul(LayoutNum(w), zoom)), LayoutUnits(NumMul(LayoutNum(h), zoom)), isScaled)
      Side(name, default) == LET n == WebParseInteger(WebAttrOr(g.s, node, name, <<>>)) IN 64 * (IF n = Absent THEN default ELSE IF n.k # "int" \/ n.i < 0 \/ (n.i = 0 /\ name \in {N("cols"), N("rows")}) THEN default ELSE n.i)
      box == SvgBoxOf(g.s, node)
      hasRatio == IF box = Absent THEN FALSE ELSE NumLess(PosZero, box[3]) /\ NumLess(PosZero, box[4]) /\ SvgAspectSeen(g.s, node)[1] # 1
      \* Only absolute lengths give an svg element a natural size (csswg issue 14117).
      Given(name) == LET ts == CssNoSpace(CssTokensOf(WebAttrOr(g.s, node, name, <<>>))) IN IF Len(ts) # 1 THEN Absent ELSE IF ts[1].t = "number" \/ (IF ts[1].t = "dimension" THEN WebLower(ts[1].v) \in DOMAIN CssAbsolute ELSE FALSE) THEN ImageVectorSides(g.s, node, <<>>)[IF name = N("width") THEN "width" ELSE "height"] ELSE Absent
      \* A side of nothing beside one of something comes from the ratio.
      Beside(side, other) == IF side = Absent \/ other = Absent \/ ~hasRatio THEN side ELSE IF NumIsZero(side) /\ NumLess(PosZero, other) THEN Absent ELSE side
      sides == LET wide == Beside(Given(N("width")), Given(N("height"))) high == Beside(Given(N("height")), Given(N("width"))) IN [width |-> wide, height |-> high, ratio |-> IF wide # Absent /\ high # Absent THEN NumDiv(wide, high) ELSE IF hasRatio THEN NumDiv(box[3], box[4]) ELSE Absent]
      \* A picture's side that is nearly a whole unit counts as one, as in browsers.
      Near(side) == LayoutUnits(NumAdd(side, CssRatio(1, 65536)))
      Pictured(own) ==
        IF own = Absent THEN Sized(0, 0, FALSE) ELSE (IF ~own.isScaled THEN <<>> ELSE IF NumIsZero(own.width) \/ NumIsZero(own.height) THEN [shares |-> <<LayoutUnits(NumMul(own.ratio, NumFromInt(1000))), 64000>>] ELSE <<>>) @@ [isFilling |-> own.isFilling, isSized |-> own.isSized] @@ Zoomed(Near(own.width), Near(own.height), own.isScaled)
  IN CASE "stands" \in DOMAIN kid -> Pictured(StandSize(g, node, kid.stands))
       [] FieldIsFree(g, node) -> Sized(LayoutMax(LayoutSpan(g, FieldBox(g, kid))[2], 64), font.line, FALSE)
       [] ShapeLocal(g.s, node) = N("svg") ->
            IF node = g.root THEN Sized(g.view[1], g.view[2], FALSE)
            ELSE IF sides.width = Absent /\ sides.height = Absent THEN IF hasRatio THEN [isFilling |-> TRUE] @@ Sized(64 * 300, LayoutUnits(NumDiv(NumMul(NumFromInt(300), box[4]), box[3])), TRUE) ELSE [isFilling |-> TRUE] @@ Zoomed(64 * 300, 64 * 150, FALSE)
            ELSE LET isShared == IF sides.ratio = Absent THEN FALSE ELSE NumIsFinite(sides.ratio) /\ NumLess(PosZero, sides.ratio) IN
                 Zoomed(Near(CASE sides.width # Absent -> sides.width [] isShared -> NumMul(sides.height, sides.ratio) [] OTHER -> NumFromInt(300)),
                        Near(CASE sides.height # Absent -> sides.height [] isShared -> NumDiv(sides.width, sides.ratio) [] OTHER -> NumFromInt(150)), isShared)
       [] WebIsHtml(g.s, node, {N("frame")}) -> Sized(0, 0, FALSE)
       [] WebIsHtml(g.s, node, {N("frameset")}) -> Sized(g.view[1], g.view[2], FALSE)
       [] WebIsHtml(g.s, node, {N("img")}) -> IF image = Absent /\ ImageIsLost(g.s, node) THEN Zoomed(64 * 16, 64 * 16, FALSE) ELSE Pictured(image)
       [] WebIsHtml(g.s, node, {N("canvas")}) -> LET own == WebSlotOr(g.s, node, "canvas", Absent) IN
            IF (IF own = Absent THEN FALSE ELSE own.mode = "placeholder") THEN LET shown == CanvasOf(g.s, node).image IN [isSized |-> TRUE] @@ Zoomed(64 * shown.width, 64 * shown.height, TRUE) ELSE [isSized |-> TRUE] @@ Zoomed(Side(N("width"), 300), Side(N("height"), 150), TRUE)
       [] WebIsHtml(g.s, node, {N("video")}) -> IF video = Absent THEN [isFilling |-> TRUE] @@ Zoomed(64 * 300, 64 * 150, FALSE) ELSE [isSized |-> TRUE] @@ Zoomed(LayoutUnits(video.width), LayoutUnits(video.height), TRUE)
       [] WebIsHtml(g.s, node, WebLoaders) -> LET own == EmbedNatural(g.s, node) IN IF own = Absent THEN Zoomed(64 * 300, 64 * 150, FALSE) ELSE Pictured(own)
       [] WebIsHtml(g.s, node, {N("iframe"), N("portal")}) -> LET size == FitNatural(g, node) IN Zoomed(size[1], size[2], FALSE)
       [] WebIsHtml(g.s, node, {N("textarea")}) -> Sized((Side(N("cols"), 20) \div 64) * (((font.advance + 32) \div 64) * 64), (Side(N("rows"), 2) \div 64) * font.line, FALSE)
       [] WebIsHtml(g.s, node, {N("meter")}) -> Sized(5 * font.size, font.size, FALSE)
       [] WebIsHtml(g.s, node, GateNames \cup CaptureButtons) -> Sized(LayoutMax(12 * font.advance, 64), font.line, FALSE)
       [] WebIsHtml(g.s, node, {N("progress")}) -> Sized(10 * font.size, font.size, FALSE)
       [] WebIsHtml(g.s, node, {N("audio")}) -> Zoomed(64 * 300, 64 * 54, FALSE)
       [] type = N("image") /\ image # Absent -> [isSized |-> image.isSized] @@ Zoomed(LayoutUnits(image.width), LayoutUnits(image.height), TRUE)
       [] type \in {N("checkbox"), N("radio")} -> Zoomed(64 * 13, 64 * 13, FALSE)
       [] WebIsHtml(g.s, node, {N("select")}) -> Sized(PickWide(g, node, font), font.line + (IF PickIsMenu(g.s, g.cx, node) THEN 128 ELSE 0), FALSE)
       [] type \in FieldButtons \cup {N("file")} \cup DOMAIN FieldDates -> LET wide == LayoutSpan(g, FieldBox(g, kid))[2] IN Sized(wide, FieldTall(g, kid, wide), FALSE)
       [] type = N("range") -> Zoomed(64 * 129, 64 * 16, FALSE)
       [] type = N("color") -> Zoomed(64 * 44, 64 * 23, FALSE)
       [] type \in LayoutSizedTypes -> LET size == Side(N("size"), 20) \div 64 IN Sized(LayoutCharacters(font, IF size = 0 THEN 20 ELSE size), font.line, FALSE)
       [] OTHER -> Sized(LayoutCharacters(font, 20), font.line, FALSE)

\* The least and most content widths of a box, from its content without its own size (CSS 2 §10.3.5). The most is at least the least (CSS Sizing 3 §2.1).
\* The widths that a box which is laid out chooses from.
LayoutPlacedSpan(g, box) ==
  IF ~LayoutIsTable(box) \/ ModeIsTurned(box) \/ LayoutHeldSize(box, 1) # Absent THEN LayoutSpan(g, box) ELSE TableSpan([g EXCEPT !.inward = LayoutInward(g, box)], box, TRUE)
LayoutSpan(g, box) ==
  LET across == IF g.inward # Absent /\ ModeIsCrossed(box) THEN LayoutMin(g.across, g.inward) ELSE g.across
      span == LayoutSpanOf([g EXCEPT !.inward = LayoutInward(g, box), !.across = across], box)
  IN <<span[1], LayoutMax(span[1], span[2])>>
\* The height that percentages in a box are of while its widths are measured, which goes through anonymous boxes, and in quirks mode through those without a height.
LayoutInward(g, box) ==
  LET edges == LayoutEdges(box.v, 0)
      own == LayoutSize(box.v, N("height"), Absent, LayoutInset(edges, 1) + LayoutInset(edges, 3))
  IN IF box.node = Null THEN g.inward ELSE IF own # Absent THEN own ELSE IF g.quirks = "quirks" /\ box.v[N("height")] = N("auto") /\ box.v[N("position")] \notin {N("absolute"), N("fixed")} /\ ~LayoutIsFlex(box) /\ ~LayoutIsGrid(box) THEN LayoutOr(g.inward, g.tall) ELSE Absent
LayoutSpanOf(g, box) ==
  IF ModeIsTurned(box) /\ box.display # N("embedded") THEN ModeSpan(g, box)
  
  \* An image without a size of its own asks for no width, but for what its least height gives it.
  ELSE IF box.display = N("embedded") THEN LET size == LayoutEmbeddedSize(g, IF LayoutIsUnsized(g, box) THEN [box EXCEPT !.v[N("height")] = N("0px")] ELSE box, LayoutEdges(box.v, 0), Absent, Absent).w IN <<size, size>>
  ELSE IF LayoutHeldSize(box, 1) # Absent /\ ColumnsIsHolder(box) /\ TypedEnds(box.v[N("contain-intrinsic-width")], N("none")) THEN ColumnsSpan(g, [box EXCEPT !.kids = <<>>])
  ELSE IF LayoutIsTracked(box, 1) THEN GridSpan(g, [box EXCEPT !.kids = <<>>])
  ELSE IF LayoutHeldSize(box, 1) # Absent THEN <<LayoutHeldSize(box, 1), LayoutHeldSize(box, 1)>>
  ELSE IF LayoutIsTable(box) THEN TableSpan(g, box, FALSE)
  ELSE IF RubyIsGroup(box) THEN LET w == LayoutSum(RubyWidths(g, box)) IN <<w, w>>
  ELSE IF CombineIs(box) THEN LET w == LayoutFont(box.v).size IN <<w, w>>
  ELSE IF LayoutIsFlex(box) THEN FlexSpan(g, box)
  ELSE IF LayoutIsGrid(box) THEN GridSpan(g, box)
  ELSE IF ColumnsIsHolder(box) THEN ColumnsSpan(g, box)
  ELSE IF LayoutHasLines(box) THEN LayoutLineSpan(g, box)
  ELSE LayoutBlockSpan(g, box)
\* Floats that follow each other can all be on one line, beside a block that starts a formatting context.
LayoutBlockSpan(g, box) ==
  LET Beside(acc, kid) ==
        LET span == LayoutOuterSpan(g, LayoutSettled(kid, Absent, g.inward))
            clear == IF kid.node = Null THEN N("none") ELSE kid.v[N("clear")]
            isFloat == kid.flow = "float"
            sides == [side \in {N("left"), N("right")} |-> IF clear \in {side, N("both")} THEN 0 ELSE acc.sides[side]]
            whole == sides[N("left")] + sides[N("right")]
        IN IF kid.k # "block" THEN acc ELSE IF kid.flow = "positioned" THEN acc
           ELSE IF isFloat THEN LET side == IF kid.v[N("float")] = N("right") THEN N("right") ELSE N("left") IN
             [least |-> LayoutMax(acc.least, span[1]), most |-> LayoutMax(acc.most, whole + span[2]), sides |-> [sides EXCEPT ![side] = @ + span[2]]]
           ELSE [least |-> LayoutMax(acc.least, span[1]), most |-> LayoutMax(acc.most, IF LayoutIsRoot(g, kid) THEN whole + span[2] ELSE span[2]), sides |-> [side \in DOMAIN sides |-> 0]]
      done == WebFold(Beside, [least |-> 0, most |-> 0, sides |-> [side \in {N("left"), N("right")} |-> 0]], box.kids)
  IN <<done.least, done.most>>
LayoutOuterSpan(g, kid) ==
  LET edges == LayoutEdges(kid.v, 0)
      extra == LayoutInset(edges, 2) + LayoutInset(edges, 4)
      margins == LayoutOr(edges.margin[2], 0) + LayoutOr(edges.margin[4], 0)
      asked == LayoutWide(g, kid, N("width"), Absent, extra, Absent)
      span == IF kid.node # Null /\ asked # Absent /\ kid.display # N("embedded") THEN <<asked, asked>>
              ELSE LET own == LayoutSpan(g, kid) IN IF kid.node = Null \/ kid.display = N("embedded") THEN own ELSE <<LayoutCalced(kid.v, N("width"), own[1], Absent, extra), LayoutCalced(kid.v, N("width"), own[2], Absent, extra)>>
      \* What fits its content is as wide as the content that's measured.
      Fitting(k) == LET Of(name) == IF kid.v[name] # N("fit-content") THEN <<>> ELSE name :> (IF k = 1 THEN N("min-content") ELSE N("max-content")) IN [kid EXCEPT !.v = Of(N("min-width")) @@ Of(N("max-width")) @@ @]
      \* A table is never narrower than its columns need (CSS Tables 3 §3.9.2).
      floor == IF kid.node # Null /\ LayoutIsTable(kid) THEN LayoutSpan(g, kid)[1] ELSE 0
      Bound(size, k) == IF kid.node = Null THEN size ELSE LayoutMax(LayoutClampWide(g, Fitting(k), size, Absent, extra, Absent), floor) + extra + margins
      \* A percentage of a replaced box's inline size is of zero here (CSS Sizing 3 §5.2.1, csswg issue 12133).
      isOpen == IF kid.display # N("embedded") THEN FALSE ELSE IF ModeIsTall(LayoutValues(g, kid.node)[N("writing-mode")]) # ModeIsTall(g.mode) THEN FALSE
                ELSE ~WebIsHtml(g.s, kid.node, {N("input")}) \/ FieldShrinks(g.s, kid.node) \/ WebInputType(g.s, kid.node) = N("image")
      IsShare(name) == isOpen /\ FetchFind(kid.v[name], <<37>>, 1) # 0
      least == IF IsShare(N("width")) THEN LayoutSize(kid.v, N("width"), 0, extra) ELSE span[1]
  IN <<Bound(IF IsShare(N("max-width")) THEN LayoutMin(least, LayoutSize(kid.v, N("max-width"), 0, extra)) ELSE least, 1), Bound(span[2], 2)>>
\* Percentages are of the base, which may be more than the room.
LayoutShrunk(g, box, edges, room, base) ==
  LET extra == LayoutInset(edges, 2) + LayoutInset(edges, 4)
      free == LayoutMax(room - extra - LayoutOr(edges.margin[2], 0) - LayoutOr(edges.margin[4], 0), 0)
      asked == LayoutWide(g, box, N("width"), base, extra, free)
      span == LayoutPlacedSpan(g, ModeEdged(box, edges))
      size == LayoutClampWide(g, box, IF asked # Absent THEN asked ELSE LayoutCalced(box.v, N("width"), LayoutMin(LayoutMax(span[1], free), span[2]), base, extra), base, extra, free)
  IN IF box.display = N("embedded") THEN LayoutEmbeddedSize(g, box, edges, base, Absent).w ELSE IF LayoutIsTable(box) THEN LayoutMax(size, span[1]) ELSE size
\* Lays a float or an atom out by itself, with its margin box at the origin.
LayoutAlone(g, given, w, h) == LayoutAloneIn(LayoutTabled(StripFree(g)), given, w, h)
\* An inline block skips the baselines of the tables in it (CSS Align 3 §9.1), but what's laid out by itself in it doesn't.
LayoutTabled(g) == IF g.isUntabled THEN [g EXCEPT !.isUntabled = FALSE] ELSE g
LayoutAloneIn(g, given, w, h) ==
  LET \* In quirks mode, a body fills the page, so what's in its lines can stretch to its height (Quirks Mode §3.7).
      isInBody == IF h # Absent \/ g.tall = Absent \/ ~LayoutReaches(given) THEN FALSE ELSE WebFlatParent(g.s, given.node) = g.body
      box == LayoutSettled(given, w, IF isInBody THEN g.tall ELSE h)
      edges == LayoutEdges(box.v, w)
      size == LayoutShrunk(g, box, edges, w, w)
      left == LayoutOr(edges.margin[4], 0)
      top == LayoutOr(edges.margin[1], 0)
      placed == LayoutPlace(IF box.display = N("inline-block") /\ box.v[N("baseline-source")] = N("auto") THEN [g EXCEPT !.isUntabled = TRUE] ELSE g, box, left, top, size, LayoutBlockHeight(g, box, edges, size, h), <<>>, w)
      moved == LayoutMoved(box, placed, w, h)
      source == box.v[N("baseline-source")]
      isFirst == source = N("first") \/ (source = N("auto") /\ (LayoutIsTable(box) \/ LayoutIsFlex(box) \/ LayoutIsGrid(box)))
      \* A button that scrolls keeps its baseline, as in browsers.
      isButton == IF box.node = Null THEN FALSE ELSE IF box.node.type = "pseudo" THEN FALSE ELSE WebIsHtml(g.s, box.node, {N("button")})
  IN IF RubyIsGroup(given) THEN RubyAlone(g, given, h) ELSE IF CombineIs(given) THEN CombineAlone(g, given) ELSE [frags |-> moved.frags, pending |-> moved.pending, w |-> left + size + LayoutInset(edges, 2) + LayoutInset(edges, 4) + LayoutOr(edges.margin[2], 0), h |-> placed.bottom + LayoutOr(edges.margin[3], 0),
      base |-> IF isFirst \/ box.display = N("embedded") THEN placed.first ELSE IF source = N("auto") /\ LayoutIsScroller(g, box) /\ LayoutScrollsOn(box.v, 2) /\ ~isButton THEN Absent ELSE placed.last] @@ (IF "early" \in DOMAIN placed THEN [early |-> placed.early] ELSE <<>>)
\* The baseline of a control's last line, which is in its middle, and the bottom of a checkbox's border. HTML leaves both to the host.
LayoutControlBase(g, box, edges, w, bottom, tall) ==
  LET type == IF WebIsHtml(g.s, box.node, {N("input")}) THEN WebInputType(g.s, box.node) ELSE <<>>
      font == LayoutFont(box.v)
      isText == type \in LayoutSizedTypes \cup {N("number"), N("date"), N("month"), N("week"), N("time"), N("datetime-local"), N("file"), N("submit"), N("reset"), N("button")} \/ WebIsHtml(g.s, box.node, {N("select")})
      isBare == type \in {N("checkbox"), N("radio")} /\ CssComputed(g.s, g.cx, LayoutTarget(box.node), N("appearance")) = N("none")
      lines == IF type \in FieldButtons THEN FieldTall(g, box, w) ELSE font.line
      isArea == WebIsHtml(g.s, box.node, {N("textarea")}) /\ box.v[N("baseline-source")] = N("first")
  IN IF isArea THEN LayoutMin(bottom - edges.border[3] - edges.padding[3] - tall + font.ascent + LayoutHeadroom(font), bottom) ELSE IF isBare THEN Absent ELSE IF type \in {N("checkbox"), N("radio")} THEN bottom ELSE IF ~isText THEN Absent
     ELSE bottom - edges.border[3] - edges.padding[3] - tall + (tall - lines) \div 2 + lines - font.line + font.ascent + LayoutHeadroom(font)
LayoutFloat(g, acc, kid, x, y, w, h) == IF g.strip = Absent THEN LayoutFloated(g, acc, kid, x, y, w, h, LayoutAlone(g, kid, w, h)) ELSE StripFloat(g, acc, kid, x, y, w, h)
LayoutFloated(g, acc, kid, x, y, w, h, alone) ==
  LET side == LayoutSideOf(kid)
      top == IF g.hasInitials THEN InitialAside(acc.floats, kid, y) ELSE LayoutCleared(acc.floats, kid.v[N("clear")], WebFold(LAMBDA low, one : LayoutMax(low, one.y), y, acc.floats))
      fit == LayoutFit(acc.floats, top, alone.w, alone.h, x, x + w)
      left == IF side = "left" THEN fit.left ELSE fit.right - alone.w
  IN [frags |-> acc.frags \o (IF g.clamp = Absent THEN LayoutShift(alone.frags, left, fit.y) ELSE ClampFloating(g, LayoutShift(alone.frags, left, fit.y))), pending |-> acc.pending \o LayoutShiftWaiting(alone.pending, left, fit.y), floats |-> Append(acc.floats, [side |-> side, x |-> left, y |-> fit.y, w |-> alone.w, h |-> alone.h, contour |-> ContourOf(g, kid, alone.w, alone.h, w)]),
      bottom |-> acc.bottom, trail |-> acc.trail, first |-> acc.first, last |-> acc.last]

\* Tells the first fragment how far the edges of its margin box are from those of the area of a grid that holds it.
LayoutAway(frags, at) ==
  LET box == frags[1]
      away == <<box.y - box.margin[1] - at.y, at.x + at.w - box.x - box.w - box.margin[2], at.y + at.h - box.y - box.h - box.margin[3], box.x - box.margin[4] - at.x>>
  IN IF frags = <<>> THEN frags ELSE IF box.k # "box" THEN frags ELSE <<[away |-> away] @@ box>> \o Tail(frags)
\* Positioned boxes (CSS 2 §10.3.7 and §10.6.4), in the padding box of their containing block.
LayoutHeld(g, holder, pending, x, y, w, h, grid, laid) ==
  LET isRoot == holder.node = g.root
      Takes(one) == one.box.v[N("position")] = N("absolute") \/ isRoot \/ LayoutHoldsAll(holder.v)
      IsOwn(one) == IF grid = Absent \/ one.rect = Absent THEN FALSE ELSE one.rect.node = holder.node
      Settled(acc, one) ==
        LET at == IF grid = Absent THEN [x |-> x, y |-> y, w |-> w, h |-> h] ELSE GridHolds(grid, one.box, x, y, w, h)
            settled == IF IsOwn(one) THEN [one EXCEPT !.x = at.x, !.y = at.y, !.rect.w = at.w, !.rect.h = at.h] ELSE one
            before == [frags |-> laid.frags \o acc.frags, port |-> laid.port, whole |-> <<x, y, w, h>>]
            held == LayoutPositioned(g, holder, settled, at.x, at.y, at.w, at.h, before)
            got == IF grid = Absent \/ settled.box.v[N("-anchored")] THEN held ELSE [held EXCEPT !.frags = LayoutAway(@, at)]
            \* The boxes in this one can have the same containing block, and come before the ones after it.
            inner == SelectSeq(got.pending, Takes)
            more == IF inner = <<>> THEN [frags |-> <<>>, pending |-> <<>>] ELSE LayoutHeld(g, holder, inner, x, y, w, h, grid, [frags |-> before.frags \o got.frags, port |-> laid.port])
        IN IF Takes(one) THEN [frags |-> acc.frags \o got.frags \o more.frags, pending |-> acc.pending \o SelectSeq(got.pending, LAMBDA inside : ~Takes(inside)) \o more.pending] ELSE [acc EXCEPT !.pending = Append(@, one)]
  IN WebFold(Settled, [frags |-> <<>>, pending |-> <<>>], pending)
\* Where a positioned box of a size goes between two edges, kept from overflowing where it can be (CSS Box Alignment §4.4.2).
\* The box can go as far as the limits, which are those of the containing block.
LayoutAligned(low, high, used, limits, align, endless) ==
  LET spare == high - low - used
      start == IF endless = "low" THEN 0 - LayoutLimit ELSE LayoutMin(low, limits[1])
      end == IF endless = "high" THEN LayoutLimit ELSE LayoutMax(high, limits[2])
      isMid == align.mid # Absent
      at == IF isMid THEN align.mid - used \div 2 ELSE low + (CASE align.way = "middle" -> spare \div 2 [] align.way = "high" -> spare [] OTHER -> 0)
  IN CASE align.isUnsafe \/ (spare >= 0 /\ ~isMid) -> at
       [] align.isSafe /\ isMid -> IF align.isRight THEN LayoutMin(at, high - used) ELSE LayoutMax(at, low)
       [] spare >= 0 -> LayoutMax(low, LayoutMin(at, high - used))
       [] used <= end - start -> LayoutMin(LayoutMax(at, LayoutMax(high - used, start)), LayoutMin(low, end - used))
       [] OTHER -> IF align.isRight THEN end - used ELSE start
\* Where a box goes on an axis that both its insets leave automatic: to the side of its static position that it aligns to, even where it overflows
\* its containing block (CSS Positioned Layout 3 §4.3). A safe one that doesn't fit goes to the start of what is left there, as in Chromium: the
\* draft leaves that open (csswg issue 11934).
LayoutRested(at, room, base, used, align) ==
  LET reach == LayoutMin(at + room \div 2, base - at - room \div 2)
      ends == CASE align.way = "low" -> <<at, base>> [] align.way = "high" -> <<0, at + room>> [] OTHER -> <<at + room \div 2 - reach, at + room \div 2 + reach>>
  IN CASE align.isSafe /\ used > ends[2] - ends[1] -> IF align.isRight THEN ends[2] - used ELSE ends[1]
       [] align.way = "low" -> at
       [] align.way = "high" -> at + room - used
       [] OTHER -> at + (room - used) \div 2
\* The edge that a self-alignment keeps a box at, as [way, isUnsafe, isRight, isStretched].
LayoutToward(box, item, axis) ==
  LET align == GridAlign(box, item, axis)
      isRight == axis = 1 /\ box.v[N("direction")] = N("rtl")
      isPlain == align.word \in {N("normal"), N("stretch")}
  IN [way |-> IF align.word = N("center") THEN "middle" ELSE IF (align.word \in {N("end"), N("last")}) # isRight THEN "high" ELSE "low", mid |-> Absent, isUnsafe |-> align.isUnsafe \/ isPlain, isSafe |-> align.isSafe, isRight |-> isRight, isStretched |-> isPlain]
LayoutPositioned(g, holder, one, x, y, w, h, laid) ==
  LET isTop == holder.node = g.root /\ ~(IF one.box.v[N("position")] = N("fixed") THEN LayoutHoldsAll(holder.v) ELSE LayoutHolds(holder.v))
      area == IF isTop THEN <<0, 0, g.view[1], g.view[2]>> ELSE <<x, y, w, h>>
      \* The containing block before a grid's area takes its place.
      whole == IF isTop THEN area ELSE laid.whole
  IN IF one.box.v[N("-anchored")] THEN AnchorPlaced(g, holder, one, area, laid, isTop) ELSE LayoutPinned(g, holder, one, area, <<<<whole[1] - area[1], whole[1] - area[1] + whole[3]>>, <<whole[2] - area[2], whole[2] - area[2] + whole[4]>>>>, <<Absent, Absent>>, isTop)
\* Lays a positioned box out in the area that contains it. Its sways tell how it's aligned where its own values don't.
LayoutPinned(g, holder, one, area, limits, sways, isTop) ==
  LET left == area[1]
      top == area[2]
      wide == area[3]
      tall == area[4]
      \* What a static position leaves on an axis, by how the box is aligned there.
      Within(axis, base, at) ==
        LET room == IF axis = 1 THEN one.rect.w ELSE one.rect.h
            midst == at + room \div 2
        IN CASE one.rect.aligns[axis].way = "low" -> base - at [] one.rect.aligns[axis].way = "high" -> at + room [] OTHER -> 2 * LayoutMin(midst, base - midst)
      \* What insets, or a static position, leave to a box that stretches.
      Left(axis, first, last, base, at) ==
        LET ends == <<LayoutLength(first, one.box.v[first], base), LayoutLength(last, one.box.v[last], base)>>
        IN CASE ends # <<Absent, Absent>> -> base - LayoutOr(ends[1], 0) - LayoutOr(ends[2], 0) [] one.rect = Absent -> base - at [] OTHER -> Within(axis, base, at)
      reached == IF ~LayoutReaches(one.box) THEN one.box ELSE LayoutStretch(one.box, Left(1, N("left"), N("right"), wide, one.x - left), Left(2, N("top"), N("bottom"), tall, one.y - top), <<FALSE, FALSE>>)
      settled == [LayoutSettled([reached EXCEPT !.flow = "flow"], wide, tall) EXCEPT !.flow = one.box.flow]
      pinned == AspectPinned(holder, settled, wide, tall)
      edges == LayoutEdges(pinned.v, wide)
      extra == LayoutInset(edges, 2) + LayoutInset(edges, 4)
      isButton == IF pinned.node = Null THEN FALSE ELSE IF pinned.node.type = "pseudo" THEN FALSE ELSE WebIsHtml(g.s, pinned.node, {N("button")})
      \* What a box that its insets stretch fills (CSS Positioned Layout 3 §4.1).
      Fills(axis) ==
        LET word == AspectWord(holder, pinned, axis)
            isPlain == (pinned.display # N("embedded") \/ FieldIsBox(g.s, pinned)) /\ ~LayoutIsTable(pinned)
            names == IF axis = 1 THEN <<N("width"), N("left"), N("right")>> ELSE <<N("height"), N("top"), N("bottom")>>
        IN pinned.v[names[1]] = N("auto") /\ (axis = 2 \/ isButton \/ LayoutWideOf(g, pinned, wide, extra, 0) = Absent) /\ LayoutLength(names[2], pinned.v[names[2]], 0) # Absent /\ LayoutLength(names[3], pinned.v[names[3]], 0) # Absent
           /\ (word = N("stretch") \/ (word = N("normal") /\ isPlain /\ (axis = 1 \/ AspectOf(pinned) = Absent)))
      Inset(name, base) == LayoutLength(name, pinned.v[name], base)
      isRight == holder.v[N("direction")] = N("rtl")
      \* Insets that leave less than nothing yield at the end of the container (CSS Positioned Layout 3 §3.5.1).
      Yielded(first, last, base, isBack) ==
        IF first = Absent \/ last = Absent THEN <<first, last>> ELSE IF first + last <= base THEN <<first, last>> ELSE IF isBack THEN <<base - last, last>> ELSE <<first, base - first>>
      sideInsets == Yielded(Inset(N("left"), wide), Inset(N("right"), wide), wide, isRight)
      endInsets == Yielded(Inset(N("top"), tall), Inset(N("bottom"), tall), tall, FALSE)
      Filled(name, insets, base, axis) ==
        LET own == FlexExtra(edges)[axis]
            size == LayoutMax(base - insets[1] - insets[2] - own - FlexSpace(FlexMargins(edges, axis)), 0)
        IN LayoutCalced(pinned.v, name, size, base, own)
      high == IF ~Fills(2) THEN pinned ELSE AspectWith(pinned, N("height"), Filled(N("height"), endInsets, tall, 2), FlexExtra(edges)[2])
      box == IF ~Fills(1) THEN high ELSE AspectWith(high, N("width"), IF AspectOf(high) = Absent THEN Filled(N("width"), sideInsets, wide, 1) ELSE AspectWithin(high, Filled(N("width"), sideInsets, wide, 1), 1, <<wide, tall>>, FlexExtra(edges)), extra)
      Zero(n) == LayoutOr(n, 0)
      a == sideInsets[1]
      b == sideInsets[2]
      c == endInsets[1]
      d == endInsets[2]
      Way(axis) == IF sways[axis] # Absent THEN sways[axis] ELSE LET own == box.v[IF axis = 1 THEN N("justify-self") ELSE N("align-self")] IN
        LayoutToward(holder, IF own = N("auto") THEN [box EXCEPT !.v[IF axis = 1 THEN N("justify-self") ELSE N("align-self")] = N("normal")] ELSE box, axis)
      \* The width that's left from the static position on (Appendix A and §6.5).
      begin == one.x - left
      open == CASE a # Absent \/ b # Absent -> wide - Zero(a) - Zero(b) [] one.rect = Absent -> IF one.isRight THEN one.right - left ELSE wide - begin [] OTHER -> Within(1, wide, begin)
      \* A table never has more room than its containing block is wide (https://drafts.csswg.org/css-tables-3/#abspos).
      reach == IF LayoutIsTable(box) THEN LayoutMin(open, wide) ELSE open
      \* The lines of a box that crosses its container's take what's left of the height.
      deep == CASE ~ModeIsCrossed(box) -> tall [] c # Absent \/ d # Absent -> tall - Zero(c) - Zero(d) [] one.rect = Absent -> tall - (one.y - top) [] OTHER -> Within(2, tall, one.y - top)
      inner == [g EXCEPT !.across = LayoutMax(deep, 0)]
      \* A picture without a size of its own fills what its insets leave (https://drafts.csswg.org/css-position-3/#abspos-auto-size).
      size == LayoutShrunk(inner, IF box.display = N("embedded") /\ ~ModeIsTurned(box) THEN [room |-> reach] @@ box ELSE box, edges, reach, wide)
      \* The end of an axis that the holder can scroll to without limit.
      Endless(axis) == IF isTop \/ box.v[N("position")] # N("absolute") \/ ~LayoutScrollsOn(holder.v, axis) THEN "none" ELSE IF axis = 1 /\ holder.v[N("direction")] = N("rtl") THEN "low" ELSE "high"
      Start(axis, first, last, base, used, before, after, static) ==
        LET whole == used + Zero(before) + Zero(after)
            spare == base - Zero(first) - Zero(last) - whole IN
        CASE first # Absent /\ last # Absent /\ before = Absent -> first + (IF after # Absent THEN spare ELSE IF spare >= 0 \/ axis = 2 THEN spare \div 2 ELSE IF isRight THEN spare ELSE 0)
          [] first # Absent /\ last # Absent /\ after = Absent -> first + before
          [] first # Absent /\ last # Absent -> LayoutAligned(first, base - last, whole, limits[axis], Way(axis), Endless(axis)) + before
          [] first # Absent -> first + Zero(before)
          [] last # Absent -> base - last - used - Zero(after)
          [] one.rect # Absent -> LayoutRested(static, IF axis = 1 THEN one.rect.w ELSE one.rect.h, base, whole, one.rect.aligns[axis]) + Zero(before)
          [] OTHER -> static + Zero(before)
      static == IF one.isRight THEN one.right - left - size - extra - Zero(edges.margin[2]) - Zero(edges.margin[4]) ELSE begin
      height == LayoutBlockHeight(inner, box, edges, size, tall)
      \* A table can be wider than it's asked to be.
      Laid(strip) == LayoutPlace([inner EXCEPT !.strip = strip], box, left, 0, size, height, <<>>, wide)
      laid == Laid(Absent)
      span == IF LayoutIsTable(box) /\ box.node # Null THEN LayoutJoined(SelectSeq(laid.frags, LAMBDA frag : frag.node = box.node /\ frag.k \in {"box", "inline"})).w ELSE size + extra
      across == Start(1, a, b, wide, span, edges.margin[4], edges.margin[2], static - (IF one.isRight THEN span - size - extra ELSE 0))
      placed == [laid EXCEPT !.frags = LayoutShift(@, across, 0), !.pending = LayoutShiftWaiting(@, across, 0)]
      down == top + Start(2, c, d, tall, placed.bottom, edges.margin[1], edges.margin[3], one.y - top)
      Settle(from, to, base, used, before, after, start) ==
        IF from = Absent \/ to = Absent THEN <<Zero(before), Zero(after)>> ELSE <<IF before = Absent THEN start - from ELSE before, IF after = Absent THEN base - to - used - start ELSE after>>
      sideways == Settle(a, b, wide, span, edges.margin[4], edges.margin[2], across)
      along == Settle(c, d, tall, placed.bottom, edges.margin[1], edges.margin[3], down - top)
      \* In a strip, what a positioned box holds breaks where the box is.
      paged == IF g.strip = Absent THEN placed.frags ELSE LayoutShift(Laid([g.strip EXCEPT !.from = @ - down]).frags, across, 0)
      kept == IF g.strip = Absent THEN paged ELSE IF StripIsWhole(g, box) THEN StripTied(paged, LayoutOr(edges.margin[1], 0)) ELSE paged
  IN [frags |-> LayoutMargined(LayoutShift(kept, 0, down), <<along[1], sideways[2], along[2], sideways[1]>>), pending |-> LayoutShiftWaiting(placed.pending, 0, down)]

\* Lines (CSS 2 §9.4.2 and §10.8). Inline content is a list of items: open and close for the edges of an inline box, text, space, break, atom and loose.
\* An item's isEnd tells that a line may end after it, and its hyphen how wide the one is that shows there then.
LayoutGlyphs(units, first, end) == Cardinality({k \in first..(end - 1) : ~(units[k] \in 56320..57343 \/ units[k] \in FontHidden \/ (IF units[k] < 768 THEN FALSE ELSE WebClassOf(BidiClasses, units[k], "L") = "NSM"))})
\* How far apart a style sets its letters, and how many of a run's letters have that space after them. A letter's marks go with it, and
\* letters that are joined stay together (https://drafts.csswg.org/css-text-4/#cursive-tracking).
LayoutLetterSpace(v, font) == IF v[N("letter-spacing")] \in {N("normal"), N("0px")} THEN 0 ELSE LayoutOr(LayoutLength(N("letter-spacing"), v[N("letter-spacing")], font.size), 0)
LayoutCursive == {N("Arabic"), N("Hanifi_Rohingya"), N("Mandaic"), N("Mongolian"), N("Nko"), N("Phags_Pa"), N("Syriac")}
LayoutSpots(units, first, end) ==
  LET codes == WebCodePoints(SubSeq(units, first, end - 1))
      Of(cp, id) == RxInRanges(RegExpPropertyRanges[id], cp)
      IsSpot(cp) ==
        IF cp < 768 THEN cp \notin FontHidden
        ELSE ~(cp \in FontHidden \/ WebClassOf(BidiClasses, cp, "L") = "NSM" \/ Of(cp, RxLookup(RegExpGeneralCategories, N("Mc"))[2])
               \/ (Of(cp, RxLookup(RegExpGeneralCategories, N("L"))[2]) /\ \E name \in LayoutCursive : Of(cp, RxLookup(RegExpScripts, name)[2])))
  IN Len(SelectSeq(codes, IsSpot))
LayoutIsWide(unit) == unit \in 11904..55215 \/ unit \in 63744..64255 \/ unit \in 65280..65376
\* Whether an ideograph beyond the first plane is there, whose first half is one of the planes 2 and 3.
LayoutIsWidePair(units, i) == units[i] \in 55360..55487 /\ i < Len(units)
\* How many letters of the host's font are as wide as a run. An ideograph is an em wide, and other letters are half of one.
LayoutHalves(font, units, first, end) ==
  LayoutGlyphs(units, first, end) + (IF font.advance = font.size THEN 0 ELSE Cardinality({k \in first..(end - 1) : (LayoutIsWide(units[k]) /\ units[k] \notin 12330..12335 \cup {12441, 12442}) \/ LayoutIsWidePair(units, k)}))
\* Whether a letter other than a space separates words (CSS Text 4 §8.1), as the no-break space does.
LayoutIsSeparator(units, i) ==
  CASE units[i] \in {160, 4961} -> TRUE [] i = Len(units) -> FALSE
    [] OTHER -> <<units[i], units[i + 1]>> \in {<<55296, 56576>>, <<55296, 56577>>, <<55296, 57247>>, <<55298, 56607>>}
LayoutWordSpace(v) == IF v[N("word-spacing")] = N("0px") THEN 0 ELSE LayoutOr(LayoutLength(N("word-spacing"), v[N("word-spacing")], LayoutFont(v).size), 0)
LayoutRunWidth(v, units, shown, first, last) ==
  LET font == LayoutFont(v)
      letter == LayoutLetterSpace(v, font)
      drawn == CasingJoined(shown, first, last - 1)
      word == LayoutWordSpace(v)
      gaps == IF word = 0 THEN 0 ELSE word * Cardinality({k \in first..(last - 1) : LayoutIsSeparator(units, k)})
  IN gaps + IF shown = <<>> THEN FontRunWidth(font, units, first, last) + (IF letter = 0 THEN 0 ELSE LayoutSpots(units, first, last) * letter)
            ELSE FontRunWidth(IF "beside" \notin DOMAIN font THEN font ELSE [font EXCEPT !.beside = <<IF first = 1 THEN @[1] ELSE <<>>, IF last > Len(units) THEN @[2] ELSE <<>>>>], drawn, 1, Len(drawn) + 1) + (IF letter = 0 THEN 0 ELSE LayoutSpots(drawn, 1, Len(drawn) + 1) * letter)
LayoutWords(box, units, shown, cuts, i, from, acc) ==
  LET v == box.v
      \* What a unit is drawn as, which its style can change.
      Seen(at) == IF shown = <<>> THEN units[at] ELSE IF shown[at] = <<>> THEN units[at] ELSE shown[at][1]
      isKept == ~LayoutCollapses(v)
      isWrapped == v[N("text-wrap-mode")] = N("wrap")
      font == LayoutFont(v)
      letter == LayoutLetterSpace(v, font)
      word == LayoutWordSpace(v)
      \* Each letter is an item of its own where justification can move it.
      isApart == v[N("text-justify")] = N("inter-character")
      IsGap(at) == word # 0 /\ LayoutIsSeparator(units, at)
      Item(kind, first, last, isEnd) == [k |-> kind, isWide |-> kind = "text" /\ (LayoutIsWide(Seen(first)) \/ LayoutIsWidePair(units, first)), node |-> box.node, v |-> v, told |-> units, from |-> first, to |-> last, isEnd |-> isEnd, isKept |-> isKept, isHyphened |-> FALSE, seam |-> "none",
        rest |-> IF kind = "space" THEN BreakRest(v, TRUE) ELSE IF kind = "text" /\ units[first] \in BreakSeparators THEN BreakRest(v, FALSE) ELSE "stay",
        hyphen |-> IF kind = "text" /\ isEnd THEN IF units[last - 1] = 173 THEN LET mark == BreakHyphen(v[N("hyphenate-character")]) IN FontRunWidth(font, mark, 1, Len(mark) + 1) + letter * LayoutSpots(mark, 1, Len(mark) + 1) ELSE 0 ELSE 0,
        w |-> IF kind = "break" THEN 0 ELSE IF kind = "space" THEN (IF isKept THEN last - first ELSE 1) * (FontRunWidth(font, <<IF isKept THEN Seen(first) ELSE 32>>, 1, 2) + letter + word)
              ELSE LayoutRunWidth(v, units, shown, first, last)]
      Ended(last) == IF from = last THEN acc ELSE Append(acc, Item("text", from, last, FALSE))
      unit == units[i]
      isBreak == (unit = 10 /\ v[N("white-space-collapse")] \in {N("preserve"), N("preserve-breaks"), N("break-spaces")}) \/ unit \in {8232, 8233}
      IsCut(at) == IF cuts = Absent THEN FALSE ELSE at \in cuts
  IN IF i > Len(units) THEN Ended(i)
     ELSE IF isBreak THEN LayoutWords(box, units, shown, cuts, i + 1, i + 1, Append(Ended(i), Item("break", i, i + 1, TRUE)))
     \* A control character that ends a line shows before that (CSS Text 4 §4).
     ELSE IF unit \in {11, 12, 133} THEN LayoutWords(box, units, shown, cuts, i + 1, i + 1, acc \o <<Item("text", from, i + 1, FALSE), Item("break", i + 1, i + 1, TRUE)>>)
     ELSE IF LayoutIsSpace(unit) THEN
       LET done == IF v[N("white-space-collapse")] = N("break-spaces") \/ (isKept /\ unit = 9) THEN i + 1 ELSE LayoutSpacesEnd(units, i, v[N("white-space-collapse")] = N("preserve-breaks") \/ isKept, isKept)
       IN LayoutWords(box, units, shown, cuts, done, done, Append(Ended(i), Item("space", i, done, IF cuts = Absent THEN isWrapped ELSE (done - 1) \in cuts)))
     ELSE IF LayoutIsWidePair(units, i) THEN LayoutWords(box, units, shown, cuts, i + 2, i + 2, Append(Ended(i), Item("text", i, i + 2, IsCut(i + 1))))
     ELSE IF LayoutIsWide(Seen(i)) \/ unit \in BreakSeparators THEN LayoutWords(box, units, shown, cuts, i + 1, i + 1, Append(Ended(i), Item("text", i, i + 1, IsCut(i))))
     ELSE IF IsCut(i) \/ (isApart /\ ~(unit \in 55296..56319 /\ i < Len(units))) \/ IsGap(i) \/ (i < Len(units) /\ IsGap(i + 1)) THEN LayoutWords(box, units, shown, cuts, i + 1, i + 1, Append(acc, Item("text", from, i + 1, IsCut(i))))
     ELSE LayoutWords(box, units, shown, cuts, i + 1, from, acc)
LayoutSpacesEnd(units, i, stopsAtBreak, stopsAtTab) ==
  IF i > Len(units) THEN i ELSE IF ~LayoutIsSpace(units[i]) \/ (stopsAtBreak /\ units[i] = 10) \/ (stopsAtTab /\ units[i] = 9) THEN i ELSE LayoutSpacesEnd(units, i + 1, stopsAtBreak, stopsAtTab)
\* What's in some inline boxes knows those that contain its positioned boxes, and moves with those that are relatively positioned.
LayoutItems(g, kids, room, isWrapped, within, nudges) ==
  ConcatMap(kids, LAMBDA kid :
    LET edges == LayoutEdges(kid.v, room)
        near == IF BidiIsRight(kid.v) THEN 2 ELSE 4
        Edge(kind, i, isDrawn) == [k |-> kind, box |-> kid, edges |-> edges, isEdge |-> isDrawn, w |-> IF isDrawn THEN LayoutOr(edges.margin[i], 0) + LayoutInset(edges, i) ELSE 0, isEnd |-> FALSE]
        inner == LayoutItems(g, kid.kids, room, kid.v[N("text-wrap-mode")] = N("wrap"), LayoutWithins(kid, within), IF kid.v[N("position")] = N("relative") THEN Append(nudges, kid.v) ELSE nudges)
        held == IF within = LayoutNowhere THEN kid ELSE [within |-> within] @@ kid
    IN CASE kid.k = "text" -> LET shown == CasingShown(g.s, kid.node, kid.units, kid.v) IN
                <<[k |-> "run", box |-> kid, shown |-> shown, seen |-> IF shown = <<>> THEN kid.units ELSE [i \in DOMAIN kid.units |-> IF shown[i] = <<>> THEN kid.units[i] ELSE shown[i][1]] \o <<>>]>>
         [] kid.k = "break" -> <<[k |-> "break", node |-> kid.node, v |-> kid.v, w |-> 0, told |-> <<>>, from |-> 1, to |-> 1, isEnd |-> TRUE, isKept |-> TRUE, hyphen |-> 0, isHyphened |-> FALSE, rest |-> "stay"]>>
         [] kid.k = "atom" -> <<[k |-> "atom", box |-> held, w |-> 0, isEnd |-> isWrapped, isStart |-> isWrapped]>>
         [] kid.k = "block" -> <<[k |-> "loose", box |-> IF nudges = <<>> THEN held ELSE [nudges |-> nudges] @@ held, w |-> 0, isEnd |-> FALSE, within |-> within[IF kid.v[N("position")] = N("fixed") THEN 2 ELSE 1]]>>
         [] OTHER -> <<Edge("open", near, kid.isFirst)>> \o inner \o <<Edge("close", 6 - near, kid.isLast)>>)
\* The items with the letters that their texts join, where no inline box parts them (CSS Text 4 §8.8).
LayoutBesides(items) ==
  LET IsParting(item) ==
        LET i == IF (item.k = "open") = BidiIsRight(item.box.v) THEN 2 ELSE 4 IN
        IF item.k \notin {"open", "close"} THEN item.k # "loose"
        ELSE LayoutAlign(item.box.v) # N("baseline") \/ item.box.v[N("unicode-bidi")] \in {N("isolate"), N("isolate-override"), N("plaintext")}
             \/ (item.isEdge /\ (LayoutOr(item.edges.margin[i], 0) # 0 \/ LayoutInset(item.edges, i) # 0))
      Step(acc, item) ==
        LET near == FontNear(WebCodePoints(item.box.units), acc.step) IN
        IF item.k # "run" THEN [acc EXCEPT !.out = Append(@, <<>>), !.last = IF IsParting(item) THEN <<>> ELSE @] ELSE [acc EXCEPT !.out = Append(@, acc.last), !.last = IF near = <<>> THEN @ ELSE near]
      before == WebFold(Step, [out |-> <<>>, last |-> <<>>, step |-> -1], items).out
      after == Reverse(WebFold(Step, [out |-> <<>>, last |-> <<>>, step |-> 1], Reverse(items)).out)
      IsFlowing(item) == IF item.k # "run" THEN FALSE ELSE \E i \in DOMAIN item.box.units : item.box.units[i] >= 1536
      Of(i) == IF ~IsFlowing(items[i]) \/ (before[i] = <<>> /\ after[i] = <<>>) THEN items[i] ELSE [items[i] EXCEPT !.box.v = (N("-beside") :> <<before[i], after[i]>>) @@ @]
  IN IF Cardinality({i \in DOMAIN items : IsFlowing(items[i])}) < 2 THEN items ELSE [i \in DOMAIN items |-> Of(i)] \o <<>>
\* Whether a collapsible space after an item collapses, given whether one before the item does (CSS Text 4 §4.3.1).
LayoutLetsCollapse(item, isSpaced) ==
  CASE item.k \in {"text", "atom"} -> FALSE [] item.k = "space" -> ~item.isKept [] item.k = "break" -> TRUE [] OTHER -> isSpaced
\* Whether a line can still end after a space that collapses behind these items (CSS Text 4 §4.3.1), so that the inline box or the
\* positioned box at their end stays on the line before.
LayoutHoldsEnd(items) ==
  IF items = <<>> THEN FALSE ELSE LET last == items[Len(items)] IN
  (last.k = "open" \/ (IF last.k = "loose" THEN last.box.flow = "positioned" ELSE FALSE)) /\ \E i \in DOMAIN items : ~LayoutIsMark(items[i])
\* The items without the spaces that collapse into an earlier one, and with each atom laid out.
LayoutTidy(g, items, room, h) ==
  LET Step(acc, item) ==
        LET alone == LayoutAlone(g, item.box, room, h)
            isCollapsed == item.k = "space" /\ ~item.isKept
            solid == IF item.isEnd THEN LayoutSolidEnds(acc.out) ELSE acc.out
        IN IF isCollapsed /\ acc.isSpaced THEN [acc EXCEPT !.out = IF item.isEnd /\ LayoutHoldsEnd(acc.out) THEN Append(solid, [item EXCEPT !.to = item.from, !.w = 0]) ELSE solid]
           ELSE [out |-> Append(IF item.k = "atom" /\ item.isStart THEN LayoutAtomEnds(acc.out) ELSE acc.out, IF item.k = "atom" THEN [item EXCEPT !.w = alone.w] @@ [laid |-> alone] ELSE item),
                 isSpaced |-> LayoutLetsCollapse(item, acc.isSpaced)]
  IN WebFold(Step, [out |-> <<>>, isSpaced |-> TRUE], items).out
LayoutIsMark(item) == item.k \in {"open", "close", "loose"}
\* The items with an end of a line after the last one that's no mark, or before an atom that follows them, whose inline boxes begin with it.
LayoutSolidEnds(items) ==
  LET solid == {i \in DOMAIN items : ~LayoutIsMark(items[i])}
      last == CHOOSE i \in solid : \A other \in solid : other <= i
  IN IF solid = {} THEN items ELSE [items EXCEPT ![last].isEnd = TRUE]
LayoutAtomEnds(items) ==
  LET ends == {i \in DOMAIN items : items[i].k # "open"}
      last == CHOOSE i \in ends : \A other \in ends : other <= i
  IN IF ends = {} THEN items ELSE [items EXCEPT ![last].isEnd = TRUE]
\* Where the chunk that starts at an item ends: the closing marks after its end go with it, and so do floats and the inline boxes that only
\* hold floats, but not after a forced break.
LayoutChunkEnd(items, i) ==
  IF i > Len(items) THEN Len(items) ELSE IF ~items[i].isEnd THEN LayoutChunkEnd(items, i + 1) ELSE LayoutChunkTail(items, i + 1, i, IF items[i].k = "break" THEN {"close"} ELSE {"open", "close", "loose"}, 0)
LayoutChunkTail(items, i, end, kinds, depth) ==
  LET next == IF items[i].k = "open" THEN depth + 1 ELSE IF items[i].k = "close" THEN LayoutMax(depth - 1, 0) ELSE depth
  IN IF i > Len(items) THEN end ELSE IF items[i].k \notin kinds \/ (IF items[i].k = "loose" THEN items[i].box.flow # "float" ELSE FALSE) THEN end
     ELSE LayoutChunkTail(items, i + 1, IF next = 0 THEN i ELSE end, kinds, next)
\* The width of some items, without what hangs at their end. Before a forced break, what may hang takes room (CSS Text 4 §4.3.2).
LayoutTight(items, isShut) ==
  LET Step(acc, item) ==
        LET rest == IF item.k \in {"space", "text"} THEN item.rest ELSE "stay" IN
        CASE rest = "drop" -> [acc EXCEPT !.dropped = @ + item.w]
          [] rest = "hang" \/ (rest = "lean" /\ ~isShut) -> [acc EXCEPT !.hung = @ + item.w]
          [] rest = "mark" \/ (rest = "allow" /\ ~isShut) -> [w |-> acc.w + acc.dropped + acc.hung, dropped |-> 0, hung |-> item.w]
          \* A character without a width still ends the spaces before it.
          [] item.w = 0 /\ (item.k # "text" \/ LayoutIsGap(item)) -> acc
          \* An edge holds back what hangs, but not a space that the end of the line drops.
          [] LayoutIsMark(item) -> [acc EXCEPT !.w = @ + acc.hung + item.w, !.hung = 0]
          [] OTHER -> [w |-> acc.w + acc.dropped + acc.hung + item.w, dropped |-> 0, hung |-> 0]
  IN WebFold(Step, [w |-> 0, dropped |-> 0, hung |-> 0], items).w
\* The hyphen that a line shows when it ends after its last item.
LayoutHyphenAt(line) == LET solid == SelectSeq(line, LAMBDA item : ~LayoutIsMark(item)) IN IF solid = <<>> THEN 0 ELSE IF solid[Len(solid)].k = "text" THEN solid[Len(solid)].hyphen ELSE 0
LayoutHyphened(line) ==
  LET texts == {i \in DOMAIN line : line[i].k = "text"}
      last == CHOOSE i \in texts : \A other \in texts : other <= i
  IN IF LayoutHyphenAt(line) = 0 THEN line ELSE [line EXCEPT ![last].w = @ + line[last].hyphen, ![last].isHyphened = TRUE]
\* The indent of a block's first line, or of a line after a forced break or a soft one (CSS Text 3 §8.1). An anonymous block after another
\* block holds no first formatted line.
LayoutIndent(box, w, place) ==
  LET told == box.v[N("text-indent")]
      Says(word) == FetchFind(told, word, 1) # 0
      isTaken == CASE place = "soft" -> FALSE [] place = "first" /\ "isLater" \notin DOMAIN box -> TRUE [] OTHER -> Says(N("each-line"))
  IN IF told = N("0px") THEN 0 ELSE IF isTaken # Says(N("hanging")) THEN LayoutOr(LayoutLength(N("text-indent"), told, w), 0) ELSE 0
LayoutLineSpan(g, box) ==
  LET Items(kids) == QuirkUnwrapped(g, LayoutSpaced(g, box, LayoutTidied(g, box, kids, 0, Absent)))
      items == Items(box.kids)
      lead == IF g.hasHangs THEN HangLead(g, box, items) ELSE 0
      hasLead == "leads" \in DOMAIN box
      lined == IF hasLead THEN Items(LetterLined(g, box)) ELSE <<>>
      count == IF hasLead THEN Len(box.leads.owners) ELSE 0
      Settled(kid) == LayoutSettled(kid, Absent, g.inward)
      sized == BreakNarrow(g, [i \in DOMAIN items |-> LET item == LetterMixed(items, lined, count, LayoutChunkEnd(items, 1))[i] IN IF item.k = "atom" /\ "initial" \notin DOMAIN item THEN [item EXCEPT !.w = LayoutOuterSpan(g, Settled(item.box))[1]] ELSE item] \o <<>>)
      whole == [i \in DOMAIN items |-> LET item == LetterMixed(items, lined, count, LayoutBreakIn(items, 1))[i] IN IF item.k = "atom" /\ "initial" \notin DOMAIN item THEN [item EXCEPT !.w = LayoutOuterSpan(g, Settled(item.box))[2]] ELSE item] \o <<>>
      IsFloating(item) == IF item.k = "loose" THEN item.box.flow = "float" ELSE FALSE
      floating == SelectSeq(items, IsFloating)
      narrow == WebFold(LAMBDA acc, item : LayoutMax(acc, LayoutOuterSpan(g, Settled(item.box))[1]), 0, floating)
      \* The text stands beside the floats before the first one that clears another, and each such float starts a row of its own. The text and the
      \* floats after a forced break start over, as in browsers.
      Rowed(acc, item) ==
        LET side == LayoutSideOf(item.box)
            clear == item.box.v[N("clear")]
            Left(name) == IF clear \in {N("both"), name} THEN 0 ELSE IF name = N("left") THEN acc.left ELSE acc.right
            isNew == Left(N("left")) + Left(N("right")) # acc.left + acc.right
            wide == LayoutOuterSpan(g, Settled(item.box))[2]
            left == Left(N("left")) + (IF side = "left" THEN wide ELSE 0)
            right == Left(N("right")) + (IF side = "left" THEN 0 ELSE wide)
        IN [acc EXCEPT !.left = left, !.right = right, !.first = IF isNew \/ acc.isPast THEN @ ELSE left + right, !.most = LayoutMax(@, left + right), !.isPast = @ \/ isNew]
      Chunks[i \in 1..(Len(sized) + 1)] == IF i > Len(sized) THEN 0 ELSE LET end == LayoutChunkEnd(sized, i) IN LET chunk == BreakTabbed(box, SubSeq(sized, IF LayoutIsGap(sized[i]) THEN i + 1 ELSE i, end), 0) IN LayoutMax(LayoutTight(chunk, FALSE) - (IF i = 1 THEN lead ELSE 0) + LayoutIndent(box, 0, IF i = 1 THEN "first" ELSE IF sized[i - 1].k = "break" THEN "forced" ELSE "soft") + (IF end = Len(sized) THEN 0 ELSE LayoutHyphenAt(chunk)), Chunks[end + 1])
      Most(acc) == LayoutMax(acc.most, acc.first + (IF acc.run = <<>> THEN 0 ELSE LayoutTight(BreakTabbed(box, acc.run, acc.indent), TRUE) + acc.indent))
      Begun(most, place) == [most |-> most, run |-> <<>>, indent |-> LayoutIndent(box, 0, place), left |-> 0, right |-> 0, first |-> 0, isPast |-> FALSE]
      Runs(acc, item) == IF item.k = "break" THEN Begun(Most(acc), "forced") ELSE [(IF IsFloating(item) THEN Rowed(acc, item) ELSE acc) EXCEPT !.run = Append(@, item)]
      runs == WebFold(Runs, [Begun(0, "first") EXCEPT !.indent = @ - lead], whole)
  IN <<LayoutMax(Chunks[1], narrow), Most(runs)>>
\* The area for a box in a positioned inline one, from the start of its first fragment to the end of its last one.
LayoutInlinePort(v, frags) ==
  LET border == LayoutEdges(v, 0).border
      Beside(end) == SelectSeq(frags, LAMBDA frag : frag.y = end.y)
      Low(row) == WebFold(LAMBDA acc, frag : LayoutMin(acc, frag.x), row[1].x, row) + border[4]
      High(row) == WebFold(LAMBDA acc, frag : LayoutMax(acc, frag.x + frag.w), row[1].x + row[1].w, row) - border[2]
      last == frags[Len(frags)]
      begun == Beside(frags[1])
      ended == Beside(last)
      top == frags[1].y + border[1]
      sides == IF v[N("direction")] = N("rtl") THEN <<LayoutMin(Low(ended), High(begun)), High(begun)>> ELSE <<Low(begun), LayoutMax(High(ended), Low(begun))>>
  IN <<sides[1], top, sides[2], LayoutMax(last.y + last.h - border[3], top)>>
\* Places the boxes that wait for a positioned inline box, all of whose parts are in one block.
LayoutInlined(g, box, placed) ==
  LET Settled(acc, one) ==
        LET own == SelectSeq(placed.frags, LAMBDA frag : frag.node = one.within /\ frag.k = "inline")
            port == LayoutInlinePort(ModeOwn(g, one.within), own)
            got == LayoutPositioned(g, [node |-> one.within, v |-> ModeOwn(g, one.within), display |-> N("inline")], one, port[1], port[2], port[3] - port[1], port[4] - port[2],
                       [frags |-> IF one.box.v[N("-anchored")] THEN SelectSeq(placed.frags, LAMBDA frag : frag.node # one.within /\ LayoutIsWithin(g.s, frag.node, {one.within})) \o acc.frags ELSE <<>>, port |-> Absent, whole |-> <<port[1], port[2], port[3] - port[1], port[4] - port[2]>>])
        IN IF one.within = Null \/ own = <<>> THEN [acc EXCEPT !.pending = Append(@, one)] ELSE [frags |-> acc.frags \o (IF ClampIsGone(g, own) THEN ClampHidden(g, got.frags) ELSE got.frags), pending |-> acc.pending \o got.pending]
      held == WebFold(Settled, [frags |-> <<>>, pending |-> <<>>], placed.pending)
      settled == IF \A i \in DOMAIN placed.pending : placed.pending[i].within = Null THEN placed ELSE [placed EXCEPT !.frags = @ \o held.frags, !.pending = held.pending]
      Left(one) == IF one.within # Null THEN one ELSE [one EXCEPT !.within = box.within[IF one.box.v[N("position")] = N("fixed") THEN 2 ELSE 1]]
  IN IF box.node = Null \/ placed.pending = <<>> THEN placed ELSE IF "within" \notin DOMAIN box THEN settled ELSE [settled EXCEPT !.pending = [i \in DOMAIN settled.pending |-> Left(settled.pending[i])] \o <<>>]
LayoutTidied(g, box, kids, w, h) ==
  LET items == LayoutTidy(g, BreakRuns(g, LayoutBesides(LayoutItems(g, IF g.mode \in {N("vertical-rl"), N("vertical-lr")} THEN CombineKids(kids, box.v, Absent, Absent) ELSE kids, w, box.v[N("text-wrap-mode")] = N("wrap"), LayoutNowhere, <<>>)), box.v), w, h)
      seated == IF g.hasInitials THEN InitialSeated(g, box, items, w, h) ELSE items
  IN IF g.hasHangs THEN HangMarked(g, seated) ELSE seated
LayoutBreakIn(items, i) == IF i > Len(items) THEN Len(items) ELSE IF items[i].k = "break" THEN i ELSE LayoutBreakIn(items, i + 1)
LayoutLines(g, box, x, y, w, h, floats) ==
  LET tidied == LayoutTidied(g, box, box.kids, w, h)
      isMixed == BidiIsMixed(box.v, tidied)
      Leveled(items) == LayoutSpaced(g, box, IF isMixed THEN BidiLeveled(g, box, items) ELSE items)
      plain == Leveled(tidied)
      hasLead == "leads" \in DOMAIN box
      items == IF hasLead THEN Leveled(LayoutTidied(g, box, LetterLined(g, box), w, h)) ELSE plain
      begun == [line |-> <<>>, indent |-> LayoutIndent(box, w, "first") - (IF g.hasHangs THEN HangLead(g, box, items) ELSE 0), open |-> <<>>, isMixed |-> isMixed, below |-> <<>>, later |-> IF hasLead THEN plain ELSE Absent, tall |-> h, rows |-> <<>>, told |-> <<0, Absent>>] @@ (IF "trims" \in DOMAIN box THEN [isFinal |-> FALSE, outer |-> Len(floats)] ELSE <<>>) @@ (IF BalanceIsOn(box) THEN BalanceNone ELSE <<>>) @@ LayoutDone(<<>>, <<>>, floats, y, LayoutNoMargin, Absent, Absent)
      Lined(at, lack) == LayoutLinesFrom(g, box, items, 1, x, w, h, BalanceBegun(g, box, items, 1, x, w, h, [begun EXCEPT !.told = <<at, lack>>]))
      done == IF g.strip = Absent THEN Lined(0, Absent) ELSE StripLined(g, box, Lined)
  IN IF g.clamp # Absent THEN ClampLined(g, box, done, x, w, h) ELSE LayoutDone(done.frags, done.pending, done.floats, done.bottom, LayoutNoMargin, done.first, done.last) @@ (IF "early" \in DOMAIN done THEN [early |-> done.early] ELSE <<>>)
\* Whether an inline box has a margin, border or padding at one of its ends, also where they add up to nothing (CSS 2 §9.4.2).
LayoutIsEdged(item) == item.k \in {"open", "close"} /\ (item.w # 0 \/ (item.isEdge /\ LayoutInset(item.edges, IF (item.k = "open") # BidiIsRight(item.box.v) THEN 4 ELSE 2) # 0))
LayoutIsFilled(line) == \E i \in DOMAIN line : line[i].k \in {"text", "atom", "break"} \/ (line[i].k = "space" /\ line[i].isKept) \/ LayoutIsEdged(line[i])
\* Goes on after a line that is done. What follows a first line of its own style has the items of the others.
LayoutLinesAfter(g, box, items, i, x, w, h, was, done) ==
  LET plain == was.later
      at == LayoutMin(i - Len(box.leads.owners), Len(plain) + 1)
      open == LayoutFinish(g, box, [was EXCEPT !.line = SubSeq(plain, 1, at - 1)], x, w, FALSE).open
  IN IF was.later = Absent THEN LayoutLinesFrom(g, box, items, i, x, w, h, done) ELSE LayoutLinesFrom(g, box, plain, at, x, w, h, [done EXCEPT !.later = Absent, !.open = open])
\* The height of the line that an accumulator holds, for the floats beside it.
LayoutTall(g, box, acc, x, w) ==
  LET least == LayoutFont(box.v).line
      isBeside == \E i \in DOMAIN acc.floats : acc.floats[i].y + acc.floats[i].h > acc.bottom
      isPlain == acc.open = <<>> /\ Len(LayoutFont(box.v).faces) < 2 /\ ~\E i \in DOMAIN acc.line : acc.line[i].k \in {"open", "atom"}
      high == IF ~isBeside \/ isPlain THEN least ELSE LayoutFinish(g, box, [acc EXCEPT !.floats = <<>>], x, w, TRUE).bottom - acc.bottom
  IN IF isBeside /\ g.hasInitials THEN LayoutMax(high, InitialDeep(acc.line)) ELSE high
\* Ends a line, below which the floats go that had no room beside it, and the positioned boxes that would start a line.
LayoutEnded(g, box, acc, x, w, h, isLast) ==
  LET done == IF g.strip = Absent THEN BalanceNoted(acc, TrimLine(box, acc, InitialFinish(g, box, acc, x, w, isLast), FALSE, FALSE)) ELSE StripFinish(g, box, acc, x, w, isLast)
      Step(got, item) ==
        IF item.box.flow = "float" THEN LayoutFloat(g, got, item.box, x, got.bottom, w, h) @@ got
        ELSE LET by == LayoutNudged(item.box, w, h) IN [got EXCEPT !.pending = Append(@, [box |-> item.box, x |-> x + by[1], y |-> got.bottom + by[2], right |-> x + w + by[1], isRight |-> item.box.v[N("direction")] = N("rtl"), within |-> item.within, rect |-> Absent])]
  IN ClampNoted(g, acc, IF acc.below = <<>> THEN done ELSE [WebFold(Step, done, acc.below) EXCEPT !.below = <<>>], isLast)
LayoutLinesFrom(g, box, items, i, x, w, h, acc) ==
  LET end == LayoutChunkEnd(items, i)
      chunk == SubSeq(items, i, end)
      trimmed == LayoutTrimmed(acc.line \o chunk, box)
      tall == LayoutTall(g, box, [acc EXCEPT !.line = trimmed], x, w)
      band == LayoutWrap(acc.floats, acc.bottom, tall, x, x + w)
      \* Tab stops count from the block's start edge, also beside a float.
      Tabbed(beside) == BreakTabbed(box, trimmed, acc.indent + (IF box.v[N("direction")] = N("rtl") THEN x + w - beside[2] ELSE beside[1] - x))
      line == Tabbed(band)
      size == LayoutTight(line, FALSE) + acc.indent
      next == LayoutOnward(acc.floats, acc.bottom, tall)
      \* The lines of a block that doesn't wrap stay beside a float (WPT css/CSS2/floats/float-nowrap-1.html).
      isMoving == box.v[N("text-wrap-mode")] = N("wrap")
      isFilled == LayoutIsFilled(acc.line)
      full == LayoutMax(band[2] - band[1], 0)
      isBalanced == "lean" \in DOMAIN acc
      room == IF isBalanced THEN BalanceRoom(acc, full) ELSE full
      hyphen == IF end >= Len(items) THEN 0 ELSE LayoutHyphenAt(chunk)
      isForced == \E k \in DOMAIN chunk : chunk[k].k = "break"
      \* No line breaks before a forced break (UAX #14 LB6).
      hasBody == \E k \in DOMAIN chunk : chunk[k].k \in {"text", "atom"} \/ (chunk[k].k = "space" /\ chunk[k].isKept)
      \* Nor does one before a box that only holds collapsed space.
      isBare == ~hasBody /\ (isForced \/ \A k \in DOMAIN chunk : chunk[k].k # "loose" /\ chunk[k].w = 0)
      IsWider(most) == ~isBare /\ (size > most \/ (IF hyphen = 0 \/ size + hyphen <= most THEN FALSE ELSE LayoutTight(line \o SubSeq(items, end + 1, LayoutChunkEnd(items, end + 1)), FALSE) + acc.indent > most))
      isOver == IsWider(room)
      \* Room that is left free breaks no word and moves no line below a float.
      isPast == IF room = full THEN isOver ELSE IsWider(full)
      place == IF isPast /\ ~isFilled THEN BreakPlace(g, items, i, end, LayoutTight(acc.line, FALSE) + acc.indent, full) ELSE Absent
      placed == LayoutFloatsIn(g, box, chunk, x, w, h, acc, isOver /\ isFilled)
      \* A float in front of a word can take the room that the word needs.
      left == IF isBare \/ isFilled \/ Len(placed.floats) = Len(acc.floats) THEN full ELSE LET beside == LayoutWrap(placed.floats, acc.bottom, tall, x, x + w) IN LayoutMax(beside[2] - beside[1], 0)
      \* Nor does the word stay on a line whose room a float in front of it takes.
      isCrowded == IF ~isFilled \/ isBare \/ ~isMoving \/ Len(placed.floats) = Len(acc.floats) THEN FALSE ELSE LET beside == LayoutWrap(placed.floats, acc.bottom, tall, x, x + w) IN size > beside[2] - beside[1]
      onward == IF size <= left \/ isBare \/ ~isMoving \/ left = full THEN Absent ELSE LayoutOnward(placed.floats, acc.bottom, tall)
  IN IF i > Len(items) THEN IF acc.line = <<>> THEN acc ELSE LayoutEnded(g, box, TrimNoted(box, items, i, acc), x, w, h, TRUE)
     ELSE IF (IF isBalanced THEN acc.count = acc.most ELSE FALSE) THEN [acc EXCEPT !.stop = i]
     ELSE IF isFilled /\ (isOver \/ isCrowded) THEN LayoutLinesAfter(g, box, items, i, x, w, h, acc, LayoutEnded(g, box, [acc EXCEPT !.line = LayoutHyphened(@)], x, w, h, FALSE))
     ELSE IF place # Absent THEN
       LayoutLinesFrom(g, box, BreakAt(g, items, place), i, x, w, h, IF acc.later = Absent THEN acc ELSE [acc EXCEPT !.later = BreakAt(g, @, <<place[1] - Len(box.leads.owners), place[2]>>)])
     ELSE IF isPast /\ isMoving /\ next # Absent /\ (band[1] # x \/ band[2] # x + w) THEN LayoutLinesFrom(g, box, items, i, x, w, h, [acc EXCEPT !.bottom = next])
     ELSE IF onward # Absent THEN LayoutLinesFrom(g, box, SubSeq(items, 1, i - 1) \o SelectSeq(chunk, LAMBDA item : item.k # "loose") \o SubSeq(items, end + 1, Len(items)), i, x, w, h, [placed EXCEPT !.bottom = onward])
     ELSE LET grown == [placed EXCEPT !.line = IF Len(placed.floats) = Len(acc.floats) THEN line ELSE Tabbed(LayoutWrap(placed.floats, acc.bottom, tall, x, x + w))] IN IF ~isForced THEN LayoutLinesFrom(g, box, items, end + 1, x, w, h, grown) ELSE
       LET shut == LayoutEnded(g, box, TrimNoted(box, items, end + 1, grown), x, w, h, TRUE) IN LayoutLinesAfter(g, box, items, end + 1, x, w, h, acc, BalanceBegun(g, box, items, end + 1, x, w, h, [shut EXCEPT !.bottom = LayoutCleared(shut.floats, chunk[CHOOSE k \in DOMAIN chunk : chunk[k].k = "break"].v[N("clear")], @)]))
\* A line has no collapsible space and no gap at its start.
LayoutTrimmed(line, box) ==
  WebFold(LAMBDA acc, item : IF ~acc.isBegun /\ (LayoutIsGap(item) \/ (IF item.k = "space" THEN ~item.isKept ELSE FALSE)) THEN acc ELSE [out |-> Append(acc.out, item), isBegun |-> acc.isBegun \/ item.k \in {"text", "atom", "space"}], [out |-> <<>>, isBegun |-> FALSE], line).out
\* The floats among a chunk's items go beside its line when they fit, and else below it.
LayoutFloatsIn(g, box, chunk, x, w, h, acc, isLater) ==
  LET Step(done, item) ==
        IF item.k # "loose" THEN [done EXCEPT !.w = @ + item.w, !.seen = Append(@, item), !.isBegun = @ \/ item.w # 0 \/ LayoutIsEdged(item)] ELSE
        IF item.box.flow = "float" THEN
          LET alone == LayoutAlone(g, item.box, w, h)
              band == LayoutBand(done.floats, done.bottom, alone.h, x, x + w)
              \* A space that the end of the line would drop takes no room beside a float.
              tight == IF done.w = 0 THEN 0 ELSE LayoutTight(done.seen, FALSE)
          IN IF done.w # 0 /\ (tight + alone.w > band[2] - band[1] \/ \E k \in DOMAIN done.below : done.below[k].box.flow = "float") THEN [done EXCEPT !.below = Append(@, item)]
             ELSE LayoutFloat(g, done, item.box, x, done.bottom, w, h) @@ done
        ELSE LET isInline == FetchStarts(item.box.v[N("-display")], N("inline"))
                 lead == IF isInline THEN done.w + acc.indent ELSE 0
                 by == LayoutNudged(item.box, w, h)
             IN IF ~isInline /\ done.isBegun THEN [done EXCEPT !.below = Append(@, item)] ELSE [done EXCEPT !.pending = Append(@, [box |-> item.box, x |-> x + lead + by[1], y |-> done.bottom + by[2], right |-> x + w - lead + by[1], isRight |-> item.box.v[N("direction")] = N("rtl"), within |-> item.within, rect |-> Absent] @@ (IF isInline /\ ~LayoutToward(box, item.box, 2).isStretched THEN [box |-> item.box, isLined |-> TRUE] ELSE <<>>))]
  IN IF isLater THEN acc ELSE [k \in DOMAIN acc |-> WebFold(Step, acc @@ [w |-> LayoutTight(acc.line, FALSE), seen |-> acc.line, isBegun |-> LayoutTight(acc.line, FALSE) # 0 \/ \E i \in DOMAIN acc.line : LayoutIsEdged(acc.line[i])], chunk)[k]]

\* A line with a text of its own for each separator that isn't a space, where justification can widen it.
LayoutParted(g, line) ==
  LET Ends(item, at) == \E count \in {1, 2} : at - count >= item.from /\ LayoutIsSeparator(item.told, at - count) /\ (item.told[at - count] \in 55296..56319) = (count = 2)
      Holds(item) == IF item.k # "text" THEN FALSE ELSE \E i \in item.from..item.to - 1 : LayoutIsSeparator(item.told, i)
      Cut(item) ==
        LET ends == SelectSeq([i \in 1..item.to - item.from |-> item.from + i] \o <<>>, LAMBDA at : at = item.to \/ LayoutIsSeparator(item.told, at) \/ Ends(item, at))
            Piece(k) == LET piece == BreakPiece(g, item, IF k = 1 THEN item.from ELSE ends[k - 1], ends[k]) IN IF k = Len(ends) THEN piece ELSE [piece EXCEPT !.isEnd = FALSE, !.hyphen = 0, !.isHyphened = FALSE]
        IN [k \in DOMAIN ends |-> Piece(k)] \o <<>>
  IN IF ~\E i \in DOMAIN line : Holds(line[i]) THEN line ELSE ConcatMap(line, LAMBDA item : IF Holds(item) THEN Cut(item) ELSE <<item>>)
\* For each of some items of a line, the style of the innermost box around it and the one before it.
LayoutShares(line, solid, outer) ==
  LET Step(acc, i) ==
        LET depth == Len(acc.stack)
            above == LayoutMax(depth - 1, 1)
        IN CASE line[i].k = "open" -> [acc EXCEPT !.stack = Append(@, line[i].box.v)]
             [] line[i].k = "close" -> [acc EXCEPT !.stack = SubSeq(@, 1, above), !.least = LayoutMin(@, above)]
             [] i \in solid -> [acc EXCEPT !.shares = Append(@, acc.stack[acc.least]), !.least = depth]
             [] OTHER -> acc
  IN WebFold(Step, [stack |-> outer, least |-> Len(outer), shares |-> <<>>], [i \in DOMAIN line |-> i] \o <<>>).shares
\* A line whose items take what room is left, as [line, count, lead] with the number of places that it's shared among (CSS Text 3 §6.4). The
\* expansion follows spaces and stands between letters of which one is wide, or between all letters. Around leaves half a share at each end.
LayoutSpread(line, spare, outer, isAround) ==
  LET solid == SelectSeq([i \in DOMAIN line |-> i] \o <<>>, LAMBDA i : ~LayoutIsMark(line[i]) /\ ~LayoutIsGap(line[i]) /\ (line[i].k # "space" \/ line[i].to > line[i].from) /\ ~LayoutIsHung(line[i]))
      shares == LayoutShares(line, Range(solid), outer)
      \* A separator follows its own style, and two letters that of the innermost box around both.
      Opens(at) ==
        LET item == line[solid[at]]
            next == line[solid[at + 1]]
            how == item.v[N("text-justify")]
            shared == shares[at + 1][N("text-justify")]
            isSeparator == item.k = "space" \/ (item.k = "text" /\ LayoutIsSeparator(item.told, item.from))
            \* Atomic inlines that follow each other are as one letter (https://drafts.csswg.org/css-text-4/#letter-spacing-property).
            isRun == item.k = "atom" /\ next.k = "atom"
            \* Joined letters stay together (https://drafts.csswg.org/css-text-4/#justify-cursive).
            IsJoining(one) == one.k = "text" /\ LayoutSpots(one.told, one.from, one.to) = 0
        IN IF at = Len(solid) \/ item.k \notin {"text", "space", "atom"} THEN 0 ELSE CASE shared = N("inter-character") -> IF next.k = "break" \/ isRun \/ (IsJoining(item) /\ IsJoining(next)) THEN 0 ELSE 1
             [] isSeparator -> IF how \in {N("none"), N("ruby")} THEN 0 ELSE IF item.k = "space" /\ item.isKept THEN item.to - item.from ELSE 1
             [] OTHER -> IF item.k = "atom" \/ next.k # "text" \/ shared \in {N("none"), N("inter-word")} THEN 0 ELSE IF shared = N("ruby") THEN IF item.isWide /\ next.isWide THEN 1 ELSE 0 ELSE IF item.isWide \/ next.isWide THEN 1 ELSE 0
      opens == [at \in DOMAIN solid |-> Opens(at)] \o <<>>
      count == LayoutSum(opens)
      parts == 2 * (count + (IF isAround THEN 1 ELSE 0))
      lead == IF isAround /\ count # 0 THEN spare \div parts ELSE 0
      Step(acc, at) == LET done == acc.done + opens[at] IN
        IF opens[at] = 0 THEN acc ELSE LET more == (2 * spare * done) \div parts - (2 * spare * acc.done) \div parts IN [line |-> [acc.line EXCEPT ![solid[at]] = [grown |-> more] @@ [@ EXCEPT !.w = @ + more]], done |-> done]
  IN [line |-> IF count = 0 \/ spare = 0 THEN line ELSE WebFold(Step, [line |-> line, done |-> 0], [at \in DOMAIN solid |-> at] \o <<>>).line, count |-> count, lead |-> lead]
\* Places the items of a line, whose boxes align at their baselines.
LayoutFinish(g, box, acc, x, w, isLast) ==
  LET v == box.v
      root == LayoutFont(LetterRoot(box, acc))
      Above(font) == font.ascent + LayoutHeadroom(font)
      hung == LayoutHung(IF g.hasHangs THEN HangSettled(acc.line) ELSE acc.line)
      isEmpty == ~LayoutIsFilled(hung)
      band == LayoutWrap(acc.floats, acc.bottom, LayoutTall(g, box, acc, x, w), x, x + w)
      hanging == LayoutSum([i \in DOMAIN hung |-> IF LayoutIsHung(hung[i]) THEN hung[i].w ELSE 0])
      size == LayoutSum([i \in DOMAIN hung |-> hung[i].w]) - hanging
      \* Preserved spaces before a forced break only hang where they have no room.
      isLean == (isLast /\ \E i \in DOMAIN hung : LayoutIsHung(hung[i]) /\ hung[i].isKept) \/ (g.hasHangs /\ \E i \in DOMAIN hung : HangIsAllowed(hung[i]))
      kept == IF isLean THEN LayoutMax(LayoutMin(hanging, band[2] - band[1] - size - acc.indent), 0) ELSE 0
      free == band[2] - band[1] - size - kept - acc.indent
      spare == LayoutMax(free, 0)
      asked == v[N("text-align")]
      ended == v[N("text-align-last")]
      align == CASE asked = N("justify-all") -> N("justify") [] ~isLast \/ FetchStarts(asked, N("-ruby-")) -> asked [] ended # N("auto") -> ended [] asked = N("justify") -> N("start") [] OTHER -> asked
      isShared == align \in {N("justify"), N("-ruby-space-between"), N("-ruby-space-around")}
      spread == LayoutSpread(LayoutParted(g, hung), spare, <<v>> \o [i \in DOMAIN acc.open |-> acc.open[i].box.v], align = N("-ruby-space-around"))
      told == IF isShared THEN spread.line ELSE hung
      isRight == IF acc.isMixed THEN BidiLineIsRight(v, hung) ELSE FALSE
      line == IF acc.isMixed THEN BidiVisual(told, acc.open) ELSE told
      \* The upper side of a line is its last one where lines go from left to right.
      isFlipped == v[N("writing-mode")] = N("vertical-lr")
      upper == IF isFlipped THEN 3 ELSE 1
      \* A line that's too long starts at its start edge (CSS Text 3 §6.1).
      offset == CASE free < 0 -> IF isRight THEN free ELSE 0 [] align \in {N("center"), N("-webkit-center")} -> spare \div 2 [] align \in {N("right"), N("-webkit-right")} -> spare [] align = N("end") -> IF isRight THEN 0 ELSE spare
                  [] align \in {N("left"), N("-webkit-left")} -> 0 [] align = N("-ruby-center") \/ (align \in {N("-ruby-space-between"), N("-ruby-space-around")} /\ spread.count = 0) -> spare \div 2
                  [] isShared /\ spread.count # 0 -> spread.lead [] OTHER -> IF isRight THEN spare ELSE 0
      \* The boxes that align with an edge of the line have a baseline of their own: the first of these groups holds the others.
      Edge(style) == LET at == LayoutAlign(style) IN IF at \in {N("top"), N("center"), N("bottom")} THEN at ELSE <<>>
      Group(above, below, edge) == [above |-> above, below |-> below, edge |-> edge]
      top == [box |-> box, shift |-> 0, font |-> root, x |-> 0, isFirst |-> TRUE, by |-> <<0, 0>>, own |-> 1]
      left == band[1] + offset + (IF isRight THEN kept - hanging ELSE acc.indent)
      bare == [x |-> left, stack |-> <<top>>, parts |-> <<>>, groups |-> <<Group(0 - LayoutLimit, 0 - LayoutLimit, <<>>)>>]
      Reopen(state, one) ==
        LET edge == Edge(one.box.v)
        IN [state EXCEPT !.stack = Append(@, [one EXCEPT !.x = left, !.isFirst = FALSE, !.own = IF edge = <<>> THEN state.stack[Len(state.stack)].own ELSE Len(state.groups) + 1]),
                         !.groups = IF edge = <<>> THEN @ ELSE Append(@, Group(0 - LayoutLimit, 0 - LayoutLimit, edge))]
      reopened == WebFold(Reopen, bare, acc.open)
      begun == IF acc.isMixed THEN bare ELSE reopened
      Grow(state, own, above, below) == [state EXCEPT !.groups = [@ EXCEPT ![own] = Group(LayoutMax(@.above, above), LayoutMax(@.below, below), @.edge)]]
      Held(state, one) == Grow(state, one.own, Above(one.font) - one.shift, one.font.line - Above(one.font) + one.shift)
      \* A line with the room that emphasis marks take beside a text.
      Dotted(state, one, dot) ==
        LET sides == EmphasisSides(dot)
            half == Above(one.font)
            more == RubySpare(<<one.font.ascent + sides[1], one.font.descent + sides[2]>>, <<half, one.font.line - half>>, one.font.line)
        IN IF dot = Absent THEN state ELSE Grow(state, one.own, half + more[1] - one.shift, one.font.line - half + more[2] + one.shift)
      \* Outside standards mode, an inline box and the block itself take room in a line only for their own text and edges (Quirks Mode §3.3 and §3.4).
      isLoose == g.quirks # "no-quirks"
      Drawn(one, right, isEnd) == [k |-> "inline", ends |-> <<one.isFirst, isEnd>>, node |-> one.box.node, x |-> one.x, w |-> right - one.x, shift |-> one.shift, own |-> one.own, font |-> TrimInline(one.box.v, one.font), by |-> one.by, edges |-> LayoutEdges(one.box.v, w), worn |-> LayoutWorn(one.box.v)]
      Step(state, item) ==
        LET up == state.stack[Len(state.stack)]
            after == state.x + item.w
            font == LayoutFont(item.box.v)
            place == BaselineShift(up, item.box.v, Above(font), font.line - Above(font), LAMBDA word : BaselineAt(item.box.v, font, word))
            laid == item.laid
            above == IF laid.base = Absent THEN IF root.up = "none" THEN laid.h ELSE laid.h \div 2 ELSE IF isFlipped THEN laid.h - laid.base ELSE laid.base
            low == IF "initial" \in DOMAIN item THEN 0 ELSE BaselineShift(up, item.box.v, above, laid.h - above, LAMBDA word : IF laid.base = Absent THEN BaselineMade(above, laid.h - above, word) ELSE BaselineAt(item.box.v, font, word))
            edge == Edge(item.box.v)
            isEdged == edge # <<>>
            group == IF isEdged THEN Len(state.groups) + 1 ELSE up.own
            grouped == IF isEdged THEN [state EXCEPT !.groups = Append(@, Group(0 - LayoutLimit, 0 - LayoutLimit, edge))] ELSE state
        IN CASE item.k = "open" ->
                  LET sunk == IF isEdged THEN 0 ELSE place
                      opened == [grouped EXCEPT !.x = after, !.stack = Append(@, [box |-> item.box, own |-> group, shift |-> sunk, font |-> font, x |-> IF item.isEdge THEN state.x + LayoutOr(item.edges.margin[4], 0) ELSE state.x, isFirst |-> item.isEdge, by |-> LET own == LayoutNudge(item.box.v, w, acc.tall) IN <<up.by[1] + own[1], up.by[2] + own[2]>>])]
                  IN IF isLoose /\ item.box.node = Null THEN Held(opened, up) ELSE IF isLoose /\ LayoutInset(item.edges, 2) + LayoutInset(item.edges, 4) = 0 THEN opened ELSE Grow(opened, group, Above(font) - sunk, font.line - Above(font) + sunk)
             [] item.k = "close" -> [state EXCEPT !.x = after, !.stack = SubSeq(@, 1, Len(@) - 1), !.parts = Append(@, Drawn(up, IF item.isEdge THEN after - LayoutOr(item.edges.margin[2], 0) ELSE after, item.isEdge))]
             [] item.k = "atom" -> LET rise == IF isEdged THEN laid.h ELSE above - low IN
                  Grow([(IF CombineIs(item.box) THEN Dotted(grouped, up, laid.dot) ELSE grouped) EXCEPT !.x = after, !.parts = Append(@, [k |-> "atom", item |-> item, x |-> state.x, by |-> up.by, own |-> group, up |-> rise])], group, rise, laid.h - rise)
             [] item.k = "loose" -> state
             [] OTHER -> LET isAlone == Len(state.groups) = 1 /\ state.groups[1].above = 0 - LayoutLimit
                             dot == IF item.k # "text" THEN Absent ELSE EmphasisOf(item.v)
                             \* There a line with nothing before its break is as high as the break's own font asks for.
                             held == IF ~isLoose THEN state ELSE IF item.k = "break" THEN IF isAlone THEN Held(state, [up EXCEPT !.font = LayoutFont(item.v)]) ELSE state
                                     ELSE IF item.k # "space" \/ item.isKept \/ item.to > item.from THEN Held(state, up) ELSE state
                             sides == IF item.k = "text" THEN LayoutGlyphSides(item.v, up.font, SubSeq(item.told, item.from, item.to - 1)) ELSE <<>>
                             reached == IF sides = <<>> THEN held ELSE Grow(held, up.own, sides[1] - up.shift, sides[2] + up.shift)
                         IN
                  [Dotted(reached, up, dot) EXCEPT !.x = after, !.parts = Append(@, [k |-> "text", dot |-> dot, node |-> item.node, case |-> item.v[N("text-transform")], worn |-> IF N("color") \in DOMAIN item.v THEN item.v ELSE Absent, isShut |-> item.k = "space" /\ ~item.isKept, x |-> state.x, w |-> item.w, hyphen |-> IF item.isHyphened THEN item.hyphen ELSE 0, told |-> item.told, from |-> item.from, to |-> item.to, shift |-> up.shift, own |-> up.own, ups |-> IF up.shift = 0 /\ up.own = 1 THEN <<>> ELSE state.stack, by |-> up.by, font |-> LayoutFont(item.v), isBack |-> IF acc.isMixed THEN item.level % 2 = 1 ELSE FALSE] @@ (IF "grown" \in DOMAIN item THEN [grown |-> item.grown] ELSE <<>>))]
      full == WebFold(Step, IF isLoose THEN begun ELSE WebFold(Held, begun, begun.stack), line)
      groups == [i \in DOMAIN full.groups |-> IF full.groups[i].above = 0 - LayoutLimit THEN Group(0, 0, full.groups[i].edge) ELSE full.groups[i]] \o <<>>
      Taller(state, one) == IF one.edge = <<>> \/ one.above + one.below <= state.tall THEN state ELSE [tall |-> one.above + one.below, edge |-> one.edge]
      tallest == WebFold(Taller, [tall |-> 0, edge |-> <<>>], groups)
      \* A line grows upward for a box at its bottom that is taller than the rest (CSS Inline 3 §2.2 leaves this open).
      high == IF tallest.edge = N("bottom") THEN LayoutMax(groups[1].above, tallest.tall - groups[1].below) ELSE groups[1].above
      height == LayoutMax(high + groups[1].below, tallest.tall)
      Base(part) == acc.bottom + (CASE part.own = 1 -> high [] groups[part.own].edge = N("top") -> groups[part.own].above [] groups[part.own].edge = N("center") -> (height + groups[part.own].above - groups[part.own].below) \div 2 [] OTHER -> height - groups[part.own].below)
      own == acc.bottom + (IF isFlipped THEN height - high ELSE high)
      Down(edge, deep) == IF isFlipped THEN 2 * acc.bottom + height - edge - deep ELSE edge
      Mark(state, item) == IF item.k \in {"open", "close"} THEN [Step(state, item) EXCEPT !.parts = <<>>] ELSE state
      marked == IF acc.isMixed THEN WebFold(Mark, reopened, told) ELSE full
      still == Tail(marked.stack) \o <<>>
      parts == IF acc.isMixed THEN full.parts ELSE full.parts \o [i \in DOMAIN still |-> Drawn(still[i], full.x, FALSE)]
      Placed(part) ==
        CASE isEmpty /\ part.k = "inline" /\ part.node # Null -> <<LayoutBorderBox(part.node, part.x, acc.bottom, 0, 0)>>
          [] part.k = "text" -> LET y == Down(Base(part) + part.shift - part.font.ascent, part.font.ascent + part.font.descent) IN
               <<[node |-> part.node, k |-> "text", dot |-> part.dot, case |-> part.case, worn |-> part.worn, line |-> <<band[1] - part.x, acc.bottom - y, band[2] - band[1], height>>, x |-> part.x, y |-> y, w |-> part.w, h |-> part.font.ascent + part.font.descent, clip |-> <<>>, mode |-> v[N("writing-mode")], isShut |-> part.isShut, hyphen |-> part.hyphen, font |-> part.font, told |-> part.told, from |-> part.from, to |-> part.to, isBack |-> part.isBack,
                 rises |-> [i \in DOMAIN part.ups |-> [node |-> part.ups[i].box.node, by |-> Base(part.ups[i]) + part.ups[i].shift - Base(part) - part.shift]] \o <<>>] @@ (IF "grown" \in DOMAIN part THEN [grown |-> part.grown] ELSE <<>>)>>
          [] part.k = "inline" /\ part.node = Null -> <<>>
          [] part.k = "inline" -> <<LET tall == part.font.ascent + part.font.descent + LayoutInset(part.edges, 1) + LayoutInset(part.edges, 3) IN [LayoutBorderBox(part.node, part.x, Down(Base(part) + part.shift - part.font.ascent - LayoutInset(part.edges, upper), tall), part.w, tall) EXCEPT !.ends = part.ends, !.edges = part.edges] @@ (IF part.worn = Absent THEN <<>> ELSE [worn |-> part.worn])>>
          [] OTHER -> LayoutShift(part.item.laid.frags, part.x, Down(Base(part) - part.up, part.item.laid.h))
      \* Spaces that hang are ink overflow (https://github.com/w3c/csswg-drafts/issues/4297), so their boxes don't reach what they pass the line's edge by.
      Reached(frag) ==
        LET past == LayoutMax(LayoutMin(LayoutMin(IF isRight THEN band[1] - frag.x ELSE frag.x + frag.w - band[2], hanging - kept), frag.w), 0)
        IN IF past = 0 THEN frag ELSE [out |-> IF isRight THEN <<0, 0, 0, 0 - past>> ELSE <<0, 0 - past, 0, 0>>] @@ frag
      Frags(part) == LET placed == Placed(part) IN LayoutShift(IF hanging - kept = 0 \/ part.k = "atom" THEN placed ELSE [i \in DOMAIN placed |-> Reached(placed[i])] \o <<>>, part.by[1], part.by[2])
      Waits(part) == IF part.k = "atom" THEN LayoutShiftWaiting(part.item.laid.pending, part.x + part.by[1], Down(Base(part) - part.up, part.item.laid.h) + part.by[2]) ELSE <<>>
      flat == [i \in DOMAIN parts |-> parts[i]] \o <<>>
      \* The static rectangle of a box in the line is as high as the line (CSS Positioned Layout 3 §3.5.3).
      Lined(one) == IF "isLined" \notin DOMAIN one THEN one
                    ELSE [box |-> one.box, x |-> IF one.isRight THEN one.right ELSE one.x, y |-> one.y, right |-> one.right, isRight |-> one.isRight, within |-> one.within, rect |-> [w |-> 0, h |-> IF isEmpty THEN 0 ELSE height, node |-> Null, aligns |-> <<LayoutToward(box, one.box, 1), LayoutToward(box, one.box, 2)>>]]
      settled == IF \E i \in DOMAIN acc.pending : "isLined" \in DOMAIN acc.pending[i] THEN [i \in DOMAIN acc.pending |-> Lined(acc.pending[i])] \o <<>> ELSE acc.pending
      \* What text-overflow needs to know where it applies.
      isRowed == v[N("text-overflow")] # N("clip")
      holder == EllipsisBlock(g, box)
      marks == [side \in 1..2 |-> LET units == EllipsisUnits(v, isRight, side) IN IF units = <<>> THEN Absent ELSE LET alone == LayoutAlone(g, EllipsisBox(box, holder, units, isRight), LayoutLimit \div 4, Absent) IN [w |-> alone.w, frags |-> LayoutShift(alone.frags, 0, Down(own - alone.base, alone.h) - acc.bottom)]] \o <<>>
      Rowed(i) ==
        LET made == Frags(parts[i])
            Row(frag) == [of |-> holder, at |-> i, isRight |-> isRight, rect |-> <<band[1] - frag.x, acc.bottom - frag.y, band[2] - band[1], height>>, marks |-> marks]
        IN IF parts[i].k = "inline" THEN made ELSE [k \in DOMAIN made |-> [rows |-> Append(WebFieldOr(made[k], "rows", <<>>), Row(made[k]))] @@ made[k]] \o <<>>
  IN [acc EXCEPT !.line = <<>>, !.indent = LayoutIndent(box, w, IF isLast THEN "forced" ELSE "soft"), !.open = still, !.frags = @ \o (IF isRowed THEN ConcatMap([i \in DOMAIN parts |-> i] \o <<>>, Rowed) ELSE ConcatMap(flat, Frags)), !.pending = settled \o ConcatMap(flat, Waits), !.bottom = IF isEmpty THEN @ ELSE @ + height, !.first = IF isEmpty \/ @ # Absent THEN @ ELSE own, !.last = IF isEmpty THEN @ ELSE own]
\* A line without the collapsible spaces at its end.
LayoutHung(line) ==
  LET Latest(set) == IF set = {} THEN 0 ELSE CHOOSE i \in set : \A other \in set : other <= i
      last == Latest({i \in DOMAIN line : line[i].k = "atom" \/ (IF line[i].k \in {"text", "space"} THEN line[i].rest = "stay" ELSE FALSE)})
      \* Collapsible spaces go only from the end of a line, so that others between separators that hang do too (§4.3.2).
      ending == Latest({i \in DOMAIN line : line[i].k = "atom" \/ (IF line[i].k \in {"text", "space"} THEN line[i].rest # "drop" ELSE FALSE)})
      \* An edge between what hangs and the end of the line holds it back.
      held == Latest({i \in DOMAIN line : i > last /\ LayoutIsMark(line[i]) /\ line[i].w # 0})
      Of(i) ==
        LET item == line[i] IN
        CASE i <= last \/ item.k \notin {"text", "space"} -> item [] item.rest = "drop" /\ i < ending -> IF i > held THEN [item EXCEPT !.rest = "hung"] ELSE item [] item.rest = "drop" -> [item EXCEPT !.w = 0, !.to = item.from]
          [] i > held -> [item EXCEPT !.rest = "hung"] [] OTHER -> item
  IN [i \in DOMAIN line |-> Of(i)] \o <<>>
LayoutIsHung(item) == IF item.k \in {"text", "space"} THEN item.rest = "hung" ELSE FALSE

\* The layout of a document: [s, cx, frags, area, range, scroll, view], whose fragments are in its viewport. A body or root that scrolls hands its overflow to the viewport.
\* The layout of a document. The worker module keeps it in the agent until something changes, since that module can replace SetSlots.
LayoutFor(s, doc) == LayoutOf(s, doc)
LayoutKept(s, doc) ==
  LET kept == WebState(s).layouts
      made == LayoutOf(s, doc)
      laid == [name \in DOMAIN made \ {"s"} |-> made[name]]
  IN IF doc \in DOMAIN kept THEN [s |-> s] @@ kept[doc]
     ELSE [s |-> SetWebState(made.s, [layouts |-> (doc :> laid) @@ WebState(made.s).layouts] @@ [former |-> IF laid.cx = Absent THEN WebState(made.s).former ELSE (doc :> laid.cx) @@ WebState(made.s).former])] @@ laid
\* Styles in a container can depend on its size, which doesn't depend on them. So a page with containers is laid out once for each depth
\* that they're nested, with the ones whose size isn't known yet empty.
LayoutOf(s, doc) ==
  LET first == LayoutRound(MotionStyled(s, doc), doc, <<>>, Absent)
      moored == MoorSettle(first, doc)
      laid == IF moored.isMoved THEN LayoutRound(MotionStyled(moored.s, doc), doc, <<>>, Absent) ELSE [first EXCEPT !.s = moored.s]
      settled == SnapSettle(laid, doc)
      still == IF settled.isMoved THEN LayoutRound(MotionStyled(settled.s, doc), doc, <<>>, Absent) ELSE [laid EXCEPT !.s = settled.s]
      done == [still EXCEPT !.s = MoorNote(still, doc)]
      stood == IF StandIsNew(done.s, doc) THEN StandNote(done, doc) ELSE done.s
      kept == [done EXCEPT !.s = stood]
  IN IF doc \in WebState(done.s).styled /\ doc \notin WebState(stood).styled THEN LayoutRound(MotionStyled(stood, doc), doc, <<>>, Absent)
     ELSE IF (doc \notin WebState(stood).snaps /\ ~WebState(stood).hasSnaps) \/ doc \in WebState(stood).settled THEN kept ELSE [kept EXCEPT !.s = SetWebState(@, [settled |-> WebState(@).settled \cup {doc}])]
\* Lays a page out until its containers have the sizes that its styles read, and its anchored boxes the options that they were found with.
LayoutRound(s, doc, sizes, found) == LayoutRounds(s, doc, sizes, found, 2)
\* What fills a container can move it, to another column for one, and so give it another size. The last argument tells how often that counts.
LayoutRounds(s, doc, sizes, found, left) ==
  LET laid == LayoutSized(s, doc, sizes, found)
      open == IF laid.cx = Absent THEN {} ELSE laid.cx.open
      asked == IF open = {} /\ sizes # <<>> /\ left > 0 THEN {node \in DOMAIN sizes : LayoutTarget(node) \in DOMAIN laid.cx.known} ELSE open
      frags == IF asked = {} THEN <<>> ELSE SelectSeq(laid.frags, LAMBDA one : one.node \in asked /\ one.k = "box")
      Content(one) ==
        LET v == laid.cx.known[LayoutTarget(one.node)].used
            words == Range(WebSplit(v[N("container-type")], 1, 1, <<>>))
            isTall == v[N("writing-mode")] # N("horizontal-tb")
            Of(units) == NumDiv(LayoutNum(LayoutMax(units, 0)), v[N("-zoom")])
            w == Of(one.w - LayoutInset(one, 2) - LayoutInset(one, 4))
            h == Of(one.h - LayoutInset(one, 1) - LayoutInset(one, 3))
            isWhole == N("size") \in words
        IN IF ~LayoutCanContain(laid.s, one.node, v[N("display")]) THEN <<Absent, Absent>> ELSE <<IF isWhole \/ ~isTall THEN w ELSE Absent, IF isWhole \/ isTall THEN h ELSE Absent>>
      known == WebFold(LAMBDA acc, one : (one.node :> Content(one)) @@ acc, IF open = {} THEN sizes ELSE [node \in open |-> <<Absent, Absent>>], frags)
      now == FallFound(laid.frags)
      isDone == IF laid.cx = Absent \/ (now.tries = <<>> /\ now.ties = <<>>) THEN TRUE ELSE found # Absent \/ ~FallIsNews(laid.s, laid.cx, now)
  IN IF open # {} THEN LayoutRounds(laid.s, doc, IF sizes = <<>> THEN known ELSE known @@ sizes, found, left)
     ELSE IF known # sizes THEN LayoutRounds(laid.s, doc, known, found, left - 1)
     ELSE IF ~isDone THEN LayoutRounds(laid.s, doc, <<>>, now, left)
     ELSE IF laid.cx = Absent THEN laid @@ [sizes |-> sizes] ELSE Shrouded([laid EXCEPT !.cx.ties = now.ties, !.cx.tries = IF found = Absent THEN now.tries ELSE @]) @@ [sizes |-> sizes]
LayoutSized(s, doc, sizes, found) ==
  LET root == WebDocumentElement(s, doc)
      ready == LayoutReady(s, root, sizes, found)
      body == WebTrueBody(ready.s, doc)
      cx == ModePrincipal(ready.cx, root, body)
      view == <<LayoutUnits(cx.view[1]), LayoutUnits(cx.view[2])>>
      top == cx.known[LayoutTarget(root)].used
      isBodied == body # Null /\ [node |-> body, pseudo |-> <<>>] \in DOMAIN cx.known
      isShown == top[N("display")] # N("none")
      \* Containment keeps what the body has to itself (CSS Containment 2 §2).
      isKept == top[N("contain")] # N("none") \/ (IF isBodied THEN cx.known[LayoutTarget(body)].used[N("contain")] # N("none") ELSE FALSE)
      spread == {root} \cup (IF ~isBodied \/ isKept THEN {} ELSE IF top[N("overflow-x")] = N("visible") THEN {body} ELSE {})
      \* What a replaced element or a column of a table holds has no box.
      IsColumn(node) == IF LayoutTarget(node) \in DOMAIN cx.known THEN cx.known[LayoutTarget(node)].used[N("display")] \in {N("table-column"), N("table-column-group")} ELSE FALSE
      IsInside(node) == \E up \in Range(Tail(CssAncestors(ready.s, node))) : IsColumn(up) \/ (WebIsHtml(ready.s, up, LayoutEmbedded) /\ ~EmbedIsPlain(ready.s, up))
      IsTopped(node) == LayoutIsTop(ready.s, node) /\ [node |-> node, pseudo |-> <<>>] \in DOMAIN cx.known /\ ~IsInside(node)
      tops == SelectSeq(WebTopLayer(ready.s, doc), IsTopped)
      bare == [s |-> ready.s, cx |-> cx, inward |-> Absent, root |-> root, view |-> view, spread |-> spread, turners |-> LayoutTurners(ready.s, cx), inks |-> LayoutInkers(cx), tops |-> Range(tops), strip |-> Absent, clamp |-> Absent, isUntabled |-> FALSE, mode |-> N("horizontal-tb"), port |-> view[2], across |-> view[2], quirks |-> WebMode(ready.s, doc), hasInitials |-> N("initial-letter") \in WebState(ready.s).rares, hasHangs |-> N("hanging-punctuation") \in WebState(ready.s).rares, body |-> body, tall |-> IF WebMode(ready.s, doc) = "quirks" THEN view[2] ELSE Absent]
      g == [tallies |-> TallyAll(bare)] @@ bare
      mode == top[N("writing-mode")]
      way == ModeOut(mode)
      port == ModeSize(way, <<LayoutUnits(cx.icb[1]), LayoutUnits(cx.icb[2])>>)
      inner == [g EXCEPT !.mode = mode, !.view = port, !.port = port[2], !.across = port[2], !.tall = IF @ = Absent THEN Absent ELSE port[2]]
      boxes == LayoutBoxes(inner, root, Absent)
      box == LayoutSettled(boxes[1], port[1], port[2])
      edges == LayoutEdges(box.v, port[1])
      width == LayoutBlockWidth(inner, box, box, edges, port[1], port[2])
      placed == LayoutPlace(inner, box, width.x, LayoutOr(edges.margin[1], 0), width.w, LayoutBlockHeight(inner, box, edges, width.w, port[2]), <<>>, port[1])
      Rooted(one, seen) == LayoutHeld(inner, [node |-> root, v |-> cx.initial, display |-> N("block")], <<[box |-> one, x |-> 0, y |-> 0, isRight |-> top[N("direction")] = N("rtl"), right |-> port[1], within |-> Null, rect |-> Absent]>>, 0, 0, port[1], port[2], Absent, [frags |-> seen, port |-> Absent]).frags
      \* What is in the top layer, over what is laid out before it.
      Topped(before, node) ==
        LET back == LayoutPseudo(node, N("::backdrop"))
            boxed == (IF LayoutValues(g, node)[N("display")] = N("none") THEN <<>> ELSE LayoutBoxesOf(inner, back, LayoutValues(g, back), mode, <<>>)) \o LayoutBoxes(inner, node, Absent)
        IN WebFold(LAMBDA acc, one : acc \o Rooted(one, IF one.v[N("-anchored")] THEN LayoutStood(inner, acc, box, <<0, 0, port[1], port[2]>>, <<0 - LayoutLimit, 0 - LayoutLimit, LayoutLimit, LayoutLimit>>, LayoutFlush) ELSE acc), before, boxed)
      corner == ModeRect(way, 0, 0, port[1], port[2])
      \* A root that is positioned itself is placed in the initial containing block, where one that floats goes to a side.
      afloat == LayoutAlone(inner, boxes[1], port[1], port[2])
      begun == IF top[N("position")] \in {N("absolute"), N("fixed")} THEN Rooted([boxes[1] EXCEPT !.flow = "positioned"], <<>>) ELSE IF box.flow = "float" THEN LayoutShift(afloat.frags, IF LayoutSideOf(box) = "right" THEN port[1] - afloat.w ELSE 0, 0) ELSE LayoutRooted(inner, placed.frags, LayoutMoved(box, placed, port[1], port[2]).frags)
      morphs == IF WebState(ready.s).morphs = <<>> THEN <<>> ELSE IF [node |-> root, pseudo |-> N("::view-transition")] \notin DOMAIN cx.known THEN <<>> ELSE MorphBoxes(inner, root, N("::view-transition"), mode)
      frags == LayoutShift(ModeFrags(way, WebFold(LAMBDA acc, one : acc \o Rooted(one, acc), WebFold(Topped, begun, tops), morphs)), 0 - corner[1], 0 - corner[2])
      first == frags[1]
      fixed == {target.node : target \in {one \in DOMAIN cx.known : cx.known[one].used[N("position")] = N("fixed") \/ one.pseudo = N("::view-transition")}}
      isReordered == \E one \in DOMAIN cx.known : cx.known[one].used[N("order")] # N("0")
      isStill == [i \in DOMAIN frags |-> fixed # {} /\ LayoutIsStill(g, frags[i].node)] \o <<>>
      moving == IF fixed = {} THEN frags ELSE ConcatMap([i \in DOMAIN frags |-> i] \o <<>>, LAMBDA i : IF isStill[i] THEN <<>> ELSE <<frags[i]>>)
      isRight == (IF isBodied THEN LayoutValues(g, body) ELSE top)[N("direction")] = N("rtl")
      isLeftward == IF ModeIsTall(mode) THEN way.a = -1 ELSE isRight
      isUpward == ModeIsTall(mode) /\ (isRight # (way.b = -1))
      reach == LayoutReach(g, moving, Null, <<LayoutMin(0, first.x - first.margin[4]), LayoutMin(0, first.y - first.margin[1]), LayoutMax(view[1], first.x + first.w + first.after[1]), LayoutMax(view[2], first.y + first.h + first.after[2])>>, LayoutOpen(<<0, 0, view[1], view[2]>>, isLeftward, isUpward))
      range == LayoutRange(reach, <<0, 0, view[1], view[2]>>, isLeftward, isUpward)
      scroll == LayoutScrollOf(g, doc, range)
      \* A box that is in a fixed one keeps to the viewport wherever the page is scrolled.
      Seen(node) == LET at == IF fixed # {} /\ LayoutIsStill(g, node) THEN <<0, 0>> ELSE scroll IN <<at[1], at[2], view[1] + at[1], view[2] + at[2]>>
      stuck == LayoutStuck(g, frags, Seen, reach, LayoutFlush, <<TRUE, TRUE>>)
      whole == IF scroll = <<0, 0>> THEN stuck ELSE ConcatMap([i \in DOMAIN stuck |-> i] \o <<>>, LAMBDA i : IF isStill[i] THEN <<stuck[i]>> ELSE LayoutShift(<<stuck[i]>>, 0 - scroll[1], 0 - scroll[2]))
      \* The pseudo-elements of an element's own transition, which its scrolling doesn't move.
      Scoped(node) ==
        LET own == SelectSeq(whole, LAMBDA one : one.node = node /\ one.k = "box")
            rims == own[1].border
            size == ModeSize(way, <<own[1].w - rims[2] - rims[4], own[1].h - rims[1] - rims[3]>>)
            edge == ModeRect(way, 0, 0, size[1], size[2])
            Held(acc, one) == acc \o LayoutHeld(inner, [node |-> node, v |-> (N("contain") :> N("layout")) @@ cx.initial, display |-> N("block")], <<[box |-> one, x |-> 0, y |-> 0, isRight |-> top[N("direction")] = N("rtl"), right |-> size[1], within |-> Null, rect |-> Absent]>>, 0, 0, size[1], size[2], Absent, [frags |-> acc, port |-> Absent]).frags
            laid == LayoutShift(ModeFrags(way, WebFold(Held, <<>>, MorphBoxes(inner, node, N("::view-transition"), mode))), own[1].x + rims[4] - edge[1], own[1].y + rims[1] - edge[2])
        IN IF own = <<>> THEN <<>> ELSE [i \in DOMAIN laid |-> [laid[i] EXCEPT !.clip = own[1].clip \o @]] \o <<>>
      scopes == IF WebState(ready.s).morphs = <<>> THEN <<>> ELSE SetToSeqFrom({target.node : target \in {one \in DOMAIN cx.known : one.pseudo = N("::view-transition") /\ one.node # root}}, <<>>)
      none == [s |-> s, cx |-> Absent, frags |-> <<>>, area |-> <<0, 0>>, range |-> <<0, 0, 0, 0>>, scroll |-> <<0, 0>>, view |-> <<0, 0>>, turners |-> {}, inks |-> {}, spread |-> {}, isReordered |-> FALSE]
  IN IF root = Null THEN none ELSE IF ~isShown THEN [none EXCEPT !.s = ready.s, !.cx = cx, !.area = view, !.view = view]
     ELSE [s |-> ready.s, cx |-> cx, frags |-> whole \o ConcatMap(scopes, Scoped), area |-> <<view[1] + range[3] - range[1], view[2] + range[4] - range[2]>>, range |-> range, scroll |-> scroll, view |-> view, turners |-> g.turners, inks |-> g.inks, spread |-> spread, isReordered |-> isReordered]
\* The fragments of a root that moves itself, which takes the boxes that are fixed to the viewport along only where they have no insets.
LayoutRooted(g, placed, moved) ==
  LET Free(node, names) == LET all == SelectSeq(LayoutUps(g.s, node), LAMBDA up : LayoutValues(g, up)[N("position")] = N("fixed")) IN \A name \in names : ModeOwn(g, all[Len(all)])[name] = N("auto")
      Each(i) ==
        LET node == moved[i].node IN
        IF ~LayoutIsStill(g, node) THEN moved[i]
        ELSE LayoutShift(<<placed[i]>>, IF Free(node, {N("left"), N("right")}) THEN moved[i].x - placed[i].x ELSE 0, IF Free(node, {N("top"), N("bottom")}) THEN moved[i].y - placed[i].y ELSE 0)[1]
  IN IF placed = moved THEN placed ELSE [i \in DOMAIN moved |-> Each(i)] \o <<>>
\* Whether a node is in a box that is fixed to the viewport.
LayoutIsStill(g, node) ==
  LET ups == LayoutUps(g.s, node)
      Holds(i) == LayoutHoldsAll(LayoutValues(g, ups[i]))
  IN (IF node.type = "pseudo" THEN MorphIs(node.name) ELSE FALSE) \/ \E i \in DOMAIN ups : LayoutValues(g, ups[i])[N("position")] = N("fixed") /\ \A k \in (i + 1)..Len(ups) : ~Holds(k)
LayoutIsWithin(s, node, nodes) == IF node = Null THEN FALSE ELSE node \in nodes \/ LayoutIsWithin(s, LayoutUp(s, node), nodes)
