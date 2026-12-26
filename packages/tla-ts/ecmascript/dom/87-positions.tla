\* The scroll positions that history entries persist (HTML §7.4.6.3). An entry's place is a list of <<element, position>>, with Null for the viewport, or
\* Absent before it's saved, and its mode is its scroll restoration mode.
HeldNodes(s, doc) == SelectSeq(<<doc>> \o WebDescendants(s, doc), LAMBDA node : WebSlotOr(s, node, "scroll", <<0, 0>>) # <<0, 0>>)
\* Saves where the current page is in its entry, without its elements when its document goes away.
HeldSave(s, isGoing) ==
  LET doc == WebPage(s).document
      at == WebEntryAt(s)
      entries == WebHistoryOf(s)
      nodes == IF isGoing THEN <<doc>> ELSE HeldNodes(s, doc)
      place == SelectSeq([i \in DOMAIN nodes |-> <<IF nodes[i] = doc THEN Null ELSE nodes[i], WebSlotOr(s, nodes[i], "scroll", <<0, 0>>)>>] \o <<>>, LAMBDA one : one[2] # <<0, 0>>)
  IN IF WebPage(s).isInitial \/ entries[at].place = place \/ (place = <<>> /\ ~WebPage(s).isLoaded) THEN s ELSE NoteWebPage(s, [entries |-> [entries EXCEPT ![at].place = place], entry |-> at])
HeldTo(s, node, position, behavior) == ViewScroll(s, node, LAMBDA now : position[1], LAMBDA now : position[2], behavior, "end").s
\* A traversal within a document scrolls as its scroll-behavior says (CSS Overflow 3 §4.1).
HeldRestore(s, behavior) ==
  LET doc == WebPage(s).document
      place == IF NavEntry(s).place = Absent THEN <<>> ELSE NavEntry(s).place
      NodeOf(one) == IF one[1] = Null THEN doc ELSE one[1]
      known == {NodeOf(place[i]) : i \in DOMAIN place}
      others == SelectSeq(HeldNodes(s, doc), LAMBDA node : node \notin known)
      back == WebFold(LAMBDA t, node : HeldTo(t, node, <<0, 0>>, behavior), s, others)
  IN WebFold(LAMBDA t, one : IF WebIsConnected(t, NodeOf(one)) THEN HeldTo(t, NodeOf(one), one[2], behavior) ELSE t, back, place)
\* Whether the navigation API holds back what a traversal restores.
HeldIsPutOff(s) ==
  LET nav == NaviOf(s)
      event == IF nav = Null THEN Null ELSE NaviGet(s, nav, "ongoing")
  IN IF event = Null THEN FALSE ELSE O(s, event).slots.phaseName # "none"
HeldVisited(s, id) == IF WebPage(s).isClosed \/ HeldIsPutOff(s) THEN s ELSE IF NavEntry(s).id # id \/ NavEntry(s).mode # SV("auto") THEN s ELSE HeldRestore(s, N("auto"))
\* Whether the history brought a document back, which then doesn't scroll to its fragment.
HeldReturns(s) ==
  LET activated == WebPage(s).activated IN
  IF activated = Absent THEN FALSE ELSE activated.type = "traverse" \/ (activated.type = "reload" /\ NavEntry(s).mode = SV("auto") /\ NavEntry(s).place # Absent)
\* Scrolls such a document to where it was, unless a script has scrolled it since.
HeldReload(s) == IF NavEntry(s).mode = SV("auto") /\ WebSlotOr(s, WebPage(s).document, "scroll", <<0, 0>>) = <<0, 0>> THEN HeldRestore(s, N("instant")) ELSE s
\* Processes the scroll behavior of a navigate event.
HeldProcess(given, event) ==
  LET s == SetSlots(given, event, [phaseName |-> "scrolled"])
      doc == WebPage(s).document
      slots == O(s, event).slots
      fragment == WebDocumentUrl(s, doc).fragment
      isTop == IF fragment = Empty THEN TRUE ELSE WebLower(fragment) \in {<<>>, N("top")}
      isScrolled == WebSlotOr(s, doc, "scroll", <<0, 0>>) # slots.place
  IN IF slots.type2 = "traverse" THEN IF isScrolled THEN s ELSE HeldRestore(s, N("auto"))
     ELSE IF WebIndicated(s, doc) # Null THEN ViewToFragment(s, doc) ELSE HeldTo(IF isTop THEN WebTargetSet(s, doc, Null) ELSE s, doc, <<0, 0>>, N("auto"))
