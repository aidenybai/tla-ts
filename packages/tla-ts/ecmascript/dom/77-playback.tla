\* What a page tells of its playback and asks about it. This host shows no media controls and no artwork, records nothing and has no
\* key systems. It plays what canPlayType allows.
\* Media Session.
Navigator_get_mediaSession(s, this) == WebSame(s, this, "mediaSession", "MediaSession", [realm |-> WebHomeOf(s, this), metadata |-> Null, playbackState |-> SV("none")])
WebSlots_MediaSession == {"metadata", "playbackState"}
MediaSession_setActionHandler(s, this, a) == Ok(s, Undefined)
MediaSession_setPositionState(s, this, a) ==
  LET state == a[1]
      position == IF "position" \in DOMAIN state THEN state["position"].value ELSE PosZero
      isBad == IF "duration" \notin DOMAIN state THEN TRUE
               ELSE LET duration == state["duration"].value IN
                    NumIsNaN(duration) \/ NumLess(duration, PosZero) \/ NumLess(position, PosZero) \/ NumLess(duration, position)
                    \/ (IF "playbackRate" \in DOMAIN state THEN NumIsZero(state["playbackRate"].value) ELSE FALSE)
  IN IF DOMAIN state # {} /\ isBad THEN ThrowTypeError(s) ELSE Ok(s, Undefined)
PlayCapture(s, this) == IF WebPageAt(s, WebHomeOf(s, this)).isClosed THEN DeviceRefused(s, "InvalidStateError") ELSE DeviceAnswer(s, Undefined)
MediaSession_setMicrophoneActive(s, this, a) == PlayCapture(s, this)
MediaSession_setCameraActive(s, this, a) == PlayCapture(s, this)
MediaSession_setScreenshareActive(s, this, a) == PlayCapture(s, this)

\* The convert artwork algorithm, whose result is the images with their URLs parsed, or Absent.
PlayArtwork(s, images) ==
  LET base == WebBaseUrl(s, WebPage(s).document)
      urls == [i \in DOMAIN images |-> WebParseUrl(images[i]["src"].value, base)] \o <<>>
  IN IF \E i \in DOMAIN urls : ~urls[i].ok THEN Absent ELSE [i \in DOMAIN images |-> ("src" :> Str(WebWriteUrl(urls[i].url))) @@ images[i]] \o <<>>
PlayImages(s, images) ==
  LET Step(got, image) ==
        LET made == WebOfDictionary(got.s, "MediaImage", image) IN [s |-> SetIntegrityLevel(made.s, made.v, "frozen").s, list |-> Append(got.list, made.v)]
      made == WebFold(Step, [s |-> s, list |-> <<>>], images)
  IN WebFrozenArray(made.s, made.list)
MediaMetadata_new(s, this, a) ==
  LET init == a[1]
      artwork == PlayArtwork(s, init["artwork"])
      Step(got, one) ==
        LET pictures == PlayArtwork(got.s, one["artwork"])
            shown == PlayImages(got.s, pictures)
            made == WebAlloc(shown.s, "ChapterInformation", [title |-> one["title"], startTime |-> one["startTime"], artwork |-> Val(shown)])
        IN IF got.list = Absent THEN got ELSE IF NumLess(one["startTime"].value, PosZero) \/ pictures = Absent THEN [s |-> got.s, list |-> Absent] ELSE [s |-> made.s, list |-> Append(got.list, made.v)]
      chapters == WebFold(Step, [s |-> s, list |-> <<>>], init["chapterInfo"])
      list == WebFrozenArray(chapters.s, chapters.list)
  IN IF artwork = Absent \/ chapters.list = Absent THEN ThrowTypeError(s)
     ELSE Ok(SetSlots(list.s, this, [title |-> init["title"], artist |-> init["artist"], album |-> init["album"], images |-> artwork, shown |-> Null, chapterInfo |-> Val(list)]), this)
WebSlots_MediaMetadata == {"title", "artist", "album", "chapterInfo"}
MediaMetadata_get_artwork(s, this) ==
  LET slots == Slots(s, this)
      made == PlayImages(s, slots.images)
  IN IF slots.shown # Null THEN Ok(s, slots.shown) ELSE Ok(SetSlots(made.s, this, [shown |-> Val(made)]), Val(made))
MediaMetadata_set_artwork(s, this, v) ==
  LET Step(got, one) ==
        LET image == WebConvert(got.s, one, [k |-> "dictionary", name |-> "MediaImage"]) IN
        IF IsAbrupt(got) THEN got ELSE IF IsAbrupt(image) THEN image ELSE Ok(image.s, Append(Val(got), Val(image)))
      images == WebFold(Step, Ok(s, <<>>), v)
      artwork == PlayArtwork(images.s, Val(images))
  IN IF IsAbrupt(images) THEN images ELSE IF artwork = Absent THEN ThrowTypeError(images.s) ELSE Ok(SetSlots(images.s, this, [images |-> artwork, shown |-> Null]), Undefined)
WebSlots_ChapterInformation == {"title", "startTime", "artwork"}

\* Media Capabilities.
Navigator_get_mediaCapabilities(s, this) == WebSame(s, this, "mediaCapabilities", "MediaCapabilities", <<>>)
WorkerNavigator_get_mediaCapabilities(s, this) == Navigator_get_mediaCapabilities(s, this)
\* The codecs that name a sound, each with a * at its end for any codec that starts so.
PlaySounds == {N("opus"), N("vorbis"), N("flac"), N("mp3"), N("mp4a*"), N("ac-3"), N("ec-3"), N("alac"), N("pcm"), N("1")}
PlayPictures == {N("vp8"), N("vp9"), N("vp08*"), N("vp09*"), N("av1"), N("av01*"), N("h264"), N("avc1*"), N("avc3*"), N("hvc1*"), N("hev1*"), N("mp4v*"), N("theora")}
PlayIsOf(codec, names) == \E name \in names : IF name[Len(name)] = 42 THEN FetchStarts(WebLower(codec), SubSeq(name, 1, Len(name) - 1)) ELSE WebLower(codec) = name
\* The types of files that hold one track whose codec the type alone tells, and of those that may hold several.
PlaySingle == {N("audio/mpeg"), N("audio/mp3"), N("audio/x-mp3"), N("audio/flac"), N("audio/aac")}
PlaySeveral ==
  {N("video/webm"), N("audio/webm"), N("video/mp4"), N("audio/mp4"), N("video/x-m4v"), N("audio/x-m4a"), N("audio/ogg"), N("video/ogg"), N("application/ogg"), N("application/mp4"), N("video/quicktime"),
   N("video/x-matroska"), N("audio/x-matroska"), N("video/matroska"), N("audio/matroska"), N("video/mp2t"), N("audio/wav"), N("audio/x-wav")}
\* The check MIME type validity algorithm. The one codec is of the kind that the member asks about.
PlayIsType(text, media) ==
  LET mime == MimeParse(text)
      essence == MimeEssence(mime)
      codecs == MimeParameter(mime, N("codecs"))
      codec == WebStripSpaces(codecs)
  IN IF ~MimeIsValid(text) THEN FALSE ELSE IF ~FetchStarts(essence, media \o <<47>>) /\ ~FetchStarts(essence, N("application/")) THEN FALSE
     ELSE IF essence \in PlaySingle THEN mime.parameters = <<>>
     ELSE IF essence \notin PlaySeveral THEN TRUE
     ELSE IF codecs = Absent \/ Len(mime.parameters) # 1 THEN FALSE ELSE codec # <<>> /\ WebHasNone(codec, {44}) /\ ~PlayIsOf(codec, IF media = N("audio") THEN PlayPictures ELSE PlaySounds)
\* Whether no member is there that its type of decoding or encoding has no use for.
PlayIsApplied(config, isDecoding, isFile) ==
  LET Lacks(name, keys) == IF name \in DOMAIN config THEN keys \cap DOMAIN config[name] = {} ELSE TRUE IN
  Lacks("video", (IF isFile THEN {} ELSE {"hdrMetadataType", "colorGamut", "transferFunction"}) \cup (IF isDecoding THEN {"scalabilityMode"} ELSE {"spatialScalability"} \cup (IF config["type"] = SV("webrtc") THEN {} ELSE {"scalabilityMode"})))
PlayIsValid(config, isDecoding) ==
  LET rate == config["video"]["framerate"].value
      isFile == isDecoding /\ config["type"] # SV("webrtc")
      system == config["keySystemConfiguration"]
  IN /\ {"audio", "video"} \cap DOMAIN config # {} /\ PlayIsApplied(config, isDecoding, isFile)
     /\ (IF "audio" \in DOMAIN config THEN PlayIsType(config["audio"]["contentType"].value, N("audio")) ELSE TRUE)
     /\ (IF "video" \in DOMAIN config THEN NumLess(PosZero, rate) /\ NumIsFinite(rate) /\ PlayIsType(config["video"]["contentType"].value, N("video")) ELSE TRUE)
     /\ (IF "keySystemConfiguration" \in DOMAIN config THEN isFile /\ ({"audio", "video"} \cap DOMAIN system) \subseteq DOMAIN config ELSE TRUE)
\* The colors that a VP9 or AV1 codec string tells, as <<gamut, transfer>>, each Absent where it's another. BT.709 is the default.
PlayColors(codec) ==
  LET parts == WebSplitOn(codec, 46)
      isKnown == parts[1] \in {N("vp08"), N("vp09"), N("av01")}
      at == IF parts[1] = N("av01") THEN 7 ELSE 6
      Part(i) == IF i <= Len(parts) THEN WebDigitsOf(parts[i]) ELSE 1
      primaries == Part(at)
      transfer == Part(at + 1)
  IN IF ~isKnown THEN Absent
     ELSE <<CASE primaries \in {1, 6} -> N("srgb") [] primaries \in {11, 12} -> N("p3") [] primaries = 9 -> N("rec2020") [] OTHER -> Absent,
            CASE transfer \in {1, 6, 13, 14, 15} -> N("srgb") [] transfer = 16 -> N("pq") [] transfer = 18 -> N("hlg") [] OTHER -> Absent>>
PlayShows(track, colors) ==
  LET Fits(key, i) == IF key \in DOMAIN track THEN track[key].value = colors[i] ELSE TRUE IN
  ReelCanPlay(track["contentType"].value) # <<>> /\ (IF colors = Absent THEN TRUE ELSE Fits("colorGamut", 1) /\ Fits("transferFunction", 2))
PlayCan(config) ==
  LET Codec(track) == MimeParameter(MimeParse(track["contentType"].value), N("codecs")) IN
  /\ config["type"] = SV("file") /\ "keySystemConfiguration" \notin DOMAIN config
  /\ (IF "video" \in DOMAIN config THEN PlayShows(config["video"], IF Codec(config["video"]) = Absent THEN Absent ELSE PlayColors(WebStripSpaces(Codec(config["video"])))) ELSE TRUE)
  /\ (IF "audio" \in DOMAIN config THEN ReelCanPlay(config["audio"]["contentType"].value) # <<>> ELSE TRUE)
PlayAnswer(s, name, config, isAble, more) ==
  LET info == WebOfDictionary(s, name, [key \in {"supported", "smooth", "powerEfficient"} |-> Bool(isAble)] @@ [configuration |-> config] @@ more) IN DeviceAnswer(info.s, info.v)
MediaCapabilities_decodingInfo(s, this, a) ==
  CASE ~PlayIsValid(a[1], TRUE) -> DeviceBad(s)
    [] "keySystemConfiguration" \in DOMAIN a[1] /\ WebPage(s).worker # Absent -> DeviceRefused(s, "InvalidStateError")
    [] "keySystemConfiguration" \in DOMAIN a[1] /\ ~WebIsSecure(s) -> DeviceRefused(s, "SecurityError")
    [] OTHER -> PlayAnswer(s, "MediaCapabilitiesDecodingInfo", a[1], PlayCan(a[1]), [keySystemAccess |-> Null])
MediaCapabilities_encodingInfo(s, this, a) ==
  LET CanWrite(name) == IF name \in DOMAIN a[1] THEN MuxEncodes(a[1][name]["contentType"].value) ELSE TRUE IN
  IF PlayIsValid(a[1], FALSE) THEN PlayAnswer(s, "MediaCapabilitiesEncodingInfo", a[1], a[1]["type"] = SV("record") /\ CanWrite("audio") /\ CanWrite("video"), <<>>) ELSE DeviceBad(s)

\* Media Playback Quality. Nothing decodes frames, so a video shows and drops none.
HTMLVideoElement_getVideoPlaybackQuality(s, this, a) ==
  LET made == WebAlloc(s, "VideoPlaybackQuality", [creationTime |-> Num(WebNowNumber(s)), droppedVideoFrames |-> IntV(0), totalVideoFrames |-> IntV(0), corruptedVideoFrames |-> IntV(0)]) IN Ok(made.s, made.v)
WebSlots_VideoPlaybackQuality == {"creationTime", "droppedVideoFrames", "totalVideoFrames", "corruptedVideoFrames"}

\* Autoplay Policy Detection.
Navigator_getAutoplayPolicy(s, this, a) == Ok(s, IF MediaIsAllowed(s) THEN SV("allowed") ELSE SV("disallowed"))

\* Audio Session. A page's field sound is the type and state of its session, the type that is applied, whether a task applies one, and the
\* session's object once a script has asked for it. Nothing else on this host plays, so no session is interrupted.
SoundOf(s, id) == WebPageAt(s, id).sound
SoundPut(s, id, fields) == SetWebPageAt(s, id, [sound |-> fields @@ SoundOf(s, id)])
SoundLater(s, id, step) == WebAddTimer(s, NumFromInt(0), [kind |-> "device", step |-> step, client |-> id]).s
Navigator_get_audioSession(s, this) ==
  LET id == WebHomeOf(s, this)
      made == WebAlloc(s, "AudioSession", DeviceTarget @@ [realm |-> id])
      kept == SoundOf(s, id).object
  IN IF kept # Null THEN Ok(s, kept) ELSE Ok(SoundPut(made.s, id, [object |-> made.v]), made.v)
AudioSession_get_state(s, this) == Ok(s, Str(SoundOf(s, WebHomeOf(s, this)).state))
AudioSession_get_type(s, this) == Ok(s, Str(SoundOf(s, WebHomeOf(s, this)).type))
AudioSession_set_type(s, this, v) ==
  LET id == WebHomeOf(s, this)
      sound == SoundOf(s, id)
      s1 == SoundPut(s, id, [type |-> v.value, isApplying |-> TRUE])
  IN Ok(IF sound.type = v.value THEN s ELSE IF sound.isApplying THEN s1 ELSE SoundLater(s1, id, "soundType"), Undefined)
SoundApply(s, id) ==
  LET sound == SoundOf(s, id)
      s1 == SoundPut(s, id, [isApplying |-> FALSE, applied |-> sound.type])
  IN IF sound.type = sound.applied THEN s1 ELSE SoundSpread(s1, id)
SoundIsHeard(s, element) == LET m == MediaOf(s, element) IN m.audio # <<>> /\ ~NumIsZero(m.volume) /\ MediaIsPlaying(s, element) /\ ~MediaIsMuted(s, element)
\* The type of a session: its own, or what its elements that are heard need.
SoundType(s, id) == LET sound == SoundOf(s, id) IN IF sound.type # N("auto") THEN sound.type ELSE IF sound.count > 0 THEN N("playback") ELSE N("ambient")
SoundIsAlone(type) == type \in {N("playback"), N("play-and-record"), N("transient-solo")}
\* Told of each element that starts or stops being heard.
SoundChanged(s, id, isHeard) ==
  LET sound == SoundOf(s, id)
      s1 == SoundPut(s, id, [count |-> IF isHeard THEN sound.count + 1 ELSE sound.count - 1])
      isDue == sound.state = (IF isHeard THEN N("inactive") ELSE N("active"))
  IN IF id = 0 THEN s ELSE IF isDue THEN SoundLater(s1, id, IF isHeard THEN "soundOn" ELSE "soundOff") ELSE s1
SoundTold(s, id, state) ==
  LET s1 == SoundSpread(SoundPut(s, id, [state |-> state]), id)
      object == SoundOf(s, id).object
  IN IF SoundOf(s, id).state = state THEN s ELSE IF object = Null THEN s1 ELSE WebFire(s1, object, N("statechange")).s
\* An active session that plays alone stops the others of its tab, but for two that both chose their type themselves.
SoundSpread(s, id) ==
  LET sound == SoundOf(s, id)
      IsRival(other) ==
        LET rival == SoundOf(s, other) IN
        other # id /\ ~WebPageAt(s, other).isClosed /\ rival.state = N("active") /\ WebTopPage(s, other) = WebTopPage(s, id) /\ SoundIsAlone(SoundType(s, other)) /\ ~(rival.type = N("auto") /\ sound.type = N("auto"))
      rivals == SelectSeq([i \in 1..Len(s.realms) |-> i] \o <<>>, IsRival)
  IN IF sound.state # N("active") \/ ~SoundIsAlone(SoundType(s, id)) THEN s ELSE WebFold(LAMBDA t, other : SoundLater(t, other, "soundOff"), s, rivals)
SoundStart == [type |-> N("auto"), applied |-> N("auto"), state |-> N("inactive"), isApplying |-> FALSE, count |-> 0, object |-> Null]
