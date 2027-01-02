\* Screen Orientation, of a screen that a page can turn, and a driver's minimizing of windows. The agent's screen is [held, natural, lock]:
\* the type that the device is held in, landscape or portrait, and the lock, Absent without one. A page's turned is the type and angle
\* that its ScreenOrientation last heard of, Absent while they are the screen's, and its locking the promise of a lock on its way.
TurnSide(type) == IF FetchStarts(type, N("portrait")) THEN N("portrait") ELSE N("landscape")
TurnType(s) ==
  LET screen == WebState(s).screen
      lock == screen.lock
  IN IF lock \in {Absent, N("any")} THEN screen.held ELSE IF lock = N("natural") THEN screen.natural \o N("-primary")
     ELSE IF lock \notin {N("landscape"), N("portrait")} THEN lock ELSE IF TurnSide(screen.held) = lock THEN screen.held ELSE lock \o N("-primary")
TurnAngle(s) ==
  LET natural == WebState(s).screen.natural
      type == TurnType(s)
      isSecond == type \in {N("landscape-secondary"), N("portrait-secondary")}
  IN (IF TurnSide(type) = natural THEN 0 ELSE 90) + (IF isSecond THEN 180 ELSE 0)
TurnNow(s) == <<TurnType(s), TurnAngle(s)>>
TurnKnown(s, id) == LET turned == WebPageAt(s, id).turned IN IF turned = Absent THEN TurnNow(s) ELSE turned
\* The size of the screen and of a window that fills it.
TurnSize(s) == IF TurnSide(TurnType(s)) = N("portrait") THEN <<CssViewport[2], CssViewport[1]>> ELSE CssViewport
\* Changes the screen. Pages know what it was until they're told, and a window that isn't in a frame may have a new size.
TurnTo(s, screen) ==
  LET now == TurnNow(s)
      Keep(acc, id) ==
        LET page == WebPageAt(acc, id)
            isTop == page.container = Null /\ page.viewed = Absent
        IN IF page.isClosed \/ page.worker # Absent THEN acc
           ELSE SetWebPageAt(acc, id, [turned |-> TurnKnown(s, id), viewed |-> IF isTop THEN ViewSizeAt(acc, id) ELSE page.viewed])
      kept == WebFold(Keep, s, [id \in 1..Len(s.realms) |-> id] \o <<>>)
      changed == SetWebState(kept, [screen |-> screen])
      isSame == LET bare == SetWebState(s, [screen |-> screen]) IN TurnNow(bare) = now
  IN IF isSame THEN SetWebState(s, [screen |-> screen]) ELSE IF WebState(s).isWatching THEN WebFrameLater(changed) ELSE changed
TurnHasAttention(s, id) == DeviceIsLive(s, id) /\ (IF DeviceIsLive(s, id) THEN WebTopPage(s, id) = WebState(s).front ELSE FALSE)
\* Tells some pages of what the screen has become (§7.4).
TurnTell(s, ids) ==
  LET now == TurnNow(s)
      Tell(acc, id) ==
        IF ~TurnHasAttention(acc, id) \/ DeviceIsHidden(acc, id) \/ TurnKnown(acc, id) = now THEN acc
        ELSE WebInPage(acc, id, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "device", step |-> "turned", page |-> id, turned |-> now])).s
  IN WebFold(Tell, s, ids)
TurnTold(s, task) ==
  LET s1 == SetWebPageAt(s, task.page, [turned |-> task.turned])
      screen == Window_get_screen(s1, WebWindowAt(s1, task.page))
      own == Screen_get_orientation(screen.s, Val(screen))
  IN WebFire(own.s, Val(own), N("change")).s
\* Refuses the lock that a page waits for, if any (§7.2).
TurnRefuse(s, id) ==
  LET promise == WebPageAt(s, id).locking
      s1 == SetWebPageAt(s, id, [locking |-> Absent])
  IN IF promise = Absent THEN s ELSE WebInPage(s1, id, LAMBDA t : [s |-> DeviceRefusal(t, promise, "AbortError")]).s
\* Applies a lock, or Absent for none, for a page (§7.3). The screen takes 100 milliseconds to turn.
TurnApply(s, id, lock) ==
  LET top == WebTopPage(s, id)
      others == SelectSeq(UserPagesIn(s, top), LAMBDA one : one # id)
  IN WebInPage(WebFold(TurnRefuse, s, others), top, LAMBDA t : WebAddTimer(t, NumFromInt(100), [kind |-> "device", step |-> "turn", page |-> id, top |-> top, lock |-> lock, doc |-> WebPageAt(t, id).document, promise |-> WebPageAt(t, id).locking])).s
\* The screen has turned for a request, which settles its own promise and not that of a later one.
TurnGot(s, task) ==
  LET promise == IF WebPageAt(s, task.page).locking = task.promise THEN task.promise ELSE Absent
      turned == TurnTo(IF promise = Absent THEN s ELSE SetWebPageAt(s, task.page, [locking |-> Absent]), [WebState(s).screen EXCEPT !.lock = task.lock])
      Close(t) == LET e == WebException(t, "AbortError", WebExceptionNames["AbortError"]) IN [s |-> StreamReject(e.s, task.promise, e.v)]
      isGone == IF DeviceIsLive(s, task.page) THEN WebPageAt(s, task.page).document # task.doc ELSE TRUE
      told == TurnTell(turned, UserPagesIn(turned, task.top))
  IN IF isGone THEN IF promise = Absent THEN s ELSE WebInPage(SetWebPageAt(s, task.page, [locking |-> Absent]), task.page, Close).s ELSE IF promise = Absent THEN told ELSE WebInPage(told, task.page, LAMBDA t : [s |-> DeviceAfter(t, promise, Undefined)]).s
\* Frees the screen where a document leaves fullscreen or a window its page (§7.6 and §7.7).
TurnFree(s, id) ==
  LET ids == UserPagesIn(s, WebTopPage(s, id))
      isFree == WebState(s).screen.lock = Absent /\ \A i \in DOMAIN ids : WebPageAt(s, ids[i]).locking = Absent
  IN IF isFree THEN s ELSE TurnApply(TurnRefuse(s, id), WebTopPage(s, id), Absent)
\* The name of the exception that a page's lock or unlock throws, or "" (§6.4).
TurnFault(s, id) ==
  IF ~TurnHasAttention(s, id) THEN "InvalidStateError" ELSE IF "orientation" \in WebPageAt(s, id).flags \/ DeviceIsHidden(s, id) THEN "SecurityError" ELSE ""
ScreenOrientation_get_type(s, this) == Ok(s, Str(TurnKnown(s, WebHomeOf(s, this))[1]))
ScreenOrientation_get_angle(s, this) == Ok(s, IntV(TurnKnown(s, WebHomeOf(s, this))[2]))
ScreenOrientation_lock(s, this, a) ==
  LET id == WebHomeOf(s, this)
      fault == TurnFault(s, id)
      promise == StreamNewPromise(TurnRefuse(s, id))
  IN IF fault # "" THEN LockRefused(s, fault) ELSE Ok(TurnApply(SetWebPageAt(promise.s, id, [locking |-> promise.v]), id, a[1].value), promise.v)
ScreenOrientation_unlock(s, this, a) ==
  LET id == WebHomeOf(s, this)
      fault == TurnFault(s, id)
  IN IF fault # "" THEN WebThrow(s, fault) ELSE Ok(IF WebState(s).screen.lock = Absent THEN s ELSE TurnApply(TurnRefuse(s, id), id, Absent), Undefined)
\* What a driver turns the device to, whose type "none" is as the host's own.
TurnHold(s, id, type, natural) ==
  LET start == WebAgentStart.screen
      held == IF type = N("none") THEN start ELSE [start EXCEPT !.held = type, !.natural = natural]
      turned == TurnTo(s, [held EXCEPT !.lock = WebState(s).screen.lock])
  IN TurnTell(turned, UserPagesIn(turned, WebTopPage(turned, id)))

\* Updates the visibility of a page that a driver hides or shows (HTML §6.2).
ShowPage(s, id, isHidden) ==
  LET doc == WebPageAt(s, id).document
      Change(t) ==
        LET here == PerfHere(SetSlots(IF isHidden THEN SetWebPageAt(DeedsHidden(t, id), id, [loaf |-> Absent]) ELSE t, doc, [isHidden |-> isHidden]))
            entry == PerfEntry(here.s, "VisibilityStateEntry", IF isHidden THEN N("hidden") ELSE N("visible"), N("visibility-state"), WebNowNumber(here.s), PosZero, <<>>)
            told == TurnTell(PerfQueue(entry.s, here.v, entry.v), <<id>>)
        IN [s |-> WebFireWith(IF isHidden THEN MorphHidden(WakeFreeAll(told, doc), doc) ELSE told, doc, "Event", N("visibilitychange"), [bubbles |-> True]).s]
      \* A passage that the page found in the background comes into view now.
      Show(t) == LET changed == Change(t).s IN [s |-> IF isHidden \/ ~WebPage(changed).isLoaded \/ WebPage(changed).passage.list = <<>> THEN changed ELSE ViewToFragment(changed, doc)]
  IN IF ~DeviceIsLive(s, id) THEN s ELSE IF DeviceIsHidden(s, id) = isHidden THEN s ELSE CaptureWake(WebInPage(s, id, Show).s)
ShowWindow(s, id, isHidden) == WebFold(LAMBDA acc, one : ShowPage(acc, one, isHidden), s, UserPagesIn(s, WebTopPage(s, id)))
\* A window's place as a driver reads it, and the window that it places (WebDriver §11.8).
ShowRect(s, id) ==
  LET bounds == WebInPage(s, id, LAMBDA t : [s |-> t, v |-> WebBounds(t)]).v
      made == WebRecord(s, <<<<SV("x"), IntV(bounds[1])>>, <<SV("y"), IntV(bounds[2])>>, <<SV("width"), IntV(bounds[3])>>, <<SV("height"), IntV(bounds[4])>>>>)
  IN Ok(made.s, made.v)
\* Gives a top page's window another place, which its next frame tells it of.
ShowPut(s, top, bounds) ==
  LET noted == IF WebPageAt(s, top).viewed = Absent THEN SetWebPageAt(s, top, [viewed |-> ViewSizeAt(s, top)]) ELSE s
  IN IF WebPageAt(s, top).bounds = bounds THEN s ELSE WebFrameLater(SetWebPageAt(noted, top, [bounds |-> bounds]))
ShowAt(s, id, given) ==
  LET top == WebTopPage(s, id)
      old == WebInPage(s, id, LAMBDA t : [s |-> t, v |-> WebBounds(t)]).v
      Side(name, i) == IF name \in DOMAIN given THEN NumToInt(MathFloor(given[name].value)) ELSE old[i]
      new == <<Side("x", 1), Side("y", 2), Side("width", 3), Side("height", 4)>>
  IN ShowRect(ShowWindow(IF new = old THEN s ELSE ShowPut(s, top, new), id, FALSE), id)
