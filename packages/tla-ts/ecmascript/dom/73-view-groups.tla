\* What a page paints together before it meets what's below it: an element with an opacity, a filter, a blend mode or a mask, and each
\* stacking context where something in it blends (Compositing 1 §3.2, Filter Effects 1 §5 and 2 §2).
\* Whether a filter moves what it's given, so that what clips the element comes after it. What clips the root element clips the page's
\* background with it (Compositing 1 §8.3).
SketchIsSpread(got, node) ==
  LET filter == FilterSeen(got, node, N("filter")) IN
  IF node = WebDocumentElement(got.s, got.doc) /\ SketchHasMask(LayoutValues(got, node)) THEN TRUE
  ELSE FetchFind(filter, N("url("), 1) # 0 \/ FetchFind(filter, N("blur("), 1) # 0 \/ FetchFind(filter, N("drop-shadow("), 1) # 0 \/ RimValue(got, node, N("backdrop-filter")) # N("none")
\* The elements in the innermost of such filters, from the inside, without the one that has it.
SketchInner(got, ups) == LET at == {i \in DOMAIN ups : SketchIsSpread(got, ups[i])} IN IF at = {} THEN ups ELSE SubSeq(ups, 1, (CHOOSE i \in at : \A other \in at : i <= other) - 1)
SketchOwnClips(got, node) == LET own == RimFrags(got, node) IN IF own = <<>> THEN <<>> ELSE own[1].clip
\* The clips of a fragment that its groups don't have.
SketchNear(got, ups, clips) ==
  LET taken == UNION {Range(SketchOwnClips(got, up)) : up \in {ups[i] : i \in {k \in DOMAIN ups : SketchIsSpread(got, ups[k])}}} IN SelectSeq(clips, LAMBDA clip : clip \notin taken)
\* The unit vectors of an element's axes in the viewport.
SketchAxes(got, node) ==
  LET own == RimFrags(got, node)
      isDrawn == IF own = <<>> THEN FALSE ELSE "lin" \in DOMAIN own[1]
      zoom == LayoutValues(got, node)[N("-zoom")]
      At(p) == SketchTurned(got, node, IF isDrawn THEN SketchShaped(own[1], p) ELSE <<NumMul(p[1], zoom), NumMul(p[2], zoom)>>)
      origin == At(PathOrigin)
  IN SketchNumbers(PathMinus(At(<<OneNum, PosZero>>), origin) \o PathMinus(At(<<PosZero, OneNum>>), origin))
SketchGroupName(node) == WebWriteInteger(LayoutElement(node).id) \o (IF node.type = "pseudo" THEN node.name ELSE <<>>)
\* A group as an object for the painter. Clips, masks and veils are lists as text.
SketchGroup(name, alpha, blend, filter, references, backdrop, backdropReferences, isRoot, axes, clips, masks, veils, box) ==
  SketchObject(<<<<N("id"), QuoteJSONString(name)>>, <<N("alpha"), CssNumberText(alpha)>>, <<N("blend"), QuoteJSONString(blend)>>, <<N("filter"), QuoteJSONString(filter)>>, <<N("references"), references>>, <<N("backdrop"), QuoteJSONString(backdrop)>>, <<N("backdropReferences"), backdropReferences>>,
                 <<N("isRoot"), SketchTruth(isRoot)>>, <<N("axes"), axes>>, <<N("clips"), clips>>, <<N("masks"), masks>>, <<N("veils"), veils>>, <<N("box"), box>>>>)
SketchHasMask(v) == v[N("clip-path")] # N("none") \/ v[N("mask-image")] # N("none") \/ v[N("mask-border-source")] # N("none")
SketchGroupAt(got, ups, i) ==
  LET node == ups[i]
      v == LayoutValues(got, node)
      filter == FilterSeen(got, node, N("filter"))
      \* A page has nothing behind its root element.
      backdrop == IF node = WebDocumentElement(got.s, got.doc) THEN N("none") ELSE FilterSeen(got, node, N("backdrop-filter"))
      alpha == MatrixFactor(CssTokensOf(v[N("opacity")])[1])
      isSpread == SketchIsSpread(got, node)
      own == RimFrags(got, node)
      near == <<node>> \o SketchInner(got, SubSeq(ups, i + 1, Len(ups)))
      clips == IF ~isSpread THEN <<>> ELSE SketchNear(got, SubSeq(ups, i + 1, Len(ups)), SketchOwnClips(got, node))
      box == IF backdrop = N("none") \/ own = <<>> THEN N("null") ELSE SketchClip(got, <<node, own[1].x, own[1].y, own[1].x + own[1].w, own[1].y + own[1].h>>)
      \* The root element, which has a name by default, shows the white of the page behind it.
      isRoot == SketchHasMask(v) \/ (v[N("view-transition-name")] # N("none") /\ node # WebDocumentElement(got.s, got.doc)) \/ LayoutWillChange(v, {N("opacity"), N("filter"), N("backdrop-filter"), N("mix-blend-mode"), N("clip-path"), N("mask"), N("mask-image"), N("mask-border")})
      isActing == isSpread \/ alpha # OneNum \/ filter # N("none") \/ backdrop # N("none") \/ v[N("mix-blend-mode")] # N("normal")
      \* In SVG only some properties isolate (Compositing 1 §3.3).
      isApart == IF RimIsDrawn(got.s, node) THEN v[N("isolation")] = N("isolate") \/ SketchHasMask(v) \/ LayoutWillChange(v, {N("isolation"), N("opacity"), N("filter"), N("mix-blend-mode"), N("clip-path"), N("mask"), N("mask-image")})
                 ELSE i = Len(ups) \/ LayoutIsStacked(v) \/ (v[N("z-index")] # N("auto") /\ ViewIsItem(got.s, got, node))
  IN IF v[N("display")] = N("contents") \/ ~(isActing \/ (got.isMixed /\ isApart)) THEN <<>>
     ELSE <<SketchGroup(SketchGroupName(node), alpha, v[N("mix-blend-mode")], filter, FilterList(got, node, filter), backdrop, FilterList(got, node, backdrop), isRoot, SketchAxes(got, node), SketchClips(got, clips),
                        SketchList(IF isSpread THEN SketchMasksOf(got, near, clips) ELSE <<>>), SketchList(IF isSpread THEN ConcatMap(near, LAMBDA up : SketchVeil(got, up)) ELSE <<>>), box)>>
\* The groups that a node is in, from the outermost one, as a list for the painter.
SketchGroups(got, ups) == SketchList(ConcatMap([k \in DOMAIN ups |-> Len(ups) + 1 - k] \o <<>>, LAMBDA i : SketchGroupAt(got, ups, i)))
SketchMasksOf(got, ups, clips) == ConcatMap(ups, LAMBDA up : SketchMask(got, up)) \o ConcatMap(clips, LAMBDA clip : IF ShapedIsClip(got, clip) THEN ShapedClip(got, clip) ELSE <<>>)
\* The fields of a row in a group of its own that blurs it, as shadows are, so that what clips the row clips the group. Half of a blur radius is
\* its standard deviation (CSS Backgrounds 3 §6.1). Place tells the shadows of a node apart.
SketchHazy(got, node, common, place, blur, masks) ==
  LET Of(field) == common[CHOOSE i \in DOMAIN common : common[i][1] = field][2]
      Joined(list, item) == IF list = N("[]") THEN SketchList(<<item>>) ELSE SubSeq(list, 1, Len(list) - 1) \o <<44>> \o item \o <<93>>
      haze == SketchGroup(SketchNumbers([i \in DOMAIN place |-> NumFromInt(place[i])] \o <<>>) \o SketchGroupName(node), OneNum, N("normal"), N("blur(") \o CssNumberText(NumMul(LayoutNum(blur), PathHalf)) \o N("px)"), N("[]"), N("none"), N("[]"), FALSE, SketchTurnedAxes(got, node), Of(N("clips")), masks, Of(N("veils")), N("null"))
      Bare(field) == IF field[1] = N("groups") THEN <<field[1], Joined(field[2], haze)>> ELSE IF field[1] \in {N("clips"), N("masks"), N("veils")} THEN <<field[1], N("[]")>> ELSE field
  IN IF blur = 0 THEN common ELSE [i \in DOMAIN common |-> Bare(common[i])] \o <<>>
\* The same as the axes of an element whose lengths are zoomed already.
SketchTurnedAxes(got, node) ==
  LET origin == SketchTurned(got, node, PathOrigin) IN SketchNumbers(PathMinus(SketchTurned(got, node, <<OneNum, PosZero>>), origin) \o PathMinus(SketchTurned(got, node, <<PosZero, OneNum>>), origin))
