\* Peer connections, https://w3c.github.io/webrtc-pc/. The agent's peers holds the connections in the order that they were made, which reach each other without a network: the transports of
\* two of them join once each knows the other's ICE credentials and one has a candidate. A connection's sections say what each section of its descriptions is, [mid, kind, isRejected], and its
\* wires which RTCDtlsTransport each goes through, or Null. Its chain is the operations that wait, each [step, promise] and more, and saved what a rollback restores, or Absent.
\* A transceiver's index is the number of its section, or 0, and jsep the mid that it will have.
PeerSecret(s) == LET made == CaptureUuid(s) IN [s |-> made.s, v |-> SelectSeq(made.v, LAMBDA unit : unit # 45)]
PeerIce(s) ==
  LET name == PeerSecret(s)
      password == PeerSecret(name.s)
  IN [s |-> password.s, v |-> [name |-> SubSeq(name.v, 1, 8), password |-> SubSeq(password.v, 1, 24)]]
PeerHex(bytes) == JoinUnits([i \in DOMAIN bytes |-> <<HexDigit(bytes[i] \div 16), HexDigit(bytes[i] % 16)>>], <<58>>)
PeerCertificate(s, expires) ==
  LET secret == PeerSecret(s) IN WebAlloc(secret.s, "RTCCertificate", [print |-> PeerHex(DigestOf("SHA-256", secret.v)), der |-> secret.v, expires |-> expires])
PeerMonth == StrToNum(N("2592000000"))
\* Runs later in the page of a connection.
PeerLater(s, this, delay, task) ==
  LET id == WebHomeOf(s, this) IN
  IF WebPageAt(s, id).isClosed THEN s ELSE WebInPage(s, id, LAMBDA t : [s |-> WebAddTimer(t, NumFromInt(delay), [kind |-> "peer", peer |-> this] @@ task).s]).s

\* Configurations (§4.4.1.6).
PeerAddressFault(units, server) ==
  LET parsed == WebParseUrl(units, Empty)
      url == parsed.url
      path == WebUrlPart(url.path)
      isTurn == url.scheme \in {N("turn"), N("turns")}
      query == WebUrlPart(url.query)
      place == WebParseUrl(N("https://") \o path, Empty)
  IN IF ~parsed.ok THEN "SyntaxError" ELSE IF ~isTurn /\ url.scheme \notin {N("stun"), N("stuns")} THEN "SyntaxError"
     ELSE IF ~url.isOpaque \/ WebHasUnits(path, <<47>>) \/ WebHasUnits(path, <<64>>) \/ url.fragment # Empty \/ (~isTurn /\ url.query # Empty) THEN "SyntaxError"
     ELSE IF path = <<>> \/ ~place.ok THEN "SyntaxError" ELSE IF isTurn /\ url.query # Empty /\ query \notin {N("transport=udp"), N("transport=tcp")} THEN "SyntaxError"
     ELSE IF isTurn /\ ~({"username", "credential"} \subseteq DOMAIN server) THEN "InvalidAccessError"
     ELSE IF isTurn /\ (Len(server["username"].value) > 508 \/ Len(server["credential"].value) > 508) THEN "InvalidAccessError" ELSE "none"
PeerConfigFault(s, config) ==
  LET Urls(server) == IF server["urls"].type = "string" THEN <<server["urls"].value>> ELSE [i \in DOMAIN server["urls"].items |-> server["urls"].items[i].value]
      Of(server) == IF Urls(server) = <<>> THEN <<"SyntaxError">> ELSE [i \in DOMAIN Urls(server) |-> PeerAddressFault(Urls(server)[i], server)]
      faults == SelectSeq(ConcatMap(config["iceServers"], Of), LAMBDA fault : fault # "none")
  IN IF faults = <<>> THEN "none" ELSE faults[1]
RTCPeerConnection_new(s, this, a) ==
  LET config == a[1]
      fault == PeerConfigFault(s, config)
      given == config["certificates"]
      isStale == \E i \in DOMAIN given : NumLess(Slots(s, given[i]).expires, WebNowOf(s))
      ice == PeerIce(s)
      own == IF given = <<>> THEN PeerCertificate(ice.s, NumAdd(WebNowOf(s), PeerMonth)) ELSE [s |-> ice.s, v |-> given[1]]
      id == WebNextId(own.s)
      name == PeerSecret(id.s)
      made == SetSlots(name.s, this, [config |-> config, signaling |-> N("stable"), isClosed |-> FALSE, transceivers |-> <<>>, chain |-> <<>>, isAsked |-> FALSE, isNeeded |-> FALSE, hasLocal |-> FALSE, lastOffer |-> <<>>,
                                lastAnswer |-> <<>>, currentLocal |-> Null, pendingLocal |-> Null, currentRemote |-> Null, pendingRemote |-> Null, iceState |-> N("new"), gathering |-> N("new"), connection |-> N("new"), ice |-> ice.v,
                                replaced |-> {}, certificate |-> own.v, session |-> id.v, version |-> 1, cname |-> SubSeq(name.v, 1, 16), sections |-> <<>>, wires |-> <<>>, sctp |-> Null, channels |-> <<>>, hasChannels |-> FALSE, saved |-> Absent,
                                isOfferer |-> FALSE, streams |-> <<>>, isFlowing |-> FALSE, said |-> <<>>, opened |-> 0, ended |-> 0])
  IN IF isStale THEN WebThrow(s, "InvalidAccessError") ELSE IF fault # "none" THEN WebThrow(s, fault)
     ELSE Ok(SetWebState(made, [peers |-> Append(SelectSeq(WebState(made).peers, LAMBDA one : ~WebPageAt(made, WebHomeOf(made, one)).isClosed), this)]), this)
RTCPeerConnection_getConfiguration(s, this, a) == LET made == WebOfDictionary(s, "RTCConfiguration", Slots(s, this).config) IN Ok(made.s, made.v)
RTCPeerConnection_setConfiguration(s, this, a) ==
  LET slots == Slots(s, this)
      old == slots.config
      config == a[1]
      fault == PeerConfigFault(s, config)
      isOther == config["certificates"] # old["certificates"] \/ config["bundlePolicy"] # old["bundlePolicy"] \/ config["rtcpMuxPolicy"] # old["rtcpMuxPolicy"]
                 \/ (slots.hasLocal /\ config["iceCandidatePoolSize"] # old["iceCandidatePoolSize"])
  IN IF slots.isClosed THEN WebThrow(s, "InvalidStateError") ELSE IF isOther THEN WebThrow(s, "InvalidModificationError") ELSE IF fault # "none" THEN WebThrow(s, fault)
     ELSE Ok(SetSlots(s, this, [config |-> config]), Undefined)
RTCPeerConnection_generateCertificate(s, this, a) ==
  LET given == a[1]
      isName == given.type = "string"
      Of(key) == IF isName THEN Ok(s, Undefined) ELSE Get(s, given, key)
      named == Of(SV("name"))
      curve == Of(SV("namedCurve"))
      hash == Of(SV("hash"))
      limit == Of(SV("expires"))
      name == IF isName THEN given ELSE Val(named)
      isCurve == name.type = "string" /\ WebUpper(IF name.type = "string" THEN name.value ELSE <<>>) = N("ECDSA")
      isPrime == name.type = "string" /\ WebUpper(IF name.type = "string" THEN name.value ELSE <<>>) = N("RSASSA-PKCS1-V1_5")
      isFit == (isCurve /\ Val(curve) = SV("P-256")) \/ (isPrime /\ Val(hash) = SV("SHA-256"))
      isOdd == IF IsNumber(Val(limit)) THEN ~(NumLess(StrToNum(N("-1")), Val(limit).value) /\ NumLess(Val(limit).value, StrToNum(N("9007199254740992")))) ELSE FALSE
      asked == IF Val(limit) = Undefined THEN PeerMonth ELSE Val(limit).value
      made == PeerCertificate(s, NumAdd(WebNowOf(s), IF NumLess(asked, NumMul(PeerMonth, NumFromInt(12))) THEN asked ELSE NumMul(PeerMonth, NumFromInt(12))))
      promise == StreamResolved(made.s, made.v)
  IN IF IsAbrupt(named) THEN named ELSE IF name.type # "string" THEN ThrowTypeError(s) ELSE IF Val(limit) # Undefined /\ ~IsNumber(Val(limit)) THEN ThrowTypeError(s)
     ELSE IF isOdd THEN ThrowTypeError(s) ELSE IF ~isFit THEN WebThrow(s, "NotSupportedError") ELSE Ok(promise.s, promise.v)
RTCCertificate_get_expires(s, this) == Ok(s, Num(Slots(s, this).expires))
RTCCertificate_getFingerprints(s, this, a) ==
  LET made == WebOfDictionary(s, "RTCDtlsFingerprint", [algorithm |-> SV("sha-256"), value |-> Str(WebLower(Slots(s, this).print))]) IN CreateArrayFromList(made.s, <<made.v>>)

\* Descriptions. An RTCSessionDescription's slots are type and sdp.
RTCSessionDescription_new(s, this, a) == Ok(SetSlots(s, this, [type |-> a[1]["type"].value, sdp |-> a[1]["sdp"].value]), this)
RTCSessionDescription_get_type(s, this) == Ok(s, Str(Slots(s, this).type))
RTCSessionDescription_get_sdp(s, this) == Ok(s, Str(Slots(s, this).sdp))
PeerDescription(s, type, sdp) == WebAlloc(s, "RTCSessionDescription", [type |-> type, sdp |-> sdp])
PeerOr(one, other) == IF one = Null THEN other ELSE one
RTCPeerConnection_get_localDescription(s, this) == LET slots == Slots(s, this) IN Ok(s, PeerOr(slots.pendingLocal, slots.currentLocal))
RTCPeerConnection_get_currentLocalDescription(s, this) == Ok(s, Slots(s, this).currentLocal)
RTCPeerConnection_get_pendingLocalDescription(s, this) == Ok(s, Slots(s, this).pendingLocal)
RTCPeerConnection_get_remoteDescription(s, this) == LET slots == Slots(s, this) IN Ok(s, PeerOr(slots.pendingRemote, slots.currentRemote))
RTCPeerConnection_get_currentRemoteDescription(s, this) == Ok(s, Slots(s, this).currentRemote)
RTCPeerConnection_get_pendingRemoteDescription(s, this) == Ok(s, Slots(s, this).pendingRemote)
RTCPeerConnection_get_signalingState(s, this) == Ok(s, Str(Slots(s, this).signaling))
RTCPeerConnection_get_iceGatheringState(s, this) == Ok(s, Str(Slots(s, this).gathering))
RTCPeerConnection_get_iceConnectionState(s, this) == Ok(s, Str(Slots(s, this).iceState))
RTCPeerConnection_get_connectionState(s, this) == Ok(s, Str(Slots(s, this).connection))
PeerParsed(s, description) == SdpParse(IF description = Null THEN <<>> ELSE Slots(s, description).sdp)
RTCPeerConnection_get_canTrickleIceCandidates(s, this) ==
  LET slots == Slots(s, this)
      remote == PeerOr(slots.pendingRemote, slots.currentRemote)
      parsed == PeerParsed(s, remote)
      Trickles(lines) == LET value == SdpFirst(lines, N("ice-options")) IN IF value = Absent THEN FALSE ELSE N("trickle") \in Range(SdpParts(value))
  IN Ok(s, IF remote = Null THEN Null ELSE Bool(Trickles(parsed.session) \/ \E i \in DOMAIN parsed.media : Trickles(parsed.media[i].lines)))

\* The operations chain (§4.4.1.2). An operation ends in PeerDone, which settles its promise and starts the next one in a microtask.
PeerChain(s, this, operation) ==
  LET promise == StreamNewPromise(s)
      entry == [promise |-> promise.v] @@ operation
      chain == Slots(s, this).chain
      s1 == SetSlots(promise.s, this, [chain |-> Append(chain, entry)])
  IN IF Slots(s, this).isClosed THEN WebThrow(s, "InvalidStateError") ELSE Ok(IF chain = <<>> THEN PeerPerform(s1, this, entry) ELSE s1, promise.v)
PeerDone(s, this, isGood, v) == StreamMicrotask(s, "peerDone", [peer |-> this, isGood |-> isGood], v)
PeerRefuse(s, this, name) == LET e == WebException(s, name, WebExceptionNames[name]) IN PeerDone(e.s, this, FALSE, e.v)
PeerNext(s, this, isGood, v) ==
  LET slots == Slots(s, this)
      entry == slots.chain[1]
      rest == Tail(slots.chain)
      s1 == SetSlots(s, this, [chain |-> rest])
      s2 == IF isGood THEN StreamResolve(s1, entry.promise, v) ELSE StreamReject(s1, entry.promise, v)
  IN IF slots.isClosed THEN s ELSE IF rest # <<>> THEN PeerPerform(s2, this, rest[1]) ELSE IF slots.isAsked THEN PeerUpdate(SetSlots(s2, this, [isAsked |-> FALSE]), this) ELSE s2
PeerPerform(s, this, entry) ==
  LET slots == Slots(s, this)
      isOffer == entry.type = N("offer")
      isStable == slots.signaling \in {N("stable"), N("have-local-offer")}
      isAnswerable == slots.signaling \in {N("have-remote-offer"), N("have-local-pranswer")}
      type == IF entry.type # Absent THEN entry.type ELSE IF isStable \/ slots.signaling = N("have-remote-pranswer") THEN N("offer") ELSE N("answer")
      last == IF type = N("offer") THEN slots.lastOffer ELSE slots.lastAnswer
      isGlare == isOffer /\ slots.signaling \in {N("have-local-offer"), N("have-local-pranswer"), N("have-remote-pranswer")}
  IN CASE entry.step = "create" -> IF IF isOffer THEN isStable ELSE isAnswerable THEN PeerLater(s, this, 0, entry) ELSE PeerRefuse(s, this, "InvalidStateError")
       [] entry.step = "candidate" -> PeerHear(s, this, entry)
       [] entry.step = "replace" -> IF Slots(s, Slots(s, entry.sender).transceiver).isStopping THEN PeerRefuse(s, this, "InvalidStateError") ELSE PeerLater(s, this, 0, [step |-> "replaced"] @@ entry)
       [] entry.step = "remote" -> PeerLater(s, this, 0, entry @@ [isGlare |-> isGlare])
       [] type = N("rollback") -> PeerLater(s, this, 0, [type |-> type, sdp |-> <<>>] @@ entry)
       [] entry.sdp # <<>> /\ entry.sdp # last -> PeerRefuse(s, this, "InvalidModificationError")
       [] entry.sdp = <<>> /\ ~(IF type = N("offer") THEN isStable ELSE isAnswerable) -> PeerRefuse(s, this, "InvalidStateError")
       [] entry.sdp = <<>> -> PeerLater(s, this, 0, [step |-> "fill", type |-> type] @@ entry)
       [] OTHER -> PeerLater(s, this, 0, [type |-> type] @@ entry)
\* A method with callbacks (§4.4.3) resolves with undefined and calls one of them.
PeerCalls(s, r, type, good, bad) ==
  LET promise == IF IsAbrupt(r) THEN StreamRejected(r.s, r.c.value) ELSE [s |-> r.s, v |-> Val(r)]
      told == StreamUpon(promise.s, promise.v, "peerGood", "peerBad", [type |-> type, good |-> good, bad |-> bad])
  IN WebResolved(told, Undefined)
PeerCreate(s, this, a, type) ==
  LET isCalled == Len(a) > 1
      options == IF isCalled THEN IF Len(a) > 2 THEN a[3] ELSE <<>> ELSE a[1]
      \* The legacy options add a transceiver or stop one from receiving (§4.4.3.2).
      Wanted(t, kind, name) ==
        LET ours == SelectSeq(Slots(t, this).transceivers, LAMBDA one : Slots(t, one).kind = kind /\ ~Slots(t, one).isStopping)
            Deaf(u, one) == LET way == Slots(u, one).direction IN SetSlots(u, one, [direction |-> SdpWay(SdpSends(way), FALSE)])
        IN IF name \notin DOMAIN options THEN t ELSE IF options[name] = False THEN WebFold(Deaf, t, SelectSeq(ours, LAMBDA one : SdpReceives(Slots(t, one).direction)))
           ELSE IF \E i \in DOMAIN ours : SdpReceives(Slots(t, ours[i]).direction) THEN t ELSE PeerAdd(t, this, kind, Null, <<>>, <<PeerPlain(kind)>>, N("recvonly")).s
      s1 == IF type = N("answer") \/ Slots(s, this).isClosed THEN s ELSE Wanted(Wanted(s, N("audio"), "offerToReceiveAudio"), N("video"), "offerToReceiveVideo")
      r == PeerChain(s1, this, [step |-> "create", type |-> type, isRestart |-> IF "iceRestart" \in DOMAIN options THEN options["iceRestart"] = True ELSE FALSE])
  IN IF isCalled THEN PeerCalls(s, r, "RTCSessionDescriptionCallback", a[1], a[2]) ELSE r
RTCPeerConnection_createOffer(s, this, a) == PeerCreate(s, this, a, N("offer"))
RTCPeerConnection_createAnswer(s, this, a) == PeerCreate(s, this, a, N("answer"))
PeerPut(s, this, a, step) ==
  LET given == a[1]
      r == PeerChain(s, this, [step |-> step, type |-> IF "type" \in DOMAIN given THEN given["type"].value ELSE Absent, sdp |-> given["sdp"].value])
  IN IF Len(a) > 1 THEN PeerCalls(s, r, "VoidFunction", a[2], a[3]) ELSE r
RTCPeerConnection_setLocalDescription(s, this, a) == PeerPut(SetSlots(s, this, [hasLocal |-> TRUE]), this, a, "local")
RTCPeerConnection_setRemoteDescription(s, this, a) == PeerPut(s, this, a, "remote")
RTCPeerConnection_restartIce(s, this, a) ==
  LET slots == Slots(s, this)
      Names(description) == LET parsed == PeerParsed(s, description) IN {SdpOf(parsed, parsed.media[i], N("ice-ufrag")) : i \in DOMAIN parsed.media}
      names == (Names(slots.currentLocal) \cup Names(slots.pendingLocal)) \ {Absent}
  IN Ok(PeerUpdate(SetSlots(s, this, [replaced |-> names]), this), Undefined)

\* Negotiation (§4.7).
PeerUpdate(s, this) == IF Slots(s, this).chain # <<>> THEN SetSlots(s, this, [isAsked |-> TRUE]) ELSE PeerLater(s, this, 0, [step |-> "needed"])
PeerIsNeeded(s, this) ==
  LET slots == Slots(s, this)
      local == PeerParsed(s, slots.currentLocal)
      remote == PeerParsed(s, slots.currentRemote)
      isOffer == IF slots.currentLocal = Null THEN FALSE ELSE Slots(s, slots.currentLocal).type = N("offer")
      Wants(one) ==
        LET own == Slots(s, one)
            at == own.index
            media == local.media[at]
            theirs == IF at \in DOMAIN remote.media THEN SdpReversed(SdpDirection(remote, remote.media[at])) ELSE N("inactive")
            way == SdpDirection(local, media)
            ids == SdpStreams(media)
            sent == Slots(s, own.sender).streams
        IN CASE own.isStopped -> at \in DOMAIN local.media /\ ~(SdpIsRejected(media) \/ (IF at \in DOMAIN remote.media THEN SdpIsRejected(remote.media[at]) ELSE FALSE))
             [] own.isStopping -> TRUE
             [] at \notin DOMAIN local.media -> TRUE
             [] SdpSends(own.direction) /\ (~SdpHas(media.lines, N("msid")) \/ Range(ids) # Range(sent)) -> TRUE
             [] isOffer -> way # own.direction /\ theirs # own.direction
             [] OTHER -> way # SdpBoth(own.direction, theirs)
  IN slots.replaced # {} \/ (slots.hasChannels /\ ~\E i \in DOMAIN local.media : SdpIsData(local.media[i]) /\ ~SdpIsRejected(local.media[i])) \/ \E i \in DOMAIN slots.transceivers : Wants(slots.transceivers[i])
PeerNotice(s, this) ==
  LET slots == Slots(s, this)
      isNeeded == PeerIsNeeded(s, this)
  IN IF slots.isClosed THEN s ELSE IF slots.chain # <<>> THEN SetSlots(s, this, [isAsked |-> TRUE]) ELSE IF slots.signaling # N("stable") THEN s
     ELSE IF ~isNeeded \/ slots.isNeeded THEN SetSlots(s, this, [isNeeded |-> isNeeded]) ELSE WebFire(SetSlots(s, this, [isNeeded |-> TRUE]), this, N("negotiationneeded")).s

\* What a connection would offer or answer (RFC 9429 §5.2 and §5.3).
PeerOwner(s, this, index) == LET found == SelectSeq(Slots(s, this).transceivers, LAMBDA one : Slots(s, one).index = index) IN IF found = <<>> THEN Null ELSE found[1]
PeerFree(used) == IntUnits(CHOOSE n \in 0..Cardinality(used) : IntUnits(n) \notin used /\ \A k \in 0..(n - 1) : IntUnits(k) \in used)
\* The codecs of a transceiver, those of its last description under their payload types there, and in the order that the script prefers.
PeerCodecs(s, one) ==
  LET slots == Slots(s, one)
      own == SdpOwnCodecs(slots.kind)
      known == SdpShared(slots.codecs, own)
      taken == {slots.codecs[i].payload : i \in DOMAIN slots.codecs}
      isNew == \A i \in DOMAIN own : own[i].payload \notin taken
      rest == SelectSeq(own, LAMBDA codec : ~SdpIsRetransmission(codec) /\ ~\E i \in DOMAIN known : SdpIsSame(known[i], codec))
      free == SelectSeq([i \in 1..95 |-> IF i <= 32 THEN 95 + i ELSE i + 2], LAMBDA n : n \notin taken /\ n \notin 64..95 /\ n <= 127)
      Moved(i) == [rest[i] EXCEPT !.payload = IF @ \in taken THEN free[i] ELSE @]
      all == IF slots.codecs = <<>> THEN own ELSE known \o [i \in DOMAIN rest |-> Moved(i)]
      Preferred(codec) == SelectSeq(all, LAMBDA one1 : ~SdpIsRetransmission(one1) /\ SdpIsSame(one1, codec))
      repeats == \E i \in DOMAIN slots.preferred : SdpIsRetransmission(slots.preferred[i])
      After(codec) == IF repeats THEN SelectSeq(all, LAMBDA one1 : SdpIsRetransmission(one1) /\ SdpParameter(one1, N("apt")) = IntUnits(codec.payload)) ELSE <<>>
      Found(codec) == LET main == Preferred(codec) IN IF main = <<>> \/ SdpIsRetransmission(codec) THEN <<>> ELSE <<main[1]>> \o After(main[1])
  IN IF slots.preferred = <<>> THEN all ELSE ConcatMap(slots.preferred, Found)
PeerIsMain(codec) == WebLower(codec.name) \notin {N("rtx"), N("red"), N("ulpfec"), N("cn"), N("telephone-event")}
PeerSection(s, this, one, mid, ice, more) ==
  LET slots == Slots(s, this)
      own == IF one = Null THEN Absent ELSE Slots(s, one)
      sender == IF one = Null THEN Absent ELSE Slots(s, own.sender)
      layers == IF one = Null THEN <<>> ELSE IF Len(sender.encodings) < 2 THEN <<>> ELSE [i \in DOMAIN sender.encodings |-> sender.encodings[i]["rid"].value]
      base == [kind |-> IF one = Null THEN N("application") ELSE own.kind, port |-> 9, mid |-> mid, way |-> N("sendrecv"), setup |-> N("actpass"), codecs |-> <<>>, extensions |-> IF one = Null THEN <<>> ELSE SdpOwnExtensions(own.kind),
               streams |-> IF one = Null THEN <<>> ELSE sender.streams, track |-> IF one = Null THEN <<>> ELSE sender.name, layers |-> layers, receives |-> <<>>, ice |-> ice, print |-> Slots(s, slots.certificate).print,
               isBundleOnly |-> FALSE, source |-> IF one = Null THEN 0 ELSE sender.source, name |-> slots.cname]
  IN SdpSection(more @@ base)
\* The candidates that a section's transport has found.
PeerFound(s, this, index) ==
  LET wires == Slots(s, this).wires
      wire == IF index \in DOMAIN wires THEN wires[index] ELSE Null
      ice == IF wire = Null THEN Absent ELSE Slots(s, Slots(s, wire).ice)
  IN IF wire = Null THEN <<>> ELSE IF \E i \in 1..(index - 1) : wires[i] = wire THEN <<>>
     ELSE [i \in DOMAIN ice.locals |-> Slots(s, ice.locals[i]).candidate] \o (IF ice.gathering = N("complete") THEN <<N("end-of-candidates")>> ELSE <<>>)
PeerHead(s, this, group) ==
  LET slots == Slots(s, this) IN
  <<N("v=0"), N("o=- ") \o IntUnits(slots.session) \o N("000001 ") \o IntUnits(slots.version) \o N(" IN IP4 127.0.0.1"), N("s=-"), N("t=0 0")>>
  \o (IF group = <<>> THEN <<>> ELSE <<N("group:BUNDLE ") \o JoinUnits(group, <<32>>)>>) \o <<N("extmap-allow-mixed"), N("msid-semantic: WMS *")>>
\* An offer, as [s, v, ice], with the mids that it gives.
PeerOffer(s, this, isRestart) ==
  LET slots == Slots(s, this)
      old == slots.sections
      fresh == PeerIce(s)
      isNew == isRestart \/ slots.replaced # {}
      ice == IF isNew THEN fresh.v ELSE slots.ice
      loose == SelectSeq(slots.transceivers, LAMBDA one : Slots(s, one).index = 0 /\ ~Slots(s, one).isStopping)
      free == SelectSeq([i \in DOMAIN old |-> i], LAMBDA i : old[i].isRejected /\ old[i].kind # N("application") /\ PeerOwner(s, this, i) = Null)
      reused == IntegerMin(Len(free), Len(loose))
      Name(got, one) ==
        LET own == Slots(s, one).jsep
            mid == IF own # Absent /\ own \notin got.used THEN own ELSE PeerFree(got.used)
        IN [used |-> got.used \cup {mid}, mids |-> Append(got.mids, mid)]
      named == WebFold(Name, [used |-> {old[i].mid : i \in DOMAIN old}, mids |-> <<>>], loose)
      s1 == WebFold(LAMBDA t, i : SetSlots(t, loose[i], [jsep |-> named.mids[i]]), IF isNew THEN fresh.s ELSE s, [i \in DOMAIN loose |-> i])
      hasData == \E i \in DOMAIN old : old[i].kind = N("application")
      Kept(i) ==
        LET at == SelectSeq([k \in 1..reused |-> k], LAMBDA k : free[k] = i)
            owner == PeerOwner(s, this, i)
        IN IF at # <<>> THEN [owner |-> loose[at[1]], mid |-> named.mids[at[1]], kind |-> Slots(s, loose[at[1]]).kind, isOut |-> FALSE, index |-> 0]
           ELSE [owner |-> owner, mid |-> old[i].mid, kind |-> old[i].kind, isOut |-> IF old[i].kind = N("application") THEN old[i].isRejected /\ ~slots.hasChannels ELSE IF owner = Null THEN TRUE ELSE Slots(s, owner).isStopping, index |-> i]
      plan == [i \in DOMAIN old |-> Kept(i)]
              \o [i \in 1..(Len(loose) - reused) |-> [owner |-> loose[reused + i], mid |-> named.mids[reused + i], kind |-> Slots(s, loose[reused + i]).kind, isOut |-> FALSE, index |-> 0]]
              \o (IF slots.hasChannels /\ ~hasData THEN <<[owner |-> Null, mid |-> PeerFree(named.used), kind |-> N("application"), isOut |-> FALSE, index |-> 0]>> ELSE <<>>)
      live == SelectSeq([i \in DOMAIN plan |-> i], LAMBDA i : ~plan[i].isOut)
      policy == slots.config["bundlePolicy"]
      IsExtra(i) ==
        IF plan[i].index # 0 /\ (IF plan[i].index # 0 THEN slots.wires[plan[i].index] # Null ELSE FALSE) THEN FALSE
        ELSE CASE policy = SV("max-compat") -> FALSE [] policy = SV("max-bundle") -> i # live[1] [] OTHER -> \E k \in 1..(i - 1) : ~plan[k].isOut /\ plan[k].kind = plan[i].kind
      One(i) ==
        LET spot == plan[i]
            section == PeerSection(s1, this, spot.owner, spot.mid, ice, [isBundleOnly |-> IsExtra(i), port |-> IF IsExtra(i) THEN 0 ELSE 9]
                                   @@ (IF spot.owner = Null THEN <<>> ELSE [way |-> Slots(s, spot.owner).direction, codecs |-> PeerCodecs(s, spot.owner)]))
        IN IF spot.isOut THEN SdpRejected([kind |-> spot.kind, port |-> 0, protocol |-> IF spot.kind = N("application") THEN N("UDP/DTLS/SCTP") ELSE N("UDP/TLS/RTP/SAVPF"),
                                           formats |-> IF spot.kind = N("application") THEN <<N("webrtc-datachannel")>> ELSE <<N("0")>>, lines |-> <<>>], spot.mid)
           ELSE [section EXCEPT !.lines = @ \o (IF isNew THEN <<>> ELSE PeerFound(s, this, spot.index))]
      group == [i \in DOMAIN live |-> plan[live[i]].mid]
  IN [s |-> s1, v |-> SdpWrite([session |-> PeerHead(s, this, group), media |-> [i \in DOMAIN plan |-> One(i)]])]
PeerAnswer(s, this) ==
  LET slots == Slots(s, this)
      offer == PeerParsed(s, slots.pendingRemote)
      used == SdpGroup(offer)
      Codecs(i) ==
        LET offered == SdpCodecs(offer.media[i])
            own == PeerCodecs(s, PeerOwner(s, this, i))
            shared == SdpShared(offered, own)
            Near(codec) == SelectSeq(shared, LAMBDA one : IF SdpIsRetransmission(codec) THEN SdpIsRetransmission(one) /\ one.payload = codec.payload ELSE ~SdpIsRetransmission(one) /\ SdpIsSame(one, codec))
            sorted == ConcatMap(own, LAMBDA codec : LET near == Near(codec) IN IF near = <<>> THEN <<>> ELSE SubSeq(near, 1, 1))
        IN IF Slots(s, PeerOwner(s, this, i)).preferred = <<>> THEN shared ELSE sorted
      IsOut(i) ==
        LET media == offer.media[i]
            owner == PeerOwner(s, this, i)
            open == SelectSeq([k \in DOMAIN offer.media |-> k], LAMBDA k : ~SdpIsRejected(offer.media[k]))
            isApart == slots.config["bundlePolicy"] = SV("max-bundle") /\ i # open[1] /\ ~({SdpMid(media), SdpMid(offer.media[open[1]])} \subseteq Range(used))
        IN IF SdpIsRejected(media) THEN TRUE ELSE IF isApart THEN TRUE ELSE IF SdpIsData(media) THEN FALSE
           ELSE IF owner = Null THEN TRUE ELSE IF Slots(s, owner).isStopped THEN TRUE ELSE LET codecs == Codecs(i) IN ~\E k \in DOMAIN codecs : PeerIsMain(codecs[k])
      setups == [i \in DOMAIN offer.media |-> SdpOf(offer, offer.media[i], N("setup"))]
      One(i) ==
        LET media == offer.media[i]
            owner == PeerOwner(s, this, i)
            asked == SdpLayers(media, N("recv"))
            own == IF owner = Null THEN <<>> ELSE Slots(s, Slots(s, owner).sender).encodings
            rids == IF Len(own) < 2 THEN <<>> ELSE SelectSeq([k \in DOMAIN own |-> own[k]["rid"].value], LAMBDA rid : rid \in Range(asked))
            theirs == SdpExtensions(media)
            known == SdpOwnExtensions(media.kind)
            way == IF owner = Null THEN N("sendrecv") ELSE SdpBoth(Slots(s, owner).direction, SdpReversed(SdpDirection(offer, media)))
            more == [setup |-> IF setups[i] = N("active") THEN N("passive") ELSE N("active"), way |-> way, layers |-> rids, receives |-> IF SdpReceives(way) THEN SdpLayers(media, N("send")) ELSE <<>>,
                     extensions |-> SelectSeq(theirs, LAMBDA one : \E k \in DOMAIN known : known[k][2] = one[2]), codecs |-> IF owner = Null THEN <<>> ELSE Codecs(i)]
            section == PeerSection(s, this, owner, slots.sections[i].mid, slots.ice, more)
            isOld == SdpIsData(media) /\ media.formats # <<N("webrtc-datachannel")>>
        IN IF IsOut(i) THEN SdpRejected(media, SdpMid(media))
           ELSE [section EXCEPT !.lines = (IF SdpHas(media.lines, N("mid")) THEN @ ELSE SelectSeq(@, LAMBDA line : ~FetchStarts(line, N("mid:")))) \o PeerFound(s, this, i), !.protocol = media.protocol,
                                !.formats = IF isOld THEN media.formats ELSE @]
      group == SelectSeq(used, LAMBDA mid : \E i \in DOMAIN offer.media : SdpMid(offer.media[i]) = mid /\ ~IsOut(i))
  IN SdpWrite([session |-> PeerHead(s, this, group), media |-> [i \in DOMAIN offer.media |-> One(i)]])
\* Makes an offer or an answer, as [s, v], and keeps it as the last one.
PeerMake(s, this, type, isRestart) ==
  LET slots == Slots(s, this)
      made == IF type = N("offer") THEN PeerOffer(s, this, isRestart) ELSE [s |-> s, v |-> PeerAnswer(s, this)]
      Plain(text) == LET lines == SdpLines(text) IN SubSeq(lines, 3, Len(lines))
      last == IF type = N("offer") THEN slots.lastOffer ELSE slots.lastAnswer
      isSame == IF last = <<>> THEN FALSE ELSE Plain(last) = Plain(made.v)
      text == IF isSame THEN last ELSE made.v
      kept == [version |-> slots.version + (IF isSame THEN 0 ELSE 1)] @@ (IF type = N("offer") THEN [lastOffer |-> text] ELSE [lastAnswer |-> text])
  IN [s |-> SetSlots(made.s, this, kept), v |-> text]

\* Runs a task of a connection.
PeerRun(s, task) ==
  LET this == task.peer
      made == PeerMake(s, this, task.type, task.isRestart)
      given == WebRecord(made.s, <<<<SV("type"), Str(task.type)>>, <<SV("sdp"), Str(made.v)>>>>)
      filled == PeerMake(s, this, IF task.type = N("offer") THEN task.type ELSE N("answer"), FALSE)
      back == PeerRollback(s, this)
  IN CASE task.step = "stats" -> PeerAnswerStats(s, task)
       [] Slots(s, this).isClosed -> s
       [] task.step = "create" -> PeerDone(given.s, this, TRUE, given.v)
       [] task.step = "fill" -> PeerLater(filled.s, this, 0, [step |-> "local", sdp |-> filled.v] @@ task)
       [] task.step = "remote" -> IF task.isGlare THEN PeerLater(back, this, 0, [isGlare |-> FALSE] @@ task) ELSE PeerSet(s, this, task, FALSE)
       [] task.step = "local" -> PeerSet(s, this, task, TRUE)
       [] task.step = "needed" -> PeerNotice(s, this)
       [] task.step = "heard" -> PeerHeard(s, this, task)
       [] task.step \in {"gather", "found", "gathered"} -> PeerGathers(s, this, task)
       [] task.step \in {"check", "join", "secure", "ready"} -> PeerJoins(s, this, task)
       [] task.step = "gone" -> PeerGone(s, this, task)
       [] task.step = "flow" -> PeerFlow(s, this)
       [] task.step \in {"replaced", "forget", "configured", "tone"} -> PeerSends(s, this, task)
       [] OTHER -> ChannelRun(s, task)

\* Setting a description (§4.4.1.5). Why one can't be set, or "none".
PeerFault(s, this, type, parsed, isLocal) ==
  LET slots == Slots(s, this)
      now == slots.signaling
      isOffer == type = N("offer")
      isFit == CASE type = N("rollback") -> now \in {N("have-local-offer"), N("have-remote-offer")}
                 [] isLocal -> now \in (IF isOffer THEN {N("stable"), N("have-local-offer")} ELSE {N("have-remote-offer"), N("have-local-pranswer")})
                 [] OTHER -> now \in (IF isOffer THEN {N("stable"), N("have-remote-offer")} ELSE {N("have-local-offer"), N("have-remote-pranswer")})
      old == PeerParsed(s, slots.pendingLocal)
      mids == SelectSeq([i \in DOMAIN parsed.media |-> SdpMid(parsed.media[i])], LAMBDA mid : mid # Absent)
      group == SdpGroup(parsed)
      NeedsSetup(media) == ~SdpIsRejected(media) /\ ~SdpIsBundleOnly(media)
      IsWrong(i) ==
        LET media == parsed.media[i]
            setup == SdpOf(parsed, media, N("setup"))
        IN NeedsSetup(media) /\ (SdpOf(parsed, media, N("ice-ufrag")) = Absent \/ SdpOf(parsed, media, N("ice-pwd")) = Absent \/ SdpFingerprint(parsed, media) = Absent \/ SdpHas(media.lines, N("crypto"))
                                 \/ (~isOffer /\ setup \notin {N("active"), N("passive")}) \/ (~SdpIsData(media) /\ ~SdpHas(media.lines, N("rtcp-mux"))))
      \* With rtcp-mux, the payload types from 64 to 95 are those of RTCP (RFC 5761 §4). An answer keeps the ids of the header extensions that an offer gave.
      \* An answer only sends what the offer receives, and the other way round.
      IsTurned(i) ==
        LET way == SdpDirection(parsed, parsed.media[i])
            asked == SdpReversed(SdpDirection(old, old.media[i]))
        IN ~isOffer /\ SdpBoth(way, asked) # way
      IsMixed(i) ==
        LET media == parsed.media[i]
            theirs == SdpExtensions(media)
            ours == IF isOffer \/ i \notin DOMAIN old.media THEN <<>> ELSE SdpExtensions(old.media[i])
        IN ~SdpIsRejected(media) /\ ~SdpIsData(media)
           /\ ((\E k \in DOMAIN media.formats : WebDigitsOf(media.formats[k]) \in 64..95) \/ \E k \in DOMAIN theirs, n \in DOMAIN ours : theirs[k][2] = ours[n][2] /\ theirs[k][1] # ours[n][1])
      isOdd == ~isOffer /\ (Len(parsed.media) # Len(old.media) \/ \E i \in DOMAIN parsed.media : i \in DOMAIN old.media /\ parsed.media[i].kind # old.media[i].kind)
      isShort == isOffer /\ (Len(parsed.media) < Len(slots.sections) \/ \E i \in DOMAIN slots.sections : i \in DOMAIN parsed.media /\ ~slots.sections[i].isRejected /\ parsed.media[i].kind # slots.sections[i].kind)
  IN IF ~isFit THEN "InvalidStateError" ELSE IF type = N("rollback") THEN "none" ELSE IF parsed.badLine # 0 THEN "syntax" ELSE IF isLocal THEN "none"
     ELSE IF Cardinality(Range(mids)) # Len(mids) \/ \E i \in DOMAIN group : group[i] \notin Range(mids) THEN "InvalidAccessError"
     ELSE IF isShort \/ isOdd \/ \E i \in DOMAIN parsed.media : IsWrong(i) \/ IsMixed(i) \/ IsTurned(i) THEN "InvalidAccessError" ELSE "none"
PeerSyntax(s, line) ==
  LET made == WebAlloc(s, "RTCError", [name |-> N("OperationError"), message |-> N("The description isn't SDP"), trace |-> Absent, detail |-> SV("sdp-syntax-error"), line |-> IntV(line), cause |-> Null, received |-> Null, sent |-> Null]) IN made
\* What a rollback gives back. The transceivers that there were stay, each with the slots that it had.
PeerKeep(s, this) ==
  LET slots == Slots(s, this)
      Of(one) == LET own == Slots(s, one) IN
                 [index |-> own.index, mid |-> own.mid, jsep |-> own.jsep, codecs |-> own.codecs, encodings |-> Slots(s, own.sender).encodings, streams |-> Slots(s, own.receiver).streams]
  IN [transceivers |-> slots.transceivers, kept |-> [i \in DOMAIN slots.transceivers |-> Of(slots.transceivers[i])], sections |-> slots.sections, wires |-> slots.wires, sctp |-> slots.sctp]
PeerStable(s, this, fields) == SetSlots(s, this, [signaling |-> N("stable"), pendingLocal |-> Null, pendingRemote |-> Null, saved |-> Absent] @@ fields)
PeerRollback(s, this) ==
  LET slots == Slots(s, this)
      saved == slots.saved
      isRemote == slots.signaling = N("have-remote-offer")
      At(one) == SelectSeq([i \in DOMAIN saved.transceivers |-> i], LAMBDA i : saved.transceivers[i] = one)
      Back(got, one) ==
        LET own == Slots(got.s, one)
            at == At(one)
            old == IF at = <<>> THEN [index |-> 0, mid |-> Absent, jsep |-> Absent, codecs |-> <<>>, encodings |-> Slots(got.s, own.sender).encodings, streams |-> <<>>] ELSE saved.kept[at[1]]
            back == SetSlots(SetSlots(got.s, one, [index |-> old.index, mid |-> old.mid, jsep |-> old.jsep, codecs |-> old.codecs]), own.sender, [encodings |-> old.encodings])
            way == IF own.current = Absent THEN N("inactive") ELSE own.current
            turned == PeerHears([got EXCEPT !.s = back], this, one, way, [i \in DOMAIN old.streams |-> Slots(got.s, old.streams[i]).id])
            isGuest == at = <<>> /\ own.isGuest /\ ~own.isAdded
        IN IF ~isRemote THEN [got EXCEPT !.s = back] ELSE IF isGuest THEN [turned EXCEPT !.s = PeerDrop(PeerHalt(@, one), this, one)] ELSE turned
      got == WebFold(Back, [s |-> s, adds |-> <<>>, drops |-> <<>>, mutes |-> <<>>, tracks |-> <<>>], slots.transceivers)
      gone == SelectSeq(slots.wires, LAMBDA wire : wire # Null /\ wire \notin Range(saved.wires))
      s1 == PeerStable(got.s, this, [sections |-> saved.sections, wires |-> saved.wires, sctp |-> saved.sctp])
  IN PeerTell(PeerRefresh(PeerShut(s1, this, gone), this, <<>>), this, got, TRUE)
PeerDrop(s, this, one) == SetSlots(s, this, [transceivers |-> SelectSeq(Slots(s, this).transceivers, LAMBDA each : each # one)])
\* Fires what setting a description leads to.
PeerTell(s, this, got, isChanged) ==
  LET s1 == IF isChanged THEN WebFire(s, this, N("signalingstatechange")).s ELSE s
      s2 == WebFold(LAMBDA t, track : CaptureMute(t, track, TRUE), s1, got.mutes)
      Move(t, pair, isJoined) ==
        LET isThere == pair[2] \in Range(O(t, pair[1]).slots.tracks)
            moved == IF isJoined THEN CaptureJoin(t, pair[1], pair[2]) ELSE CapturePart(t, pair[1], pair[2])
        IN IF isThere = isJoined THEN t ELSE WebFireWith(moved, pair[1], "MediaStreamTrackEvent", IF isJoined THEN N("addtrack") ELSE N("removetrack"), [track |-> pair[2]]).s
      s3 == WebFold(LAMBDA t, pair : Move(t, pair, FALSE), s2, got.drops)
      s4 == WebFold(LAMBDA t, pair : Move(t, pair, TRUE), s3, got.adds)
      Track(t, one) ==
        LET receiver == Slots(t, one.transceiver).receiver IN
        WebFireWith(t, this, "RTCTrackEvent", N("track"), [receiver |-> receiver, track |-> Slots(t, receiver).track, streams |-> one.streams, transceiver |-> one.transceiver]).s
  IN WebFold(Track, s4, got.tracks)
\* Processes a transceiver's remote track (§5.1), for the direction and the streams that a description gives.
PeerHears(got, this, one, way, ids) ==
  LET own == Slots(got.s, one)
      receiver == Slots(got.s, own.receiver)
      Stream(acc, id) ==
        LET known == SelectSeq(Slots(acc.s, this).streams, LAMBDA stream : O(acc.s, stream).slots.id = id)
            made == CaptureStream(acc.s, <<>>)
            named == SetSlots(made.s, made.v, [id |-> id])
        IN IF known # <<>> THEN [acc EXCEPT !.list = Append(@, known[1])]
           ELSE [s |-> SetSlots(named, this, [streams |-> Append(Slots(named, this).streams, made.v)]), list |-> Append(acc.list, made.v)]
      found == WebFold(Stream, [s |-> got.s, list |-> <<>>], ids)
      Pairs(list, other) == LET only == SelectSeq(list, LAMBDA stream : stream \notin Range(other)) IN [i \in DOMAIN only |-> <<only[i], receiver.track>>]
      adds == Pairs(found.list, receiver.streams)
      fired == IF own.fired = Absent THEN FALSE ELSE SdpReceives(own.fired)
      s1 == SetSlots(SetSlots(found.s, own.receiver, [streams |-> found.list]), one, [fired |-> way])
      isMuted == O(got.s, receiver.track).slots.isMuted
  IN [got EXCEPT !.s = s1, !.adds = @ \o adds, !.drops = @ \o Pairs(receiver.streams, found.list),
                 !.tracks = IF (SdpReceives(way) /\ ~fired) \/ adds # <<>> THEN Append(@, [transceiver |-> one, streams |-> found.list]) ELSE @,
                 !.mutes = IF ~SdpReceives(way) /\ fired /\ ~isMuted THEN Append(@, receiver.track) ELSE @]
\* Finds the transceiver of a remote section or makes one (RFC 9429 §5.10), as [s, v].
PeerMeet(s, this, media, way, index) ==
  LET slots == Slots(s, this)
      owner == PeerOwner(s, this, index)
      isOwn == IF owner = Null THEN FALSE ELSE ~Slots(s, owner).isStopped \/ slots.sections[index].mid = SdpMid(media)
      waiting == SelectSeq(slots.transceivers, LAMBDA one : LET own == Slots(s, one) IN own.index = 0 /\ own.isAdded /\ own.kind = media.kind /\ ~own.isStopping)
      layers == SdpLayers(media, N("recv"))
      unique == SelectSeq([i \in DOMAIN layers |-> i], LAMBDA i : ~\E k \in 1..(i - 1) : layers[k] = layers[i])
      cast == [i \in 1..IntegerMin(Len(unique), 3) |-> [active |-> True, rid |-> Str(layers[unique[i]]), scaleResolutionDownBy |-> IntV(2 ^ (IntegerMin(Len(unique), 3) - i))]]
      made == PeerAdd(s, this, media.kind, Null, <<>>, IF Len(cast) < 2 THEN <<PeerPlain(media.kind)>> ELSE cast, N("recvonly"))
      found == IF isOwn THEN [s |-> s, v |-> owner] ELSE IF waiting # <<>> /\ SdpReceives(way) THEN [s |-> s, v |-> waiting[1]] ELSE [s |-> SetSlots(made.s, made.v, [isGuest |-> TRUE]), v |-> made.v]
      sender == Slots(found.s, found.v).sender
      lone == Slots(found.s, sender).encodings
  IN [found EXCEPT !.s = IF Len(cast) > 1 /\ Len(lone) = 1 THEN SetSlots(@, sender, [encodings |-> cast, last |-> Absent]) ELSE @]
\* Gives the sections of a description their transports: those of a group share that of its first one.
PeerWired(s, this, parsed, type, isLocal) ==
  LET old == Slots(s, this).wires
      group == SdpGroup(parsed)
      first == SelectSeq([i \in DOMAIN parsed.media |-> i], LAMBDA i : IF group = <<>> THEN FALSE ELSE SdpMid(parsed.media[i]) = group[1])
      Step(got, i) ==
        LET media == parsed.media[i]
            own == IF i \in DOMAIN old THEN old[i] ELSE Null
            tag == IF first = <<>> THEN 0 ELSE first[1]
            isShared == SdpMid(media) \in Range(group) /\ tag # i /\ (type # N("offer") \/ SdpIsBundleOnly(media))
            has == IF isShared THEN tag \in DOMAIN got.list ELSE own # Null
            shared == IF isShared /\ has THEN got.list[tag] ELSE own
            made == PeerWire(got.s, this)
        IN IF SdpIsRejected(media) THEN [got EXCEPT !.list = Append(@, Null)] ELSE IF type = N("offer") /\ ~isLocal /\ ~SdpIsData(media) THEN [got EXCEPT !.list = Append(@, own)]
           ELSE IF shared # Null THEN [got EXCEPT !.list = Append(@, shared)] ELSE [s |-> made.s, list |-> Append(got.list, made.v)]
      got == WebFold(Step, [s |-> s, list |-> <<>>], [i \in DOMAIN parsed.media |-> i])
      \* What the sections say of the ICE and DTLS of their transports.
      Note(t, i, text, isOurs) ==
        LET wire == got.list[i]
            media == text.media[i]
            ice == Slots(t, wire).ice
            name == SdpOf(text, media, N("ice-ufrag"))
            given == [name |-> name, password |-> SdpOf(text, media, N("ice-pwd"))]
            now == Slots(t, ice)
            before == IF isOurs THEN now.own ELSE now.other
            isNew == IF before = Absent THEN TRUE ELSE before.name # name
            heads == {k \in 1..(i - 1) : got.list[k] = wire}
            s1 == IF ~isNew THEN t ELSE SetSlots(t, ice, IF isOurs THEN [own |-> given, locals |-> <<>>, gathering |-> N("new")] ELSE [other |-> given, remotes |-> <<>>, isEnded |-> FALSE])
            role == IF now.role # N("unknown") THEN now.role ELSE IF (type = N("offer")) = isLocal THEN N("controlling") ELSE N("controlled")
        IN IF wire = Null THEN t ELSE IF heads # {} \/ name = Absent THEN t
           ELSE SetSlots(SetSlots(s1, ice, [role |-> role]), wire, IF isOurs THEN [setup |-> SdpOf(text, media, N("setup"))] ELSE [print |-> SdpFingerprint(text, media), theirs |-> SdpOf(text, media, N("setup"))])
      noted == WebFold(LAMBDA t, i : Note(t, i, parsed, isLocal), got.s, [i \in DOMAIN parsed.media |-> i])
      \* The transports that an answer makes learn what the offer said.
      offer == PeerParsed(s, PeerOr(Slots(s, this).pendingRemote, Slots(s, this).currentRemote))
      whole == IF ~isLocal \/ type = N("offer") THEN noted ELSE WebFold(LAMBDA t, i : Note(t, i, offer, FALSE), noted, [i \in DOMAIN parsed.media |-> i])
  IN SetSlots(whole, this, [wires |-> got.list])
PeerSet(s, this, task, isLocal) ==
  LET slots == Slots(s, this)
      type == task.type
      parsed == SdpParse(task.sdp)
      fault == PeerFault(s, this, type, parsed, isLocal)
      bad == PeerSyntax(s, parsed.badLine)
      isLast == type = N("answer")
      isOffer == type = N("offer")
      kept == IF slots.saved = Absent THEN PeerKeep(s, this) ELSE slots.saved
      made == PeerDescription(SetSlots(s, this, [saved |-> kept]), type, task.sdp)
      fields == CASE isLast /\ isLocal -> [currentLocal |-> made.v, currentRemote |-> slots.pendingRemote]
                  [] isLast -> [currentRemote |-> made.v, currentLocal |-> slots.pendingLocal]
                  [] OTHER -> IF isLocal THEN [pendingLocal |-> made.v] ELSE [pendingRemote |-> made.v]
      signaling == CASE isLast -> N("stable") [] isOffer -> IF isLocal THEN N("have-local-offer") ELSE N("have-remote-offer") [] OTHER -> IF isLocal THEN N("have-local-pranswer") ELSE N("have-remote-pranswer")
      \* The transceivers of the sections, one section at a time.
      Step(got, i) ==
        LET media == parsed.media[i]
            said == SdpDirection(parsed, media)
            way == IF isLocal THEN said ELSE SdpReversed(said)
            mid == IF SdpMid(media) = Absent THEN PeerFree({SdpMid(parsed.media[k]) : k \in DOMAIN parsed.media} \cup {got.sections[k].mid : k \in DOMAIN got.sections}) ELSE SdpMid(media)
            section == [mid |-> mid, kind |-> media.kind, isRejected |-> SdpIsRejected(media)]
            by == SelectSeq(Slots(got.s, this).transceivers, LAMBDA one : Slots(got.s, one).jsep = mid)
            isNew == PeerOwner(got.s, this, i) = Null
            owner == IF isNew THEN IF by = <<>> THEN Null ELSE by[1] ELSE PeerOwner(got.s, this, i)
            met == IF isLocal THEN [s |-> got.s, v |-> owner] ELSE PeerMeet(got.s, this, media, said, i)
            one == met.v
            own == Slots(met.s, one)
            sender == Slots(met.s, own.sender)
            mapped == SetSlots(met.s, one, [index |-> i, mid |-> mid, jsep |-> mid, codecs |-> SdpCodecs(media)])
            asked == SdpLayers(media, IF isLocal THEN N("send") ELSE N("recv"))
            layers == SelectSeq(sender.encodings, LAMBDA encoding : "rid" \in DOMAIN encoding /\ (IF "rid" \in DOMAIN encoding THEN encoding["rid"].value \in Range(asked) ELSE FALSE))
            cut == IF Len(sender.encodings) < 2 THEN sender.encodings ELSE IF layers = <<>> THEN <<[name \in DOMAIN sender.encodings[1] \ {"rid"} |-> sender.encodings[1][name]]>> ELSE layers
            sent == IF isOffer THEN mapped ELSE SetSlots(SetSlots(mapped, own.sender, [encodings |-> cut, last |-> Absent, codecs |-> IF SdpSends(way) THEN SdpCodecs(media) ELSE <<>>]), one, [current |-> way, wasSending |-> own.wasSending \/ SdpSends(way)])
            heard == PeerHears([got EXCEPT !.s = sent], this, one, way, IF ~SdpReceives(way) THEN <<>> ELSE IF SdpHas(media.lines, N("msid")) THEN SdpStreams(media) ELSE <<slots.cname>>)
            quiet == IF isOffer \/ SdpReceives(way) THEN [got EXCEPT !.s = sent] ELSE PeerHears([got EXCEPT !.s = sent], this, one, way, <<>>)
            next == IF isLocal THEN quiet ELSE heard
            told == IF ~isLocal \/ isOffer THEN next ELSE [next EXCEPT !.s = SetSlots(@, one, [fired |-> way])]
            ended == IF ~isLocal /\ SdpIsRejected(media) /\ ~own.isStopped THEN [told EXCEPT !.s = PeerHalt(@, one)] ELSE told
            done == IF SdpIsData(media) \/ media.kind \notin {N("audio"), N("video")} THEN got ELSE IF one = Null \/ (isLocal /\ SdpIsRejected(media)) THEN got ELSE IF own.isStopped /\ ~isNew THEN got ELSE ended
        IN [done EXCEPT !.sections = Append(@, section)]
      got == WebFold(Step, [s |-> made.s, sections |-> <<>>, adds |-> <<>>, drops |-> <<>>, mutes |-> <<>>, tracks |-> <<>>], [i \in DOMAIN parsed.media |-> i])
      wired == PeerWired(SetSlots(got.s, this, [sections |-> got.sections, isOfferer |-> IF isOffer THEN isLocal ELSE slots.isOfferer, signaling |-> signaling] @@ fields), this, parsed, type, isLocal)
      names == {SdpOf(parsed, parsed.media[i], N("ice-ufrag")) : i \in DOMAIN parsed.media}
      local == IF isLocal THEN parsed ELSE PeerParsed(s, slots.pendingLocal)
      mine == {SdpOf(local, local.media[i], N("ice-ufrag")) : i \in DOMAIN local.media}
      isReplaced == isLast /\ slots.replaced \cap mine = {}
      iced == SetSlots(wired, this, (IF isReplaced THEN [replaced |-> {}] ELSE <<>>) @@ (IF isLast THEN [pendingLocal |-> Null, pendingRemote |-> Null, lastOffer |-> <<>>, lastAnswer |-> <<>>, saved |-> Absent] ELSE <<>>))
      first == SelectSeq(parsed.media, LAMBDA media : ~SdpIsRejected(media) /\ SdpOf(parsed, media, N("ice-ufrag")) # Absent)
      named == IF ~isLocal \/ first = <<>> THEN iced ELSE SetSlots(iced, this, [ice |-> [name |-> SdpOf(parsed, first[1], N("ice-ufrag")), password |-> SdpOf(parsed, first[1], N("ice-pwd"))]])
      \* A rejected section's stopped transceiver goes and is associated no more, and so do the transports that nothing uses.
      Stays(one) == LET own == Slots(named, one) IN ~(own.isStopped /\ own.index \in DOMAIN got.sections /\ (IF own.index \in DOMAIN got.sections THEN got.sections[own.index].isRejected ELSE FALSE))
      left == SelectSeq(Slots(named, this).transceivers, LAMBDA one : ~Stays(one))
      freed == WebFold(LAMBDA t, one : SetSlots(t, one, [mid |-> Absent, jsep |-> Absent]), named, left)
      stayed == IF ~isLast THEN named ELSE SetSlots(freed, this, [transceivers |-> SelectSeq(Slots(named, this).transceivers, Stays), isNeeded |-> FALSE])
      gone == IF ~isLast THEN <<>> ELSE SelectSeq(slots.wires \o kept.wires, LAMBDA wire : wire # Null /\ wire \notin Range(Slots(named, this).wires))
      shut == PeerShut(stayed, this, gone)
      tied == ChannelsSet(shut, this, parsed, type)
      heardAll == IF isLocal /\ isOffer THEN tied ELSE PeerGiven(tied, this, IF isLocal THEN PeerParsed(s, PeerOr(slots.pendingRemote, slots.currentRemote)) ELSE parsed)
      updated == IF isLast THEN PeerUpdate(heardAll, this) ELSE heardAll
      told == PeerTell(PeerRefresh(updated, this, <<>>), this, got, signaling # slots.signaling)
      begun == PeerStream(PeerBegin(told, this), this)
  IN CASE fault = "syntax" -> PeerDone(bad.s, this, FALSE, bad.v)
       [] fault # "none" -> PeerRefuse(s, this, fault)
       [] type = N("rollback") -> PeerDone(PeerUpdate(PeerRollback(s, this), this), this, TRUE, Undefined)
       [] OTHER -> PeerDone(IF Slots(told, this).isClosed THEN told ELSE begun, this, TRUE, Undefined)

\* Closing (§4.4.1.8).
RTCPeerConnection_close(s, this, a) ==
  LET slots == Slots(s, this)
      wires == SelectSeq(slots.wires, LAMBDA wire : wire # Null)
      Halt(t, one) == IF Slots(t, one).isStopped THEN t ELSE PeerHaltBy(t, one, FALSE)
      Close(t, wire) ==
        LET other == PeerAcross(t, wire)
            s1 == SetSlots(SetSlots(t, wire, [state |-> N("closed")]), Slots(t, wire).ice, [state |-> N("closed")])
        IN IF other = Null THEN s1 ELSE PeerLater(s1, Slots(t, other).peer, 2, [step |-> "gone", wire |-> other, name |-> Slots(t, Slots(t, wire).ice).own.name])
      s1 == WebFold(Halt, s, slots.transceivers)
      s2 == WebFold(Close, ChannelsLost(s1, this), wires)
      s3 == SetSlots(s2, this, [isClosed |-> TRUE, signaling |-> N("closed"), iceState |-> N("closed"), connection |-> N("closed")])
  IN Ok(IF slots.isClosed THEN s ELSE SetWebState(s3, [peers |-> SelectSeq(WebState(s3).peers, LAMBDA one : one # this)]), Undefined)
