\* The styles that a layout reads. Each target's are [matches, values, used, order]: its computed values, the same with its zoom applied
\* to their lengths, and its place in the page's flat tree.
LayoutNames ==
  {N("display"), N("position"), N("float"), N("clear"), N("shape-outside"), N("direction"), N("unicode-bidi"), N("writing-mode"), N("text-orientation"), N("text-combine-upright"), N("font-size"), N("font-size-adjust"), N("line-height"), N("font-family"), N("white-space-collapse"), N("text-wrap-mode"), N("text-wrap-style"), N("line-break"), N("word-break"), N("overflow-wrap"), N("hyphens"), N("hyphenate-character"), N("tab-size"), N("text-align"), N("text-align-last"), N("text-justify"), N("text-autospace"), N("text-autospace-size"), N("ruby-position"), N("ruby-merge"), N("ruby-overhang"), N("ruby-align"),
   N("text-indent"), N("letter-spacing"), N("word-spacing"), N("text-emphasis-style"), N("text-emphasis-position"), N("alignment-baseline"), N("dominant-baseline"), N("baseline-source"), N("box-decoration-break"), N("column-count"), N("column-width"), N("column-height"), N("column-wrap"), N("column-rule-style"), N("row-rule-style"), N("column-fill"), N("column-span"), N("break-before"), N("break-after"), N("break-inside"), N("orphans"), N("widows"), N("baseline-shift"), N("visibility"), N("pointer-events"), N("z-index"), N("border-collapse"), N("border-spacing"), N("caption-side"), N("table-layout"), N("flex-direction"), N("flex-wrap"), N("flex-basis"), N("flex-grow"), N("flex-shrink"), N("order"), N("align-items"), N("align-self"), N("align-content"), N("justify-content"), N("column-gap"), N("row-gap"), N("overflow-x"), N("overflow-y"), N("box-sizing"), N("width"), N("height"), N("min-width"), N("min-height"),
   N("max-width"), N("max-height"), N("top"), N("right"), N("bottom"), N("left"), N("margin-top"), N("margin-right"), N("margin-bottom"), N("margin-left"), N("margin-trim"), N("padding-top"), N("padding-right"),
   N("padding-bottom"), N("padding-left"), N("border-top-style"), N("border-right-style"), N("border-bottom-style"), N("border-left-style"), N("border-top-width"), N("border-right-width"), N("border-bottom-width"), N("border-left-width"),
   N("transform"), N("translate"), N("rotate"), N("scale"), N("offset-path"), N("transform-origin"), N("transform-box"), N("perspective"), N("perspective-origin"), N("filter"), N("backdrop-filter"), N("contain"), N("will-change"), N("opacity"), N("zoom"), N("content"),
   N("isolation"), N("mix-blend-mode"), N("background-clip"), N("clip"), N("clip-path"), N("object-view-box"), N("mask-image"), N("mask-border-source"), N("view-transition-name"), N("list-style-type"), N("list-style-image"), N("list-style-position"), N("aspect-ratio"), N("scroll-behavior"), N("transform-style"), N("backface-visibility"), N("text-transform"),
   N("scroll-margin-top"), N("scroll-margin-right"), N("scroll-margin-bottom"), N("scroll-margin-left"), N("scroll-padding-top"), N("scroll-padding-right"), N("scroll-padding-bottom"), N("scroll-padding-left"),
   N("scroll-snap-type"), N("scroll-snap-align"), N("scroll-snap-stop"), N("scroll-initial-target"), N("container-type"), N("content-visibility"), N("contain-intrinsic-width"), N("contain-intrinsic-height"), N("grid-template-columns"), N("grid-template-rows"), N("grid-template-areas"), N("grid-auto-columns"),
   N("grid-auto-rows"), N("grid-auto-flow"), N("grid-column-start"), N("grid-column-end"), N("grid-row-start"), N("grid-row-end"), N("justify-items"), N("justify-self"), N("fit-tolerance"),
   N("text-overflow"), N("text-box-trim"), N("text-box-edge"), N("continue"), N("max-lines"), N("block-ellipsis"), N("-webkit-box-orient"), N("-webkit-box-direction"), N("-webkit-box-align"), N("-webkit-box-pack"), N("-webkit-box-flex"), N("-webkit-box-ordinal-group")}
\* What the text of a first letter or a first line is painted with, which its element's style doesn't tell.
LayoutInks == {N("color"), N("text-emphasis-color"), N("font-weight"), N("font-style"), N("font-synthesis-weight"), N("font-synthesis-style")}
\* Names whose computed value may differ from its initial or inherited one without a declaration.
LayoutTangled == {N("display")}
LayoutPairs == (N("overflow-x") :> N("overflow-y")) @@ (N("overflow-y") :> N("overflow-x"))
  @@ (N("contain-intrinsic-width") :> N("content-visibility")) @@ (N("contain-intrinsic-height") :> N("content-visibility"))
\* The display that a box has where HTML gives it one that isn't its computed value: a fieldset and a button start a formatting context, and a
\* fieldset's first legend in the flow is a block that does (HTML §15.3.12 and §15.5.3).
LayoutLegendsOf(s, cx, up) ==
  LET Of(kid) ==
        IF ~WebIs(s, kid, "Element") THEN <<>>
        ELSE IF (IF LayoutTarget(kid) \in DOMAIN cx.known THEN cx.known[LayoutTarget(kid)].used[N("display")] = N("contents") ELSE FALSE) THEN LayoutLegendsOf(s, cx, kid)
        ELSE IF WebIsHtml(s, kid, {N("legend")}) THEN <<kid>> ELSE <<>>
  IN ConcatMap(LayoutKids(s, up), Of)
LayoutIsTitle(v) == v[N("float")] = N("none") /\ v[N("position")] \notin {N("absolute"), N("fixed")} /\ v[N("display")] \notin {N("none"), N("contents")}
LayoutHolderOf(s, cx, node) ==
  LET up == LayoutUp(s, node) IN IF up = Null THEN Null ELSE IF cx.known[LayoutTarget(up)].used[N("display")] = N("contents") THEN LayoutHolderOf(s, cx, up) ELSE up
LayoutShownAs(s, cx, target, values) ==
  LET display == CssRunInAs(values[N("display")])
      holder == LayoutHolderOf(s, cx, target.node)
      before == SelectSeq(LayoutLegendsOf(s, cx, holder), LAMBDA one : one = target.node \/ (IF LayoutTarget(one) \in DOMAIN cx.known THEN LayoutIsTitle(cx.known[LayoutTarget(one)].values) ELSE FALSE))
      block == CssBlockOf(display)
      isInline == display \in {N("inline"), N("inline-block"), N("inline-table"), N("ruby"), N("inline list-item"), N("inline flow-root list-item")} \cup RubyInner
  IN IF target.pseudo = N("::view-transition") THEN block ELSE IF display \in LegacyBoxes THEN IF WebIsHtml(s, target.node, {N("fieldset")}) THEN IF display = N("-webkit-box") THEN N("flow-root") ELSE N("inline-block") ELSE IF display = N("-webkit-box") THEN N("flex") ELSE N("inline-flex") ELSE IF target.pseudo # <<>> \/ display \in {N("none"), N("contents"), N("flex"), N("inline-flex"), N("grid"), N("inline-grid"), N("grid-lanes"), N("inline-grid-lanes")} THEN display
     ELSE IF WebIsHtml(s, target.node, {N("fieldset"), N("button")}) THEN IF isInline THEN N("inline-block") ELSE N("flow-root")
     ELSE IF ~WebIsHtml(s, target.node, {N("legend")}) \/ ~LayoutIsTitle(values) \/ holder = Null THEN display
     ELSE IF ~WebIsHtml(s, holder, {N("fieldset")}) THEN display
     ELSE IF before[1] # target.node THEN display ELSE CASE block = N("block") -> N("flow-root") [] block = N("list-item") -> N("flow-root list-item") [] OTHER -> block
\* An element's computed values are still those of the last layout where the rules that match it, and all that they can depend on, are.
RecallPseudos == {<<>>, N("::before"), N("::after"), N("::marker")}
\* What the values of some rules depend on: only the "values" of what an element inherits from, the "whole" of the custom properties
\* above it too, or what can change without them.
RecallWay(cx, matches) ==
  LET marks == {N("attr("), N("sibling-"), N("random"), N("if("), N("inherit("), N("ident("), N("env(")}
      Texts(d) == <<d.value>> \o (IF d.from = Absent THEN <<>> ELSE <<d.from.value>>)
      texts == ConcatMap(matches, LAMBDA match : ConcatMap(match.block, LAMBDA d : IF "asker" \in DOMAIN d THEN <<N("attr(")>> ELSE SelectSeq(Texts(d), LAMBDA text : FetchFind(text, <<40>>, 1) # 0)))
      isNamed == \E i \in DOMAIN texts : FetchFind(texts[i], N("--"), 1) # 0
      hasFunctions == \E tree \in DOMAIN cx.laid : \E i \in DOMAIN cx.laid[tree].facts : cx.laid[tree].facts[i].k = "function"
  IN IF (\E i \in DOMAIN texts : LET text == WebLower(texts[i]) IN \E mark \in marks : FetchFind(text, mark, 1) # 0) \/ (isNamed /\ hasFunctions) THEN "never" ELSE IF isNamed THEN "whole" ELSE "values"
\* What a layout can use of the one before it, whose rules, viewport and addresses have to be the same.
RecallFormer(s, cx, base) ==
  LET past == IF cx.doc \in DOMAIN WebState(s).former THEN WebState(s).former[cx.doc] ELSE Absent
  IN IF past = Absent THEN Absent ELSE IF ~cx.isSized /\ ~past.hasFonts /\ past.laid = cx.laid /\ past.view = cx.view /\ past.icb = cx.icb /\ past.registered = cx.registered /\ past.registry = cx.registry /\ past.base = base THEN past ELSE Absent
LayoutKnown(s, cx, target) ==
  LET matches == CssMatchesFor(s, cx, target)
      moves == IF cx.moves = Absent THEN <<>> ELSE MotionMovesOn(cx.moves.from, target)
      matched == [cx EXCEPT !.known = (target :> [matches |-> matches, values |-> <<>>, moves |-> moves]) @@ @]
      declared == (UNION {{matches[i].block[k].name : k \in DOMAIN matches[i].block} : i \in DOMAIN matches}) \cup MotionNamesOn(matched, target) \cup SmilNamesOn(s, target)
      groups == {WebStyles[name].group : name \in declared \cap CssLogicalNames}
      parent == CssParentOf(s, target)
      above == IF parent = Absent THEN Absent ELSE CssKnown(cx, parent)
      isGate == GateIsStyled(s, target)
      IsOpen(name) == isGate \/ name \in declared \/ (name \in {N("position"), N("display"), N("float")} /\ CssIsTop(s, target)) \/ name \in LayoutTangled \/ (WebStyles[name].group # <<>> /\ WebStyles[name].group \in groups) \/ (IF name \in DOMAIN LayoutPairs THEN LayoutPairs[name] \in declared ELSE FALSE)
      Value(name) == IF IsOpen(name) THEN CssComputed(s, matched, target, name) ELSE IF WebStyles[name].isInherited /\ above # Absent THEN above.values[name] ELSE cx.initial[name]
      isTop == CssIsTop(s, target)
      old == IF target \in DOMAIN cx.former /\ target.pseudo \in RecallPseudos THEN cx.former[target] ELSE Absent
      upper == IF parent = Absent THEN "whole" ELSE above.kept
      top == CssRootOf(cx, s)
      isSame == IF old = Absent \/ isGate \/ moves # <<>> \/ upper = "none" THEN FALSE
                ELSE /\ old.moves = <<>> /\ old.way # "never" /\ old.isTop = isTop /\ old.matches = matches
                     /\ (upper = "whole" \/ (old.way = "values" /\ above.values[N("display")] # N("contents")))
                     /\ (parent = Absent \/ (IF top \in DOMAIN cx.known THEN cx.known[top].kept # "none" ELSE FALSE))
      values == IF isSame THEN old.values ELSE WebFold(LAMBDA acc, name : (name :> Value(name)) @@ acc, <<>>, cx.names)
      recalled == [isTop |-> isTop, way |-> IF isSame THEN old.way ELSE RecallWay(cx, matches),
                   kept |-> IF isSame /\ upper = "whole" THEN "whole" ELSE IF isSame \/ (IF old = Absent THEN FALSE ELSE old.values = values) THEN "values" ELSE "none"]
      zoom == LET own == LayoutZoomOf(values[N("zoom")]) IN IF above = Absent THEN own ELSE NumMul(own, above.used[N("-zoom")])
      \* The parts of a table have its mode, and upright text runs to the right (CSS Writing Modes 4 §3.2 and §5.1).
      isPart == values[N("display")] \in (TableParts \ {N("table-cell"), N("table-caption")}) \cup {N("contents")}
      modes == (IF isPart /\ above # Absent THEN N("writing-mode") :> above.used[N("writing-mode")] ELSE <<>>)
               @@ (IF values[N("text-orientation")] = N("upright") /\ values[N("writing-mode")] \in {N("vertical-rl"), N("vertical-lr")} THEN N("direction") :> N("ltr") ELSE <<>>)
      used == IF zoom = OneNum THEN values ELSE [name \in DOMAIN values |-> IF FetchFind(values[name], N("px"), 1) = 0 /\ ~(name = N("transform") /\ FetchFind(values[name], N("matrix"), 1) # 0) THEN values[name] ELSE LayoutZoomed(values[name], zoom)]
      \* An animation of a property acts as if will-change named it (Web Animations 1 §5.6).
      moved == IF cx.moves = Absent THEN {} ELSE MotionAimed(cx.moves.from, target)
      announced == IF moved = {} THEN <<>> ELSE N("will-change") :> (IF values[N("will-change")] = N("auto") THEN <<>> ELSE values[N("will-change")] \o <<44>>) \o SvgJoin(SetToSeqFrom(moved, <<>>), <<44>>)
      \* A filter of the root doesn't contain fixed boxes (Filter Effects 1 §5).
      Unfiltered(style) ==
        LET words == SelectSeq(WebSplit(CssCommaless(style[N("will-change")]), 1, 1, <<>>), LAMBDA word : word \notin {N("filter"), N("backdrop-filter"), N("-webkit-filter")})
        IN (N("filter") :> N("none")) @@ (N("backdrop-filter") :> N("none")) @@ (N("will-change") :> IF words = <<>> THEN N("auto") ELSE SvgJoin(words, <<44>>)) @@ style
      fonts == IF cx.hasFonts \/ values[N("font-size-adjust")] # N("none") THEN N("-faces") :> FontFacesFor(s, matched, target, FontFamilies(values[N("font-family")])) ELSE <<>>
      shown == LayoutShownAs(s, cx, target, values)
      \* The sides of floats are those of the block around them (CSS Logical 1 §2.2 and §2.3).
      Sided(name) ==
        IF values[name] \notin {N("inline-start"), N("inline-end")} THEN <<>>
        ELSE name :> IF (values[name] = N("inline-start")) = (LayoutWayAround(s, cx, target) = N("rtl")) THEN N("right") ELSE N("left")
      \* What a positioned box would have been, which gives its static position.
      place == IF values[N("position")] \in {N("absolute"), N("fixed")} THEN (N("-display") :> CssSpecifiedWord(s, matched, target, N("display"))) @@ (N("-anchored") :> AnchorIsAsked(values, declared)) ELSE IF values[N("position")] = N("relative") /\ above # Absent THEN N("-ahead") :> LayoutWayAround(s, cx, target)
               ELSE IF target.pseudo = N("::view-transition") THEN N("-anchored") :> FALSE ELSE <<>>
  IN [matched EXCEPT !.known = (target :> (recalled @@ [matches |-> matches, moves |-> moves, values |-> values, used |-> ShapeHolding(s, target) @@ (IF parent = Absent THEN EmbedFilling(s, target.node) @@ Unfiltered(announced @@ values) ELSE announced) @@ MorphUsed(s, target, values) @@ FieldUsed(s, target, values) @@ SkipUsed(s, target, values, above) @@ (N("-zoom") :> zoom) @@ CombineStyle(values) @@ (N("display") :> shown) @@ (IF CssRunsIn(values[N("display")]) THEN N("-runs-in") :> TRUE ELSE <<>>) @@ LayoutContained(s, target.node, target.pseudo # <<>>, values[N("contain")], shown) @@ LayoutCalcs(used) @@ Sided(N("float")) @@ Sided(N("clear")) @@ place @@ fonts @@ modes @@ LegacyStyles(s, matched, target, values, above) @@ used, order |-> cx.count])) @@ @, !.count = @ + 1,
         !.anchors = IF N("anchor-name") \in declared THEN (target :> AnchorNoted(s, matched, target, N("anchor-name"))) @@ @ ELSE @,
         !.confines = IF N("anchor-scope") \in declared THEN (target :> AnchorNoted(s, matched, target, N("anchor-scope"))) @@ @ ELSE @]
\* A foreignObject holds all the boxes in it, also fixed ones (SVG 2 §12.2).
ShapeHolding(s, target) == IF target.pseudo # <<>> THEN <<>> ELSE IF ShapeLocal(s, target.node) # N("foreignObject") THEN <<>> ELSE (N("position") :> N("relative")) @@ (N("will-change") :> N("transform"))
\* The direction of the nearest block container above an element, which contains its box.
LayoutWayAround(s, cx, target) ==
  LET parent == CssParentOf(s, target) IN
  IF parent = Absent THEN N("ltr")
  ELSE LET used == CssKnown(cx, parent).used IN
    IF used[N("display")] \in {N("inline"), N("contents"), N("ruby"), N("inline list-item")} \cup RubyInner THEN LayoutWayAround(s, cx, parent) ELSE used[N("direction")]
\* The legacy boxes, which are flex containers whose properties have other names (Compatibility §3.1.2). A clamp that needs one has no effect elsewhere.
LegacyBoxes == {N("-webkit-box"), N("-webkit-inline-box")}
LegacyBox(values) ==
  LET isDown == values[N("-webkit-box-orient")] \in {N("vertical"), N("block-axis")}
      align == values[N("-webkit-box-align")]
      pack == values[N("-webkit-box-pack")]
      Flex(word) == IF word \in {N("start"), N("end")} THEN N("flow-") \o word ELSE IF word = N("justify") THEN N("space-between") ELSE word
  IN (N("flex-direction") :> (IF isDown THEN N("column") ELSE N("row")) \o (IF values[N("-webkit-box-direction")] = N("reverse") THEN N("-reverse") ELSE <<>>)) @@ (N("flex-wrap") :> N("nowrap")) @@ (N("align-items") :> Flex(align)) @@ (N("justify-content") :> Flex(pack))
\* Browsers let all items but a fieldset shrink below their content.
LegacyItem(values, isFixed) ==
  LET Free(name) == IF values[name] # N("auto") \/ isFixed THEN <<>> ELSE name :> N("0px")
  IN (N("flex-grow") :> values[N("-webkit-box-flex")]) @@ (N("flex-shrink") :> values[N("-webkit-box-flex")]) @@ (N("order") :> values[N("-webkit-box-ordinal-group")]) @@ (N("align-self") :> N("auto")) @@ Free(N("min-width")) @@ Free(N("min-height"))
LegacyStyles(s, cx, target, values, above) ==
  LET isItem == IF above = Absent THEN FALSE ELSE above.values[N("display")] \in LegacyBoxes
      isIdle == values[N("continue")] = N("-webkit-legacy") /\ (values[N("-webkit-box-orient")] # N("vertical") \/ CssSpecifiedWord(s, cx, target, N("display")) \notin LegacyBoxes)
  IN (IF values[N("display")] \in LegacyBoxes THEN LegacyBox(values) ELSE <<>>) @@ (IF isItem THEN LegacyItem(values, WebIsHtml(s, target.node, {N("fieldset")})) ELSE <<>>) @@ (IF isIdle THEN N("continue") :> N("normal") ELSE <<>>)
LayoutZoomOf(text) ==
  LET first == CssTokensOf(text)[1]
      n == StrToNum(first.raw)
      share == IF first.t = "percentage" THEN NumDiv(n, NumFromInt(100)) ELSE n
  IN IF first.t = "ident" THEN OneNum ELSE IF NumIsZero(share) THEN OneNum ELSE share
\* The translation of a matrix is in pixels and its perspective in their inverse, which browsers zoom too.
LayoutZoomedMatrix(args, zoom) ==
  LET Count(i) == Cardinality({k \in 1..i : args[k].t = "number"})
      is2D == Count(Len(args)) = 6
      Zoomed(i) == LET n == StrToNum(args[i].raw) IN
        IF Count(i) \in (IF is2D THEN {5, 6} ELSE {13, 14, 15}) THEN CssTokensOf(CssNumberText(NumMul(n, zoom)))
        ELSE IF ~is2D /\ Count(i) \in {4, 8, 12} THEN CssTokensOf(CssNumberText(NumDiv(n, zoom))) ELSE <<args[i]>>
  IN ConcatMap([i \in DOMAIN args |-> i] \o <<>>, LAMBDA i : IF args[i].t = "number" THEN Zoomed(i) ELSE <<args[i]>>)
LayoutZoomed(text, zoom) == CssRawText(LayoutZoomedIn(CssTokensOf(text), zoom))
LayoutZoomedIn(tokens, zoom) ==
  ConcatMap(tokens, LAMBDA token : IF token.t = "dimension" /\ WebLower(token.v) = N("px") THEN CssTokensOf(CssNumberText(NumMul(StrToNum(token.raw), zoom)) \o N("px"))
                                   ELSE IF token.t = "function" /\ (IF token.t = "function" THEN WebLower(token.v) \in {N("matrix"), N("matrix3d")} ELSE FALSE) THEN <<[token EXCEPT !.args = LayoutZoomedMatrix(@, zoom)]>>
                                   ELSE IF token.t \in {"function", "block"} THEN <<[token EXCEPT !.args = LayoutZoomedIn(@, zoom)]>> ELSE <<token>>)
\* A pseudo-element's box has a node that stands for it, which is [type, of, name]. One without a name stands for text that a box adds to its lines.
LayoutPseudo(node, name) == [type |-> "pseudo", of |-> node, name |-> name]
LayoutIsPseudo(node) == node.type = "pseudo"
LayoutTarget(node) == IF node.type = "pseudo" THEN [node |-> node.of, pseudo |-> node.name] ELSE [node |-> node, pseudo |-> <<>>]
LayoutElement(node) == IF node.type = "pseudo" THEN node.of ELSE node
\* Whether a node's box is a sibling of the root's (CSS Positioned Layout 4 §3.1). The root itself stays where it is.
LayoutIsTop(s, node) ==
  IF ~WebState(s).hasOverlays /\ WebState(s).morphs = <<>> THEN FALSE ELSE IF node.type = "pseudo" THEN node.name = N("::backdrop") \/ node = WebState(s).capturing \/ MorphIsRoot(s, node) ELSE IF node = WebState(s).capturing THEN TRUE ELSE IF ~WebIs(s, node, "Element") THEN FALSE
  ELSE LET doc == O(s, node).slots.doc IN node \in Range(WebTopLayer(s, doc)) /\ node # WebDocumentElement(s, doc)
LayoutOwner(s, node) == IF node.name = <<>> THEN node.of ELSE LET outer == IF MorphIs(node.name) THEN MorphOuter(s, node.of, node.name) ELSE PseudoOuter(node.name) IN IF outer = <<>> THEN node.of ELSE LayoutPseudo(node.of, outer)
LayoutUp(s, node) == IF LayoutIsTop(s, node) THEN Null ELSE IF node.type = "pseudo" THEN LayoutOwner(s, node) ELSE LayoutOver(s, node)
\* The parent in the flat tree, which is the slot of a details element for all but its summary.
LayoutOver(s, node) == LET up == WebFlatParent(s, node) IN IF up = Null THEN Null ELSE IF SkipIsSlotted(s, up, node) THEN LayoutPseudo(up, DetailsContent) ELSE up
\* The elements that a node is in, from itself up, in the flat tree. A list's marker has no style of its own.
LayoutUps(s, node) ==
  IF node = Null THEN <<>> ELSE IF LayoutIsTop(s, node) THEN <<node>> ELSE IF node.type = "pseudo" THEN (IF node.name = <<>> THEN <<>> ELSE IF PseudoLast(node.name) = N("marker") THEN <<>> ELSE <<node>>) \o LayoutUps(s, LayoutOwner(s, node)) ELSE (IF WebIs(s, node, "Element") THEN <<node>> ELSE <<>>) \o LayoutUps(s, LayoutOver(s, node))
\* The children in the flat tree.
LayoutKids(s, node) ==
  LET shadow == IF WebIs(s, node, "Element") THEN WebShadowOf(s, node) ELSE Null
      taken == IF WebIs(s, node, "Element") /\ WebIsSlot(s, node) THEN WebSlotNodes(s, node) ELSE <<>>
  IN IF shadow # Null THEN WebChildren(s, shadow) ELSE IF taken # <<>> THEN taken ELSE WebChildren(s, node)
\* The trees with styles of their own that a page shows: the shadow roots in its flat tree, and the documents that its styles refer to.
LayoutTrees(s, root) ==
  LET page == WebPageOfNode(s, root)
      referred == IF page = 0 THEN <<>> ELSE WebPageAt(s, page).referred
  IN LayoutShadows(s, root, {referred[url] : url \in DOMAIN referred})
LayoutShadows(s, node, acc) ==
  LET shadow == WebShadowOf(s, node)
      outer == IF WebIs(s, node, "SVGUseElement") THEN OuterOf(s, node).document ELSE Null
      kids == SelectSeq(LayoutKids(s, node), LAMBDA kid : WebIs(s, kid, "Element"))
  IN WebFold(LAMBDA found, kid : LayoutShadows(s, kid, found), (IF shadow = Null THEN acc ELSE acc \cup {shadow}) \cup (IF outer = Null THEN {} ELSE {outer}), kids)
LayoutIsReplaced(s, node) == ShapeIsOuter(s, node) \/ (WebIsHtml(s, node, LayoutEmbedded) /\ ~EmbedIsPlain(s, node))
\* Whether an element's box can have size containment (CSS Containment 3 §3.1), which only its display and its place in an SVG image tell.
LayoutCanContain(s, node, given) ==
  LET isReplaced == LayoutIsReplaced(s, node)
      display == CssRunInAs(given)
  IN
  display \notin (TableParts \ {N("table-caption")}) \cup RubyInner \cup {N("table"), N("inline-table"), N("contents"), N("ruby"), N("inline list-item")} /\ (display # N("inline") \/ isReplaced) /\ (ShapeLocal(s, node) = <<>> \/ ShapeIsOuter(s, node))
\* The containment of a box that has no layout and paint containment (CSS Containment 2 §3.2 and §3.3): the inner parts of a table, except its
\* cells and captions, the inner parts of ruby, and an inline box that isn't replaced.
LayoutContained(s, node, isPseudo, contain, display) ==
  LET isReplaced == ~isPseudo /\ LayoutIsReplaced(s, node)
      isOutside == display \in (TableParts \ {N("table-cell"), N("table-caption")}) \cup RubyInner \/ (display \in {N("inline"), N("inline list-item"), N("ruby")} /\ ~isReplaced)
      words == Range(WebSplit(contain, 1, 1, <<>>))
  IN IF contain = N("none") \/ ~isOutside THEN <<>> ELSE N("contain") :> IF words \cap {N("style"), N("strict"), N("content")} = {} THEN N("none") ELSE N("style")
\* Whether a box shows a text that isn't in the tree, which has the place of a marker.
LayoutIsTold(s, node) == ImageIsText(s, node) \/ LayoutIsUnsummed(s, node) \/ (IF WebIsHtml(s, node, {N("option"), N("optgroup")}) THEN WebHasAttr(s, node, N("label")) ELSE FALSE)
\* The style of every element, from the root down, so that each inherits what is already known.
LayoutStyles(s, cx, node) ==
  LET target == [node |-> node, pseudo |-> <<>>]
      styled == LayoutKnown(s, cx, target)
      noted == IF SkipOf(styled.known[target].used, N("-skips")) \in {"auto", "kept"} THEN [styled EXCEPT !.skippers = Append(@, node)] ELSE styled
      own == IF SkipRecalls(styled.known[target].values, 1) \/ SkipRecalls(styled.known[target].values, 2) THEN [noted EXCEPT !.sizers = Append(@, node)] ELSE noted
      isShown == own.known[target].values[N("display")] # N("none")
      kids == SelectSeq(LayoutKids(s, node), LAMBDA kid : WebIs(s, kid, "Element"))
      Imaged(acc, one, text) == IF StandHasImage(text) THEN LayoutKnown(s, acc, StandMark(one)) ELSE acc
      Listed(acc, one) ==
        LET mark == TallyMarkOf(one)
            marked == LayoutKnown(s, acc, mark)
        IN IF acc.known[one].used[N("display")] \notin LayoutListForms THEN acc ELSE Imaged(marked, mark, acc.known[one].used[N("list-style-image")] \o marked.known[mark].used[N("content")])
      Marked(acc, name) ==
        LET one == [node |-> node, pseudo |-> name] IN
        IF (name \notin acc.pseudos /\ ~WebIsHtml(s, node, {N("q")})) THEN acc ELSE IF CssMatchesFor(s, acc, one) = <<>> THEN acc ELSE LET made == LayoutKnown(s, acc, one) IN Listed(Imaged(made, one, made.known[one].used[N("content")]), one)
      backed == IF LayoutIsTop(s, node) THEN LayoutKnown(s, own, [node |-> node, pseudo |-> N("::backdrop")]) ELSE IF LayoutIsTold(s, node) THEN LayoutKnown(s, own, TallyMarkOf(target)) ELSE LET parts == FieldParts(s, node) IN IF parts # <<>> THEN WebFold(LAMBDA acc, part : LayoutKnown(s, acc, [node |-> node, pseudo |-> part]), own, parts) ELSE Listed(own, target)
      begun == Marked(Marked(Marked(backed, N("::first-line")), N("::first-letter")), N("::before"))
      slotted == IF ~WebIsHtml(s, node, {N("details")}) THEN begun ELSE IF WebShadowOf(s, node) # Null THEN begun ELSE LayoutKnown(s, begun, [node |-> node, pseudo |-> DetailsContent])
      done == WebFold(LAMBDA acc, kid : LayoutStyles(s, acc, kid), slotted, kids)
      \* What is in a container waits for its size.
      isOpen == node \notin DOMAIN cx.sizes /\ LayoutCanContain(s, node, own.known[target].values[N("display")]) /\ Range(WebSplit(own.known[target].values[N("container-type")], 1, 1, <<>>)) \cap {N("size"), N("inline-size")} # {}
  IN IF ~isShown THEN own ELSE IF isOpen THEN [backed EXCEPT !.open = @ \cup {node}] ELSE WebFold(LAMBDA acc, name : LayoutKnown(s, acc, [node |-> node, pseudo |-> name]), Marked(done, N("::after")), MorphAll(s, node))
\* What a layout of a page needs to know of its styles, whose known has every target.
LayoutReady(s, root, sizes, found) ==
  LET given == CssReadyFor(s, root, LayoutTrees(s, root))
      styled == [given EXCEPT !.cx.sizes = sizes, !.cx.tries = IF found = Absent THEN @ ELSE found.tries, !.cx.ties = IF found = Absent THEN @ ELSE found.ties]
      doc == styled.cx.doc
      hasRules == \E i \in DOMAIN styled.cx.facts : styled.cx.facts[i].k = "font-face"
      kept == WebSlotOr(styled.s, doc, "fonts", Absent)
      ready == IF hasRules /\ kept = Absent THEN [styled EXCEPT !.s = WebFrameLater(WebInPage(@, WebPageOf(@, doc), LAMBDA t : FontSetFor(t, doc)).s)] ELSE styled
      hasFonts == kept # Absent /\ (IF kept = Absent THEN FALSE ELSE LET faces == FontFacesIn(styled.s, kept) IN \E i \in DOMAIN faces : O(styled.s, faces[i]).slots.status = "loaded")
      laid == ready.cx.laid
      Pseudos(entry) ==
        IF entry.element = Absent THEN {entry.pseudo} ELSE IF entry.element.name # N("slotted") THEN {entry.pseudo}
        ELSE {entry.pseudo, WebFrom(entry.pseudo, Len(CssSimpleText(entry.element)) + 1)}
      pseudos == UNION {UNION {Pseudos(laid[tree].entries[i]) : i \in DOMAIN laid[tree].entries} : tree \in DOMAIN laid}
      names == SetToSeqFrom((LayoutNames \cap DOMAIN WebStyles) \cup (IF pseudos \cap {N("::first-letter"), N("::first-line")} = {} THEN {} ELSE LayoutInks) \cup WebState(s).rares, <<>>) \o <<>>
      top == [node |-> root, pseudo |-> <<>>]
      base == WebBaseUrl(ready.s, ready.cx.doc)
      bare == [ready.cx EXCEPT !.known = top :> [matches |-> <<>>, values |-> <<>>, moves |-> <<>>]]
      past == IF hasFonts THEN Absent ELSE RecallFormer(ready.s, ready.cx, base)
      initial == IF past # Absent THEN past.initial ELSE WebFold(LAMBDA acc, name : (name :> CssComputedText(ready.s, bare, top, name, CssInitialOf(name), base)) @@ acc, <<>>, names)
      cx == ready.cx @@ [names |-> names, initial |-> initial, count |-> 0, pseudos |-> pseudos, open |-> {}, skippers |-> <<>>, sizers |-> <<>>, hasFonts |-> hasFonts, base |-> base, former |-> IF past = Absent THEN <<>> ELSE past.known]
  IN [s |-> ready.s, cx |-> [LayoutStyles(ready.s, cx, root) EXCEPT !.former = <<>>]]

\* Transforms (CSS Transforms 1 §6 and 2 §4), which move fragments after the layout.
LayoutWillChange(v, names) ==
  LET Plain(word) == IF FetchStarts(word, N("-webkit-")) THEN SubSeq(word, 9, Len(word)) ELSE word
  IN v[N("will-change")] # N("auto") /\ {Plain(word) : word \in Range(WebSplit(CssCommaless(v[N("will-change")]), 1, 1, <<>>))} \cap names # {}
CssCommaless(units) == [i \in DOMAIN units |-> IF units[i] = 44 THEN 32 ELSE units[i]] \o <<>>
LayoutIsTurned(v) == v[N("transform")] # N("none") \/ v[N("translate")] # N("none") \/ v[N("rotate")] # N("none") \/ v[N("scale")] # N("none") \/ v[N("offset-path")] # N("none")
\* Whether a box is the containing block of the fixed boxes in it too.
LayoutHoldsAll(v) ==
  \/ LayoutIsTurned(v) \/ v[N("transform-style")] = N("preserve-3d") \/ v[N("perspective")] # N("none") \/ v[N("filter")] # N("none") \/ v[N("backdrop-filter")] # N("none")
  \/ LayoutWillChange(v, {N("transform"), N("translate"), N("rotate"), N("scale"), N("offset-path"), N("perspective"), N("filter"), N("backdrop-filter"), N("contain"), N("transform-style")})
  \/ Range(WebSplit(v[N("contain")], 1, 1, <<>>)) \cap {N("paint"), N("layout"), N("strict"), N("content")} # {}
LayoutHolds(v) == v[N("position")] # N("static") \/ LayoutHoldsAll(v) \/ LayoutWillChange(v, {N("position")})
LayoutIsStacked(v) ==
  \/ v[N("position")] \in {N("fixed"), N("sticky")} \/ (v[N("position")] # N("static") /\ v[N("z-index")] # N("auto")) \/ LayoutHoldsAll(v) \/ v[N("opacity")] # <<49>>
  \/ v[N("isolation")] = N("isolate") \/ v[N("mix-blend-mode")] # N("normal") \/ v[N("clip-path")] # N("none") \/ v[N("mask-image")] # N("none") \/ v[N("mask-border-source")] # N("none") \/ v[N("view-transition-name")] # N("none")
  \/ LayoutWillChange(v, {N("opacity"), N("position"), N("isolation"), N("mix-blend-mode"), N("clip-path"), N("mask"), N("mask-image"), N("mask-border"), N("mask-border-source"), N("view-transition-name")})
  \/ (v[N("position")] # N("static") /\ LayoutWillChange(v, {N("z-index")}))
\* The matrix of a value of the property transform, whose percentages are of a box.
LayoutMatrix(text, w, h) ==
  LET Side(name, i) == IF name = N("translatey") \/ (name \in {N("translate"), N("translate3d")} /\ i = 2) THEN h ELSE w
      Plain(name, i, arg) == IF Len(arg) = 1 /\ arg[1].t \in {"dimension", "number"} THEN arg ELSE CssTokensOf(CssNumberText(LayoutNum(LayoutOr(LayoutLength(N("left"), CssRawText(arg), Side(name, i)), 0))) \o N("px"))
      Comma == [t |-> "char", v |-> 44]
      Lengths(token) ==
        LET name == WebLower(token.v)
            items == CssSplit(token.args, 1, 1, <<>>)
        IN IF name \in {N("translate"), N("translatex"), N("translatey"), N("translate3d")} THEN [token EXCEPT !.args = ConcatMap([i \in DOMAIN items |-> i] \o <<>>, LAMBDA i : (IF i = 1 THEN <<>> ELSE <<Comma>>) \o Plain(name, i, CssTrim(items[i])))] ELSE token
      made == [i \in DOMAIN CssNoSpace(CssTokensOf(text)) |-> LET token == CssNoSpace(CssTokensOf(text))[i] IN IF token.v = N("-mix") THEN TweenMixed(token, w, h) ELSE MatrixFunction(Lengths(token))] \o <<>>
  IN IF text = N("none") THEN MatrixIdentity ELSE WebFold(LAMBDA acc, one : IF one = Absent THEN acc ELSE MatrixTimes(acc, one), MatrixIdentity, made)
\* An origin whose words are lengths, across and then down.
LayoutOrigin(words) ==
  LET isSwapped == words[1] \in {N("top"), N("bottom")} \/ (IF Len(words) < 2 THEN FALSE ELSE words[2] \in {N("left"), N("right")})
      two == IF Len(words) = 1 THEN Append(words, N("center")) ELSE words
      Length(word) == CASE word \in {N("left"), N("top")} -> N("0%") [] word = N("center") -> N("50%") [] word \in {N("right"), N("bottom")} -> N("100%") [] OTHER -> word
      ordered == IF isSwapped THEN [two EXCEPT ![1] = two[2], ![2] = two[1]] ELSE two
  IN [i \in DOMAIN ordered |-> Length(ordered[i])] \o <<>>
\* The matrix of a box whose border box is at x and y, about its origin, for which Route gives the offset transform or Absent.
LayoutTurnAt(v, x, y, w, h, Route(_)) ==
  LET Words(name) == LET list == CssNoSpace(CssTokensOf(v[name])) IN [i \in DOMAIN list |-> CssRawText(<<list[i]>>)] \o <<>>
      origin == LayoutOrigin(Words(N("transform-origin")))
      Length(text, base) == LayoutNum(LayoutOr(LayoutLength(N("left"), text, base), 0))
      Number(text) == MatrixFactor(CssTokensOf(text)[1])
      ox == NumAdd(LayoutNum(x), Length(origin[1], w))
      oy == NumAdd(LayoutNum(y), Length(origin[2], h))
      oz == IF Len(origin) < 3 THEN PosZero ELSE Length(origin[3], 0)
      moves == Words(N("translate"))
      move == IF moves[1] = N("none") THEN MatrixIdentity ELSE MatrixMove(Length(moves[1], w), IF Len(moves) < 2 THEN PosZero ELSE Length(moves[2], h), IF Len(moves) < 3 THEN PosZero ELSE Length(moves[3], 0))
      turns == Words(N("rotate"))
      angle == MatrixAngle(CssTokensOf(turns[Len(turns)])[1])
      turn == CASE turns[1] = N("none") -> MatrixIdentity [] Len(turns) = 1 -> MatrixTurn(angle)
                [] Len(turns) = 2 -> MatrixSpin(IF turns[1] = <<120>> THEN OneNum ELSE PosZero, IF turns[1] = <<121>> THEN OneNum ELSE PosZero, IF turns[1] = <<122>> THEN OneNum ELSE PosZero, angle)
                [] OTHER -> MatrixSpin(Number(turns[1]), Number(turns[2]), Number(turns[3]), angle)
      sizes == Words(N("scale"))
      size == IF sizes[1] = N("none") THEN MatrixIdentity ELSE MatrixScale(Number(sizes[1]), Number(sizes[LayoutMin(2, Len(sizes))]), IF Len(sizes) < 3 THEN OneNum ELSE Number(sizes[3]))
      to == MatrixMove(ox, oy, oz)
      from == MatrixMove(NumNeg(ox), NumNeg(oy), NumNeg(oz))
      route == Route(<<ox, oy>>)
      led == MatrixTimes(MatrixTimes(move, turn), size)
      whole == MatrixTimes(IF route = Absent THEN led ELSE MatrixTimes(led, MatrixTimes(MatrixTimes(from, route), to)), LayoutMatrix(v[N("transform")], w, h))
  IN MatrixTimes(MatrixTimes(to, whole), from)
\* The matrix that a box's perspective gives its children.
LayoutDepthAt(v, x, y, w, h) ==
  LET list == CssNoSpace(CssTokensOf(v[N("perspective-origin")]))
      ox == NumAdd(LayoutNum(x), LayoutNum(LayoutOr(LayoutLength(N("left"), CssRawText(<<list[1]>>), w), 0)))
      oy == NumAdd(LayoutNum(y), LayoutNum(LayoutOr(LayoutLength(N("left"), CssRawText(<<list[Len(list)]>>), h), 0)))
      depth == MathMax2(OneNum, LayoutNum(LayoutLength(N("left"), v[N("perspective")], 0)))
  IN MatrixTimes(MatrixTimes(MatrixMove(ox, oy, PosZero), [m |-> [MatrixUnit EXCEPT ![12] = NumNeg(NumDiv(OneNum, depth))], is2D |-> FALSE]), MatrixMove(NumNeg(ox), NumNeg(oy), PosZero))
\* A matrix whose result is on the plane of what holds it.
LayoutFlat(turn) == IF turn.is2D THEN turn ELSE [turn EXCEPT !.m = [k \in 1..16 |-> IF k \in {3, 7, 9, 10, 12, 15} THEN PosZero ELSE IF k = 11 THEN OneNum ELSE @[k]] \o <<>>]
\* Whether an element keeps the depth of what is in it (CSS Transforms 2 §7.1), as one without a box does.
LayoutIsDeep(v) == v[N("display")] = N("contents") \/ LayoutHasDepth(v)
LayoutHasDepth(v) ==
  /\ v[N("transform-style")] = N("preserve-3d") /\ ~LayoutScrolls(v) /\ v[N("opacity")] = <<49>> /\ v[N("filter")] = N("none") /\ v[N("clip-path")] = N("none") /\ v[N("isolation")] # N("isolate") /\ v[N("view-transition-name")] = N("none")
  /\ v[N("mix-blend-mode")] = N("normal") /\ Range(WebSplit(v[N("contain")], 1, 1, <<>>)) \cap {N("paint"), N("strict"), N("content")} = {}
  /\ v[N("backdrop-filter")] = N("none") /\ v[N("mask-image")] = N("none") /\ v[N("mask-border-source")] = N("none") /\ (v[N("clip")] = N("auto") \/ v[N("position")] \notin {N("absolute"), N("fixed")})
\* The nodes whose boxes move or deepen what is in them.
LayoutTurners(s, cx) == {target \in DOMAIN cx.known : LET v == cx.known[target].used IN ShapeLocal(s, target.node) = N("foreignObject") \/ LayoutIsTurned(v) \/ v[N("perspective")] # N("none")}
\* The nodes whose overflow only counts as ink, since they contain their layout (CSS Containment 2 §3.2).
LayoutInkers(cx) == {target.node : target \in {one \in DOMAIN cx.known : LET v == cx.known[one].used IN one.pseudo = <<>> /\ v[N("contain")] # N("none") /\ Range(WebSplit(v[N("contain")], 1, 1, <<>>)) \cap {N("layout"), N("strict"), N("content")} # {} /\ ~LayoutScrolls(v)}}
\* The box that a turn's percentages and origin are of, as its corner and size (CSS Transforms 1 §6).
LayoutTurnArea(kind, box) ==
  LET Room(i) == IF kind \in {N("content-box"), N("fill-box")} THEN box.border[i] + box.padding[i] ELSE 0
  IN <<box.x + Room(4), box.y + Room(1), box.w - Room(4) - Room(2), box.h - Room(1) - Room(3)>>
\* The box that a transform of a node is of: the one around a table and its captions
\* (https://drafts.csswg.org/css-transforms-1/#transform-box), or its own.
LayoutWrapped(frags, node, v) ==
  LET parts == SelectSeq(frags, LAMBDA one : one.node = node /\ one.k \in {"box", "inline"})
      boxes == SelectSeq(parts, LAMBDA one : one.k = "box")
      own == IF boxes = <<>> THEN SelectSeq(frags, LAMBDA one : one.node = node)[1] ELSE boxes[1]
      Least(Of(_)) == WebFold(LAMBDA acc, one : LayoutMin(acc, Of(one)), LayoutLimit, parts)
      Most(Of(_)) == WebFold(LAMBDA acc, one : LayoutMax(acc, Of(one)), 0 - LayoutLimit, parts)
      x == Least(LAMBDA one : one.x)
      y == Least(LAMBDA one : one.y)
  IN IF v[N("display")] \notin {N("table"), N("inline-table")} THEN own
     ELSE [own EXCEPT !.x = x, !.y = y, !.w = Most(LAMBDA one : one.x + one.w) - x, !.h = Most(LAMBDA one : one.y + one.h) - y, !.border = <<0, 0, 0, 0>>, !.padding = <<0, 0, 0, 0>>]
\* The matrix of the fragments of a node, from the transforms of it and what it's in, up to the node stop. It's Absent for none.
LayoutTurnOf(g, frags, node, stop) ==
  IF g.turners = {} \/ node = Null THEN Absent ELSE LET whole == LayoutTurnDeep(g, frags, node, stop) IN IF whole = MatrixIdentity THEN Absent ELSE LayoutFlat(whole)
\* The same for a box of a node, since each fragment turns around its own origin (https://drafts.csswg.org/css-break-4/#transforms).
LayoutTurnOne(g, frags, one, stop) ==
  LET own == IF g.turners = {} \/ one.k # "box" THEN <<>> ELSE SelectSeq(frags, LAMBDA frag : frag.node = one.node /\ frag.k = "box")
      isSplit == Len(own) > 1 /\ one \in Range(own) /\ (IF Len(own) > 1 THEN LayoutValues(g, one.node)[N("display")] \notin {N("table"), N("inline-table")} ELSE FALSE)
  IN LayoutTurnOf(g, IF isSplit THEN SelectSeq(frags, LAMBDA frag : frag.node # one.node \/ frag.k # "box" \/ frag = one) ELSE frags, one.node, stop)
\* A turn of what is in a node without a box, which stays deep only in one that keeps depth: only the parent of an element gives it depth.
LayoutPassed(g, node, turn) == IF turn.is2D THEN turn ELSE IF (IF LayoutTarget(node) \in DOMAIN g.cx.known THEN LayoutIsDeep(LayoutValues(g, node)) ELSE FALSE) THEN turn ELSE LayoutFlat(turn)
\* The same with the depth that the node has in what holds it.
LayoutTurnDeep(g, frags, node, stop) ==
  LET ups == LayoutUps(g.s, node)
      until == {i \in DOMAIN ups : ups[i] = stop}
      within == IF until = {} THEN ups ELSE SubSeq(ups, 1, (CHOOSE i \in until : TRUE) - 1)
      Step(acc, i) ==
        LET at == within[i]
            own == SelectSeq(frags, LAMBDA one : one.node = at /\ one.k = "box")
            box == own[1]
            v == LayoutValues(g, at)
            seen == IF i = 1 \/ v[N("perspective")] = N("none") THEN acc ELSE MatrixTimes(LayoutDepthAt(v, box.x, box.y, box.w, box.h), acc)
            area == LayoutTurnArea(v[N("transform-box")], LayoutWrapped(frags, at, v))
            deep == IF seen.is2D THEN seen ELSE IF LayoutIsDeep(v) THEN seen ELSE LayoutFlat(seen)
            past == IF i = 1 THEN acc ELSE LayoutPassed(g, at, acc)
        IN IF own = <<>> THEN past
           ELSE IF "turn" \in DOMAIN box THEN IF box.turn = Absent \/ (i > 1 /\ ShapeLocal(g.s, at) # N("foreignObject")) THEN past
             ELSE MatrixTimes(MatrixTimes(MatrixTimes(MatrixMove(LayoutNum(box.x), LayoutNum(box.y), PosZero), box.turn), MatrixMove(LayoutNum(0 - box.x), LayoutNum(0 - box.y), PosZero)), acc)
           ELSE IF LayoutTarget(at) \notin g.turners THEN past ELSE IF LayoutIsTurned(v) THEN MatrixTimes(LayoutTurnAt(v, area[1], area[2], area[3], area[4], LAMBDA origin : RouteOf(g, frags, at, box, origin)), deep) ELSE deep
  IN WebFold(Step, MatrixIdentity, [i \in DOMAIN within |-> i] \o <<>>)
LayoutPointAt(turn, x, y) ==
  LET m == turn.m
      Row(k) == NumAdd(NumAdd(NumMul(m[k], x), NumMul(m[4 + k], y)), m[12 + k])
      w == IF turn.is2D THEN OneNum ELSE Row(4)
  IN IF turn.is2D THEN <<Row(1), Row(2)>> ELSE <<NumDiv(Row(1), w), NumDiv(Row(2), w)>>
\* The corners of a fragment, from the top left one clockwise.
LayoutCorners(turn, frag) ==
  LET x == LayoutNum(frag.x)
      y == LayoutNum(frag.y)
      right == LayoutNum(frag.x + frag.w)
      bottom == LayoutNum(frag.y + frag.h)
      plain == <<<<x, y>>, <<right, y>>, <<right, bottom>>, <<x, bottom>>>>
  IN IF turn = Absent THEN plain ELSE [i \in 1..4 |-> LayoutPointAt(turn, plain[i][1], plain[i][2])] \o <<>>
\* The rectangle around some points, as [x, y, right, bottom].
LayoutBounds(turn, points) == IF turn = Absent THEN LayoutAround(points) ELSE LET seen == LayoutSeen(turn, points) IN IF seen = <<>> THEN <<PosZero, PosZero, PosZero, PosZero>> ELSE LayoutAround(seen)
\* The corners of a polygon after a matrix, without the part that is behind the viewer.
LayoutSeen(turn, points) ==
  LET m == turn.m
      Row(k, point) == NumAdd(NumAdd(NumMul(m[k], point[1]), NumMul(m[4 + k], point[2])), m[12 + k])
      deep == [i \in DOMAIN points |-> <<Row(1, points[i]), Row(2, points[i]), Row(4, points[i])>>] \o <<>>
      least == NumDiv(OneNum, NumFromInt(1024))
      IsSeen(point) == NumLess(least, point[3])
      Flat(point) == <<NumDiv(point[1], point[3]), NumDiv(point[2], point[3])>>
      Between(one, other) ==
        LET part == NumDiv(NumSub(one[3], least), NumSub(one[3], other[3]))
            At(k) == NumAdd(one[k], NumMul(part, NumSub(other[k], one[k])))
        IN Flat(<<At(1), At(2), least>>)
      Edge(i) ==
        LET one == deep[i]
            other == deep[(i % Len(deep)) + 1]
        IN (IF IsSeen(one) THEN <<Flat(one)>> ELSE <<>>) \o (IF IsSeen(one) # IsSeen(other) THEN <<Between(one, other)>> ELSE <<>>)
  IN IF turn.is2D THEN [i \in DOMAIN points |-> LayoutPointAt(turn, points[i][1], points[i][2])] \o <<>> ELSE ConcatMap([i \in DOMAIN deep |-> i] \o <<>>, Edge)
LayoutAround(points) ==
  LET Side(i, Pick(_, _)) == WebFold(LAMBDA acc, point : Pick(acc, point[i]), points[1][i], points) IN <<Side(1, MathMin2), Side(2, MathMin2), Side(1, MathMax2), Side(2, MathMax2)>>

