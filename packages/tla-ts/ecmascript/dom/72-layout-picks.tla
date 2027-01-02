\* Select elements (HTML §15.5.16), which are list boxes or drop-down boxes. HTML leaves the arrow and the rows to the host.
PickIsList(s, node) == IF WebIsHtml(s, node, {N("select")}) THEN NumLess(OneNum, WebDisplaySize(s, node)) ELSE FALSE
\* The boxes of a node's kids, where a select shows no text of its own, and an option and a group show their labels.
PickBoxes(g, node, v, Boxes(_)) ==
  LET kids == LayoutKids(g.s, node)
      label == IF WebIsHtml(g.s, node, {N("option"), N("optgroup")}) THEN WebAttrOr(g.s, node, N("label"), <<>>) ELSE <<>>
      Told(values) == [k |-> "text", node |-> LayoutPseudo(node, N("::marker")), v |-> values, start |-> 1, units |-> label]
      sides == (N("padding-left") :> N("2px")) @@ (N("padding-right") :> N("2px")) @@ (N("padding-bottom") :> N("1px")) @@ LayoutBare @@ v
  IN IF PickIsList(g.s, node) THEN ConcatMap(SelectSeq(kids, LAMBDA kid : WebIs(g.s, kid, "Element")), Boxes)
     ELSE IF label = <<>> THEN ConcatMap(kids, Boxes)
     ELSE IF WebIsHtml(g.s, node, {N("option")}) THEN <<Told(v)>>
     ELSE <<[k |-> "block", node |-> Null, v |-> sides, kids |-> <<Told(sides)>>, flow |-> "flow", display |-> N("anonymous")]>> \o ConcatMap(kids, Boxes)
\* Whether an element is a drop-down box that looks native.
PickIsMenu(s, cx, node) == IF ~WebIsHtml(s, node, {N("select")}) THEN FALSE ELSE ~PickIsList(s, node) /\ CssComputed(s, cx, LayoutTarget(node), N("appearance")) \notin {N("none"), N("base-select")}
PickArrow(g, node) == IF ~WebIsHtml(g.s, node, {N("select")}) THEN 0 ELSE IF CssComputed(g.s, g.cx, LayoutTarget(node), N("appearance")) = N("none") THEN 0 ELSE 16 * 64
\* The label that an option shows. HTML says to show the text of one whose label is empty.
PickLabel(s, option) == LET label == WebAttrOr(s, option, N("label"), <<>>) IN IF label = <<>> THEN WebOptionText(s, option) ELSE label
PickIsFree(g, node) == CssComputed(g.s, g.cx, LayoutTarget(node), N("field-sizing")) = N("content")
\* The width of a drop-down box, from its labels, or from the one that shows where the field is as large as its content.
PickWide(g, node, font) ==
  LET shown == IF PickIsFree(g, node) THEN WebSelected(g.s, node) ELSE WebOptions(g.s, node)
      Wide(option) ==
        LET text == (IF WebIsGrouped(g.s, O(g.s, option).slots.parent, node) THEN <<32, 32, 32, 32>> ELSE <<>>) \o PickLabel(g.s, option)
        IN FontRunWidth(font, text, 1, Len(text) + 1)
      wide == WebFold(LAMBDA acc, option : LayoutMax(acc, Wide(option)), 0, shown)
  IN ((wide + 63) \div 64) * 64 + PickArrow(g, node)
\* The height of a list box, which has room for a number of its rows.
PickTall(g, box) ==
  LET own == LayoutHeldSize(box, 2)
      font == LayoutFont(box.v)
      tallest == IF own = Absent THEN PickTallest(g, 0, box.kids) ELSE 0
  IN IF own # Absent /\ box.v[N("contain-intrinsic-height")] # N("none") THEN own ELSE IF own = Absent /\ PickIsFree(g, box.node) THEN Absent ELSE box.rows * (IF tallest = 0 THEN font.ascent + font.descent ELSE tallest)
PickTallest(g, tallest, kids) ==
  LET Tall(acc, kid) ==
        IF kid.k # "block" THEN acc ELSE IF (IF kid.node = Null THEN FALSE ELSE WebIsHtml(g.s, kid.node, {N("optgroup")})) THEN PickTallest(g, acc, kid.kids)
        ELSE LayoutMax(acc, LayoutAlone(g, kid, LayoutLimit, Absent).h)
  IN WebFold(Tall, tallest, kids)
\* Text fields that are as large as their content.
FieldIsFree(g, node) == IF FieldShows(g.s, node) /\ ~WebIsHtml(g.s, node, {N("select")}) THEN PickIsFree(g, node) ELSE FALSE
\* The pseudo-element that a field's text has the style of, or Absent where the field has no text. A value has the place of a marker.
FieldButtons == {N("submit"), N("reset"), N("button")}
\* What a date or a time without a value shows, which HTML leaves to the host.
FieldDates ==
  (N("date") :> N("yyyy-mm-dd")) @@ (N("month") :> N("yyyy-mm")) @@ (N("week") :> N("yyyy-Www")) @@ (N("time") :> N("hh:mm")) @@ (N("datetime-local") :> N("yyyy-mm-ddThh:mm"))
FieldTypes == LayoutSizedTypes \cup {N("number"), N("file")} \cup FieldButtons \cup DOMAIN FieldDates
\* What a field shows without a placeholder. Buttons without a value have a label of their own (HTML §15.5.12).
FieldIsFile(s, node) == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) = N("file") ELSE FALSE
FieldTold(s, node) ==
  IF WebIsHtml(s, node, {N("select")}) THEN ConcatMap(WebSelected(s, node), LAMBDA option : PickLabel(s, option)) ELSE
  LET type == IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) ELSE <<>>
      text == WebTextOf(s, node)
      files == IF type # N("file") THEN Null ELSE WebSlotOr(s, node, "files", Null)
      chosen == IF files = Null THEN <<>> ELSE Slots(s, files).files
  IN CASE type = N("file") -> IF chosen = <<>> THEN N("No file chosen") ELSE IF Len(chosen) = 1 THEN O(s, chosen[1]).slots.name.value ELSE IntUnits(Len(chosen)) \o N(" files")
       [] type = N("password") -> [i \in DOMAIN text |-> 8226] \o <<>>
       [] type \in DOMAIN FieldDates /\ text = <<>> -> FieldDates[type]
       [] type \in {N("submit"), N("reset")} /\ ~WebHasAttr(s, node, N("value")) -> IF type = N("submit") THEN N("Submit") ELSE N("Reset")
       [] OTHER -> text
FieldShows(s, node) == IF WebIsHtml(s, node, {N("textarea"), N("select")}) THEN ~PickIsList(s, node) ELSE IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \in FieldTypes ELSE FALSE
FieldName(s, node) ==
  IF ~FieldShows(s, node) THEN Absent ELSE IF WebIsPlaceholder(s, node) THEN IF WebAttrOf(s, node, N("placeholder")) = <<>> THEN Absent ELSE N("::placeholder")
  ELSE IF ~WebIsHtml(s, node, {N("select")}) /\ FieldTold(s, node) = <<>> THEN Absent ELSE N("::marker")
\* The pseudo-elements that a field shows.
FieldParts(s, node) == (IF FieldIsFile(s, node) THEN <<N("::file-selector-button")>> ELSE <<>>) \o (IF FieldName(s, node) = Absent THEN <<>> ELSE <<FieldName(s, node)>>)
\* The button of a file field.
FieldButton(g, node, space) ==
  LET part == LayoutPseudo(node, N("::file-selector-button"))
      v == LayoutValues(g, part)
      label == IF WebHasAttr(g.s, node, N("multiple")) THEN N("Choose Files") ELSE N("Choose File")
  IN LayoutBoxesOf(g, part, v, space, <<[k |-> "text", node |-> part, v |-> v, start |-> 1, units |-> label]>>)
\* The text of a field, or its placeholder, in a block of its own. A newline at the end of a text area starts another line.
FieldLine(g, kid) ==
  LET node == kid.node
      name == FieldName(g.s, node)
      isArea == WebIsHtml(g.s, node, {N("textarea")})
      text == FieldTold(g.s, node)
      units == CASE name = N("::placeholder") -> LET hint == WebAttrOf(g.s, node, N("placeholder")) IN IF isArea THEN HtmlInput(hint) ELSE SelectSeq(hint, LAMBDA unit : unit \notin {10, 13}) [] isArea /\ text[Len(text)] = 10 -> Append(text, 10) [] OTHER -> text
      own == LayoutValues(g, LayoutPseudo(node, name))
      IsPassed(prop) == prop = N("-faces") \/ (IF prop \notin DOMAIN WebStyles THEN FALSE ELSE WebStyles[prop].isInherited /\ prop \notin {N("writing-mode"), N("direction"), N("text-orientation")})
      v == (IF isArea THEN <<>> ELSE (N("white-space-collapse") :> N("preserve")) @@ (N("text-wrap-mode") :> N("nowrap")))
           @@ (IF name # N("::placeholder") THEN <<>> ELSE [prop \in {one \in DOMAIN own : IsPassed(one)} |-> own[prop]]) @@ LayoutLent(kid.v)
  IN [k |-> "block", node |-> Null, v |-> v, flow |-> "flow", display |-> N("anonymous"),
      kids |-> IF name = Absent \/ units = <<>> THEN <<>> ELSE <<[k |-> "text", node |-> LayoutPseudo(node, name), v |-> v, start |-> 1, units |-> units]>>]
\* What a field shows, which starts with the button of a file field, as in browsers.
FieldBox(g, kid) ==
  LET line == FieldLine(g, kid)
      block == IF FieldIsFile(g.s, kid.node) THEN [line EXCEPT !.kids = LayoutRuns(FieldButton(g, kid.node, line.v[N("writing-mode")]) \o @, line.v)] ELSE line
      begun == IF TrimAsks(kid, TRUE) THEN TrimLead(block, TRUE) ELSE block
  IN IF ~FieldIsFree(g, kid.node) THEN block ELSE IF TrimAsks(kid, FALSE) THEN TrimLead(begun, FALSE) ELSE begun
\* Whether an input shows its placeholder, past which it doesn't scroll.
FieldIsHinted(s, node) == IF WebIsHtml(s, node, {N("input")}) THEN FieldName(s, node) = N("::placeholder") ELSE FALSE
\* Whether a box is of a form control, which its insets stretch (CSS Positioned Layout 3 §4.1).
FieldIsBox(s, box) ==
  IF box.node = Null THEN FALSE ELSE IF box.node.type = "pseudo" THEN FALSE
  ELSE WebIsHtml(s, box.node, {N("select"), N("textarea"), N("progress"), N("meter")}) \/ (WebIsHtml(s, box.node, {N("input")}) /\ WebLower(WebAttrOr(s, box.node, N("type"), <<>>)) # N("image"))
\* A text field scrolls along its line, though its overflow computes to clip, and a drop-down box clips its line.
FieldUsed(s, target, values) ==
  IF target.pseudo # <<>> THEN <<>> ELSE IF WebIsHtml(s, target.node, {N("select")}) THEN (IF PickIsList(s, target.node) THEN <<>> ELSE (N("overflow-x") :> N("clip")) @@ (N("overflow-y") :> N("clip"))) ELSE IF ~ViewIsField(s, target.node) THEN <<>>
  ELSE (IF ModeIsTall(values[N("writing-mode")]) THEN N("overflow-y") ELSE N("overflow-x")) :> N("hidden")
\* Whether a control can shrink below its content where its size is a percentage, which buttons can't (CSS Sizing 3 §5.2.2).
FieldShrinks(s, node) ==
  WebIsHtml(s, node, {N("select"), N("textarea"), N("progress"), N("meter")})
  \/ (IF WebIsHtml(s, node, {N("input")}) THEN WebInputType(s, node) \notin {N("button"), N("reset"), N("submit"), N("color"), N("image")} ELSE FALSE)
\* The parts of an input whose padding comes after them where it scrolls.
FieldScrolled(s, box) == IF "isField" \notin DOMAIN box THEN {} ELSE IF ~WebIsHtml(s, box.node, {N("input")}) \/ FieldIsHinted(s, box.node) THEN {} ELSE {LayoutPseudo(box.node, name) : name \in Range(FieldParts(s, box.node))}
\* The text of a field in its content box, with the arrow of a drop-down box at the end.
FieldFilled(g, box, x, y, w, floats) ==
  LET free == StripFree(g)
      block == FieldBox(g, box)
      arrow == LayoutMin(PickArrow(g, box.node), w)
      isRight == box.v[N("direction")] = N("rtl")
      placed == LayoutPlace(free, block, IF isRight THEN x + arrow ELSE x, y, w - arrow, Absent, <<>>, w - arrow)
      centered == (N("text-align") :> N("center")) @@ (N("text-indent") :> N("0px")) @@ block.v
      sign == LayoutPlace(free, [block EXCEPT !.v = centered, !.kids = <<[k |-> "text", node |-> LayoutPseudo(box.node, N("::marker")), v |-> centered, start |-> 1, units |-> TallyArrowsIn(CssComputed(g.s, g.cx, LayoutTarget(box.node), N("writing-mode")), isRight)[2]]>>], IF isRight THEN x ELSE x + w - arrow, y, arrow, Absent, <<>>, arrow)
  IN LayoutDone(placed.frags \o (IF arrow = 0 THEN <<>> ELSE sign.frags), <<>>, floats, IF arrow = 0 THEN placed.bottom ELSE LayoutMax(placed.bottom, sign.bottom), LayoutNoMargin, Absent, Absent)
FieldTall(g, kid, w) ==
  LET block == FieldBox(g, kid)
      placed == LayoutPlace(StripFree(g), block, 0, 0, w, Absent, <<>>, w)
  IN IF "trims" \in DOMAIN block THEN placed.bottom ELSE LayoutMax(LayoutFont(kid.v).line, placed.bottom)
