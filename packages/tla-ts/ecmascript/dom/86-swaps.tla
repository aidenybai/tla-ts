
\* The events of a page that gives way to another document (HTML §7.4.6.2) and of one that is shown for the first time (§7.4.6.3).
SwapHears(s, type) == \E i \in DOMAIN WebListeners(s, Intrinsic(s, "GlobalObject")) : WebListeners(s, Intrinsic(s, "GlobalObject"))[i].type = type
\* A swap is [entry, type, isNear]: the session history entry of the new document, how the navigation went, and whether the old page may know of it.
SwapFire(s, swap, morph) ==
  LET window == Intrinsic(s, "GlobalObject")
      nav == Window_get_navigation(s, window)
      current == NaviCurrent(nav.s, Val(nav))
      known == NaviIndexOf(nav.s, Val(nav), swap.entry.id)
      made == CASE swap.type = "reload" -> [s |-> nav.s, v |-> current] [] swap.type = "traverse" /\ known # {} -> [s |-> nav.s, v |-> NaviGet(nav.s, Val(nav), "list")[CHOOSE i \in known : TRUE]]
                [] OTHER -> NaviEntryObject(nav.s, swap.entry)
      activation == WebAlloc(made.s, "NavigationActivation", [from |-> current, entry |-> made.v, type |-> swap.type])
      Fired(t, value) == WebFireWith(t, window, "PageSwapEvent", N("pageswap"), [activation |-> value, viewTransition |-> morph]).s
  IN IF ~SwapHears(s, N("pageswap")) THEN s ELSE IF ~swap.isNear THEN Fired(s, Null) ELSE Fired(activation.s, activation.v)
\* Unloads a page whose place a new document takes.
SwapLeave(s, id, swap) ==
  LET freed == IF WebPageAt(s, id).container = Null THEN TurnFree(s, id) ELSE s
      s1 == NavTellFrames(freed, id)
  IN WebClosePage(WebInPage(s1, id, LAMBDA t : [s |-> NavHide(IF swap.isTold THEN t ELSE SwapFire(t, swap, Null))]).s, id)
\* Before a frame shows them, pages are revealed.
SwapReveal(s) ==
  LET Is(id) == LET page == WebPageAt(s, id) IN ~page.isRevealed /\ ~page.isClosed /\ page.worker = Absent /\ ~BlocksPage(s, id)
      Reveal(t, id) ==
        LET Shown(u) ==
              LET begun == MorphArrive(u)
                  fired == IF SwapHears(u, N("pagereveal")) THEN WebFireWith(begun.s, Intrinsic(u, "GlobalObject"), "PageRevealEvent", N("pagereveal"), [viewTransition |-> begun.v]).s ELSE begun.s
              IN [s |-> IF begun.v = Null THEN fired ELSE WebCheckpoint(MorphActivate(fired, begun.v))]
        IN IF WebPageAt(t, id).isClosed THEN t ELSE WebInPage(NoteWebPageAt(t, id, [isRevealed |-> TRUE]), id, Shown).s
  IN WebFold(Reveal, s, SelectSeq([id \in 1..Len(s.realms) |-> id], Is))
\* Whether a page that shows nothing yet has something to do once it does.
SwapWaits(s) ==
  LET Is(id) == LET page == WebPageAt(s, id) IN ~page.isRevealed /\ BlocksPage(s, id) /\ (page.inbound # Absent \/ WebInPage(s, id, LAMBDA t : [s |-> t, v |-> SwapHears(t, N("pagereveal"))]).v)
  IN \E id \in 1..Len(s.realms) : Is(id)
\* A listener for its page's reveal needs a frame, unless the page has loaded and so was shown before.
SwapAwait(s) == IF WebPage(s).isRevealed THEN s ELSE IF WebPage(s).isLoaded THEN NoteWebPage(s, [isRevealed |-> TRUE]) ELSE WebFrameLater(s)
