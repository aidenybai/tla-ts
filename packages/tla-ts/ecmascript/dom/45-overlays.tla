\* The top layer, popovers (HTML §6.12), dialogs (§4.11.4) and commands (§4.10.6). A document's
\* slot topLayer lists the elements in its top layer, and an element's popover state is in its slots isShowing,
\* popoverMode ("auto", "hint" or "manual"), isHiding and lastFocus.
WebTopLayer(s, doc) == WebSlotOr(s, doc, "topLayer", <<>>)
WebLeaveTop(s, element) ==
  LET doc == O(s, element).slots.doc IN SetSlots(s, doc, [topLayer |-> SelectSeq(WebTopLayer(s, doc), LAMBDA one : one # element)])
WebEnterTop(s, element) ==
  LET s1 == WebLeaveTop(s, element)
      doc == O(s, element).slots.doc
  IN SetWebState(SetSlots(s1, doc, [topLayer |-> Append(WebTopLayer(s1, doc), element)]), [hasOverlays |-> TRUE])
\* Queues a toggle event, which takes the place of one that is waiting in the element's slot tracker.
WebQueueToggle(s, element, tracker, old, new, source) ==
  LET waiting == WebSlotOr(s, element, tracker, Absent)
      from == IF waiting = Absent THEN old ELSE waiting.old
      id == IF waiting = Absent THEN 1 ELSE waiting.id + 1
  IN WebAddTimer(SetSlots(s, element, tracker :> [id |-> id, old |-> from]), NumFromInt(0),
                 [kind |-> "toggling", element |-> element, tracker |-> tracker, id |-> id, old |-> from, new |-> new, source |-> source]).s
WebRunToggling(s, task) ==
  LET waiting == WebSlotOr(s, task.element, task.tracker, Absent) IN
  IF (IF waiting = Absent THEN TRUE ELSE waiting.id # task.id) THEN s
  ELSE WebFireWith(SetSlots(s, task.element, task.tracker :> Absent), task.element, "ToggleEvent", N("toggle"), [oldState |-> Str(task.old), newState |-> Str(task.new), source |-> task.source]).s
WebBeforeToggle(s, element, isOpening, source) ==
  WebFireWith(s, element, "ToggleEvent", N("beforetoggle"), [cancelable |-> Bool(isOpening), oldState |-> IF isOpening THEN SV("closed") ELSE SV("open"),
                                                              newState |-> IF isOpening THEN SV("open") ELSE SV("closed"), source |-> source])

\* Popovers.
WebPopoverState(s, element) ==
  LET text == WebAttrOrAbsent(s, element, N("popover"))
      word == WebLower(text)
  IN IF text = Absent THEN "none" ELSE IF word \in {<<>>, N("auto")} THEN "auto" ELSE IF word = N("hint") THEN "hint" ELSE "manual"
WebIsShowing(s, element) == WebSlotOr(s, element, "isShowing", FALSE)
WebModeOf(s, element) == WebSlotOr(s, element, "popoverMode", "none")
WebIsModal(s, element) == WebSlotOr(s, element, "isModal", FALSE)
WebShowingList(s, doc, mode) == SelectSeq(WebTopLayer(s, doc), LAMBDA one : WebModeOf(s, one) = mode /\ WebIsShowing(s, one))
\* TRUE or FALSE, or the name of an exception.
WebPopoverFits(s, element, isShown, doc) ==
  CASE WebPopoverState(s, element) = "none" -> "NotSupportedError"
    [] WebIsShowing(s, element) # isShown -> "no"
    [] (~isShown /\ (~WebIsConnected(s, element) \/ ~WebIsActive(s, O(s, element).slots.doc))) \/ (doc # Null /\ O(s, element).slots.doc # doc)
       \/ (WebIsHtml(s, element, {N("dialog")}) /\ WebIsModal(s, element)) \/ WebSlotOr(s, element, "isFullscreen", FALSE) -> "InvalidStateError"
    [] OTHER -> "yes"
WebPopoverEnd(s, fits, throws) == IF throws /\ fits \notin {"yes", "no"} THEN WebThrow(s, fits) ELSE Ok(s, Undefined)
WebIsFlatWithin(s, node, above) == IF node = Null THEN FALSE ELSE node = above \/ WebIsFlatWithin(s, WebFlatParent(s, node), above)
WebPopoverAbove(s, element, source) ==
  LET doc == O(s, element).slots.doc
      list == WebShowingList(s, doc, "auto") \o WebShowingList(s, doc, "hint")
      at == {i \in DOMAIN list : (list[i] # element /\ WebIsFlatWithin(s, element, list[i])) \/ (source # Null /\ WebIsFlatWithin(s, source, list[i]))}
  IN IF at = {} THEN Null ELSE list[CHOOSE i \in at : \A j \in at : i >= j]
WebHideEach(s, popovers, refocuses, fires) == WebFold(LAMBDA acc, one : WebHidePopover(acc, one, refocuses, fires, FALSE, Null).s, s, popovers)
WebReversed(list) == [i \in DOMAIN list |-> list[Len(list) + 1 - i]]
WebHideStack(s, doc, endpoint, mode, refocuses, fires) ==
  LET list == WebShowingList(s, doc, mode)
      last == WebIndexIn(list, endpoint)
      remaining == SubSeq(list, 1, last)
      s1 == WebHideEach(s, WebReversed(SubSeq(list, last + 1, Len(list))), refocuses, fires)
      left == SelectSeq(WebReversed(WebShowingList(s1, doc, mode)), LAMBDA one : one \notin Range(remaining))
  IN IF list = <<>> THEN s ELSE WebHideEach(s1, left, refocuses, FALSE)
WebHideUntil(s, doc, endpoint, refocuses, fires) ==
  LET isHint == endpoint \in Range(WebShowingList(s, doc, "hint"))
      s1 == WebHideStack(s, doc, endpoint, "hint", refocuses, fires)
  IN WebHideStack(s1, doc, IF isHint THEN WebSlotOr(s, doc, "hintParent", Null) ELSE endpoint, "auto", refocuses, fires)
WebHidePopover(s, element, refocuses, wantsEvents, throws, source) ==
  LET fits == WebPopoverFits(s, element, TRUE, Null)
      doc == O(s, element).slots.doc
      isNested == WebSlotOr(s, element, "isHiding", FALSE)
      fires == wantsEvents /\ ~isNested
      Count(state, by) == SetSlots(state, doc, [hidingCount |-> WebSlotOr(state, doc, "hidingCount", 0) + by])
      s1 == Count(SetSlots(s, element, [isHiding |-> TRUE]), 1)
      Clean(state) == Count(IF isNested THEN state ELSE SetSlots(state, element, [isHiding |-> FALSE]), -1)
      isAuto == element \in Range(WebShowingList(s, doc, "auto"))
      isHint == element \in Range(WebShowingList(s, doc, "hint"))
      hasMode == WebModeOf(s, element) \in {"auto", "hint"}
      s2 == IF hasMode /\ isHint THEN WebHideStack(s1, doc, element, "hint", refocuses, fires) ELSE s1
      s3 == IF hasMode /\ element = WebSlotOr(s2, doc, "hintParent", Null) THEN WebHideStack(s2, doc, Null, "hint", refocuses, fires) ELSE s2
      s4 == IF hasMode /\ isAuto THEN WebHideStack(s3, doc, element, "auto", refocuses, fires) ELSE s3
      fits2 == WebPopoverFits(s4, element, TRUE, doc)
      s5 == IF fires THEN WebBeforeToggle(s4, element, FALSE, source).s ELSE s4
      fits3 == IF fires THEN WebPopoverFits(s5, element, TRUE, doc) ELSE "yes"
      s6 == SetSlots(WebLeaveTop(CloseDrop(s5, WebPageOf(s5, doc), <<"popover", element>>), element), element, [trigger |-> Null, popoverMode |-> "none", isShowing |-> FALSE])
      s7 == IF element = WebSlotOr(s6, doc, "hintParent", Null) \/ WebShowingList(s6, doc, "hint") = <<>> THEN SetSlots(s6, doc, [hintParent |-> Null]) ELSE s6
      s8 == IF fires THEN WebQueueToggle(s7, element, "popoverToggle", N("open"), N("closed"), source) ELSE s7
      previous == WebSlotOr(s8, element, "lastFocus", Null)
      focused == WebFocusedOf(s8, element)
      isInside == focused # Null /\ WebIsIncludingAncestor(s8, element, focused)
      s9 == IF previous = Null THEN s8 ELSE IF refocuses /\ isInside THEN WebFocusBack(SetSlots(s8, element, [lastFocus |-> Null]), previous) ELSE SetSlots(s8, element, [lastFocus |-> Null])
  IN CASE fits # "yes" -> WebPopoverEnd(s, fits, throws)
       [] fits2 # "yes" -> WebPopoverEnd(Clean(s4), fits2, throws)
       [] fits3 # "yes" -> WebPopoverEnd(Clean(s5), fits3, throws)
       [] OTHER -> Ok(Clean(s9), Undefined)
WebFocusBack(s, element) == WebInPage(s, WebPageOfNode(s, element), LAMBDA t : WebFocusOn(t, element, <<[preventScroll |-> True]>>)).s
WebShowPopover(s, element, throws, source) ==
  LET doc == O(s, element).slots.doc
      fits == WebPopoverFits(s, element, FALSE, Null)
      isBusy == WebSlotOr(s, doc, "isShowingPopover", FALSE) \/ WebSlotOr(s, doc, "hidingCount", 0) # 0
      Clean(state) == SetSlots(state, doc, [isShowingPopover |-> FALSE])
      fired == WebBeforeToggle(SetSlots(s, doc, [isShowingPopover |-> TRUE]), element, TRUE, source)
      s1 == fired.s
      fits1 == WebPopoverFits(s1, element, FALSE, doc)
      type == WebPopoverState(s1, element)
      isListed == type \in {"auto", "hint"}
      above == IF isListed THEN WebPopoverAbove(s1, element, source) ELSE Null
      mode == IF type = "auto" /\ above # Null /\ (IF above = Null THEN FALSE ELSE WebModeOf(s1, above) = "hint") THEN "hint" ELSE type
      s2 == IF ~isListed THEN s1 ELSE LET hinted == WebHideStack(s1, doc, above, "hint", FALSE, TRUE) IN IF mode = "auto" THEN WebHideStack(hinted, doc, above, "auto", FALSE, TRUE) ELSE hinted
      fits2 == IF ~isListed THEN "yes" ELSE IF WebPopoverState(s2, element) # type THEN "InvalidStateError" ELSE WebPopoverFits(s2, element, FALSE, doc)
      restores == isListed /\ WebShowingList(s2, doc, "auto") \o WebShowingList(s2, doc, "hint") = <<>>
      before == WebFocusedOf(s2, element)
      watched == IF isListed THEN CloseStart(s2, WebPageOfNode(s2, element), <<"popover", element>>) ELSE s2
      s3 == WebEnterTop(SetSlots(watched, element, [lastFocus |-> Null, popoverMode |-> mode, trigger |-> source, isShowing |-> TRUE]), element)
      s4 == IF mode = "hint" /\ above # Null /\ (IF above = Null THEN FALSE ELSE WebModeOf(s3, above) = "auto") THEN SetSlots(s3, doc, [hintParent |-> above]) ELSE s3
      s5 == WebPopoverFocus(s4, element)
      s6 == IF restores /\ WebPopoverState(s5, element) # "none" THEN SetSlots(s5, element, [lastFocus |-> before]) ELSE s5
  IN CASE isBusy -> WebPopoverEnd(s, "InvalidStateError", throws)
       [] fits # "yes" -> WebPopoverEnd(s, fits, throws)
       [] Val(fired) = False -> Ok(Clean(s1), Undefined)
       [] fits1 # "yes" -> WebPopoverEnd(Clean(s1), fits1, throws)
       [] fits2 # "yes" -> WebPopoverEnd(Clean(s2), fits2, throws)
       [] OTHER -> Ok(WebQueueToggle(Clean(s6), element, "popoverToggle", N("closed"), N("open"), source), Undefined)
\* The element in another that an autofocus attribute asks to focus, or Null.
WebAutofocused(s, inside) ==
  LET found == SelectSeq(WebDescendants(s, inside), LAMBDA x : WebIs(s, x, "Element") /\ WebAttrAt(s, x, Null, N("autofocus")) # 0 /\ WebFocusArea(s, x) # Null)
  IN IF found = <<>> THEN Null ELSE WebFocusArea(s, found[1])
WebPopoverFocus(s, element) == IF FocusMay(s, WebPageOfNode(s, element)) THEN WebPopoverFocused(s, element) ELSE s
WebPopoverFocused(s, element) ==
  LET control == IF WebHasAttr(s, element, N("autofocus")) THEN element ELSE WebAutofocused(s, element) IN
  IF WebIsHtml(s, element, {N("dialog")}) THEN WebDialogFocus(s, element) ELSE IF control = Null THEN s ELSE WebFocusBack(s, control)
WebSourceOf(options) == IF "source" \in DOMAIN options THEN options["source"] ELSE Null
HTMLElement_showPopover(s, this, a) == WebShowPopover(s, this, TRUE, WebSourceOf(a[1]))
HTMLElement_hidePopover(s, this, a) == WebHidePopover(s, this, TRUE, TRUE, TRUE, Null)
HTMLElement_togglePopover(s, this, a) ==
  LET isFlag == a[1] \in {True, False}
      force == IF isFlag THEN a[1] ELSE IF "force" \in DOMAIN a[1] THEN a[1]["force"] ELSE Null
      source == IF isFlag THEN Null ELSE WebSourceOf(a[1])
      isShown == WebIsShowing(s, this)
      r == IF isShown /\ force \in {Null, False} THEN WebHidePopover(s, this, TRUE, TRUE, TRUE, Null) ELSE IF force \in {Null, True} THEN WebShowPopover(s, this, TRUE, source)
           ELSE WebPopoverEnd(s, WebPopoverFits(s, this, isShown, Null), TRUE)
  IN IF IsAbrupt(r) THEN r ELSE Ok(r.s, Bool(WebIsShowing(r.s, this)))
\* What removing nodes and changing the popover attribute does.
WebOverlaysRemoved(s, nodes) ==
  WebFold(LAMBDA acc, node : IF ~WebIs(acc, node, "HTMLElement") THEN acc
                             ELSE LET hidden == IF WebIsShowing(acc, node) THEN WebHidePopover(acc, node, FALSE, FALSE, FALSE, Null).s ELSE acc
                                      cleaned == DialogCleanUp(hidden, node)
                                  IN IF WebIsModal(cleaned, node) THEN SetSlots(WebLeaveTop(cleaned, node), node, [isModal |-> FALSE]) ELSE cleaned, FullRemoved(s, nodes), nodes)
WebPopoverChanged(s, element, old) ==
  LET State(text) == IF text = Absent THEN "none" ELSE IF WebLower(text) \in {<<>>, N("auto")} THEN "auto" ELSE IF WebLower(text) = N("hint") THEN "hint" ELSE "manual"
      now == WebPopoverState(s, element)
      type == IF old = Absent THEN Absent ELSE State(old)
  IN IF ~WebIsShowing(s, element) \/ type = now THEN s ELSE IF now # "none" THEN WebHidePopover(s, element, TRUE, TRUE, FALSE, Null).s ELSE WebDropPopover(s, element)
WebDropPopover(s, element) ==
  LET doc == O(s, element).slots.doc
      s1 == WebBeforeToggle(s, element, FALSE, Null).s
      s2 == SetSlots(WebLeaveTop(CloseDrop(s1, WebPageOf(s1, doc), <<"popover", element>>), element), element, [trigger |-> Null, popoverMode |-> "none", isShowing |-> FALSE, lastFocus |-> Null])
  IN WebQueueToggle(IF WebShowingList(s2, doc, "hint") = <<>> THEN SetSlots(s2, doc, [hintParent |-> Null]) ELSE s2, element, "popoverToggle", N("open"), N("closed"), Null)

\* The source of a toggle or command event, as its current target may see it (§6.5.1, §6.5.2).
WebSourceSeen(s, event) == LET slots == O(s, event).slots IN IF "source" \in DOMAIN slots.init THEN WebRetarget(s, slots.init["source"], slots.current) ELSE Null
ToggleEvent_get_source(s, this) == Ok(s, WebSourceSeen(s, this))
CommandEvent_get_source(s, this) == Ok(s, WebSourceSeen(s, this))

\* Dialogs.
WebTabIndex(s, element) == LET n == WebAttrOrAbsent(s, element, N("tabindex")) IN IF n = Absent THEN PosZero ELSE LET v == WebParseInteger(n) IN IF v = Absent THEN PosZero ELSE v
WebDialogFocus(s, dialog) == IF FocusMay(s, WebPageOfNode(s, dialog)) THEN WebDialogFocused(s, dialog) ELSE s
WebDialogFocused(s, dialog) ==
  LET inside == IF WebShadowOf(s, dialog) = Null THEN dialog ELSE WebShadowOf(s, dialog)
      Area(x) == IF ~WebIs(s, x, "Element") THEN Null ELSE IF WebDelegates(s, x) THEN WebFocusArea(s, x) ELSE IF NumLess(WebTabIndex(s, x), PosZero) THEN Null ELSE WebFocusArea(s, x)
      areas == SelectSeq(WebDescendants(s, inside), LAMBDA x : Area(x) # Null)
      marked == WebAutofocused(s, inside)
      control == IF WebHasAttr(s, dialog, N("autofocus")) THEN dialog ELSE IF marked # Null THEN marked ELSE IF areas # <<>> THEN Area(areas[1]) ELSE dialog
      id == WebPageOfNode(s, dialog)
      isOff == id = 0 \/ WebIsInert(s, dialog) \/ ~WebIsRendered(s, dialog)
      moved == IF control # dialog THEN WebFocusBack(s, control) ELSE IF isOff THEN FocusFixed(s) ELSE WebInPage(s, id, LAMBDA t : [s |-> WebMoveFocus(t, dialog)]).s
      top == WebTopPage(s, id)
  IN IF id = 0 THEN s ELSE IF ~NavSameOrigin(NavOriginAt(s, id), NavOriginAt(s, top)) THEN moved ELSE SetWebPageAt(moved, top, [autofocus |-> <<>>, isAutofocused |-> TRUE])
WebIsOpen(s, element) == WebHasAttr(s, element, N("open"))
WebOpenDialog(s, dialog, isModal, source) ==
  LET doc == O(s, dialog).slots.doc
      isUnfit == ~WebIsActive(s, doc) \/ ~WebIsConnected(s, dialog) \/ WebIsShowing(s, dialog)
      fired == WebBeforeToggle(s, dialog, TRUE, source)
      s1 == fired.s
      isStopped == Val(fired) = False \/ WebIsOpen(s1, dialog) \/ (isModal /\ (~WebIsConnected(s1, dialog) \/ WebIsShowing(s1, dialog)))
      s2 == WebSetText(WebQueueToggle(s1, dialog, "dialogToggle", N("closed"), N("open"), source), dialog, N("open"), <<>>).s
      s3 == IF isModal THEN WebEnterTop(SetSlots(s2, dialog, [isModal |-> TRUE]), dialog) ELSE s2
      page == WebPageOfNode(s3, dialog)
      s4 == SetSlots(s3, dialog, [lastFocus |-> IF page = 0 THEN Null ELSE UserFocus(s3, WebTopPage(s3, page)).focused])
      s5 == WebHideUntil(s4, doc, WebPopoverAbove(s4, dialog, Null), FALSE, TRUE)
  IN CASE WebIsOpen(s, dialog) -> IF WebIsModal(s, dialog) = isModal THEN Ok(s, Undefined) ELSE WebThrow(s, "InvalidStateError")
       [] isModal /\ isUnfit -> WebThrow(s, "InvalidStateError")
       [] isStopped -> Ok(s1, Undefined)
       [] OTHER -> Ok(IF WebIsActive(s5, doc) THEN WebDialogFocus(s5, dialog) ELSE s5, Undefined)
HTMLDialogElement_show(s, this, a) == WebOpenDialog(s, this, FALSE, Null)
HTMLDialogElement_showModal(s, this, a) == WebOpenDialog(s, this, TRUE, Null)
WebCloseDialog(s, dialog, result, source) ==
  LET s1 == WebBeforeToggle(s, dialog, FALSE, source).s
      s2 == WebDropAttr(WebQueueToggle(s1, dialog, "dialogToggle", N("open"), N("closed"), source), dialog, N("open")).s
      wasModal == WebIsModal(s2, dialog)
      s3 == SetSlots(IF wasModal THEN WebLeaveTop(s2, dialog) ELSE s2, dialog, [isModal |-> FALSE, lastFocus |-> Null, askedResult |-> Null, askedSource |-> Null] @@ (IF result = Null THEN <<>> ELSE [returnValue |-> result]))
      previous == WebSlotOr(s2, dialog, "lastFocus", Null)
      focused == WebFocusedOf(s3, dialog)
      isBack == previous # Null /\ (wasModal \/ (focused # Null /\ WebIsIncludingAncestor(s3, dialog, focused)))
      s4 == IF isBack THEN WebFocusBack(s3, previous) ELSE s3
  IN IF ~WebIsOpen(s, dialog) THEN s ELSE IF ~WebIsOpen(s1, dialog) THEN s1 ELSE WebAddTimer(s4, NumFromInt(0), [kind |-> "event", target |-> dialog, iface |-> "Event", type |-> N("close"), init |-> <<>>]).s
WebResultOf(a) == IF a[1] = Absent THEN Null ELSE a[1]
HTMLDialogElement_close(s, this, a) == Ok(WebCloseDialog(s, this, WebResultOf(a), Null), Undefined)
HTMLDialogElement_requestClose(s, this, a) == Ok(WebRequestClose(s, this, WebResultOf(a), Null), Undefined)
HTMLDialogElement_get_returnValue(s, this) == Ok(s, WebSlotOr(s, this, "returnValue", EmptyStr))
HTMLDialogElement_set_returnValue(s, this, v) == Ok(SetSlots(s, this, [returnValue |-> v]), Undefined)
HTMLDialogElement_get_closedBy(s, this) ==
  LET word == WebLower(WebAttrOf(s, this, N("closedby"))) IN
  Ok(s, IF word \in {N("any"), N("closerequest"), N("none")} THEN Str(word) ELSE IF WebIsModal(s, this) THEN SV("closerequest") ELSE SV("none"))
HTMLDialogElement_set_closedBy(s, this, v) == WebSetText(s, this, N("closedby"), v.value)
\* The modal dialog that blocks a node's document, or Null.
WebBlocker(s, node) ==
  LET modals == IF WebState(s).hasOverlays THEN SelectSeq(WebTopLayer(s, O(s, node).slots.doc), LAMBDA one : WebIsModal(s, one)) ELSE <<>>
  IN IF modals = <<>> THEN Null ELSE modals[Len(modals)]

\* Commands of buttons.
WebCommands == {N("toggle-popover"), N("show-popover"), N("hide-popover"), N("close"), N("request-close"), N("show-modal")}
WebCommandOf(s, button) ==
  LET text == WebAttrOr(s, button, N("command"), <<>>) IN IF Len(text) >= 2 /\ SubSeq(text, 1, 2) = <<45, 45>> THEN text ELSE IF WebLower(text) \in WebCommands THEN WebLower(text) ELSE <<>>
HTMLButtonElement_get_command(s, this) == Ok(s, Str(WebCommandOf(s, this)))
HTMLButtonElement_set_command(s, this, v) == WebSetText(s, this, N("command"), v.value)
HTMLButtonElement_get_type(s, this) == Ok(s, Str(WebButtonType(s, this)))
HTMLButtonElement_set_type(s, this, v) == WebSetText(s, this, N("type"), v.value)
WebReferred(s, element, name) ==
  LET linked == WebLinked(s, element, [name |-> name, t |-> [k |-> "nullable", t |-> [k |-> "interface", name |-> "Element"]]], "Element") IN
  IF linked = Absent THEN Null ELSE IF linked = <<>> THEN Null ELSE linked[1]
WebRunCommand(s, button, target) ==
  LET command == WebCommandOf(s, button)
      isCustom == Len(command) >= 2 /\ command[1] = 45
      isPopover == WebPopoverState(s, target) # "none"
      isDialog == WebIsHtml(s, target, {N("dialog")})
      isDialogCommand == command \in {N("close"), N("request-close"), N("show-modal")}
      fired == WebFireWith(s, target, "CommandEvent", N("command"), [cancelable |-> True, command |-> Str(command), source |-> button])
      value == LET text == WebAttrOrAbsent(s, button, N("value")) IN IF text = Absent THEN Null ELSE Str(text)
      isShown == WebIsShowing(fired.s, target)
  IN CASE command = <<>> \/ (~isCustom /\ ~isPopover /\ ~(isDialog /\ isDialogCommand)) -> s
       [] Val(fired) = False \/ ~WebIsConnected(fired.s, target) \/ isCustom -> fired.s
       [] command = N("hide-popover") -> IF isShown THEN WebHidePopover(fired.s, target, TRUE, TRUE, FALSE, button).s ELSE fired.s
       [] command = N("show-popover") -> IF isShown THEN fired.s ELSE WebShowPopover(fired.s, target, FALSE, button).s
       [] command = N("toggle-popover") -> IF isShown THEN WebHidePopover(fired.s, target, TRUE, TRUE, FALSE, button).s ELSE WebShowPopover(fired.s, target, FALSE, button).s
       [] ~isDialog \/ isShown -> fired.s
       [] command = N("close") -> WebCloseDialog(fired.s, target, value, button)
       [] command = N("request-close") -> WebRequestClose(fired.s, target, value, button)
       [] OTHER -> IF WebIsOpen(fired.s, target) THEN fired.s ELSE WebOpenDialog(fired.s, target, TRUE, button).s
WebRunPopoverTarget(s, button, from) ==
  LET target == WebReferred(s, button, N("popovertarget"))
      action == WebLower(WebAttrOf(s, button, N("popovertargetaction")))
      isShown == WebIsShowing(s, target)
  IN CASE target = Null -> s
       [] WebIsIncludingAncestor(s, target, from) /\ target # button /\ WebIsIncludingAncestor(s, button, target) -> s
       [] WebIsHtml(s, button, {N("input")}) /\ WebInputType(s, button) \notin {N("submit"), N("reset"), N("button"), N("image")} -> s
       [] ~WebIs(s, target, "HTMLElement") \/ WebPopoverState(s, target) = "none" -> s
       [] isShown /\ action # N("show") -> WebHidePopover(s, target, TRUE, TRUE, FALSE, button).s
       [] ~isShown /\ action # N("hide") -> WebShowPopover(s, target, FALSE, button).s
       [] OTHER -> s
WebActivateTarget(s, button, from) ==
  LET target == IF WebIsHtml(s, button, {N("button")}) THEN WebReferred(s, button, N("commandfor")) ELSE Null IN
  IF target = Null THEN WebRunPopoverTarget(s, button, from) ELSE IF WebIs(s, target, "HTMLElement") THEN WebRunCommand(s, button, target) ELSE s

\* Opens what hides a node until it is found (HTML §6.5.4).
WebReveal(s, target) ==
  LET IsUntil(state, node) == IF WebIs(state, node, "HTMLElement") THEN WebLower(WebAttrOr(state, node, N("hidden"), <<>>)) = N("until-found") ELSE FALSE
      IsFolded(node) ==
        LET up == O(s, node).slots.parent IN
        IF up = Null THEN FALSE ELSE WebIsHtml(s, up, {N("details")}) /\ ~WebHasAttr(s, up, N("open")) /\ node # WebHtmlFrom(s, O(s, up).slots.first, {N("summary")})
      Above[node \in UNION {{target}, Range(WebFlatLine(s, target))}] ==
        IF WebFlatParent(s, node) = Null THEN <<>>
        ELSE (IF IsUntil(s, node) THEN <<<<node, TRUE>>>> ELSE <<>>) \o (IF IsFolded(node) THEN <<<<O(s, node).slots.parent, FALSE>>>> ELSE <<>>) \o Above[WebFlatParent(s, node)]
      Open(acc, one) ==
        LET fired == WebFireWith(acc.s, one[1], "Event", N("beforematch"), [bubbles |-> True]).s
            isOff == ~WebIsConnected(acc.s, one[1]) \/ (IF one[2] THEN ~IsUntil(acc.s, one[1]) ELSE WebHasAttr(acc.s, one[1], N("open")))
        IN IF acc.isOver \/ isOff THEN [acc EXCEPT !.isOver = TRUE] ELSE IF ~one[2] THEN [acc EXCEPT !.s = WebSetText(@, one[1], N("open"), <<>>).s]
           ELSE IF ~WebIsConnected(fired, one[1]) \/ ~IsUntil(fired, one[1]) THEN [s |-> fired, isOver |-> TRUE] ELSE [acc EXCEPT !.s = WebDropAttr(fired, one[1], N("hidden")).s]
  IN IF target = Null THEN s ELSE WebFold(Open, [s |-> s, isOver |-> FALSE], Above[target]).s
WebFlatLine(s, node) == IF node = Null THEN <<>> ELSE <<node>> \o WebFlatLine(s, WebFlatParent(s, node))
