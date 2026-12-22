\* The top layer, popovers (HTML §6.12), dialogs (§4.11.4), close watchers (§6.9.4) and commands (§4.10.6). A document's
\* slot topLayer lists the elements in its top layer, and an element's popover state is in its slots isShowing,
\* popoverMode ("auto", "hint" or "manual"), isHiding and lastFocus.
WebTopLayer(s, doc) == WebSlotOr(s, doc, "topLayer", <<>>)
WebLeaveTop(s, element) ==
  LET doc == O(s, element).slots.doc IN SetSlots(s, doc, [topLayer |-> SelectSeq(WebTopLayer(s, doc), LAMBDA one : one # element)])
WebEnterTop(s, element) ==
  LET s1 == WebLeaveTop(s, element)
      doc == O(s, element).slots.doc
  IN SetWebState(SetSlots(s1, doc, [topLayer |-> Append(WebTopLayer(s1, doc), element)]), [hasOverlays |-> TRUE])
\* Queues a toggle event, which takes the place of one that is waiting.
WebQueueToggle(s, element, old, new, source) ==
  LET waiting == WebSlotOr(s, element, "toggling", Absent)
      from == IF waiting = Absent THEN old ELSE waiting.old
      id == IF waiting = Absent THEN 1 ELSE waiting.id + 1
  IN WebAddTimer(SetSlots(s, element, [toggling |-> [id |-> id, old |-> from]]), NumFromInt(0),
                 [kind |-> "toggling", element |-> element, id |-> id, old |-> from, new |-> new, source |-> source]).s
WebRunToggling(s, task) ==
  LET waiting == WebSlotOr(s, task.element, "toggling", Absent) IN
  IF (IF waiting = Absent THEN TRUE ELSE waiting.id # task.id) THEN s
  ELSE WebFireWith(SetSlots(s, task.element, [toggling |-> Absent]), task.element, "ToggleEvent", N("toggle"), [oldState |-> Str(task.old), newState |-> Str(task.new), source |-> task.source]).s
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
      s6 == SetSlots(WebLeaveTop(s5, element), element, [trigger |-> Null, popoverMode |-> "none", isShowing |-> FALSE])
      s7 == IF element = WebSlotOr(s6, doc, "hintParent", Null) \/ WebShowingList(s6, doc, "hint") = <<>> THEN SetSlots(s6, doc, [hintParent |-> Null]) ELSE s6
      s8 == IF fires THEN WebQueueToggle(s7, element, N("open"), N("closed"), source) ELSE s7
      previous == WebSlotOr(s8, element, "lastFocus", Null)
      focused == WebFocusedOf(s8, element)
      isInside == focused # Null /\ WebIsIncludingAncestor(s8, element, focused)
      s9 == IF previous = Null THEN s8 ELSE IF refocuses /\ isInside THEN WebFocusBack(SetSlots(s8, element, [lastFocus |-> Null]), previous) ELSE SetSlots(s8, element, [lastFocus |-> Null])
  IN CASE fits # "yes" -> WebPopoverEnd(s, fits, throws)
       [] fits2 # "yes" -> WebPopoverEnd(Clean(s4), fits2, throws)
       [] fits3 # "yes" -> WebPopoverEnd(Clean(s5), fits3, throws)
       [] OTHER -> Ok(Clean(s9), Undefined)
WebFocusBack(s, element) == WebInPage(s, WebPageOfNode(s, element), LAMBDA t : WebFocusOn(t, element, <<<<>>>>)).s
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
      s3 == WebEnterTop(SetSlots(s2, element, [lastFocus |-> Null, popoverMode |-> mode, trigger |-> source, isShowing |-> TRUE]), element)
      s4 == IF mode = "hint" /\ above # Null /\ (IF above = Null THEN FALSE ELSE WebModeOf(s3, above) = "auto") THEN SetSlots(s3, doc, [hintParent |-> above]) ELSE s3
      s5 == WebPopoverFocus(s4, element)
      s6 == IF restores /\ WebPopoverState(s5, element) # "none" THEN SetSlots(s5, element, [lastFocus |-> before]) ELSE s5
  IN CASE isBusy -> WebPopoverEnd(s, "InvalidStateError", throws)
       [] fits # "yes" -> WebPopoverEnd(s, fits, throws)
       [] Val(fired) = False -> Ok(Clean(s1), Undefined)
       [] fits1 # "yes" -> WebPopoverEnd(Clean(s1), fits1, throws)
       [] fits2 # "yes" -> WebPopoverEnd(Clean(s2), fits2, throws)
       [] OTHER -> Ok(WebQueueToggle(Clean(s6), element, N("closed"), N("open"), source), Undefined)
\* The element in another that an autofocus attribute asks to focus, or Null.
WebAutofocused(s, element) ==
  LET inside == IF WebShadowOf(s, element) = Null THEN element ELSE WebShadowOf(s, element)
      found == SelectSeq(WebDescendants(s, inside), LAMBDA x : WebIs(s, x, "Element") /\ WebAttrAt(s, x, Null, N("autofocus")) # 0 /\ WebFocusArea(s, x) # Null)
  IN IF found = <<>> THEN Null ELSE WebFocusArea(s, found[1])
WebPopoverFocus(s, element) ==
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
                                  IN IF WebIsModal(hidden, node) THEN SetSlots(WebLeaveTop(hidden, node), node, [isModal |-> FALSE]) ELSE hidden, s, nodes)
WebPopoverChanged(s, element, old) ==
  LET State(text) == IF text = Absent THEN "none" ELSE IF WebLower(text) \in {<<>>, N("auto")} THEN "auto" ELSE IF WebLower(text) = N("hint") THEN "hint" ELSE "manual"
      now == WebPopoverState(s, element)
      type == IF old = Absent THEN Absent ELSE State(old)
  IN IF ~WebIsShowing(s, element) \/ type = now THEN s ELSE IF now # "none" THEN WebHidePopover(s, element, TRUE, TRUE, FALSE, Null).s ELSE WebDropPopover(s, element)
WebDropPopover(s, element) ==
  LET doc == O(s, element).slots.doc
      s1 == WebBeforeToggle(s, element, FALSE, Null).s
      s2 == SetSlots(WebLeaveTop(s1, element), element, [trigger |-> Null, popoverMode |-> "none", isShowing |-> FALSE, lastFocus |-> Null])
  IN WebQueueToggle(IF WebShowingList(s2, doc, "hint") = <<>> THEN SetSlots(s2, doc, [hintParent |-> Null]) ELSE s2, element, N("open"), N("closed"), Null)

\* Dialogs.
WebTabIndex(s, element) == LET n == WebAttrOrAbsent(s, element, N("tabindex")) IN IF n = Absent THEN PosZero ELSE LET v == WebParseInteger(n) IN IF v = Absent THEN PosZero ELSE v
WebDialogFocus(s, dialog) ==
  LET inside == IF WebShadowOf(s, dialog) = Null THEN dialog ELSE WebShadowOf(s, dialog)
      areas == SelectSeq(WebDescendants(s, inside), LAMBDA x : WebIs(s, x, "Element") /\ WebFocusArea(s, x) # Null /\ ~NumLess(WebTabIndex(s, x), PosZero))
      marked == WebAutofocused(s, dialog)
      control == IF WebHasAttr(s, dialog, N("autofocus")) THEN dialog ELSE IF marked # Null THEN marked ELSE IF areas # <<>> THEN WebFocusArea(s, areas[1]) ELSE dialog
  IN IF control = dialog THEN WebInPage(s, WebPageOfNode(s, dialog), LAMBDA t : [s |-> WebMoveFocus(t, dialog)]).s ELSE WebFocusBack(s, control)
WebIsOpen(s, element) == WebHasAttr(s, element, N("open"))
WebOpenDialog(s, dialog, isModal, source) ==
  LET doc == O(s, dialog).slots.doc
      isUnfit == ~WebIsActive(s, doc) \/ ~WebIsConnected(s, dialog) \/ WebIsShowing(s, dialog)
      fired == WebBeforeToggle(s, dialog, TRUE, source)
      s1 == fired.s
      isStopped == Val(fired) = False \/ WebIsOpen(s1, dialog) \/ (isModal /\ (~WebIsConnected(s1, dialog) \/ WebIsShowing(s1, dialog)))
      s2 == WebSetText(WebQueueToggle(s1, dialog, N("closed"), N("open"), source), dialog, N("open"), <<>>).s
      s3 == IF isModal THEN WebEnterTop(SetSlots(s2, dialog, [isModal |-> TRUE]), dialog) ELSE s2
      s4 == SetSlots(s3, dialog, [lastFocus |-> WebFocusedOf(s3, dialog)])
      s5 == WebHideUntil(s4, doc, WebPopoverAbove(s4, dialog, Null), FALSE, TRUE)
  IN CASE WebIsOpen(s, dialog) -> IF WebIsModal(s, dialog) = isModal THEN Ok(s, Undefined) ELSE WebThrow(s, "InvalidStateError")
       [] isModal /\ isUnfit -> WebThrow(s, "InvalidStateError")
       [] isStopped -> Ok(s1, Undefined)
       [] OTHER -> Ok(IF WebIsActive(s5, doc) THEN WebDialogFocus(s5, dialog) ELSE s5, Undefined)
HTMLDialogElement_show(s, this, a) == WebOpenDialog(s, this, FALSE, Null)
HTMLDialogElement_showModal(s, this, a) == WebOpenDialog(s, this, TRUE, Null)
WebCloseDialog(s, dialog, result, source) ==
  LET s1 == WebBeforeToggle(s, dialog, FALSE, source).s
      s2 == WebDropAttr(WebQueueToggle(s1, dialog, N("open"), N("closed"), source), dialog, N("open")).s
      wasModal == WebIsModal(s2, dialog)
      s3 == SetSlots(IF wasModal THEN WebLeaveTop(s2, dialog) ELSE s2, dialog, [isModal |-> FALSE, lastFocus |-> Null] @@ (IF result = Null THEN <<>> ELSE [returnValue |-> result]))
      previous == WebSlotOr(s2, dialog, "lastFocus", Null)
      focused == WebFocusedOf(s3, dialog)
      isBack == previous # Null /\ (wasModal \/ (focused # Null /\ WebIsIncludingAncestor(s3, dialog, focused)))
      s4 == IF isBack THEN WebFocusBack(s3, previous) ELSE s3
  IN IF ~WebIsOpen(s, dialog) THEN s ELSE IF ~WebIsOpen(s1, dialog) THEN s1 ELSE WebAddTimer(s4, NumFromInt(0), [kind |-> "event", target |-> dialog, iface |-> "Event", type |-> N("close"), init |-> <<>>]).s
WebRequestClose(s, dialog, result, source) ==
  LET fired == WebFireWith(SetSlots(s, dialog, [isCanceling |-> TRUE]), dialog, "Event", N("cancel"), [cancelable |-> True])
      s1 == SetSlots(fired.s, dialog, [isCanceling |-> FALSE])
  IN IF ~WebIsOpen(s, dialog) \/ ~WebIsConnected(s, dialog) \/ ~WebIsActive(s, O(s, dialog).slots.doc) \/ WebFlag(s, dialog, "isCanceling") THEN s
     ELSE IF Val(fired) = False THEN s1 ELSE WebCloseDialog(s1, dialog, result, source)
WebResultOf(a) == IF a[1] = Absent THEN Null ELSE a[1]
HTMLDialogElement_close(s, this, a) == Ok(WebCloseDialog(s, this, WebResultOf(a), Null), Undefined)
HTMLDialogElement_requestClose(s, this, a) == Ok(WebRequestClose(s, this, WebResultOf(a), Null), Undefined)
HTMLDialogElement_get_returnValue(s, this) == Ok(s, WebSlotOr(s, this, "returnValue", EmptyStr))
HTMLDialogElement_set_returnValue(s, this, v) == Ok(SetSlots(s, this, [returnValue |-> v]), Undefined)
HTMLDialogElement_get_closedBy(s, this) ==
  LET word == WebLower(WebAttrOf(s, this, N("closedby"))) IN
  Ok(s, IF word \in {N("any"), N("closerequest"), N("none")} THEN Str(word) ELSE IF WebIsModal(s, this) THEN SV("closerequest") ELSE SV("none"))
HTMLDialogElement_set_closedBy(s, this, v) == WebSetText(s, this, N("closedby"), v.value)
\* What a modal dialog blocks: all that isn't in the last one's flat tree.
WebIsBlocked(s, node) ==
  LET doc == O(s, node).slots.doc
      modals == SelectSeq(WebTopLayer(s, doc), LAMBDA one : WebIsModal(s, one))
  IN WebState(s).hasOverlays /\ modals # <<>> /\ ~WebIsFlatWithin(s, node, modals[Len(modals)])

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
WebRunPopoverTarget(s, button) ==
  LET target == WebReferred(s, button, N("popovertarget"))
      action == WebLower(WebAttrOf(s, button, N("popovertargetaction")))
      isShown == WebIsShowing(s, target)
  IN CASE target = Null -> s
       [] ~WebIs(s, target, "HTMLElement") \/ WebPopoverState(s, target) = "none" -> s
       [] isShown /\ action # N("show") -> WebHidePopover(s, target, TRUE, TRUE, FALSE, button).s
       [] ~isShown /\ action # N("hide") -> WebShowPopover(s, target, FALSE, button).s
       [] OTHER -> s
WebActivateTarget(s, button) ==
  LET target == IF WebIsHtml(s, button, {N("button")}) THEN WebReferred(s, button, N("commandfor")) ELSE Null IN
  IF target = Null THEN WebRunPopoverTarget(s, button) ELSE IF WebIs(s, target, "HTMLElement") THEN WebRunCommand(s, button, target) ELSE s

\* Close watchers of scripts, whose slot isActive ends at the first close.
CloseWatcher_new(s, this, a) ==
  LET signal == IF "signal" \in DOMAIN a[1] THEN a[1]["signal"] ELSE Null
      isAborted == signal # Null /\ (IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal))
      s1 == SetSlots(s, this, [isActive |-> ~isAborted, isCanceling |-> FALSE])
  IN IF ~WebIsActive(s, WebPage(s).document) THEN WebThrow(s, "InvalidStateError") ELSE Ok(IF signal = Null \/ isAborted THEN s1 ELSE WebAddAbort(s1, signal, [kind |-> "closeWatcher", watcher |-> this]), this)
CloseWatcher_destroy(s, this, a) == Ok(SetSlots(s, this, [isActive |-> FALSE]), Undefined)
CloseWatcher_close(s, this, a) ==
  IF ~O(s, this).slots.isActive THEN Ok(s, Undefined) ELSE Ok(WebFire(SetSlots(s, this, [isActive |-> FALSE]), this, N("close")).s, Undefined)
CloseWatcher_requestClose(s, this, a) ==
  LET slots == O(s, this).slots
      fired == WebFireWith(SetSlots(s, this, [isCanceling |-> TRUE]), this, "Event", N("cancel"), [cancelable |-> True])
      s1 == SetSlots(fired.s, this, [isCanceling |-> FALSE])
  IN IF ~slots.isActive \/ slots.isCanceling THEN Ok(s, Undefined) ELSE IF Val(fired) = False THEN Ok(s1, Undefined) ELSE CloseWatcher_close(s1, this, a)
