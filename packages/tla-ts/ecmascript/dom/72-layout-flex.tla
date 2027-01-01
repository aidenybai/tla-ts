\* Flexible boxes (CSS Flexbox 1 §9). Sizes are pairs of width and height, whose main one is at the axis m and cross one at 3 - m.
LayoutWord(v, name) == LET words == WebSplit(v[name], 1, 1, <<>>) IN IF Len(words) > 1 /\ words[1] \in {N("safe"), N("unsafe"), N("first"), N("last")} THEN words[2] ELSE words[1]
LayoutIsSafe(v, name) == FetchStarts(v[name], N("safe "))
LayoutGap(v, name, base) == LayoutOr(LayoutLength(name, v[name], LayoutOr(base, 0)), 0)
FlexNumber(text) == StrToNum(text)
\* The kids that are items, with each run of text in an anonymous block (§4). Those that are positioned come apart.
FlexKids(box) ==
  LET Close(run) == IF \A i \in DOMAIN run : LayoutIsAllSpace(run[i]) THEN <<>> ELSE <<[k |-> "block", node |-> Null, v |-> LayoutBare @@ box.v, kids |-> run, flow |-> "flow", display |-> N("anonymous")]>>
      done == WebFold(LAMBDA acc, kid : IF kid.k \in {"text", "break"} \/ LayoutIsDress(kid) THEN [acc EXCEPT !.run = Append(@, kid)] ELSE [out |-> acc.out \o Close(acc.run) \o <<kid>>, run |-> <<>>], [out |-> <<>>, run |-> <<>>], box.kids)
      all == done.out \o Close(done.run)
      Order(kid) == IF kid.node = Null \/ kid.k # "block" THEN 0 ELSE LayoutWhole(kid.v[N("order")])
      Insert(acc, kid) == LET k == Cardinality({i \in DOMAIN acc : Order(acc[i]) <= Order(kid)}) IN SubSeq(acc, 1, k) \o <<kid>> \o SubSeq(acc, k + 1, Len(acc))
      \* An item doesn't float.
      IsApart(kid) == kid.k = "block" /\ (IF kid.k = "block" THEN kid.flow = "positioned" ELSE FALSE)
  IN [items |-> WebFold(Insert, <<>>, SelectSeq(all, LAMBDA kid : ~IsApart(kid))), loose |-> SelectSeq(all, IsApart)]
FlexExtra(edges) == <<LayoutInset(edges, 2) + LayoutInset(edges, 4), LayoutInset(edges, 1) + LayoutInset(edges, 3)>>
FlexSideNames == <<N("width"), N("height")>>
\* The margins at the start and end of an axis.
FlexMargins(edges, m) == IF m = 1 THEN <<edges.margin[4], edges.margin[2]>> ELSE <<edges.margin[1], edges.margin[3]>>
FlexAuto(margins) == Cardinality({i \in 1..2 : margins[i] = Absent})
FlexSpace(margins) == LayoutOr(margins[1], 0) + LayoutOr(margins[2], 0)
\* A size property's content size on an axis, which is Absent for a word and for a percentage of an unknown size.
FlexFree(edges, room) == IF room[1] = Absent THEN Absent ELSE LayoutMax(room[1] - FlexExtra(edges)[1] - FlexSpace(FlexMargins(edges, 1)), 0)
FlexAsked(g, item, edges, axis, room) == IF item.node = Null THEN Absent ELSE IF axis = 1 THEN LayoutWide(g, item, N("width"), room[1], FlexExtra(edges)[1], FlexFree(edges, room)) ELSE LayoutSize(item.v, FlexSideNames[axis], room[axis], FlexExtra(edges)[axis])
FlexClamp(g, item, edges, axis, room, size) == IF item.node = Null THEN LayoutMax(size, 0) ELSE IF axis = 1 THEN LayoutClampWide(g, item, size, room[1], FlexExtra(edges)[1], FlexFree(edges, room)) ELSE LayoutClamp(item.v, size, FlexSideNames[axis], room[axis], FlexExtra(edges)[axis])
FlexCalced(item, edges, axis, room, size) == IF item.node = Null THEN size ELSE LayoutCalced(item.v, FlexSideNames[axis], size, room[axis], FlexExtra(edges)[axis])
\* The same with limits of a height that can be the height of the content.
FlexHasWords(item) == IF item.node = Null THEN FALSE ELSE item.v[N("min-height")] \in LayoutContentWords \/ item.v[N("max-height")] \in LayoutContentWords
FlexHeld(g, item, edges, axis, room, size, natural) ==
  IF axis = 2 /\ FlexHasWords(item) THEN LayoutClampTall(item.v, size, natural, room[2], FlexExtra(edges)[2]) ELSE IF axis = 1 /\ item.node # Null THEN LayoutBoundWide(g, item, size, room[1], FlexExtra(edges)[1], FlexFree(edges, room)) ELSE FlexClamp(g, item, edges, axis, room, size)
\* The height of an item's content at a width.
FlexTall(g, item, edges, w, room) ==
  IF item.display = N("embedded") THEN LayoutEmbeddedSize(g, item, edges, room[1], room[2]).h
  ELSE LET placed == LayoutPlace(g, [item EXCEPT !.flow = "item"], 0, 0, w, Absent, <<>>, LayoutOr(room[1], 0)) IN placed.bottom - FlexExtra(edges)[2]
FlexAlign(box, item) == LET own == IF item.node = Null THEN N("auto") ELSE LayoutWord(item.v, N("align-self")) IN IF own = N("auto") THEN LayoutWord(box.v, N("align-items")) ELSE IF own = N("anchor-center") THEN N("center") ELSE own
\* Which baseline an item aligns by, if any.
FlexGroup(box, item) ==
  LET own == IF item.node = Null THEN N("auto") ELSE item.v[N("align-self")]
      words == WebSplit(IF own = N("auto") THEN box.v[N("align-items")] ELSE own, 1, 1, <<>>)
  IN IF words[Len(words)] # N("baseline") THEN "none" ELSE IF words[1] = N("last") THEN "last" ELSE "first"
\* The main axis' alignment word, with left and right as the ends that they are there (CSS Align 3 §4.1).
FlexMain(v, isRow) ==
  LET word == LayoutWord(v, N("justify-content"))
      mode == v[N("writing-mode")]
      isTurned == IF isRow THEN v[N("direction")] = N("rtl") ELSE mode \in {N("vertical-rl"), N("sideways-rl")}
  IN IF word \notin {N("left"), N("right")} THEN word ELSE IF ~isRow /\ ~ModeIsTall(mode) THEN N("start") ELSE IF (word = N("right")) # isTurned THEN N("end") ELSE N("start")
\* The first or last baseline of a container of items, from those in its first or last line, as [group, first, last, bottom].
FlexBaseline(items, own) ==
  LET other == IF own = "first" THEN "last" ELSE "first"
      In(group) == SelectSeq(items, LAMBDA item : item.group = group)
      based == SelectSeq(items, LAMBDA item : item[own] # Absent)
      End(list) == list[IF own = "first" THEN 1 ELSE Len(list)]
      Of(item, name) == LayoutOr(item[name], item.bottom)
  IN IF items = <<>> THEN Absent ELSE IF In(own) # <<>> THEN Of(In(own)[1], own) ELSE IF In(other) # <<>> THEN Of(In(other)[1], other) ELSE IF based # <<>> THEN Of(End(based), own) ELSE End(items).bottom
FlexIsSafe(box, item) == LET own == IF item.node = Null THEN N("auto") ELSE item.v[N("align-self")] IN FetchStarts(IF own = N("auto") THEN box.v[N("align-items")] ELSE own, N("safe "))
FlexIsStretched(box, item, edges, cross, room) ==
  /\ FlexAlign(box, item) \in {N("normal"), N("stretch")} /\ FlexAuto(FlexMargins(edges, cross)) = 0
  /\ (item.node = Null \/ (IF item.node = Null THEN TRUE ELSE item.v[FlexSideNames[cross]] = N("auto")))
\* An item's width when it's the cross size: what's asked, the whole line when it stretches, or what fits its content.
FlexWide(g, box, item, edges, room) ==
  LET asked == FlexAsked(g, item, edges, 1, room)
      free == LayoutMax(LayoutOr(room[1], LayoutLimit) - FlexExtra(edges)[1] - FlexSpace(FlexMargins(edges, 1)), 0)
      span == LayoutSpan(g, item)
      isFilled == FlexIsStretched(box, item, edges, 1, room) /\ room[1] # Absent /\ box.v[N("flex-wrap")] = N("nowrap")
      size == IF item.display = N("embedded") /\ ~isFilled THEN LayoutEmbeddedSize(g, item, edges, room[1], room[2]).w ELSE IF asked # Absent /\ ~isFilled THEN asked
              ELSE FlexCalced(item, edges, 1, room, IF isFilled THEN free ELSE LayoutMin(LayoutMax(span[1], free), span[2]))
  IN FlexClamp(g, item, edges, 1, room, size)
\* The width of an item of a column whose height is known, which its ratio can give it.
FlexAcross(g, box, item, main, room) ==
  LET isScaled == IF item.box.node = Null THEN FALSE ELSE (item.box.display = N("embedded") \/ AspectOf(item.box) # Absent \/ room[2] # Absent) /\ AspectIsLoose(item.box, N("width"))
  IN FlexWide(g, box, IF isScaled THEN AspectWith(item.box, N("height"), main, FlexExtra(item.edges)[2]) ELSE item.box, item.edges, room)
\* The cross sizes of an item that stretch, and the item with those that its line gives them (csswg issue 11784).
FlexReaching(item, c) == IF item.node = Null THEN {} ELSE {name \in {FlexSideNames[c], N("min-") \o FlexSideNames[c], N("max-") \o FlexSideNames[c]} : item.v[name] = N("stretch")}
FlexLined(item, names, edges, c, tall) ==
  LET free == LayoutMax(tall - FlexExtra(edges)[c] - FlexSpace(FlexMargins(edges, c)), 0) IN [item EXCEPT !.v = [name \in names |-> GridSizeText(item, edges, c, free)] @@ @]
\* An item with the height that it stretches to, where that's known before its width (§9.8).
FlexTold(box, item, edges, room) ==
  IF item.node = Null \/ item.display = N("embedded") \/ room[2] = Absent \/ box.v[N("flex-wrap")] # N("nowrap") THEN item
  ELSE IF AspectOf(item) # Absent \/ ~FlexIsStretched(box, item, edges, 2, room) THEN item
  ELSE LET free == LayoutMax(room[2] - FlexExtra(edges)[2] - FlexSpace(FlexMargins(edges, 2)), 0) IN [item EXCEPT !.v = (N("height") :> GridSizeText(item, edges, 2, free)) @@ LayoutUncalced(item.v, {N("height")}) @@ @]
\* Step 3: the flex base size and the hypothetical main size.
FlexItem(g, box, item, m, room) ==
  LET edges == LayoutEdges(item.v, LayoutOr(room[1], 0))
      bare == IF item.node = Null THEN [margin |-> <<0, 0, 0, 0>>, border |-> <<0, 0, 0, 0>>, padding |-> <<0, 0, 0, 0>>] ELSE edges
      extra == FlexExtra(bare)
      basis == IF item.node = Null THEN N("auto") ELSE item.v[N("flex-basis")]
      told == IF m = 1 THEN FlexTold(box, item, bare, room) ELSE item
      asked == FlexAsked(g, told, bare, m, room)
      \* The lines of a box that crosses a column run along it.
      lined == LET inner == ModeInner(item) IN LayoutSpan(ModeInto(g, item), inner)
      given == IF basis \in {N("auto"), N("content")} THEN Absent ELSE IF m = 2 /\ ModeIsCrossed(item) /\ basis \in {N("min-content"), N("max-content")} THEN lined[IF basis = N("min-content") THEN 1 ELSE 2] ELSE IF m = 1 THEN LayoutWide(g, told, N("flex-basis"), room[1], extra[1], FlexFree(bare, room))
               ELSE IF basis = N("stretch") /\ room[2] # Absent THEN LayoutCalced(item.v, N("flex-basis"), LayoutMax(room[2] - extra[2] - FlexSpace(FlexMargins(bare, 2)), 0), room[2], extra[2])
               ELSE IF FetchStarts(basis, N("stretch(")) THEN LayoutStretched(item.v, N("flex-basis"), room[2], extra[2], 1) ELSE LayoutSize(item.v, N("flex-basis"), room[m], extra[m])
      span == LayoutSpan(g, told)
      isPlaced == item.display = N("embedded")
      Shown(kid) == LET size == LayoutEmbeddedSize(g, kid, bare, room[1], room[2]) IN IF m = 1 THEN size.w ELSE size.h
      freed == AspectFreed(item, m)
      hasRatio == ~isPlaced /\ AspectOf(item) # Absent
      wide == FlexWide(g, box, IF hasRatio /\ m = 2 THEN freed ELSE item, bare, room)
      \* What a definite cross size gives the main axis.
      isKnown == hasRatio /\ (m = 1 \/ FlexAsked(g, freed, bare, 1, room) # Absent \/ (room[1] # Absent /\ box.v[N("flex-wrap")] = N("nowrap") /\ FlexIsStretched(box, item, bare, 1, room)))
      crossed == IF ~isKnown THEN Absent ELSE IF m = 2 THEN AspectDown(item.v, AspectOf(item), wide, extra[1], extra[2])
                 ELSE LET size == AspectCrossed(item, N("height"), 1, room, extra) IN IF size = Absent THEN Absent ELSE AspectWithin(item, size, 1, room, extra)
      isLoose == IF item.node = Null THEN TRUE ELSE item.v[FlexSideNames[m]] = N("auto")
      \* A table is as large as its content at least, and its minimum size isn't part of that.
      isTable == LayoutIsTable(item)
      sized == IF isTable /\ m = 2 /\ item.node # Null THEN [item EXCEPT !.v = (N("min-height") :> N("0px")) @@ @] ELSE item
      \* The size of the content doesn't depend on the main size that the item asks for, but the ratio can give it.
      natural == IF crossed # Absent THEN crossed ELSE IF isPlaced THEN Shown(freed) ELSE IF hasRatio /\ m = 2 THEN AspectDown(item.v, AspectOf(item), wide, extra[1], extra[2])
                 ELSE IF m = 1 THEN LET most == IF hasRatio THEN AspectWithin(item, span[2], 1, room, extra) ELSE span[2] IN IF basis = N("auto") THEN FlexCalced(item, bare, 1, room, most) ELSE most ELSE FlexTall(g, sized, bare, wide, room)
      \* A height that a table asks for doesn't have its captions in it.
      isTitled == m = 2 /\ TableIsTitled(item)
      Titled(size) ==
        IF ~isTitled THEN size
        ELSE LET empty == [sized EXCEPT !.flow = "item", !.v = (N("height") :> N("0px")) @@ LayoutUncalced(item.v, {N("height")}) @@ @] IN LayoutPlace(g, empty, 0, 0, wide, size, <<>>, LayoutOr(room[1], 0)).bottom - extra[2]
      seen == IF isTitled /\ (given # Absent \/ asked # Absent) THEN [item EXCEPT !.v = (N("height") :> N("auto")) @@ LayoutUncalced(item.v, {N("height")}) @@ @] ELSE item
      \* A main size that comes from the ratio isn't one that the item asks for.
      base == LET size == IF basis = N("auto") /\ asked # Absent /\ ~(isLoose /\ crossed # Absent) THEN Titled(asked) ELSE natural IN
              IF given # Absent THEN Titled(given) ELSE IF item.node = Null THEN size ELSE LayoutCalced(item.v, N("flex-basis"), size, room[m], extra[m])
      \* The automatic minimum size (§4.5).
      isAuto == item.node = Null \/ (IF item.node = Null THEN TRUE ELSE item.v[N("min-") \o FlexSideNames[m]] = N("auto") /\ ~LayoutScrollsOn(IF isPlaced THEN g.cx.known[LayoutTarget(item.node)].values ELSE item.v, m))
      most == IF item.node = Null THEN Absent ELSE IF m = 1 THEN LayoutWide(g, item, N("max-width"), room[1], extra[1], FlexFree(bare, room)) ELSE LayoutSize(item.v, N("max-height"), room[2], extra[2])
      share == IF ~isPlaced THEN <<>> ELSE IF FieldShrinks(g.s, item.node) THEN LayoutValues(g, item.node)[FlexSideNames[m]] ELSE <<>>
      content == IF isPlaced THEN Shown(freed) ELSE IF ~hasRatio THEN IF m = 1 THEN span[1] ELSE natural
                 ELSE LayoutMax(LayoutOr(crossed, 0), AspectWithin(item, IF m = 1 THEN span[1] ELSE FlexTall(g, AspectBare(item), bare, wide, room), m, room, extra))
      least == IF isTable THEN content ELSE IF ~isAuto THEN 0 ELSE LET low == IF asked = Absent \/ isLoose THEN content ELSE IF FetchFind(share, <<37>>, 1) # 0 THEN LayoutSize((FlexSideNames[m] :> share) @@ item.v, FlexSideNames[m], 0, extra[m]) ELSE LayoutMin(asked, content)
                                            own == IF item.node = Null THEN low ELSE LayoutCalced(item.v, N("min-") \o FlexSideNames[m], low, room[m], extra[m])
                                        IN IF most = Absent THEN own ELSE LayoutMin(own, most)
      Bound(size) == LayoutMax(FlexHeld(g, item, bare, m, room, size, content), least)
  IN [box |-> seen, edges |-> bare, base |-> base, least |-> least, content |-> IF m = 2 /\ FlexHasWords(item) THEN content ELSE 0, hypothetical |-> Bound(base), outer |-> extra[m] + FlexSpace(FlexMargins(bare, m)),
      grow |-> IF item.node = Null THEN PosZero ELSE FlexNumber(item.v[N("flex-grow")]), shrink |-> IF item.node = Null THEN OneNum ELSE FlexNumber(item.v[N("flex-shrink")])]
FlexBound(g, item, m, room, size) == LayoutMax(FlexHeld(g, item.box, item.edges, m, room, size, item.content), item.least)
\* Step 5: the lines, each a list of items.
FlexLines(items, isWrapped, size, gap) ==
  LET Step(acc, item) ==
        LET w == item.hypothetical + item.outer IN
        IF isWrapped /\ acc.line # <<>> /\ size # Absent /\ (IF size = Absent THEN FALSE ELSE acc.w + gap + w > size) THEN [out |-> Append(acc.out, acc.line), line |-> <<item>>, w |-> w]
        ELSE [out |-> acc.out, line |-> Append(acc.line, item), w |-> acc.w + w + (IF acc.line = <<>> THEN 0 ELSE gap)]
      done == WebFold(Step, [out |-> <<>>, line |-> <<>>, w |-> 0], items)
  IN IF done.line = <<>> THEN done.out ELSE Append(done.out, done.line)
\* Resolves the flexible lengths of a line (§9.7) into its items' main sizes.
FlexResolve(g, line, m, room, size, gap) ==
  LET gaps == gap * (Len(line) - 1)
      total == LayoutSum([i \in DOMAIN line |-> line[i].hypothetical + line[i].outer] \o <<>>) + gaps
      isGrowing == total < size
      Factor(item) == IF isGrowing THEN item.grow ELSE item.shrink
      begun == [i \in DOMAIN line |-> [size |-> line[i].hypothetical, isFrozen |-> Factor(line[i]) = PosZero \/ (IF isGrowing THEN line[i].base > line[i].hypothetical ELSE line[i].base < line[i].hypothetical)]] \o <<>>
      Free(state) == size - gaps - LayoutSum([i \in DOMAIN line |-> line[i].outer + (IF state[i].isFrozen THEN state[i].size ELSE line[i].base)] \o <<>>)
  IN FlexLoop(g, line, m, room, begun, isGrowing, Free(begun), size - gaps)
FlexLoop(g, line, m, room, state, isGrowing, initial, whole) ==
  LET open == SelectSeq([i \in DOMAIN line |-> i] \o <<>>, LAMBDA i : ~state[i].isFrozen)
      Factor(i) == IF isGrowing THEN line[i].grow ELSE line[i].shrink
      sum == WebFold(LAMBDA acc, i : NumAdd(acc, Factor(i)), PosZero, open)
      Weight(i) == IF isGrowing THEN Factor(i) ELSE NumMul(Factor(i), LayoutNum(line[i].base))
      weights == WebFold(LAMBDA acc, i : NumAdd(acc, Weight(i)), PosZero, open)
      left == whole - LayoutSum([i \in DOMAIN line |-> line[i].outer + (IF state[i].isFrozen THEN state[i].size ELSE line[i].base)] \o <<>>)
      part == LayoutUnits(NumMul(LayoutNum(initial), sum))
      free == IF NumLess(sum, OneNum) /\ LayoutMax(part, 0 - part) < LayoutMax(left, 0 - left) THEN part ELSE left
      \* Each share is what the running total rounds to, so that the shares add up to the whole.
      Shared == WebFold(LAMBDA acc, i :
                  LET run == NumAdd(acc.run, Weight(i))
                      exact == IF weights = PosZero THEN PosZero ELSE NumDiv(NumMul(NumFromInt(free), run), weights)
                      upto == IF NumIsNaN(exact) THEN 0 ELSE NumToInt(MathFloor(exact))
                  IN [run |-> run, upto |-> upto, out |-> acc.out @@ (i :> upto - acc.upto)], [run |-> PosZero, upto |-> 0, out |-> (0 :> 0)], open).out
      shares == Shared
      Target(i) == line[i].base + shares[i]
      bounds == [i \in Range(open) |-> FlexBound(g, line[i], m, room, Target(i))]
      violation == LayoutSum([k \in DOMAIN open |-> bounds[open[k]] - Target(open[k])] \o <<>>)
      next == [i \in DOMAIN line |-> IF state[i].isFrozen THEN state[i] ELSE [size |-> bounds[i], isFrozen |-> violation = 0 \/ (IF violation > 0 THEN bounds[i] > Target(i) ELSE bounds[i] < Target(i))]] \o <<>>
  IN IF open = <<>> THEN [i \in DOMAIN state |-> state[i].size] \o <<>> ELSE FlexLoop(g, line, m, room, next, isGrowing, initial, whole)
\* The space before the first of some things and between them, by a content distribution word (CSS Align 3 §4).
FlexSpread(word, free, count, isReversed) ==
  LET shared == IF free < 0 \/ count = 0 THEN 0 ELSE free
      start == IF isReversed THEN free ELSE 0
      end == IF isReversed THEN 0 ELSE free
  IN CASE word = N("center") -> <<free \div 2, 0>>
       [] word \in {N("flow-end")} -> <<free, 0>>
       [] word \in {N("end"), N("right")} -> <<end, 0>>
       [] word \in {N("start"), N("left")} -> <<start, 0>>
       [] word = N("space-between") -> <<0, IF count < 2 THEN 0 ELSE shared \div (count - 1)>>
       [] word = N("space-around") -> IF free < 0 THEN <<0, 0>> ELSE <<shared \div (2 * LayoutMax(count, 1)), shared \div LayoutMax(count, 1)>>
       [] word = N("space-evenly") -> IF free < 0 THEN <<0, 0>> ELSE <<shared \div (count + 1), shared \div (count + 1)>>
       [] OTHER -> <<0, 0>>
\* The free space after one of some things, which is what a running total rounds to.
FlexNth(word, free, count, i) ==
  LET shared == LayoutMax(free, 0)
      parts == CASE word = N("space-between") -> count - 1 [] word = N("space-around") -> count [] word = N("space-evenly") -> count + 1 [] OTHER -> 0
  IN IF parts < 1 THEN 0 ELSE (shared * i) \div parts - (shared * (i - 1)) \div parts
\* An item's cross size for its main size.
FlexCross(g, box, item, main, m, room) ==
  IF m = 2 THEN FlexAcross(g, box, item, main, room)
  ELSE LET shown == IF item.box.display = N("embedded") THEN AspectWith(item.box, N("width"), main, FlexExtra(item.edges)[1]) ELSE item.box
           asked == FlexAsked(g, item.box, item.edges, 2, room)
           natural == IF asked = Absent \/ FlexHasWords(item.box) THEN FlexTall(g, shown, item.edges, main, room) ELSE 0
       IN FlexHeld(g, item.box, item.edges, 2, room, IF asked # Absent THEN asked ELSE natural, natural)
\* Step 7: a line's items with their main sizes, hypothetical cross sizes and baselines.
FlexSized(g, box, line, mains, m, room) ==
  LET c == 3 - m
      Each(i) ==
        LET item == line[i]
            across == FlexCross(g, box, item, mains[i], m, room)
            group == IF FlexAuto(FlexMargins(item.edges, c)) # 0 THEN "none" ELSE FlexGroup(box, item.box)
            sizes == IF m = 1 THEN <<mains[i], across>> ELSE <<across, mains[i]>>
            placed == LayoutPlace(g, [item.box EXCEPT !.flow = "item"], 0, 0, sizes[1], sizes[2], <<>>, LayoutOr(room[1], 0))
            deep == across + FlexExtra(item.edges)[c]
            whole == deep + FlexSpace(FlexMargins(item.edges, c))
            lean == IF group = "none" THEN GridUpright ELSE GridLean(box, item.box, c, group, item.edges, placed, deep)
            rise == IF lean.side = "high" THEN whole - lean.reach ELSE lean.reach
        IN item @@ [main |-> mains[i], cross |-> across, group |-> group, side |-> lean.side, rise |-> rise, fall |-> whole - rise]
  IN [i \in DOMAIN line |-> Each(i)] \o <<>>
\* How far the items of a line that share a baseline reach on a side of it.
FlexEdge(line, side, name) == LET own == SelectSeq(line, LAMBDA item : item.side = side) IN IF own = <<>> THEN 0 ELSE WebFold(LAMBDA acc, item : LayoutMax(acc, item[name]), own[1][name], own)
\* Step 8: the cross size of a line.
FlexLineTall(line, c) ==
  LET Outer(item) == item.cross + FlexExtra(item.edges)[c] + FlexSpace(FlexMargins(item.edges, c))
      Shared(side) == FlexEdge(line, side, "rise") + FlexEdge(line, side, "fall")
  IN LayoutMax(WebFold(LAMBDA acc, item : LayoutMax(acc, Outer(item)), 0, line), LayoutMax(Shared("low"), Shared("high")))
\* Lays a flex container's content out in its content box.
LayoutFlex(strips, box, x, y, w, h, floats) ==
  LET g == LayoutTabled(StripFree(strips))
      isPaged == strips.strip # Absent
      v == box.v
      isRow == v[N("flex-direction")] \in {N("row"), N("row-reverse")}
      m == IF isRow THEN 1 ELSE 2
      c == 3 - m
      isRight == v[N("direction")] = N("rtl")
      isBack == v[N("flex-direction")] \in {N("row-reverse"), N("column-reverse")}
      isMainBack == isBack # (isRow /\ isRight)
      isWrapped == v[N("flex-wrap")] # N("nowrap")
      isTurned == ~isRow /\ isRight
      isCrossBack == (v[N("flex-wrap")] = N("wrap-reverse")) # isTurned
      gaps == <<LayoutGap(v, N("column-gap"), w), LayoutGap(v, N("row-gap"), IF "isLoose" \in DOMAIN box THEN Absent ELSE h)>>
      \* The height of a column that comes from its content isn't one that its items' percentages can be of.
      room == <<w, IF ~isRow /\ "isLoose" \in DOMAIN box THEN Absent ELSE h>>
      given == IF isRow THEN w ELSE h
      kids == FlexKids(box)
      items == [i \in DOMAIN kids.items |-> FlexItem(g, box, IF ~isWrapped THEN AspectHeld(box, LayoutSettled(kids.items[i], w, room[2]), room, c) ELSE LayoutSettled(kids.items[i], w, room[2]), m, room) @@ [reaching |-> FlexReaching(kids.items[i], c)]] \o <<>>
      extra == LayoutEdges(v, 0)
      \* What limits the lines of a column that has no height of its own.
      most == IF isRow \/ h # Absent THEN given ELSE LayoutClamp(v, LayoutLimit, N("height"), Absent, FlexExtra(extra)[2])
      lines == FlexLines(items, isWrapped, most, gaps[m])
      Natural(line) == LayoutSum([i \in DOMAIN line |-> line[i].hypothetical + line[i].outer] \o <<>>) + gaps[m] * (Len(line) - 1)
      size == IF given # Absent THEN given ELSE LayoutClamp(v, LayoutCalced(v, N("height"), WebFold(LAMBDA acc, line : LayoutMax(acc, Natural(line)), 0, lines), Absent, FlexExtra(extra)[2]), N("height"), Absent, FlexExtra(extra)[2])
      sized == [i \in DOMAIN lines |-> FlexSized(g, box, lines[i], FlexResolve(g, lines[i], m, room, size, gaps[m]), m, room)] \o <<>>
      crosses == IF ~isWrapped /\ room[c] # Absent THEN <<room[c]>> ELSE [i \in DOMAIN sized |-> IF isWrapped \/ isRow = FALSE THEN FlexLineTall(sized[i], c) ELSE LayoutClamp(v, FlexLineTall(sized[i], c), N("height"), Absent, FlexExtra(extra)[2])] \o <<>>
      used == LayoutSum(crosses) + gaps[c] * LayoutMax(Len(lines) - 1, 0)
      cross == IF room[c] # Absent THEN room[c] ELSE IF isRow THEN LayoutClamp(v, used, N("height"), Absent, FlexExtra(extra)[2]) ELSE used
      content == LayoutWord(v, N("align-content"))
      isStretched == isWrapped /\ content \in {N("normal"), N("stretch")} /\ cross > used
      count == Len(lines)
      Line(i) == crosses[i] + (IF isStretched THEN ((cross - used) * i) \div count - ((cross - used) * (i - 1)) \div count ELSE 0)
      packed == IF ~isWrapped \/ isStretched \/ (used > cross /\ LayoutIsSafe(v, N("align-content"))) THEN N("flow-start") ELSE content
      spread == IF isWrapped /\ ~isStretched THEN FlexSpread(packed, cross - used, count, v[N("flex-wrap")] = N("wrap-reverse")) ELSE <<0, 0>>
      starts == [i \in DOMAIN lines |-> spread[1] + LayoutSum([k \in 1..(i - 1) |-> Line(k) + gaps[c] + FlexNth(packed, cross - used, count, k)] \o <<>>)] \o <<>>
      \* Steps 11 to 16: places a line's items, with how far each moves and grows in a strip.
      Placed(shifts, acc, i) ==
        LET line == sized[i]
            tall == Line(i)
            free == size - LayoutSum([k \in DOMAIN line |-> line[k].main + line[k].outer] \o <<>>) - gaps[m] * (Len(line) - 1)
            autos == LayoutSum([k \in DOMAIN line |-> FlexAuto(FlexMargins(line[k].edges, m))] \o <<>>)
            \* An auto margin's part of the free space, after some others.
            Share(past) == IF autos = 0 \/ free < 0 THEN 0 ELSE (free * (past + 1)) \div autos - (free * past) \div autos
            word == IF (autos # 0 /\ free > 0) \/ (free < 0 /\ LayoutIsSafe(v, N("justify-content"))) THEN N("flow-start") ELSE FlexMain(v, isRow)
            around == FlexSpread(word, free, Len(line), isBack)
            One(state, item) ==
              LET margins == FlexMargins(item.edges, m)
                  ends == FlexMargins(item.edges, c)
                  own == FlexExtra(item.edges)
                  lead == margins[IF isMainBack THEN 2 ELSE 1]
                  before == IF lead # Absent THEN lead ELSE Share(state.autos)
                  after == LayoutOr(margins[IF isMainBack THEN 1 ELSE 2], Share(state.autos + (IF lead = Absent THEN 1 ELSE 0)))
                  beyond == FlexNth(word, free, Len(line), Len(state.marks[i]) + 1)
                  isHigh == (item.side = "high") # (v[N("flex-wrap")] = N("wrap-reverse"))
                  isWhole == FlexIsStretched(box, item.box, item.edges, c, room)
                  isLined == item.reaching # {} /\ tall # room[c]
                  lined == IF isLined THEN FlexLined(item.box, item.reaching, item.edges, c, tall) ELSE item.box
                  deep == IF isWhole THEN FlexClamp(g, lined, item.edges, c, room, FlexCalced(item.box, item.edges, c, room, LayoutMax(tall - own[c] - FlexSpace(ends), 0))) ELSE IF isLined THEN FlexCross(g, box, [item EXCEPT !.box = lined], item.main, m, room) ELSE item.cross
                  spare == tall - deep - own[c] - FlexSpace(ends)
                  align == IF spare < 0 /\ FlexIsSafe(box, item.box) THEN N("flow-start") ELSE FlexAlign(box, item.box)
                  isSwapped == align \in {N("self-start"), N("self-end")} /\ (ModeStartsLow(box, item.box, c) = isTurned)
                  isStart == align \in {N("flow-start"), N("normal"), N("stretch"), N("baseline")}
                  offset == CASE FlexAuto(ends) = 2 -> LayoutMax(spare, 0) \div 2 [] FlexAuto(ends) = 1 -> IF ends[1] = Absent THEN LayoutMax(spare, 0) ELSE 0
                              [] align = N("center") -> spare \div 2 [] item.side # "none" -> IF isHigh THEN spare - FlexEdge(line, item.side, "fall") + item.fall ELSE FlexEdge(line, item.side, "rise") - item.rise
                              [] align = N("flow-end") -> IF isCrossBack THEN 0 ELSE spare [] align \in {N("end"), N("self-end")} -> IF isTurned # isSwapped THEN 0 ELSE spare
                              [] align \in {N("start"), N("self-start")} -> IF isTurned # isSwapped THEN spare ELSE 0 [] isStart /\ isCrossBack -> spare [] OTHER -> 0
                  at == state.at + before
                  mainAt == IF isMainBack THEN size - at - item.main - own[m] ELSE at
                  crossAt == (IF isCrossBack THEN cross - starts[i] - tall ELSE starts[i]) + LayoutOr(ends[1], 0) + offset
                  left == x + (IF isRow THEN mainAt ELSE crossAt)
                  top == y + (IF isRow THEN crossAt ELSE mainAt) + (IF shifts = <<>> THEN 0 ELSE shifts[i][Len(state.marks[i]) + 1].by)
                  \* What the breaks in a strip do to the item.
                  shift == IF shifts = <<>> THEN [by |-> 0, grow |-> 0] ELSE shifts[i][Len(state.marks[i]) + 1]
                  \* What the breaks add to an item's content makes it taller where its own size comes from that, as in Chromium.
                  isBased == item.box.v[N("flex-basis")] # N("auto") /\ LayoutLength(N("flex-basis"), item.box.v[N("flex-basis")], h) # Absent
                  isTight == h = Absent \/ item.box.v[N("flex-shrink")] = N("0")
                  isOpen == FlexAsked(g, item.box, item.edges, 2, room) = Absent \/ item.box.v[N("height")] = N("auto")
                  isAuto == IF item.box.node = Null THEN TRUE ELSE item.box.display # N("embedded")
                              /\ (IF isRow THEN isOpen ELSE (isTight /\ ~isBased /\ (isOpen \/ item.box.v[N("flex-basis")] # N("auto"))) \/ (isOpen /\ (isTight \/ item.box.v[N("min-height")] = N("auto"))))
                  spot == [box |-> item.box, x |-> left, y |-> top, w |-> IF isRow THEN item.main ELSE deep, h |-> IF isRow THEN deep ELSE item.main, extra |-> own[2], isAuto |-> isAuto, room |-> w, isWhole |-> isRow /\ isWhole, above |-> LayoutOr(IF isRow THEN ends[1] ELSE before, 0), spread |-> beyond]
                  \* An item's height isn't definite where neither the container nor the item has one (§9.8).
                  isBare == IF item.box.node = Null THEN TRUE ELSE item.box.display # N("embedded") /\ FlexAsked(g, item.box, item.edges, 2, room) = Absent /\ AspectOf(item.box) = Absent
                  isLoose == IF isRow THEN ~isWhole /\ isBare ELSE h = Absent /\ (IF item.box.node = Null THEN TRUE ELSE IF item.box.v[N("flex-basis")] = N("auto") THEN isBare ELSE LayoutLength(N("flex-basis"), item.box.v[N("flex-basis")], Absent) = Absent)
                  placed == LayoutPlace(IF shifts = <<>> THEN g ELSE strips, (IF isLoose THEN [isLoose |-> TRUE] ELSE <<>>) @@ [item.box EXCEPT !.flow = "item"], left, top, IF isRow THEN item.main ELSE deep, (IF isRow THEN deep ELSE item.main) + shift.grow, <<>>, w)
                  placedAt == LayoutMoved(item.box, placed, w, room[2])
                  mains == IF isMainBack THEN <<after, before>> ELSE <<before, after>>
                  settledAcross == CASE FlexAuto(ends) = 0 -> ends [] ends[1] # Absent -> <<ends[1], LayoutMax(spare, 0)>> [] OTHER -> <<offset, LayoutOr(ends[2], LayoutMax(spare, 0) - offset)>>
                  settled == IF isRow THEN <<settledAcross[1], mains[2], settledAcross[2], mains[1]>> ELSE <<mains[1], settledAcross[2], mains[2], settledAcross[1]>>
                  moved == [placedAt EXCEPT !.frags = LayoutMargined(@, settled)]
                  begun == (IF isRow THEN left ELSE top) - mains[1]
              IN [state EXCEPT !.boxes[i] = Append(@, <<begun, begun + mains[1] + item.main + own[m] + (IF isRow THEN 0 ELSE shift.grow) + mains[2]>>), !.at = at + item.main + own[m] + after + gaps[m] + beyond, !.autos = @ + FlexAuto(margins), !.frags = @ \o moved.frags, !.pending = @ \o moved.pending, !.spots[i] = IF isPaged THEN Append(@, spot) ELSE @, !.marks[i] = Append(@, [group |-> item.group, first |-> placed.first, last |-> placed.last, bottom |-> ModeUnder(box, top, placed.bottom)])]
        IN WebFold(One, [acc EXCEPT !.at = around[1], !.autos = 0], line)
      nones == [i \in DOMAIN sized |-> <<>>] \o <<>>
      Put(shifts) == WebFold(LAMBDA acc, i : Placed(shifts, acc, i), [at |-> 0, autos |-> 0, frags |-> <<>>, pending |-> <<>>, marks |-> nones, spots |-> nones, boxes |-> nones], [i \in DOMAIN sized |-> i] \o <<>>)
      whole == Put(<<>>)
      \* Lines of a row break one after the other, and each line of a column by itself.
      Turned(list, isTurnedBack) == IF isTurnedBack THEN Reverse(list) ELSE list
      paged == IF isRow THEN <<StripPaged(strips, StripChained(Turned([i \in DOMAIN whole.spots |-> [top |-> y + (IF isCrossBack THEN cross - starts[i] - Line(i) ELSE starts[i]), above |-> 0, gap |-> gaps[2] + spread[2], items |-> whole.spots[i]]] \o <<>>, isCrossBack)), y)>>
               ELSE [i \in DOMAIN whole.spots |-> StripPaged(strips, StripChained(Turned([k \in DOMAIN whole.spots[i] |-> [top |-> whole.spots[i][k].y - whole.spots[i][k].above, above |-> whole.spots[i][k].above, gap |-> gaps[2] + whole.spots[i][k].spread, items |-> <<whole.spots[i][k]>>]] \o <<>>, isMainBack)), y)] \o <<>>
      Shifted(i) ==
        LET rows == Turned(paged[IF isRow THEN 1 ELSE i].rows, IF isRow THEN isCrossBack ELSE isMainBack)
        IN [k \in DOMAIN whole.spots[i] |-> IF ~isRow THEN [by |-> rows[k].by, grow |-> rows[k].grow] ELSE [by |-> rows[i].by + rows[i].lifts[k], grow |-> IF whole.spots[i][k].isWhole THEN rows[i].grow ELSE rows[i].grows[k]]] \o <<>>
      done == IF ~isPaged \/ sized = <<>> THEN whole ELSE Put([i \in DOMAIN sized |-> Shifted(i)] \o <<>>)
      Ended(i, by) == IF whole.spots[i] = <<>> THEN y ELSE LET last == whole.spots[i][IF isMainBack THEN 1 ELSE Len(whole.spots[i])] IN last.y + last.h + last.extra + by
      Lowest(By(_)) == WebFold(LAMBDA acc, i : LayoutMax(acc, Ended(i, By(i))), y, GridUpTo(Len(sized)))
      grown == IF ~isPaged \/ h # Absent \/ sized = <<>> THEN 0 ELSE IF isRow THEN paged[1].by ELSE Lowest(LAMBDA i : paged[i].by) - Lowest(LAMBDA i : 0)
      cuts == IF ~isPaged THEN <<>> ELSE ConcatMap(paged, LAMBDA one : one.cuts)
      early == IF ~isPaged THEN Absent ELSE WebFold(LAMBDA acc, one : IF acc = Absent \/ one.early = Absent THEN Absent ELSE LayoutMax(acc, one.early), 0, paged)
      \* The lines and their items as they're seen.
      seen == IF v[N("flex-wrap")] = N("wrap-reverse") THEN Reverse(done.marks) ELSE done.marks
      Marks(line) == IF isBack THEN Reverse(line) ELSE line
      Based(own) ==
        LET line == Marks(seen[IF own = "first" THEN 1 ELSE Len(seen)])
            end == line[IF own = "first" THEN 1 ELSE Len(line)]
        IN IF seen = <<>> THEN Absent ELSE IF isRow THEN FlexBaseline(line, own) ELSE LayoutOr(end[own], end.bottom)
      Wait(kid) ==
        LET main == FlexSpread(FlexMain(v, isRow), 2, 1, isBack)[1]
            align == CASE FlexGroup(box, kid) = "last" -> N("end") [] FlexGroup(box, kid) = "first" -> N("start") [] OTHER -> FlexAlign(box, kid)
            isSwapped == align \in {N("self-start"), N("self-end")} /\ (ModeStartsLow(box, kid, c) = isTurned)
            side == CASE align = N("center") -> 1 [] align \in {N("end"), N("self-end")} -> IF isTurned # isSwapped THEN 0 ELSE 2 [] align \in {N("start"), N("self-start")} -> IF isTurned # isSwapped THEN 2 ELSE 0
                       [] (align = N("flow-end")) # isCrossBack -> 2 [] OTHER -> 0
            Toward(axis) == LET at == IF axis = c THEN side ELSE IF isMainBack THEN 2 - main ELSE main IN
              [way |-> CASE at = 1 -> "middle" [] at = 2 -> "high" [] OTHER -> "low", isRight |-> axis = 1 /\ isRight, isStretched |-> FALSE, isSafe |-> IF axis = c THEN FlexIsSafe(box, kid) ELSE LayoutIsSafe(v, N("justify-content"))]
        IN [box |-> kid, x |-> x, y |-> y, right |-> x + w, isRight |-> FALSE, within |-> Null,
            rect |-> [w |-> w, h |-> IF isRow THEN cross ELSE size, node |-> box.node, aligns |-> <<Toward(1), Toward(2)>>]]
      waits == [i \in DOMAIN kids.loose |-> Wait([kids.loose[i] EXCEPT !.flow = "positioned"])] \o <<>>
      \* The lines and the margin boxes in them as the breaks leave them.
      LineAt(i) ==
        LET low == IF isCrossBack THEN cross - starts[i] - Line(i) ELSE starts[i]
            row == IF isPaged /\ isRow THEN paged[1].rows[IF isCrossBack THEN Len(sized) + 1 - i ELSE i] ELSE [by |-> 0, grow |-> 0]
            begin == IF isRow THEN y ELSE x
        IN [across |-> <<begin + low + row.by, begin + low + Line(i) + row.by + row.grow>>, boxes |-> done.boxes[i]]
      begunAt == IF isRow THEN x ELSE y
      decor == IF ~GapsShow(box) \/ sized = <<>> THEN <<>> ELSE [decor |-> GapsKept(strips.strip, GapsOfFlex(box, m, [i \in DOMAIN sized |-> LineAt(i)] \o <<>>, <<begunAt, begunAt + size + (IF isRow THEN 0 ELSE grown)>>))]
  IN LayoutDone(done.frags \o cuts, done.pending \o waits, floats, y + (IF isRow THEN cross ELSE size) + grown, LayoutNoMargin, Based("first"), Based("last")) @@ (IF isPaged THEN [early |-> IF paged = <<>> THEN Absent ELSE early, asks |-> IF isRow /\ paged # <<>> THEN paged[1].asks ELSE <<{}, {}>>] ELSE <<>>) @@ decor @@ [flexed |-> [i \in DOMAIN sized |-> [k \in DOMAIN sized[i] |-> sized[i][k].box.node] \o <<>>] \o <<>>]
FlexIsWrapping(box) == LayoutIsFlex(box) /\ box.v[N("flex-direction")] \in {N("column"), N("column-reverse")} /\ box.v[N("flex-wrap")] # N("nowrap")
\* The least height of a column that wraps, which is that of its tallest item (§9.9.1).
FlexLeast(g, box, w) ==
  LET Outer(kid) == LET item == FlexItem(g, box, LayoutSettled(kid, w, Absent), 2, <<w, Absent>>) IN item.hypothetical + item.outer
  IN WebFold(LAMBDA acc, kid : LayoutMax(acc, Outer(kid)), 0, FlexKids(box).items)
\* The least and most widths of a flex container's content (§9.9.1).
FlexSpan(g, box) ==
  LET isRow == box.v[N("flex-direction")] \in {N("row"), N("row-reverse")}
      isWrapped == box.v[N("flex-wrap")] # N("nowrap")
      gap == LayoutGap(box.v, N("column-gap"), 0)
      items == FlexKids(box).items
      \* Items that stretch to a known height have it before their width (§9.8).
      Told(item) == LET held == AspectHeld(box, item, <<Absent, g.inward>>, 2) IN FlexTold(box, held, LayoutEdges(held.v, 0), <<Absent, g.inward>>)
      spans == [i \in DOMAIN items |-> LET item == LayoutSettled(items[i], Absent, g.inward) IN LayoutOuterSpan(g, IF ~isRow \/ isWrapped \/ item.node = Null THEN item ELSE Told(item))] \o <<>>
      gaps == gap * LayoutMax(Len(items) - 1, 0)
      Most(k) == WebFold(LAMBDA acc, span : LayoutMax(acc, span[k]), 0, spans)
      Whole(k) == LayoutSum([i \in DOMAIN spans |-> spans[i][k]] \o <<>>) + gaps
      \* Columns that wrap are laid out to add up their widths (§9.9.2).
      edges == LayoutEdges(box.v, 0)
      extra == FlexExtra(edges)[2]
      asked == LayoutSize(box.v, N("height"), Absent, extra)
      limit == LayoutSize(box.v, N("max-height"), Absent, extra)
      tall == IF asked = Absent THEN limit ELSE IF limit = Absent THEN asked ELSE LayoutMin(asked, limit)
      most == LayoutOr(tall, LayoutLimit)
      across ==
        LET below == LayoutGap(box.v, N("row-gap"), tall)
            lines == FlexLines([i \in DOMAIN items |-> FlexItem(g, box, items[i], 2, <<Absent, tall>>)] \o <<>>, TRUE, most, below)
            Natural(line) == LayoutSum([i \in DOMAIN line |-> line[i].hypothetical + line[i].outer] \o <<>>) + below * (Len(line) - 1)
            size == IF asked # Absent THEN tall ELSE LayoutMin(most, WebFold(LAMBDA acc, line : LayoutMax(acc, Natural(line)), 0, lines))
            Wide(line) ==
              FlexLineTall(FlexSized(g, box, line, FlexResolve(g, line, 2, <<Absent, tall>>, size, below), 2, <<Absent, tall>>), 1)
        IN LayoutSum([i \in DOMAIN lines |-> Wide(lines[i])] \o <<>>) + gap * LayoutMax(Len(lines) - 1, 0)
  IN IF ~isRow THEN IF isWrapped THEN <<Most(1), across>> ELSE <<Most(1), Most(2)>> ELSE <<IF isWrapped THEN Most(1) ELSE Whole(1), Whole(2)>>
