\* Initial letters (CSS Inline 3 §7). On its line, one is an atom that takes no height. Its item has an initial, which tells where its margin
\* box goes from the line's baseline. From then on it is among the floats, where a field isInitial sets it apart.
\* The styles that a layout only reads on pages that name them, which the agent's rares lists.
RareNames == (N("initial-letter") :> {N("initial-letter"), N("initial-letter-align")}) @@ (N("hanging-punctuation") :> {N("hanging-punctuation")})
RareNoticed(s, found) ==
  LET more == UNION {RareNames[name] : name \in found} IN
  IF more \subseteq WebState(s).rares THEN s ELSE SetWebState(s, [rares |-> WebState(s).rares \cup more, former |-> <<>>])
RareIn(block) == {name \in DOMAIN RareNames : \E i \in DOMAIN block : block[i].name = name}
RareInText(units) == {name \in DOMAIN RareNames : FetchFind(units, name, 1) # 0}

InitialIsAsked(box) == box.node # Null /\ WebFieldOr(box.v, N("initial-letter"), N("normal")) # N("normal")
\* The item that starts the first of some items that can be an initial letter, or 0. Nothing in the line may come before it (§7.3.1).
InitialAt(items, i) ==
  IF i > Len(items) THEN 0 ELSE LET item == items[i] IN
  CASE item.k = "open" -> IF item.isEdge /\ InitialIsAsked(item.box) THEN i ELSE InitialAt(items, i + 1)
    [] item.k = "atom" -> IF InitialIsAsked(item.box) THEN i ELSE 0
    [] item.k = "loose" -> InitialAt(items, i + 1)
    [] item.k = "space" -> IF item.isKept THEN 0 ELSE InitialAt(items, i + 1)
    [] OTHER -> 0
InitialClose(items, i, depth) == LET next == IF items[i].k = "open" THEN depth + 1 ELSE IF items[i].k = "close" THEN depth - 1 ELSE depth IN IF next = 0 THEN i ELSE InitialClose(items, i + 1, next)
\* Whether a box starts with an initial letter.
InitialIsFirst(g, box) ==
  LET Step(acc, kid) ==
        IF acc # "none" \/ LayoutIsVoid(kid) THEN acc
        ELSE IF LayoutIsBlock(kid) THEN IF LayoutIsHollow(g, kid, 0) THEN acc ELSE IF InitialIsFirst(g, kid) THEN "yes" ELSE "no"
        ELSE IF kid.k \in {"inline", "atom"} /\ InitialIsAsked(kid) THEN "yes"
        ELSE IF kid.k = "inline" THEN IF InitialIsFirst(g, kid) THEN "yes" ELSE "no" ELSE "no"
  IN WebFold(Step, "none", box.kids) = "yes"

\* How far over and under the baseline of a style's line its alignment points are, in the block direction: first the one towards the start.
InitialReach(v, own, words) ==
  LET font == LayoutFont(v)
      above == font.ascent + LayoutHeadroom(font)
      isFlipped == own[N("writing-mode")] = N("vertical-lr")
      Of(isStart) ==
        LET isUnder == isStart = isFlipped IN
        CASE words[1] = N("leading") -> IF isUnder THEN font.line - above ELSE above
          [] words[1] = N("hanging") /\ ~isUnder -> BaselineAt(v, font, words[1])
          [] OTHER -> TrimReach(v, [own EXCEPT ![N("text-box-edge")] = words[1] \o <<32>> \o words[2]], isStart)
  IN <<Of(TRUE), Of(FALSE)>>
InitialPlain == <<N("cap"), N("alphabetic")>>
InitialInky == <<N("ideographic-ink"), N("ideographic-ink")>>
\* What a style asks for: how many lines of its block a letter sinks, how high a line is, how far the points of the block's text are from its
\* baseline, and how far the letter's are from each other.
InitialPlan(box, v) ==
  LET tokens == CssNoSpace(CssTokensOf(v[N("initial-letter")]))
      numbers == SelectSeq(tokens, LAMBDA token : token.t = "number")
      size == StrToNum(numbers[1].raw)
      isRaised == \E i \in DOMAIN tokens : tokens[i].t = "ident" /\ tokens[i].v = N("raise")
      sink == IF Len(numbers) = 2 THEN NumToInt(StrToNum(numbers[2].raw)) ELSE IF isRaised THEN 1 ELSE LayoutUnits(size) \div 64
      words == WebTokens(v[N("initial-letter-align")])
      reach == InitialReach(box.v, box.v, IF N("ideographic") \in Range(words) THEN InitialInky ELSE IF N("hanging") \in Range(words) THEN <<N("hanging"), N("alphabetic")>> ELSE IF N("leading") \in Range(words) THEN <<N("leading"), N("leading")>> ELSE InitialPlain)
      line == LayoutFont(box.v).line
  IN [sink |-> sink, line |-> line, reach |-> reach, isBordered |-> N("border-box") \in Range(words), isShort |-> NumLess(size, NumFromInt(sink)),
      tall |-> LayoutMax(LayoutUnits(NumMul(LayoutNum(line), NumSub(size, OneNum))) + reach[1] + reach[2], 0)]
\* How far a glyph's outline goes over and under the baseline, and how far it is from both ends of its advance.
InitialOutline(font, isAhem, code) ==
  LET face == FontFaceFor(font.faces, code)
      own == face.font
      outlines == FontOutlines(own)
      glyph == FontGlyph(own, code)
      at == FontOutlineAt(own, outlines, glyph)
      Of(units) == LayoutUnits(NumDiv(NumMul(NumMul(LayoutNum(font.size), face.scale), NumFromInt(units)), NumFromInt(own.units)))
      Edge(i) == FontSigned(own.bytes, at + 2 * i)
      under == font.ascent + font.descent - font.rise
  IN CASE code \in FontHidden \cup {32, 160} -> <<0, 0, 0, 0>>
       [] own = Absent -> IF (isAhem \/ face.isAhem) /\ code = 201 THEN <<font.rise, 0, 0, 0>> ELSE IF (isAhem \/ face.isAhem) /\ code = 112 THEN <<0, under, 0, 0>> ELSE <<font.rise, under, 0, 0>>
       [] outlines.kind \notin {"long", "short"} -> <<font.rise, under, 0, 0>>
       [] FontOutlineAt(own, outlines, glyph + 1) = at -> <<0, 0, 0, 0>>
       [] OTHER -> <<Of(Edge(4)), 0 - Of(Edge(2)), Of(Edge(1)), Of(FontWidth(own, glyph) - Edge(3))>>
InitialUnits(kids) == ConcatMap(kids, LAMBDA kid : IF kid.k = "text" THEN WebFrom(kid.units, kid.start) ELSE IF kid.k = "inline" THEN InitialUnits(kid.kids) ELSE <<>>)
\* A box whose text has another size than its style tells.
InitialSized(kid, from, to) ==
  LET size == CssPixelsOf(kid.v[N("font-size")])
      v == (N("font-size") :> CssNumberText(IF size = from \/ NumIsZero(from) THEN to ELSE NumDiv(NumMul(size, to), from)) \o N("px")) @@ (N("line-height") :> N("normal")) @@ kid.v
  IN IF kid.k = "inline" THEN [kid EXCEPT !.v = v, !.kids = [i \in DOMAIN kid.kids |-> InitialSized(kid.kids[i], from, to)] \o <<>>] ELSE IF kid.k = "text" THEN [kid EXCEPT !.v = v] ELSE kid
\* An inline box as an initial letter, with its margin box at the origin and how far down that the points are that align it.
InitialInline(g, box, kid, plan, w, h) ==
  LET v == kid.v
      edges == LayoutEdges(v, w)
      isFlipped == box.v[N("writing-mode")] = N("vertical-lr")
      extra == <<LayoutInset(edges, 2) + LayoutInset(edges, 4), LayoutInset(edges, 1) + LayoutInset(edges, 3)>>
      units == InitialUnits(kid.kids)
      codes == WebCodePoints(units)
      IsOf(code, name) == RxInRanges(RegExpPropertyRanges[RxLookup(RegExpScripts, name)[2]], code)
      words == IF \E i \in DOMAIN codes : codes[i] > 4351 /\ \E name \in {N("Han"), N("Hangul"), N("Hiragana"), N("Katakana"), N("Yi")} : IsOf(codes[i], name) THEN InitialInky ELSE InitialPlain
      probe == InitialReach([v EXCEPT ![N("font-size")] = N("1000px")], box.v, words)
      goal == LayoutMax(plan.tall - (IF plan.isBordered THEN extra[2] ELSE 0), 0)
      sized == InitialSized([kid EXCEPT !.k = "inline"], CssPixelsOf(v[N("font-size")]), NumDiv(NumMul(LayoutNum(goal), NumFromInt(1000)), LayoutNum(probe[1] + probe[2])))
      reach == InitialReach(sized.v, box.v, words)
      font == LayoutFont(sized.v)
      outlines == [i \in DOMAIN codes |-> InitialOutline(font, FontHasAhem(v[N("font-family")]), codes[i])] \o <<>>
      \* How far the alphabetic baseline is under the line's.
      low == InitialReach(sized.v, box.v, InitialPlain)[IF isFlipped THEN 1 ELSE 2]
      ink == <<WebFold(LAMBDA acc, one : LayoutMax(acc, one[1]), 0, outlines) - low, WebFold(LAMBDA acc, one : LayoutMax(acc, one[2]), 0, outlines) + low>>
      \* Without an edge above it, the content starts at its alignment point, also where a glyph goes past that.
      above == IF LayoutInset(edges, 1) = 0 THEN reach[1] ELSE LayoutMax(reach[1], ink[IF isFlipped THEN 2 ELSE 1])
      natural == above + LayoutMax(reach[2], ink[IF isFlipped THEN 1 ELSE 2])
      tall == LayoutClamp(v, LayoutOr(LayoutSize(v, N("height"), h, extra[2]), natural), N("height"), h, extra[2])
      inner == [k |-> "block", node |-> Null, kids |-> sized.kids, flow |-> "flow", display |-> N("anonymous"), isInitial |-> TRUE,
                v |-> (N("text-indent") :> N("0px")) @@ LayoutBare @@ sized.v]
      span == LayoutLineSpan(g, inner)[2]
      sides == IF codes = <<>> THEN <<0, 0>> ELSE <<outlines[1][3], outlines[Len(codes)][4]>>
      asked == LayoutSize(v, N("width"), w, extra[1])
      wide == LayoutClamp(v, IF asked = Absent THEN LayoutMax(span - sides[1] - sides[2], 0) ELSE asked, N("width"), w, extra[1])
      lines == LayoutLines(g, inner, 0, 0, IF asked = Absent THEN span ELSE wide, Absent, <<>>)
      packed == LayoutPacked([kid EXCEPT !.k = "atom"] @@ [display |-> N("inline-block")])
      drop == IF packed = Absent \/ tall = natural THEN 0 ELSE CASE packed.way = "middle" -> (tall - natural) \div 2 [] packed.way = "high" -> tall - natural [] OTHER -> 0
      margin == [i \in 1..4 |-> LayoutOr(edges.margin[i], 0)]
      isBare == asked = Absent /\ extra = <<0, 0>>
      \* What the glyph leaves free before it counts as a margin, where nothing shows the box.
      kern == IF ~isBare THEN <<0, 0>> ELSE IF BidiIsRight(box.v) THEN <<0, sides[2]>> ELSE <<sides[1], 0>>
      left == kern[1] + margin[4]
      base == margin[1] + LayoutInset(edges, 1) + drop + above
      own == [LayoutBorderBox(kid.node, left, margin[1], wide + extra[1], tall + extra[2]) EXCEPT !.edges = edges] @@ (IF N("color") \in DOMAIN v THEN [worn |-> LayoutWorn(v)] ELSE <<>>)
      dx == left + LayoutInset(edges, 4) - (IF asked = Absent THEN sides[1] ELSE 0)
  IN [frags |-> <<own>> \o LayoutShift(lines.frags, dx, base - lines.first), pending |-> LayoutShiftWaiting(lines.pending, dx, base - lines.first),
      w |-> left + extra[1] + wide + margin[2] + kern[2], h |-> margin[1] + extra[2] + tall + margin[3],
      points |-> IF plan.isBordered THEN <<margin[1], margin[1] + extra[2] + tall>> ELSE <<base - reach[1], base + reach[2]>>]
\* An atomic inline as one, which is as high as the lines ask for where its own height is automatic.
InitialAtom(g, kid, plan, w, h) ==
  LET edges == LayoutEdges(kid.v, w)
      extra == LayoutInset(edges, 1) + LayoutInset(edges, 3)
      isOpen == LayoutSize(kid.v, N("height"), h, extra) = Absent
      tall == IF kid.v[N("box-sizing")] = N("border-box") THEN plan.tall ELSE LayoutMax(plan.tall - extra, 0)
      alone == LayoutAlone(g, IF isOpen THEN [kid EXCEPT !.v[N("height")] = CssNumberText(LayoutNum(tall)) \o N("px")] ELSE kid, w, h)
      isWhole == isOpen \/ plan.isBordered
  IN [frags |-> alone.frags, pending |-> alone.pending, w |-> alone.w, h |-> alone.h,
      points |-> <<LayoutOr(edges.margin[1], 0) + (IF isWhole THEN 0 ELSE LayoutInset(edges, 1)), alone.h - LayoutOr(edges.margin[3], 0) - (IF isWhole THEN 0 ELSE LayoutInset(edges, 3))>>]
\* The items of a block with its initial letter as one of them. Text stays beside all lines that it sinks, also where it's smaller than that.
InitialSeated(g, box, items, w, h) ==
  LET at == IF "isLater" \in DOMAIN box \/ "isInitial" \in DOMAIN box THEN 0 ELSE InitialAt(items, 1)
      item == items[at]
      isAtom == item.k = "atom"
      end == IF isAtom THEN at ELSE InitialClose(items, at + 1, 1)
      solid == SelectSeq(SubSeq(items, at, end), LAMBDA one : ~LayoutIsMark(one))
      v == item.box.v
      plan == InitialPlan(box, v)
      laid == IF isAtom THEN InitialAtom(g, item.box, plan, w, h) ELSE InitialInline(StripFree(g), box, item.box, plan, w, h)
      font == LayoutFont(box.v)
      above == font.ascent + LayoutHeadroom(font)
      plain == IF v[N("writing-mode")] = N("vertical-lr") THEN font.line - above ELSE above
      top == IF plan.isShort THEN 0 - plan.reach[1] - laid.points[1] ELSE plan.reach[2] + (plan.sink - 1) * plan.line - laid.points[2]
      by == IF isAtom THEN <<0, 0>> ELSE LayoutNudge(v, w, h)
      frags == LayoutShift(laid.frags, by[1], top + by[2])
      made == [k |-> "atom", box |-> [k |-> "atom", node |-> item.box.node, v |-> LayoutBare @@ v, kids |-> <<>>, flow |-> "flow", display |-> N("inline-block")], w |-> laid.w, isStart |-> FALSE,
               isEnd |-> IF isAtom THEN item.isEnd ELSE IF solid = <<>> THEN FALSE ELSE solid[Len(solid)].isEnd, laid |-> [frags |-> frags, pending |-> LayoutShiftWaiting(laid.pending, by[1], top + by[2]), w |-> laid.w, h |-> 0, base |-> 0],
               initial |-> [plain |-> plain, limit |-> plain - plan.reach[1], point |-> top + laid.points[1], top |-> top, h |-> IF plan.isShort THEN LayoutMax(laid.h, plan.sink * plan.line - plain - top) ELSE laid.h, w |-> laid.w]]
      rest == SubSeq(items, end + 1, Len(items))
      next == {i \in DOMAIN rest : ~LayoutIsMark(rest[i]) /\ \A k \in 1..(i - 1) : LayoutIsMark(rest[k])}
      \* The space after a letter that sinks collapses (§7.8.1).
      Left(i) == IF i \notin next \/ plan.sink = 1 THEN rest[i] ELSE IF rest[i].k = "space" /\ ~rest[i].isKept THEN [rest[i] EXCEPT !.to = rest[i].from, !.w = 0] ELSE rest[i]
  IN IF at = 0 THEN items ELSE SubSeq(items, 1, at - 1) \o <<made>> \o [i \in DOMAIN rest |-> Left(i)] \o <<>>
\* How far a line goes down for its initial letter, whose margin box stays in the block. A raised one is where it would be if it were dropped.
InitialPush(initial, low) == LayoutMax(0, LayoutMax(initial.limit - low - initial.point, 0 - low - initial.top))
InitialOf(line) == SelectSeq(line, LAMBDA item : "initial" \in DOMAIN item)
\* How far under the top of a line its initial letter goes.
InitialDeep(line) == LET found == InitialOf(line) IN IF found = <<>> THEN 0 ELSE LET one == found[1].initial IN one.plain + InitialPush(one, one.plain) + one.top + one.h
\* A line that is done, moved down for its initial letter, which joins the floats. A first line whose start is trimmed stays (§6).
InitialPlaced(box, was, done) ==
  LET found == InitialOf(was.line)
      one == found[1].initial
      mine == found[1].laid.frags[1]
      from == Len(was.frags)
      spot == SelectSeq(SubSeq(done.frags, from + 1, Len(done.frags)), LAMBDA frag : frag.node = mine.node /\ frag.k = mine.k)[1]
      isTrimmed == IF "trims" \in DOMAIN box THEN box.trims.start ELSE FALSE
      by == IF isTrimmed THEN 0 ELSE InitialPush(one, done.last - was.bottom)
      float == [side |-> IF BidiIsRight(box.v) THEN "right" ELSE "left", x |-> spot.x - mine.x, y |-> done.last + by + one.top, w |-> one.w, h |-> one.h, contour |-> Absent, isInitial |-> TRUE]
      count == Len(was.pending)
  IN IF found = <<>> THEN done ELSE
     [done EXCEPT !.frags = SubSeq(@, 1, from) \o LayoutShift(SubSeq(@, from + 1, Len(@)), 0, by), !.pending = SubSeq(@, 1, count) \o LayoutShiftWaiting(SubSeq(@, count + 1, Len(@)), 0, by),
                  !.floats = Append(@, float), !.bottom = @ + by, !.first = IF was.first = Absent THEN @ + by ELSE @, !.last = @ + by]
InitialFinish(g, box, acc, x, w, isLast) == LET done == LayoutFinish(g, box, acc, x, w, isLast) IN IF g.hasInitials THEN InitialPlaced(box, acc, done) ELSE done
\* How high a line is in its column, with the initial letter in it.
InitialTall(g, was, done) ==
  LET last == done.floats[Len(done.floats)] IN
  IF ~g.hasInitials \/ Len(done.floats) = Len(was.floats) THEN done.bottom - was.bottom ELSE LayoutMax(done.bottom, last.y + last.h) - was.bottom

InitialOthers(floats) == SelectSeq(floats, LAMBDA one : "isInitial" \notin DOMAIN one)
\* Where a block goes that clears the initial letter of one before it: one that starts with its own, and one with a formatting context (§7.9.2).
InitialCleared(g, floats, kid, y) ==
  LET initials == SelectSeq(floats, LAMBDA one : "isInitial" \in DOMAIN one) IN
  IF initials = <<>> THEN y ELSE IF LayoutIsOpenBox(g, kid) /\ ~InitialIsFirst(g, kid) THEN y ELSE WebFold(LAMBDA acc, one : LayoutMax(acc, one.y + one.h), y, initials)
\* Where a float goes, which doesn't clear initial letters, but on their side stays under those of earlier lines (§7.9.3).
InitialAside(floats, kid, y) ==
  LET others == InitialOthers(floats)
      top == LayoutCleared(others, kid.v[N("clear")], WebFold(LAMBDA low, one : LayoutMax(low, one.y), y, others))
  IN WebFold(LAMBDA acc, one : IF "isInitial" \in DOMAIN one /\ one.side = LayoutSideOf(kid) THEN LayoutMax(acc, one.y + one.h) ELSE acc, top, floats)
