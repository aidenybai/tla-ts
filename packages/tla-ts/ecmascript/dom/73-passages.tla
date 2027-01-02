\* URL fragment text directives (https://wicg.github.io/scroll-to-text-fragment/). A page's passage is [state, list, isAllowed, isActed,
\* isAtTop, marks]: the directive state <<id, units>> of its history entry, the text directives that still wait for a search, whether the first
\* match may scroll, the document's text directive user activation, whether the Document Policy keeps a load from scrolling, and the ranges that ::target-text is on. A
\* navigation takes the state along in how.directive, whose id is 0 until the navigation has one.
PassageStart == [state |-> <<0, <<>>>>, list |-> <<>>, marks |-> <<>>, isAllowed |-> FALSE, isActed |-> FALSE, isAtTop |-> FALSE]
\* A URL without its fragment directive, and that directive.
PassageCut(url) ==
  LET at == IF url.fragment = Empty THEN 0 ELSE FetchFind(url.fragment, N(":~:"), 1)
  IN IF at = 0 THEN [url |-> url, directive |-> <<>>] ELSE [url |-> [url EXCEPT !.fragment = SubSeq(@, 1, at - 1)], directive |-> WebFrom(url.fragment, at + 3)]
Document_get_fragmentDirective(s, this) == WebSame(s, this, "fragmentDirective", "FragmentDirective", <<>>)

\* The text directives of a fragment directive, each [prefix, start, end, suffix] with Absent for what isn't given.
PassageParsed(units) == ConcatMap(WebSplitOn(units, 38), LAMBDA one : IF FetchStarts(one, N("text=")) THEN PassageOf(WebSplitOn(WebFrom(one, 6), 44)) ELSE <<>>)
PassageOf(tokens) ==
  LET first == tokens[1]
      isLed == IF first = <<>> THEN FALSE ELSE first[Len(first)] = 45
      rest == IF isLed THEN Tail(tokens) ELSE tokens
      final == IF rest = <<>> THEN <<>> ELSE rest[Len(rest)]
      isTrailed == IF final = <<>> THEN FALSE ELSE final[1] = 45
      terms == IF isTrailed THEN SubSeq(rest, 1, Len(rest) - 1) ELSE rest
      given == (IF isLed THEN <<SubSeq(first, 1, Len(first) - 1)>> ELSE <<>>) \o terms \o (IF isTrailed THEN <<Tail(final)>> ELSE <<>>)
      isGood == Len(tokens) <= 4 /\ Len(terms) \in {1, 2} /\ (\A i \in DOMAIN given : given[i] # <<>> /\ 45 \notin Range(given[i]))
      Term(units) == PassageRead(PassageNoText, Null, WebUtf8Decode(WebPercentDecode(units)), FALSE).text
  IN IF ~isGood THEN <<>>
     ELSE <<[prefix |-> IF isLed THEN Term(given[1]) ELSE Absent, start |-> Term(terms[1]), end |-> IF Len(terms) = 2 THEN Term(terms[2]) ELSE Absent, suffix |-> IF isTrailed THEN Term(Tail(final)) ELSE Absent]>>

\* The text of a document as the search reads it: code points without case and accents, with -1 between the runs that blocks part, and the
\* [node, from, to] that each comes from. The draft's algorithm reads the nodes' data, and its issue 98 asks for the rendered text, whose
\* spaces collapse.
PassageNoText == [text |-> <<>>, places |-> <<>>, at |-> 0, isBlank |-> FALSE]
PassageFolded(cp) ==
  CASE cp \in 65..90 -> <<cp + 32>>
    [] cp \in 9..13 \cup {133, 160, 5760, 8232, 8233} -> <<32>>
    [] cp < 128 -> <<cp>>
    [] OTHER -> SelectSeq(WebCodePoints(ToLowercase(Normalize(CodePointsToUnits(<<cp>>), "NFKD"))), LAMBDA one : one \notin 768..879 \cup {12441, 12442})
PassageRead(start, node, units, isKept) ==
  LET Step(got, cp) ==
        LET next == got.at + (IF cp > 65535 THEN 2 ELSE 1)
            isBlank == ~isKept /\ cp \in {9, 10, 12, 13, 32}
            folded == PassageFolded(cp)
            place == [node |-> node, from |-> got.at, to |-> next]
        IN IF isBlank /\ got.isBlank THEN [got EXCEPT !.at = next]
           ELSE IF Len(folded) = 1 THEN [text |-> Append(got.text, folded[1]), places |-> Append(got.places, place), at |-> next, isBlank |-> isBlank]
           ELSE [text |-> got.text \o folded, places |-> got.places \o ([i \in DOMAIN folded |-> place] \o <<>>), at |-> next, isBlank |-> FALSE]
  IN WebFold(Step, [start EXCEPT !.at = 0], WebCodePoints(units))
PassageBreak(acc) == [text |-> Append(acc.text, -1), places |-> Append(acc.places, Null), at |-> 0, isBlank |-> FALSE]
PassageBarred == HtmlVoid \cup {N("iframe"), N("meter"), N("object"), N("progress"), N("style"), N("script"), N("video"), N("audio")}
PassageBlocks == {N("block"), N("table"), N("flow-root"), N("grid"), N("flex"), N("list-item")}
PassageWalk(s, cx, acc, node) ==
  LET isElement == WebIs(s, node, "Element")
      display == CssComputed(s, cx, LayoutTarget(node), N("display"))
      isBarred == display = N("none") \/ WebIsHtml(s, node, PassageBarred) \/ (WebIsHtml(s, node, {N("select")}) /\ ~WebHasAttr(s, node, N("multiple")))
      shadow == IF isElement THEN WebShadowOf(s, node) ELSE Null
      isReplaced == isElement /\ WebIsHtml(s, node, {N("slot")}) /\ WebSlotNodes(s, node) # <<>>
      \* The light children of a host are rendered where a slot takes them, and those of a slot where it takes nothing.
      kids == (IF shadow = Null THEN <<>> ELSE <<shadow>>) \o SelectSeq(WebChildren(s, node), LAMBDA kid : ~isReplaced /\ (shadow = Null \/ WebLink(s, kid, "assigned") # Null))
      Walked(start) == WebFold(LAMBDA got, kid : PassageWalk(s, cx, got, kid), start, kids)
      parent == WebFlatParent(s, node)
      isSeen == IF parent = Null THEN FALSE ELSE IF ~WebIs(s, parent, "Element") THEN FALSE ELSE CssComputed(s, cx, LayoutTarget(parent), N("visibility")) = N("visible")
  IN CASE WebIs(s, node, "Text") -> IF ~isSeen THEN acc ELSE PassageRead(acc, node, O(s, node).slots.data, CssComputed(s, cx, LayoutTarget(parent), N("white-space-collapse")) \in {N("preserve"), N("preserve-spaces"), N("break-spaces")})
       [] ~isElement -> Walked(acc)
       [] isBarred -> acc
       [] display \in PassageBlocks -> PassageBreak(Walked(PassageBreak(acc)))
       [] OTHER -> Walked(acc)

\* Whether a word ends before an index of the text, by the default rules of UAX #29 but for the scripts that need a dictionary: a run of
\* one of those counts as a word.
PassageKind(cp) == IF cp \in 48..57 THEN "digit" ELSE IF cp \in 97..122 \cup {95} THEN "letter" ELSE IF cp < 128 THEN "mark" ELSE LET kind == IF cp > 65535 THEN "word" ELSE CaretKind(cp) IN IF kind # "word" THEN kind ELSE IF RxIsIDContinue(cp) THEN "letter" ELSE "mark"
PassageIsEdge(text, i) ==
  LET Kind(at) == IF at \notin DOMAIN text THEN "none" ELSE IF text[at] = -1 THEN "none" ELSE PassageKind(text[at])
      before == Kind(i - 1)
      after == Kind(i)
      Joins(at) ==
        LET kind == Kind(at - 1) IN
        kind = Kind(at + 1) /\ (IF kind = "letter" THEN text[at] \in {39, 46, 58, 183, 8216, 8217, 8228} ELSE IF kind = "digit" THEN text[at] \in {39, 44, 46, 59, 8216, 8217} ELSE FALSE)
      isWithin == \/ before = after /\ before \notin {"mark", "none"}
                  \/ {before, after} = {"letter", "digit"}
                  \/ before = "mark" /\ Joins(i - 1)
                  \/ after = "mark" /\ Joins(i)
  IN ~isWithin
\* The index of a term in the text from an index on, or at that index alone if isHere, or 0 for none.
PassageFind(text, term, from, isBegun, isEnded, isHere) ==
  LET size == Len(term)
      at == IF ~isHere THEN FetchFind(text, term, from) ELSE IF from + size - 1 > Len(text) THEN 0 ELSE IF SubSeq(text, from, from + size - 1) = term THEN from ELSE 0
  IN IF at = 0 THEN 0
     ELSE IF (IF isBegun THEN PassageIsEdge(text, at) ELSE TRUE) /\ (IF isEnded THEN PassageIsEdge(text, at + size) ELSE TRUE) THEN at
     ELSE IF isHere THEN 0 ELSE PassageFind(text, term, at + 1, isBegun, isEnded, isHere)
\* The next position that isn't white space, which the draft takes the text of an entity for.
PassageSkip(text, i) ==
  LET IsText(units) == i + Len(units) - 1 <= Len(text) /\ (IF i + Len(units) - 1 <= Len(text) THEN SubSeq(text, i, i + Len(units) - 1) = units ELSE FALSE)
  IN IF i > Len(text) THEN i ELSE IF text[i] \in {32, -1} THEN PassageSkip(text, i + 1) ELSE IF text[i] # 38 THEN i
     ELSE IF IsText(N("&nbsp;")) THEN PassageSkip(text, i + 6) ELSE IF IsText(N("&nbsp")) THEN PassageSkip(text, i + 5) ELSE i
\* The <<from, to>> that a text directive finds in the text from an index on, or Absent.
PassageSeek(text, one, from) ==
  LET hasLead == one.prefix # Absent
      isEnded == one.end # Absent \/ one.suffix = Absent
      lead == IF hasLead THEN PassageFind(text, one.prefix, from, TRUE, FALSE, FALSE) ELSE 0
      begin == IF lead = 0 THEN from ELSE PassageSkip(text, lead + Len(one.prefix))
      start == PassageFind(text, one.start, begin, ~hasLead, isEnded, hasLead)
      done == PassageEnd(text, one, start + Len(one.start))
      next == (IF hasLead THEN lead ELSE start) + 1
  IN IF hasLead /\ (lead = 0 \/ begin > Len(text)) THEN Absent
     ELSE IF start = 0 THEN IF hasLead THEN PassageSeek(text, one, next) ELSE Absent
     ELSE IF done = -1 THEN Absent ELSE IF done = 0 THEN PassageSeek(text, one, next) ELSE <<start, done>>
\* Where a match ends that has its start before an index: 0 if that start has no such end, and -1 if none after it has one either.
PassageEnd(text, one, from) ==
  LET found == IF one.end = Absent THEN from ELSE PassageFind(text, one.end, from, TRUE, one.suffix = Absent, FALSE)
      to == IF one.end = Absent THEN from ELSE found + Len(one.end)
      begin == PassageSkip(text, to)
  IN IF found = 0 THEN -1 ELSE IF one.suffix = Absent THEN to
     ELSE IF (IF begin > Len(text) THEN FALSE ELSE PassageFind(text, one.suffix, begin, FALSE, TRUE, TRUE) # 0) THEN to
     ELSE IF one.end = Absent THEN 0 ELSE PassageEnd(text, one, to)
\* The ranges [start, end] that text directives find in a document, as [s, ranges].
PassageLook(s, doc, list) ==
  LET got == ViewOf(s, doc)
      read == PassageWalk(got.s, got.cx, PassageNoText, doc)
      Found(one) ==
        LET at == PassageSeek(read.text, one, 1) IN
        IF at = Absent THEN <<>> ELSE LET first == read.places[at[1]]
                                          final == read.places[at[2] - 1]
                                      IN <<[start |-> WebPoint(first.node, first.from), end |-> WebPoint(final.node, final.to)]>>
  IN IF got.cx = Absent THEN [s |-> got.s, ranges |-> <<>>] ELSE [s |-> got.s, ranges |-> ConcatMap(list, Found)]

\* Whether a navigation from an origin lets a text directive scroll the current page.
PassageMay(s, origin, isActed) ==
  LET page == WebPage(s)
      peers == {id \in 1..Len(s.realms) : LET one == WebPageAt(s, id) IN ~one.isClosed /\ one.worker = Absent /\ one.container = Null /\ one.group = page.group}
  IN isActed /\ page.container = Null /\ (NavSameOrigin(origin, WebOriginUrl(s)) \/ Cardinality(peers) = 1)
\* What a new document takes from its navigation. A type is that of its source, and wasActed the activation that the document before it left.
PassageShown(s, how, type, wasActed, isAtTop) ==
  LET isActed == wasActed \/ WebFieldOr(how.from, "isActed", FALSE)
      list == PassageParsed(how.directive[2])
      isAsked == list # <<>> /\ how.at = 0 /\ ~how.isReload
  IN NoteWebPage(s, [passage |-> [state |-> how.directive, list |-> list, marks |-> <<>>, isAtTop |-> isAtTop, isActed |-> isActed /\ ~isAsked,
                                  isAllowed |-> isAsked /\ type \in {N("text/html"), N("text/plain")} /\ PassageMay(s, how.from.origin, isActed)]])
\* The passage of the page that the user opens first.
PassageFirst(directive, isAtTop) ==
  LET list == PassageParsed(directive) IN [state |-> <<-1, directive>>, list |-> list, marks |-> <<>>, isAllowed |-> list # <<>>, isActed |-> list = <<>>, isAtTop |-> isAtTop]
\* Goes to a history entry of the same document, whose directives count when their state isn't that of the entry before.
PassageNoted(s, state) ==
  LET passage == WebPage(s).passage IN
  IF passage.state = state THEN s ELSE NoteWebPage(s, [passage |-> [passage EXCEPT !.state = state, !.list = PassageParsed(state[2]), !.marks = <<>>, !.isAllowed = FALSE]])
\* A fragment navigation from a page of the same origin may scroll without more, also in a frame, as the draft's issue 240 says it should.
PassageAsked(s, from) ==
  LET passage == WebPage(s).passage
      isNear == NavSameOrigin(from.origin, WebOriginUrl(s))
      isRead == WebSlotOr(s, WebPage(s).document, "contentType", N("text/html")) \in {N("text/html"), N("text/plain")}
  IN IF passage.list = <<>> THEN s ELSE NoteWebPage(s, [passage |-> [passage EXCEPT !.isActed = FALSE, !.isAllowed = isRead /\ (isNear \/ PassageMay(s, from.origin, passage.isActed \/ from.isActed))]])
\* Scrolls to a range that a text directive found, whose target is the element around it.
PassageShow(s, doc, range) ==
  LET parent == PassageElement(s, range.start.node)
      target == PassageCommon(s, parent, range.end.node)
      revealed == WebReveal(SetSlots(s, doc, [isIndicating |-> TRUE, pointed |-> target]), target)
      got == ViewOf(revealed, doc)
      isNear == WebRoot(s, range.start.node) = WebRoot(s, range.end.node)
      boxes == ViewBoxes(got, ViewRangeBoxes(got, got.s, WebCommon(got.s, range.start.node, range.end.node), range.start, range.end, FALSE))
      how == [block |-> "center", inline |-> "nearest", behavior |-> N("auto"), isNearest |-> FALSE]
      shown == IF ~isNear THEN ViewShow(revealed, target, how).s ELSE IF got.cx = Absent \/ boxes = <<>> THEN got.s ELSE ViewShowWithin(got, parent, ViewBounds(boxes), how).s
  IN FocusMarked(shown, target)
PassageElement(s, node) == IF WebIs(s, node, "Element") THEN node ELSE PassageElement(s, WebIncludingParent(s, node))
PassageCommon(s, node, other) == IF WebIsIncludingAncestor(s, node, other) THEN node ELSE PassageCommon(s, PassageElement(s, WebIncludingParent(s, node)), other)
