\* Picture-in-Picture, https://w3c.github.io/picture-in-picture. A document's slot pip is [element, window] while one of its videos has a
\* window, and the video then has the slot isInPip. The window's larger side is a quarter of the screen's, but the other at most half of it.
PipOf(s, doc) == WebSlotOr(s, doc, "pip", Absent)
PipMay(s, doc) == LET id == WebPageOf(s, doc) IN IF id = 0 THEN FALSE ELSE PolicyAllows(s, id, N("picture-in-picture"))
PipExit(s, doc) ==
  LET pip == PipOf(s, doc)
      closed == SetSlots(DropSlot(s, doc, "pip"), pip.element, [isInPip |-> FALSE])
      shut == SetSlots(closed, pip.window, [width |-> IntV(0), height |-> IntV(0)])
  IN IF pip = Absent THEN s
     ELSE WebInPage(shut, WebPageOf(s, doc), LAMBDA t : WebAddTimer(t, NumFromInt(0), [kind |-> "device", step |-> "pipLeft", element |-> pip.element, window |-> pip.window])).s
PipLeave(s, element) == IF WebFlag(s, element, "isInPip") THEN PipExit(s, O(s, element).slots.doc) ELSE s
PipSize(s, m) ==
  LET size == TurnSize(s)
      wide == MathRound(NumDivide(size[1], NumFromInt(4)))
      high == MathRound(NumDivide(size[2], NumFromInt(2)))
      Part(side, a, b) == MathMax2(OneNum, MathRound(NumDivide(NumMul(side, NumFromInt(a)), NumFromInt(b))))
      ratio == Part(wide, m.file.height, m.file.width)
  IN IF NumLess(high, ratio) THEN <<Part(high, m.file.width, m.file.height), high>> ELSE <<wide, ratio>>
PipGot(s, task) ==
  LET element == task.element
      doc == O(s, element).slots.doc
      m == MediaOf(s, element)
      old == PipOf(s, doc)
      left == PipExit(s, doc)
      isFull == FullOf(left, doc) = element
      size == PipSize(s, m)
      made == WebAlloc(IF isFull THEN FullExit(left, doc).s ELSE left, "PictureInPictureWindow", DeviceTarget @@ [width |-> Num(size[1]), height |-> Num(size[2])])
      set == SetSlots(SetSlots(made.s, doc, [pip |-> [element |-> element, window |-> made.v]]), element, [isInPip |-> TRUE])
      told == WebFireWith(set, element, "PictureInPictureEvent", N("enterpictureinpicture"), [bubbles |-> True, pictureInPictureWindow |-> made.v]).s
      isOwn == IF old = Absent THEN FALSE ELSE old.element = element
  IN IF isOwn THEN StreamResolve(s, task.promise, old.window)
     ELSE IF WebPageOf(s, doc) = 0 \/ m.ready = 0 \/ WebHasAttr(s, element, N("disablepictureinpicture")) THEN DeviceRefusal(s, task.promise, "InvalidStateError")
     ELSE StreamResolve(told, task.promise, made.v)
HTMLVideoElement_requestPictureInPicture(s, this, a) ==
  LET doc == O(s, this).slots.doc
      id == WebPageOf(s, doc)
      m == MediaOf(s, this)
      pip == PipOf(s, doc)
      promise == StreamNewPromise(IF pip = Absent THEN UserConsume(s, id) ELSE s)
      isOwn == IF pip = Absent THEN FALSE ELSE pip.element = this
      Refused(name) == LET e == WebException(s, name, WebExceptionNames[name]) IN LET p == StreamRejected(e.s, e.v) IN Ok(p.s, p.v)
      own == StreamResolved(s, pip.window)
  IN IF ~PipMay(s, doc) THEN Refused("NotAllowedError")
     ELSE IF m.ready = 0 THEN Refused("InvalidStateError")
     ELSE IF m.file.width = 0 \/ WebHasAttr(s, this, N("disablepictureinpicture")) THEN Refused("InvalidStateError")
     ELSE IF pip = Absent /\ ~UserIsActive(s, id) THEN Refused("NotAllowedError")
     ELSE IF isOwn THEN Ok(own.s, own.v)
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "device", step |-> "pip", element |-> this, promise |-> promise.v]).s, promise.v)
HTMLVideoElement_get_disablePictureInPicture(s, this) == Ok(s, Bool(WebHasAttr(s, this, N("disablepictureinpicture"))))
HTMLVideoElement_set_disablePictureInPicture(s, this, v) == IF v = True THEN WebSetText(s, this, N("disablepictureinpicture"), <<>>) ELSE WebDropAttr(s, this, N("disablepictureinpicture"))
Document_get_pictureInPictureEnabled(s, this) == Ok(s, Bool(PipMay(s, this)))
Document_exitPictureInPicture(s, this, a) == IF PipOf(s, this) = Absent THEN DeviceRefused(s, "InvalidStateError") ELSE DeviceAnswer(PipExit(s, this), Undefined)
DocumentOrShadowRoot_get_pictureInPictureElement(s, this) ==
  LET pip == PipOf(s, O(s, this).slots.doc)
      shown == IF pip = Absent THEN Null ELSE WebRetarget(s, pip.element, this)
  IN Ok(s, IF WebIsShadowRoot(s, this) /\ ~WebIsConnected(s, this) THEN Null ELSE IF shown = Null THEN Null ELSE IF WebRoot(s, shown) = this THEN shown ELSE Null)
WebSlots_PictureInPictureWindow == {"width", "height"}

\* Video frame callbacks, https://wicg.github.io/video-rvfc. A video's slot shots is [list, last, count]: the callbacks that wait, each
\* [handle, callback], the frame that was last presented and how many were. The agent's shooting holds the videos with such callbacks.
\* This host reads no frame rate of a file, so it presents a new frame at each rendering update in which the playback position differs. A peer sends thirty frames a second.
ShotsStart == [list |-> <<>>, last |-> Absent, count |-> 0]
ShotsOf(s, video) == WebSlotOr(s, video, "shots", ShotsStart)
ShotNow(s, video) ==
  LET m == MediaOf(s, video)
      at == MediaPosition(s, m)
  IN IF m.ready < 2 THEN Absent ELSE IF m.file.width = 0 THEN Absent ELSE [run |-> m.run, at |-> IF PeerIsSource(s, m) THEN NumDivide(MathFloor(NumMul(at, NumFromInt(30))), NumFromInt(30)) ELSE at]
ShotIsDue(s, video) == ShotsOf(s, video).list # <<>> /\ WebPageOfNode(s, video) # 0 /\ (MediaIsPlaying(s, video) \/ ShotNow(s, video) \notin {Absent, ShotsOf(s, video).last})
ShotsAreDue(s) == \E i \in DOMAIN WebState(s).shooting : ShotIsDue(s, WebState(s).shooting[i])
\* A frame when a video with callbacks changes.
ShotChanged(s, video) == IF WebState(s).shooting = <<>> THEN s ELSE IF ShotIsDue(s, video) THEN WebFrameLater(s) ELSE s
HTMLVideoElement_requestVideoFrameCallback(s, this, a) ==
  LET doc == O(s, this).slots.doc
      handle == WebSlotOr(s, doc, "shotHandle", 0) + 1
      shots == ShotsOf(s, this)
      s1 == SetSlots(SetSlots(s, doc, [shotHandle |-> handle]), this, [shots |-> [shots EXCEPT !.list = Append(@, [handle |-> handle, callback |-> a[1]])]])
      s2 == IF this \in Range(WebState(s).shooting) THEN s1 ELSE SetWebState(s1, [shooting |-> Append(WebState(s).shooting, this)])
  IN Ok(ShotChanged(s2, this), IntV(handle))
HTMLVideoElement_cancelVideoFrameCallback(s, this, a) ==
  LET shots == ShotsOf(s, this) IN Ok(IF shots.list = <<>> THEN s ELSE SetSlots(s, this, [shots |-> [shots EXCEPT !.list = SelectSeq(@, LAMBDA one : IntV(one.handle) # a[1])]]), Undefined)
\* Runs the callbacks that a video had, but not those that an earlier one of them cancels.
ShotRun(s, video) ==
  LET shots == ShotsOf(s, video)
      now == ShotNow(s, video)
      m == MediaOf(s, video)
      id == WebPageOfNode(s, video)
      time == Num(MotionPageTime(s, id))
      fields == [presentationTime |-> time, expectedDisplayTime |-> time, width |-> IntV(m.file.width), height |-> IntV(m.file.height), mediaTime |-> Num(now.at), presentedFrames |-> IntV(shots.count + 1)]
                @@ (IF PeerIsSource(s, m) THEN [rtpTimestamp |-> Num(MathFloor(NumMul(WebClockNumber(s), NumFromInt(90))))] ELSE <<>>)
      last == shots.list[Len(shots.list)].handle
      begun == SetSlots(s, video, [shots |-> [shots EXCEPT !.last = now, !.count = @ + 1]])
      Metadata(t) == WebInPage(t, id, LAMBDA u : WebOfDictionary(u, "VideoFrameCallbackMetadata", fields))
      metadata == Metadata(begun)
  IN IF shots.list = <<>> \/ id = 0 \/ now \in {Absent, shots.last} THEN s ELSE ShotCalls(metadata.s, video, last, <<time, metadata.v>>)
ShotCalls(s, video, last, args) ==
  LET shots == ShotsOf(s, video)
      first == shots.list[1]
      taken == SetSlots(s, video, [shots |-> [shots EXCEPT !.list = Tail(@)]])
      r == WebLeaveScript(Call(WebEnterCallback(taken, first.callback, N("VideoFrameRequestCallback")), first.callback, Undefined, args))
  IN IF shots.list = <<>> THEN s ELSE IF first.handle > last THEN s
     ELSE ShotCalls(IF r.c.type = "throw" THEN WebReportFor(r.s, first.callback, r.c.value) ELSE r.s, video, last, args)
ShotsRun(s) ==
  LET ran == WebFold(ShotRun, s, WebState(s).shooting)
  IN IF WebState(s).shooting = <<>> THEN s ELSE SetWebState(ran, [shooting |-> SelectSeq(WebState(ran).shooting, LAMBDA video : ShotsOf(ran, video).list # <<>> /\ WebPageOfNode(ran, video) # 0)])

\* Remote Playback, https://w3c.github.io/remote-playback. The host looks for remote devices and finds none. An object's slot watchers holds
\* the numbers of its availability callbacks, which hear that at once and nothing later.
RemoteIsOff(s, this) == WebHasAttr(s, O(s, this).slots.element, N("disableremoteplayback"))
RemoteRefused(s, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN LET p == StreamRejected(e.s, e.v) IN Ok(p.s, p.v)
HTMLMediaElement_get_remote(s, this) == WebSame(s, this, "remote", "RemotePlayback", DeviceTarget @@ [element |-> this, watchers |-> <<>>, realm |-> WebHomeOf(s, this)])
HTMLMediaElement_get_disableRemotePlayback(s, this) == Ok(s, Bool(WebHasAttr(s, this, N("disableremoteplayback"))))
HTMLMediaElement_set_disableRemotePlayback(s, this, v) == IF v = True THEN WebSetText(s, this, N("disableremoteplayback"), <<>>) ELSE WebDropAttr(s, this, N("disableremoteplayback"))
RemoteForgotten(s, element) == LET remote == WebSlotOr(s, element, "remote", Absent) IN IF remote = Absent THEN s ELSE SetSlots(s, remote, [watchers |-> <<>>])
RemotePlayback_get_state(s, this) == Ok(s, SV("disconnected"))
RemotePlayback_watchAvailability(s, this, a) ==
  LET id == WebNextId(s)
      watched == SetSlots(id.s, this, [watchers |-> Append(O(s, this).slots.watchers, IntV(id.v))])
      promise == StreamResolved(watched, IntV(id.v))
  IN IF RemoteIsOff(s, this) THEN RemoteRefused(s, "InvalidStateError")
     ELSE Ok(WebAddTimer(promise.s, NumFromInt(0), [kind |-> "timer", handler |-> a[1], args |-> <<False>>, handle |-> 0, isRepeating |-> FALSE]).s, promise.v)
RemotePlayback_cancelWatchAvailability(s, this, a) ==
  LET watchers == O(s, this).slots.watchers
      kept == SelectSeq(watchers, LAMBDA one : a[1] # Absent /\ one # a[1])
      done == StreamResolved(SetSlots(s, this, [watchers |-> kept]), Undefined)
  IN IF RemoteIsOff(s, this) THEN RemoteRefused(s, "InvalidStateError") ELSE IF a[1] # Absent /\ Len(kept) = Len(watchers) THEN RemoteRefused(s, "NotFoundError") ELSE Ok(done.s, done.v)
RemotePlayback_prompt(s, this, a) ==
  LET id == WebPageOfNode(s, O(s, this).slots.element) IN
  IF RemoteIsOff(s, this) THEN RemoteRefused(s, "InvalidStateError")
  ELSE IF (IF id = 0 THEN TRUE ELSE ~UserIsActive(s, id)) THEN RemoteRefused(s, "InvalidAccessError") ELSE DeviceRefused(s, "NotFoundError")
