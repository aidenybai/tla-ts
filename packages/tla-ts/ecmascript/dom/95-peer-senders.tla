\* Transceivers of peer connections with their senders and receivers (WebRTC §5). A transceiver's slots are peer, kind, direction, current (Absent before an answer), isStopping, isStopped, isAdded
\* (whether addTrack made or took it), isGuest (whether a remote description made it), index, mid, jsep, codecs, preferred, sender, receiver, fired and wasSending. A sender's are transceiver, track,
\* name (the track's id in descriptions), streams (ids), encodings, codecs, last (the parameters that getParameters gave, or Absent), source, isFixed and dtmf. A receiver's are transceiver, track, streams, target and waited (the milliseconds that its frames spent in the jitter buffer, all together).
PeerPlain(kind) == [active |-> True] @@ (IF kind = N("video") THEN [scaleResolutionDownBy |-> IntV(1)] ELSE <<>>)
PeerAdd(s, this, kind, track, streams, encodings, direction) ==
  LET isSound == kind = N("audio")
      source == CaptureSource(s, [kind |-> "peer", type |-> IF isSound THEN "audio" ELSE "video", isMuted |-> TRUE, label |-> N("remote ") \o kind])
      heard == CaptureTrack(source.s, source.v)
      name == CaptureUuid(heard.s)
      number == WebNextId(name.s)
      sender == WebAlloc(number.s, "RTCRtpSender", [track |-> track, name |-> IF track = Null THEN name.v ELSE O(s, track).slots.id, streams |-> streams, encodings |-> encodings, codecs |-> <<>>, last |-> Absent,
                                                   source |-> 100000 + number.v, dtmf |-> Null])
      receiver == WebAlloc(sender.s, "RTCRtpReceiver", [track |-> heard.v, streams |-> <<>>, target |-> Null, waited |-> PosZero])
      made == WebAlloc(receiver.s, "RTCRtpTransceiver",
                       [peer |-> this, kind |-> kind, direction |-> direction, current |-> Absent, isStopping |-> FALSE, isStopped |-> FALSE, isAdded |-> FALSE, isGuest |-> FALSE, index |-> 0, mid |-> Absent, jsep |-> Absent,
                        codecs |-> <<>>, preferred |-> <<>>, sender |-> sender.v, receiver |-> receiver.v, fired |-> Absent, wasSending |-> FALSE])
      tones == WebAlloc(made.s, "RTCDTMFSender", [sender |-> sender.v, tones |-> <<>>, duration |-> 100, gap |-> 70, isPlaying |-> FALSE])
      s1 == IF isSound THEN SetSlots(tones.s, sender.v, [dtmf |-> tones.v]) ELSE made.s
      s2 == SetSlots(SetSlots(s1, sender.v, [transceiver |-> made.v]), receiver.v, [transceiver |-> made.v])
  IN [s |-> SetSlots(s2, this, [transceivers |-> Append(Slots(s2, this).transceivers, made.v)]), v |-> made.v]
PeerHush(s, one, isTold) ==
  LET own == Slots(s, one)
      track == Slots(s, own.receiver).track
      s1 == SetSlots(s, one, [direction |-> N("inactive"), isStopping |-> TRUE])
  IN IF isTold THEN CaptureEnded(s1, track) ELSE IF O(s, track).slots.isLive THEN CaptureStopped(s1, track) ELSE s1
PeerHaltBy(s, one, isTold) ==
  LET own == Slots(s, one)
      hushed == IF own.isStopping THEN s ELSE PeerHush(s, one, isTold)
  IN SetSlots(SetSlots(hushed, one, [isStopped |-> TRUE, current |-> Absent]), own.receiver, [streams |-> <<>>])
PeerHalt(s, one) == PeerHaltBy(s, one, TRUE)
PeerLive(s, this) == SelectSeq(Slots(s, this).transceivers, LAMBDA one : ~Slots(s, one).isStopped)
RTCPeerConnection_getSenders(s, this, a) == LET live == PeerLive(s, this) IN CreateArrayFromList(s, [i \in DOMAIN live |-> Slots(s, live[i]).sender])
RTCPeerConnection_getReceivers(s, this, a) == LET live == PeerLive(s, this) IN CreateArrayFromList(s, [i \in DOMAIN live |-> Slots(s, live[i]).receiver])
RTCPeerConnection_getTransceivers(s, this, a) == CreateArrayFromList(s, Slots(s, this).transceivers)
PeerIds(s, streams) ==
  LET ids == [i \in DOMAIN streams |-> O(s, streams[i]).slots.id]
      fresh == SelectSeq([i \in DOMAIN ids |-> i], LAMBDA i : \A k \in 1..(i - 1) : ids[k] # ids[i])
  IN [i \in DOMAIN fresh |-> ids[fresh[i]]]
RTCPeerConnection_addTrack(s, this, a) ==
  LET track == a[1]
      kind == IF O(s, track).slots.kind = "audio" THEN N("audio") ELSE N("video")
      ids == PeerIds(s, a[2])
      live == PeerLive(s, this)
      Is(one) == LET own == Slots(s, one) IN Slots(s, own.sender).track = Null /\ own.kind = kind /\ ~own.isStopping /\ ~own.wasSending
      free == SelectSeq(live, Is)
      way == Slots(s, free[1]).direction
      reused == SetSlots(SetSlots(s, Slots(s, free[1]).sender, [track |-> track, name |-> O(s, track).slots.id, streams |-> ids]), free[1], [isAdded |-> TRUE, direction |-> SdpWay(TRUE, SdpReceives(way))])
      made == PeerAdd(s, this, kind, track, ids, <<PeerPlain(kind)>>, N("sendrecv"))
      got == IF free # <<>> THEN [s |-> reused, v |-> free[1]] ELSE [s |-> SetSlots(made.s, made.v, [isAdded |-> TRUE]), v |-> made.v]
  IN IF Slots(s, this).isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF \E i \in DOMAIN live : Slots(s, Slots(s, live[i]).sender).track = track THEN WebThrow(s, "InvalidAccessError")
     ELSE Ok(PeerUpdate(got.s, this), Slots(got.s, got.v).sender)
RTCPeerConnection_removeTrack(s, this, a) ==
  LET sender == Slots(s, a[1])
      own == Slots(s, sender.transceiver)
      s1 == SetSlots(SetSlots(s, a[1], [track |-> Null]), sender.transceiver, [direction |-> SdpWay(FALSE, SdpReceives(own.direction))])
  IN IF Slots(s, this).isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF own.peer # this THEN WebThrow(s, "InvalidAccessError")
     ELSE Ok(IF own.isStopping \/ sender.track = Null \/ sender.transceiver \notin Range(PeerLive(s, this)) THEN s ELSE PeerUpdate(s1, this), Undefined)

\* Encodings and codecs.
\* The one-byte header extensions that carry an id hold up to 16 octets (RFC 8285 §4.2).
PeerRidFits(rid) == rid # <<>> /\ Len(rid) <= 16 /\ \A i \in DOMAIN rid : rid[i] \in (48..57) \cup (65..90) \cup (97..122)
PeerWithout(encoding, names) == [name \in DOMAIN encoding \ names |-> encoding[name]]
PeerHasAny(encodings, name) == \E i \in DOMAIN encodings : name \in DOMAIN encodings[i]
PeerBelow(encodings, name, least) == \E i \in DOMAIN encodings : name \in DOMAIN encodings[i] /\ (IF name \in DOMAIN encodings[i] THEN NumLess(encodings[i][name].value, least) ELSE FALSE)
PeerCodecOf(kind, codec) ==
  [mimeType |-> Str(kind \o <<47>> \o codec.name), clockRate |-> IntV(codec.rate)] @@ (IF kind = N("audio") THEN [channels |-> IntV(codec.channels)] ELSE <<>>) @@ (IF codec.format = <<>> THEN <<>> ELSE [sdpFmtpLine |-> Str(codec.format)])
PeerCapable(kind) ==
  LET own == SdpOwnCodecs(kind)
      main == SelectSeq(own, LAMBDA codec : ~SdpIsRetransmission(codec))
      again == SelectSeq(own, SdpIsRetransmission)
  IN main \o (IF again = <<>> THEN <<>> ELSE <<[again[1] EXCEPT !.format = <<>>]>>)
\* Whether a codec dictionary names a codec (§5.4.2), with all of its format or only with what both sides must agree on.
PeerNames(given, kind, codec, isLoose) ==
  LET full == PeerCodecOf(kind, codec)
      format == IF "sdpFmtpLine" \in DOMAIN given THEN given["sdpFmtpLine"].value ELSE <<>>
      Parts(line) == LET pairs == WebSplitOn(line, 59) IN {WebLower(WebStrip(pairs[i])) : i \in DOMAIN pairs}
      channels == IF "channels" \in DOMAIN given THEN given["channels"] ELSE IF kind = N("audio") THEN IntV(1) ELSE Absent
  IN WebLower(given["mimeType"].value) = WebLower(full["mimeType"].value) /\ NumEqual(given["clockRate"].value, full["clockRate"].value) /\ (IF kind = N("audio") THEN NumEqual(channels.value, full["channels"].value) ELSE channels = Absent)
     /\ (IF isLoose THEN SdpIsSame([codec EXCEPT !.format = format], codec) ELSE Parts(format) = Parts(codec.format))
PeerNamed(given, kind, list, isLoose) == SelectSeq(list, LAMBDA codec : PeerNames(given, kind, codec, isLoose))
PeerCapabilities(s, a) ==
  LET kind == a[1].value
      codecs == PeerCapable(kind)
      extensions == SdpOwnExtensions(kind)
  IN IF kind \notin {N("audio"), N("video")} THEN Ok(s, Null)
     ELSE CaptureGive(s, "RTCRtpCapabilities", [codecs |-> [i \in DOMAIN codecs |-> PeerCodecOf(kind, codecs[i])], headerExtensions |-> [i \in DOMAIN extensions |-> [uri |-> Str(extensions[i][2])]]])
RTCRtpSender_getCapabilities(s, this, a) == PeerCapabilities(s, a)
RTCRtpReceiver_getCapabilities(s, this, a) == PeerCapabilities(s, a)
RTCPeerConnection_addTransceiver(s, this, a) ==
  LET isName == IsString(a[1])
      kind == IF isName THEN a[1].value ELSE IF O(s, a[1]).slots.kind = "audio" THEN N("audio") ELSE N("video")
      isVideo == kind = N("video")
      init == a[2]
      given == init["sendEncodings"]
      rids == SelectSeq(given, LAMBDA encoding : "rid" \in DOMAIN encoding)
      names == [i \in DOMAIN rids |-> rids[i]["rid"].value]
      isOdd == (\E i \in DOMAIN names : ~PeerRidFits(names[i])) \/ (names # <<>> /\ Len(names) # Len(given)) \/ Cardinality(Range(names)) # Len(names) \/ (names = <<>> /\ Len(given) > 1)
      isStrange == \E i \in DOMAIN given : "codec" \in DOMAIN given[i] /\ (IF "codec" \in DOMAIN given[i] THEN PeerNamed(given[i]["codec"], kind, SelectSeq(PeerCapable(kind), PeerIsMain), FALSE) = <<>> ELSE FALSE)
      plain == IF isVideo THEN given ELSE [i \in DOMAIN given |-> PeerWithout(given[i], {"scaleResolutionDownBy", "maxFramerate"})]
      isBad == PeerBelow(plain, "scaleResolutionDownBy", OneNum) \/ PeerBelow(plain, "maxFramerate", PosZero)
      isScaled == PeerHasAny(plain, "scaleResolutionDownBy")
      cut == SubSeq(plain, 1, IntegerMin(Len(plain), IF isVideo THEN 3 ELSE 1))
      sized == IF ~isVideo THEN cut ELSE [i \in DOMAIN cut |-> cut[i] @@ [scaleResolutionDownBy |-> IF isScaled THEN IntV(1) ELSE IntV(2 ^ (Len(cut) - i))]]
      encodings == IF sized = <<>> THEN <<PeerPlain(kind)>> ELSE IF Len(sized) = 1 THEN <<PeerWithout(sized[1], {"rid"})>> ELSE sized
      made == PeerAdd(s, this, kind, IF isName THEN Null ELSE a[1], PeerIds(s, init["streams"]), encodings, init["direction"].value)
  IN IF kind \notin {N("audio"), N("video")} THEN ThrowTypeError(s) ELSE IF Slots(s, this).isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF isOdd THEN ThrowTypeError(s)
     ELSE IF isStrange THEN WebThrow(s, "OperationError") ELSE IF isBad THEN ThrowError(s, "RangeError") ELSE Ok(PeerUpdate(made.s, this), made.v)

RTCRtpTransceiver_get_mid(s, this) == Ok(s, CandidateOr(Slots(s, this).mid))
RTCRtpTransceiver_get_sender(s, this) == Ok(s, Slots(s, this).sender)
RTCRtpTransceiver_get_receiver(s, this) == Ok(s, Slots(s, this).receiver)
RTCRtpTransceiver_get_direction(s, this) == LET own == Slots(s, this) IN Ok(s, IF own.isStopping THEN SV("stopped") ELSE Str(own.direction))
RTCRtpTransceiver_set_direction(s, this, v) ==
  LET own == Slots(s, this) IN
  IF own.isStopping \/ Slots(s, own.peer).isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF v.value = own.direction THEN Ok(s, Undefined) ELSE IF v = SV("stopped") THEN ThrowTypeError(s)
  ELSE Ok(PeerUpdate(SetSlots(s, this, [direction |-> v.value]), own.peer), Undefined)
RTCRtpTransceiver_get_currentDirection(s, this) == LET own == Slots(s, this) IN Ok(s, IF own.isStopped THEN SV("stopped") ELSE CandidateOr(own.current))
RTCRtpTransceiver_stop(s, this, a) ==
  LET own == Slots(s, this) IN
  IF Slots(s, own.peer).isClosed THEN WebThrow(s, "InvalidStateError") ELSE Ok(IF own.isStopping THEN s ELSE PeerUpdate(PeerHush(s, this, TRUE), own.peer), Undefined)
RTCRtpTransceiver_setCodecPreferences(s, this, a) ==
  LET kind == Slots(s, this).kind
      capable == PeerCapable(kind)
      found == [i \in DOMAIN a[1] |-> PeerNamed(a[1][i], kind, capable, FALSE)]
      known == [i \in DOMAIN found |-> found[i][1]]
      fresh == SelectSeq([i \in DOMAIN found |-> i], LAMBDA i : \A k \in 1..(i - 1) : known[k] # known[i])
      isOdd == (\E i \in DOMAIN found : found[i] = <<>>) \/ ~\E i \in DOMAIN found : PeerIsMain(known[i])
  IN IF a[1] = <<>> THEN Ok(SetSlots(s, this, [preferred |-> <<>>]), Undefined) ELSE IF isOdd THEN WebThrow(s, "InvalidModificationError")
     ELSE Ok(SetSlots(s, this, [preferred |-> [i \in DOMAIN fresh |-> known[fresh[i]]]]), Undefined)

\* Parameters.
\* The transport of a sender or a receiver, once a description that both sides have gives it one.
PeerWireOf(s, one) ==
  LET own == Slots(s, one)
      peer == Slots(s, own.peer)
  IN IF own.index \notin DOMAIN peer.wires \/ own.isStopped THEN Null ELSE peer.wires[own.index]
\* The header extensions of both descriptions, and whether the other side takes short RTCP.
PeerAgreed(s, one) ==
  LET own == Slots(s, one)
      peer == Slots(s, own.peer)
      local == PeerParsed(s, peer.currentLocal)
      remote == PeerParsed(s, peer.currentRemote)
      isThere == own.index \in DOMAIN local.media /\ own.index \in DOMAIN remote.media
      theirs == IF isThere THEN SdpExtensions(remote.media[own.index]) ELSE <<>>
      ours == IF isThere THEN SdpExtensions(local.media[own.index]) ELSE <<>>
      shared == SelectSeq(ours, LAMBDA extension : \E i \in DOMAIN theirs : theirs[i][2] = extension[2])
  IN [extensions |-> [i \in DOMAIN shared |-> [uri |-> Str(shared[i][2]), id |-> IntV(shared[i][1]), encrypted |-> False]],
      isShort |-> IF isThere THEN SdpHas(remote.media[own.index].lines, N("rtcp-rsize")) ELSE FALSE]
PeerCodecParameters(kind, codecs) == [i \in DOMAIN codecs |-> [payloadType |-> IntV(codecs[i].payload)] @@ PeerCodecOf(kind, codecs[i])]
RTCRtpSender_getParameters(s, this, a) ==
  LET slots == Slots(s, this)
      own == Slots(s, slots.transceiver)
      agreed == PeerAgreed(s, slots.transceiver)
      id == CaptureUuid(s)
      result == [transactionId |-> Str(id.v), encodings |-> slots.encodings, headerExtensions |-> agreed.extensions, codecs |-> PeerCodecParameters(own.kind, slots.codecs),
                 rtcp |-> [cname |-> Str(Slots(s, own.peer).cname), reducedSize |-> Bool(agreed.isShort)]]
  IN IF slots.last # Absent THEN CaptureGive(s, "RTCRtpSendParameters", slots.last)
     ELSE CaptureGive(PeerLater(SetSlots(id.s, this, [last |-> result]), own.peer, 0, [step |-> "forget", sender |-> this]), "RTCRtpSendParameters", result)
RTCRtpSender_setParameters(s, this, a) ==
  LET slots == Slots(s, this)
      own == Slots(s, slots.transceiver)
      given == a[1]
      old == slots.last
      isVideo == own.kind = N("video")
      encodings == given["encodings"]
      choosable == IF slots.codecs = <<>> THEN PeerCapable(own.kind) ELSE slots.codecs
      Rid(encoding) == IF "rid" \in DOMAIN encoding THEN encoding["rid"].value ELSE Absent
      isChanged == given["transactionId"] # old.transactionId \/ given["codecs"] # old.codecs \/ given["headerExtensions"] # old.headerExtensions \/ given["rtcp"] # old.rtcp \/ Len(encodings) # Len(slots.encodings)
      isMoved == \E i \in DOMAIN encodings : Rid(encodings[i]) # Rid(slots.encodings[i])
      isStrange == \E i \in DOMAIN encodings : "codec" \in DOMAIN encodings[i] /\ (IF "codec" \in DOMAIN encodings[i] THEN PeerNamed(encodings[i]["codec"], own.kind, SelectSeq(choosable, PeerIsMain), TRUE) = <<>> ELSE FALSE)
      plain == [i \in DOMAIN encodings |-> IF isVideo THEN encodings[i] @@ [scaleResolutionDownBy |-> IntV(1)] ELSE PeerWithout(encodings[i], {"scaleResolutionDownBy", "maxFramerate"})]
      isBad == PeerBelow(plain, "scaleResolutionDownBy", OneNum) \/ PeerBelow(plain, "maxFramerate", PosZero)
      promise == StreamNewPromise(s)
  IN IF own.isStopping \/ old = Absent THEN WebThrow(s, "InvalidStateError") ELSE IF isChanged THEN WebThrow(s, "InvalidModificationError") ELSE IF isMoved \/ isStrange THEN WebThrow(s, "InvalidModificationError")
     ELSE IF isBad THEN ThrowError(s, "RangeError") ELSE Ok(PeerLater(promise.s, own.peer, 0, [step |-> "configured", sender |-> this, encodings |-> plain, promise |-> promise.v]), promise.v)
RTCRtpSender_get_track(s, this) == Ok(s, Slots(s, this).track)
RTCRtpSender_get_transport(s, this) == Ok(s, PeerWireOf(s, Slots(s, this).transceiver))
RTCRtpSender_get_dtmf(s, this) == Ok(s, Slots(s, this).dtmf)
RTCRtpSender_setStreams(s, this, a) ==
  LET peer == Slots(s, Slots(s, this).transceiver).peer IN
  IF Slots(s, peer).isClosed THEN WebThrow(s, "InvalidStateError") ELSE Ok(PeerUpdate(SetSlots(s, this, [streams |-> PeerIds(s, a[1])]), peer), Undefined)
RTCRtpSender_replaceTrack(s, this, a) ==
  LET own == Slots(s, Slots(s, this).transceiver)
      kind == IF a[1] = Null THEN own.kind ELSE IF O(s, a[1]).slots.kind = "audio" THEN N("audio") ELSE N("video")
  IN IF kind # own.kind THEN ThrowTypeError(s) ELSE PeerChain(s, own.peer, [step |-> "replace", type |-> Absent, sender |-> this, track |-> a[1]])
\* Runs a task of a sender.
PeerSends(s, this, task) ==
  LET sender == task.sender
      slots == Slots(s, sender)
  IN CASE task.step = "replaced" -> PeerDone(PeerStream(SetSlots(s, sender, [track |-> task.track]), this), this, TRUE, Undefined)
       [] task.step = "forget" -> SetSlots(s, sender, [last |-> Absent])
       [] task.step = "configured" -> StreamResolve(SetSlots(s, sender, [last |-> Absent, encodings |-> task.encodings]), task.promise, Undefined)
       [] task.step = "tone" -> PeerTone(s, this, slots.dtmf)

RTCRtpReceiver_get_track(s, this) == Ok(s, Slots(s, this).track)
RTCRtpReceiver_get_transport(s, this) == Ok(s, PeerWireOf(s, Slots(s, this).transceiver))
RTCRtpReceiver_get_jitterBufferTarget(s, this) == Ok(s, Slots(s, this).target)
RTCRtpReceiver_set_jitterBufferTarget(s, this, v) ==
  IF v # Null /\ (IF v = Null THEN FALSE ELSE NumLess(v.value, PosZero) \/ NumLess(NumFromInt(4000), v.value)) THEN ThrowError(s, "RangeError") ELSE Ok(SetSlots(s, this, [target |-> v]), Undefined)
RTCRtpReceiver_getParameters(s, this, a) ==
  LET one == Slots(s, this).transceiver
      own == Slots(s, one)
      agreed == PeerAgreed(s, one)
      isHeard == IF own.current = Absent THEN FALSE ELSE SdpReceives(own.current)
  IN CaptureGive(s, "RTCRtpReceiveParameters", [headerExtensions |-> agreed.extensions, codecs |-> PeerCodecParameters(own.kind, IF isHeard THEN own.codecs ELSE <<>>), rtcp |-> [reducedSize |-> Bool(agreed.isShort)]])
\* The transceiver at the other end of one, or Null.
PeerFar(s, one) ==
  LET own == Slots(s, one)
      wire == PeerWireOf(s, one)
      other == IF wire = Null THEN Null ELSE PeerAcross(s, wire)
      list == SelectSeq(Slots(s, Slots(s, other).peer).transceivers, LAMBDA far : PeerWireOf(s, far) = other /\ Slots(s, far).kind = own.kind)
      named == SelectSeq(list, LAMBDA far : Slots(s, far).mid = own.mid)
  IN IF other = Null THEN Null ELSE IF named # <<>> THEN named[1] ELSE IF list = <<>> THEN Null ELSE list[1]
\* Whether a transceiver may get packets: since an answer said so, or early, since its own offer did (RFC 9429 §5.9).
PeerTakes(s, one) ==
  LET own == Slots(s, one)
      pending == Slots(s, own.peer).pendingLocal
      parsed == PeerParsed(s, pending)
      isAgreed == IF own.current = Absent THEN FALSE ELSE SdpReceives(own.current)
  IN IF isAgreed THEN TRUE ELSE IF pending = Null \/ own.index = 0 THEN FALSE ELSE IF own.index > Len(parsed.media) THEN FALSE ELSE SdpReceives(SdpDirection(parsed, parsed.media[own.index]))
\* What the receiver gets from the sender at the other end, or Null.
PeerSender(s, this) ==
  LET own == Slots(s, Slots(s, this).transceiver)
      wire == PeerWireOf(s, Slots(s, this).transceiver)
      far == PeerFar(s, Slots(s, this).transceiver)
      their == Slots(s, far)
      isSent == IF their.current = Absent THEN FALSE ELSE SdpSends(their.current)
  IN IF far = Null THEN Null ELSE IF ~PeerTakes(s, Slots(s, this).transceiver) THEN Null ELSE IF Slots(s, wire).state # N("connected") THEN Null
     ELSE IF ~isSent \/ their.isStopping THEN Null ELSE IF Slots(s, their.sender).track = Null THEN Null ELSE their.sender
\* The encodings of a sender that a section gets: that of the layer whose rid is the section's mid, as where each layer has a section of its own, or all.
PeerLayers(s, sender, mid) ==
  LET encodings == Slots(s, sender).encodings
      named == SelectSeq([i \in DOMAIN encodings |-> i], LAMBDA i : IF "rid" \in DOMAIN encodings[i] THEN encodings[i]["rid"].value = mid ELSE FALSE)
  IN IF named = <<>> THEN [i \in DOMAIN encodings |-> i] ELSE named
PeerIsSent(s, sender, mid) == LET encodings == Slots(s, sender).encodings IN \E i \in Range(PeerLayers(s, sender, mid)) : encodings[i]["active"] = True
\* The SSRC of one of a sender's encodings.
PeerSsrc(s, sender, i) == Slots(s, sender).source + 1000000 * (i - 1)
RTCRtpReceiver_getSynchronizationSources(s, this, a) ==
  LET sender == PeerSender(s, this)
      own == Slots(s, Slots(s, this).transceiver)
      now == WebClockNumber(s)
      rate == IF own.kind = N("audio") THEN 48 ELSE 90
      made == WebOfDictionary(s, "RTCRtpSynchronizationSource", [timestamp |-> Num(NumAdd(WebOriginNumber(s), now)), source |-> IntV(PeerSsrc(s, sender, PeerLayers(s, sender, own.mid)[1])), rtpTimestamp |-> Num(MathFloor(NumMul(now, NumFromInt(rate))))] @@ (IF rate = 48 THEN [audioLevel |-> IntV(0)] ELSE <<>>))
  IN IF sender = Null THEN CreateArrayFromList(s, <<>>) ELSE CreateArrayFromList(made.s, <<made.v>>)
RTCRtpReceiver_getContributingSources(s, this, a) == CreateArrayFromList(s, <<>>)
RTCTrackEvent_get_streams(s, this) ==
  LET slots == Slots(s, this) IN WebFrozen(s, this, "frozenStreams", IF "streams" \in DOMAIN slots.init THEN slots.init["streams"] ELSE <<>>)

\* The size of the frames that a sender makes of an image: its largest active encoding, within the frame size of an H.264 level (Table A-1 of H.264).
PeerLevels == <<<<10, 99>>, <<20, 396>>, <<21, 792>>, <<30, 1620>>, <<31, 3600>>, <<32, 5120>>, <<41, 8192>>, <<42, 8704>>, <<50, 22080>>, <<52, 36864>>, <<62, 139264>>>>
PeerSized(s, sender, mid, image) ==
  LET slots == Slots(s, sender)
      layers == PeerLayers(s, sender, mid)
      active == SelectSeq([i \in DOMAIN layers |-> slots.encodings[layers[i]]], LAMBDA encoding : encoding["active"] = True)
      least == WebFold(LAMBDA best, encoding : MathMin2(best, encoding["scaleResolutionDownBy"].value), active[1]["scaleResolutionDownBy"].value, active)
      Down(side) == IntegerMax(1, NumToInt(MathFloor(NumDivide(NumFromInt(side), least))))
      main == SelectSeq(slots.codecs, PeerIsMain)
      isLevelled == IF main = <<>> THEN FALSE ELSE WebLower(main[1].name) = N("h264")
      profile == SdpParameterOr(main[1], N("profile-level-id"), N("42000a"))
      level == SelectSeq(PeerLevels, LAMBDA one : WebHexValue(WebFrom(profile, 5), 1, 0) <= one[1])
      Blocks(part) == ((Down(image.width) \div part + 15) \div 16) * ((Down(image.height) \div part + 15) \div 16)
      part == IF ~isLevelled \/ level = <<>> THEN 1 ELSE CHOOSE n \in 1..64 : Blocks(n) <= level[1][2] /\ \A k \in 1..(n - 1) : Blocks(k) > level[1][2]
  IN <<IntegerMax(1, Down(image.width) \div part), IntegerMax(1, Down(image.height) \div part)>>
\* The frames of a sender's track, which come to the receiver's track while the transports are connected.
PeerHearing(s, this) == SelectSeq(Slots(s, this).transceivers, LAMBDA one : ~Slots(s, one).isStopping /\ PeerTakes(s, one))
PeerStream(s, this) ==
  LET slots == Slots(s, this) IN
  IF slots.isFlowing \/ slots.connection # N("connected") \/ PeerHearing(s, this) = <<>> THEN s ELSE PeerLater(SetSlots(s, this, [isFlowing |-> TRUE]), this, 1, [step |-> "flow"])
PeerFlow(s, this) ==
  LET slots == Slots(s, this)
      Bring(t, one) ==
        LET own == Slots(t, one)
            receiver == own.receiver
            track == Slots(t, receiver).track
            source == O(t, track).slots.source
            sender == PeerSender(t, receiver)
            sent == O(t, Slots(t, sender).track).slots
            from == O(t, sent.source).slots
            isMoving == IF sender = Null THEN FALSE ELSE sent.isLive /\ PeerIsSent(t, sender, own.mid)
            image == from.image
            target == Slots(t, receiver).target
            waited == IF target = Null THEN t ELSE SetSlots(t, receiver, [waited |-> NumAdd(Slots(t, receiver).waited, target.value)])
            counted == SetSlots(waited, source, [count |-> O(t, source).slots.count + 1])
            shown == SetSlots(counted, source, [image |-> image, modes |-> <<PeerSized(t, sender, own.mid, image) \o <<NumFromInt(30)>>>>])
            brought == IF own.kind = N("audio") THEN counted ELSE IF image = Absent THEN t ELSE IF ~sent.isEnabled THEN counted ELSE FeedPlain(CaptureFitted(shown, source), source)
            isEarly == IF own.current = Absent THEN TRUE ELSE ~SdpReceives(own.current)
        IN IF ~isMoving THEN t ELSE IF isEarly THEN brought ELSE CaptureMute(SetSlots(brought, source, [isMuted |-> FALSE]), track, FALSE)
      s1 == SetSlots(s, this, [isFlowing |-> FALSE])
      s2 == WebFold(Bring, s1, PeerHearing(s, this))
      isOn == ~Slots(s2, this).isClosed /\ Slots(s2, this).connection = N("connected") /\ PeerHearing(s2, this) # <<>>
  IN IF isOn THEN PeerLater(SetSlots(s2, this, [isFlowing |-> TRUE]), this, 100, [step |-> "flow"]) ELSE s2

\* Tones (§7).
PeerCanTone(s, this) ==
  LET sender == Slots(s, Slots(s, this).sender)
      own == Slots(s, sender.transceiver)
      isSending == IF own.current = Absent THEN FALSE ELSE SdpSends(own.current)
  IN Slots(s, own.peer).connection = N("connected") /\ ~own.isStopping /\ isSending /\ sender.encodings[1]["active"] = True /\ \E i \in DOMAIN sender.codecs : WebLower(sender.codecs[i].name) = N("telephone-event")
RTCDTMFSender_get_canInsertDTMF(s, this) == Ok(s, Bool(PeerCanTone(s, this)))
RTCDTMFSender_get_toneBuffer(s, this) == Ok(s, Str(Slots(s, this).tones))
RTCDTMFSender_insertDTMF(s, this, a) ==
  LET slots == Slots(s, this)
      tones == WebUpper(a[1].value)
      Within(v, least, most) == NumToInt(MathMin2(MathMax2(v.value, NumFromInt(least)), NumFromInt(most)))
      s1 == SetSlots(s, this, [tones |-> tones, duration |-> Within(a[2], 40, 6000), gap |-> Within(a[3], 30, 6000)])
      peer == Slots(s, Slots(s, slots.sender).transceiver).peer
  IN IF ~PeerCanTone(s, this) THEN WebThrow(s, "InvalidStateError") ELSE IF \E i \in DOMAIN tones : tones[i] \notin (48..57) \cup (65..68) \cup {35, 42, 44} THEN WebThrow(s, "InvalidCharacterError")
     ELSE Ok(IF tones = <<>> \/ slots.isPlaying THEN s1 ELSE PeerLater(SetSlots(s1, this, [isPlaying |-> TRUE]), peer, 0, [step |-> "tone", sender |-> slots.sender]), Undefined)
PeerTone(s, peer, this) ==
  LET slots == Slots(s, this)
      tone == IF slots.tones = <<>> THEN <<>> ELSE <<slots.tones[1]>>
      delay == IF tone = <<44>> THEN 2000 ELSE slots.duration + slots.gap
      still == SetSlots(s, this, [isPlaying |-> FALSE])
      next == PeerLater(SetSlots(s, this, [tones |-> Tail(slots.tones)]), peer, delay, [step |-> "tone", sender |-> slots.sender])
      Tell(t) == WebFireWith(t, this, "RTCDTMFToneChangeEvent", N("tonechange"), [tone |-> Str(tone)]).s
  IN IF ~PeerCanTone(s, this) THEN still ELSE IF slots.tones = <<>> THEN Tell(still) ELSE Tell(next)
\* Whether a media element plays what came from another connection.
PeerIsSource(s, m) ==
  LET tracks == IF ~m.isStream THEN <<>> ELSE CaptureLive(s, m.provider, "video") IN IF tracks = <<>> THEN FALSE ELSE O(s, O(s, tracks[1]).slots.source).slots.kind = "peer"
