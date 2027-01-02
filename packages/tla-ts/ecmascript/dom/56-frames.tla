\* Child navigables and auxiliary ones (HTML §7.3), each with a realm of its own whose page has the
\* Window and document. An iframe's slot frame is its page, or 0.
\* A copy of the realm that every page starts from, whose objects follow the state's.
WebMoveValue(v, offset) == IF v \in {Absent, Empty} THEN v ELSE IF v.type = "object" THEN Obj(v.id + offset) ELSE v
WebMoveDesc(d, offset) ==
  IF d.value # Absent THEN IF d.value.type = "object" THEN [d EXCEPT !.value = Obj(@.id + offset)] ELSE d
  ELSE [d EXCEPT !.get = WebMoveValue(@, offset), !.set = WebMoveValue(@, offset)]
WebMoveObject(o, offset, id) ==
  LET slots == o.slots
      moved == CASE o.class = "builtin" -> [slots EXCEPT !.realm = id]
                 [] "page" \in DOMAIN slots -> [slots EXCEPT !.page = id]
                 [] "stackGet" \in DOMAIN slots -> [stackGet |-> WebMoveValue(slots.stackGet, offset), stackSet |-> WebMoveValue(slots.stackSet, offset)]
                 [] OTHER -> slots
  IN [o EXCEPT !.proto = WebMoveValue(@, offset), !.slots = moved,
               !.props = [bucket \in DOMAIN @ |-> [key \in DOMAIN @[bucket] |-> WebMoveDesc(@[bucket][key], offset)]]]
WebMovePages(s, pages, offset, id) ==
  IF pages = <<>> THEN s
  ELSE WebMovePages([s EXCEPT !.objs = HeapAppendFrom(@, [i \in DOMAIN Head(pages) |-> WebMoveObject(Head(pages)[i], offset, id)], 1)], Tail(pages), offset, id)
\* Lets the realm of a page that closed go once no value that a script can reach is of it, but for the page's own cell.
WebForsake(s, id) ==
  LET doc == WebPageAt(s, id).document
      state == WebState(s)
      Others(nodes) == {node \in nodes : O(s, node).slots.doc # doc}
  IN SetWebState([s EXCEPT !.realms[id] = [cell |-> @.intrinsics["WebAgent"]] @@ @],
       [frames |-> SelectSeq(state.frames, LAMBDA frame : frame.page # id), smils |-> SelectSeq(state.smils, LAMBDA one : O(s, one).slots.doc # doc), smiling |-> [node \in Others(DOMAIN state.smiling) |-> state.smiling[node]] @@ <<>>, past |-> [one \in DOMAIN state.past \ {doc} |-> state.past[one]] @@ <<>>, styled |-> state.styled \ {doc}, touched |-> Others(state.touched), uprooted |-> Others(state.uprooted)])
WebNewRealm(s) == WebNewRealmOf(s, WebRealmState)
WebNewRealmOf(s, base) ==
  LET offset == s.objs.size
      id == Len(s.realms) + 1
      intrinsics == [name \in DOMAIN base.realm |-> base.realm[name] + offset]
      s1 == WebMovePages(s, base.objs.pages, offset, id)
  IN HoldEnvs([s1 EXCEPT !.envs = HeapAppendFrom(@, GlobalEnvironments(offset, s.envs.size), 1),
                         !.realms = Append(@, [intrinsics |-> intrinsics, globalEnv |-> s.envs.size + 3])])
\* The iframe element referrer policy, and the internal ancestor origins of a document with an origin in a container (HTML §3.1.3).
WebFramePolicy(s, container) ==
  IF container = Null THEN <<>> ELSE IF WebIsHtml(s, container, {N("iframe")}) THEN WebLower(WebAttrOr(s, container, N("referrerpolicy"), <<>>)) ELSE <<>>
WebAncestorsOf(s, container, policy, origin) ==
  LET parent == IF container = Null THEN 0 ELSE WebPageOfNode(s, container)
      above == NavOriginAt(s, parent)
      isMasked == policy = N("no-referrer") \/ (policy = N("same-origin") /\ ~NavSameOrigin(above, origin))
      list == <<above>> \o WebPageAt(s, parent).ancestors
  IN IF parent = 0 THEN <<>> ELSE WebWhole([i \in DOMAIN list |-> IF isMasked /\ (\A j \in 1..i : NavSameOrigin(list[j], above)) THEN NavOpaque(0) ELSE list[i]])
\* Opens a page with an about:blank document, and returns the new state and the page.
WebOpenPage(s, container, opener, name) ==
  LET s1 == WebNewRealm(s)
      id == Len(s1.realms)
      cell == WebPageCell(s1, id)
      \* A popup that escapes the sandbox has its opener's policies still, which may ask for one.
      given == IF container # Null THEN NavContainerFlags(s, container) ELSE IF "escape" \in WebPage(s).flags THEN WebPage(s).flags ELSE {}
      flags == IF container # Null THEN given ELSE given \cup CspFlags(WebPage(s).csp)
      origin == IF "origin" \in flags THEN NavOpaque(id) ELSE WebOriginUrl(s)
      s2 == SetO(s1, cell, [O(s1, cell) EXCEPT !.slots = [referring |-> WebPage(s).referring, embedder |-> WebPage(s).embedder, severing |-> SealInitial(s, opener), shadow |-> IF opener = Null THEN 0 ELSE WebPageAt(s, WebTopPage(s, s.realmId)).shadow, maker |-> IF opener = Null THEN Absent ELSE WebOriginUrl(s), nonce |-> SealFresh(s, container), demand |-> WebPage(s).demand, isProfiled |-> WebPage(s).isProfiled, ancestors |-> WebAncestorsOf(s, container, WebFramePolicy(s, container), origin), container |-> container, opener |-> opener, name |-> name, born |-> WebState(s).time, was |-> container, flags |-> flags, given |-> given, permitted |-> IF container = Null THEN WebProxy(s, s.realmId) ELSE Null, policy |-> PolicyFrom(s, container, WebParseUrl(N("about:blank"), Empty).url), csp |-> WebPage(s).csp, isOpened |-> container = Null,
                                                    group |-> IF container = Null /\ opener = Null THEN id ELSE WebPage(s).group, isKeyed |-> IF "origin" \in flags THEN TRUE ELSE WebPage(s).isKeyed,
                                                    isSecure |-> WebIsSecure(s), first |-> IF container = Null THEN 0 ELSE SelectSeq(WebHistoryOf(s), LAMBDA x : x.doc = WebPage(s).document)[1].step,
                                                    origin |-> IF "origin" \in flags THEN NavOpaque(id) ELSE WebPage(s).origin, tuple |-> IF "origin" \in flags THEN 0 - id ELSE WebPage(s).tuple,
                                                    served |-> [WebServedStart EXCEPT !.controller = IF "origin" \in flags THEN 0 ELSE WebPage(s).served.controller]] @@ WebPageStart])
      doc == WebNewPageDocument(EnterRealm(s2, id), N("about:blank"))
      base == WebBaseUrl(s, IF container = Null THEN WebPage(s).document ELSE O(s, container).slots.doc)
      referrer == IF (container = Null /\ opener = Null) \/ ~NetIsHttp(base) THEN <<>> ELSE WebWriteUrlWithout(base)
      html == WebUnder(SetSlots(doc.s, doc.v, [mode |-> "quirks", isComplete |-> TRUE, referrer |-> referrer]), doc.v, doc.v, N("html"))
      head == WebUnder(html.s, doc.v, html.v, N("head"))
      body == WebUnder(head.s, doc.v, html.v, N("body"))
  IN [s |-> NavLook(SetWebState(EnterRealm(UserGiven(SealGated(SealBuffers(IF WebIsSecure(s) THEN body.s ELSE WebHideSecure(body.s)))), s.realmId), [hasFrames |-> TRUE, hasForeign |-> TRUE])), v |-> id]
WebFrameOf(s, element) == LET slots == O(s, element).slots IN IF "frame" \in DOMAIN slots THEN slots.frame ELSE 0
\* The pages of the frames in a document's tree, in tree order.
WebFrames(s, doc) ==
  IF ~WebState(s).hasFrames THEN <<>>
  ELSE LET pages == ConcatMap(WebDescendants(s, doc), LAMBDA x : IF WebIs(s, x, "Element") THEN <<WebFrameOf(s, x)>> ELSE <<>>) IN SelectSeq(pages, LAMBDA page : page # 0)


\* The iframe and frame elements (§4.8.5).
WebConnectFrame(s, element) == WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> WebConnectFrameIn(t, element)]).s
WebConnectFrameIn(s, element) ==
  LET opened == WebOpenPage(s, element, Null, Str(WebAttrOr(s, element, N("name"), <<>>)))
      s1 == SetSlots(opened.s, element, [frame |-> opened.v])
  IN IF WebPageOfNode(s, element) = 0 THEN s ELSE WebProcessFrame(s1, element, TRUE)
WebProcessFrame(s, element, isFirst) ==
  LET id == WebFrameOf(s, element)
      isInline == WebIsHtml(s, element, {N("iframe")})
      srcdoc == IF isInline THEN WebAttrOrAbsent(s, element, N("srcdoc")) ELSE Absent
      src == WebAttrOr(s, element, N("src"), <<>>)
      parsed == IF src = <<>> THEN WebParseUrl(N("about:blank"), Empty) ELSE WebEncodingParse(s, O(s, element).slots.doc, src)
      url == IF parsed.ok THEN parsed.url ELSE WebParseUrl(N("about:blank"), Empty).url
      isBlank == url.scheme = N("about") /\ WebWritePath(url) = N("blank")
      blank == SetSlots(s, WebPageAt(s, id).document, [url |-> WebWriteUrl(url)])
      policy == WebLower(WebAttrOr(s, element, N("referrerpolicy"), <<>>))
      how == [NavPlain EXCEPT !.isReplacing = ~WebPageAt(s, id).isLoaded, !.isInsertion = isFirst, !.markup = srcdoc, !.policy = IF isInline /\ policy \in NetPolicies THEN policy ELSE <<>>]
      IsAbove(page) == WebWriteUrlWithout(WebDocumentUrl(s, WebPageAt(s, page).document)) = WebWriteUrlWithout(url) /\ url.scheme # N("about")
      isRepeated == \E page \in 1..Len(s.realms) : (page = s.realmId \/ NavIsAbove(s, page, s.realmId)) /\ ~WebPageAt(s, page).isClosed /\ IsAbove(page)
      isLazy == isInline /\ WebLower(WebAttrOr(s, element, N("loading"), <<>>)) = N("lazy") /\ NavCanScript(s)
      Go(t, to) == IF isLazy THEN ViewLazy(SetSlots(t, element, [resume |-> [url |-> to, how |-> how]]), element) ELSE NavGo(SetSlots(t, element, [resume |-> Absent]), id, to, how)
  IN IF srcdoc # Absent THEN Go(s, WebParseUrl(N("about:srcdoc"), Empty).url)
     ELSE IF isRepeated THEN s
     ELSE IF isBlank /\ isFirst THEN WebFire(blank, element, N("load")).s
     ELSE Go(s, url)
\* Goes on with a frame that waited to be near its viewport, which its page's load doesn't wait for.
WebFrameResume(s, element) ==
  LET resume == WebSlotOr(s, element, "resume", Absent)
      id == WebFrameOf(s, element)
      parent == WebPageOfNode(s, element)
      gone == NavGo(SetSlots(s, element, [resume |-> Absent]), id, resume.url, [resume.how EXCEPT !.isReplacing = ~WebPageAt(s, id).isLoaded])
  IN IF resume = Absent \/ id = 0 \/ parent = 0 THEN s ELSE SetWebPageAt(gone, parent, [delays |-> WebPageAt(gone, parent).delays \ {element}])
WebFrameChanged(s, element, local) ==
  LET id == WebFrameOf(s, element)
      isSource == local = N("srcdoc") \/ (local = N("src") /\ WebAttrOrAbsent(s, element, N("srcdoc")) = Absent)
  IN CASE id = 0 -> s
       [] local = N("loading") -> IF WebLower(WebAttrOr(s, element, N("loading"), <<>>)) = N("lazy") THEN s ELSE WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> WebFrameResume(t, element)]).s
       [] isSource -> WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> WebProcessFrame(t, element, FALSE)]).s
       [] OTHER -> s
WebFrameTold(s, element) ==
  LET untold == WebSlotOr(s, element, "untold", Absent)
      Tell(t) == [s |-> PerfResource(SetSlots(t, element, [untold |-> Absent]),
                          [url |-> WebWriteUrl(untold.url), initiator |-> N("iframe"), start |-> untold.start, response |-> WebNowNumber(t),
                           timing |-> [isShared |-> FALSE, status |-> 0, size |-> 0, content |-> <<>>, server |-> Absent]])]
  IN IF untold = Absent THEN s ELSE IF ~NetIsHttp(untold.url) THEN s ELSE WebInPage(s, WebPageOfNode(s, element), Tell).s
\* A frame's document has loaded.
WebFrameLoaded(s, element) ==
  LET id == WebPageOfNode(s, element)
      doc == WebPageAt(s, WebFrameOf(s, element)).document
      told == IF WebSlotOr(s, doc, "isMuted", FALSE) THEN s ELSE WebFrameTold(s, element)
      s1 == SetWebPageAt(told, id, [delays |-> WebPageAt(told, id).delays \ {element}])
      fired == WebFire(SetSlots(s1, doc, [isLoadRunning |-> TRUE]), element, N("load")).s
  IN IF WebSlotOr(s, doc, "isMuted", FALSE) THEN SetSlots(s1, doc, [isMuted |-> FALSE]) ELSE SetSlots(fired, doc, [isLoadRunning |-> FALSE])
\* Closes the pages of the frames among some nodes, and those inside them.
WebCloseFrames(s, nodes) ==
  IF nodes = <<>> THEN s ELSE IF WebSlotOr(s, Head(nodes), "guest", 0) # 0 THEN WebCloseFrames(PortalDiscard(s, Head(nodes)), Tail(nodes)) ELSE
  LET element == Head(nodes)
      id == IF WebIs(s, element, "Element") THEN WebFrameOf(s, element) ELSE 0
      parent == WebPageOfNode(s, element)
      ended == IF id = 0 THEN s ELSE WebInPage(SetSlots(s, element, [frame |-> 0]), id, LAMBDA t : [s |-> NaviEnd(t)]).s
      s1 == IF id = 0 THEN s ELSE IF WebPageAt(ended, id).isClosed THEN ended ELSE WebClosePage(ended, id)
  IN WebCloseFrames(IF id = 0 \/ parent = 0 THEN s1 ELSE SetWebPageAt(s1, parent, [delays |-> WebPageAt(s1, parent).delays \ {element}]), Tail(nodes))
WebClosePage(s, id) ==
  LET doc == WebPageAt(s, id).document
      halted == WebFold(LAMBDA t, timer : IF timer.page = id /\ timer.task.kind = "scroll" THEN IF timer.task.glide = Absent THEN t ELSE ViewHalt(t, timer.task.glide) ELSE t, s, WebState(s).tasks)
      s0 == WebFold(LAMBDA t, x : InsertionFail(t, x, "InvalidStateError"), IF WebPageAt(s, id).deeds.list = <<>> THEN halted ELSE DeedsHidden(halted, id), WebSlotOr(s, doc, "insertions", <<>>))
      s1 == WebLeaveWorkers(IdbLeave(LockClose(CaptureLeave(PayLeave(IdpLeave(WalletLeave(WebCloseFrames(s0, WebIncludingDescendants(s0, doc)), id), id), id), id), id), id), id)
  IN SetSlots(SetWebPageAt(WebForsake(BlobForsake(s1, id), id), id, [isClosed |-> TRUE, container |-> Null, was |-> IF WebPageAt(s, id).container = Null THEN WebPageAt(s, id).was ELSE WebPageAt(s, id).container]), doc, [page |-> 0])
WebFrameDocument(s, this) == LET id == WebFrameOf(s, this) IN Ok(s, IF id = 0 THEN Null ELSE IF NavIsNear(s, WebPageOfNode(s, this), id) THEN WebPageAt(s, id).document ELSE Null)
WebFrameWindow(s, this) == LET id == WebFrameOf(s, this) IN Ok(s, IF id = 0 THEN Null ELSE WebWindowAt(s, id))
HTMLIFrameElement_get_contentDocument(s, this) == WebFrameDocument(s, this)
HTMLIFrameElement_get_contentWindow(s, this) == WebFrameWindow(s, this)
HTMLFrameElement_get_contentDocument(s, this) == WebFrameDocument(s, this)
HTMLFrameElement_get_contentWindow(s, this) == WebFrameWindow(s, this)
HTMLIFrameElement_get_srcdoc(s, this) == Ok(s, Str(WebAttrOr(s, this, N("srcdoc"), <<>>)))
HTMLIFrameElement_set_srcdoc(s, this, v) == TrustThen(s, WebHomeOf(s, this), "TrustedHTML", v, N("HTMLIFrameElement srcdoc"), LAMBDA t, text : WebSetText(t, this, N("srcdoc"), text.value))

\* A Window's relations to others (§7.2.2).
WebParentPage(s, id) == LET container == WebPageAt(s, id).container IN IF container = Null THEN id ELSE WebPageOfNode(s, container)
WebTopPage(s, id) == IF WebParentPage(s, id) = id THEN id ELSE WebTopPage(s, WebParentPage(s, id))
Window_get_window(s, this) == Ok(s, WebProxy(s, s.realmId))
Window_get_self(s, this) == Ok(s, WebProxy(s, s.realmId))
Window_get_frames(s, this) == Ok(s, WebProxy(s, s.realmId))
Window_get_parent(s, this) == Ok(s, IF WebPage(s).isClosed THEN Null ELSE WebWindowAt(s, WebParentPage(s, s.realmId)))
Window_get_top(s, this) == Ok(s, IF WebPage(s).isClosed THEN Null ELSE WebWindowAt(s, WebTopPage(s, s.realmId)))
Window_get_frameElement(s, this) ==
  LET container == WebPage(s).container IN Ok(s, IF container = Null THEN Null ELSE IF NavIsNear(s, WebCallingPage(s), WebPageOfNode(s, container)) THEN container ELSE Null)
Window_get_length(s, this) == Ok(s, IntV(Len(WebFrames(s, WebPage(s).document))))
Window_get_name(s, this) == Ok(s, IF WebPage(s).isClosed THEN EmptyStr ELSE WebPage(s).name)
Window_set_name(s, this, v) == Ok(IF WebPage(s).isClosed THEN s ELSE SetWebPage(s, [name |-> v]), Undefined)
Window_get_opener(s, this) ==
  LET opener == WebPage(s).opener IN Ok(s, IF opener = Null \/ WebPage(s).isClosed THEN Null ELSE IF WebPageAt(s, WebPageOf(s, opener)).isClosed THEN Null ELSE opener)
Window_set_opener(s, this, v) ==
  IF v = Null THEN Ok(SetWebPageAt(s, WebHomeOfWindow(s, this), [opener |-> Null]), Undefined) ELSE WebDone(DefinePropertyOrThrow(s, this, SV("opener"), DataDesc(v, TRUE, TRUE, TRUE)))
