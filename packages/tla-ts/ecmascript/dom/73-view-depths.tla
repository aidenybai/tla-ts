\* 3D rendering contexts (CSS Transforms 2 §4.1): planes that sort by their depth, and backs that are hidden.
ViewIsDeep(got, node) ==
  IF node = Null THEN FALSE ELSE IF LayoutTarget(node) \notin DOMAIN got.cx.known THEN FALSE
  ELSE LET v == LayoutValues(got, node) IN IF v[N("display")] = N("contents") THEN ViewIsDeep(got, LayoutUp(got.s, node)) ELSE LayoutHasDepth(v)
\* The outermost element of the context that a node is a plane in, or the node itself.
ViewDeepest(got, node) == LET up == LayoutUp(got.s, node) IN IF ViewIsDeep(got, up) THEN ViewDeepest(got, up) ELSE node
\* The matrix of a plane in its context, with the perspective of what's around it.
ViewPlane(got, node) ==
  LET up == LayoutUp(got.s, ViewDeepest(got, node))
      turn == LayoutTurnDeep(got, got.frags, node, up)
      boxes == SelectSeq(got.frags, LAMBDA one : one.node = up /\ one.k = "box")
  IN IF up = Null \/ boxes = <<>> THEN turn ELSE LET v == LayoutValues(got, up) IN IF v[N("perspective")] = N("none") THEN turn ELSE MatrixTimes(LayoutDepthAt(v, boxes[1].x, boxes[1].y, boxes[1].w, boxes[1].h), turn)
\* Whether a hidden back that shows hides the first of some nodes, each of which is in the next. A plane of its own shows in front of the
\* hidden back of what it's in (https://drafts.csswg.org/css-transforms-2/#3d-rendering-contexts).
ViewHidesOn(got, ups, IsAway(_)) ==
  LET IsPlane(i) == IF LayoutTarget(ups[i]) \notin DOMAIN got.cx.known THEN FALSE ELSE LET v == LayoutValues(got, ups[i]) IN LayoutIsTurned(v) \/ LayoutWillChange(v, {N("transform")})
      IsApart(i) == \E k \in 1..(i - 1) : IsPlane(k) /\ \A up \in (k + 1)..i : ViewIsDeep(got, ups[up])
  IN \E i \in DOMAIN ups : IsAway(ups[i]) /\ ~IsApart(i)
\* Whether a node can't be seen, since it or what it's in shows a hidden back or has a matrix without an inverse
\* (https://drafts.csswg.org/css-transforms-1/#transform-function-lists).
ViewIsAway(got, node) ==
  LET ups == LayoutUps(got.s, node)
      IsAway(up) ==
        IF LayoutTarget(up) \notin DOMAIN got.cx.known THEN FALSE ELSE IF LayoutValues(got, up)[N("backface-visibility")] # N("hidden") THEN FALSE
        ELSE LET plane == ViewPlane(got, up) IN ~plane.is2D /\ NumLess(MatrixInverse(plane).m[11], PosZero)
      IsFlat(up) == IF LayoutTarget(up) \notin got.turners THEN FALSE ELSE LET own == LayoutTurnDeep(got, got.frags, up, LayoutUp(got.s, up)) IN ~own.is2D /\ ~NumIsFinite(MatrixInverse(own).m[1])
  IN got.turners # {} /\ ((\E i \in DOMAIN ups : IsFlat(ups[i])) \/ ViewHidesOn(got, ups, IsAway))
\* A key that sorts, with the depth of its plane after the part that each context around the node shares. Point tells where on a plane.
ViewDeepened(got, node, key, Point(_)) ==
  LET ups == LayoutUps(got.s, node)
      count == Len(ups)
      deep == IF got.turners = {} THEN {} ELSE {i \in 1..count : ViewIsDeep(got, ups[i])}
      Next(state, step) ==
        LET i == count + 1 - step
            plane == ups[CHOOSE j \in 1..i : (j + 1)..i \subseteq deep /\ \A k \in 1..i : (k + 1)..i \subseteq deep => j <= k]
            turn == LayoutTurnDeep(got, got.frags, plane, LayoutUp(got.s, ups[i]))
            point == Point(plane)
            Row(k) == NumAdd(NumAdd(NumMul(turn.m[k], point[1]), NumMul(turn.m[4 + k], point[2])), turn.m[12 + k])
            at == Len(ViewKey(got.s, got, ups[i]).context) + state.extra
        IN IF i \notin deep \/ i + 1 \in deep THEN state ELSE [key |-> SubSeq(state.key, 1, at) \o <<LayoutUnits(NumDiv(Row(3), Row(4)))>> \o SubSeq(state.key, at + 1, Len(state.key)), extra |-> state.extra + 1]
  IN IF deep = {} THEN key ELSE WebFold(Next, [key |-> key, extra |-> 0], [step \in 1..count |-> step] \o <<>>).key
\* Where a node paints, with each plane at the depth of its middle.
ViewStand(got, node) ==
  LET Middle(plane) == LET own == SelectSeq(got.frags, LAMBDA one : one.node = plane) IN IF own = <<>> THEN <<PosZero, PosZero>> ELSE <<LayoutNum(own[1].x + (own[1].w \div 2)), LayoutNum(own[1].y + (own[1].h \div 2))>>
  IN ViewDeepened(got, node, ViewKey(got.s, got, node).own, Middle)
