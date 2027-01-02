\* Statistics (WebRTC §8 and Identifiers for WebRTC's Statistics API). One is [id, owner, list], with the transceiver that it is of, or Null, and its members, each <<name, value>>. A frame counts as one
\* packet of a hundred bytes, as there are no codecs here, and the way between two connections takes a millisecond.
StatNumber(count) == Num(NumFromInt(count))
StatLabel(prefix, count) == prefix \o IntUnits(count)
PeerStatsOf(s, this) ==
  LET slots == Slots(s, this)
      now == Num(NumAdd(WebOriginNumber(s), WebClockNumber(s)))
      One(id, type, owner, list) == [id |-> id, owner |-> owner, list |-> <<<<SV("id"), Str(id)>>, <<SV("timestamp"), now>>, <<SV("type"), Str(type)>>>> \o list]
      wires == PeerWires(s, this)
      At(wire) == CHOOSE i \in DOMAIN wires : wires[i] = wire
      wireId(i) == StatLabel(N("T"), i)
      \* The frames that a track's source made so far.
      Count(receiver) == O(s, O(s, Slots(s, receiver).track).slots.source).slots.count
      Across(wire) == PeerAcross(s, wire)
      Certificate(id, certificate) ==
        One(id, N("certificate"), Null, <<<<SV("fingerprint"), Str(Slots(s, certificate).print)>>, <<SV("fingerprintAlgorithm"), SV("sha-256")>>, <<SV("base64Certificate"), Str(EncodeBase64(Slots(s, certificate).der, 1, Base64Digits, FALSE))>>>>)
      Candidate(id, type, i, candidate) ==
        LET read == Slots(s, candidate).read IN
        One(id, type, Null, <<<<SV("transportId"), Str(wireId(i))>>, <<SV("address"), Str(read.address)>>, <<SV("port"), IntV(read.port)>>, <<SV("protocol"), Str(read.protocol)>>, <<SV("candidateType"), Str(read.type)>>, <<SV("priority"), Num(read.priority)>>,
                              <<SV("foundation"), Str(read.foundation)>>, <<SV("usernameFragment"), Slots(s, candidate).name>>>>)
      Total(i, isSent) ==
        LET Of(one) ==
              LET own == Slots(s, one)
                  wire == PeerWireOf(s, one)
                  far == PeerFar(s, one)
              IN IF wire # wires[i] THEN 0 ELSE IF ~isSent THEN Count(own.receiver) ELSE IF far = Null THEN 0 ELSE Count(Slots(s, far).receiver)
            sctp == slots.sctp
            isOwn == IF sctp = Null THEN FALSE ELSE Slots(s, sctp).wire = wires[i]
            said == IF isOwn THEN WebFold(LAMBDA sum, channel : sum + (IF isSent THEN Slots(s, channel).outBytes ELSE Slots(s, channel).inBytes), 0, slots.channels) ELSE 0
        IN said + WebFold(LAMBDA sum, one : sum + 100 * Of(one), 0, slots.transceivers)
      Wire(i) ==
        LET wire == wires[i]
            own == Slots(s, wire)
            ice == Slots(s, own.ice)
            pair == ice.pair
            other == Across(wire)
            local(k) == StatLabel(wireId(i) \o N("L"), k)
            remote(k) == StatLabel(wireId(i) \o N("R"), k)
            remotes == IF pair = Null THEN ice.remotes ELSE IF Slots(s, pair).remote \in Range(ice.remotes) THEN ice.remotes ELSE Append(ice.remotes, Slots(s, pair).remote)
            Place(list, candidate) == CHOOSE k \in DOMAIN list : list[k] = candidate
            sent == StatNumber(Total(i, TRUE))
            got == StatNumber(Total(i, FALSE))
            isSecure == own.certificates # <<>> /\ other # Null
        IN <<One(wireId(i), N("transport"), Null,
                 <<<<SV("bytesSent"), sent>>, <<SV("bytesReceived"), got>>, <<SV("dtlsState"), Str(own.state)>>, <<SV("iceState"), Str(ice.state)>>, <<SV("iceRole"), Str(ice.role)>>, <<SV("dtlsRole"), Str(PeerRole(s, wire))>>, <<SV("localCertificateId"), Str(N("CL"))>>, <<SV("selectedCandidatePairChanges"), IntV(ice.changes)>>>>
                 \o (IF ice.own = Absent THEN <<>> ELSE <<<<SV("iceLocalUsernameFragment"), Str(ice.own.name)>>>>) \o (IF pair = Null THEN <<>> ELSE <<<<SV("selectedCandidatePairId"), Str(wireId(i) \o <<80>>)>>>>) \o (IF isSecure THEN <<<<SV("remoteCertificateId"), Str(wireId(i) \o <<67>>)>>, <<SV("srtpCipher"), SV("SRTP_AES128_CM_HMAC_SHA1_80")>>, <<SV("tlsVersion"), SV("FEFC")>>, <<SV("dtlsCipher"), SV("TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256")>>>> ELSE <<>>))>>
           \o [k \in DOMAIN ice.locals |-> Candidate(local(k), N("local-candidate"), i, ice.locals[k])] \o [k \in DOMAIN remotes |-> Candidate(remote(k), N("remote-candidate"), i, remotes[k])]
           \o (IF pair = Null THEN <<>> ELSE <<One(wireId(i) \o <<80>>, N("candidate-pair"), Null,
                 <<<<SV("transportId"), Str(wireId(i))>>, <<SV("localCandidateId"), Str(local(Place(ice.locals, Slots(s, pair).local)))>>, <<SV("remoteCandidateId"), Str(remote(Place(remotes, Slots(s, pair).remote)))>>, <<SV("state"), SV("succeeded")>>, <<SV("nominated"), True>>,
                   <<SV("bytesSent"), sent>>, <<SV("bytesReceived"), got>>, <<SV("totalRoundTripTime"), Num(StrToNum(N("0.002")))>>, <<SV("currentRoundTripTime"), Num(StrToNum(N("0.002")))>>, <<SV("responsesReceived"), IntV(1)>>, <<SV("requestsSent"), IntV(1)>>, <<SV("requestsReceived"), IntV(1)>>, <<SV("responsesSent"), IntV(1)>>>>)>>)
           \o (IF isSecure THEN <<Certificate(wireId(i) \o <<67>>, Slots(s, Slots(s, other).peer).certificate)>> ELSE <<>>)
      Channel(channel) ==
        LET own == Slots(s, channel) IN
        One(StatLabel(N("D"), own.number), N("data-channel"), Null,
            <<<<SV("label"), Str(own.label)>>, <<SV("protocol"), Str(own.protocol)>>, <<SV("state"), Str(own.state)>>, <<SV("messagesSent"), IntV(own.outCount)>>, <<SV("bytesSent"), StatNumber(own.outBytes)>>, <<SV("messagesReceived"), IntV(own.inCount)>>, <<SV("bytesReceived"), StatNumber(own.inBytes)>>>>
            \o (IF own.id < 0 THEN <<>> ELSE <<<<SV("dataChannelIdentifier"), IntV(own.id)>>>>))
      Flow(one) ==
        LET own == Slots(s, one)
            sender == Slots(s, own.sender)
            isVideo == own.kind = N("video")
            wire == PeerWireOf(s, one)
            far == PeerFar(s, one)
            their == Slots(s, far)
            isOut == IF own.current = Absent THEN FALSE ELSE SdpSends(own.current)
            number == IntUnits(own.index)
            codecId == N("C") \o number
            base(source, hasCodec) == <<<<SV("ssrc"), IntV(source)>>, <<SV("kind"), Str(own.kind)>>, <<SV("transportId"), Str(wireId(At(wire)))>>>> \o (IF hasCodec THEN <<<<SV("codecId"), Str(codecId)>>>> ELSE <<>>)
            main == SelectSeq(own.codecs, PeerIsMain)
            codec == PeerCodecOf(own.kind, main[1])
            \* Opus has two channels in its clock, and VP8 has no format to tell.
            codecs == IF main = <<>> THEN <<>> ELSE
                      <<One(codecId, N("codec"), one, <<<<SV("transportId"), Str(wireId(At(wire)))>>, <<SV("payloadType"), IntV(main[1].payload)>>, <<SV("mimeType"), codec["mimeType"]>>, <<SV("clockRate"), codec["clockRate"]>>>>
                            \o (IF "channels" \in DOMAIN codec THEN <<<<SV("channels"), codec["channels"]>>>> ELSE <<>>) \o (IF "sdpFmtpLine" \in DOMAIN codec THEN <<<<SV("sdpFmtpLine"), codec["sdpFmtpLine"]>>>> ELSE <<>>))>>
            track == IF sender.track = Null THEN Absent ELSE O(s, sender.track).slots
            image == IF track = Absent THEN Absent ELSE O(s, track.source).slots.image
            media == IF track = Absent THEN <<>> ELSE
                     <<One(N("S") \o number, N("media-source"), one, <<<<SV("trackIdentifier"), Str(track.id)>>, <<SV("kind"), Str(own.kind)>>>>
                           \o (IF ~isVideo THEN <<<<SV("totalAudioEnergy"), IntV(0)>>, <<SV("totalSamplesDuration"), Num(NumDivide(WebClockNumber(s), NumFromInt(1000)))>>>>
                               ELSE IF image = Absent THEN <<>> ELSE <<<<SV("width"), IntV(image.width)>>, <<SV("height"), IntV(image.height)>>, <<SV("framesPerSecond"), IntV(10)>>>>))>>
            outs == IF far = Null THEN 0 ELSE Count(their.receiver)
            ins == Count(own.receiver)
            Counted(name, count) == <<name, StatNumber(count)>>
            isHeard == ins > 0 /\ far # Null
            isTold == outs > 0
            layerId(prefix, i) == prefix \o number \o IF i = 1 THEN <<>> ELSE StatLabel(N("E"), i)
            Sent(i) ==
              LET encoding == sender.encodings[i] IN
                   <<One(layerId(N("O"), i), N("outbound-rtp"), one, base(PeerSsrc(s, own.sender, i), TRUE) \o <<Counted(SV("packetsSent"), outs), Counted(SV("bytesSent"), 100 * outs), Counted(SV("nackCount"), 0), <<SV("active"), encoding["active"]>>>>
                         \o (IF "rid" \in DOMAIN encoding THEN <<<<SV("rid"), encoding["rid"]>>>> ELSE <<>>)
                         \o (IF own.mid = Absent THEN <<>> ELSE <<<<SV("mid"), Str(own.mid)>>>>) \o (IF track = Absent THEN <<>> ELSE <<<<SV("mediaSourceId"), Str(N("S") \o number)>>>>)
                         \o (IF isVideo THEN <<Counted(SV("framesEncoded"), outs), Counted(SV("framesSent"), outs), Counted(SV("keyFramesEncoded"), IF outs > 0 THEN 1 ELSE 0)>> ELSE <<>>)
                         \o (IF isTold THEN <<<<SV("remoteId"), Str(layerId(N("RI"), i))>>>> ELSE <<>>))>>
                   \o (IF ~isTold THEN <<>> ELSE <<One(layerId(N("RI"), i), N("remote-inbound-rtp"), one, base(PeerSsrc(s, own.sender, i), TRUE) \o <<<<SV("localId"), Str(layerId(N("O"), i))>>, <<SV("roundTripTime"), Num(StrToNum(N("0.002")))>>, Counted(SV("packetsReceived"), outs), Counted(SV("packetsLost"), 0), <<SV("jitter"), IntV(0)>>>>)>>)
            out == IF ~isOut THEN <<>> ELSE ConcatMap([i \in DOMAIN sender.encodings |-> i], Sent)
            layer == IF far = Null THEN 0 ELSE PeerSsrc(s, their.sender, PeerLayers(s, their.sender, own.mid)[1])
            in == IF ins = 0 \/ ~PeerTakes(s, one) THEN <<>> ELSE
                  <<One(N("I") \o number, N("inbound-rtp"), one, base(layer, TRUE)
                        \o <<<<SV("trackIdentifier"), Str(O(s, Slots(s, own.receiver).track).slots.id)>>, Counted(SV("packetsReceived"), ins), Counted(SV("bytesReceived"), 100 * ins), Counted(SV("packetsLost"), 0), Counted(SV("packetsDiscarded"), 0), Counted(SV("nackCount"), 0), <<SV("jitter"), IntV(0)>>,
                             Counted(SV("jitterBufferEmittedCount"), ins), <<SV("jitterBufferDelay"), Num(NumDivide(Slots(s, own.receiver).waited, NumFromInt(1000)))>>>>
                        \o (IF own.mid = Absent THEN <<>> ELSE <<<<SV("mid"), Str(own.mid)>>>>)
                        \o (IF isVideo THEN <<Counted(SV("framesDecoded"), ins), Counted(SV("framesReceived"), ins), Counted(SV("framesDropped"), 0), Counted(SV("keyFramesDecoded"), IF ins > 0 THEN 1 ELSE 0)>>
                            ELSE <<<<SV("totalAudioEnergy"), IntV(0)>>, <<SV("totalSamplesDuration"), Num(NumDivide(NumFromInt(ins), NumFromInt(10)))>>, <<SV("audioLevel"), IntV(0)>>, Counted(SV("totalSamplesReceived"), 4800 * ins), Counted(SV("concealedSamples"), 0)>>)
                        \o (IF isHeard THEN <<<<SV("remoteId"), Str(N("RO") \o number)>>>> ELSE <<>>))>>
                  \o (IF ~isHeard THEN <<>> ELSE <<One(N("RO") \o number, N("remote-outbound-rtp"), one, base(layer, TRUE) \o <<<<SV("localId"), Str(N("I") \o number)>>, <<SV("remoteTimestamp"), now>>, Counted(SV("packetsSent"), ins), Counted(SV("bytesSent"), 100 * ins)>>)>>)
        IN media \o (IF wire = Null THEN <<>> ELSE IF out \o in = <<>> THEN <<>> ELSE codecs \o out \o in)
      whole == One(<<80>>, N("peer-connection"), Null, <<<<SV("dataChannelsOpened"), IntV(slots.opened)>>, <<SV("dataChannelsClosed"), IntV(slots.ended)>>>>)
  IN <<whole>> \o [i \in DOMAIN slots.said |-> Channel(slots.said[i])] \o ConcatMap([i \in DOMAIN wires |-> i], Wire) \o (IF wires = <<>> THEN <<>> ELSE <<Certificate(N("CL"), slots.certificate)>>) \o ConcatMap(slots.transceivers, Flow)
\* Answers in a task, with all that there is or with what concerns a sender or a receiver.
PeerAsk(s, this, owner, isOut) == LET promise == StreamNewPromise(s) IN Ok(PeerLater(promise.s, this, 1, [step |-> "stats", owner |-> owner, isOut |-> isOut, promise |-> promise.v]), promise.v)
PeerAnswerStats(s, task) ==
  LET all == PeerStatsOf(s, task.peer)
      others == IF task.isOut THEN {N("inbound-rtp"), N("remote-outbound-rtp")} ELSE {N("outbound-rtp"), N("remote-inbound-rtp"), N("media-source")}
      Fits(one) == IF task.owner = Null THEN TRUE ELSE one.owner \in {Null, task.owner} /\ one.list[3][2].value \notin others \cup {N("peer-connection"), N("data-channel")}
      made == WebAlloc(s, "RTCStatsReport", <<>>)
      Put(t, one) ==
        LET record == WebRecord(t, one.list) IN WebLikeCall(record.s, made.v, TRUE, "set", <<Str(one.id), record.v>>).s
  IN StreamResolve(WebFold(Put, made.s, SelectSeq(all, Fits)), task.promise, made.v)
RTCPeerConnection_getStats(s, this, a) ==
  LET track == a[1]
      live == PeerLive(s, this)
      sent == SelectSeq(live, LAMBDA one : Slots(s, Slots(s, one).sender).track = track)
      heard == SelectSeq(live, LAMBDA one : Slots(s, Slots(s, one).receiver).track = track)
  IN IF track = Null THEN PeerAsk(s, this, Null, TRUE) ELSE IF Len(sent) + Len(heard) # 1 THEN WebThrow(s, "InvalidAccessError") ELSE PeerAsk(s, this, (sent \o heard)[1], sent # <<>>)
RTCRtpSender_getStats(s, this, a) == LET one == Slots(s, this).transceiver IN PeerAsk(s, Slots(s, one).peer, one, TRUE)
RTCRtpReceiver_getStats(s, this, a) == LET one == Slots(s, this).transceiver IN PeerAsk(s, Slots(s, one).peer, one, FALSE)
