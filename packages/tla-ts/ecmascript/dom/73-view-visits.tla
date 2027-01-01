\* The colors of links to addresses that the page's history has. Only what is painted tells them from those of other links, with the
\* alpha that an unvisited link has (https://drafts.csswg.org/selectors-4/#visited-privacy).
VisitLink(s, node) ==
  IF node = Null THEN Null ELSE IF ~WebIs(s, node, "Element") THEN VisitLink(s, WebFlatParent(s, node))
  ELSE IF CssMatchesPseudo(s, "any-link", node, node) THEN node ELSE VisitLink(s, WebFlatParent(s, node))
VisitUrls(s, doc) ==
  LET page == WebPageOf(s, doc)
      entries == WebHistoryOf(EnterRealm(s, page))
  IN IF page = 0 THEN {} ELSE {entries[at].url : at \in DOMAIN entries} \cup {O(s, doc).slots.url}
VisitIs(s, link, urls) == LET parsed == WebLinkUrl(s, link) IN IF parsed.ok THEN WebWriteUrl(parsed.url) \in urls ELSE FALSE
\* The color of a visited link with the alpha of an unvisited one. What isn't a single color gives another one.
VisitMixed(now, was, other) ==
  LET Only(text) == IF Len(CssCommas(CssTokensOf(text))) = 1 THEN CssColorOfText(text, CssAbsolute) ELSE Absent
      color == Only(now)
      plain == Only(was)
  IN IF plain = Absent THEN was ELSE IF color = Absent THEN other ELSE IF color.alpha = plain.alpha THEN now ELSE CssColorText([color EXCEPT !.alpha = plain.alpha])
VisitNames == CssColorProperties \cup {N("fill"), N("stroke")}
VisitValue(s, cx, target, name) ==
  LET raw == CssComputed(s, cx, target, name)
  IN IF name # N("color") /\ CssNeedsInk(name, raw) THEN CssInkSettled(name, raw, PseudoInk(s, cx, target)) ELSE raw
\* The matches of a visited link, whose own rules set nothing but colors.
VisitMatches(was, now) ==
  [at \in DOMAIN now |-> IF now[at] \in Range(was) THEN now[at] ELSE [now[at] EXCEPT !.block = SelectSeq(@, LAMBDA one : one.name \in VisitNames)]] \o <<>>
\* Gives a target of left, after the ones above it, the colors of its link. Those of moved inherit others than before.
VisitStyled(acc, target) ==
  LET up == CssParentOf(acc.s, target)
      above == IF up \in acc.left THEN VisitStyled(acc, up) ELSE acc
      old == above.cx.known[target]
      matches == CssMatchesFor(SetWebState(acc.s, [visiting |-> VisitLink(acc.s, target.node)]), above.cx, target)
      bare == [old EXCEPT !.matches = VisitMatches(old.matches, matches), !.values = [name \in DOMAIN @ \ VisitNames |-> @[name]]]
      cx == [above.cx EXCEPT !.known = (target :> bare) @@ @]
      \* A visited link has gaps in its text color where the draft leaves several colors open, as in Chromium.
      Ink(name) == LET was == VisitValue(acc.s, acc.before, target, name) IN VisitMixed(VisitValue(acc.s, cx, target, name), was, IF name \in {N("column-rule-color"), N("row-rule-color")} THEN CssColorText(PseudoInk(acc.s, cx, target)) ELSE was)
      inks == [name \in VisitNames |-> Ink(name)]
      left == above.left \ {target}
  IN IF target \notin acc.left THEN acc ELSE IF matches = old.matches /\ up \notin above.moved THEN [above EXCEPT !.left = left]
     ELSE [above EXCEPT !.left = left, !.moved = @ \cup {target}, !.cx.known = (target :> [old EXCEPT !.values = inks @@ @, !.used = inks @@ @]) @@ @]
Visited(got) ==
  LET s == got.s
      known == got.cx.known
      urls == VisitUrls(s, got.doc)
      links == {target.node : target \in {one \in DOMAIN known : one.pseudo = <<>> /\ WebIs(s, one.node, "Element") /\ CssMatchesPseudo(s, "any-link", one.node, one.node) /\ VisitIs(s, one.node, urls)}}
      inner == {target \in DOMAIN known : VisitLink(s, target.node) \in links}
  IN IF got.cx = Absent THEN got ELSE IF links = {} THEN got ELSE [visits |-> links] @@ [got EXCEPT !.cx = WebFold(VisitStyled, [s |-> s, before |-> got.cx, cx |-> got.cx, left |-> inner, moved |-> {}], SetToSeqFrom(inner, <<>>)).cx]
\* What styles a highlight of an element, in a visited link with the rules for one.
VisitGloss(got, target) ==
  LET link == IF "visits" \in DOMAIN got THEN VisitLink(got.s, target.node) ELSE Null
      s == SetWebState(got.s, [visiting |-> link])
      entry == [matches |-> VisitMatches(CssMatchesOf(got.s, got.cx, target), CssMatchesFor(s, got.cx, target)), values |-> <<>>]
  IN IF link = Null THEN [isVisited |-> FALSE, s |-> got.s, cx |-> got.cx] ELSE IF link \notin got.visits THEN [isVisited |-> FALSE, s |-> got.s, cx |-> got.cx]
     ELSE [isVisited |-> TRUE, s |-> s, cx |-> [got.cx EXCEPT !.known = (target :> entry) @@ @]]
