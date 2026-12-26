\* Portals. A page's portalled is "none", "portal" or "orphaned", and porter is the portal element that embeds it, whose slot guest has the page.
\* An element's slot awaited is the request to activate that waits for the guest's first document. A portal page opens and closes as a window does,
\* but none of its scripts can reach its host. A page is discarded, not unloaded, where its portal goes away.
PortalOf(s, element) ==
  LET id == WebSlotOr(s, element, "guest", 0) IN IF id = 0 THEN 0 ELSE IF WebPageAt(s, id).isClosed \/ WebPageAt(s, id).porter # element THEN 0 ELSE id
PortalTask(s, id, task) == WebInPage(s, id, LAMBDA t : WebAddTimer(t, PosZero, task @@ [kind |-> "device"])).s
PortalRefuse(s, element, request) ==
  LET home == WebHomeOf(s, element) IN
  IF request.promise = Null THEN s ELSE WebInPage(s, home, LAMBDA t : [s |-> DeviceRefusal(t, request.promise, "InvalidStateError")]).s
PortalDiscard(s, element) ==
  LET id == PortalOf(s, element)
      awaited == WebSlotOr(s, element, "awaited", Absent)
      freed == SetSlots(s, element, [guest |-> 0, awaited |-> Absent])
      ended == WebInPage(freed, id, LAMBDA t : [s |-> NaviEnd(t)]).s
      closed == IF WebPageAt(ended, id).isClosed THEN ended ELSE WebClosePage(ended, id)
  IN IF id = 0 THEN freed ELSE IF awaited = Absent THEN closed ELSE PortalRefuse(closed, element, awaited)
PortalMay(s, element) ==
  LET doc == O(s, element).slots.doc
      id == WebPageOfNode(s, element)
      page == WebPageAt(s, id)
  IN IF id = 0 THEN FALSE
     ELSE page.container = Null /\ page.flags = {} /\ NetIsHttp(WebDocumentUrl(s, doc)) /\ (WebIsConnected(s, element) \/ WebSlotOr(s, element, "isLent", FALSE))
\* Sets the source URL of a portal element, whose page has the element's page as its current one.
PortalSourceIn(s, element) ==
  LET closed == PortalDiscard(s, element)
      parsed == WebEncodingParse(s, O(s, element).slots.doc, WebAttrOr(s, element, N("src"), <<>>))
      opened == WebOpenPage(closed, Null, Null, EmptyStr)
      noted == SetSlots(SetWebPageAt(opened.s, opened.v, [portalled |-> "portal", porter |-> element]), element, [guest |-> opened.v])
      policy == WebLower(WebAttrOr(s, element, N("referrerpolicy"), <<>>))
  IN IF WebAttrOr(s, element, N("src"), <<>>) = <<>> \/ ~parsed.ok THEN closed ELSE IF ~NetIsHttp(parsed.url) THEN closed
     ELSE NavGo(noted, opened.v, parsed.url, [NavPlain EXCEPT !.isReplacing = TRUE, !.policy = IF policy \in NetPolicies THEN policy ELSE <<>>])
PortalSource(s, element) == IF PortalMay(s, element) THEN WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> PortalSourceIn(t, element)]).s ELSE s
PortalConnect(s, element) == IF PortalOf(s, element) # 0 THEN s ELSE PortalSource(s, element)
\* A document of a portal's page has loaded, or its page has got a document, or an answer that a portal can't show.
PortalLoaded(s) == IF WebPage(s).portalled = "portal" /\ WebPage(s).porter # Null THEN WebFire(s, WebPage(s).porter, N("load")).s ELSE s
PortalShown(s) ==
  LET element == WebPage(s).porter
      awaited == WebSlotOr(s, element, "awaited", Absent)
  IN IF element = Null THEN s ELSE IF awaited = Absent \/ WebPage(s).isInitial THEN s ELSE PortalGo(s, element, awaited)
PortalStay(s) == IF WebPage(s).isInitial /\ WebPage(s).porter # Null THEN PortalDiscard(s, WebPage(s).porter) ELSE s

\* Activation. A request is [promise, message, origin], whose promise may be Null, and whose message is Absent where the page gives none.
PortalAsk(s, element, request) ==
  LET guest == PortalOf(s, element) IN IF WebPageAt(s, guest).isInitial THEN SetSlots(s, element, [awaited |-> request]) ELSE PortalGo(s, element, request)
PortalGo(s, element, request) ==
  LET guest == PortalOf(s, element)
      host == WebPageOfNode(s, element)
      freed == SetSlots(s, element, [guest |-> 0, awaited |-> Absent])
      parted == SetWebPageAt(SetWebPageAt(freed, guest, [porter |-> Null, bounds |-> WebPageAt(s, host).bounds]), host, [portalled |-> "orphaned"])
  IN IF guest = 0 \/ host = 0 THEN PortalRefuse(s, element, request) ELSE IF WebPageAt(s, host).portalled # "none" THEN PortalRefuse(s, element, request)
     ELSE PortalTask(parted, guest, [step |-> "portalGo", from |-> host, request |-> request])
PortalActivated(s, task) ==
  LET here == s.realmId
      request == task.request
      front == ShowWindow(FocusFront(SetWebPage(s, [portalled |-> "none"]), here), task.from, TRUE)
      isNear == request.message # Absent /\ NavSameOrigin(request.origin, WebOriginUrl(s))
      read == IF isNear THEN WebDeserializeWith(front, request.message) ELSE Ok(front, Null)
      data == IF ~isNear \/ IsAbrupt(read) THEN Null ELSE Val(read).value
      made == WebCreateEvent(read.s, "PortalActivateEvent", N("portalactivate"), [data |-> data])
      event == SetSlots(made.s, made.v, [predecessor |-> task.from, successor |-> here, promise |-> request.promise])
      told == WebDispatch(event, made.v, Intrinsic(event, "GlobalObject"), FALSE).s
      element == WebSlotOr(told, made.v, "adopted", Null)
      settled == SetSlots(told, element, [isLent |-> FALSE])
      resolved == IF request.promise = Null THEN told ELSE WebInPage(told, task.from, LAMBDA t : [s |-> DeviceAfter(t, request.promise, Undefined)]).s
  IN IF element = Null THEN DockShut(resolved, task.from) ELSE IF PortalMay(settled, element) THEN settled ELSE PortalDiscard(settled, element)
PortalActivateEvent_adoptPredecessor(s, this, a) ==
  LET from == WebSlotOr(s, this, "predecessor", 0)
      promise == WebSlotOr(s, this, "promise", Null)
      made == WebInPage(s, WebSlotOr(s, this, "successor", s.realmId), LAMBDA t : WebNewHtml(t, WebPage(t).document, N("portal")))
      lent == SetSlots(SetSlots(made.s, this, [adopted |-> made.v]), made.v, [isLent |-> TRUE, guest |-> from])
      bound == PortalTask(SetWebPageAt(lent, from, [porter |-> made.v]), from, [step |-> "portalBound"])
  IN IF from = 0 THEN WebThrow(s, "InvalidStateError") ELSE IF WebSlotOr(s, this, "adopted", Null) # Null \/ WebPageAt(s, from).isClosed THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(IF promise = Null THEN bound ELSE WebInPage(bound, from, LAMBDA t : [s |-> DeviceAfter(t, promise, Undefined)]).s, made.v)
PortalBound(s) == IF WebPage(s).portalled = "orphaned" THEN SetWebPage(s, [portalled |-> "portal"]) ELSE s
\* A click on a portal activates it as its method does, without a promise.
PortalPress(s, element) ==
  IF PortalOf(s, element) = 0 \/ WebPageOfNode(s, element) = 0 THEN s ELSE IF WebPageAt(s, WebPageOfNode(s, element)).portalled # "none" THEN s
  ELSE PortalAsk(s, element, [promise |-> Null, message |-> Absent, origin |-> NavOriginAt(s, WebPageOfNode(s, element))])
HTMLPortalElement_activate(s, this, a) ==
  LET host == WebPageOfNode(s, this)
      message == WebSerializeWith(s, WebFieldOr(a[1], "data", Undefined), WebTransferOf(a[1]))
      promise == StreamNewPromise(message.s)
  IN IF PortalOf(s, this) = 0 \/ host = 0 THEN WebThrow(s, "InvalidStateError") ELSE IF WebPageAt(s, host).portalled # "none" \/ WebSlotOr(s, this, "awaited", Absent) # Absent THEN WebThrow(s, "InvalidStateError")
     ELSE IF IsAbrupt(message) THEN message ELSE Ok(PortalAsk(promise.s, this, [promise |-> promise.v, message |-> Val(message), origin |-> NavOriginAt(s, host)]), promise.v)
HTMLPortalElement_get_referrerPolicy(s, this) == LET policy == WebLower(WebAttrOr(s, this, N("referrerpolicy"), <<>>)) IN Ok(s, Str(IF policy \in NetPolicies THEN policy ELSE <<>>))
HTMLPortalElement_set_referrerPolicy(s, this, v) == WebSetText(s, this, N("referrerpolicy"), v.value)

\* Messages, which only pages of one origin get. The host's go to the guest's PortalHost, and the guest's to the element.
PortalSay(s, id, from, a, isToHost) ==
  LET message == WebSerializeWith(s, a[1], WebTransferOf(a[2])) IN
  IF IsAbrupt(message) THEN message ELSE Ok(PortalTask(message.s, id, [step |-> "portalSay", message |-> Val(message), origin |-> NavOriginAt(s, from), isToHost |-> isToHost]), Undefined)
PortalHeard(s, task) ==
  LET host == PortalHostOf(s, s.realmId)
      Tell(t, target) == WebFireMessage(t, target, task.message, [origin |-> Str(WebWriteOrigin(task.origin)), source |-> target])
  IN IF ~NavSameOrigin(task.origin, WebOriginUrl(s)) THEN s ELSE IF task.isToHost = Null THEN Tell(host.s, Val(host)) ELSE IF WebPageOfNode(s, task.isToHost) # s.realmId THEN s ELSE Tell(s, task.isToHost)
HTMLPortalElement_postMessage(s, this, a) ==
  LET guest == PortalOf(s, this) IN IF guest = 0 THEN WebThrow(s, "InvalidStateError") ELSE PortalSay(s, guest, WebHomeOf(s, this), a, Null)
PortalHostOf(s, id) == WebSame(s, WebPageAt(s, id).document, "porthole", "PortalHost", DeviceTarget @@ [realm |-> id])
PortalHost_postMessage(s, this, a) ==
  LET id == WebHomeOf(s, this)
      page == WebPageAt(s, id)
  IN IF page.isClosed \/ page.portalled # "portal" \/ page.porter = Null THEN WebThrow(s, "InvalidStateError") ELSE PortalSay(s, WebPageOfNode(s, page.porter), id, a, page.porter)
Window_get_portalHost(s, this) == IF WebPage(s).isClosed \/ WebPage(s).portalled # "portal" THEN Ok(s, Null) ELSE PortalHostOf(s, s.realmId)
