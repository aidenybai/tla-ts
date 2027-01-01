\* Text tracks (HTML §4.8.11.11). A TextTrack's slots are element (its track element, or Null), media (the media element that made it, or
\* Null), kind, label, language, id, mode (a string of TLA+), state (its readiness state's number), cues (in text track cue order), run (the
\* number of its last fetch, 0 for none) and url (what that fetched). A cue's slots hold script values, but for track, start, end, order (when
\* its track got it) and isActive.
TextTrackStart == [element |-> Null, media |-> Null, kind |-> <<>>, label |-> <<>>, language |-> <<>>, id |-> <<>>, mode |-> "disabled", state |-> 0, cues |-> <<>>, run |-> 0, isRunning |-> FALSE, url |-> <<>>]
TrackOf(s, element) == WebSame(s, element, "track", "TextTrack", [TextTrackStart EXCEPT !.element = element])
TrackMedia(s, track) ==
  LET slots == O(s, track).slots
      parent == WebLink(s, slots.element, "parent")
  IN IF slots.element = Null THEN slots.media ELSE IF parent = Null THEN Null ELSE IF MediaIs(s, parent) THEN parent ELSE Null
TrackKind(s, track) == LET slots == O(s, track).slots IN IF slots.element = Null THEN slots.kind ELSE Val(HTMLTrackElement_get_kind(s, slots.element)).value
\* A media element's text tracks, those of its track elements first.
TrackElements(s, media) == SelectSeq(WebChildren(s, media), LAMBDA node : WebIsHtml(s, node, {N("track")}))
TracksOf(s, media) == LET own == TrackElements(s, media) IN ([i \in DOMAIN own |-> Val(TrackOf(s, own[i]))] \o <<>>) \o MediaOf(s, media).texts \o MediaOf(s, media).inband
\* Whether playback waits for text tracks, or for the parser, which may still add some.
MediaIsPending(s, media) == MediaOf(s, media).isBlocked \/ \E track \in Range(TracksOf(s, media)) : O(s, track).slots.mode # "disabled" /\ O(s, track).slots.state \in {0, 1}
TrackTell(s, media, track, type) == LET list == HTMLMediaElement_get_textTracks(s, media) IN MediaTask(list.s, media, [step |-> "event", target |-> Val(list), type |-> type, track |-> track])
TrackSetMode(s, track, mode) ==
  LET slots == O(s, track).slots
      media == TrackMedia(s, track)
      s1 == SetSlots(s, track, [mode |-> mode])
      s2 == IF mode = "disabled" THEN CuesOff(s1, slots.cues) ELSE s1
      s3 == IF media = Null THEN s2 ELSE IF MediaOf(s, media).isChanging THEN s2 ELSE MediaTask(MediaPut(s2, media, [isChanging |-> TRUE]), media, [step |-> "changed"])
      s4 == IF slots.element = Null THEN s3 ELSE TrackBeginLater(s3, slots.element)
  IN IF slots.mode = mode THEN s ELSE IF media = Null THEN s4 ELSE MediaIn(s4, media, LAMBDA t : MediaSettle(MediaOpen(t, media), media))

\* Exposes the text tracks of a media file, each [id, kind, label, language, cues], whose cues are as VttRead gives them.
TracksFound(s, media, texts) ==
  LET Add(t, one) ==
        LET cues == VttMake(t, [cues |-> one.cues, regions |-> <<>>])
            made == WebAlloc(cues.s, "TextTrack", [TextTrackStart EXCEPT !.media = media, !.kind = one.kind, !.label = one.label, !.language = one.language, !.id = one.id, !.state = 2])
            filled == WebFold(LAMBDA u, cue : CueAdd(u, made.v, cue), made.s, cues.v)
            list == HTMLMediaElement_get_textTracks(MediaPut(filled, media, [inband |-> Append(MediaOf(t, media).inband, made.v)]), media)
        IN WebFireWith(list.s, Val(list), "TrackEvent", N("addtrack"), [track |-> made.v]).s
  IN WebFold(Add, s, texts)

\* Track elements (§4.8.11.11.3).
TrackGained(s, media, node) ==
  LET track == TrackOf(s, node)
      s1 == MediaPut(track.s, media, [fresh |-> MediaOf(s, media).fresh \o O(track.s, Val(track)).slots.cues])
  IN TrackBeginLater(MediaTask(TrackTell(s1, media, Val(track), N("addtrack")), media, [step |-> "pick"]), node)
TrackLosing(s, media, node) ==
  LET track == TrackOf(s, node) IN TrackTell(CuesOff(track.s, O(track.s, Val(track)).slots.cues), media, Val(track), N("removetrack"))
\* Honors the user's preferences for text tracks, where this host's has none.
TrackPick(s, media) ==
  LET HasDefault(t, track) == LET element == O(t, track).slots.element IN IF element = Null THEN FALSE ELSE WebHasAttr(t, element, N("default")) /\ O(t, track).slots.mode = "disabled"
      Perform(t, kinds) ==
        LET candidates == SelectSeq(TracksOf(t, media), LAMBDA track : TrackKind(t, track) \in kinds)
            chosen == SelectSeq(candidates, LAMBDA track : HasDefault(t, track))
        IN IF chosen = <<>> \/ \E i \in DOMAIN candidates : O(t, candidates[i]).slots.mode = "showing" THEN t ELSE TrackSetMode(t, chosen[1], "showing")
      s1 == Perform(Perform(s, {N("subtitles"), N("captions")}), {N("descriptions")})
      others == SelectSeq(TracksOf(s1, media), LAMBDA track : TrackKind(s1, track) \in {N("chapters"), N("metadata")} /\ HasDefault(s1, track))
      made == WebFold(LAMBDA t, node : TrackOf(t, node).s, s, TrackElements(s, media))
  IN IF TrackElements(s, media) = <<>> THEN MediaPut(s, media, [hasPicked |-> TRUE])
     ELSE MediaPut(WebFold(LAMBDA t, track : TrackSetMode(t, track, "hidden"), s1, others), media, [hasPicked |-> TRUE])
TrackUrl(s, element) ==
  LET src == WebAttrOr(s, element, N("src"), <<>>)
      url == WebEncodingParse(s, O(s, element).slots.doc, src)
  IN IF "trackUrl" \in DOMAIN O(s, element).slots THEN O(s, element).slots.trackUrl ELSE IF src = <<>> \/ ~url.ok THEN <<>> ELSE WebWriteUrl(url.url)
TrackAttrChanged(s, element, local, value) ==
  LET url == WebEncodingParse(s, O(s, element).slots.doc, value.value)
      track == TrackOf(s, element)
      slots == O(track.s, Val(track)).slots
      s1 == SetSlots(track.s, element, [trackUrl |-> IF value = EmptyStr \/ ~url.ok THEN <<>> ELSE WebWriteUrl(url.url)])
      s2 == SetSlots(CuesOff(s1, slots.cues), Val(track), [cues |-> <<>>])
      s3 == WebFold(LAMBDA t, cue : SetSlots(t, cue, [track |-> Null]), s2, slots.cues)
  IN IF local # N("src") \/ value = Null THEN s ELSE TrackBeginLater(s3, element)
\* Starts the track processing model, where it isn't running or waits for another address.
TrackBeginLater(s, element) ==
  LET track == TrackOf(s, element)
      slots == O(track.s, Val(track)).slots
      isReady == slots.mode # "disabled" /\ TrackMedia(track.s, Val(track)) # Null
      isOther == TrackUrl(s, element) # slots.url
      s1 == MediaJob(SetSlots(track.s, Val(track), [isRunning |-> TRUE]), element, [step |-> "track"])
      id == WebNextId(track.s)
      stopped == SetSlots(id.s, Val(track), [run |-> id.v, url |-> TrackUrl(s, element)])
  IN IF ~isReady THEN track.s ELSE IF ~slots.isRunning \/ (slots.state \in {2, 3} /\ isOther) THEN s1
     ELSE IF slots.state = 1 /\ isOther THEN MediaIn(stopped, element, LAMBDA t : MediaTask(t, element, [step |-> "trackGot", track |-> Val(track), run |-> id.v, bytes |-> Absent, isAgain |-> TRUE])) ELSE track.s
TrackBegin(s, element) ==
  LET track == Val(TrackOf(s, element))
      parent == TrackMedia(s, track)
      shared == IF parent = Null THEN Absent ELSE WebAttrOrAbsent(s, parent, N("crossorigin"))
      isAll == IF shared = Absent THEN TRUE ELSE WebLower(shared) = N("use-credentials")
      address == TrackUrl(s, element)
      url == WebParseUrl(address, Empty).url
      now == WebState(s).time
      options == [ScriptElementOptions(s, element) EXCEPT !.credentials = IF isAll THEN N("include") ELSE N("same-origin"), !.destination = N("track"), !.integrity = <<>>, !.policy = <<>>]
                 @@ [mode |-> IF shared = Absent THEN N("same-origin") ELSE N("cors")]
      id == WebNextId(s)
      s1 == SetSlots(id.s, track, [state |-> 1, run |-> id.v, url |-> address])
      got == ScriptTimed(ScriptGet(s1, url, options, now), url, N("track"), now, FALSE)
      isGood == IF got.r = Absent THEN FALSE ELSE got.r.status \in {0} \cup 200..299
      task == [kind |-> "media", element |-> element, step |-> "trackGot", track |-> track, run |-> id.v, isAgain |-> FALSE]
  IN IF address = <<>> THEN MediaTask(s1, element, [bytes |-> Absent] @@ task) ELSE WebAddTimer(got.s, NumFromInt(got.ready - now), [bytes |-> IF isGood THEN got.r.bytes ELSE Absent] @@ task).s
TrackGot(s, task) ==
  LET element == task.element
      media == TrackMedia(s, task.track)
      file == IF task.bytes = Absent THEN Absent ELSE VttRead(WebUtf8Decode(task.bytes))
      made == VttMake(s, file)
      s1 == IF file = Absent THEN SetSlots(s, task.track, [state |-> 3]) ELSE SetSlots(WebFold(LAMBDA t, cue : CueAdd(t, task.track, cue), made.s, made.v), task.track, [state |-> 2])
      s3 == WebFire(s1, element, IF file = Absent THEN N("error") ELSE N("load")).s
      s4 == IF media = Null THEN s3 ELSE MediaOpen(s3, media)
  IN IF O(s, task.track).slots.run # task.run THEN s ELSE IF task.isAgain THEN MediaJob(s3, element, [step |-> "track"]) ELSE s4
TrackRunTask(s, task) ==
  LET element == task.element
      m == MediaOf(s, element)
      list == HTMLMediaElement_get_textTracks(s, element)
      told == WebFire(MediaPut(list.s, element, [isChanging |-> FALSE]), Val(list), N("change")).s
      cued == WebFire(s, task.track, N("cuechange")).s
      from == O(s, task.track).slots.element
  IN CASE task.step = "pick" -> IF m.isBlocked \/ m.hasPicked THEN s ELSE TrackPick(s, element)
       [] task.step = "changed" -> IF m.hasPoster THEN told ELSE MediaMarch(told, element, FALSE)
       [] task.step = "cuechange" -> IF from = Null THEN cued ELSE WebFire(cued, from, N("cuechange")).s
       [] task.step = "trackGot" -> TrackGot(s, task)

\* Cues. CueIsEarlier is text track cue order within a track.
CueIsEarlier(s, one, other) ==
  LET x == O(s, one).slots
      y == O(s, other).slots
  IN IF x.start # y.start THEN NumLess(x.start, y.start) ELSE IF x.end # y.end THEN NumLess(y.end, x.end) ELSE x.order < y.order
CuePlace(s, track, cue) ==
  LET list == SelectSeq(O(s, track).slots.cues, LAMBDA one : one # cue)
      count == CueCount(s, list, cue, 1, Len(list) + 1)
  IN SetSlots(s, track, [cues |-> SubSeq(list, 1, count) \o <<cue>> \o SubSeq(list, count + 1, Len(list))])
\* How many of a track's cues from low up to high come before a cue.
CueCount(s, list, cue, low, high) ==
  LET middle == (low + high) \div 2 IN IF low = high THEN low - 1 ELSE IF CueIsEarlier(s, list[middle], cue) THEN CueCount(s, list, cue, middle + 1, high) ELSE CueCount(s, list, cue, low, middle)
CuesOff(s, cues) == WebFold(LAMBDA t, cue : IF O(t, cue).slots.isActive THEN SetSlots(t, cue, [isActive |-> FALSE]) ELSE t, s, cues)
CueQuiet(s, media) == WebFold(LAMBDA t, track : CuesOff(t, O(t, track).slots.cues), s, TracksOf(s, media))
\* Runs a media element's cues again after a change of a track's cues.
CueRun(s, track) ==
  LET media == TrackMedia(s, track) IN
  IF media = Null THEN s ELSE IF MediaOf(s, media).hasPoster THEN s ELSE MediaIn(s, media, LAMBDA t : MediaSettle(MediaMarch(t, media, FALSE), media))
CueAdd(s, track, cue) ==
  LET id == WebNextId(s)
      s1 == CuePlace(SetSlots(id.s, cue, [track |-> track, order |-> id.v]), track, cue)
      media == TrackMedia(s, track)
  IN IF media = Null THEN s1 ELSE CueRun(MediaPut(s1, media, [fresh |-> Append(MediaOf(s1, media).fresh, cue)]), track)
CueDrop(s, cue) ==
  LET track == O(s, cue).slots.track IN
  CueRun(SetSlots(SetSlots(s, track, [cues |-> SelectSeq(O(s, track).slots.cues, LAMBDA one : one # cue)]), cue, [track |-> Null, isActive |-> FALSE]), track)
CueMoved(s, cue) == LET track == O(s, cue).slots.track IN IF track = Null THEN s ELSE CueRun(CuePlace(s, track, cue), track)
\* The cues of a media element's tracks that aren't disabled, in order.
CuesOf(s, media) == ConcatMap(TracksOf(s, media), LAMBDA track : IF O(s, track).slots.mode = "disabled" THEN <<>> ELSE O(s, track).slots.cues)
CueEdges(s, media) == SelectSeq(ConcatMap(CuesOf(s, media), LAMBDA cue : <<O(s, cue).slots.start, O(s, cue).slots.end>>), NumIsFinite)
\* The time marches on steps (§4.8.11.8). isNormal says that playback alone has moved the position since the last time.
MediaMarch(s, media, isNormal) ==
  LET m == MediaOf(s, media)
      now == MediaPosition(s, m)
      cues == CuesOf(s, media)
      Of(cue) == O(s, cue).slots
      IsCurrent(cue) == ~NumLess(now, Of(cue).start) /\ NumLess(now, Of(cue).end)
      \* Deviation from HTML: a cue that ends before it starts isn't missed before playback has come to its start.
      IsMissed(cue) == IF ~isNormal \/ m.last = Absent THEN FALSE ELSE ~IsCurrent(cue) /\ ~NumLess(Of(cue).start, m.last) /\ ~NumLess(now, MathMax2(Of(cue).start, Of(cue).end)) /\ cue \notin Range(m.fresh)
      s1 == MediaPut(s, media, [last |-> now, fresh |-> <<>>])
      isSame == \A i \in DOMAIN cues : Of(cues[i]).isActive = IsCurrent(cues[i]) /\ ~IsMissed(cues[i])
      hasStop == \E i \in DOMAIN cues : ~IsCurrent(cues[i]) /\ Of(cues[i]).pauseOnExit = True /\ (Of(cues[i]).isActive \/ IsMissed(cues[i]))
      paused == IF isNormal /\ hasStop THEN MediaPause(s1, media) ELSE s1
      Told(i) ==
        LET cue == cues[i]
            enter == [at |-> Of(cue).start, cue |-> cue, type |-> N("enter")]
            exit == [at |-> MathMax2(Of(cue).start, Of(cue).end), cue |-> cue, type |-> N("exit")]
        IN CASE IsMissed(cue) -> <<enter, exit>> [] ~IsCurrent(cue) -> IF Of(cue).isActive THEN <<exit>> ELSE <<>> [] OTHER -> IF Of(cue).isActive THEN <<>> ELSE <<enter>>
      events == ConcatMap([i \in DOMAIN cues |-> i] \o <<>>, Told)
      \* Events of the same time stay in the order of their cues.
      Place(list, event) == LET before == SelectSeq(list, LAMBDA one : ~NumLess(event.at, one.at)) IN before \o <<event>> \o SelectSeq(list, LAMBDA one : NumLess(event.at, one.at))
      sorted == WebFold(Place, <<>>, events)
      s2 == WebFold(LAMBDA t, event : MediaTask(t, media, [step |-> "fire", target |-> event.cue, type |-> event.type]), paused, sorted)
      met == {Of(events[i].cue).track : i \in DOMAIN events}
      s3 == WebFold(LAMBDA t, track : IF track \in met THEN MediaTask(t, media, [step |-> "cuechange", track |-> track]) ELSE t, s2, TracksOf(s, media))
  IN IF isSame THEN s1 ELSE WebFold(LAMBDA t, cue : SetSlots(t, cue, [isActive |-> IsCurrent(cue)]), s3, cues)

HTMLMediaElement_get_textTracks(s, this) == WebSame(s, this, "textTracks", "TextTrackList", [media |-> this])
HTMLMediaElement_addTextTrack(s, this, a) ==
  LET made == WebAlloc(s, "TextTrack", [TextTrackStart EXCEPT !.media = this, !.kind = a[1].value, !.label = a[2].value, !.language = a[3].value, !.mode = "hidden", !.state = 2])
      s1 == MediaPut(made.s, this, [texts |-> Append(MediaOf(s, this).texts, made.v)])
  IN Ok(MediaIn(s1, this, LAMBDA t : TrackTell(t, this, made.v, N("addtrack"))), made.v)
HTMLTrackElement_get_track(s, this) == TrackOf(s, this)
HTMLTrackElement_get_readyState(s, this) == LET track == TrackOf(s, this) IN Ok(track.s, IntV(O(track.s, Val(track)).slots.state))
\* The list of a SourceBuffer has no element and stays empty.
TrackListed(s, this) == LET media == O(s, this).slots.media IN IF media = Null THEN <<>> ELSE TracksOf(s, media)
TextTrackList_count(s, this) == Len(TrackListed(s, this))
TextTrackList_at(s, this, i) ==
  LET media == O(s, this).slots.media
      own == TrackElements(s, media)
  IN IF i < Len(own) THEN TrackOf(s, own[i + 1]) ELSE Ok(s, TracksOf(s, media)[i + 1])
TextTrackList_get_length(s, this) == Ok(s, IntV(TextTrackList_count(s, this)))
TextTrackList_getTrackById(s, this, a) ==
  LET found == SelectSeq(TrackListed(s, this), LAMBDA track : Val(TextTrack_get_id(s, track)) = a[1])
  IN Ok(s, IF found = <<>> THEN Null ELSE found[1])
TextTrack_get_kind(s, this) == Ok(s, Str(TrackKind(s, this)))
TextTrack_get_label(s, this) == LET slots == O(s, this).slots IN Ok(s, Str(IF slots.element = Null THEN slots.label ELSE WebAttrOr(s, slots.element, N("label"), <<>>)))
TextTrack_get_language(s, this) == LET slots == O(s, this).slots IN Ok(s, Str(IF slots.element = Null THEN slots.language ELSE WebAttrOr(s, slots.element, N("srclang"), <<>>)))
TextTrack_get_id(s, this) == LET slots == O(s, this).slots IN Ok(s, Str(IF slots.element = Null THEN slots.id ELSE WebAttrOr(s, slots.element, N("id"), <<>>)))
TextTrack_get_inBandMetadataTrackDispatchType(s, this) == Ok(s, EmptyStr)
TextTrack_get_mode(s, this) == LET mode == O(s, this).slots.mode IN Ok(s, Str(CASE mode = "disabled" -> N("disabled") [] mode = "hidden" -> N("hidden") [] OTHER -> N("showing")))
TextTrack_set_mode(s, this, v) == Ok(TrackSetMode(s, this, CASE v.value = N("disabled") -> "disabled" [] v.value = N("hidden") -> "hidden" [] OTHER -> "showing"), Undefined)
TextTrack_get_cues(s, this) == IF O(s, this).slots.mode = "disabled" THEN Ok(s, Null) ELSE WebSame(s, this, "cueList", "TextTrackCueList", [track |-> this, isActive |-> FALSE])
TextTrack_get_activeCues(s, this) == IF O(s, this).slots.mode = "disabled" THEN Ok(s, Null) ELSE WebSame(s, this, "activeList", "TextTrackCueList", [track |-> this, isActive |-> TRUE])
TextTrack_addCue(s, this, a) == Ok(CueAdd(IF O(s, a[1]).slots.track = Null THEN s ELSE CueDrop(s, a[1]), this, a[1]), Undefined)
TextTrack_removeCue(s, this, a) == IF O(s, a[1]).slots.track # this THEN WebThrow(s, "NotFoundError") ELSE Ok(CueDrop(s, a[1]), Undefined)
CueListed(s, this) ==
  LET slots == O(s, this).slots IN SelectSeq(O(s, slots.track).slots.cues, LAMBDA cue : IF slots.isActive THEN O(s, cue).slots.isActive ELSE ~NumLess(O(s, cue).slots.end, PosZero))
TextTrackCueList_count(s, this) == Len(CueListed(s, this))
TextTrackCueList_at(s, this, i) == Ok(s, CueListed(s, this)[i + 1])
TextTrackCueList_get_length(s, this) == Ok(s, IntV(TextTrackCueList_count(s, this)))
TextTrackCueList_getCueById(s, this, a) ==
  LET found == SelectSeq(CueListed(s, this), LAMBDA cue : O(s, cue).slots.id = a[1]) IN Ok(s, IF found = <<>> \/ a[1] = EmptyStr THEN Null ELSE found[1])
WebSlots_TextTrackCue == {"id", "pauseOnExit"}
TextTrackCue_get_track(s, this) == Ok(s, O(s, this).slots.track)
TextTrackCue_get_startTime(s, this) == Ok(s, Num(O(s, this).slots.start))
TextTrackCue_get_endTime(s, this) == Ok(s, Num(O(s, this).slots.end))
TextTrackCue_set_startTime(s, this, v) == Ok(CueMoved(SetSlots(s, this, [start |-> v.value]), this), Undefined)
CueCanEnd(time) == time.k # "nan" /\ time # NumNeg(PosInf)
TextTrackCue_set_endTime(s, this, v) == IF ~CueCanEnd(v.value) THEN ThrowTypeError(s) ELSE Ok(CueMoved(SetSlots(s, this, [end |-> v.value]), this), Undefined)
