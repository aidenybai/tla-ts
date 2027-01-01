\* Session descriptions (SDP, RFC 8866) as JSEP (RFC 9429) writes and reads them. A parsed one is [badLine, session, media], where badLine is the number of a line that isn't
\* SDP or 0, session the lines before the first section and media a list of [kind, port, protocol, formats, lines]. A line is the units after its "a=", or all of it for other types.
\* A codec is [payload, name, rate, channels, format, feedback], where channels is 0 and format empty for none.
SdpLines(text) ==
  LET raw == WebSplitOn(text, 10)
      cut == [i \in DOMAIN raw |-> IF raw[i] # <<>> THEN IF raw[i][Len(raw[i])] = 13 THEN SubSeq(raw[i], 1, Len(raw[i]) - 1) ELSE raw[i] ELSE raw[i]]
  IN IF cut[Len(cut)] = <<>> THEN SubSeq(cut, 1, Len(cut) - 1) ELSE cut
SdpIsLine(line) == IF Len(line) < 2 THEN FALSE ELSE line[1] \in 97..122 /\ line[2] = 61
SdpParts(line) == SelectSeq(WebSplitOn(line, 32), LAMBDA part : part # <<>>)
SdpIsGood(line) ==
  LET parts == SdpParts(WebFrom(line, 3)) IN
  IF ~SdpIsLine(line) THEN FALSE ELSE CASE line[1] = 109 -> Len(parts) >= 4 /\ (IF Len(parts) >= 4 THEN WebDigitsOf(parts[2]) \in 0..65535 ELSE FALSE) [] line[1] = 118 -> line = N("v=0") [] OTHER -> TRUE
SdpParse(text) ==
  LET lines == SdpLines(text)
      bad == SelectSeq([i \in DOMAIN lines |-> i], LAMBDA i : ~SdpIsGood(lines[i]))
      Holds(letter) == \E i \in DOMAIN lines : FetchStarts(lines[i], <<letter, 61>>)
      badLine == CASE lines = <<>> -> 1 [] bad # <<>> -> bad[1] [] lines[1] # N("v=0") -> 1 [] ~Holds(111) \/ ~Holds(115) \/ ~Holds(116) -> Len(lines) [] OTHER -> 0
      Short(line) == IF line[1] = 97 THEN WebFrom(line, 3) ELSE line
      Step(got, line) ==
        LET parts == SdpParts(WebFrom(line, 3)) IN
        IF line[1] = 109 THEN [got EXCEPT !.media = Append(@, [kind |-> parts[1], port |-> WebDigitsOf(parts[2]), protocol |-> parts[3], formats |-> SubSeq(parts, 4, Len(parts)), lines |-> <<>>])]
        ELSE IF got.media = <<>> THEN [got EXCEPT !.session = Append(@, Short(line))] ELSE [got EXCEPT !.media[Len(got.media)].lines = Append(@, Short(line))]
  IN IF badLine # 0 THEN [badLine |-> badLine, session |-> <<>>, media |-> <<>>] ELSE WebFold(Step, [badLine |-> 0, session |-> <<>>, media |-> <<>>], lines)
\* The values of an attribute, empty for one without a value.
SdpAll(lines, name) ==
  LET found == SelectSeq(lines, LAMBDA line : line = name \/ FetchStarts(line, name \o <<58>>)) IN [i \in DOMAIN found |-> WebFrom(found[i], Len(name) + 2)]
SdpFirst(lines, name) == LET all == SdpAll(lines, name) IN IF all = <<>> THEN Absent ELSE all[1]
SdpHas(lines, name) == SdpAll(lines, name) # <<>>
SdpMid(media) == SdpFirst(media.lines, N("mid"))
\* An attribute of a section, which may be that of the whole session.
SdpOf(parsed, media, name) == LET own == SdpFirst(media.lines, name) IN IF own = Absent THEN SdpFirst(parsed.session, name) ELSE own
SdpIsBundleOnly(media) == SdpHas(media.lines, N("bundle-only"))
SdpIsRejected(media) == media.port = 0 /\ ~SdpIsBundleOnly(media)
SdpIsData(media) == media.kind = N("application")
SdpWays == <<N("sendrecv"), N("sendonly"), N("recvonly"), N("inactive")>>
SdpDirection(parsed, media) ==
  LET Found(lines) == SelectSeq(lines, LAMBDA line : line \in Range(SdpWays))
      own == Found(media.lines)
      whole == Found(parsed.session)
  IN IF SdpIsRejected(media) THEN N("inactive") ELSE IF own # <<>> THEN own[1] ELSE IF whole # <<>> THEN whole[1] ELSE N("sendrecv")
SdpSends(way) == way \in {N("sendrecv"), N("sendonly")}
SdpReceives(way) == way \in {N("sendrecv"), N("recvonly")}
SdpWay(isSending, isReceiving) == IF isSending THEN IF isReceiving THEN N("sendrecv") ELSE N("sendonly") ELSE IF isReceiving THEN N("recvonly") ELSE N("inactive")
SdpReversed(way) == SdpWay(SdpReceives(way), SdpSends(way))
SdpBoth(one, other) == SdpWay(SdpSends(one) /\ SdpSends(other), SdpReceives(one) /\ SdpReceives(other))
\* The ids of the streams that a section's track is in, where "-" stands for none.
SdpStreams(media) ==
  LET values == SdpAll(media.lines, N("msid"))
      ids == [i \in DOMAIN values |-> WebSplitOn(values[i], 32)[1]]
  IN SelectSeq([i \in DOMAIN ids |-> IF \E j \in 1..(i - 1) : ids[j] = ids[i] THEN <<>> ELSE ids[i]], LAMBDA id : id \notin {<<>>, N("-")})
SdpGroup(parsed) ==
  LET groups == SelectSeq(SdpAll(parsed.session, N("group")), LAMBDA group : FetchStarts(group, N("BUNDLE"))) IN IF groups = <<>> THEN <<>> ELSE Tail(SdpParts(groups[1]))
\* The simulcast layers of a section in a direction, by the first of each one's alternatives.
SdpLayers(media, way) ==
  LET value == SdpFirst(media.lines, N("simulcast"))
      parts == IF value = Absent THEN <<>> ELSE SdpParts(value)
      at == SelectSeq([i \in DOMAIN parts |-> i], LAMBDA i : parts[i] = way /\ i < Len(parts))
      layers == IF at = <<>> THEN <<>> ELSE WebSplitOn(parts[at[1] + 1], 59)
      Bare(layer) == LET one == WebSplitOn(layer, 44)[1] IN IF FetchStarts(one, <<126>>) THEN Tail(one) ELSE one
  IN [i \in DOMAIN layers |-> Bare(layers[i])]
\* The codecs of a section, in its order.
SdpStatic == <<<<0, N("PCMU/8000")>>, <<8, N("PCMA/8000")>>, <<9, N("G722/8000")>>, <<13, N("CN/8000")>>>>
SdpCodecs(media) ==
  LET About(name, payload) ==
        LET found == SelectSeq(SdpAll(media.lines, name), LAMBDA value : SdpParts(value)[1] \in {payload, <<42>>})
        IN [i \in DOMAIN found |-> WebFrom(found[i], WebFirstOf(found[i], {32}, 1) + 1)]
      Codec(payload) ==
        LET maps == About(N("rtpmap"), payload)
            plain == SelectSeq(SdpStatic, LAMBDA one : IntUnits(one[1]) = payload)
            map == IF maps # <<>> THEN maps[1] ELSE IF plain # <<>> THEN plain[1][2] ELSE <<>>
            parts == WebSplitOn(map, 47)
            formats == About(N("fmtp"), payload)
        IN IF Len(parts) < 2 \/ WebDigitsOf(payload) < 0 THEN <<>>
           ELSE <<[payload |-> WebDigitsOf(payload), name |-> parts[1], rate |-> WebDigitsOf(parts[2]), channels |-> IF Len(parts) > 2 THEN WebDigitsOf(parts[3]) ELSE IF media.kind = N("audio") THEN 1 ELSE 0,
                   format |-> IF formats = <<>> THEN <<>> ELSE formats[1], feedback |-> About(N("rtcp-fb"), payload)]>>
  IN IF SdpIsData(media) THEN <<>> ELSE ConcatMap(media.formats, Codec)
\* A parameter of a codec's format, Absent without it.
SdpParameter(codec, name) ==
  LET pairs == WebSplitOn(codec.format, 59)
      cut == [i \in DOMAIN pairs |-> WebStrip(pairs[i])]
      found == SelectSeq(cut, LAMBDA pair : FetchStarts(WebLower(pair), name \o <<61>>))
  IN IF found = <<>> THEN Absent ELSE WebFrom(found[1], Len(name) + 2)
SdpParameterOr(codec, name, default) == LET value == SdpParameter(codec, name) IN IF value = Absent THEN default ELSE value
SdpIsRetransmission(codec) == WebLower(codec.name) = N("rtx")
\* Whether two codecs are the same but for their payload types and what each side may choose alone.
SdpIsSame(one, other) ==
  LET name == WebLower(one.name)
      Agree(key, default) == WebLower(SdpParameterOr(one, key, default)) = WebLower(SdpParameterOr(other, key, default))
      Profile(codec) == SubSeq(WebLower(SdpParameterOr(codec, N("profile-level-id"), N("420010"))), 1, 4)
  IN /\ name = WebLower(other.name) /\ one.rate = other.rate /\ one.channels = other.channels
     /\ CASE name = N("h264") -> Agree(N("packetization-mode"), N("0")) /\ Profile(one) = Profile(other) [] name = N("vp9") -> Agree(N("profile-id"), N("0")) [] OTHER -> TRUE
\* The codecs of a list that another has too, with the payload types of the list. A retransmission goes with the codec that it repeats.
SdpShared(list, other) ==
  LET Meets(codec) == ~SdpIsRetransmission(codec) /\ \E i \in DOMAIN other : SdpIsSame(codec, other[i])
      main == SelectSeq(list, Meets)
      payloads == {IntUnits(main[i].payload) : i \in DOMAIN main}
      canRepeat == \E i \in DOMAIN other : SdpIsRetransmission(other[i])
  IN SelectSeq(list, LAMBDA codec : Meets(codec) \/ (SdpIsRetransmission(codec) /\ canRepeat /\ SdpParameter(codec, N("apt")) \in payloads))
SdpVideoFeedback == <<N("goog-remb"), N("transport-cc"), N("ccm fir"), N("nack"), N("nack pli")>>
SdpOwnCodecs(kind) ==
  LET Sound(payload, name, rate, channels, format) == [payload |-> payload, name |-> name, rate |-> rate, channels |-> channels, format |-> format, feedback |-> IF payload = 111 THEN <<N("transport-cc")>> ELSE <<>>]
      Film(payload, name, format) == [payload |-> payload, name |-> name, rate |-> 90000, channels |-> 0, format |-> format, feedback |-> SdpVideoFeedback]
      Again(payload) == [payload |-> payload + 1, name |-> N("rtx"), rate |-> 90000, channels |-> 0, format |-> N("apt=") \o IntUnits(payload), feedback |-> <<>>]
  IN IF kind = N("audio")
     THEN <<Sound(111, N("opus"), 48000, 2, N("minptime=10;useinbandfec=1")), Sound(63, N("red"), 48000, 2, N("111/111")), Sound(9, N("G722"), 8000, 1, <<>>), Sound(0, N("PCMU"), 8000, 1, <<>>), Sound(8, N("PCMA"), 8000, 1, <<>>),
            Sound(13, N("CN"), 8000, 1, <<>>), Sound(110, N("telephone-event"), 48000, 1, <<>>), Sound(126, N("telephone-event"), 8000, 1, <<>>)>>
     ELSE <<Film(96, N("VP8"), <<>>), Again(96), Film(102, N("H264"), N("level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42001f")), Again(102),
            Film(104, N("H264"), N("level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42001f")), Again(104),
            Film(106, N("H264"), N("level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f")), Again(106),
            Film(108, N("H264"), N("level-asymmetry-allowed=1;packetization-mode=0;profile-level-id=42e01f")), Again(108),
            Film(98, N("VP9"), N("profile-id=0")), Again(98), [Film(114, N("red"), <<>>) EXCEPT !.feedback = <<>>], Again(114), [Film(116, N("ulpfec"), <<>>) EXCEPT !.feedback = <<>>]>>
\* Header extensions, each <<id, URI>>.
SdpOwnExtensions(kind) ==
  LET Of(id, name) == <<id, N("urn:ietf:params:rtp-hdrext:") \o name>>
      sent == <<2, N("http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time")>>
      wide == <<3, N("http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01")>>
  IN IF kind = N("audio") THEN <<Of(1, N("ssrc-audio-level")), sent, wide, Of(4, N("sdes:mid"))>>
     ELSE <<Of(14, N("toffset")), sent, <<13, N("urn:3gpp:video-orientation")>>, wide, Of(4, N("sdes:mid")), Of(10, N("sdes:rtp-stream-id")), Of(11, N("sdes:repaired-rtp-stream-id"))>>
SdpExtensions(media) ==
  LET values == SdpAll(media.lines, N("extmap"))
      One(value) == LET parts == SdpParts(value) IN IF Len(parts) < 2 THEN <<>> ELSE LET id == WebDigitsOf(WebSplitOn(parts[1], 47)[1]) IN IF id < 1 THEN <<>> ELSE <<<<id, parts[2]>>>>
  IN ConcatMap(values, One)
SdpFingerprint(parsed, media) == LET value == SdpOf(parsed, media, N("fingerprint")) IN IF value = Absent THEN Absent ELSE LET parts == SdpParts(value) IN IF Len(parts) < 2 THEN Absent ELSE [algorithm |-> WebLower(parts[1]), value |-> WebUpper(parts[2])]

\* Writes a section, from [kind, port, mid, way, setup, codecs, extensions, streams, track, layers, receives, ice, print, isBundleOnly, source].
SdpCodecLines(codec) ==
  LET payload == IntUnits(codec.payload) \o <<32>> IN
  <<N("rtpmap:") \o payload \o codec.name \o <<47>> \o IntUnits(codec.rate) \o (IF codec.channels > 1 THEN <<47>> \o IntUnits(codec.channels) ELSE <<>>)>>
  \o [i \in DOMAIN codec.feedback |-> N("rtcp-fb:") \o payload \o codec.feedback[i]] \o (IF codec.format = <<>> THEN <<>> ELSE <<N("fmtp:") \o payload \o codec.format>>)
SdpTransport(one) ==
  <<N("ice-ufrag:") \o one.ice.name, N("ice-pwd:") \o one.ice.password, N("ice-options:trickle"), N("fingerprint:sha-256 ") \o one.print, N("setup:") \o one.setup, N("mid:") \o one.mid>>
SdpSection(one) ==
  LET isData == one.kind = N("application")
      isVideo == one.kind = N("video")
      streams == IF one.streams = <<>> THEN <<<<45>>>> ELSE one.streams
      Rids(list, way) == [i \in DOMAIN list |-> N("rid:") \o list[i] \o <<32>> \o way]
      casts == IF one.layers = <<>> THEN <<>> ELSE <<N("simulcast:send ") \o JoinUnits(one.layers, <<59>>)>>
      takes == IF one.receives = <<>> THEN <<>> ELSE <<N("simulcast:recv ") \o JoinUnits(one.receives, <<59>>)>>
      about == IF isData THEN <<N("sctp-port:5000"), N("max-message-size:262144")>>
               ELSE [i \in DOMAIN one.extensions |-> N("extmap:") \o IntUnits(one.extensions[i][1]) \o <<32>> \o one.extensions[i][2]] \o <<one.way>>
                    \o (IF SdpSends(one.way) THEN [i \in DOMAIN streams |-> N("msid:") \o streams[i] \o <<32>> \o one.track] ELSE <<>>)
                    \o <<N("rtcp-mux")>> \o (IF isVideo THEN <<N("rtcp-rsize")>> ELSE <<>>) \o ConcatMap(one.codecs, SdpCodecLines)
                    \o Rids(one.layers, N("send")) \o Rids(one.receives, N("recv")) \o casts \o takes
                    \o (IF SdpSends(one.way) /\ one.layers = <<>> THEN <<N("ssrc:") \o IntUnits(one.source) \o N(" cname:") \o one.name>> ELSE <<>>)
      lines == <<N("rtcp:9 IN IP4 0.0.0.0")>> \o SdpTransport(one) \o (IF one.isBundleOnly THEN <<N("bundle-only")>> ELSE <<>>) \o about
  IN [kind |-> one.kind, port |-> one.port, protocol |-> IF isData THEN N("UDP/DTLS/SCTP") ELSE N("UDP/TLS/RTP/SAVPF"),
      formats |-> IF isData THEN <<N("webrtc-datachannel")>> ELSE [i \in DOMAIN one.codecs |-> IntUnits(one.codecs[i].payload)], lines |-> <<N("c=IN IP4 0.0.0.0")>> \o (IF isData THEN Tail(lines) ELSE lines)]
SdpRejected(media, mid) == [media EXCEPT !.port = 0, !.lines = <<N("c=IN IP4 0.0.0.0"), N("inactive")>> \o (IF mid = Absent THEN <<>> ELSE <<N("mid:") \o mid>>)]
SdpWrite(parsed) ==
  LET Long(line) == (IF SdpIsLine(line) THEN line ELSE N("a=") \o line) \o <<13, 10>>
      One(media) == N("m=") \o media.kind \o <<32>> \o IntUnits(media.port) \o <<32>> \o media.protocol \o <<32>> \o JoinUnits(media.formats, <<32>>) \o <<13, 10>> \o ConcatMap(media.lines, Long)
  IN ConcatMap(parsed.session, Long) \o ConcatMap(parsed.media, One)
\* Candidates of ICE (RFC 8839 §5.1), as [foundation, component, protocol, priority, address, port, type, tcpType, relatedAddress, relatedPort, name], or Absent for text that isn't one.
SdpCandidate(text) ==
  LET parts == SdpParts(IF FetchStarts(text, N("candidate:")) THEN WebFrom(text, 11) ELSE <<>>)
      From9(name) == LET at == SelectSeq([i \in DOMAIN parts |-> i], LAMBDA i : i >= 9 /\ i % 2 = 1 /\ i < Len(parts) /\ parts[i] = name) IN IF at = <<>> THEN Absent ELSE parts[at[1] + 1]
      related == From9(N("rport"))
  IN IF Len(parts) < 8 THEN Absent
     ELSE IF parts[7] # N("typ") \/ WebDigitsOf(parts[2]) \notin 1..256 \/ (\E i \in DOMAIN parts[4] : parts[4][i] \notin 48..57) \/ WebDigitsOf(parts[6]) \notin 0..65535 \/ WebLower(parts[3]) \notin {N("udp"), N("tcp")}
             \/ parts[8] \notin {N("host"), N("srflx"), N("prflx"), N("relay")} THEN Absent
     ELSE [foundation |-> parts[1], component |-> WebDigitsOf(parts[2]), protocol |-> WebLower(parts[3]), priority |-> StrToNum(parts[4]), address |-> parts[5], port |-> WebDigitsOf(parts[6]), type |-> parts[8],
           tcpType |-> From9(N("tcptype")), relatedAddress |-> From9(N("raddr")), relatedPort |-> IF related = Absent THEN Absent ELSE WebDigitsOf(related), name |-> From9(N("ufrag"))]
