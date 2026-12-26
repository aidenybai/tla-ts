\* Document Picture-in-Picture. A page's dock is the last window that it opened above the others, and isDocked tells that a page is one.
\* A window opens at the lower right of the screen with 320 by 240 pixels, and takes at most four fifths of the screen's sides.
\* The next one opens where the last one of the page was, unless the page asks for a size or for the first place.
DockSize == <<320, 240>>
DockLeast == 100
DockFit(s, id, width, height) ==
  LET size == TurnSize(s)
      Most(i) == IF WebPageAt(s, id).isDocked THEN (NumToInt(size[i]) * 4) \div 5 ELSE NumToInt(size[i])
      Side(n, i) == IF n < DockLeast THEN DockLeast ELSE IF n > Most(i) THEN Most(i) ELSE n
  IN <<Side(width, 1), Side(height, 2)>>
\* Moves and resizes a top page's window, whose sides stay on the screen (CSSOM View §4).
DockPlace(s, id, left, top, width, height) ==
  LET size == TurnSize(s)
      fit == DockFit(s, id, width, height)
      Side(n, i) == LET most == NumToInt(size[i]) - fit[i] IN IF n > most THEN most ELSE IF n < 0 THEN 0 ELSE n
  IN ShowPut(s, id, <<Side(left, 1), Side(top, 2)>> \o fit)
\* Whether a script may move a window: only one that a script opened with a size of its own.
DockMay(s, id) == LET page == WebPageAt(s, id) IN ~page.isClosed /\ page.container = Null /\ page.isOpened /\ page.bounds # Absent
DockMove(s, this, Change(_)) ==
  LET id == WebPageOf(s, this)
      old == WebPageAt(s, id).bounds
      new == Change(old)
  IN Ok(IF id = 0 THEN s ELSE IF ~DockMay(s, id) \/ WebPageAt(s, id).isDocked THEN s ELSE DockPlace(s, id, new[1], new[2], old[3], old[4]), Undefined)
DockResize(s, this, Change(_)) ==
  LET id == WebPageOf(s, this)
      old == WebPageAt(s, id).bounds
      new == Change(old)
      isDocked == WebPageAt(s, id).isDocked
  IN IF id = 0 THEN Ok(s, Undefined) ELSE IF ~DockMay(s, id) THEN Ok(s, Undefined) ELSE IF isDocked /\ ~UserIsActive(s, id) THEN WebThrow(s, "NotAllowedError")
     ELSE Ok(DockPlace(IF isDocked THEN UserConsume(s, id) ELSE s, id, old[1], old[2], new[1], new[2]), Undefined)
Window_moveTo(s, this, a) == DockMove(s, this, LAMBDA old : <<NumToInt(a[1].value), NumToInt(a[2].value)>>)
Window_moveBy(s, this, a) == DockMove(s, this, LAMBDA old : <<NumToInt(NumAdd(a[1].value, NumFromInt(old[1]))), NumToInt(NumAdd(a[2].value, NumFromInt(old[2])))>>)
Window_resizeTo(s, this, a) == DockResize(s, this, LAMBDA old : <<NumToInt(a[1].value), NumToInt(a[2].value)>>)
Window_resizeBy(s, this, a) == DockResize(s, this, LAMBDA old : <<NumToInt(NumAdd(a[1].value, NumFromInt(old[3]))), NumToInt(NumAdd(a[2].value, NumFromInt(old[4])))>>)

\* The page of a page's open window, or 0.
DockOf(s, id) ==
  LET dock == WebPageAt(s, id).dock
      at == WebPageOf(s, dock)
      page == WebPageAt(s, at)
  IN IF dock = Null THEN 0 ELSE IF at = 0 THEN 0 ELSE IF page.isClosed \/ page.isClosing THEN 0 ELSE at
\* The page that opened a page's window, or 0.
DockOpener(s, id) == LET top == WebPageAt(s, WebTopPage(s, id)) IN IF ~top.isDocked \/ top.opener = Null THEN 0 ELSE LET from == WebPageOf(s, top.opener) IN IF WebPageAt(s, from).isClosed THEN 0 ELSE from
DockShut(s, id) ==
  IF WebPageAt(s, id).isClosed \/ WebPageAt(s, id).isClosing THEN s
  ELSE WebInPage(s, id, LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "close"])).s
\* Closes the window that belongs to a page that goes away.
DockLeave(s, id) == LET dock == DockOf(s, id) IN IF dock = 0 THEN s ELSE DockShut(s, dock)
\* The pages that a user's act in a page also activates, and those whose activation one consumes along with it.
DockActs(s, id) ==
  LET dock == DockOf(s, WebTopPage(s, id))
      from == DockOpener(s, id)
  IN (IF from = 0 THEN <<>> ELSE <<from>>) \o (IF dock = 0 THEN <<>> ELSE SelectSeq(UserPagesIn(s, dock), LAMBDA one : NavSameOrigin(NavOriginAt(s, one), NavOriginAt(s, dock))))
DockSpends(s, id) ==
  LET dock == DockOf(s, WebTopPage(s, id))
      from == DockOpener(s, id)
  IN (IF from = 0 THEN <<>> ELSE UserPagesIn(s, from)) \o (IF dock = 0 THEN <<>> ELSE UserPagesIn(s, dock))

Window_get_documentPictureInPicture(s, this) == WebSame(s, WebPageAt(s, WebPageOf(s, this)).document, "docks", "DocumentPictureInPicture", DeviceTarget @@ [realm |-> WebPageOf(s, this)])
DocumentPictureInPicture_get_window(s, this) == LET id == WebHomeOf(s, this) IN Ok(s, IF DockOf(s, id) = 0 THEN Null ELSE WebPageAt(s, id).dock)
DockOpen(s, width, height, isFirst) ==
  LET here == s.realmId
      last == WebPage(s).dock
      size == TurnSize(s)
      opened == WebOpenPage(DockLeave(UserConsume(s, here), here), Null, WebProxy(s, here), EmptyStr)
      copied == StorageCopy(opened.s, here, opened.v)
      doc == WebPageAt(copied, opened.v).document
      proxy == WebProxy(copied, opened.v)
      marked == SetWebPageAt(SetSlots(copied, doc, [mode |-> WebMode(s, WebPage(s).document)]), opened.v, [isDocked |-> TRUE, isPopup |-> TRUE, isShowing |-> TRUE, bounds |-> <<0, 0>> \o DockSize])
      fit == IF width = 0 THEN DockSize ELSE DockFit(marked, opened.v, width, height)
      place == IF isFirst \/ width # 0 \/ last = Null THEN <<NumToInt(size[1]) - fit[1], NumToInt(size[2]) - fit[2]>> \o fit ELSE WebPageAt(s, WebPageOf(s, last)).bounds
      sized == SetWebPageAt(marked, opened.v, [bounds |-> place])
  IN [s |-> FocusSoon(NoteWebPage(sized, [dock |-> proxy]), opened.v), v |-> proxy]
DocumentPictureInPicture_requestWindow(s, this, a) ==
  LET id == WebHomeOf(s, this)
      page == WebPageAt(s, id)
      width == NumToInt(a[1]["width"].value)
      height == NumToInt(a[1]["height"].value)
      opened == WebInPage(s, id, LAMBDA t : DockOpen(t, width, height, a[1]["preferInitialWindowPlacement"] = True))
      told == [kind |-> "event", target |-> this, iface |-> "DocumentPictureInPictureEvent", type |-> N("enter"), init |-> [window |-> opened.v]]
  IN IF page.isClosed THEN WebThrow(s, "NotAllowedError") ELSE IF page.container # Null \/ page.isDocked \/ ~UserIsActive(s, id) THEN WebThrow(s, "NotAllowedError")
     ELSE IF (width = 0) # (height = 0) THEN ThrowError(s, "RangeError")
     ELSE WebResolved(WebInPage(opened.s, id, LAMBDA t : WebAddTimer(t, NumFromInt(0), told)).s, opened.v)
