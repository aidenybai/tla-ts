
\* What applies to pseudo-elements that aren't boxes of their own, and what highlights inherit (CSS Pseudo-Elements 4).
PseudoLast(pseudo) ==
  LET words == WebSplitOn(pseudo, 58)
      at == {i \in 2..Len(words) : words[i - 1] = <<>> /\ words[i] # <<>>}
  IN IF at = {} THEN <<>> ELSE words[CHOOSE i \in at : \A j \in at : j <= i]
\* The pseudo-element that another one is in, or <<>> for one of an element.
PseudoOuter(pseudo) == LET at == {i \in 3..(Len(pseudo) - 1) : pseudo[i] = 58 /\ pseudo[i + 1] = 58} IN IF at = {} THEN <<>> ELSE SubSeq(pseudo, 1, (CHOOSE i \in at : \A j \in at : j <= i) - 1)
PseudoIsHighlight(target) == target.pseudo # <<>> /\ (LET last == PseudoLast(target.pseudo) IN \E one \in CssHighlights : last = one \/ FetchStarts(last, Append(one, 40)))
PseudoPrefixed(prefixes) == {name \in DOMAIN WebStyles : WebStyles[name].longhands = <<>> /\ \E prefix \in prefixes : FetchStarts(name, prefix)}
PseudoLineNames ==
  PseudoPrefixed({N("animation-"), N("background-"), N("font-"), N("text-decoration-"), N("text-emphasis-"), N("text-underline-"), N("text-box-"), N("stroke-"), N("fill-")}) \cup
  {N("color"), N("opacity"), N("line-height"), N("letter-spacing"), N("word-spacing"), N("text-transform"), N("text-justify"), N("text-shadow"), N("text-spacing-trim"), N("text-autospace"), N("vertical-align"), N("baseline-shift"),
   N("baseline-source"), N("alignment-baseline"), N("dominant-baseline"), N("inline-sizing"), N("line-fit-edge"), N("ruby-position"), N("-webkit-text-fill-color"), N("-webkit-text-stroke-color"), N("-webkit-text-stroke-width"), N("stroke"), N("fill")}
PseudoLetterNames == PseudoLineNames \cup PseudoPrefixed({N("margin-"), N("padding-"), N("border-"), N("corner-"), N("initial-letter")}) \cup {N("box-shadow"), N("float"), N("box-decoration-break")}
PseudoMarkerNames ==
  (PseudoPrefixed({N("animation-"), N("transition-")}) \cup {N("content"), N("unicode-bidi")} \cup {name \in DOMAIN WebStyles : WebStyles[name].longhands = <<>> /\ WebStyles[name].isInherited})
  \ {N("list-style-image"), N("list-style-position"), N("list-style-type"), N("text-indent"), N("writing-mode")}
PseudoHighlightNames ==
  {N("color"), N("background-color"), N("text-decoration-line"), N("text-decoration-style"), N("text-decoration-color"), N("text-decoration-thickness"), N("text-underline-position"), N("text-underline-offset"), N("text-shadow"),
   N("stroke-color"), N("fill-color"), N("stroke-width")}
\* Whether a page's declarations of a property have no effect on a pseudo-element.
PseudoIsBarred(target, name) ==
  LET last == PseudoLast(target.pseudo) IN
  IF target.pseudo = <<>> THEN FALSE ELSE IF WebIsCustomStyle(name) THEN FALSE ELSE
  CASE last = N("first-line") -> name \notin PseudoLineNames
    [] last = N("first-letter") -> name \notin PseudoLetterNames
    [] last = N("marker") -> name \notin PseudoMarkerNames
    [] last = N("placeholder") -> name \in {N("writing-mode"), N("direction"), N("text-orientation")}
    [] PseudoIsHighlight(target) -> name \notin PseudoHighlightNames
    [] OTHER -> FALSE
PseudoAllowed(target, matches) ==
  IF target.pseudo = <<>> THEN matches ELSE [i \in DOMAIN matches |-> IF matches[i].origin = 0 THEN matches[i] ELSE [matches[i] EXCEPT !.block = SelectSeq(@, LAMBDA d : ~PseudoIsBarred(target, d.name))]] \o <<>>
\* Whether a value comes from the same highlight of the parent element (§highlight-cascade).
PseudoIsPassed(target, name) == IF target.pseudo = <<>> \/ name \notin PseudoHighlightNames THEN FALSE ELSE PseudoIsHighlight(target)
PseudoHeir(s, target, name) ==
  LET own == CssParentOf(s, target) IN
  IF ~PseudoIsPassed(target, name) THEN own ELSE LET up == CssParentOf(s, [own EXCEPT !.pseudo = <<>>]) IN IF up = Absent THEN Absent ELSE [up EXCEPT !.pseudo = target.pseudo]
\* The color of a target. The one of a highlight can be made of the color of its element.
PseudoInk(s, cx, target) ==
  LET Of(one) == CssComputed(s, cx, one, N("color")) IN
  IF ~PseudoIsPassed(target, N("color")) THEN CssColorOfText(Of(target), CssAbsolute)
  ELSE CssColorOfText(Of(target), (CssChannelKey(N("currentcolor")) :> CssColorOfText(Of(CssParentOf(s, target)), CssAbsolute)) @@ CssAbsolute)
\* The display type that the kind of a pseudo-element sets, or Absent.
PseudoDisplay(s, cx, target) ==
  LET last == PseudoLast(target.pseudo)
      owner == [target EXCEPT !.pseudo = PseudoOuter(@)]
      isInside == CssComputed(s, cx, owner, N("list-style-position")) = N("inside") \/ CssComputed(s, cx, owner, N("display")) = N("inline list-item")
  IN IF target.pseudo = <<>> THEN Absent ELSE
     CASE last = N("first-line") -> N("inline")
       [] last = N("first-letter") -> IF CssSpecifiedWord(s, cx, target, N("float")) = N("none") THEN N("inline") ELSE N("block")
       [] last = N("marker") -> IF isInside THEN N("inline") ELSE N("block")
       [] OTHER -> Absent
