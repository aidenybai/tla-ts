\* Range controls that a user drags, which this host does as Chromium does: the thumb's middle goes to the pointer.
SliderThumb == NumFromInt(16)
SliderIs(s, node) == IF node = Null THEN FALSE ELSE IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) = N("range") /\ ~WebIsDisabled(s, node) ELSE FALSE
\* Begins to drag the control that a pointer went down on.
SliderBegin(s, pointer, node) == IF ~SliderIs(s, node) THEN s ELSE SliderMove(SetUser(s, [slider |-> [node |-> node, was |-> WebTextOf(s, node)]]), pointer)
SliderMove(s, pointer) ==
  LET slider == UserOf(s).slider
      node == IF slider = Absent THEN Null ELSE slider.node
      got == ViewOf(s, node)
      box == ViewAround(got, got.own[1])
      at == UserPlace(got.s, WebPageOfNode(s, node), pointer.x, pointer.y)
      ready == CssReady(got.s, node)
      Style(name) == CssComputed(ready.s, ready.cx, LayoutTarget(node), name)
      isAcross == Style(N("writing-mode")) = N("horizontal-tb")
      low == IF isAcross THEN box[1] ELSE box[2]
      room == NumSub(NumSub(IF isAcross THEN box[3] ELSE box[4], low), SliderThumb)
      along == NumSub(NumSub(IF isAcross THEN at.x ELSE at.y, low), NumDiv(SliderThumb, NumFromInt(2)))
      part == IF NumLess(PosZero, room) THEN CssClamp(NumDiv(along, room), 0, 1) ELSE PosZero
      least == WebBound(s, node, N("min"))
      most == WebBound(s, node, N("max"))
      value == NumAdd(least, NumMul(IF Style(N("direction")) = N("rtl") THEN NumSub(OneNum, part) ELSE part, NumSub(most, least)))
      text == WebSanitizeRange(s, node, NumToString(value))
      put == SetSlots(TrailMarked(ready.s, node), node, [value |-> text, isDirty |-> TRUE, isEdited |-> TRUE])
  IN IF ~SliderIs(s, node) \/ ~WebIsConnected(s, node) THEN s ELSE IF got.own = <<>> \/ NumLess(most, least) \/ text = WebTextOf(s, node) THEN got.s ELSE EditTell(put, node, FALSE)
SliderEnd(s) ==
  LET slider == UserOf(s).slider
      freed == SetUser(s, [slider |-> Absent])
  IN IF slider = Absent THEN s ELSE IF ~SliderIs(s, slider.node) \/ WebTextOf(s, slider.node) = slider.was THEN freed
     ELSE WebFireWith(SetSlots(freed, slider.node, [isJudged |-> TRUE]), slider.node, "Event", N("change"), [bubbles |-> True]).s
