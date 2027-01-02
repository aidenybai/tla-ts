\* Media elements (HTML §4.8.11). What an audio or a video element holds is in its slot media: network, ready, the current source, error,
\* paused, run (the number of its resource selection), file (a media file's data, or Absent), the start position, position (where playback
\* was at the time since, which is Absent while nothing plays), played, tracks and texts (its audio, video and added text tracks), before
\* (the node before the pointer of its source children), candidate, inband (the text tracks of its file), feed (the MediaSource that it plays, or Null), limit (where the frames that it holds end), delays (the page whose load event waits for it, or 0), isHeld (whether a lazy poster waits for the viewport), fresh (its newly introduced cues).
MediaStart ==
  [network |-> 0, ready |-> 0, source |-> <<>>, error |-> Null, isPaused |-> TRUE, run |-> 0, file |-> Absent, start |-> PosZero, position |-> PosZero, since |-> Absent, seek |-> 0,
   isSeeking |-> FALSE, rate |-> OneNum, defaultRate |-> OneNum, isPitched |-> TRUE, volume |-> OneNum, muted |-> Absent, canAutoplay |-> TRUE, hasPoster |-> TRUE, hasData |-> FALSE,
   promises |-> <<>>, provider |-> Null, before |-> Null, candidate |-> Null, isWaiting |-> FALSE, resume |-> Absent, played |-> <<>>, tick |-> 0, told |-> 0,
   audio |-> <<>>, video |-> <<>>, texts |-> <<>>, inband |-> <<>>, fresh |-> <<>>, last |-> Absent, isBlocked |-> FALSE, hasPicked |-> FALSE, isChanging |-> FALSE, delays |-> 0, isHeld |-> FALSE, isStream |-> FALSE, feed |-> Null, limit |-> PosInf]
MediaNames == {N("video"), N("audio")}
MediaIs(s, node) == WebIsHtml(s, node, MediaNames)
MediaOf(s, element) == WebSlotOr(s, element, "media", MediaStart)
MediaPut(s, element, fields) ==
  LET was == MediaOf(s, element)
      isSeen == \E name \in {"isPaused", "isSeeking", "network", "ready", "muted"} \cap DOMAIN fields : fields[name] # was[name]
      s1 == SetSlots(SetWebState(IF isSeen THEN WebUnstyled(s) ELSE s, [hasMedia |-> TRUE]), element, [media |-> fields @@ was])
      isHeard == SoundIsHeard(s1, element)
  IN CaptureSoon(IF isHeard = SoundIsHeard(s, element) THEN ShotChanged(s1, element) ELSE ShotChanged(SoundChanged(s1, WebPageOfNode(s1, element), isHeard), element), element)
\* Files come whole, so that no media element is stalled.
MediaMatches(s, name, element) ==
  LET m == MediaOf(s, element) IN
  CASE name = "playing" -> ~m.isPaused [] name = "paused" -> m.isPaused [] name = "seeking" -> m.isSeeking [] name = "buffering" -> ~m.isPaused /\ m.network = 2 /\ m.ready <= 2
    [] name = "muted" -> Val(HTMLMediaElement_get_muted(s, element)) = True [] OTHER -> FALSE
MediaTask(s, element, task) == WebAddTimer(s, NumFromInt(0), [kind |-> "media", element |-> element] @@ task).s
MediaFire(s, element, type) == MediaTask(s, element, [step |-> "fire", target |-> element, type |-> type])
\* Runs steps in the page of an element's document, or in the current one if it has none.
MediaIn(s, element, Op(_)) == WebInPage(s, WebPageOfNode(s, element), LAMBDA t : [s |-> Op(t)]).s
MediaJob(s, element, job) == EnqueueJob(s, [kind |-> "media", element |-> element] @@ job)
MediaDelays(s, element, isDelaying) ==
  LET page == WebPageOfNode(s, element)
      delay == [media |-> element]
      old == MediaOf(s, element).delays
      s1 == IF old = 0 THEN s ELSE MediaPut(SetWebPageAt(s, old, [delays |-> WebPageAt(s, old).delays \ {delay}]), element, [delays |-> 0])
  IN IF page = 0 \/ ~isDelaying THEN s1 ELSE MediaPut(SetWebPageAt(s1, page, [delays |-> WebPageAt(s1, page).delays \cup {delay}]), element, [delays |-> page])

\* The clock of the media timeline is the agent's. The position stays as it is while a script runs.
MediaDuration(m) == IF m.file = Absent THEN NaN ELSE m.file.duration
MediaBound(m, time) == IF NumLess(time, PosZero) THEN PosZero ELSE IF NumLess(MediaDuration(m), time) THEN MediaDuration(m) ELSE time
\* A stream plays at one speed, whatever the element says of others.
MediaRate(m) == IF m.isStream THEN OneNum ELSE m.rate
MediaPosition(s, m) ==
  IF m.since = Absent THEN m.position ELSE MathMin2(m.limit, MediaBound(m, NumAdd(m.position, NumDivide(NumMul(MediaRate(m), NumFromInt(WebState(s).time - m.since)), NumFromInt(1000)))))
MediaIsForward(m) == ~NumLess(MediaRate(m), PosZero)
\* A MediaSource may still get more until its stream ends.
MediaIsFull(s, m) == IF m.feed = Null THEN TRUE ELSE MseIsEnded(s, m.feed)
MediaHasEnded(s, element) ==
  LET m == MediaOf(s, element)
      now == MediaPosition(s, m)
  IN IF m.ready = 0 THEN FALSE ELSE IF MediaIsForward(m) THEN now = MediaDuration(m) /\ MediaIsFull(s, m) /\ (m.isStream \/ ~WebHasAttr(s, element, N("loop"))) ELSE now = PosZero
MediaIsPlaying(s, element) == LET m == MediaOf(s, element) IN ~m.isPaused /\ m.ready >= 3 /\ ~MediaHasEnded(s, element)
MediaPlayed(list, from, to) ==
  LET low == MathMin2(from, to)
      high == MathMax2(from, to)
      apart == SelectSeq(list, LAMBDA range : NumLess(range[2], low) \/ NumLess(high, range[1]))
      met == SelectSeq(list, LAMBDA range : ~(NumLess(range[2], low) \/ NumLess(high, range[1])))
      whole == WebFold(LAMBDA acc, range : <<MathMin2(acc[1], range[1]), MathMax2(acc[2], range[2])>>, <<low, high>>, met)
  IN SelectSeq(apart, LAMBDA range : NumLess(range[1], low)) \o <<whole>> \o SelectSeq(apart, LAMBDA range : ~NumLess(range[1], low))
\* Notes where playback is, and when to look at it again: after the next 250 ms, cue or end, as playback doesn't stop at a cue's own time.
MediaSettle(s, element) ==
  LET m == MediaOf(s, element)
      now == MediaPosition(s, m)
      time == WebState(s).time
      moved == IF m.since = Absent \/ now = m.position THEN m.played ELSE MediaPlayed(m.played, m.position, now)
      s1 == MediaPut(s, element, [position |-> now, since |-> Absent, played |-> moved, tick |-> m.tick + 1])
      isPlaying == MediaIsPlaying(s1, element) /\ MediaRate(m) # PosZero /\ ~m.isSeeking
      s2 == MediaPut(s1, element, [since |-> time])
      Within(place) == NumToSmallInt(MathMax2(OneNum, MathMin2(NumFromInt(251), MathCeil(NumAbs(NumDivide(NumMul(NumSubtract(place, now), NumFromInt(1000)), MediaRate(m)))))))
      places == SelectSeq(<<IF MediaIsForward(m) THEN MathMin2(m.limit, MediaDuration(m)) ELSE PosZero>> \o CueEdges(s, element), LAMBDA place : IF MediaIsForward(m) THEN NumLess(now, place) ELSE NumLess(place, now))
      wait == WebFold(LAMBDA least, place : IntegerMin(least, Within(place) + 1), IF m.told + 250 > time THEN m.told + 250 - time ELSE 250, places)
      isExact == \E i \in DOMAIN places : Within(places[i]) = wait
  IN IF ~isPlaying THEN s1 ELSE WebAddTimer(s2, NumFromInt(IF isExact THEN wait + 1 ELSE wait), [kind |-> "media", element |-> element, step |-> "tick", tick |-> m.tick + 1]).s
MediaTick(s, element) ==
  LET s1 == MediaSettle(s, element)
      m == MediaOf(s1, element)
      isAtEnd == m.position = (IF MediaIsForward(m) THEN MediaDuration(m) ELSE PosZero) /\ MediaIsFull(s1, m)
      isDue == WebState(s).time - m.told >= 250
      s2 == IF isDue THEN MediaFire(MediaPut(s1, element, [told |-> WebState(s).time]), element, N("timeupdate")) ELSE s1
      s3 == MediaMarch(s2, element, TRUE)
  IN IF isAtEnd THEN MediaReached(s3, element) ELSE IF m.feed = Null THEN s3 ELSE MseLook(s3, element)
\* What reaching an end of the timeline does (§4.8.11.8).
MediaReached(s, element) ==
  LET m == MediaOf(s, element) IN
  IF ~MediaIsForward(m) THEN MediaFire(s, element, N("timeupdate"))
  ELSE IF WebHasAttr(s, element, N("loop")) THEN IF m.isPaused THEN s ELSE MediaSeek(s, element, PosZero)
  ELSE MediaTask(MediaSetReady(s, element, 2), element, [step |-> "ended"])

\* Ready states (§4.8.11.7).
MediaMayAutoplay(s, element) ==
  LET m == MediaOf(s, element) IN
  /\ m.canAutoplay /\ m.isPaused /\ WebHasAttr(s, element, N("autoplay")) /\ m.resume = Absent
  /\ "automaticFeatures" \notin WebPage(s).flags /\ PolicyAllows(s, s.realmId, N("autoplay"))
MediaSetReady(s, element, ready) ==
  LET m == MediaOf(s, element)
      isFirst == m.ready <= 1 /\ ready >= 2 /\ ~m.hasData
      s1 == MediaPut(s, element, [ready |-> ready, hasData |-> m.hasData \/ ready >= 2])
      named == IF m.ready = 0 /\ ready >= 1 THEN MediaFire(s1, element, N("loadedmetadata")) ELSE s1
      loaded == IF isFirst THEN MediaTask(MediaFire(named, element, N("loadeddata")), element, [step |-> "undelay"]) ELSE named
      isOpen == m.ready <= 2 /\ ready >= 3
      can == IF isOpen THEN MediaFire(loaded, element, N("canplay")) ELSE loaded
      told == IF isOpen /\ ~m.isPaused THEN MediaNotify(can, element) ELSE can
      through == IF ready = 4 /\ m.ready < 4 THEN MediaFire(told, element, N("canplaythrough")) ELSE told
      begun == MediaNotify(MediaFire(MediaShow(MediaPut(through, element, [isPaused |-> FALSE]), element), element, N("play")), element)
  IN IF m.ready = ready THEN s ELSE MediaSettle(IF ready = 4 /\ MediaMayAutoplay(through, element) THEN begun ELSE through, element)
\* The state that an element whose whole file has come may be in, which waits for its text tracks.
MediaIsAllowed(s) == UserHasActed(s, s.realmId) \/ PolicyAllows(s, s.realmId, N("autoplay"))
MediaOpen(s, element) ==
  LET m == MediaOf(s, element) IN
  IF m.file = Absent \/ m.ready = 0 THEN s ELSE IF m.feed # Null THEN MseLook(s, element) ELSE IF MediaIsPending(s, element) THEN MediaSetReady(s, element, IF m.ready < 2 THEN 2 ELSE m.ready)
  ELSE IF MediaHasEnded(s, element) THEN MediaSetReady(s, element, 2) ELSE MediaSetReady(s, element, 4)
\* Takes down the poster, which starts the element's cues.
MediaShow(s, element) == IF MediaOf(s, element).hasPoster THEN MediaMarch(MediaPut(s, element, [hasPoster |-> FALSE]), element, FALSE) ELSE s
MediaNotify(s, element) == MediaTask(MediaPut(s, element, [promises |-> <<>>]), element, [step |-> "playing", promises |-> MediaOf(s, element).promises])
MediaResolve(s, promises) == WebFold(LAMBDA t, promise : StreamResolve(t, promise, Undefined), s, promises)
MediaReject(s, promises, name) == WebFold(LAMBDA t, promise : LET e == WebException(t, name, <<>>) IN StreamReject(e.s, promise, e.v), s, promises)

\* The media element load algorithm (§4.8.11.5).
MediaLoad(s, element) ==
  LET m == MediaOf(s, element)
      IsOwn(timer) == IF timer.task.kind = "media" THEN timer.task.element = element /\ timer.task.step \notin {"pick", "poster", "capture"} ELSE FALSE
      pending == SelectSeq(WebState(s).tasks, IsOwn)
      Settle(t, timer) ==
        CASE timer.task.step = "playing" -> MediaResolve(t, timer.task.promises) [] timer.task.step = "resolve" -> MediaResolve(t, timer.task.promises)
          [] timer.task.step = "paused" -> MediaReject(t, timer.task.promises, "AbortError") [] timer.task.step = "failed" -> MediaReject(t, timer.task.promises, "NotSupportedError") [] OTHER -> t
      s1 == SetWebState(s, [tasks |-> SelectSeq(WebState(s).tasks, LAMBDA timer : ~IsOwn(timer))])
      s2 == WebFold(Settle, s1, pending)
      s3 == IF m.network \in {1, 2} THEN MediaFire(s2, element, N("abort")) ELSE s2
      s4 == MediaForget(MediaFire(s3, element, N("emptied")), element)
      s5 == MediaReject(MediaPut(s4, element, [ready |-> 0, isPaused |-> TRUE, isSeeking |-> FALSE, position |-> PosZero, since |-> Absent, tick |-> m.tick + 1, file |-> Absent, hasData |-> FALSE, promises |-> <<>>, played |-> <<>>]),
                        IF m.isPaused THEN <<>> ELSE m.promises, "AbortError")
      s6 == CueQuiet(IF MediaPosition(s, m) = PosZero THEN s5 ELSE MediaFire(s5, element, N("timeupdate")), element)
      s7 == IF m.network = 0 THEN s3 ELSE s6
      s8 == IF m.rate = m.defaultRate \/ m.isStream THEN s7 ELSE MediaFire(MediaPut(s7, element, [rate |-> m.defaultRate]), element, N("ratechange"))
  IN MediaSelect(MediaPut(MseDetach(s8, element), element, [error |-> Null, canAutoplay |-> TRUE, resume |-> Absent, isChanging |-> FALSE]), element)
MediaForget(s, element) == MediaPut(s, element, [audio |-> <<>>, video |-> <<>>, inband |-> <<>>])
\* The resource selection algorithm, which runs its second half as a microtask.
MediaSelect(s, element) ==
  LET run == WebNextId(s) IN MediaJob(MediaPut(run.s, element, [run |-> run.v, network |-> 3, hasPoster |-> TRUE, isWaiting |-> FALSE, before |-> Null, candidate |-> Null]), element, [step |-> "select", run |-> run.v])
MediaIsLazy(s, element) == WebLower(WebAttrOr(s, element, N("loading"), <<>>)) = N("lazy") /\ NavCanScript(s)
MediaSelected(s, element) ==
  LET m == MediaOf(s, element)
      src == WebAttrOrAbsent(s, element, N("src"))
      sources == SelectSeq(WebChildren(s, element), LAMBDA node : WebIsHtml(s, node, {N("source")}))
      delayed == MediaDelays(s, element, ~MediaIsLazy(s, element) /\ ~MediaOf(s, element).isStream)
      s2 == MediaFire(MediaPut(delayed, element, [network |-> 2]), element, N("loadstart"))
      url == WebEncodingParse(s, O(s, element).slots.doc, src)
      sourced == MediaPut(s2, element, [source |-> WebWriteUrl(url.url)])
  IN CASE m.provider # Null -> MediaFetch(MediaPut(s2, element, [source |-> <<>>]), element, m.provider)
       [] src # Absent -> IF src = <<>> \/ ~url.ok THEN MediaFailed(s2, element) ELSE MediaFetch(sourced, element, url.url)
       [] sources # <<>> -> MediaTry(MediaPut(s2, element, [before |-> sources[1], candidate |-> sources[1]]), element)
       [] OTHER -> MediaDelays(MediaPut(delayed, element, [network |-> 0]), element, FALSE)
\* Tries a source child.
MediaTry(s, element) ==
  LET candidate == MediaOf(s, element).candidate
      src == WebAttrOr(s, candidate, N("src"), <<>>)
      media == WebAttrOrAbsent(s, candidate, N("media"))
      type == WebAttrOrAbsent(s, candidate, N("type"))
      url == WebEncodingParse(s, O(s, candidate).slots.doc, src)
      isMet == IF media = Absent THEN TRUE ELSE CssMediaMet(CssMediaQueriesIn(CssTokensOf(media), CssViewOf(s, O(s, element).slots.doc)))
      isKnown == IF type = Absent THEN TRUE ELSE WebStrip(type) = <<>> \/ WebLower(WebStrip(type)) = N("application/octet-stream") \/ ReelCanPlay(type) # <<>>
  IN IF src = <<>> \/ ~isMet \/ ~url.ok \/ ~isKnown THEN MediaFailed(s, element) ELSE MediaFetch(MediaPut(s, element, [source |-> WebWriteUrl(url.url)]), element, url.url)
\* What follows a resource that failed to load.
MediaFailed(s, element) ==
  LET m == MediaOf(s, element)
      s1 == IF m.candidate = Null THEN s ELSE MediaTask(s, element, [step |-> "fire", target |-> m.candidate, type |-> N("error")])
  IN IF m.before # Null THEN MediaJob(s1, element, [step |-> "next", run |-> m.run])
     ELSE MediaTask(MediaPut(s, element, [promises |-> <<>>]), element, [step |-> "failed", promises |-> m.promises])
MediaNext(s, element) ==
  LET m == MediaOf(s, element)
      after == IF m.before = element THEN WebLink(s, element, "first") ELSE WebLink(s, m.before, "next")
      s1 == MediaPut(MediaForget(s, element), element, [before |-> after, candidate |-> after])
      s2 == MediaPut(MediaForget(s, element), element, [network |-> 3, candidate |-> Null, hasPoster |-> TRUE, isWaiting |-> TRUE])
  IN IF after = Null THEN MediaTask(s2, element, [step |-> "undelay"]) ELSE IF WebIsHtml(s, after, {N("source")}) THEN MediaTry(s1, element) ELSE MediaNext(MediaPut(s, element, [before |-> after]), element)
MediaResumed(s, element) ==
  IF ~MediaOf(s, element).isWaiting THEN s
  ELSE MediaNext(MediaPut(IF MediaIsLazy(s, element) THEN s ELSE MediaDelays(s, element, TRUE), element, [network |-> 2, isWaiting |-> FALSE]), element)

\* The resource fetch algorithm.
MediaFetch(s, element, input) ==
  LET m == MediaOf(s, element)
      isUrl == "type" \notin DOMAIN input
      source == MseNamed(s, input)
      waiting == MediaPut(s, element, [resume |-> [input |-> input, isIdle |-> FALSE]])
      isIdle == WebLower(WebAttrOr(s, element, N("preload"), <<>>)) = N("none") /\ ~WebHasAttr(s, element, N("autoplay")) /\ m.isPaused /\ isUrl
      idle == MediaTask(MediaFire(MediaPut(s, element, [network |-> 1, resume |-> [input |-> input, isIdle |-> TRUE]]), element, N("suspend")), element, [step |-> "undelay"])
  IN IF MediaIsLazy(s, element) THEN MediaWatch(waiting, element)
     ELSE IF source # Null THEN MseAttach(s, element, source) ELSE IF isIdle THEN idle ELSE MediaGet(s, element, input)
MediaWatch(s, element) == IF WebPageOfNode(s, element) = 0 THEN s ELSE ViewLazy(s, element)
\* Loads what waited for the viewport.
MediaSeen(s, element) ==
  LET m == MediaOf(s, element)
      s1 == IF m.isHeld THEN MediaPosterGet(MediaPut(s, element, [isHeld |-> FALSE]), element) ELSE s
  IN IF m.resume = Absent THEN s1 ELSE IF m.resume.isIdle THEN s1 ELSE MediaResume(s1, element)
\* Loads a media file that waited for playback, or for the viewport.
MediaResume(s, element) ==
  LET resume == MediaOf(s, element).resume
      s1 == MediaPut(s, element, [resume |-> Absent, network |-> 2])
  IN IF resume = Absent THEN s ELSE MediaGet(IF resume.isIdle THEN MediaDelays(s1, element, TRUE) ELSE s1, element, resume.input)
MediaGet(s, element, input) ==
  LET m == MediaOf(s, element)
      now == WebState(s).time
      isUrl == "type" \notin DOMAIN input
      got == MediaAsk(s, element, input, 0, now)
      slots == O(s, input).slots
      isBlob == IF isUrl THEN FALSE ELSE WebIs(s, input, "Blob")
      file == IF got.bytes = Absent THEN Absent ELSE ReelRead(got.bytes)
      task == [kind |-> "media", element |-> element, step |-> "got", run |-> m.run]
      entry == IF got.r = Absent \/ ~NetIsHttp(input) THEN Absent
               ELSE [url |-> WebWriteUrlWithout(input), initiator |-> WebLink(s, element, "local"), start |-> WebNowNumber(s), response |-> WebNowNumber(s), timing |-> got.r.timing]
      told == IF got.ready - now > 350 THEN MediaTold(got.s, element, got.ready) ELSE got.s
  IN IF isUrl THEN WebAddTimer(told, NumFromInt(got.ready - now), [file |-> IF file = Absent THEN Absent ELSE [isShared |-> got.isShared, begin |-> MediaBegin(input), size |-> Len(got.bytes)] @@ file, entry |-> entry] @@ task).s
     ELSE IF isBlob THEN LET own == ReelRead(slots.bytes) IN WebAddTimer(s, NumFromInt(0), [file |-> IF own = Absent THEN Absent ELSE [isShared |-> TRUE, begin |-> PosZero, size |-> Len(slots.bytes)] @@ own, entry |-> Absent] @@ task).s
     ELSE IF m.isStream THEN MediaTask(s, element, [step |-> "stream"]) ELSE WebStopWhere("a media element that plays a MediaSourceHandle")
\* Tells a page every 350 ms that a file still comes (§4.8.11.5).
MediaTold(s, element, until) == IF until - WebState(s).time <= 350 THEN s ELSE WebAddTimer(s, NumFromInt(350), [kind |-> "media", element |-> element, step |-> "told", run |-> MediaOf(s, element).run, until |-> until]).s
\* The octets of a file from some octet on, whose server may give them in parts, as [s, bytes, r, ready, isShared], with Absent for ones that didn't come.
MediaAsk(s, element, url, from, start) ==
  LET shared == WebAttrOrAbsent(s, element, N("crossorigin"))
      options == [ScriptElementOptions(s, element) EXCEPT !.credentials = IF shared = Absent THEN N("include") ELSE @, !.destination = WebLink(s, element, "local"), !.integrity = <<>>]
                 @@ [mode |-> IF shared = Absent THEN N("no-cors") ELSE N("cors")] @@ (IF NetIsHttp(url) THEN [list |-> <<<<N("Range"), N("bytes=") \o IntUnits(from) \o N("-")>>>>] ELSE <<>>)
      got == ScriptGet(s, url, options, start)
      range == IF got.r = Absent THEN Absent ELSE FetchGet(got.r.list, N("content-range"))
      parts == WebSplitOn(IF range = Absent THEN <<>> ELSE SelectSeq(range, LAMBDA c : c \notin {32}), 47)
      ends == WebSplitOn(SubSeq(parts[1], 6, Len(parts[1])), 45)
      isRange == IF range = Absent THEN FALSE ELSE FetchStarts(WebLower(range), N("bytes")) /\ Len(parts) = 2 /\ Len(ends) = 2
      first == WebDigitsOf(ends[1])
      last == WebDigitsOf(ends[2])
      total == WebDigitsOf(parts[2])
      isGood == IF got.r = Absent THEN FALSE ELSE got.r.status \in {0, 200} \/ (got.r.status = 206 /\ isRange) \/ ~NetIsHttp(url)
      \* An answer can hold other octets than the asked ones (§4.8.11.5), so those that it has before them are left out.
      at == IF got.r.status = 206 THEN first ELSE 0
      piece == IF at > from THEN Absent ELSE WebFrom(got.r.bytes, from - at + 1)
      isPart == IF ~isGood THEN FALSE ELSE IF piece \in {Absent, <<>>} THEN FALSE ELSE got.r.status = 206 /\ last + 1 < total
      rest == MediaAsk(got.s, element, url, from + Len(piece), got.ready)
      isShared == got.r.kind # "opaque"
      Bare == [s |-> got.s, bytes |-> Absent, r |-> got.r, ready |-> got.ready, isShared |-> FALSE]
      \* Parts of different origins aren't put together, where the element can't read one of them (§4.8.11.5).
      isMixed == ~NetIsSame(got.r.urls[Len(got.r.urls)], rest.r.urls[Len(rest.r.urls)]) /\ ~(isShared /\ rest.isShared)
  IN IF ~isGood THEN Bare ELSE IF ~isPart THEN [Bare EXCEPT !.bytes = piece, !.isShared = isShared]
     ELSE IF rest.bytes = Absent THEN rest ELSE IF isMixed THEN [Bare EXCEPT !.s = rest.s, !.ready = rest.ready]
     ELSE [Bare EXCEPT !.s = rest.s, !.ready = rest.ready, !.bytes = piece \o rest.bytes, !.isShared = isShared /\ rest.isShared]
\* The time that an address's fragment starts at (Media Fragments URI 1.0 §4.2.1).
MediaBegin(url) ==
  LET pairs == SelectSeq(WebSplitOn(IF url.fragment = Empty THEN <<>> ELSE url.fragment, 38), LAMBDA pair : FetchStarts(pair, N("t=")))
      text == WebPercentDecode(WebFrom(pairs[Len(pairs)], 3))
      plain == IF FetchStarts(text, N("npt:")) THEN WebFrom(text, 5) ELSE text
      start == WebSplitOn(plain, 44)[1]
      parts == WebSplitOn(start, 58)
      numbers == [i \in DOMAIN parts |-> IF parts[i] # <<>> /\ \A j \in DOMAIN parts[i] : parts[i][j] \in 48..57 \cup {46} THEN WebParseFloat(parts[i]) ELSE Absent] \o <<>>
  IN IF pairs = <<>> THEN PosZero ELSE IF start = <<>> \/ Len(parts) > 3 \/ Absent \in Range(numbers) THEN PosZero
     ELSE WebFold(LAMBDA total, n : NumAdd(NumMul(total, NumFromInt(60)), n), PosZero, numbers)
MediaGot(s, task) ==
  LET element == task.element
      timed == IF task.entry = Absent THEN s ELSE PerfResource(s, task.entry)
      file == task.file
      told == MediaPut(timed, element, [file |-> file, position |-> PosZero])
      s1 == TracksFound(MediaTracks(MediaTracks(told, element, "audio", file.audio), element, "video", file.video), element, file.texts)
      s2 == MediaFire(s1, element, N("durationchange"))
      s3 == IF file.width > 0 /\ WebIs(s, element, "HTMLVideoElement") THEN MediaFire(s2, element, N("resize")) ELSE s2
      start == MediaOf(s, element).start
      s4 == MediaPut(MediaSetReady(s3, element, 1), element, [start |-> PosZero])
      s5 == IF NumLess(PosZero, start) THEN MediaSeek(s4, element, start) ELSE IF NumLess(PosZero, file.begin) THEN MediaSeek(s4, element, file.begin) ELSE s4
      s6 == MediaTask(MediaFire(s5, element, N("progress")), element, [step |-> "whole"])
  IN IF task.run # MediaOf(s, element).run THEN timed ELSE IF file = Absent THEN MediaFailed(timed, element) ELSE IF MediaOf(s, element).isStream THEN MediaOpen(s4, element) ELSE MediaOpen(s6, element)
\* Adds a file's audio or video tracks, the first of which plays.
MediaTracks(s, element, kind, list) ==
  LET isAudio == kind = "audio"
      Add(t, one) ==
        LET own == MediaOf(t, element)[kind]
            made == WebAlloc(t, IF isAudio THEN "AudioTrack" ELSE "VideoTrack", [media |-> element, isOn |-> own = <<>> \/ (isAudio /\ MediaOf(t, element).isStream)] @@ one)
            to == IF isAudio THEN HTMLMediaElement_get_audioTracks(made.s, element) ELSE HTMLMediaElement_get_videoTracks(made.s, element)
        IN WebFireWith(MediaPut(to.s, element, kind :> Append(own, made.v)), Val(to), "TrackEvent", N("addtrack"), [track |-> made.v]).s
      first == IF isAudio THEN HTMLMediaElement_get_audioTracks(s, element) ELSE HTMLMediaElement_get_videoTracks(s, element)
      s1 == WebFold(Add, first.s, list)
  IN IF list = <<>> THEN s ELSE MediaTask(s1, element, [step |-> "fire", target |-> Val(first), type |-> N("change")])

\* Playback (§4.8.11.8 and §4.8.11.9).
MediaSeek(s, element, place) ==
  LET m == MediaOf(s, element)
      s1 == MediaPut(MediaSettle(s, element), element, [hasPoster |-> FALSE])
      ranges == IF m.feed = Null THEN <<>> ELSE MseSeekable(s, m.feed)
      to == IF m.feed = Null THEN MediaBound(m, place) ELSE MathMin2(MathMax2(place, ranges[1][1]), MseEnd(ranges))
      s2 == MediaFire(MediaPut(s1, element, [isSeeking |-> TRUE, seek |-> m.seek + 1, position |-> to, since |-> Absent]), element, N("seeking"))
  IN IF m.isStream THEN s ELSE IF m.ready = 0 \/ (m.feed # Null /\ ranges = <<>>) THEN s1
     ELSE MediaTask(MediaSettle(s2, element), element, [step |-> IF m.feed = Null THEN "sought" ELSE "look", seek |-> m.seek + 1])
MediaSought(s, element) ==
  LET s1 == MediaMarch(MediaPut(s, element, [isSeeking |-> FALSE]), element, FALSE)
      s2 == MediaFire(MediaFire(s1, element, N("timeupdate")), element, N("seeked"))
      m == MediaOf(s1, element)
      isAtEnd == m.position = MediaDuration(m) /\ MediaIsForward(m) /\ MediaIsFull(s1, m)
  IN IF isAtEnd THEN MediaReached(s2, element) ELSE MediaSettle(MediaOpen(s2, element), element)
MediaPlay(s, element) ==
  LET s1 == IF MediaOf(s, element).network = 0 THEN MediaSelect(s, element) ELSE s
      s2 == IF MediaHasEnded(s1, element) /\ MediaIsForward(MediaOf(s1, element)) THEN IF MediaOf(s1, element).isStream THEN MediaTask(s1, element, [step |-> "stream"]) ELSE MediaSeek(s1, element, PosZero) ELSE s1
      m == MediaOf(s2, element)
      s3 == MediaFire(MediaShow(MediaPut(s2, element, [isPaused |-> FALSE]), element), element, N("play"))
      s4 == IF m.ready <= 2 THEN MediaFire(s3, element, N("waiting")) ELSE MediaNotify(s3, element)
      s5 == IF m.isPaused THEN s4 ELSE IF m.ready <= 2 THEN s2 ELSE MediaTask(MediaPut(s2, element, [promises |-> <<>>]), element, [step |-> "resolve", promises |-> m.promises])
  IN MediaSettle(MediaPut(s5, element, [canAutoplay |-> FALSE]), element)
MediaPause(s, element) ==
  LET s1 == MediaPut(MediaSettle(s, element), element, [canAutoplay |-> FALSE])
      m == MediaOf(s1, element)
  IN IF m.isPaused THEN s1
     ELSE MediaSettle(MediaTask(MediaPut(s1, element, [isPaused |-> TRUE, promises |-> <<>>]), element, [step |-> "paused", promises |-> m.promises]), element)
MediaEnded(s, element) ==
  LET s1 == WebFire(s, element, N("timeupdate")).s
      m == MediaOf(s1, element)
      isOver == MediaHasEnded(s1, element) /\ MediaIsForward(m) /\ ~m.isPaused
      s2 == WebFire(MediaPut(s1, element, [isPaused |-> TRUE]), element, N("pause")).s
      s3 == MediaReject(MediaPut(s2, element, [promises |-> <<>>]), MediaOf(s2, element).promises, "AbortError")
  IN WebFire(IF isOver THEN s3 ELSE s1, element, N("ended")).s
MediaFailure(s, task) ==
  LET element == task.element
      error == WebAlloc(s, "MediaError", [code |-> 4])
      s1 == MediaPut(MediaForget(MseDetach(error.s, element), element), element, [error |-> error.v, network |-> 3, hasPoster |-> TRUE])
  IN MediaDelays(MediaReject(WebFire(s1, element, N("error")).s, task.promises, "NotSupportedError"), element, FALSE)
MediaRunTask(s, task) ==
  LET element == task.element
      m == MediaOf(s, element)
      Fired(type) == WebFire(s, element, type).s
  IN CASE task.step = "fire" -> IF SkipMutes(s, element) THEN SkipHold(s, task) ELSE WebFire(s, task.target, task.type).s
       [] task.step = "event" -> WebFireWith(s, task.target, "TrackEvent", task.type, [track |-> task.track]).s
       [] task.step = "undelay" -> MediaDelays(s, element, FALSE)
       [] task.step = "got" -> MediaGot(s, task)
       [] task.step = "told" -> IF m.run # task.run THEN s ELSE MediaTold(Fired(N("progress")), element, task.until)
       [] task.step = "whole" -> WebFire(MediaPut(s, element, [network |-> 1]), element, N("suspend")).s
       [] task.step = "failed" -> MediaFailure(s, task)
       [] task.step = "tick" -> IF m.tick # task.tick THEN s ELSE MediaTick(s, element)
       [] task.step = "sought" -> IF m.seek # task.seek \/ ~m.isSeeking THEN s ELSE MediaSought(s, element)
       [] task.step = "look" -> IF m.feed = Null THEN s ELSE MseLook(s, element)
       [] task.step = "broken" -> MseBroke(s, element, task.code)
       [] task.step = "ended" -> MediaEnded(s, element)
       [] task.step = "stream" -> CapturePlayed(s, element)
       [] task.step = "capture" -> CaptureFollow(s, element)
       [] task.step = "playing" -> MediaResolve(Fired(N("playing")), task.promises)
       [] task.step = "resolve" -> MediaResolve(s, task.promises)
       [] task.step = "paused" -> MediaReject(WebFire(Fired(N("timeupdate")), element, N("pause")).s, task.promises, "AbortError")
       [] task.step = "poster" -> SetWebPage(SetSlots(FilmNoted(s, task.poster), element, [poster |-> IF task.poster = Absent THEN Absent ELSE [at |-> ImageCame(s, element)] @@ task.poster]), [delays |-> WebPage(s).delays \ {[poster |-> element]}])
       [] OTHER -> TrackRunTask(s, task)
MediaRunJob(s, job) ==
  MediaIn(s, job.element, LAMBDA t :
    LET element == job.element IN
    CASE job.step = "track" -> TrackBegin(t, element)
      [] job.step = "gone" -> IF WebIsConnected(t, element) \/ WebFlag(t, element, "isInPip") THEN t ELSE MediaPause(t, element)
      [] MediaOf(t, element).run # job.run -> t
      [] job.step = "select" -> MediaSelected(t, element)
      [] job.step = "next" -> MediaNext(t, element)
      [] OTHER -> MediaResumed(t, element))

\* What a document's changes do to its media elements.
MediaAttrChanged(s, element, local, value) ==
  CASE WebIsHtml(s, element, {N("track")}) -> TrackAttrChanged(s, element, local, value)
    [] ~MediaIs(s, element) -> s
    [] local = N("src") /\ value # Null -> MediaIn(s, element, LAMBDA t : MediaLoad(t, element))
    [] local = N("disablepictureinpicture") /\ value # Null -> PipLeave(s, element)
    [] local = N("disableremoteplayback") /\ value # Null -> RemoteForgotten(s, element)
    [] local = N("poster") /\ WebIs(s, element, "HTMLVideoElement") -> MediaIn(s, element, LAMBDA t : MediaPoster(t, element))
    [] local = N("loading") -> MediaIn(s, element, LAMBDA t : IF MediaIsLazy(t, element) THEN t ELSE MediaSeen(t, element))
    [] local \in {N("preload"), N("autoplay")} /\ MediaOf(s, element).resume # Absent ->
         MediaIn(s, element, LAMBDA t : LET isWanted == WebLower(WebAttrOr(t, element, N("preload"), <<>>)) # N("none") \/ WebHasAttr(t, element, N("autoplay"))
                                        IN IF MediaOf(t, element).resume.isIdle /\ isWanted THEN MediaResume(t, element) ELSE t)
    [] OTHER -> s
\* A child that a media element gains.
MediaGained(s, element, node) ==
  LET m == MediaOf(s, element) IN
  CASE m.isWaiting -> MediaJob(s, element, [step |-> "more", run |-> m.run])
    [] WebIsHtml(s, node, {N("source")}) /\ m.network = 0 /\ ~WebHasAttr(s, element, N("src")) /\ m.provider = Null -> MediaIn(s, element, LAMBDA t : MediaSelect(t, element))
    [] WebIsHtml(s, node, {N("track")}) -> MediaIn(s, element, LAMBDA t : TrackGained(t, element, node))
    [] OTHER -> s
\* A child that a media element is about to lose.
MediaLosing(s, element, node) ==
  LET m == MediaOf(s, element)
      before == WebLink(s, node, "prev")
      s1 == IF m.before # node THEN s ELSE MediaPut(s, element, [before |-> IF before = Null THEN element ELSE before])
      s2 == IF m.candidate # node THEN s1 ELSE MediaPut(s1, element, [candidate |-> Null])
  IN IF WebIsHtml(s, node, {N("track")}) THEN MediaIn(s2, element, LAMBDA t : TrackLosing(t, element, node)) ELSE s2
\* Media elements that leave a document, which then pause.
MediaGone(s, nodes) == LET own == SelectSeq(nodes, LAMBDA node : MediaIs(s, node)) IN WebFold(LAMBDA t, element : MediaJob(t, element, [step |-> "gone"]), s, own)
\* A media element whose children have all been parsed.
MediaParsed(s, element) ==
  MediaIn(MediaPut(s, element, [isBlocked |-> FALSE]), element, LAMBDA t : MediaOpen(TrackPick(t, element), element))
\* A video's poster frame (§4.8.9).
MediaPoster(s, element) ==
  IF MediaIsLazy(s, element) /\ WebAttrOr(s, element, N("poster"), <<>>) # <<>> THEN MediaWatch(MediaPut(s, element, [isHeld |-> TRUE]), element)
  ELSE MediaPosterGet(MediaPut(s, element, [isHeld |-> FALSE]), element)
MediaPosterOptions(s, element) == [mode |-> N("no-cors")] @@ [ScriptElementOptions(s, element) EXCEPT !.credentials = N("include"), !.destination = N("image"), !.integrity = <<>>]
MediaPosterGet(s, element) ==
  LET src == WebAttrOr(s, element, N("poster"), <<>>)
      url == WebEncodingParse(s, O(s, element).slots.doc, src)
      now == WebState(s).time
      got == ScriptTimed(ScriptGet(s, url.url, MediaPosterOptions(s, element), now), url.url, N("video"), now, FALSE)
      data == IF got.r = Absent THEN Absent ELSE ImageData(got.s, ImageParted(got.r), WebWriteUrl(url.url))
      poster == IF data = Absent THEN Absent ELSE [url |-> WebWriteUrl(url.url), isShared |-> got.r.kind # "opaque"] @@ data
      s1 == SetWebPage(got.s, [delays |-> WebPage(got.s).delays \cup {[poster |-> element]}])
  IN IF src = <<>> \/ ~url.ok THEN SetSlots(s, element, [poster |-> Absent])
     ELSE WebAddTimer(s1, NumFromInt(got.ready - now), [kind |-> "media", element |-> element, step |-> "poster", poster |-> poster]).s
\* The poster that a video element shows, or Absent.
MediaPosterShown(s, element) == LET m == MediaOf(s, element) IN IF m.hasPoster \/ m.ready < 2 THEN WebSlotOr(s, element, "poster", Absent) ELSE Absent
\* A video element's natural dimensions, or Absent.
MediaNatural(s, element) ==
  LET m == MediaOf(s, element)
      poster == MediaPosterShown(s, element)
  IN IF poster # Absent THEN IF poster.width = Absent \/ poster.height = Absent THEN Absent ELSE [width |-> poster.width, height |-> poster.height]
     ELSE IF m.ready = 0 THEN Absent ELSE IF m.file.width = 0 THEN Absent ELSE [width |-> NumFromInt(m.file.width), height |-> NumFromInt(m.file.height)]

HTMLMediaElement_get_error(s, this) == Ok(s, MediaOf(s, this).error)
HTMLMediaElement_get_srcObject(s, this) == Ok(s, MediaOf(s, this).provider)
HTMLMediaElement_set_srcObject(s, this, v) == Ok(MediaIn(CapturePlayer(TrailMarked(s, this), this, v), this, LAMBDA t : MediaLoad(t, this)), Undefined)
HTMLMediaElement_get_currentSrc(s, this) == Ok(s, Str(MediaOf(s, this).source))
HTMLMediaElement_get_networkState(s, this) == Ok(s, IntV(MediaOf(s, this).network))
HTMLMediaElement_get_readyState(s, this) == Ok(s, IntV(MediaOf(s, this).ready))
HTMLMediaElement_get_seeking(s, this) == Ok(s, Bool(MediaOf(s, this).isSeeking))
HTMLMediaElement_load(s, this, a) == Ok(MediaIn(s, this, LAMBDA t : MediaLoad(t, this)), Undefined)
HTMLMediaElement_canPlayType(s, this, a) == Ok(s, Str(ReelCanPlay(a[1].value)))
HTMLMediaElement_get_currentTime(s, this) == LET m == MediaOf(s, this) IN Ok(s, Num(IF m.start # PosZero THEN m.start ELSE MediaPosition(s, m)))
HTMLMediaElement_set_currentTime(s, this, v) ==
  Ok(IF MediaOf(s, this).isStream THEN s ELSE IF MediaOf(s, this).ready = 0 THEN MediaPut(s, this, [start |-> v.value]) ELSE MediaIn(s, this, LAMBDA t : MediaSeek(t, this, v.value)), Undefined)
HTMLMediaElement_fastSeek(s, this, a) == Ok(MediaIn(s, this, LAMBDA t : MediaSeek(t, this, a[1].value)), Undefined)
HTMLMediaElement_get_duration(s, this) == Ok(s, Num(MediaDuration(MediaOf(s, this))))
HTMLMediaElement_getStartDate(s, this, a) == Construct(s, Intrinsic(s, "Date"), <<Num(NaN)>>, Intrinsic(s, "Date"))
HTMLMediaElement_get_paused(s, this) == Ok(s, Bool(MediaOf(s, this).isPaused))
HTMLMediaElement_get_ended(s, this) == Ok(s, Bool(MediaHasEnded(s, this) /\ MediaIsForward(MediaOf(s, this))))
HTMLMediaElement_get_defaultPlaybackRate(s, this) == Ok(s, Num(IF MediaOf(s, this).isStream THEN OneNum ELSE MediaOf(s, this).defaultRate))
HTMLMediaElement_set_defaultPlaybackRate(s, this, v) ==
  Ok(IF MediaOf(s, this).defaultRate = v.value \/ MediaOf(s, this).isStream THEN s ELSE MediaIn(MediaPut(s, this, [defaultRate |-> v.value]), this, LAMBDA t : MediaFire(t, this, N("ratechange"))), Undefined)
HTMLMediaElement_get_playbackRate(s, this) == Ok(s, Num(MediaRate(MediaOf(s, this))))
\* This host plays at any speed up to 16 times, in either direction.
HTMLMediaElement_set_playbackRate(s, this, v) ==
  LET s1 == MediaPut(MediaSettle(s, this), this, [rate |-> v.value]) IN
  IF MediaOf(s, this).isStream THEN Ok(s, Undefined) ELSE IF NumLess(NumFromInt(16), NumAbs(v.value)) THEN WebThrow(s, "NotSupportedError") ELSE IF MediaOf(s, this).rate = v.value THEN Ok(s, Undefined)
  ELSE Ok(MediaIn(s1, this, LAMBDA t : MediaSettle(MediaFire(t, this, N("ratechange")), this)), Undefined)
HTMLMediaElement_get_preservesPitch(s, this) == Ok(s, Bool(MediaOf(s, this).isPitched))
HTMLMediaElement_set_preservesPitch(s, this, v) == Ok(MediaPut(s, this, [isPitched |-> v = True]), Undefined)
MediaRanges(s, ranges) == LET made == WebAlloc(s, "TimeRanges", [ranges |-> ranges]) IN Ok(made.s, made.v)
MediaWhole(s, this) == LET m == MediaOf(s, this) IN MediaRanges(s, IF m.file = Absent \/ m.ready = 0 \/ m.isStream THEN <<>> ELSE <<<<PosZero, m.file.duration>>>>)
HTMLMediaElement_get_buffered(s, this) == LET feed == MediaOf(s, this).feed IN IF feed = Null THEN MediaWhole(s, this) ELSE MediaRanges(s, MsePlayable(s, feed))
HTMLMediaElement_get_seekable(s, this) == LET feed == MediaOf(s, this).feed IN IF feed = Null THEN MediaWhole(s, this) ELSE MediaRanges(s, MseSeekable(s, feed))
HTMLMediaElement_get_played(s, this) ==
  LET m == MediaOf(s, this)
      now == MediaPosition(s, m)
  IN MediaRanges(s, IF m.isStream THEN <<<<PosZero, now>>>> ELSE IF m.since = Absent \/ now = m.position THEN m.played ELSE MediaPlayed(m.played, m.position, now))
HTMLMediaElement_play(s, this, a) ==
  LET m == MediaOf(s, this)
      isBroken == IF m.error = Null THEN FALSE ELSE O(s, m.error).slots.code = 4
      isAllowed == WebInPage(s, WebPageOfNode(s, this), LAMBDA t : [s |-> t, v |-> MediaIsAllowed(t)]).v
      refused == WebException(s, IF isAllowed THEN "NotSupportedError" ELSE "NotAllowedError", <<>>)
      promise == StreamNewPromise(s)
      s1 == MediaPut(promise.s, this, [promises |-> Append(m.promises, promise.v)])
  IN IF isBroken \/ ~isAllowed THEN LET p == StreamRejected(refused.s, refused.v) IN Ok(p.s, p.v)
     ELSE Ok(MediaIn(s1, this, LAMBDA t : MediaPlay(MediaResume(t, this), this)), promise.v)
HTMLMediaElement_pause(s, this, a) == Ok(MediaIn(s, this, LAMBDA t : MediaPause(IF MediaOf(t, this).network = 0 THEN MediaSelect(t, this) ELSE t, this)), Undefined)
MediaLouder(s, element) == MediaFire(IF MediaIsAllowed(s) THEN s ELSE MediaPause(s, element), element, N("volumechange"))
HTMLMediaElement_get_volume(s, this) == Ok(s, Num(MediaOf(s, this).volume))
HTMLMediaElement_set_volume(s, this, v) ==
  IF NumLess(v.value, PosZero) \/ NumLess(OneNum, v.value) THEN WebThrow(s, "IndexSizeError") ELSE IF MediaOf(s, this).volume = v.value THEN Ok(s, Undefined)
  ELSE Ok(MediaIn(MediaPut(s, this, [volume |-> v.value]), this, LAMBDA t : MediaLouder(t, this)), Undefined)
MediaIsMuted(s, this) == LET m == MediaOf(s, this) IN IF m.muted = Absent THEN WebHasAttr(s, this, N("muted")) ELSE m.muted
HTMLMediaElement_get_muted(s, this) == Ok(s, Bool(MediaIsMuted(s, this) \/ ~MediaIsForward(MediaOf(s, this))))
HTMLMediaElement_set_muted(s, this, v) ==
  LET muted == MediaOf(s, this).muted
      isSame == IF muted = Absent THEN FALSE ELSE muted = (v = True)
  IN IF isSame THEN Ok(s, Undefined) ELSE Ok(MediaIn(MediaPut(s, this, [muted |-> v = True]), this, LAMBDA t : MediaLouder(t, this)), Undefined)
HTMLMediaElement_get_audioTracks(s, this) == WebSame(s, this, "audioTracks", "AudioTrackList", [media |-> this])
HTMLMediaElement_get_videoTracks(s, this) == WebSame(s, this, "videoTracks", "VideoTrackList", [media |-> this])
HTMLVideoElement_get_videoWidth(s, this) == LET m == MediaOf(s, this) IN Ok(s, IntV(IF m.ready = 0 THEN 0 ELSE m.file.width))
HTMLVideoElement_get_videoHeight(s, this) == LET m == MediaOf(s, this) IN Ok(s, IntV(IF m.ready = 0 THEN 0 ELSE m.file.height))
MediaError_get_code(s, this) == Ok(s, IntV(O(s, this).slots.code))
MediaError_get_message(s, this) == Ok(s, EmptyStr)
TimeRanges_get_length(s, this) == Ok(s, IntV(Len(O(s, this).slots.ranges)))
MediaRangeAt(s, this, index, side) ==
  LET ranges == O(s, this).slots.ranges IN IF index.value.k # "int" \/ index.value.i >= Len(ranges) THEN WebThrow(s, "IndexSizeError") ELSE Ok(s, Num(ranges[index.value.i + 1][side]))
TimeRanges_start(s, this, a) == MediaRangeAt(s, this, a[1], 1)
TimeRanges_end(s, this, a) == MediaRangeAt(s, this, a[1], 2)

\* Audio and video tracks (§4.8.11.10).
MediaTrackById(s, list, id) == LET found == SelectSeq(list, LAMBDA track : O(s, track).slots.id = id.value) IN Ok(s, IF found = <<>> THEN Null ELSE found[1])
\* The tracks that a list shows, which are those of a SourceBuffer or of an element.
MediaListed(s, this, kind) == LET buffer == WebSlotOr(s, this, "feed", Null) IN IF buffer = Null THEN MediaOf(s, O(s, this).slots.media)[kind] ELSE O(s, buffer).slots[kind]
AudioTrackList_count(s, this) == Len(MediaListed(s, this, "audio"))
AudioTrackList_at(s, this, i) == Ok(s, MediaListed(s, this, "audio")[i + 1])
AudioTrackList_get_length(s, this) == Ok(s, IntV(AudioTrackList_count(s, this)))
AudioTrackList_getTrackById(s, this, a) == MediaTrackById(s, MediaListed(s, this, "audio"), a[1])
VideoTrackList_count(s, this) == Len(MediaListed(s, this, "video"))
VideoTrackList_at(s, this, i) == Ok(s, MediaListed(s, this, "video")[i + 1])
VideoTrackList_get_length(s, this) == Ok(s, IntV(VideoTrackList_count(s, this)))
VideoTrackList_getTrackById(s, this, a) == MediaTrackById(s, MediaListed(s, this, "video"), a[1])
VideoTrackList_get_selectedIndex(s, this) ==
  LET list == MediaListed(s, this, "video")
      on == {i \in DOMAIN list : O(s, list[i]).slots.isOn}
  IN Ok(s, IntV(IF on = {} THEN -1 ELSE (CHOOSE i \in on : TRUE) - 1))
AudioTrack_get_id(s, this) == Ok(s, Str(O(s, this).slots.id))
AudioTrack_get_kind(s, this) == Ok(s, Str(O(s, this).slots.kind))
AudioTrack_get_label(s, this) == Ok(s, Str(O(s, this).slots.label))
AudioTrack_get_language(s, this) == Ok(s, Str(O(s, this).slots.language))
AudioTrack_get_enabled(s, this) == Ok(s, Bool(O(s, this).slots.isOn))
MediaTrackChanged(s, media, list) == MediaIn(list.s, media, LAMBDA t : MediaTask(t, media, [step |-> "fire", target |-> Val(list), type |-> N("change")]))
AudioTrack_set_enabled(s, this, v) ==
  LET slots == O(s, this).slots
      s1 == SetSlots(s, this, [isOn |-> v = True])
  IN Ok(IF slots.isOn = (v = True) \/ this \notin Range(MediaOf(s, slots.media).audio) THEN s1 ELSE MseTrackChanged(CaptureSoon(MediaTrackChanged(s1, slots.media, HTMLMediaElement_get_audioTracks(s1, slots.media)), slots.media), this), Undefined)
VideoTrack_get_id(s, this) == Ok(s, Str(O(s, this).slots.id))
VideoTrack_get_kind(s, this) == Ok(s, Str(O(s, this).slots.kind))
VideoTrack_get_label(s, this) == Ok(s, Str(O(s, this).slots.label))
VideoTrack_get_language(s, this) == Ok(s, Str(O(s, this).slots.language))
VideoTrack_get_selected(s, this) == Ok(s, Bool(O(s, this).slots.isOn))
VideoTrack_set_selected(s, this, v) ==
  LET slots == O(s, this).slots
      list == MediaOf(s, slots.media).video
      isIn == this \in Range(list)
      others == IF v = True /\ isIn THEN WebFold(LAMBDA t, track : SetSlots(t, track, [isOn |-> FALSE]), s, list) ELSE s
      s1 == SetSlots(others, this, [isOn |-> v = True])
  IN Ok(IF slots.isOn = (v = True) \/ ~isIn THEN s1 ELSE MseTrackChanged(CaptureSoon(MediaTrackChanged(s1, slots.media, HTMLMediaElement_get_videoTracks(s1, slots.media)), slots.media), this), Undefined)
TrackEvent_get_track(s, this) == WebEventGet(s, this, "track", Null)
