\* Fullscreen. An element's slot isFullscreen is its fullscreen flag, and a document's slot fullEvents its pending events. What requests and
\* exits do beside the script is a task, and a frame then tells of it.
\* The part of a new document's permissions policy that the element which embeds it sets (Permissions Policy §9), as that element is then.
PolicyFrom(s, container) ==
  LET parsed == WebEncodingParse(s, O(s, container).slots.doc, WebAttrOr(s, container, N("src"), <<>>))
  IN IF container = Null THEN Absent ELSE [outer |-> WebPageOfNode(s, container), allow |-> WebAttrOr(s, container, N("allow"), <<>>), isFull |-> WebHasAttr(s, container, N("allowfullscreen")),
                                           source |-> IF WebHasAttr(s, container, N("srcdoc")) \/ ~parsed.ok THEN Absent ELSE parsed.url]
\* Whether a page may use a feature whose default is the page's own origin.
PolicyAllows(s, id, feature) ==
  LET policy == WebPageAt(s, id).policy
      parts == WebSplitOn(policy.allow, 59)
      asked == SelectSeq([i \in DOMAIN parts |-> WebSplit(parts[i], 1, 1, <<>>)] \o <<>>, LAMBDA words : IF words = <<>> THEN FALSE ELSE WebLower(words[1]) = feature)
      origin == NavOriginAt(s, id)
      own == NavOriginAt(s, policy.outer)
      Matches(word) ==
        LET parsed == WebParseUrl(word, Empty) IN
        CASE word = N("*") -> TRUE [] WebLower(word) = N("'none'") -> FALSE [] WebLower(word) = N("'self'") -> NavSameOrigin(origin, own)
          [] WebLower(word) = N("'src'") -> NavSameOrigin(origin, IF policy.source = Absent THEN own ELSE policy.source)
          [] OTHER -> parsed.ok /\ (IF parsed.ok THEN NavSameOrigin(origin, parsed.url) ELSE FALSE)
      list == IF asked = <<>> THEN <<>> ELSE IF Len(asked[1]) = 1 THEN <<N("'src'")>> ELSE Tail(asked[1])
  IN IF policy = Absent THEN TRUE ELSE IF policy.outer = 0 THEN FALSE ELSE IF ~PolicyAllows(s, policy.outer, feature) THEN FALSE
     ELSE IF asked # <<>> THEN \E i \in DOMAIN list : Matches(list[i]) ELSE (feature = N("fullscreen") /\ policy.isFull) \/ NavSameOrigin(origin, own)
FullOf(s, doc) == LET list == SelectSeq(WebTopLayer(s, doc), LAMBDA one : WebFlag(s, one, "isFullscreen")) IN IF list = <<>> THEN Null ELSE list[Len(list)]
FullMay(s, doc) == LET id == WebPageOf(s, doc) IN id # 0 /\ (IF id = 0 THEN FALSE ELSE PolicyAllows(s, id, N("fullscreen")))
FullIsFit(s, element) == WebIsConnected(s, element) /\ FullMay(s, O(s, element).slots.doc) /\ (IF WebIs(s, element, "HTMLElement") THEN ~WebIsShowing(s, element) ELSE TRUE)
FullNote(s, doc, type, element) == SetSlots(s, doc, [fullEvents |-> LET kept == WebSlotOr(s, doc, "fullEvents", <<>>) IN IF <<type, element>> \in Range(kept) THEN kept ELSE Append(kept, <<type, element>>)])
FullEnter(s, element, isAsked) ==
  LET doc == O(s, element).slots.doc
      hidden == WebHideUntil(s, doc, WebPopoverAbove(s, element, Null), FALSE, TRUE)
      flagged == SetSlots(hidden, element, [isFullscreen |-> TRUE, isFrameFull |-> isAsked /\ WebIsHtml(s, element, {N("iframe")})])
  IN FullNote(WebEnterTop(flagged, element), doc, N("fullscreenchange"), element)
FullLeave(s, element) == SetSlots(WebLeaveTop(s, element), element, [isFullscreen |-> FALSE, isFrameFull |-> FALSE, isKeyLocked |-> FALSE])
FullLeaveAll(s, doc) == WebFold(FullLeave, s, SelectSeq(WebTopLayer(s, doc), LAMBDA one : WebFlag(s, one, "isFullscreen")))
FullIsSimple(s, doc) == Len(SelectSeq(WebTopLayer(s, doc), LAMBDA one : WebFlag(s, one, "isFullscreen"))) = 1
\* The window has the size of the screen meanwhile.
FullResize(s, id, isBig) ==
  LET top == WebTopPage(s, id)
      page == WebPageAt(s, top)
  IN IF isBig THEN IF page.unfull # Empty THEN s ELSE SetWebPageAt(s, top, [unfull |-> page.bounds, bounds |-> Absent]) ELSE IF page.unfull = Empty THEN s ELSE SetWebPageAt(s, top, [bounds |-> page.unfull, unfull |-> Empty])
\* The task is the top page's, as a request ends with an error where its own page closes.
FullAsk(s, id, ask) == WebInPage(s, WebTopPage(s, id), LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "full", ask |-> [home |-> s.realmId] @@ ask])).s
FullAnswered(s, ask) == WebInPage(WebFrameLater(SetWebState(s, [isFulling |-> TRUE])), ask.home, LAMBDA t : [s |-> FullAnswer(t, ask)]).s
Element_requestFullscreen(s, this, a) ==
  LET doc == O(s, this).slots.doc
      id == WebPageOf(s, doc)
      promise == StreamNewPromise(s)
      slots == O(s, this).slots
      isKind == IF WebIs(s, this, "HTMLElement") THEN ~WebIsHtml(s, this, {N("dialog")}) ELSE ShapeLocal(s, this) = N("svg") \/ (slots.ns = SanitizerMath /\ slots.local = N("math"))
      isGood == isKind /\ FullIsFit(s, this) /\ UserIsActive(s, id)
      s1 == IF isGood THEN UserConsume(promise.s, id) ELSE promise.s
      ask == [kind |-> "enter", element |-> this, doc |-> doc, promise |-> promise.v, isGood |-> isGood, isLocked |-> a[1]["keyboardLock"] = SV("browser")]
      isOff == IF id = 0 THEN TRUE ELSE ~WebIsActive(s, doc)
  IN IF isOff THEN ThrowTypeError(s) ELSE Ok(FullAsk(s1, id, ask), promise.v)
\* The documents that leave with a document: those above it whose only fullscreen element is the frame that it's in.
FullCollect(s, docs) ==
  LET doc == docs[Len(docs)]
      container == WebPageAt(s, WebPageOf(s, doc)).container
  IN IF ~FullIsSimple(s, doc) \/ container = Null THEN docs ELSE IF WebFlag(s, container, "isFrameFull") \/ WebPageOfNode(s, container) = 0 THEN docs ELSE FullCollect(s, Append(docs, O(s, container).slots.doc))
FullExit(s, document) ==
  LET promise == StreamNewPromise(s)
      isOff == IF WebPageOf(s, document) = 0 THEN TRUE ELSE ~WebIsActive(s, document) \/ FullOf(s, document) = Null
      top == WebPageAt(s, WebTopPage(s, WebPageOf(s, document))).document
      isWhole == top \in Range(FullCollect(s, <<document>>)) /\ FullIsSimple(s, top)
      doc == IF isWhole THEN top ELSE document
      now == FullOf(s, doc)
      gone == IF WebIsConnected(s, now) THEN promise.s ELSE FullLeave(FullNote(promise.s, doc, N("fullscreenchange"), now), now)
      ask == [kind |-> "exit", doc |-> doc, isWhole |-> isWhole, promise |-> promise.v]
  IN IF isOff THEN ThrowTypeError(s) ELSE Ok(FullAsk(gone, WebPageOf(s, document), ask), promise.v)
Document_exitFullscreen(s, this, a) == FullExit(s, this)
FullExitAll(s, doc) ==
  LET now == FullOf(s, doc)
      others == SelectSeq(WebTopLayer(s, doc), LAMBDA one : WebFlag(s, one, "isFullscreen") /\ one # now)
  IN IF now = Null THEN s ELSE FullExit(WebFold(FullLeave, s, others), doc).s
\* What the Escape key does in fullscreen: it exits without a word to the page, unless the page has locked the keyboard, when only holding the key exits.
FullEscapes(s, id, isRepeated) ==
  LET ids == UserPagesAbove(s, id)
      isLocked == \E i \in DOMAIN ids : LET full == FullOf(s, WebPageAt(s, ids[i]).document) IN IF full = Null THEN FALSE ELSE WebFlag(s, full, "isKeyLocked")
  IN FullOf(s, WebPageAt(s, WebTopPage(s, id)).document) # Null /\ (isRepeated \/ ~isLocked)
FullAnswer(s, ask) ==
  LET id == WebPageOf(s, ask.doc)
      isGood == ask.isGood /\ O(s, ask.element).slots.doc = ask.doc /\ FullIsFit(s, ask.element)
      refused == StreamTypeError(FullNote(s, ask.doc, N("fullscreenerror"), ask.element))
      Containers[at \in 0..Len(s.realms)] == IF at = 0 THEN <<>> ELSE LET container == WebPageAt(s, at).container IN IF container = Null THEN <<>> ELSE <<container>> \o Containers[WebPageOfNode(s, container)]
      Enter(acc, element) == IF FullOf(acc, O(acc, element).slots.doc) = element THEN acc ELSE FullEnter(acc, element, element = ask.element)
      entered == SetSlots(WebFold(Enter, FullResize(s, id, TRUE), <<ask.element>> \o Containers[id]), ask.element, [isKeyLocked |-> ask.isLocked])
      now == FullOf(s, ask.doc)
      exits == FullCollect(s, <<ask.doc>>)
      below == SelectSeq([at \in DOMAIN s.realms |-> at] \o <<>>, LAMBDA at : ~WebPageAt(s, at).isClosed /\ at # id /\ id \in Range(UserPagesAbove(s, at)) /\ FullOf(s, WebPageAt(s, at).document) # Null)
      Exit(acc, doc) == LET noted == FullNote(acc, doc, N("fullscreenchange"), FullOf(acc, doc)) IN IF ask.isWhole THEN FullLeaveAll(noted, doc) ELSE FullLeave(noted, FullOf(acc, doc))
      Drop(acc, at) == LET doc == WebPageAt(acc, at).document IN FullLeaveAll(FullNote(acc, doc, N("fullscreenchange"), FullOf(acc, doc)), doc)
      left == WebFold(Drop, WebFold(Exit, IF ask.isWhole THEN FullResize(s, id, FALSE) ELSE s, exits), below)
      closed == StreamTypeError(s)
  IN IF id = 0 THEN StreamReject(closed.s, ask.promise, closed.v) ELSE IF ask.kind = "exit" THEN StreamResolve(IF now = Null THEN IF ask.isWhole THEN FullResize(s, id, FALSE) ELSE s ELSE left, ask.promise, Undefined)
     ELSE IF isGood THEN StreamResolve(entered, ask.promise, Undefined) ELSE StreamReject(refused.s, ask.promise, refused.v)
\* The fullscreen steps of a frame.
FullRun(s) ==
  LET Tell(acc, id) ==
        LET doc == WebPageAt(acc, id).document
            waiting == IF WebPageAt(acc, id).isClosed THEN <<>> ELSE WebSlotOr(acc, doc, "fullEvents", <<>>)
            One(state, event) == WebFireWith(state, IF WebIsConnected(state, event[2]) /\ O(state, event[2]).slots.doc = doc THEN event[2] ELSE doc, "Event", event[1], [bubbles |-> True, composed |-> True]).s
        IN IF waiting = <<>> THEN acc ELSE WebFold(One, SetSlots(acc, doc, [fullEvents |-> <<>>]), waiting)
  IN IF WebState(s).isFulling THEN WebFold(Tell, SetWebState(s, [isFulling |-> FALSE]), [id \in DOMAIN s.realms |-> id] \o <<>>) ELSE s
FullRemoved(s, nodes) ==
  WebFold(LAMBDA acc, node : IF ~WebIs(acc, node, "Element") THEN acc ELSE IF ~WebFlag(acc, node, "isFullscreen") THEN acc
                             ELSE LET doc == O(acc, node).slots.doc
                                      exited == FullExit(acc, doc)
                                  IN IF FullOf(acc, doc) = node /\ ~IsAbrupt(exited) THEN WebLeaveTop(exited.s, node) ELSE FullLeave(acc, node), s, nodes)
Document_get_fullscreenEnabled(s, this) == Ok(s, Bool(FullMay(s, this)))
Document_get_fullscreen(s, this) == Ok(s, Bool(FullOf(s, this) # Null))
DocumentOrShadowRoot_get_fullscreenElement(s, this) ==
  LET found == FullOf(s, O(s, this).slots.doc)
      shown == IF found = Null THEN Null ELSE WebRetarget(s, found, this)
  IN Ok(s, IF WebIsShadowRoot(s, this) /\ ~WebIsConnected(s, this) THEN Null ELSE IF shown = Null THEN Null ELSE IF WebRoot(s, shown) = this THEN shown ELSE Null)
FullMatches(s, node) == LET full == FullOf(s, O(s, node).slots.doc) IN WebFlag(s, node, "isFullscreen") \/ (full # Null /\ WebShadowOf(s, node) # Null /\ (IF full = Null THEN FALSE ELSE WebRetarget(s, full, node) = node))
