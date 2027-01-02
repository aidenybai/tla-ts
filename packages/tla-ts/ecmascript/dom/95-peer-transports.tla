\* The transports of peer connections (WebRTC §5.5 and §5.6) and their ICE candidates (§4.8). An RTCDtlsTransport's slots are peer, ice, state, certificates (those of the other side), setup and
\* theirs (the DTLS roles that each description asked for) print (the other side's fingerprint) and mate (the one that it last joined). An RTCIceTransport's are wire, state, gathering, role, locals, remotes, pair, isEnded, and own and
\* other, the credentials of both sides or Absent.
PeerWire(s, this) ==
  LET ice == WebAlloc(s, "RTCIceTransport", [state |-> N("new"), gathering |-> N("new"), role |-> N("unknown"), locals |-> <<>>, remotes |-> <<>>, pair |-> Null, isEnded |-> FALSE, own |-> Absent, other |-> Absent, changes |-> 0])
      wire == WebAlloc(ice.s, "RTCDtlsTransport", [peer |-> this, ice |-> ice.v, state |-> N("new"), certificates |-> <<>>, setup |-> Absent, theirs |-> Absent, print |-> Absent, mate |-> Null])
  IN [s |-> SetSlots(wire.s, ice.v, [wire |-> wire.v]), v |-> wire.v]
RTCDtlsTransport_get_iceTransport(s, this) == Ok(s, Slots(s, this).ice)
RTCDtlsTransport_get_state(s, this) == Ok(s, Str(Slots(s, this).state))
RTCDtlsTransport_getRemoteCertificates(s, this, a) ==
  LET Step(got, der) == LET made == StreamBufferOf(got.s, der) IN [s |-> made.s, list |-> Append(got.list, made.v)]
      made == WebFold(Step, [s |-> s, list |-> <<>>], Slots(s, this).certificates)
  IN CreateArrayFromList(made.s, made.list)
RTCIceTransport_get_role(s, this) == Ok(s, Str(Slots(s, this).role))
RTCIceTransport_get_component(s, this) == Ok(s, SV("rtp"))
RTCIceTransport_get_state(s, this) == Ok(s, Str(Slots(s, this).state))
RTCIceTransport_get_gatheringState(s, this) == Ok(s, Str(Slots(s, this).gathering))
RTCIceTransport_getLocalCandidates(s, this, a) == CreateArrayFromList(s, Slots(s, this).locals)
RTCIceTransport_getRemoteCandidates(s, this, a) == CreateArrayFromList(s, Slots(s, this).remotes)
RTCIceTransport_getSelectedCandidatePair(s, this, a) == Ok(s, Slots(s, this).pair)
PeerParameters(s, given) ==
  LET made == WebOfDictionary(s, "RTCIceParameters", [usernameFragment |-> Str(given.name), password |-> Str(given.password)]) IN IF given = Absent THEN Ok(s, Null) ELSE Ok(made.s, made.v)
RTCIceTransport_getLocalParameters(s, this, a) == PeerParameters(s, Slots(s, this).own)
RTCIceTransport_getRemoteParameters(s, this, a) == PeerParameters(s, Slots(s, this).other)
RTCIceCandidatePair_get_local(s, this) == Ok(s, Slots(s, this).local)
RTCIceCandidatePair_get_remote(s, this) == Ok(s, Slots(s, this).remote)

\* Candidates.
PeerCandidate(s, text, mid, index, name, relay, url) ==
  WebAlloc(s, "RTCIceCandidate", [candidate |-> text, mid |-> mid, index |-> index, name |-> name, relay |-> relay, url |-> url, read |-> SdpCandidate(text)])
RTCIceCandidate_new(s, this, a) ==
  LET given == a[1]
      text == given["candidate"].value
      read == SdpCandidate(IF FetchStarts(text, N("a=")) THEN WebFrom(text, 3) ELSE text)
      name == IF given["usernameFragment"] = Null /\ read # Absent THEN IF read.name = Absent THEN Null ELSE Str(read.name) ELSE given["usernameFragment"]
  IN IF given["sdpMid"] = Null /\ given["sdpMLineIndex"] = Null THEN ThrowTypeError(s)
     ELSE Ok(SetSlots(s, this, [candidate |-> text, mid |-> given["sdpMid"], index |-> given["sdpMLineIndex"], name |-> name, relay |-> given["relayProtocol"], url |-> given["url"], read |-> read]), this)
CandidateRead(s, this, Of(_)) == LET read == Slots(s, this).read IN Ok(s, IF read = Absent THEN Null ELSE Of(read))
CandidateOr(units) == IF units = Absent THEN Null ELSE Str(units)
RTCIceCandidate_get_candidate(s, this) == Ok(s, Str(Slots(s, this).candidate))
RTCIceCandidate_get_sdpMid(s, this) == Ok(s, Slots(s, this).mid)
RTCIceCandidate_get_sdpMLineIndex(s, this) == Ok(s, Slots(s, this).index)
RTCIceCandidate_get_usernameFragment(s, this) == Ok(s, Slots(s, this).name)
RTCIceCandidate_get_relayProtocol(s, this) == Ok(s, Slots(s, this).relay)
RTCIceCandidate_get_url(s, this) == Ok(s, Slots(s, this).url)
RTCIceCandidate_get_foundation(s, this) == CandidateRead(s, this, LAMBDA read : Str(read.foundation))
RTCIceCandidate_get_component(s, this) == CandidateRead(s, this, LAMBDA read : IF read.component = 1 THEN SV("rtp") ELSE IF read.component = 2 THEN SV("rtcp") ELSE Null)
RTCIceCandidate_get_priority(s, this) == CandidateRead(s, this, LAMBDA read : Num(read.priority))
RTCIceCandidate_get_address(s, this) == CandidateRead(s, this, LAMBDA read : Str(read.address))
RTCIceCandidate_get_protocol(s, this) == CandidateRead(s, this, LAMBDA read : Str(read.protocol))
RTCIceCandidate_get_port(s, this) == CandidateRead(s, this, LAMBDA read : IntV(read.port))
RTCIceCandidate_get_type(s, this) == CandidateRead(s, this, LAMBDA read : Str(read.type))
RTCIceCandidate_get_tcpType(s, this) == CandidateRead(s, this, LAMBDA read : IF read.protocol = N("udp") THEN Null ELSE CandidateOr(read.tcpType))
RTCIceCandidate_get_relatedAddress(s, this) == CandidateRead(s, this, LAMBDA read : CandidateOr(read.relatedAddress))
RTCIceCandidate_get_relatedPort(s, this) == CandidateRead(s, this, LAMBDA read : IF read.relatedPort = Absent THEN Null ELSE IntV(read.relatedPort))
RTCIceCandidate_toJSON(s, this, a) ==
  LET slots == Slots(s, this)
      made == WebOfDictionary(s, "RTCIceCandidateInit", [candidate |-> Str(slots.candidate), sdpMid |-> slots.mid, sdpMLineIndex |-> slots.index, usernameFragment |-> slots.name])
  IN Ok(made.s, made.v)

\* The states of a connection, which those of its transports make up (§4.3.3).
PeerWires(s, this) == LET wires == Slots(s, this).wires IN SelectSeq([i \in DOMAIN wires |-> IF \E k \in 1..(i - 1) : wires[k] = wires[i] THEN Null ELSE wires[i]], LAMBDA wire : wire # Null)
PeerStates(s, this) ==
  LET wires == PeerWires(s, this)
      ice == {Slots(s, Slots(s, wires[i]).ice).state : i \in DOMAIN wires}
      found == {Slots(s, Slots(s, wires[i]).ice).gathering : i \in DOMAIN wires}
      dtls == {Slots(s, wires[i]).state : i \in DOMAIN wires}
      isNew == ice \subseteq {N("new"), N("closed")}
  IN [iceState |-> CASE N("failed") \in ice -> N("failed") [] N("disconnected") \in ice -> N("disconnected") [] isNew -> N("new") [] ice \cap {N("new"), N("checking")} # {} -> N("checking")
                     [] ice \subseteq {N("completed"), N("closed")} -> N("completed") [] OTHER -> N("connected"),
      gathering |-> IF N("gathering") \in found THEN N("gathering") ELSE IF found = {N("complete")} THEN N("complete") ELSE N("new"),
      connection |-> CASE N("failed") \in ice \cup dtls -> N("failed") [] N("disconnected") \in ice -> N("disconnected") [] isNew /\ dtls \subseteq {N("new"), N("closed")} -> N("new")
                       [] (ice \cup dtls) \cap {N("new"), N("checking"), N("connecting")} # {} -> N("connecting") [] OTHER -> N("connected")]
\* Takes the states over and tells of them, after the events of the transports whose own states changed, each <<transport, type>>.
PeerRefresh(s, this, told) ==
  LET old == Slots(s, this)
      new == PeerStates(s, this)
      Tell(t, one) == WebFire(t, one[1], one[2]).s
      When(isChanged, type) == IF isChanged THEN <<<<this, type>>>> ELSE <<>>
  IN IF old.isClosed THEN s
     ELSE WebFold(Tell, SetSlots(s, this, new), told \o When(old.gathering # new.gathering, N("icegatheringstatechange")) \o When(old.iceState # new.iceState, N("iceconnectionstatechange"))
                                                \o When(old.connection # new.connection, N("connectionstatechange")))
\* Closes the transports that nothing uses any longer.
PeerShut(s, this, wires) ==
  LET Shut(t, wire) == SetSlots(SetSlots(t, wire, [state |-> N("closed")]), Slots(t, wire).ice, [state |-> N("closed")])
      live == SelectSeq([i \in DOMAIN wires |-> IF \E k \in 1..(i - 1) : wires[k] = wires[i] THEN Null ELSE wires[i]], LAMBDA wire : IF wire = Null THEN FALSE ELSE Slots(s, wire).state # N("closed"))
      Tell(t, wire) == WebFire(WebFire(t, wire, N("statechange")).s, Slots(t, wire).ice, N("statechange")).s
  IN WebFold(Tell, WebFold(Shut, s, live), live)

\* Gathers the candidates of the transports that have credentials, and lets those join that can.
PeerBegin(s, this) ==
  LET slots == Slots(s, this)
      Of(wire) == Slots(s, Slots(s, wire).ice)
      waits == SelectSeq(PeerWires(s, this), LAMBDA wire : Of(wire).gathering = N("new") /\ Of(wire).own # Absent)
  IN PeerMatch(IF waits = <<>> THEN s ELSE PeerLater(s, this, 0, [step |-> "gather", wires |-> waits]), this)
PeerGathers(s, this, task) ==
  LET slots == Slots(s, this)
      live == SelectSeq(task.wires, LAMBDA wire : wire \in Range(slots.wires))
      wire == live[1]
      ice == Slots(s, wire).ice
      index == CHOOSE i \in DOMAIN slots.wires : slots.wires[i] = wire /\ \A k \in 1..(i - 1) : slots.wires[k] # wire
      mid == slots.sections[index].mid
      name == Slots(s, ice).own.name
      place == CaptureUuid(s)
      port == WebNextId(place.s)
      text == N("candidate:1 1 udp 2122260223 ") \o place.v \o N(".local ") \o IntUnits(50000 + (port.v % 10000)) \o N(" typ host generation 0 ufrag ") \o name \o N(" network-id 1")
      Made(t, units) == PeerCandidate(t, units, Str(mid), IntV(index - 1), Str(name), Null, Null)
      found == Made(port.s, text)
      kept == PeerNote(SetSlots(found.s, ice, [locals |-> Append(Slots(found.s, ice).locals, found.v)]), this, TRUE, <<index>>, name, text)
      last == Made(s, <<>>)
      Offer(t, candidate) == WebFireWith(t, this, "RTCPeerConnectionIceEvent", N("icecandidate"), [candidate |-> candidate]).s
      begun == WebFold(LAMBDA t, one : SetSlots(t, Slots(t, one).ice, [gathering |-> N("gathering")]), s, live)
      ended == PeerNote(SetSlots(last.s, ice, [gathering |-> N("complete")]), this, TRUE, <<index>>, name, N("end-of-candidates"))
      done == PeerRefresh(Offer(ended, last.v), this, <<<<ice, N("gatheringstatechange")>>>>)
      rest == IF Len(live) > 1 THEN PeerLater(done, this, 0, [step |-> "found", wires |-> Tail(live)]) ELSE done
      isBarred == slots.config["iceTransportPolicy"] = SV("relay")
  IN IF live = <<>> THEN s
     ELSE CASE task.step = "gather" -> PeerLater(PeerRefresh(begun, this, [i \in DOMAIN live |-> <<Slots(s, live[i]).ice, N("gatheringstatechange")>>]), this, 0, [step |-> "found", wires |-> live])
            [] task.step = "found" -> IF isBarred THEN PeerLater(s, this, 0, [step |-> "gathered", wires |-> live]) ELSE PeerLater(PeerMatch(Offer(kept, found.v), this), this, 1, [step |-> "gathered", wires |-> live])
            [] OTHER -> IF Slots(rest, this).gathering = N("complete") /\ slots.gathering # N("complete") THEN Offer(rest, Null) ELSE rest
\* Writes a candidate into the descriptions of one side that have its credentials.
PeerNote(s, this, isLocal, indexes, name, text) ==
  LET slots == Slots(s, this)
      Noted(t, description) ==
        LET old == Slots(t, description)
            parsed == SdpParse(old.sdp)
            IsOf(i) == i \in Range(indexes) /\ ~SdpIsRejected(parsed.media[i]) /\ (name = Absent \/ SdpOf(parsed, parsed.media[i], N("ice-ufrag")) = name)
            isOf == \E i \in DOMAIN parsed.media : IsOf(i)
            line == IF FetchStarts(text, N("a=")) THEN WebFrom(text, 3) ELSE text
            made == PeerDescription(t, old.type, SdpWrite([parsed EXCEPT !.media = [i \in DOMAIN @ |-> IF IsOf(i) THEN [@[i] EXCEPT !.lines = Append(@, line)] ELSE @[i]]]))
        IN IF description = Null THEN [s |-> t, v |-> Null] ELSE IF isOf THEN made ELSE [s |-> t, v |-> description]
      current == Noted(s, IF isLocal THEN slots.currentLocal ELSE slots.currentRemote)
      pending == Noted(current.s, IF isLocal THEN slots.pendingLocal ELSE slots.pendingRemote)
  IN SetSlots(pending.s, this, IF isLocal THEN [currentLocal |-> current.v, pendingLocal |-> pending.v] ELSE [currentRemote |-> current.v, pendingRemote |-> pending.v])

\* Candidates of the other side (§4.4.1.6), from a script or from a description.
RTCPeerConnection_addIceCandidate(s, this, a) ==
  LET given == a[1]
      r == IF given["candidate"].value # <<>> /\ given["sdpMid"] = Null /\ given["sdpMLineIndex"] = Null THEN ThrowTypeError(s) ELSE PeerChain(s, this, [step |-> "candidate", type |-> Absent, given |-> given])
  IN IF Len(a) > 1 THEN PeerCalls(s, r, "VoidFunction", a[2], a[3]) ELSE r
PeerHear(s, this, entry) ==
  LET slots == Slots(s, this)
      given == entry.given
      remote == PeerOr(slots.pendingRemote, slots.currentRemote)
      parsed == PeerParsed(s, remote)
      old == PeerParsed(s, slots.currentRemote)
      \* A section without a mid has the one of its transceiver (RFC 9429 §3.5.2.1).
      MidAt(i) == LET mid == SdpMid(parsed.media[i])
                      of == PeerOwner(s, this, i)
                  IN IF mid = Absent /\ of # Null THEN Slots(s, of).mid ELSE mid
      named == SelectSeq([i \in DOMAIN parsed.media |-> i], LAMBDA i : IF given["sdpMid"] = Null THEN FALSE ELSE MidAt(i) = given["sdpMid"].value)
      index == IF given["sdpMid"] # Null THEN IF named = <<>> THEN 0 ELSE named[1] ELSE IF given["sdpMLineIndex"] = Null THEN -1 ELSE NumToInt(given["sdpMLineIndex"].value) + 1
      owner == IF index > 0 THEN PeerOwner(s, this, index) ELSE Null
      Names(one) == {SdpOf(one, one.media[i], N("ice-ufrag")) : i \in IF index > 0 THEN {index} \cap DOMAIN one.media ELSE DOMAIN one.media}
      name == IF given["usernameFragment"] = Null THEN Absent ELSE given["usernameFragment"].value
      text == given["candidate"].value
      isGood == text = <<>> \/ SdpCandidate(IF FetchStarts(text, N("a=")) THEN WebFrom(text, 3) ELSE text) # Absent
      latest == IF name # Absent THEN name ELSE IF index > 0 THEN SdpOf(parsed, parsed.media[index], N("ice-ufrag")) ELSE Absent
  IN CASE remote = Null -> PeerRefuse(s, this, "InvalidStateError")
       [] index = 0 \/ index > Len(parsed.media) -> PeerRefuse(s, this, "OperationError")
       [] (IF owner = Null THEN FALSE ELSE Slots(s, owner).isStopped) -> PeerDone(s, this, TRUE, Undefined)
       [] name # Absent /\ name \notin Names(parsed) \cup Names(old) -> PeerRefuse(s, this, "OperationError")
       [] ~isGood -> PeerRefuse(s, this, "OperationError")
       [] OTHER -> PeerLater(s, this, 0, [step |-> "heard", indexes |-> IF index > 0 THEN <<index>> ELSE [i \in DOMAIN parsed.media |-> i], name |-> latest, text |-> text])
PeerHeard(s, this, task) ==
  LET noted == PeerNote(s, this, FALSE, task.indexes, task.name, IF task.text = <<>> THEN N("end-of-candidates") ELSE task.text)
      Take(t, index) == PeerTake(t, this, index, task.text, task.name)
  IN PeerDone(PeerMatch(WebFold(Take, noted, task.indexes), this), this, TRUE, Undefined)
\* Gives a candidate to the transport of a section, whose credentials it may still wait for.
PeerTake(s, this, index, text, name) ==
  LET slots == Slots(s, this)
      wire == IF index \in DOMAIN slots.wires THEN slots.wires[index] ELSE Null
      ice == IF wire = Null THEN Null ELSE Slots(s, wire).ice
      own == Slots(s, ice)
      made == PeerCandidate(s, text, Str(slots.sections[index].mid), IntV(index - 1), IF name = Absent THEN Null ELSE Str(name), Null, Null)
      isOther == IF ice = Null THEN TRUE ELSE IF own.other = Absent \/ name = Absent THEN FALSE ELSE own.other.name # name
  IN IF isOther THEN s ELSE IF text = <<>> THEN SetSlots(s, ice, [isEnded |-> TRUE])
     ELSE IF SdpCandidate(text) = Absent \/ \E i \in DOMAIN own.remotes : Slots(s, own.remotes[i]).candidate = text THEN s ELSE SetSlots(made.s, ice, [remotes |-> Append(own.remotes, made.v)])
\* The candidates in the lines of the remote descriptions.
PeerGiven(s, this, parsed) ==
  LET Of(i) == LET media == parsed.media[i] IN
               [k \in DOMAIN SdpAll(media.lines, N("candidate")) |-> [index |-> i, text |-> N("candidate:") \o SdpAll(media.lines, N("candidate"))[k], name |-> SdpOf(parsed, media, N("ice-ufrag"))]]
  IN WebFold(LAMBDA t, one : PeerTake(t, this, one.index, one.text, one.name), s, ConcatMap([i \in DOMAIN parsed.media |-> i], Of))

\* The transport at the other end, or Null.
PeerPlace(s, this, wire) == LET wires == Slots(s, this).wires IN CHOOSE i \in DOMAIN wires : wires[i] = wire /\ \A k \in 1..(i - 1) : wires[k] # wire
PeerAcross(s, wire) ==
  LET this == Slots(s, wire).peer
      ice == Slots(s, Slots(s, wire).ice)
      IsOther(peer, other) ==
        LET far == Slots(s, Slots(s, other).ice) IN
        IF far.own = Absent \/ far.other = Absent THEN FALSE ELSE far.own.name = ice.other.name /\ far.other.name = ice.own.name
      Of(peer) == IF peer = this THEN <<>> ELSE SelectSeq(PeerWires(s, peer), LAMBDA other : IsOther(peer, other))
      found == IF ice.own = Absent \/ ice.other = Absent \/ wire \notin Range(Slots(s, this).wires) THEN <<>> ELSE ConcatMap(WebState(s).peers, Of)
      \* Without BUNDLE, the sections of a connection share its credentials.
      level == SelectSeq(found, LAMBDA other : PeerPlace(s, Slots(s, other).peer, other) = PeerPlace(s, this, wire))
  IN IF found = <<>> THEN Null ELSE IF level = <<>> THEN found[1] ELSE level[1]
\* Lets the transports of a connection start that have someone to reach.
PeerMatch(s, this) ==
  LET Of(wire) == Slots(s, Slots(s, wire).ice)
      Go(t, wire) ==
        LET other == PeerAcross(t, wire)
            isTold == Len(Of(wire).remotes) > 0 \/ (IF other = Null THEN FALSE ELSE Len(Slots(t, Slots(t, other).ice).remotes) > 0)
            checked == IF Of(wire).state = N("new") /\ isTold THEN PeerLater(t, this, 0, [step |-> "check", wire |-> wire]) ELSE t
        IN IF Of(wire).state \in {N("closed"), N("failed")} \/ (other # Null /\ other = Slots(t, wire).mate) THEN t ELSE IF other = Null \/ ~isTold THEN checked ELSE PeerLater(checked, this, 2, [step |-> "join", wire |-> wire])
  IN WebFold(Go, s, SelectSeq(PeerWires(s, this), LAMBDA wire : Of(wire).own # Absent /\ Of(wire).other # Absent))
PeerJoins(s, this, task) ==
  LET wire == task.wire
      slots == Slots(s, wire)
      ice == Slots(s, slots.ice)
      other == PeerAcross(s, wire)
      far == Slots(s, other)
      near == Slots(s, far.ice)
      peer == far.peer
      Turned(t, w1, fields) == SetSlots(t, Slots(t, w1).ice, fields)
      Ice(t, w1, state) ==
        IF Slots(t, Slots(t, w1).ice).state = state THEN t ELSE FeedIn(t, w1, LAMBDA u : PeerRefresh(Turned(u, w1, [state |-> state]), Slots(u, w1).peer, <<<<Slots(u, w1).ice, N("statechange")>>>>))
      Dtls(t, w1, state) == IF Slots(t, w1).state = state THEN t ELSE FeedIn(t, w1, LAMBDA u : PeerRefresh(SetSlots(u, w1, [state |-> state]), Slots(u, w1).peer, <<<<w1, N("statechange")>>>>))
      \* A side that wasn't told of the other's candidate learns of it from the checks that come from it.
      Paired(t, w1, w2) ==
        LET own == Slots(t, Slots(t, w1).ice)
            theirs == Slots(t, Slots(t, w2).ice)
            seen == IF theirs.locals = <<>> THEN Null ELSE theirs.locals[1]
            from == Slots(t, seen)
            heard == WebAlloc(t, "RTCIceCandidate", [from EXCEPT !.read = [@ EXCEPT !.type = N("prflx")]])
            known == IF own.remotes = <<>> THEN heard ELSE [s |-> t, v |-> own.remotes[1]]
            pair == WebAlloc(known.s, "RTCIceCandidatePair", [local |-> own.locals[1], remote |-> known.v])
        IN IF own.locals = <<>> \/ (own.remotes = <<>> /\ seen = Null) THEN t
           ELSE FeedIn(SetSlots(pair.s, Slots(t, w1).ice, [pair |-> pair.v, changes |-> own.changes + 1]), w1, LAMBDA u : WebFire(u, Slots(u, w1).ice, N("selectedcandidatepairchange")).s)
      PrintOf(one) == Slots(s, Slots(s, one).certificate).print
      isTrue == slots.print.value = PrintOf(peer) /\ far.print.value = PrintOf(this)
      ends == <<wire, other>>
      checked == WebFold(LAMBDA t, w1 : IF Slots(t, Slots(t, w1).ice).state = N("new") THEN Ice(t, w1, N("checking")) ELSE t, s, ends)
      paired == Paired(Paired(checked, wire, other), other, wire)
      mated == SetSlots(SetSlots(paired, wire, [mate |-> other]), other, [mate |-> wire])
      \* A transport that moves to another peer stays connected.
      joined == WebFold(LAMBDA t, w1 : LET up == Ice(t, w1, N("connected")) IN IF Slots(up, w1).state = N("new") THEN Dtls(up, w1, N("connecting")) ELSE up, mated, ends)
      shown == SetSlots(SetSlots(s, wire, [certificates |-> <<Slots(s, Slots(s, peer).certificate).der>>]), other, [certificates |-> <<Slots(s, Slots(s, this).certificate).der>>])
      secured == Dtls(Dtls(shown, wire, N("connected")), other, N("connected"))
      failed == WebFold(LAMBDA t, w1 : Dtls(t, w1, N("failed")), s, ends)
  IN CASE wire \notin Range(Slots(s, this).wires) -> s
       [] task.step = "check" -> IF ice.state = N("new") THEN Ice(s, wire, N("checking")) ELSE s
       [] other = Null -> s
       [] task.step = "join" -> IF slots.mate # other /\ {ice.state, near.state} \cap {N("closed"), N("failed")} = {} THEN PeerLater(joined, this, 1, [step |-> "secure", wire |-> wire]) ELSE s
       [] task.step = "secure" -> IF slots.mate # other \/ {slots.state, far.state} \cap {N("closed"), N("failed")} # {} THEN s ELSE IF isTrue THEN PeerStream(PeerStream(PeerLater(secured, this, 1, [step |-> "ready", wire |-> wire]), this), peer) ELSE failed
       [] OTHER -> ChannelsReady(ChannelsReady(s, this, wire), peer, other)
\* The other side, whose ICE name is task.name, closed its connection. A transport that has moved to another peer doesn't mind.
PeerGone(s, this, task) ==
  LET wire == task.wire
      ice == Slots(s, wire).ice
      closed == SetSlots(s, wire, [state |-> N("closed")])
      s1 == PeerRefresh(ChannelsBroken(closed, this, wire), this, <<<<wire, N("statechange")>>>>)
  IN IF Slots(s, ice).other.name # task.name THEN s ELSE IF Slots(s, wire).state = N("closed") THEN IF Slots(s, ice).state \in {N("connected"), N("completed")} THEN PeerRefresh(SetSlots(s, ice, [state |-> N("disconnected")]), this, <<<<ice, N("statechange")>>>>) ELSE s
     ELSE PeerLater(s1, this, 3000, task)
