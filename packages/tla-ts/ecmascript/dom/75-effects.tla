\* What animations do to computed styles (Web Animations §5.4). The moves of a document are the effects that are in
\* effect, by the [node, pseudo] that they're on and in composite order. A key is a keyframe for one property.
MotionMoveOf(s, anim, isInclusive) ==
  LET slots == O(s, anim).slots
      effect == O(s, slots.effect).slots
      place == MotionPlaceOf(s, anim, isInclusive)
      frames == MotionReachedFrames(s, anim, effect.frames)
      names == UNION {UNION {{one.name : one \in Range(frames[i].values[k].list)} : k \in DOMAIN frames[i].values} : i \in DOMAIN frames}
  IN [anim |-> anim, isOwn |-> slots.owner # Absent, isKeyed |-> slots.class = "animation", easing |-> IF slots.class = "animation" /\ slots.effect = slots.made THEN slots.easing ELSE N("linear"), frames |-> frames, names |-> names, progress |-> place.progress, isBefore |-> place.isBefore, index |-> place.index, composite |-> effect.composite, isBuilt |-> effect.iterationComposite = N("accumulate"), isFirm |-> slots.class = "transition" /\ slots.owner # Absent, moved |-> IF slots.class = "transition" THEN slots.name ELSE <<>>]
MotionIsIn(s, doc, anim) ==
  LET slots == O(s, anim).slots IN
  IF slots.effect = Null \/ slots.replace = "removed" THEN FALSE ELSE LET target == O(s, slots.effect).slots.target IN IF target = Null THEN FALSE ELSE O(s, target).slots.doc = doc /\ MotionIsInEffect(s, anim)
\* A context's moves are Absent, or the state that they come from, without transitions where isSteady, with a list of
\* their own for one target unless only is Absent.
MotionMoves(s) == IF WebState(s).moving = <<>> THEN Absent ELSE [from |-> s, isSteady |-> WebState(s).isSteady, only |-> Absent]
MotionMovesOn(s, target) ==
  LET all == WebSlotOr(s, target.node, "movers", <<>>)
      Is(anim) == O(s, O(s, anim).slots.effect).slots.pseudo = target.pseudo /\ MotionIsIn(s, O(s, target.node).slots.doc, anim)
      list == IF all = <<>> THEN <<>> ELSE MotionSorted(s, SelectSeq(all, Is))
  IN [i \in DOMAIN list |-> MotionMoveOf(s, list[i], FALSE)] \o <<>>
\* The properties that the relevant animations of a target set.
MotionAimed(s, target) ==
  LET Told(anim) ==
        LET effect == O(s, O(s, anim).slots.effect).slots IN
        IF effect.pseudo # target.pseudo \/ ~MotionIsRelevant(s, anim) THEN {}
        ELSE UNION {UNION {{one.name : one \in Range(effect.frames[i].values[k].list)} : k \in DOMAIN effect.frames[i].values} : i \in DOMAIN effect.frames}
  IN UNION {Told(anim) : anim \in Range(WebSlotOr(s, target.node, "movers", <<>>))}
MotionAllOn(cx, target) ==
  LET moves == cx.moves
      isKept == target \in DOMAIN cx.known
      list == IF isKept THEN IF "moves" \in DOMAIN cx.known[target] THEN cx.known[target].moves ELSE MotionMovesOn(moves.from, target) ELSE MotionMovesOn(moves.from, target)
  IN IF moves = Absent THEN <<>> ELSE IF moves.only # Absent /\ (IF moves.only = Absent THEN FALSE ELSE moves.only.target = target) THEN moves.only.list
     ELSE IF moves.isSteady THEN SelectSeq(list, LAMBDA move : ~move.isFirm) ELSE list
MotionListed(s, anim) ==
  LET slots == O(s, anim).slots
      target == IF ~slots.isMoving \/ slots.effect = Null THEN Null ELSE O(s, slots.effect).slots.target
      s1 == IF slots.on = Null THEN s ELSE WebRemember(s, slots.on, [movers |-> SelectSeq(O(s, slots.on).slots.movers, LAMBDA one : one # anim)])
      s2 == IF target = Null THEN s1 ELSE WebRemember(s1, target, [movers |-> Append(WebSlotOr(s1, target, "movers", <<>>), anim)])
  IN IF slots.on = target THEN s ELSE WebRemember(s2, anim, [on |-> target])
MotionNamesOn(cx, target) == UNION {move.names : move \in Range(MotionAllOn(cx, target))}
\* The moves that may set a property: those that have it, or a logical one of its group.
MotionOn(cx, target, name) ==
  LET group == IF WebIsCustomStyle(name) THEN <<>> ELSE WebStyles[name].group
      May(other) == other = name \/ (group # <<>> /\ (IF other \in CssLogicalNames THEN WebStyles[other].group = group ELSE FALSE))
  IN IF PseudoIsBarred(target, name) THEN <<>> ELSE SelectSeq(MotionAllOn(cx, target), LAMBDA move : \E other \in move.names : May(other))
\* An important declaration beats every animation but a transition, which only one of the user agent beats (https://github.com/w3c/csswg-drafts/issues/14697).
\* Only the user agent sets an overlay, whose own transitions are meant to beat it (https://drafts.csswg.org/css-position-4/#overlay).
MotionWinning(name, moves, candidates) ==
  LET rank == Head(candidates).key[1] IN IF moves = <<>> \/ candidates = <<>> THEN moves ELSE IF rank < 4 THEN moves ELSE IF rank = 6 THEN SelectSeq(moves, LAMBDA move : move.isFirm /\ name = N("overlay") /\ move.moved = name) ELSE SelectSeq(moves, LAMBDA move : move.isFirm)
\* A keyframe's declaration as a candidate above the ones of the cascade, for the keywords that roll back.
MotionRival(d) == [d |-> d, match |-> [inline |-> 1], base |-> Absent, tree |-> IF "tree" \in DOMAIN d THEN d.tree ELSE Absent, spaces |-> IF "spaces" \in DOMAIN d THEN d.spaces ELSE <<>>, names |-> <<>>, order |-> 0, key |-> <<9>>, origin |-> 2, layer |-> <<9, 0, 0, <<>>>>]
\* The keys of a move for a property that any of the names set. Within a keyframe a longhand counts before
\* a shorthand, one with fewer longhands before others, and a physical property before a logical one (§5.3.3).
MotionPicked(move, names) ==
  LET Holds(value) == \E one \in Range(value.list) : one.name \in names
      Rank(value) == <<IF WebIsCustomStyle(value.name) THEN 0 ELSE Len(WebStyles[value.name].longhands), IF value.name \in CssLogicalNames THEN 1 ELSE 0>> \o MotionAttribute(value.name)
      Pick(frame) ==
        LET held == SelectSeq(frame.values, Holds)
            best == held[CHOOSE i \in DOMAIN held : \A j \in DOMAIN held : i = j \/ LexLess(Rank(held[i]), Rank(held[j])) \/ (Rank(held[i]) = Rank(held[j]) /\ i > j)]
            own == SelectSeq(best.list, LAMBDA one : one.name \in names)
        IN IF held = <<>> THEN <<>> ELSE <<[offset |-> frame.computed, easing |-> frame.easing, composite |-> IF frame.composite = N("auto") THEN move.composite ELSE frame.composite, d |-> own[Len(own)]]>>
  IN ConcatMap(move.frames, Pick)
MotionComputed(s, cx, target, name, candidates, moves, steady) ==
  LET Names(move) == {other \in move.names : other = name \/ (IF WebStyles[name].group # <<>> /\ other \in CssLogicalNames THEN WebStyles[other].group = WebStyles[name].group /\ CssPhysicalName(s, cx, target, other) = name ELSE FALSE)}
      Of(text) == TweenOf(s, cx, target, name, Absent, text)
      Value(d) == Of(CssValued(s, cx, target, name, CssSettled(s, cx, target, <<MotionRival(d)>> \o candidates)))
      Step(under, move) == LET keys == MotionPicked(move, Names(move)) IN MotionBlend(name, Absent, move, [i \in DOMAIN keys |-> keys[i] @@ [value |-> Value(keys[i].d)]] \o <<>>, under)
  IN TweenShown(s, cx, target, name, Absent, WebFold(Step, Of(steady), MotionWinning(name, moves, candidates)))
\* The value that a move gives a property over the one under it, from its keys, each with a value.
MotionIsOpen(keys) == IF keys = <<>> THEN TRUE ELSE NumLess(PosZero, keys[1].offset) \/ NumLess(keys[Len(keys)].offset, OneNum) \/ \E i \in DOMAIN keys : keys[i].composite # N("replace")
MotionBlend(name, node, move, given, under) ==
  LET Mix(way, a, b) == TweenGo(name, node, way, a, b)
      Edge(offset) == [offset |-> offset, easing |-> move.easing, composite |-> N("replace"), value |-> under]
      keys == (IF ~NumLess(PosZero, given[1].offset) THEN <<>> ELSE <<Edge(PosZero)>>) \o given \o (IF ~NumLess(given[Len(given)].offset, OneNum) THEN <<>> ELSE <<Edge(OneNum)>>)
      starts == {i \in DOMAIN keys : keys[i].offset = keys[1].offset}
      ends == {i \in DOMAIN keys : keys[i].offset = keys[Len(keys)].offset}
      Greatest(set) == CHOOSE i \in set : \A j \in set : j <= i
      before == {i \in DOMAIN keys : ~NumLess(move.progress, keys[i].offset) /\ i \notin ends}
      first == IF before = {} THEN Greatest(starts) ELSE Greatest(before)
      one == keys[first]
      two == keys[first + 1]
      Built(value) == IF ~move.isBuilt THEN value ELSE WebFold(LAMBDA acc, i : Mix(TweenWay(N("accumulate")), keys[Len(keys)].value, acc), value, [i \in 1..NumToInt(move.index) |-> i])
      Value(key) == IF key.composite = N("replace") THEN Built(key.value) ELSE Mix(TweenWay(key.composite), under, Built(key.value))
      distance == NumDiv(NumSub(move.progress, one.offset), NumSub(two.offset, one.offset))
  IN CASE given = <<>> -> under
       [] NumLess(move.progress, PosZero) /\ Cardinality(starts) > 1 -> Value(keys[1])
       [] ~NumLess(move.progress, OneNum) /\ Cardinality(ends) > 1 -> Value(keys[Len(keys)])
       [] OTHER -> Mix(TweenBetween(MotionEase(one.easing, distance, move.isBefore)), Value(one), Value(two))
\* Writes what an animation's effect gives into its target's style attribute (§5.4.5).
Animation_commitStyles(s, this, a) ==
  LET slots == O(s, this).slots
      effect == O(s, slots.effect).slots
      target == [node |-> effect.target, pseudo |-> <<>>]
      hasStyle == IF effect.target = Null THEN FALSE ELSE effect.pseudo = <<>> /\ O(s, effect.target).slots.ns \in {WebHtmlNamespace, WebSvgNamespace, SanitizerMath}
      flushed == MotionFlushed(s, this)
      ready == CssReady(flushed, effect.target)
      order == MotionOrder(ready.s, this)
      under == SelectSeq(MotionAllOn(ready.cx, target), LAMBDA move : move.anim # this /\ LexLess(MotionOrder(ready.s, move.anim), order))
      own == MotionMoveOf(ready.s, this, TRUE)
      cx == [ready.cx EXCEPT !.moves = [from |-> ready.s, isSteady |-> FALSE, only |-> [target |-> target, list |-> under \o (IF own.progress = Absent THEN <<>> ELSE <<own>>)]]]
      names == SortCodeUnits({IF WebIsCustomStyle(name) THEN name ELSE CssPhysicalName(ready.s, cx, target, name) : name \in own.names})
      Sized(text) == IF FetchStarts(text, N("-mix(")) \/ FetchFind(text, N(" -mix("), 1) # 0 THEN CssResolved(ready.s, cx, target, N("transform"), ViewOf(ready.s, effect.target)) ELSE text
      Text(name) == IF WebIsCustomStyle(name) THEN CssCustomText(ready.s, cx, target, name) ELSE Sized(CssComputed(ready.s, cx, target, name))
      Put(acc, name) == LET text == Text(name) IN IF text = Absent THEN acc ELSE WebStylePut(acc, [name |-> name, value |-> text], FALSE)
      inline == CssInlineOf(ready.s, effect.target)
      block == WebFold(Put, inline, names)
  IN IF slots.effect = Null THEN Ok(s, Undefined) ELSE IF effect.target = Null THEN Ok(s, Undefined) ELSE IF ~hasStyle THEN WebThrow(s, "NoModificationAllowedError")
     ELSE IF ~WebIsConnected(ready.s, effect.target) THEN WebThrow(ready.s, "InvalidStateError") ELSE IF ~CssIsShown(ready.s, ready.cx, target) THEN WebThrow(ready.s, "InvalidStateError")
     ELSE Ok(IF names = <<>> \/ WebStyleText(block) = WebStyleText(inline) THEN ready.s ELSE WebPutStyle(ready.s, effect.target, WebStyleText(block), block), Undefined)
