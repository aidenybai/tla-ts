\* Events (DOM §2). An event's slots hold its flags, its path while it's dispatched, and init, the
\* values that its other attributes were initialized to, by name. A target's slot listeners holds its
\* event listener list, whose id is unique, so that a listener has been removed where the list no
\* longer has its id. Its slot handlers maps a type to an event handler's value and listener's id.
WebListeners(s, v) == LET slots == O(s, v).slots IN IF "listeners" \in DOMAIN slots THEN slots.listeners ELSE <<>>
WebHandlers(s, v) == LET slots == O(s, v).slots IN IF "handlers" \in DOMAIN slots THEN slots.handlers ELSE <<>>
WebNextId(s) == LET id == WebState(s).sequence + 1 IN [s |-> SetWebState(s, [sequence |-> id]), v |-> id]

WebEventSlots(type, init, isTrusted, time) ==
  LET Flag(name) == name \in DOMAIN init /\ init[name] = True IN
  [type |-> type, target |-> Null, related |-> IF "relatedTarget" \in DOMAIN init THEN init["relatedTarget"] ELSE Null,
   current |-> Null, phase |-> 0, path |-> <<>>, isStopped |-> FALSE, isStoppedNow |-> FALSE, isCanceled |-> FALSE,
   isPassive |-> FALSE, isComposed |-> Flag("composed"), isInitialized |-> TRUE, isDispatched |-> FALSE,
   isTrusted |-> isTrusted, time |-> time, bubbles |-> Flag("bubbles"), cancelable |-> Flag("cancelable"), init |-> init]
\* The constructor steps of Event and of the interfaces that inherit from it.
WebEventNew(s, this, a) ==
  LET ticked == WebClockTick(s) IN Ok(SetSlots(ticked, this, WebEventSlots(a[1].value, a[2], FALSE, WebNowNumber(ticked))), this)
\* Creates an event with some attributes initialized, and returns the new state and the event.
WebCreateEvent(s, interface, type, fields) ==
  LET d == WebConvertDictionary(s, Undefined, WebDictionaries[IF interface \in DOMAIN WebEventInits THEN WebEventInits[interface] ELSE "EventInit"], 1, <<>>)
      init == fields @@ (IF IsAbrupt(d) THEN <<>> ELSE Val(d))
      time == IF "actedAt" \in DOMAIN fields THEN PerfClocked(s, fields.actedAt) ELSE WebNowNumber(s)
  IN WebAlloc(d.s, interface, WebEventSlots(type, init, TRUE, time))
\* Fires an event at a target (§2.10). The value is False where the event was canceled.
WebFireWith(s, target, interface, type, fields) ==
  WebInPage(s, IF WebIsNode(s, target) THEN WebPageOfNode(s, target) ELSE IF WebPageOf(s, target) # 0 THEN WebPageOf(s, target) ELSE WebHomeOf(s, target), LAMBDA t :
    LET e == WebCreateEvent(t, interface, type, fields) IN WebDispatch(e.s, e.v, target, FALSE))
WebFire(s, target, type) == WebFireWith(s, target, "Event", type, <<>>)

\* The getter of an attribute that an event's dictionary initializes.
WebEventGet(s, this, name, missing) ==
  LET init == O(s, this).slots.init IN Ok(s, IF name \in DOMAIN init THEN init[name] ELSE missing)
MouseEvent_get_relatedTarget(s, this) == Ok(s, O(s, this).slots.related)
FocusEvent_get_relatedTarget(s, this) == Ok(s, O(s, this).slots.related)
Event_get_type(s, this) == Ok(s, Str(O(s, this).slots.type))
Event_get_target(s, this) == Ok(s, O(s, this).slots.target)
Event_get_srcElement(s, this) == Ok(s, O(s, this).slots.target)
Event_get_currentTarget(s, this) == Ok(s, O(s, this).slots.current)
Event_get_eventPhase(s, this) == Ok(s, IntV(O(s, this).slots.phase))
Event_get_bubbles(s, this) == Ok(s, Bool(O(s, this).slots.bubbles))
Event_get_cancelable(s, this) == Ok(s, Bool(O(s, this).slots.cancelable))
Event_get_composed(s, this) == Ok(s, Bool(O(s, this).slots.isComposed))
Event_get_isTrusted(s, this) == Ok(s, Bool(O(s, this).slots.isTrusted))
Event_get_timeStamp(s, this) == Ok(TourRead(s, "an event's time"), Num(O(s, this).slots.time))
Event_get_defaultPrevented(s, this) == Ok(s, Bool(O(s, this).slots.isCanceled))
Event_get_returnValue(s, this) == Ok(s, Bool(~O(s, this).slots.isCanceled))
Event_get_cancelBubble(s, this) == Ok(s, Bool(O(s, this).slots.isStopped))
Event_set_cancelBubble(s, this, v) == Ok(IF v = True THEN SetSlots(s, this, [isStopped |-> TRUE]) ELSE s, Undefined)
Event_set_returnValue(s, this, v) == Ok(IF v = False THEN WebCancel(s, this) ELSE s, Undefined)
Event_stopPropagation(s, this, a) == Ok(SetSlots(s, this, [isStopped |-> TRUE]), Undefined)
Event_stopImmediatePropagation(s, this, a) ==
  Ok(SetSlots(s, this, [isStopped |-> TRUE, isStoppedNow |-> TRUE]), Undefined)
\* Sets the canceled flag.
WebCancel(s, event) ==
  LET slots == O(s, event).slots IN
  IF slots.cancelable /\ ~slots.isPassive THEN SetSlots(s, event, [isCanceled |-> TRUE]) ELSE s
Event_preventDefault(s, this, a) == Ok(WebCancel(s, this), Undefined)
WebInitEvent(s, event, type, bubbles, cancelable, fields) ==
  LET init == O(s, event).slots.init IN
  SetSlots(s, event, [isInitialized |-> TRUE, isStopped |-> FALSE, isStoppedNow |-> FALSE, isCanceled |-> FALSE, isTrusted |-> FALSE,
                      target |-> Null, type |-> type, bubbles |-> Truthy(bubbles), cancelable |-> Truthy(cancelable),
                      init |-> fields @@ init])
Event_initEvent(s, this, a) ==
  Ok(IF O(s, this).slots.isDispatched THEN s ELSE WebInitEvent(s, this, a[1].value, a[2], a[3], <<>>), Undefined)
CustomEvent_initCustomEvent(s, this, a) ==
  Ok(IF O(s, this).slots.isDispatched THEN s ELSE WebInitEvent(s, this, a[1].value, a[2], a[3], [detail |-> a[4]]), Undefined)

\* composedPath(): the targets that the current one may see, given how many closed trees hide each.
Event_composedPath(s, this, a) ==
  LET path == O(s, this).slots.path
      current == O(s, this).slots.current
  IN IF path = <<>> THEN CreateArrayFromList(s, <<>>) ELSE
     LET found == WebHiddenLevel(path, current, Len(path), 0)
         before == WebPathBefore(path, found.index - 1, found.level, found.level, <<>>)
         after == WebPathAfter(path, found.index + 1, found.level, found.level, <<>>)
     IN CreateArrayFromList(s, before \o <<current>> \o after)
WebHiddenLevel(path, current, i, level) ==
  IF i = 0 THEN [index |-> 1, level |-> level] ELSE
  LET inner == IF path[i].isClosedRoot THEN level + 1 ELSE level IN
  IF path[i].target = current THEN [index |-> i, level |-> inner]
  ELSE WebHiddenLevel(path, current, i - 1, IF path[i].isClosedSlot THEN inner - 1 ELSE inner)
WebPathBefore(path, i, level, most, acc) ==
  IF i = 0 THEN acc ELSE
  LET inner == IF path[i].isClosedRoot THEN level + 1 ELSE level
      seen == IF inner <= most THEN <<path[i].target>> \o acc ELSE acc
      outer == IF path[i].isClosedSlot THEN inner - 1 ELSE inner
  IN WebPathBefore(path, i - 1, outer, IF path[i].isClosedSlot /\ outer < most THEN outer ELSE most, seen)
WebPathAfter(path, i, level, most, acc) ==
  IF i > Len(path) THEN acc ELSE
  LET inner == IF path[i].isClosedSlot THEN level + 1 ELSE level
      seen == IF inner <= most THEN Append(acc, path[i].target) ELSE acc
      outer == IF path[i].isClosedRoot THEN inner - 1 ELSE inner
  IN WebPathAfter(path, i + 1, outer, IF path[i].isClosedRoot /\ outer < most THEN outer ELSE most, seen)

\* Event targets (§2.7).
EventTarget_new(s, this, a) == Ok(s, this)
WebFlattenOptions(options) ==
  IF options = Absent THEN FALSE ELSE IF "type" \in DOMAIN options THEN options = True ELSE options["capture"] = True
WebListener(type, callback, options) ==
  LET isDictionary == options # Absent /\ "type" \notin DOMAIN options
      Read(name, missing) == IF isDictionary /\ name \in DOMAIN options THEN options[name] ELSE missing
  IN [type |-> type, callback |-> callback, capture |-> WebFlattenOptions(options), passive |-> Read("passive", Null),
      once |-> Read("once", False) = True, signal |-> Read("signal", Null)]
\* The default passive value.
WebIsPassive(s, type, target) ==
  type \in {N("touchstart"), N("touchmove"), N("wheel"), N("mousewheel")} /\
  (WebIs(s, target, "Window") \/
   (WebIsNode(s, target) /\
    LET doc == IF WebIs(s, target, "Document") THEN target ELSE O(s, target).slots.doc
    IN target \in {doc, WebDocumentElement(s, doc), WebBody(s, doc)}))
\* Whether a listener that may cancel an event of a type hears it at a target or above.
WebHears(s, target, type) ==
  LET above == IF ~WebIsNode(s, target) THEN Null ELSE IF WebIs(s, target, "Document") THEN IF WebIsActive(s, target) THEN WebWindowAt(s, WebPageOf(s, target)) ELSE Null ELSE WebFlatParent(s, target)
  IN IF target = Null THEN FALSE ELSE (\E listener \in Range(WebListeners(s, target)) : listener.type = type /\ ~listener.passive) \/ WebHears(s, above, type)
\* Adds an event listener, and returns the new state and the listener's id.
WebAddListener(s, target, listener) ==
  LET id == WebNextId(s) IN
  IF listener.callback = Null \/ (listener.signal # Null /\ WebIsAborted(id.s, listener.signal)) THEN id ELSE
  LET known == WebListeners(id.s, target)
      added == [listener EXCEPT !.passive = IF @ = Null THEN WebIsPassive(id.s, listener.type, target) ELSE @ = True] @@ [id |-> id.v, from |-> WebCallingPage(s)]
      isKnown == \E i \in DOMAIN known : known[i].type = listener.type /\ known[i].callback = listener.callback
                                         /\ known[i].capture = listener.capture
      s1 == IF isKnown THEN id.s ELSE SetSlots(id.s, target, [listeners |-> Append(known, added)])
      s2 == IF listener.type = N("resize") THEN ViewWatch(s1) ELSE IF listener.type = N("pagereveal") THEN SwapAwait(s1) ELSE IF listener.type \in OrientNames THEN OrientSoon(s1, WebHomeOf(s1, target), listener.type)
            ELSE IF listener.type \in {N("scroll"), N("scrollend"), N("scrollsnapchange"), N("scrollsnapchanging")} /\ WebPageOfTarget(s1, target) # 0 THEN SnapWatch(s1, WebPageAt(s1, WebPageOfTarget(s1, target)).document) ELSE s1
  IN [s |-> IF listener.signal = Null THEN s2 ELSE WebAddAbort(s2, listener.signal, [kind |-> "listener", target |-> target, id |-> id.v]),
      v |-> id.v]
WebRemoveListener(s, target, id) ==
  SetSlots(s, target, [listeners |-> SelectSeq(WebListeners(s, target), LAMBDA listener : listener.id # id)])
EventTarget_addEventListener(s, this, a) ==
  Ok(WebAddListener(s, this, WebListener(a[1].value, a[2], a[3])).s, Undefined)
EventTarget_removeEventListener(s, this, a) ==
  LET known == WebListeners(s, this)
      capture == WebFlattenOptions(a[3])
      found == {i \in DOMAIN known : known[i].type = a[1].value /\ known[i].callback = a[2] /\ known[i].capture = capture}
  IN Ok(IF found = {} THEN s ELSE WebRemoveListener(s, this, known[CHOOSE i \in found : TRUE].id), Undefined)
EventTarget_dispatchEvent(s, this, a) ==
  LET slots == O(s, a[1]).slots IN
  IF slots.isDispatched \/ ~slots.isInitialized THEN WebThrow(s, "InvalidStateError")
  ELSE WebDispatch(SetSlots(s, a[1], [isTrusted |-> FALSE]), a[1], this, FALSE)

\* A target's get the parent algorithm.
WebEventParent(s, target, event) ==
  CASE ~WebIsNode(s, target) -> IdbParent(s, target)
    [] WebIsShadowRoot(s, target) ->
         LET slots == O(s, event).slots IN
         IF ~slots.isComposed /\ WebIsNode(s, slots.path[1].target) /\ WebRoot(s, slots.path[1].target) = target THEN Null
         ELSE WebLink(s, target, "host")
    [] WebIs(s, target, "Document") ->
         IF O(s, event).slots.type = N("load") \/ ~WebIsActive(s, target) THEN Null ELSE WebWindowAt(s, WebPageOf(s, target))
    [] OTHER -> LET slot == WebLink(s, target, "assigned") IN IF slot # Null THEN slot ELSE WebLink(s, target, "parent")

WebPathItem(s, target, adjusted, related, isClosedSlot) ==
  [target |-> target, isInShadow |-> WebIsNode(s, target) /\ WebIsShadowRoot(s, WebRoot(s, target)), adjusted |-> adjusted,
   related |-> related, isClosedRoot |-> WebIsShadowRoot(s, target) /\ O(s, target).slots.mode = "closed", isClosedSlot |-> isClosedSlot]
\* The dispatch algorithm (§2.9). The value is False where the event was canceled.
WebDispatchTo(s, event, target, isOverridden) ==
  LET start == O(s, event).slots
      related == WebRetarget(s, start.related, target)
      s1 == SetSlots(s, event, [isDispatched |-> TRUE])
  IN IF target = related /\ target # start.related THEN WebDispatchEnd(s1, event, Null, FALSE) ELSE
     LET adjusted == IF isOverridden THEN WebPageAt(s1, WebPageOf(s1, target)).document ELSE target
         isActivation == WebIs(s1, event, "MouseEvent") /\ start.type = N("click")
         activation == IF isActivation /\ WebHasActivation(s1, target) THEN target ELSE Null
         first == WebPathItem(s1, target, adjusted, related, FALSE)
         s2 == SetSlots(s1, event, [path |-> <<first>>])
         built == WebBuildPath(s2, event, target, WebEventParent(s2, target, event), WebLink(s2, target, "assigned") # Null,
                               isActivation, activation, <<first>>)
         last == WebLastAdjusted(built.path, Len(built.path))
         IsHidden(v) == WebIsNode(s2, v) /\ WebIsShadowRoot(s2, WebRoot(s2, v))
         isCleared == IsHidden(last.adjusted) \/ IsHidden(last.related)
         s3 == SetSlots(s2, event, [path |-> built.path])
         s4 == IF built.activation = Null THEN s3 ELSE WebPreActivate(s3, built.activation)
         s5 == WebInvokeDown(s4, event, built.path, Len(built.path))
     IN WebDispatchEnd(DeedAimed(WebInvokeUp(s5, event, built.path, 1), event, last.adjusted), event, built.activation, isCleared)
\* The path from a parent up. isSlotted is whether the target below is assigned to parent, a slot.
WebBuildPath(s, event, target, parent, isSlotted, isActivation, activation, path) ==
  IF parent = Null THEN [path |-> path, activation |-> activation] ELSE
  LET root == IF isSlotted THEN WebRoot(s, parent) ELSE Null
      isClosedSlot == isSlotted /\ WebIsShadowRoot(s, root) /\ O(s, root).slots.mode = "closed"
      isNextSlotted == WebIsNode(s, parent) /\ WebLink(s, parent, "assigned") # Null
      related == WebRetarget(s, O(s, event).slots.related, parent)
      isInTree == ~WebIsNode(s, parent) \/
                  (WebIsNode(s, parent) /\ WebIsNode(s, target) /\ WebIsIncludingAncestor(s, WebRoot(s, target), parent))
      Active(isAllowed) ==
        IF isActivation /\ activation = Null /\ isAllowed /\ WebHasActivation(s, parent) THEN parent ELSE activation
      Up(nextTarget, nextActivation, item) ==
        WebBuildPath(s, event, nextTarget, WebEventParent(s, parent, event), isNextSlotted, isActivation, nextActivation, Append(path, item))
  IN CASE isInTree -> Up(target, Active(O(s, event).slots.bubbles), WebPathItem(s, parent, Null, related, isClosedSlot))
       [] ~isInTree /\ parent = related -> [path |-> path, activation |-> activation]
       [] OTHER -> Up(parent, Active(TRUE), WebPathItem(s, parent, parent, related, isClosedSlot))
WebLastAdjusted(path, i) == IF path[i].adjusted # Null THEN path[i] ELSE WebLastAdjusted(path, i - 1)

WebInvokeDown(s, event, path, i) ==
  IF i = 0 THEN s
  ELSE LET s1 == SetSlots(s, event, [phase |-> IF path[i].adjusted # Null THEN 2 ELSE 1])
       IN WebInvokeDown(WebInvoke(s1, event, path, i, TRUE), event, path, i - 1)
WebInvokeUp(s, event, path, i) ==
  IF i > Len(path) THEN s
  ELSE IF path[i].adjusted = Null /\ ~O(s, event).slots.bubbles THEN WebInvokeUp(s, event, path, i + 1)
  ELSE LET s1 == SetSlots(s, event, [phase |-> IF path[i].adjusted # Null THEN 2 ELSE 3])
       IN WebInvokeUp(WebInvoke(s1, event, path, i, FALSE), event, path, i + 1)
WebDispatchEnd(s, event, activation, isCleared) ==
  LET s1 == SetSlots(s, event, [phase |-> 0, current |-> Null, path |-> <<>>, isDispatched |-> FALSE, isStopped |-> FALSE,
                                isStoppedNow |-> FALSE])
      s2 == IF isCleared THEN SetSlots(s1, event, [target |-> Null, related |-> Null]) ELSE s1
      isCanceled == O(s2, event).slots.isCanceled
      s3 == CASE activation = Null -> s2
              [] isCanceled -> WebCanceledActivate(s2, activation)
              [] OTHER -> WebActivate(s2, activation, event)
  IN Ok(s3, Bool(~O(s3, event).slots.isCanceled))

WebLegacyTypes ==
  (N("animationend") :> N("webkitAnimationEnd")) @@ (N("animationiteration") :> N("webkitAnimationIteration")) @@
  (N("animationstart") :> N("webkitAnimationStart")) @@ (N("transitionend") :> N("webkitTransitionEnd"))
\* Invokes the listeners of the path's item at i.
WebInvoke(s, event, path, i, isCapturing) ==
  LET item == path[i]
      s1 == SetSlots(s, event, [target |-> WebLastAdjusted(path, i).adjusted, related |-> item.related])
  IN IF O(s1, event).slots.isStopped THEN s1 ELSE
     LET s2 == SetSlots(s1, event, [current |-> item.target])
         listeners == WebListeners(s2, item.target)
         type == O(s2, event).slots.type
         isTrusted == O(s2, event).slots.isTrusted
         ran == WebInvokeEach(s2, event, listeners, 1, isCapturing, item, FALSE)
         r == IF isCapturing \/ WebState(ran.s).smils = <<>> THEN ran ELSE [ran EXCEPT !.s = SmilHeard(ran.s, item.target, type)]
     IN IF r.isFound \/ ~isTrusted \/ type \notin DOMAIN WebLegacyTypes THEN r.s ELSE
        LET legacy == SetSlots(r.s, event, [type |-> WebLegacyTypes[type]])
        IN SetSlots(WebInvokeEach(legacy, event, listeners, 1, isCapturing, item, FALSE).s, event, [type |-> type])
\* The page of a target's relevant global object, which for a node is that of its document.
WebPageOfTarget(s, target) ==
  LET owner == IF WebIsNode(s, target) THEN O(s, target).slots.doc ELSE target
      page == WebPageOf(s, owner)
  IN IF page = 0 THEN WebHomeOf(s, owner) ELSE page
WebIsShut(s, id) == WebPageAt(s, id).isClosed /\ WebPageAt(s, id).worker = Absent
WebInvokeEach(s, event, listeners, i, isCapturing, item, isFound) ==
  IF i > Len(listeners) THEN [s |-> s, isFound |-> isFound] ELSE
  LET listener == listeners[i]
      now == WebListeners(s, item.target)
      isMatching == listener.type = O(s, event).slots.type /\ \E j \in DOMAIN now : now[j].id = listener.id
  IN IF ~isMatching THEN WebInvokeEach(s, event, listeners, i + 1, isCapturing, item, isFound)
     ELSE IF listener.capture # isCapturing THEN WebInvokeEach(s, event, listeners, i + 1, isCapturing, item, TRUE) ELSE
     LET s1 == IF listener.once THEN WebRemoveListener(s, item.target, listener.id) ELSE s
         callback == WebListenerCallback(s, item.target, listener.callback)
         page == WebPageOfCallback(s, callback)
         previous == WebPageAt(s1, page).currentEvent
         s2 == IF item.isInShadow THEN s1 ELSE NoteWebPageAt(s1, page, [currentEvent |-> event])
         s3 == IF listener.passive THEN SetSlots(s2, event, [isPassive |-> TRUE]) ELSE s2
         called == WebCallListener(s3, listener, event, item.target)
         s4 == IF called.c.type = "throw" THEN WebReportFor(SetSlots(called.s, event, [didThrow |-> TRUE]), callback, called.c.value) ELSE called.s
         s5 == NoteWebPageAt(SetSlots(s4, event, [isPassive |-> FALSE]), page, [currentEvent |-> previous])
     IN IF WebIsShut(s1, WebPageOfTarget(s1, item.target)) \/ WebIsShut(s1, page) THEN WebInvokeEach(s1, event, listeners, i + 1, isCapturing, item, TRUE)
        ELSE IF O(s5, event).slots.isStoppedNow THEN [s |-> s5, isFound |-> TRUE]
        ELSE WebInvokeEach(s5, event, listeners, i + 1, isCapturing, item, TRUE)
\* The function that an event handler's listener calls, or the listener's own callback.
WebListenerCallback(s, target, callback) ==
  IF callback.type # "handler" THEN callback ELSE
  LET handlers == WebHandlers(s, target) IN
  IF callback.name \notin DOMAIN handlers THEN callback ELSE IF handlers[callback.name].value.type = "object" THEN handlers[callback.name].value ELSE callback
WebCallListener(s, listener, event, target) ==
  LET callback == listener.callback
      entered == WebEnterIn(LoafListener(s, callback, event, target), WebPageOfCallback(s, callback))
      \* A bound function has no script of its own, so the page that added the listener is the incumbent one while it runs.
      isScript == IF IsCallable(s, callback) THEN O(s, callback).class = "function" ELSE TRUE
      begun == IF isScript THEN entered ELSE [SetWebState(entered, [scriptPage |-> listener.from]) EXCEPT !.callers = Null]
      left == WebLeaveScript(WebCallInterface(begun, callback, SV("handleEvent"), target, <<event>>))
  IN IF callback.type = "handler" THEN WebRunHandler(s, target, callback.name, event)
     ELSE IF callback.type = "observable" THEN Ok(ObsNext(s, callback.subscriber, event), Undefined)
     ELSE IF isScript THEN left ELSE [left EXCEPT !.s = [SetWebState(@, [scriptPage |-> WebState(s).scriptPage]) EXCEPT !.callers = s.callers]]
Window_get_event(s, this) == Ok(s, WebPage(s).currentEvent)

\* Event handlers (HTML §8.1.8.1), by the type of the event that each handles.
WebHandlerTypes ==
  (N("webkitanimationend") :> N("webkitAnimationEnd")) @@ (N("webkitanimationiteration") :> N("webkitAnimationIteration")) @@
  (N("webkitanimationstart") :> N("webkitAnimationStart")) @@ (N("webkittransitionend") :> N("webkitTransitionEnd"))
WebHandlerType(name) == IF name \in DOMAIN WebHandlerTypes THEN WebHandlerTypes[name] ELSE name
\* The handlers that a body or frameset element shares with its Window, and but for resize also an svg element (SVG 2, the svg element).
WebWindowHandlers ==
  {N("blur"), N("error"), N("focus"), N("load"), N("resize"), N("scroll"), N("afterprint"), N("beforeprint"), N("beforeunload"),
   N("hashchange"), N("languagechange"), N("message"), N("messageerror"), N("offline"), N("online"), N("pagehide"),
   N("pagereveal"), N("pageshow"), N("pageswap"), N("popstate"), N("rejectionhandled"), N("storage"),
   N("unhandledrejection"), N("unload")}
WebHandlerTarget(s, this, name) ==
  IF name \notin WebWindowHandlers THEN this ELSE IF ~WebIsHtml(s, this, {N("body"), N("frameset")}) /\ (name = N("resize") \/ ~WebIs(s, this, "SVGSVGElement")) THEN this
  ELSE IF WebPageOfNode(s, this) # 0 THEN WebWindowAt(s, WebPageOfNode(s, this)) ELSE Null
WebHandlerValue(s, target, name) ==
  LET handlers == WebHandlers(s, target) IN
  IF name \notin DOMAIN handlers THEN Ok(s, Null)
  ELSE IF handlers[name].value.type = "raw" THEN IF "scripts" \in WebPageAt(s, IF WebPageOf(s, target) = 0 THEN s.realmId ELSE WebPageOf(s, target)).flags THEN Ok(s, Null) ELSE WebCompileHandler(s, target, name, handlers[name].value.value) ELSE Ok(s, handlers[name].value)
\* Compiles a content attribute (§8.1.8.1) to a function whose scopes are the document, the form owner and the element.
WebCompileHandler(s, target, name, body) ==
  LET isElement == WebIsNode(s, target)
      doc == IF isElement THEN O(s, target).slots.doc ELSE Null
      page == IF isElement THEN WebPageOfNode(s, target) ELSE WebPageOf(s, target)
      form == IF isElement /\ (IF isElement THEN WebIsListed(s, target) \/ WebIsHtml(s, target, {N("img")}) ELSE FALSE) THEN WebFormOwner(s, target) ELSE Null
      scopes == IF ~isElement THEN <<>> ELSE IF form = Null THEN <<doc, target>> ELSE <<doc, form, target>>
      params == IF ~isElement /\ name = N("error") THEN N("(event, source, lineno, colno, error) {") ELSE N("(event) {")
      function == params \o <<10>> \o body \o <<10, 125>>
      withs == ConcatMap([i \in DOMAIN scopes |-> i], LAMBDA i : N("with (arguments[") \o <<47 + i>> \o N("]) "))
      Make(text) == WebInPage(s, page, LAMBDA t : LET made == CreateDynamicFunction(SetWebState(t, [isCompiling |-> TRUE]), Intrinsic(t, "Function"), Undefined, "normal", <<Str(text)>>) IN [made EXCEPT !.s = SetWebState(@, [isCompiling |-> FALSE])])
      Report(state, v) == WebInPage(state, page, LAMBDA t : [s |-> WebReport(t, v)]).s
      compiled == Make(withs \o N("return {on") \o name \o N(": function ") \o function \o N("}.on") \o name)
      \* A body that ends the function's braces itself isn't one, though the text around it may parse.
      checked == IF WebClosesEarly(body, 1, 0) THEN Make(body) ELSE compiled
      plain == SetWebState(compiled.s, [parsed |-> [WebState(compiled.s).parsed EXCEPT ![compiled.s.evalCount] = ScriptHostOf(EnterRealm(compiled.s, page), ScriptPlain)]])
      kept == Call(plain, Val(compiled), Undefined, scopes)
      s1 == SetSlots(kept.s, Val(kept), [sourceText |-> N("function on") \o name \o function])
      Settled(state, v) == Ok(SetSlots(state, target, [handlers |-> [WebHandlers(state, target) EXCEPT ![name].value = v]]), v)
  IN IF isElement /\ WebPageOfNode(s, target) = 0 THEN Ok(s, Null)
     ELSE IF IsAbrupt(checked) THEN Settled(Report(Settled(checked.s, Null).s, checked.c.value), Null)
     ELSE IF IsAbrupt(compiled) THEN Settled(Report(Settled(compiled.s, Null).s, compiled.c.value), Null) ELSE Settled(s1, Val(kept))
WebClosesEarly(units, i, depth) ==
  IF i > Len(units) THEN FALSE ELSE IF units[i] = 125 /\ depth = 0 THEN TRUE
  ELSE WebClosesEarly(units, i + 1, IF units[i] = 123 THEN depth + 1 ELSE IF units[i] = 125 THEN depth - 1 ELSE depth)
WebHandlerGet(s, this, name) ==
  LET target == WebHandlerTarget(s, this, name) IN IF target = Null THEN Ok(s, Null) ELSE WebHandlerValue(s, target, name)
WebHandlerSet(s, this, name, v) ==
  LET target == WebHandlerTarget(s, this, name) IN Ok(IF target = Null THEN s ELSE WebPutHandler(s, target, name, v), Undefined)
WebPutHandler(s, target, name, v) ==
  LET handlers == WebHandlers(s, target)
      isKnown == name \in DOMAIN handlers
  IN IF v = Null THEN
       IF ~isKnown THEN s
       ELSE SetSlots(WebRemoveListener(s, target, handlers[name].id), target,
                     [handlers |-> [known \in DOMAIN handlers \ {name} |-> handlers[known]]])
     ELSE IF isKnown THEN SetSlots(s, target, [handlers |-> [handlers EXCEPT ![name].value = v]])
     ELSE LET added == WebAddListener(s, target, WebListener(IF name \in SmilHandlers /\ SmilIs(s, target) THEN name \o N("Event") ELSE WebHandlerType(name), [type |-> "handler", name |-> name], Absent))
          IN SetSlots(added.s, target, [handlers |-> (name :> [value |-> v, id |-> added.v]) @@ handlers])
\* What a beforeunload handler returns becomes a string, which is the event's text unless a listener gave it one. Another class of event ignores it.
WebAskToStay(s, event, value) ==
  LET text == ToStr(s, value) IN
  IF IsAbrupt(text) THEN text ELSE IF ~WebIs(s, event, "BeforeUnloadEvent") THEN Ok(text.s, Undefined) ELSE Ok(WebCancel(IF WebSlotOr(text.s, event, "text", EmptyStr) = EmptyStr THEN SetSlots(text.s, event, [text |-> Val(text)]) ELSE text.s, event), Undefined)
BeforeUnloadEvent_get_returnValue(s, this) == Ok(s, WebSlotOr(s, this, "text", EmptyStr))
BeforeUnloadEvent_set_returnValue(s, this, v) == Ok(SetSlots(s, this, [text |-> v]), Undefined)
\* The event handler processing algorithm.
WebRunHandler(s, target, name, event) ==
  LET handler == WebHandlerValue(s, target, name) IN
  IF Val(handler) = Null \/ ~IsCallable(handler.s, Val(handler)) THEN Ok(handler.s, Undefined) ELSE
  LET slots == O(handler.s, event).slots
      isError == WebIs(handler.s, event, "ErrorEvent") /\ slots.type = N("error") /\ (WebIs(handler.s, slots.current, "Window") \/ WebIs(handler.s, slots.current, "WorkerGlobalScope"))
      Field(key) == IF key \in DOMAIN slots.init THEN slots.init[key] ELSE Undefined
      args == IF isError THEN <<Field("message"), Field("filename"), Field("lineno"), Field("colno"), Field("error")>> ELSE <<event>>
      page == WebPageOfCallback(handler.s, Val(handler))
      called == Call(WebEnterIn(LoafListener(handler.s, Val(handler), event, slots.current), page), Val(handler), slots.current, args)
      isAsking == IF IsAbrupt(called) THEN FALSE ELSE name = N("beforeunload") /\ Val(called) \notin {Undefined, Null}
      \* The text is taken while the callback's script still counts as the one that runs.
      asked == WebAskToStay(SetWebState(called.s, [scriptPage |-> page]), event, Val(called))
      r == WebLeaveScript(IF isAsking THEN [asked EXCEPT !.s = SetWebState(@, [scriptPage |-> WebState(called.s).scriptPage])] ELSE called)
  IN IF IsAbrupt(r) \/ isAsking THEN r
     ELSE IF WebIs(r.s, event, "BeforeUnloadEvent") /\ slots.type = N("beforeunload") THEN r
     ELSE Ok(IF Val(r) = Bool(isError) THEN WebCancel(r.s, event) ELSE r.s, Undefined)

\* Reports an exception (HTML §8.1.4.6). Its message is the one that Chrome gives. Its position, which the host defines, is the start of the
\* script that runs, or of the page, and nowhere for a value that isn't an error where no script runs.
WebReport(s, v) == WebReportFields(s, v, WebErrorFields(s, v))
\* The line and column where the text of an inline script starts, from the units that its parser had left to read.
WebInlineStart(s, script) ==
  LET element == IF "inline" \in DOMAIN script THEN script.inline ELSE Null
      source == IF element = Null THEN <<>> ELSE HtmlInput(WebSlotOr(s, O(s, element).slots.doc, "source", <<>>))
      end == IF source = <<>> THEN 0 ELSE Len(source) - WebSlotOr(s, element, "unread", Len(source)) - 1
      before == SubSeq(source, 1, end)
      breaks == SelectSeq([i \in DOMAIN before |-> i], LAMBDA i : before[i] = 10)
  IN IF end < 1 THEN <<1, 1>> ELSE <<Len(breaks) + 1, end - (IF breaks = <<>> THEN 0 ELSE breaks[Len(breaks)]) + 1>>
\* The attributes of the ErrorEvent for an exception that nothing caught.
WebErrorFields(s, v) ==
  LET script == WebState(s).script
      isHostError == IsObject(v) /\ "hostMessage" \in DOMAIN O(s, v).slots
      message == N("Uncaught ") \o (IF isHostError THEN ThrownNameUnits(ThrownName(s, v)) ELSE DescribeThrown(s, v).message)
      parsedAt == IF IsObject(v) THEN WebSlotOr(s, v, "parsedAt", Absent) ELSE Absent
      at == IF parsedAt = Absent THEN WebThrownAt(s, v) ELSE <<>>
      start == IF at # <<>> THEN <<at[3], at[4]>> ELSE IF WebState(s).depth > 0 \/ IsObject(v) THEN WebInlineStart(s, script) ELSE <<0, 0>>
      line == IntV(start[1])
      column == IntV(start[2])
      isOfScript == at # <<>> \/ WebState(s).depth > 0
      own == IF script.url # Absent THEN script.url ELSE IF WebPage(s).created = Absent \/ ~isOfScript THEN WebWriteUrl(WebPageUrl(s)) ELSE WebPage(s).created
      place == <<s.realmId, IF at = <<>> THEN 0 ELSE PositionFile(at)>>
      thrower == IF place \in DOMAIN WebState(s).scripts THEN WebState(s).scripts[place] ELSE Null
      address == IF thrower = Null THEN Absent ELSE thrower.url
      file == IF parsedAt # Absent THEN parsedAt ELSE IF address = Absent THEN WebFileAt(at, own) ELSE address
      isMuted == script.isMuted \/ (IF thrower = Null THEN FALSE ELSE thrower.isMuted)
  IN IF isMuted THEN [message |-> SV("Script error."), filename |-> EmptyStr, lineno |-> IntV(0), colno |-> IntV(0), error |-> Null]
     ELSE [message |-> Str(message), filename |-> Str(file), lineno |-> line, colno |-> column, error |-> v]
WebReportFields(s, v, fields) ==
  LET Keep(state) == SetWebState(state, [errors |-> Append(WebState(state).errors, v)])
      global == Intrinsic(s, "GlobalObject")
      reporting == WebState(s).reporting
      \* A worklet's global scope isn't an event target.
      isTold == s.realmId \notin reporting /\ WebIs(s, global, "EventTarget")
      fired == IF isTold THEN WebFireWith(SetWebState(s, [reporting |-> reporting \cup {s.realmId}]), global, "ErrorEvent", N("error"), [cancelable |-> True] @@ fields) ELSE Ok(s, True)
      s1 == SetWebState(fired.s, [reporting |-> reporting])
  IN IF Val(fired) # True THEN s1 ELSE IF WebPage(s1).worker = Absent THEN Keep(s1) ELSE IF WebPage(s1).worker.object = Null THEN Keep(s1) ELSE WebFailWorker(s1, v, fields)
WebReportFor(s, callback, v) == WebInPage(s, WebPageOfCallback(s, callback), LAMBDA t : [s |-> WebReport(t, v)]).s
Window_reportError(s, this, a) == Ok(WebInPage(s, WebPageOf(s, this), LAMBDA t : [s |-> WebReport(t, a[1])]).s, Undefined)
