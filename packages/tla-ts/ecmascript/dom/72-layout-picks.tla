\* Select elements (HTML §15.5.16), which are list boxes or drop-down boxes. HTML leaves the arrow and the rows to the host.
PickIsList(s, node) == IF WebIsHtml(s, node, {N("select")}) THEN WebDisplaySize(s, node) # NumFromInt(1) ELSE FALSE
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
PickArrow(g, node) == IF ~WebIsHtml(g.s, node, {N("select")}) THEN 0 ELSE IF CssComputed(g.s, g.cx, LayoutTarget(node), N("appearance")) = N("none") THEN 0 ELSE 16 * 64
PickIsFree(g, node) == CssComputed(g.s, g.cx, LayoutTarget(node), N("field-sizing")) = N("content")
\* The width of a drop-down box, from its labels, or from the one that shows where the field is as large as its content.
PickWide(g, node, font) ==
  LET shown == IF PickIsFree(g, node) THEN WebSelected(g.s, node) ELSE WebOptions(g.s, node)
      Wide(option) ==
        LET label == WebAttrOr(g.s, option, N("label"), <<>>)
            text == (IF WebIsGrouped(g.s, O(g.s, option).slots.parent, node) THEN <<32, 32, 32, 32>> ELSE <<>>) \o (IF label = <<>> THEN WebOptionText(g.s, option) ELSE label)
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
FieldIsFree(g, node) ==
  LET isArea == WebIsHtml(g.s, node, {N("textarea")})
      isLine == IF isArea \/ ~WebIsHtml(g.s, node, {N("input")}) THEN FALSE ELSE WebInputType(g.s, node) \in LayoutSizedTypes \cup {N("number")}
  IN IF isArea \/ isLine THEN PickIsFree(g, node) ELSE FALSE
\* The text of a field, or its placeholder, in a block of its own.
FieldBox(g, kid) ==
  LET node == kid.node
      isHint == WebIsPlaceholder(g.s, node)
      units == IF isHint THEN WebAttrOf(g.s, node, N("placeholder")) ELSE WebTextOf(g.s, node)
      v == (IF isHint THEN N("font-size") :> CssComputed(g.s, g.cx, [node |-> node, pseudo |-> N("::placeholder")], N("font-size")) ELSE <<>>)
           @@ (IF WebIsHtml(g.s, node, {N("input")}) THEN (N("white-space-collapse") :> N("preserve")) @@ (N("text-wrap-mode") :> N("nowrap")) ELSE <<>>) @@ LayoutBare @@ kid.v
  IN [k |-> "block", node |-> Null, v |-> v, flow |-> "flow", display |-> N("anonymous"),
      kids |-> IF units = <<>> THEN <<>> ELSE <<[k |-> "text", node |-> LayoutPseudo(node, N("::marker")), v |-> v, start |-> 1, units |-> units]>>]
FieldTall(g, kid, w) == LayoutMax(LayoutFont(kid.v).line, LayoutPlace(StripFree(g), FieldBox(g, kid), 0, 0, w, Absent, <<>>, w).bottom)
