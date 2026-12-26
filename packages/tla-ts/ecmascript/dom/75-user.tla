\* The function that a host may give a page's scripts to act as its user, under the name in the agent's userName. It takes one object, whose
\* kind is move, down, up, wheel, keydown, keyup, focus or quit in the window view, the function's own without it, and gives a promise of the end of the task that acts.
UserGiven(s) ==
  LET made == WebStep(s, "userActs", <<>>)
      global == Intrinsic(made.s, "GlobalObject")
  IN IF WebState(s).userName = Absent THEN s ELSE SetO(made.s, global, PutProp(O(made.s, global), Str(WebState(s).userName), DataDesc(made.v, TRUE, FALSE, TRUE)))
UserAsked(s, given) ==
  LET Of(key, default) == LET got == Get(s, given, key) IN IF IsAbrupt(got) THEN default ELSE IF Val(got) = Undefined THEN default ELSE Val(got)
      Units(key, default) == LET v == Of(key, Absent) IN IF v = Absent THEN default ELSE v.value
      Given(name, key) == LET v == Of(key, Absent) IN IF v = Absent THEN [other \in {} |-> Absent] ELSE name :> v
      zero == IntV(0)
      button == Of(SV("button"), zero)
      pointer == Units(SV("pointerType"), N("mouse"))
      act == [kind |-> Units(SV("kind"), <<>>), x |-> Of(SV("x"), zero).value, y |-> Of(SV("y"), zero).value, button |-> NumToInt(button.value), source |-> IF pointer = N("mouse") THEN pointer ELSE Units(SV("source"), pointer), pointer |-> pointer,
              deltaX |-> Of(SV("deltaX"), zero), deltaY |-> Of(SV("deltaY"), zero), key |-> Units(SV("key"), <<>>), name |-> Units(SV("name"), <<>>), state |-> Units(SV("state"), <<>>), data |-> Of(SV("data"), Null), element |-> Of(SV("element"), Null), view |-> Of(SV("view"), Null),
              shape |-> [width |-> Of(SV("width"), IntV(1)), height |-> Of(SV("height"), IntV(1)), pressure |-> Of(SV("pressure"), Absent), tangentialPressure |-> Of(SV("tangentialPressure"), zero), twist |-> Of(SV("twist"), zero)]
                        @@ Given("tiltX", SV("tiltX")) @@ Given("tiltY", SV("tiltY")) @@ Given("altitudeAngle", SV("altitudeAngle")) @@ Given("azimuthAngle", SV("azimuthAngle"))]
      promise == StreamNewPromise(s)
  IN Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "user", act |-> act, promise |-> promise.v]).s, promise.v)
UserRunTask(given, task) ==
  LET s == SetWebState(given, [actedAt |-> WebClockNumber(given)])
      act == task.act
      id == IF act.element # Null THEN WebPageOfNode(s, act.element) ELSE IF act.view = Null THEN s.realmId ELSE WebPageOf(s, act.view)
      top == WebTopPage(s, id)
      made == UserPointer(s, act, top)
      at == UserRaise(made.s, id, act.x, act.y)
      dragging == {i \in DOMAIN UserOf(s).pointers : UserOf(s).pointers[i].kind = N("mouse")}
      acted == CASE UserOf(s).drag # Absent /\ act.kind \notin {N("focus"), N("quit")} -> DragAct(at.s, CHOOSE i \in dragging : TRUE, [act EXCEPT !.x = at.x, !.y = at.y])
                 [] act.kind = N("move") -> UserMove(at.s, made.i, [act EXCEPT !.x = at.x, !.y = at.y])
                 [] act.kind = N("down") -> UserPress(made.s, made.i, act) [] act.kind = N("up") -> UserRelease(made.s, made.i, act)
                 [] act.kind = N("wheel") -> UserWheel(s, id, act)
                 [] act.kind = N("keydown") -> UserKeyDown(s, top, act.key) [] act.kind = N("keyup") -> UserKeyUp(s, top, act.key)
                 [] act.kind = N("focus") -> UserTakesFocus(s, act.element)
                 [] act.kind = N("quit") -> UserQuit(s)
                 [] OTHER -> WebStopWhere("what a user does by a kind that it doesn't know")
      hosted == HostAct(s, id, act.key, act.name, act.state, act.data)
  IN IF act.kind = N("host") THEN IF IsAbrupt(hosted) THEN StreamReject(hosted.s, task.promise, hosted.c.value) ELSE StreamResolve(hosted.s, task.promise, Val(hosted))
     ELSE StreamResolve(SetWebState(IF id = 0 THEN s ELSE acted, [actedAt |-> Absent]), task.promise, Undefined)
\* Closes every window.
UserQuit(s) ==
  LET Leave(acc, id) == LET page == WebPageAt(acc, id) IN IF page.isClosed \/ page.worker # Absent \/ page.container # Null THEN acc ELSE SetWebPageAt(NavLeave(acc, id), id, [opener |-> Null])
  IN WebFold(Leave, s, [id \in DOMAIN s.realms |-> id] \o <<>>)
\* Gives an element the focus for keys that are for it, with the caret after its text (WebDriver §12.5.3).
UserTakesFocus(s, element) ==
  LET id == WebPageOfNode(s, element)
      focused == WebInPage(FocusFront(s, WebTopPage(s, id)), id, LAMBDA t : WebFocusOn(t, element, <<IF element = WebDocumentElement(t, O(t, element).slots.doc) THEN [preventScroll |-> True] ELSE <<>>>>)).s
      size == Len(EditTextOf(focused, element))
  IN IF id = 0 \/ WebFocusedOf(s, element) = element THEN s ELSE IF EditIsText(focused, element) THEN EditCaretTo(focused, element, size, FALSE) ELSE focused
