\* User activation (HTML §6.4). A page's usedAt is when its user last acted in it: Absent before that, and -1 once an API consumed it.
UserPagesIn(s, id) == <<id>> \o ConcatMap(WebFrames(s, WebPageAt(s, id).document), LAMBDA inner : UserPagesIn(s, inner))
UserPagesAbove(s, id) == LET above == WebParentPage(s, id) IN IF above = id THEN <<id>> ELSE <<id>> \o UserPagesAbove(s, above)
UserActivated(s, id) ==
  LET inner == SelectSeq(UserPagesIn(s, id), LAMBDA one : NavSameOrigin(NavOriginAt(s, one), NavOriginAt(s, id)))
      Note(acc, one) ==
        LET page == WebPageAt(acc, one) IN
        NoteWebPageAt(acc, one, [usedAt |-> WebState(acc).time, hasActed |-> TRUE, hasHistoryUse |-> TRUE, watchLimit |-> page.watchLimit + (IF page.mayWatchMore THEN 1 ELSE 0), mayWatchMore |-> FALSE])
      top == WebTopPage(s, id)
  IN NoteWebPageAt(WebFold(Note, s, WebUnique(UserPagesAbove(s, id) \o inner \o DockActs(s, id), 1, <<>>)), top, [payer |-> StorageSite(NavOriginAt(s, top))])
UserLasts == 5000
UserIsActive(s, id) == LET at == WebPageAt(s, id).usedAt IN at # Absent /\ (IF at = Absent THEN FALSE ELSE at >= 0 /\ WebState(s).time - at < UserLasts)
\* Capability Delegation. A page's delegated has what others passed on to it, each <<feature, when>>.
UserDelegates == {N("display-capture"), N("fullscreen"), N("payment")}
UserMay(s, id, feature) == UserIsActive(s, id) \/ (LET list == WebPageAt(s, id).delegated IN \E i \in DOMAIN list : list[i][1] = feature /\ WebState(s).time - list[i][2] < UserLasts)
UserWithout(s, id, feature) == SelectSeq(WebPageAt(s, id).delegated, LAMBDA one : one[1] # feature)
UserSpend(s, id, feature) == IF UserIsActive(s, id) THEN UserConsume(s, id) ELSE NoteWebPageAt(s, id, [delegated |-> UserWithout(s, id, feature)])
UserHasActed(s, id) == WebPageAt(s, id).hasActed
UserConsume(s, id) ==
  WebFold(LAMBDA acc, one : IF WebPageAt(acc, one).usedAt = Absent THEN acc ELSE NoteWebPageAt(acc, one, [usedAt |-> -1]), s, UserPagesIn(s, WebTopPage(s, id)) \o DockSpends(s, id))
UserConsumeHistory(s, id) == WebFold(LAMBDA acc, one : NoteWebPageAt(acc, one, [hasHistoryUse |-> FALSE]), s, UserPagesIn(s, WebTopPage(s, id)))
UserActivation_get_hasBeenActive(s, this) == Ok(s, Bool(UserHasActed(s, WebHomeOf(s, this))))
UserActivation_get_isActive(s, this) == Ok(s, Bool(UserIsActive(s, WebHomeOf(s, this))))

\* Close watchers (HTML §6.9). One is <<kind, object>>, of a script's CloseWatcher, a dialog or a popover, and a page's watchers are the
\* groups that one close request each closes.
CloseHas(s, id, watcher) == \E i \in DOMAIN WebPageAt(s, id).watchers : watcher \in Range(WebPageAt(s, id).watchers[i])
CloseStart(s, id, watcher) ==
  LET page == WebPageAt(s, id)
      groups == page.watchers
      next == IF Len(groups) < page.watchLimit THEN Append(groups, <<watcher>>) ELSE [groups EXCEPT ![Len(groups)] = Append(groups[Len(groups)], watcher)]
  IN SetWebPageAt(s, id, [watchers |-> next, mayWatchMore |-> TRUE])
CloseDrop(s, id, watcher) ==
  LET groups == WebPageAt(s, id).watchers
      left == [i \in DOMAIN groups |-> SelectSeq(groups[i], LAMBDA one : one # watcher)] \o <<>>
  IN IF id = 0 THEN s ELSE IF ~CloseHas(s, id, watcher) THEN s ELSE SetWebPageAt(s, id, [watchers |-> SelectSeq(left, LAMBDA group : group # <<>>)])
CloseIsOn(s, watcher) == watcher[1] # "dialog" \/ WebFlag(s, watcher[2], "isAsked") \/ Val(HTMLDialogElement_get_closedBy(s, watcher[2])) # SV("none")
CloseMay(s, id, watcher) == CloseHas(s, id, watcher) /\ CloseIsOn(s, watcher) /\ WebIsActive(s, WebPageAt(s, id).document)
CloseNow(s, id, watcher) ==
  LET dropped == CloseDrop(s, id, watcher)
      object == watcher[2]
  IN IF ~CloseMay(s, id, watcher) THEN s
     ELSE CASE watcher[1] = "script" -> WebFire(dropped, object, N("close")).s
            [] watcher[1] = "dialog" -> WebCloseDialog(dropped, object, WebSlotOr(s, object, "askedResult", Null), WebSlotOr(s, object, "askedSource", Null))
            [] OTHER -> WebHidePopover(dropped, object, TRUE, TRUE, FALSE, Null).s
\* Asks a watcher to close. Its v is whether the next one may close too.
CloseAsk(s, id, watcher, isUsers) ==
  LET page == WebPageAt(s, id)
      object == watcher[2]
      canPrevent == ~isUsers \/ (Len(page.watchers) < page.watchLimit /\ page.hasHistoryUse)
      busy == SetSlots(s, object, [isCanceling |-> TRUE])
      fired == IF watcher[1] = "popover" THEN Ok(busy, True) ELSE WebFireWith(busy, object, "Event", N("cancel"), [cancelable |-> Bool(canPrevent)])
      s1 == SetSlots(fired.s, object, [isCanceling |-> FALSE])
  IN IF ~CloseMay(s, id, watcher) \/ WebFlag(s, object, "isCanceling") THEN [s |-> s, v |-> TRUE]
     ELSE IF Val(fired) = False THEN [s |-> UserConsumeHistory(s1, id), v |-> FALSE] ELSE [s |-> CloseNow(s1, id, watcher), v |-> TRUE]
\* A user's close request. Its v is whether a watcher took it.
CloseByUser(s, id) ==
  LET groups == WebPageAt(s, id).watchers
      Step(acc, watcher) ==
        LET asked == CloseAsk(acc.s, id, watcher, TRUE) IN
        IF acc.isOver THEN acc ELSE [s |-> asked.s, v |-> acc.v \/ CloseIsOn(acc.s, watcher), isOver |-> ~asked.v]
      ran == WebFold(Step, [s |-> s, v |-> FALSE, isOver |-> FALSE], Reverse(groups[Len(groups)]))
      limit == WebPageAt(ran.s, id).watchLimit
  IN IF groups = <<>> THEN [s |-> s, v |-> FALSE] ELSE [s |-> SetWebPageAt(ran.s, id, [watchLimit |-> IF limit > 1 THEN limit - 1 ELSE limit]), v |-> ran.v]

CloseWatcher_new(s, this, a) ==
  LET signal == IF "signal" \in DOMAIN a[1] THEN a[1]["signal"] ELSE Null
      isAborted == signal # Null /\ (IF signal = Null THEN FALSE ELSE WebIsAborted(s, signal))
      started == CloseStart(SetSlots(s, this, [isCanceling |-> FALSE]), s.realmId, <<"script", this>>)
  IN IF ~WebIsActive(s, WebPage(s).document) THEN WebThrow(s, "InvalidStateError")
     ELSE Ok(IF isAborted THEN CloseDrop(started, s.realmId, <<"script", this>>) ELSE IF signal = Null THEN started ELSE WebAddAbort(started, signal, [kind |-> "closeWatcher", watcher |-> this]), this)
CloseWatcher_destroy(s, this, a) == Ok(CloseDrop(s, WebHomeOf(s, this), <<"script", this>>), Undefined)
CloseWatcher_close(s, this, a) == Ok(CloseNow(s, WebHomeOf(s, this), <<"script", this>>), Undefined)
CloseWatcher_requestClose(s, this, a) == Ok(CloseAsk(s, WebHomeOf(s, this), <<"script", this>>, FALSE).s, Undefined)

\* What a dialog's open attribute starts and ends (HTML §4.11.4). A document's slot dialogs lists its open ones.
DialogList(s, doc) == WebSlotOr(s, doc, "dialogs", <<>>)
DialogSetUp(s, dialog) ==
  LET doc == O(s, dialog).slots.doc IN
  IF dialog \in Range(DialogList(s, doc)) \/ ~WebIsConnected(s, dialog) \/ ~WebIsActive(s, doc) THEN s
  ELSE CloseStart(SetWebState(SetSlots(s, doc, [dialogs |-> Append(DialogList(s, doc), dialog)]), [hasOverlays |-> TRUE]), WebPageOfNode(s, dialog), <<"dialog", dialog>>)
DialogCleanUp(s, dialog) ==
  LET doc == O(s, dialog).slots.doc IN
  IF dialog \notin Range(DialogList(s, doc)) THEN s
  ELSE CloseDrop(SetSlots(s, doc, [dialogs |-> SelectSeq(DialogList(s, doc), LAMBDA one : one # dialog)]), WebPageOfNode(s, dialog), <<"dialog", dialog>>)
DialogAttrChanged(s, dialog, old, value) ==
  IF value = Null /\ old # Absent THEN DialogCleanUp(s, dialog) ELSE IF value # Null /\ old = Absent THEN DialogSetUp(s, dialog) ELSE s
WebRequestClose(s, dialog, result, source) ==
  LET asked == CloseAsk(SetSlots(s, dialog, [isAsked |-> TRUE, askedResult |-> result, askedSource |-> source]), WebPageOfNode(s, dialog), <<"dialog", dialog>>, FALSE).s
  IN IF ~WebIsOpen(s, dialog) \/ ~WebIsConnected(s, dialog) \/ ~WebIsActive(s, O(s, dialog).slots.doc) THEN s ELSE SetSlots(asked, dialog, [isAsked |-> FALSE, askedResult |-> Null, askedSource |-> Null])

\* Light dismiss (HTML §6.12.2 and §4.11.4), which a user's pointer down and up outside of what is open cause.
DismissOpenPopover(s, node) ==
  IF node = Null THEN Null
  ELSE IF (IF WebIs(s, node, "HTMLElement") THEN WebIsShowing(s, node) /\ WebModeOf(s, node) \in {"auto", "hint"} ELSE FALSE) THEN node ELSE DismissOpenPopover(s, WebFlatParent(s, node))
DismissTargetOf(s, node) ==
  LET isButton == WebIsHtml(s, node, {N("button")})
      ordered == IF isButton THEN WebReferred(s, node, N("commandfor")) ELSE Null
      type == IF isButton THEN WebButtonType(s, node) ELSE WebInputType(s, node)
      isSubmit == type \in {N("submit"), N("image")}
      isAuto == isButton /\ WebLower(WebAttrOf(s, node, N("type"))) \notin {N("submit"), N("reset"), N("button")}
      isSender == WebFormOwner(s, node) # Null /\ (isSubmit \/ isAuto \/ type = N("reset"))
      isPresser == isButton \/ (IF WebIsHtml(s, node, {N("input")}) THEN type \in {N("button"), N("submit"), N("reset"), N("image")} ELSE FALSE)
      own == IF ~isPresser THEN Null ELSE IF WebIsDisabled(s, node) \/ (isSubmit /\ WebFormOwner(s, node) # Null) THEN Null ELSE WebReferred(s, node, N("popovertarget"))
  IN IF ~isButton THEN own ELSE IF WebIsDisabled(s, node) THEN Null ELSE IF ordered = Null THEN own ELSE IF isSender \/ WebCommandOf(s, node) \notin {N("toggle-popover"), N("show-popover"), N("hide-popover")} THEN Null ELSE ordered
DismissTargetPopover(s, node) ==
  LET target == IF WebIs(s, node, "Element") THEN DismissTargetOf(s, node) ELSE Null
      isShown == IF target = Null THEN FALSE ELSE IF ~WebIs(s, target, "HTMLElement") THEN FALSE ELSE WebIsShowing(s, target) /\ WebPopoverState(s, target) \in {"auto", "hint"}
  IN IF node = Null THEN Null ELSE IF isShown THEN target ELSE DismissTargetPopover(s, WebFlatParent(s, node))
DismissPlace(s, doc, popover) ==
  LET autos == WebShowingList(s, doc, "auto")
      hints == WebShowingList(s, doc, "hint")
  IN IF popover \in Range(hints) THEN WebIndexIn(hints, popover) + Len(autos) + 1 ELSE IF popover \in Range(autos) THEN WebIndexIn(autos, popover) + 1 ELSE 0
DismissClicked(s, doc, node) ==
  LET clicked == DismissOpenPopover(s, node)
      target == DismissTargetPopover(s, node)
  IN IF DismissPlace(s, doc, clicked) > DismissPlace(s, doc, target) THEN clicked ELSE target
DismissPopovers(s, doc, target, isDown) ==
  LET above == DismissClicked(s, doc, target)
      s1 == SetSlots(s, doc, [popoverDown |-> Null])
  IN IF WebShowingList(s, doc, "auto") \o WebShowingList(s, doc, "hint") = <<>> THEN s
     ELSE IF isDown THEN SetSlots(s, doc, [popoverDown |-> above]) ELSE IF WebSlotOr(s, doc, "popoverDown", Null) # above THEN s1 ELSE WebHideUntil(s1, doc, above, FALSE, TRUE)
DismissDialogOf(s, node) == IF node = Null THEN Null ELSE IF WebIsHtml(s, node, {N("dialog")}) /\ WebIsOpen(s, node) THEN node ELSE DismissDialogOf(s, WebFlatParent(s, node))
DismissDialogs(s, doc, target, isInside, isDown) ==
  LET list == DialogList(s, doc)
      top == list[Len(list)]
      isBackdrop == WebIsHtml(s, target, {N("dialog")}) /\ WebIsOpen(s, target) /\ WebIsModal(s, target) /\ ~isInside
      near == IF isBackdrop THEN Null ELSE DismissDialogOf(s, target)
      s1 == SetSlots(s, doc, [dialogDown |-> Null])
  IN IF list = <<>> THEN s ELSE IF isDown THEN SetSlots(s, doc, [dialogDown |-> near])
     ELSE IF WebSlotOr(s, doc, "dialogDown", Null) # near \/ near = top \/ Val(HTMLDialogElement_get_closedBy(s1, top)) # SV("any") THEN s1
     ELSE CloseAsk(s1, WebPageOf(s, doc), <<"dialog", top>>, FALSE).s
DismissByUser(s, target, isInside, isDown) ==
  LET doc == O(s, target).slots.doc IN DismissDialogs(DismissPopovers(s, doc, target, isDown), doc, target, isInside, isDown)
