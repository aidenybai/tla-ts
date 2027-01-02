\* A tour checks a page in every order of what can happen to it. A step is an act of the user's or one task. The agent's tour is Absent, or
\* [entries, hasHover], with the modules that the page's script elements ran and whether its text may ask what the mouse is over. HTML lets any timer be late, but a timer waits for those of its page that
\* started before it with no longer a delay (§8.7), so a tour's timers keep the order that they started in and no clock.
TourStart(s, hasHover) == SetWebPage(SetWebState(s, [tour |-> [entries |-> <<>>, hasHover |-> hasHover], sequence |-> TourNames, nextFrame |-> TourNames + 2 ^ 24]), [nextHandle |-> TourNames + 2 ^ 25])
\* Where the numbers start that a tour gives as names, of which a page can tell no more than which are equal.
TourNames == 60 * 2 ^ 24
TourIsOn(s) == WebState(s).tour # Absent
TourRead(s, what) == IF TourIsOn(s) THEN WebStopWhere("a page that reads " \o what \o ", in a check of every order") ELSE s
TourEntered(s, m) == IF TourIsOn(s) THEN SetWebState(s, [tour |-> [WebState(s).tour EXCEPT !.entries = Append(@, m)]]) ELSE s

TourIsTimer(task) == task.task.kind = "timer"
TourWait(task) == LET delay == NumToInt(task.task.delay) IN IF task.nesting > 5 THEN LayoutMax(4, delay) ELSE LayoutMax(0, delay)
\* The task that a tour's page runs next while it loads, which is no timer.
TourNext(s, tasks) ==
  LET others == SelectSeq([i \in DOMAIN tasks |-> i] \o <<>>, LAMBDA i : ~TourIsTimer(tasks[i]))
      at == WebNextTask(s, [i \in DOMAIN others |-> tasks[others[i]]] \o <<>>, 1)
  IN IF at > Len(others) THEN Len(tasks) + 1 ELSE others[at]
\* The tasks that can run next.
TourTasks(s) ==
  LET tasks == WebState(s).tasks
      next == TourNext(s, tasks)
      Waits(i) == \E j \in 1..(i - 1) : TourIsTimer(tasks[j]) /\ tasks[j].page = tasks[i].page /\ TourWait(tasks[j]) <= TourWait(tasks[i])
  IN {i \in DOMAIN tasks : i = next \/ (TourIsTimer(tasks[i]) /\ ~Waits(i))}
\* The kinds of the tasks that finish what a user's act began, before the user acts again.
TourPrompt == {"picked", "selection", "selectionChanged", "toggling", "front", "scroll"}
\* Whether a task is one of those, or a frame that does nothing that a script can tell.
TourIsQuiet(s, task) ==
  LET state == WebState(s) IN task.task.kind \in TourPrompt \/ (task.task.kind = "event" /\ (IF task.task.kind = "event" THEN task.task.iface = "Event" ELSE FALSE)) \/ (task.task.kind = "frame" /\ state.frames = <<>> /\ ~state.isWatching /\ ~state.isTiming /\ state.timelines = <<>> /\ state.moving = <<>>)
\* Runs the tasks that are quiet, and starts the next step.
TourRest(given) ==
  LET s == WebTasksReady(given)
      tasks == WebState(s).tasks
      at == TourNext(s, tasks)
      isQuiet == IF at > Len(tasks) THEN FALSE ELSE TourIsQuiet(s, tasks[at])
  IN IF isQuiet THEN TourRest(WebTaskRan(s, at)) ELSE TourSet(MotionAllStyled(s))
\* Sets the clock back, so that every step starts at one time, unless something moves with it. A click is never the second of a pair, and
\* the mouse leaves unseen where nothing asks what it is over.
TourMoves == {N("mouseover"), N("mouseout"), N("mouseenter"), N("mouseleave"), N("mousemove"), N("pointerover"), N("pointerout"), N("pointerenter"), N("pointerleave"), N("pointermove"), N("pointerrawupdate")}
TourClock == 1024
TourSet(s) ==
  LET state == WebState(s)
      isStill == state.moving = <<>> /\ state.timelines = <<>>
      Kept(task) == [task EXCEPT !.at = IF TourIsTimer(task) THEN TourClock ELSE LayoutMax(TourClock, TourClock + @ - state.time), !.nesting = LayoutMin(6, @)]
      isHeld == \E i \in DOMAIN state.tasks : state.tasks[i].task.kind = "hold"
      Used(t, id) == IF WebPageAt(t, id).usedAt \in {Absent, -1} THEN t ELSE NoteWebPageAt(t, id, [usedAt |-> TourClock])
      nodes == WebInclusiveDescendants(s, WebPage(s).document)
      isHovering == state.tour.hasHover \/ TourHears(s, Intrinsic(s, "GlobalObject"), TourMoves) \/ \E node \in Range(nodes) : TourHears(s, node, TourMoves)
      user == IF isHovering THEN state.user ELSE [state.user EXCEPT !.pointers = <<>>, !.over = Null, !.mouse = Null, !.mouseLine = <<>>, !.isMouseAgain = FALSE]
      even == SetWebState(s, [tasks |-> [i \in DOMAIN state.tasks |-> Kept(state.tasks[i])] \o <<>>, time |-> TourClock, tenths |-> 0, frameAt |-> LayoutMin(TourClock, state.frameAt), nesting |-> 0, user |-> [user EXCEPT !.clicked = Absent, !.pointers = [i \in DOMAIN @ |-> IF isHeld THEN @[i] ELSE [@[i] EXCEPT !.press = 0]] \o <<>>]])
  IN IF isStill THEN WebFold(Used, even, [id \in DOMAIN s.realms |-> id] \o <<>>) ELSE s
TourRun(s, at) == TourRest(WebTaskRan(s, at))

\* Whether no more than some number of timers of each function wait.
TourStays(s, calls) ==
  LET timers == SelectSeq(WebState(s).tasks, TourIsTimer)
      code == [i \in DOMAIN timers |-> LET handler == timers[i].task.handler IN IF ~IsObject(handler) THEN <<"value", handler>> ELSE IF "sourceText" \in DOMAIN O(s, handler).slots THEN <<"text", O(s, handler).slots.sourceText>> ELSE <<"value", handler>>]
  IN \A i \in DOMAIN code : Cardinality({j \in DOMAIN code : code[j] = code[i]}) <= calls

\* What a user can do: click what a click may do something at, where nothing covers it, empty a text field or type into an empty one, pick
\* another option, and press Enter or Escape where that can do something. An act is [kind, element, x, y, units].
\* TourActs gives them with the state, which then has its layout.
TourPresses == {N("click"), N("mousedown"), N("mouseup"), N("pointerdown"), N("pointerup"), N("auxclick")}
TourKeys == {N("keydown"), N("keyup"), N("keypress")}
TourHears(s, node, types) == \E heard \in Range(WebListeners(s, node)) : heard.type \in types
TourHearsUp(s, node, types) == \E type \in types : UserHears(s, node, type)
TourIsPressed(s, node) ==
  IF WebIsHtml(s, node, {N("input")}) THEN ~EditIsText(s, node) /\ WebInputType(s, node) \notin {N("hidden"), N("file"), N("range"), N("color")}
  ELSE WebIsHtml(s, node, {N("button"), N("summary")}) \/ (WebIsLink(s, node) /\ WebHasAttr(s, node, N("href")))
TourIsField(s, node) == EditIsText(s, node) /\ WebIsMutable(s, node)
TourIsLeaf(s, node) == \A child \in Range(WebChildren(s, node)) : ~WebIs(s, child, "Element")
TourTexts == <<N("a")>>
TourActs(given) ==
  LET doc == WebPage(given).document
      focused == WebPage(given).focused
      nodes == SelectSeq(WebDescendants(given, doc), LAMBDA node : WebIs(given, node, "HTMLElement"))
      Act(kind, node, x, y, units) == [kind |-> kind, element |-> node, x |-> x, y |-> y, units |-> units]
      IsClicked(node) == TourIsPressed(given, node) \/ TourHears(given, node, TourPresses) \/ (TourIsLeaf(given, node) /\ TourHearsUp(given, node, TourPresses))
      Take(acc, node) ==
        LET s == acc.s
            isSelect == WebIsHtml(s, node, {N("select")})
            isField == TourIsField(s, node)
            isAsked == ~WebIsDisabled(s, node) /\ (isSelect \/ isField \/ IsClicked(node))
            got == ViewOf(s, node)
            box == ViewBounds(ViewBoxes(got, got.own))
            middle == <<NumDivide(NumAdd(box[1], box[3]), NumFromInt(2)), NumDivide(NumAdd(box[2], box[4]), NumFromInt(2))>>
            hit == UserHit(got.s, s.realmId, middle[1], middle[2])
            isReached == IF got.own = <<>> \/ hit.node = Null THEN FALSE ELSE WebIsIncludingAncestor(hit.s, node, hit.node)
            clicks == IF IsClicked(node) THEN <<Act("click", node, middle[1], middle[2], <<>>)>> ELSE <<>>
            typed == IF ~isField THEN <<>> ELSE IF EditTextOf(s, node) # <<>> THEN <<Act("empty", node, middle[1], middle[2], <<>>)>> ELSE [i \in DOMAIN TourTexts |-> Act("type", node, middle[1], middle[2], TourTexts[i])]
            now == WebSelected(s, node)
            picks == IF ~isSelect THEN <<>> ELSE LET options == SelectSeq(WebOptions(s, node), LAMBDA option : ~WebIsDisabled(s, option) /\ option \notin Range(now)) IN [i \in DOMAIN options |-> Act("pick", options[i], middle[1], middle[2], <<>>)]
        IN IF ~isAsked THEN acc ELSE [s |-> hit.s, acts |-> IF isReached THEN acc.acts \o clicks \o typed \o picks ELSE acc.acts]
      target == IF focused = Null THEN WebBody(given, doc) ELSE focused
      isHeard == target # Null /\ (IF target = Null THEN FALSE ELSE TourHearsUp(given, target, TourKeys))
      isSent == focused # Null /\ (IF focused = Null THEN FALSE ELSE WebIsHtml(given, focused, {N("input")}) /\ TourIsField(given, focused) /\ WebFormOwner(given, focused) # Null)
      enters == IF isHeard \/ isSent THEN <<Act("Enter", target, PosZero, PosZero, <<57350>>)>> ELSE <<>>
      escapes == IF isHeard \/ \E node \in Range(nodes) : WebIsHtml(given, node, {N("dialog")}) /\ WebHasAttr(given, node, N("open")) THEN <<Act("Escape", target, PosZero, PosZero, <<57356>>)>> ELSE <<>>
      taken == WebFold(Take, [s |-> given, acts |-> <<>>], nodes)
  IN [taken EXCEPT !.acts = @ \o enters \o escapes]
\* Runs a user's act as a task of its own.
TourUser(given, fields) ==
  LET s == WebTasksReady(given)
      promise == StreamNewPromise(s)
      act == fields @@ [kind |-> <<>>, x |-> PosZero, y |-> PosZero, button |-> 0, source |-> N("mouse"), pointer |-> N("mouse"), deltaX |-> IntV(0), deltaY |-> IntV(0), key |-> <<>>, name |-> <<>>, state |-> <<>>, data |-> Null, element |-> Null, view |-> Null,
                        shape |-> [width |-> IntV(1), height |-> IntV(1), pressure |-> Absent, tangentialPressure |-> IntV(0), twist |-> IntV(0)]]
      added == WebAddTimer(promise.s, PosZero, [kind |-> "user", act |-> act, promise |-> promise.v])
      tasks == WebState(added.s).tasks
  IN WebTaskRan(added.s, CHOOSE i \in DOMAIN tasks : tasks[i].order = added.v)
TourKey(s, units) == TourUser(TourUser(s, [kind |-> N("keydown"), key |-> units]), [kind |-> N("keyup"), key |-> units])
TourClick(s, x, y) ==
  LET At(t, kind) == TourUser(t, [kind |-> kind, x |-> x, y |-> y]) IN At(At(At(s, N("move")), N("down")), N("up"))
TourDo(s, act) ==
  LET Focused(t) == TourUser(t, [kind |-> N("focus"), element |-> act.element])
      Erase(t, unit) == TourKey(t, <<57347>>)
  IN TourRest(CASE act.kind = "click" -> TourClick(s, act.x, act.y)
                 [] act.kind = "type" -> WebFold(LAMBDA t, unit : TourKey(t, <<unit>>), Focused(s), act.units)
                 [] act.kind = "empty" -> WebFold(Erase, Focused(s), EditTextOf(s, act.element))
                 [] act.kind = "pick" -> WebTasksReady(KeyPicks(s, act.element))
                 [] OTHER -> TourKey(s, act.units))
\* What a trace calls an act or a task: its kind, and an element's name, id and words or a timer's delay.
TourActName(s, act) ==
  LET node == act.element
      id == WebAttrOrAbsent(s, node, N("id"))
      words == WebStripSpaces(Val(Node_get_textContent(s, node)).value)
  IN [kind |-> act.kind, name |-> O(s, node).slots.local \o (IF id = Absent THEN <<>> ELSE <<35>> \o id) \o (IF words = <<>> \/ Len(words) > 40 THEN <<>> ELSE N(" \"") \o words \o N("\"")) \o (IF act.kind = "type" THEN <<32>> \o act.units ELSE <<>>)]
TourTaskName(task) == [kind |-> task.task.kind, name |-> IF TourIsTimer(task) THEN NumToString(NumFromInt(TourWait(task))) \o N(" ms") ELSE <<>>]

\* What a trace shows of a page: its body without the scripts, and what its controls hold, as [name, value].
TourMarkup(s) ==
  LET body == WebBody(s, WebPage(s).document) IN
  IF body = Null THEN <<>> ELSE WebStrip(ConcatMap(SelectSeq(WebChildren(s, body), LAMBDA child : ~WebIsHtml(s, child, {N("script"), N("style")})), LAMBDA child : HtmlSerializeOne(s, child)))
TourValues(s) ==
  LET nodes == SelectSeq(WebDescendants(s, WebPage(s).document), LAMBDA node : EditIsText(s, node) \/ WebIsHtml(s, node, {N("select"), N("input")}))
      Named(node) == LET id == WebAttrOrAbsent(s, node, N("id")) IN O(s, node).slots.local \o (IF id = Absent THEN <<>> ELSE <<35>> \o id)
      Held(node) ==
        IF EditIsText(s, node) THEN EditTextOf(s, node) ELSE IF WebIsHtml(s, node, {N("select")}) THEN LET picked == WebSelected(s, node) IN IF picked = <<>> THEN <<>> ELSE WebOptionText(s, picked[1])
        ELSE IF WebInputType(s, node) \in {N("checkbox"), N("radio")} THEN IF WebFlag(s, node, "isChecked") THEN N("on") ELSE N("off") ELSE WebTextOf(s, node)
  IN [i \in DOMAIN nodes |-> [name |-> Named(nodes[i]), value |-> Held(nodes[i])]]

\* The exports of a page's own module scripts, functions that take nothing, are what must hold: those that don't, as their names.
TourBroken(s) ==
  LET entries == WebState(s).tour.entries
      Of(m) == LET ns == GetModuleNamespace(s, m, FALSE)
                   Fails(name) == LET got == Get(ns.s, Val(ns), Str(name))
                                      isMeant == IsCallable(ns.s, Val(got)) /\ (IF IsCallable(ns.s, Val(got)) THEN Val(Get(got.s, Val(got), SV("length"))) = IntV(0) ELSE FALSE)
                                      told == Call(got.s, Val(got), Undefined, <<>>)
                                  IN IF ~isMeant THEN FALSE ELSE IF IsAbrupt(told) THEN TRUE ELSE IF Val(told) \notin {True, False} THEN Assert(FALSE, "a function that a page's module script exports is an invariant, and this one returned no boolean") ELSE Val(told) = False
               IN SelectSeq(O(ns.s, Val(ns)).slots.exports, Fails)
  IN WebFold(LAMBDA acc, m : acc \o Of(m), <<>>, entries)

\* What tells two pages of a tour apart. A host may give any value that is equal for two pages only where nothing that a script or a user
\* does can tell them apart: where they are alike but for the ids of what they made since the start, the names from the first that no
\* page had by then, and what they made but can't reach.
TourView(s, start) ==
  LET state == WebState(s)
      \* What the last styles were made from, which the page still has where nothing has changed since.
      styles == IF MotionIsStale(s) THEN <<>> ELSE [past |-> <<>>, laids |-> <<>>, styled |-> {}, settled |-> {}, uprooted |-> {}]
      seen == SetWebState(NoteWebPage(s, [nextHandle |-> 0]), [sequence |-> 0, nextFrame |-> 0, layouts |-> <<>>, floor |-> Absent] @@ styles)
  IN TourSeen(seen, start, <<WebState(start).sequence + 1, WebState(start).nextFrame, WebPage(start).nextHandle>>)
TourSeen(s, start, names) == s
