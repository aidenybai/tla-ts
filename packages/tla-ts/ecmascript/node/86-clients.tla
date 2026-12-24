\* The client's half of a TLS handshake (OpenSSL's statem_clnt.c and extensions_clnt.c).
TlsRetryRandom == DigestOf("SHA-256", N("HelloRetryRequest"))
\* Starts a handshake, the first one or a later one.
TlsBegin(r) ==
  LET ssl == r.ssl
      limits == TlsVersionLimits(ssl.tls)
      began == TlsTell([r EXCEPT !.ssl.state = IF ssl.isServer THEN "read" ELSE "hello", !.ssl.expects = {1}, !.ssl.transcript = <<>>, !.ssl.retry = "none", !.ssl.isHit = FALSE, !.ssl.asks = 0, !.ssl.group = 0, !.ssl.shares = <<>>, !.ssl.nextWays = <<>>,
                                 !.ssl.isAppAllowed = ~ssl.isFirst, !.ssl.cookie = <<>>, !.ssl.suite = IF ssl.isFirst THEN Absent ELSE @], "start", Absent)
      Fits(suite) == suite.min <= limits[2] /\ TlsSuiteMax(suite) >= limits[2] /\ ~TlsSuiteIsOff([ssl EXCEPT !.hasPsk = TRUE], suite, limits[1], limits[2])
      suites == TlsSuites(ssl.tls)
  IN IF limits = Absent THEN TlsFail(began, 70, "NO_PROTOCOLS_AVAILABLE", N("tls_setup_handshake"), N("statem/statem_lib.c:155"))
     ELSE IF ssl.isServer /\ ~(\E i \in DOMAIN suites : Fits(suites[i])) THEN TlsFailWith(began, 40, "NO_CIPHERS_AVAILABLE", N("tls_setup_handshake"), N("statem/statem_lib.c:216"), N("No ciphers enabled for max supported SSL/TLS version")) ELSE began

\* The client's hello.
TlsUsesCurves(ssl, limits) ==
  LET ids == TlsGroupIds(ssl.tls) IN
  (\E i \in DOMAIN ssl.suites : TlsIsCurved(ssl.suites[i]) \/ ssl.suites[i].auth = "ECDSA" \/ ssl.suites[i].min = 772) /\ \E i \in DOMAIN ids : ids[i] < 256 /\ TlsGroupFits(ids[i], limits[1], limits[2]) /\ TlsGroupIsAllowed(ssl.tls, ids[i])
\* Before TLS 1.2 a suite's number tells the server that the client knows of safe renegotiation.
TlsTellsBySuite(ssl) == ~ssl.renegotiates /\ ssl.tls.level = 0 /\ ssl.tls.min <= 769
TlsShareStep(r, id) ==
  LET made == TlsShareMake(r.s, id) IN [r EXCEPT !.s = made.s, !.ssl.shares = Append(@, [id |-> id, keys |-> made.keys, public |-> made.public])]
\* An extension's body in the client's hello as [r, body], Absent where it isn't sent.
TlsClientExtension(r, limits, type) ==
  LET ssl == r.ssl
      isModern == limits[2] = 772
      Give(isSent, body) == [r |-> r, body |-> IF isSent THEN body ELSE Absent]
      ids == TlsGroupIds(ssl.tls)
      fitting == SelectSeq(ids, LAMBDA id : TlsGroupFits(id, limits[1], limits[2]) /\ TlsGroupIsAllowed(ssl.tls, id))
      hasModern == \E i \in DOMAIN fitting : TlsGroupFits(fitting[i], 772, 772)
      Lost(did) == [r |-> did, body |-> Absent]
      versions == SelectSeq(<<772, 771, 770, 769>>, LAMBDA version : version >= limits[1])
      isRetried == ssl.retry = "pending" /\ ssl.shares = <<>> /\ ssl.group # 0
      wanted == IF isRetried THEN <<ssl.group>> ELSE SelectSeq(IF ssl.tls.groups.shares = <<0>> THEN SubSeq(ids, 1, 1) ELSE ssl.tls.groups.shares, LAMBDA id : TlsGroupFits(id, 772, 772) /\ TlsGroupIsAllowed(ssl.tls, id))
      shared == WebFold(TlsShareStep, [r EXCEPT !.ssl.shares = <<>>], wanted)
      session == ssl.session
      noGroups == N("No groups enabled for max supported SSL/TLS version")
  IN CASE type = 65281 -> Give(ssl.renegotiates \/ ~(ssl.tls.min >= 772 \/ TlsTellsBySuite(ssl)), TlsShort(IF ssl.renegotiates THEN ssl.clientDone ELSE <<>>))
       [] type = 0 -> Give(ssl.name # <<>>, TlsLong(<<0>> \o TlsLong(ssl.name)))
       [] type = 11 -> Give(TlsUsesCurves(ssl, limits), <<3, 0, 1, 2>>)
       [] type = 10 -> (IF ~TlsUsesCurves(ssl, limits) /\ limits[2] < 772 THEN Give(FALSE, <<>>) ELSE IF fitting = <<>> THEN Lost(TlsFail(r, 80, "NO_SUITABLE_GROUPS", N("tls_construct_ctos_supported_groups"), N("statem/extensions_clnt.c:266"))) ELSE IF isModern /\ ~hasModern THEN Lost(TlsFailWith(r, 80, "NO_SUITABLE_GROUPS", N("tls_construct_ctos_supported_groups"), N("statem/extensions_clnt.c:275"), noGroups)) ELSE Give(TRUE, TlsLong(TlsPairsOf(fitting))))
       [] type = 35 -> Give(14 \notin ssl.options, IF session.version # 772 THEN session.ticket ELSE <<>>)
       [] type = 5 -> Give(ssl.asksStatus, <<1, 0, 0, 0, 0>>)
       [] type = 16 -> Give(ssl.protos # <<>> /\ ssl.isFirst, TlsLong(ssl.protos))
       [] type = 22 -> Give(19 \notin ssl.options, <<>>)
       [] type = 23 -> Give(0 \notin ssl.options, <<>>)
       [] type = 13 -> Give(limits[2] >= 771, TlsLong(TlsPairsOf(SelectSeq(TlsSchemes(ssl.tls), LAMBDA id : TlsSchemeIsAllowed([ssl EXCEPT !.version = 0], NodeSchemeOf(id))))))
       [] type = 43 -> Give(isModern, TlsShort(TlsPairsOf(versions)))
       [] type = 45 -> Give(isModern, IF 10 \in ssl.options THEN <<2, 1, 0>> ELSE <<1, 1>>)
       [] type = 51 -> (IF ~isModern THEN Give(FALSE, <<>>) ELSE IF ssl.tls.groups.shares = <<>> THEN Lost(TlsFail(r, 80, "NO_SUITABLE_KEY_SHARE", N("tls_construct_ctos_key_share"), N("statem/extensions_clnt.c:730"))) ELSE IF wanted = <<>> THEN Lost(TlsFail(r, 80, "NO_SUITABLE_KEY_SHARE", N("tls_construct_ctos_key_share"), N("statem/extensions_clnt.c:774")))
                         ELSE [r |-> shared, body |-> TlsLong(ConcatMap(shared.ssl.shares, LAMBDA item : TlsPair(item.id) \o TlsLong(item.public)))])
       [] type = 44 -> Give(ssl.cookie # <<>>, TlsLong(ssl.cookie))
       [] type = 27 -> Give(isModern /\ ssl.tls.compression # <<>>, TlsShort(TlsPairsOf(ssl.tls.compression)))
       [] OTHER -> Give(FALSE, <<>>)
TlsClientExtensionTypes == <<65281, 0, 11, 10, 35, 5, 16, 22, 23, 13, 43, 45, 51, 44, 27>>
\* What a session's secret proves over a hello that ends before the proofs (tls_psk_do_binder).
TlsBinder(hash, session, messages) ==
  LET early == TlsAdvance(hash, <<>>, session.master) IN TlsFinishedMac(hash, TlsDerive(hash, early, IF session.isExternal THEN N("ext binder") ELSE N("res binder"), <<>>), messages)
TlsSessionHash(session) == TlsSuiteById(session.suite).hash
TlsTicketAge(session, now) == LET age == now - session.start IN IF age > 0 THEN age - 1 ELSE 0
\* The sessions that a hello offers for TLS 1.3 as [session, name, age].
TlsOffers(ssl, now) ==
  LET session == ssl.session
      age == TlsTicketAge(session, now)
      Agrees(one) == ssl.retry = "none" \/ TlsSessionHash(one) = ssl.suite.hash
      ages == IF session.ages = <<>> THEN <<0, 0, 0, 0>> ELSE BigTo(BNLowBits(BNAdd(BigFrom(session.ages), BNFromInt(1000 * age)), 32), 4)
      isGood == session.version = 772 /\ session.ticket # <<>> /\ age <= session.lifetime
      own == IF ~isGood THEN <<>> ELSE IF Agrees(session) THEN <<[session |-> session, name |-> session.ticket, age |-> ages]>> ELSE <<>>
  IN own \o (IF ssl.external = Absent \/ session.version # 772 THEN <<>> ELSE <<[session |-> ssl.external, name |-> ssl.external.identity, age |-> <<0, 0, 0, 0>>]>>)
TlsExternalSession(identity, psk) == [TlsNoSession EXCEPT !.version = 772, !.suite = 4865, !.master = psk, !.identity = identity, !.isExternal = TRUE]
TlsSendHello(r) ==
  LET ssl == r.ssl
      limits == TlsVersionLimits(ssl.tls)
      legacy == IF ssl.isFirst THEN (IF limits[2] > 771 THEN 771 ELSE limits[2]) ELSE ssl.helloVersion
      isAgain == ssl.retry = "pending"
      suites == SelectSeq(TlsSuites(ssl.tls), LAMBDA suite : ~TlsSuiteIsOff(ssl, suite, limits[1], limits[2]))
      hasMax == \E i \in DOMAIN suites : suites[i].min <= limits[2] /\ TlsSuiteMax(suites[i]) >= limits[2]
      given == ssl.session
      isKept == IF given = Absent THEN FALSE ELSE given.version >= limits[1] /\ given.version <= limits[2] /\ (given.id # <<>> \/ given.ticket # <<>>)
      session == IF isKept \/ isAgain THEN given ELSE [TlsNoSession EXCEPT !.version = limits[2], !.timeout = ssl.tls.timeout, !.context = ssl.context, !.start = TlsSeconds(r.s)]
      random == CryptoRandom(r.s, 32)
      named == CryptoRandom(random.s, 32)
      isCompatible == limits[2] = 772 /\ 20 \in ssl.options
      id == IF isAgain THEN ssl.id ELSE IF session.version # 772 THEN session.id ELSE IF isCompatible THEN named.v ELSE <<>>
      began == [r EXCEPT !.s = IF isAgain THEN @ ELSE IF session.version = 772 /\ isCompatible THEN named.s ELSE random.s, !.ssl.version = limits[2], !.ssl.helloVersion = legacy, !.ssl.suites = suites, !.ssl.session = session, !.ssl.id = id,
                               !.ssl.clientRandom = IF isAgain THEN @ ELSE random.v, !.ssl.offered = {}, !.ssl.isHelloing = ~isAgain /\ ~ssl.renegotiates /\ limits[2] > 769]
      Step(acc, type) ==
        LET did == TlsClientExtension(acc.r, limits, type) IN
        IF TlsIsLost(acc.r) THEN acc ELSE IF did.body = Absent THEN [acc EXCEPT !.r = did.r] ELSE [r |-> [did.r EXCEPT !.ssl.offered = @ \cup {type}], octets |-> acc.octets \o TlsExtension(type, did.body)]
      written == WebFold(Step, [r |-> began, octets |-> <<>>], TlsClientExtensionTypes)
      asked == TlsAsk(written.r, "clientPsk", Absent)
      isAsking == limits[2] = 772 /\ ssl.hasPsk
      \* A hello that goes again proves its sessions again, with the PSK that the callback gives then.
      ready == IF isAsking /\ ~TlsIsLost(written.r) THEN [asked.r EXCEPT !.ssl.external = IF asked.v = Absent THEN Absent ELSE TlsExternalSession(asked.v.identity, asked.v.psk)] ELSE written.r
      offers == TlsOffers(ready.ssl, TlsSeconds(ready.s))
      Size(offer) == DigestSizes[TlsSessionHash(offer.session)][2]
      names == ConcatMap(offers, LAMBDA offer : TlsLong(offer.name) \o offer.age)
      proofs == ConcatMap(offers, LAMBDA offer : TlsShort(Repeat(0, Size(offer))))
      Body(shown) == TlsPair(legacy) \o began.ssl.clientRandom \o TlsShort(id) \o TlsLong(TlsPairsOf([i \in DOMAIN suites |-> suites[i].id] @@ <<>>) \o (IF TlsTellsBySuite(ssl) THEN <<0, 255>> ELSE <<>>)) \o <<1, 0>>
                       \o TlsLong(written.octets \o (IF offers = <<>> THEN <<>> ELSE TlsExtension(41, TlsLong(names) \o TlsLong(shown))))
      blank == TlsMessageOf(1, Body(proofs))
      prefix == ready.ssl.transcript \o SubSeq(blank, 1, Len(blank) - Len(proofs) - 2)
      body == IF offers = <<>> THEN Body(<<>>) ELSE Body(ConcatMap(offers, LAMBDA offer : TlsShort(TlsBinder(TlsSessionHash(offer.session), offer.session, prefix))))
      isPrefaced == isAgain /\ isCompatible
      sent == TlsSend(IF isPrefaced THEN TlsSendChange(ready) ELSE ready, 1, WebWhole(body))
  IN IF suites = <<>> THEN TlsFail(began, 80, "NO_CIPHERS_AVAILABLE", N("ssl_cipher_list_to_bytes"), N("statem/statem_clnt.c:4197")) ELSE IF ~hasMax THEN TlsFailWith(began, 80, "NO_CIPHERS_AVAILABLE", N("ssl_cipher_list_to_bytes"), N("statem/statem_clnt.c:4197"), N("No ciphers enabled for max supported SSL/TLS version"))
     ELSE IF TlsIsLost(ready) THEN ready ELSE [sent EXCEPT !.ssl.state = "read", !.ssl.expects = {2}, !.ssl.isHelloing = FALSE, !.ssl.identities = Len(offers), !.ssl.offered = @ \cup (IF offers = <<>> THEN {} ELSE {41})]

\* What the server answers in its extensions.
TlsClientRead(r, places, type, body) ==
  LET ssl == r.ssl
      reader == TlsReader(body)
      isModern == TlsIsModern(ssl)
      isAead == TlsMacName(ssl.suite.mac) = ""
      listed == TlsWhole(body, 1)
      proto == TlsWhole(body, 2)
      chosen == IF proto = Empty THEN Empty ELSE TlsWhole(proto, 1)
      bound == ssl.clientDone \o ssl.serverDone
      hadDone == IF ssl.renegotiates THEN bound ELSE <<>>
      id == TlsTakeNumber(reader, 2)
      own == SelectSeq(ssl.shares, LAMBDA item : item.id = id.v)
      share == TlsWhole(SubSeq(body, 3, Len(body)), 2)
      agreed == TlsShareAgree(id.v, own[1].keys, share)
      isFitting == id.v \in Range(TlsGroupIds(ssl.tls)) /\ TlsGroupIsAllowed(ssl.tls, id.v) /\ TlsGroupFits(id.v, 772, 772)
      Finds == \E i \in DOMAIN TlsSizedList(ssl.protos, 1) : TlsSizedList(ssl.protos, 1)[i] = chosen
      cookie == TlsWhole(body, 2)
      schemes == LET list == TlsWhole(body, 2) IN IF list \in {Empty, <<>>} THEN Empty ELSE TlsPairs(list)
      names == TlsNamesOf(r, reader)
      status == TlsClientStatus(r, body)
  IN CASE type = 65281 -> (IF listed = Empty THEN TlsFail(r, 50, "RENEGOTIATION_ENCODING_ERR", N("tls_parse_stoc_renegotiate"), N("statem/extensions_clnt.c:1328")) ELSE IF Len(listed) # Len(hadDone) THEN TlsFail(r, 47, "RENEGOTIATION_MISMATCH", N("tls_parse_stoc_renegotiate"), N("statem/extensions_clnt.c:1340")) ELSE IF listed # hadDone THEN TlsFail(r, 47, "RENEGOTIATION_MISMATCH", N("tls_parse_stoc_renegotiate"), N("statem/extensions_clnt.c:1348")) ELSE [r EXCEPT !.ssl.isBound = TRUE])
       [] type = 0 /\ places # {"request"} -> (IF body # <<>> THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_server_name"), N("statem/extensions_clnt.c:1414")) ELSE IF ssl.isHit THEN r ELSE [r EXCEPT !.ssl.session.name = ssl.name])
       [] type = 11 -> (IF listed = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_ec_pt_formats"), N("statem/extensions_clnt.c:1441")) ELSE IF listed = <<>> /\ ~ssl.isHit THEN TlsFail(r, 50, "BAD_LENGTH", N("tls_parse_stoc_ec_pt_formats"), N("statem/extensions_clnt.c:1447")) ELSE [r EXCEPT !.ssl.formats = listed])
       [] type = 35 -> (IF 14 \in ssl.options THEN TlsFail(r, 110, "BAD_EXTENSION", N("tls_parse_stoc_session_ticket"), N("statem/extensions_clnt.c:1485")) ELSE IF body # <<>> THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_session_ticket"), N("statem/extensions_clnt.c:1489")) ELSE [r EXCEPT !.ssl.ticketExpected = TRUE])
       [] type = 5 /\ places # {"request"} -> (IF ~ssl.asksStatus THEN TlsFail(r, 110, "BAD_EXTENSION", N("tls_parse_stoc_status_request"), N("statem/extensions_clnt.c:1513")) ELSE IF isModern THEN status ELSE IF body # <<>> THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_status_request"), N("statem/extensions_clnt.c:1517")) ELSE [r EXCEPT !.ssl.statusExpected = TRUE])
       [] type = 16 -> (IF 16 \notin ssl.offered THEN TlsFail(r, 110, "BAD_EXTENSION", N("tls_parse_stoc_alpn"), N("statem/extensions_clnt.c:1687")) ELSE IF chosen = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_alpn"), N("statem/extensions_clnt.c:1699")) ELSE IF ~Finds THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_alpn"), N("statem/extensions_clnt.c:1720"))
                         ELSE [r EXCEPT !.ssl.protocol = chosen, !.ssl.session.protocol = IF ssl.isHit THEN @ ELSE chosen])
       [] type = 22 -> [r EXCEPT !.ssl.isEtm = 19 \notin ssl.options /\ ~isAead]
       [] type = 23 -> (IF 0 \in ssl.options THEN r ELSE [r EXCEPT !.ssl.isExtended = TRUE, !.ssl.session.isExtended = IF ssl.isHit THEN @ ELSE TRUE])
       [] type = 43 -> r
       [] type = 51 /\ places = {"retry"} -> (IF id.v = Empty \/ Len(body) # 2 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:1908")) ELSE IF own # <<>> THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:1918")) ELSE IF ~isFitting THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:1933")) ELSE [r EXCEPT !.ssl.group = id.v, !.ssl.shares = <<>>])
       [] type = 51 -> (IF id.v = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:1899")) ELSE IF own = <<>> THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:1971")) ELSE IF share \in {Empty, <<>>} THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:2006"))
                         ELSE IF agreed = Empty THEN (IF TlsGroupParts(id.v)[1][1] = "kem" \/ Len(TlsGroupParts(id.v)) > 1 THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("ssl_derive"), N("s3_lib.c:5439")) ELSE TlsFail(r, 47, "BAD_ECPOINT", N("tls_parse_stoc_key_share"), N("statem/extensions_clnt.c:2022"))) ELSE IF agreed = Absent THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("ssl_derive"), N("s3_lib.c:5439"))
                         ELSE [r EXCEPT !.ssl.group = id.v, !.ssl.their = share, !.ssl.session.group = id.v, !.ssl.premaster = WebWhole(agreed)])
       [] type = 44 -> (IF cookie = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_stoc_cookie"), N("statem/extensions_clnt.c:2057")) ELSE [r EXCEPT !.ssl.cookie = cookie])
       [] type = 41 -> (IF id.v = Empty \/ Len(body) # 2 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_stoc_psk"), N("statem/extensions_clnt.c:2127")) ELSE IF id.v >= ssl.identities THEN TlsFail(r, 47, "BAD_PSK_IDENTITY", N("tls_parse_stoc_psk"), N("statem/extensions_clnt.c:2132"))
                         ELSE IF id.v = 0 /\ (ssl.external = Absent \/ ssl.identities = 2) THEN [r EXCEPT !.ssl.isHit = TRUE] ELSE [r EXCEPT !.ssl.isHit = TRUE, !.ssl.session = ssl.external])
       [] type = 42 -> (IF places = {"ticket"} THEN (IF Len(body) # 4 THEN TlsFail(r, 50, "INVALID_MAX_EARLY_DATA", N("tls_parse_stoc_early_data"), N("statem/extensions_clnt.c:2073")) ELSE r) ELSE IF body # <<>> THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_stoc_early_data"), N("statem/extensions_clnt.c:2099")) ELSE TlsFail(r, 47, "BAD_EXTENSION", N("tls_parse_stoc_early_data"), N("statem/extensions_clnt.c:2110")))
       [] type = 13 -> (IF schemes = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_sig_algs"), N("statem/extensions_srvr.c:310")) ELSE [r EXCEPT !.ssl.theirSchemes = schemes])
       [] type = 50 -> (IF schemes = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_sig_algs_cert"), N("statem/extensions_srvr.c:285")) ELSE [r EXCEPT !.ssl.theirCertificateSchemes = schemes])
       [] type = 47 -> (IF TlsIsLost(names.r) THEN names.r ELSE IF TlsLeft(names.reader) # 0 THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_certificate_authorities"), N("statem/extensions.c:1272")) ELSE names.r)
       [] OTHER -> r
\* The order in which extensions are read, whatever the order in which they came.
TlsExtensionOrder == <<65281, 0, 1, 12, 11, 10, 35, 5, 13172, 16, 14, 22, 18, 23, 50, 49, 20, 19, 13, 43, 45, 51, 44, 65000, 27, 42, 47, 21, 41>>
TlsClientReadAll(r, places, list) ==
  LET Step(acc, type) == LET body == TlsExtensionOf(list, type) IN IF body = Absent THEN acc ELSE IF TlsIsLost(acc) THEN acc ELSE TlsClientRead(acc, places, type, body)
  IN WebFold(Step, r, TlsExtensionOrder)
\* The names of authorities in a request for a certificate, as [r, reader].
TlsNamesOf(r, reader) ==
  LET took == TlsTakeSized(reader, 2)
      names == TlsSizedList(took.v, 2)
      IsName(octets) == LET first == NodeDerFirst(octets) IN IF first = Empty THEN FALSE ELSE first.tag = 48
      Lost(did) == [r |-> did, reader |-> took.reader]
  IN IF took.v = Empty THEN Lost(TlsFail(r, 50, "LENGTH_MISMATCH", N("parse_ca_names"), N("statem/statem_lib.c:2727"))) ELSE IF names = Empty THEN Lost(TlsFail(r, 50, "LENGTH_MISMATCH", N("parse_ca_names"), N("statem/statem_lib.c:2737"))) ELSE IF \E i \in DOMAIN names : ~IsName(names[i]) THEN Lost(TlsFail(r, 50, "ERR_R_ASN1_LIB", N("parse_ca_names"), N("statem/statem_lib.c:2743"))) ELSE [r |-> [r EXCEPT !.ssl.theirNames = names], reader |-> took.reader]
TlsClientStatus(r, body) ==
  LET took == TlsRead(TlsReader(body), <<<<"number", 1>>, <<"sized", 3>>>>) IN
  IF body = <<>> THEN TlsFail(r, 50, "UNSUPPORTED_STATUS_TYPE", N("tls_process_cert_status_body"), N("statem/statem_clnt.c:2928")) ELSE IF took.v[1] # 1 THEN TlsFail(r, 50, "UNSUPPORTED_STATUS_TYPE", N("tls_process_cert_status_body"), N("statem/statem_clnt.c:2928")) ELSE IF took.v[2] = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_cert_status_body"), N("statem/statem_clnt.c:2933")) ELSE IF TlsLeft(took.reader) # 0 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_cert_status_body"), N("statem/statem_clnt.c:2933")) ELSE [r EXCEPT !.ssl.status = took.v[2], !.ssl.statusExpected = FALSE]

\* The server's hello.
TlsChooseClientVersion(r, legacy, list) ==
  LET ssl == r.ssl
      limits == TlsVersionLimits(ssl.tls)
      told == TlsExtensionOf(list, 43)
      version == IF told = Absent THEN legacy ELSE TlsNumber(told)
      tail == SubSeq(ssl.serverRandom, 25, 32)
      mark == N("DOWNGRD")
  IN IF told # Absent /\ Len(told) # 2 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_stoc_supported_versions"), N("statem/extensions_clnt.c:1851")) ELSE IF told # Absent /\ version # 772 THEN TlsFail(r, 47, "BAD_PROTOCOL_VERSION_NUMBER", N("tls_parse_stoc_supported_versions"), N("statem/extensions_clnt.c:1861")) ELSE IF ssl.retry # "none" /\ version # 772 THEN TlsFail(r, 70, "WRONG_SSL_VERSION", N("ssl_choose_client_version"), N("statem/statem_lib.c:2367"))
     ELSE IF ~ssl.isFirst THEN (IF version # ssl.method THEN TlsFail(r, 70, "WRONG_SSL_VERSION", N("ssl_choose_client_version"), N("statem/statem_lib.c:2375")) ELSE [r EXCEPT !.ssl.version = version])
     ELSE IF version < limits[1] \/ version > limits[2] THEN TlsFail(r, 70, "UNSUPPORTED_PROTOCOL", N("ssl_choose_client_version"), N("statem/statem_lib.c:2407")) ELSE IF limits[2] > version /\ tail = Append(mark, 0) THEN TlsFail(r, 47, "INAPPROPRIATE_FALLBACK", N("ssl_choose_client_version"), N("statem/statem_lib.c:2425")) ELSE IF limits[2] = 772 /\ version < 772 /\ tail = Append(mark, 1) THEN TlsFail(r, 47, "INAPPROPRIATE_FALLBACK", N("ssl_choose_client_version"), N("statem/statem_lib.c:2437"))
     ELSE [r EXCEPT !.ssl.version = version, !.ssl.method = version, !.ssl.read.version = version, !.ssl.write.version = version]
TlsUseSuite(r, id) ==
  LET ssl == r.ssl
      suite == TlsSuiteById(id)
      limits == IF ssl.retry = "now" THEN TlsVersionLimits(ssl.tls) ELSE <<ssl.version, ssl.version>>
      isListed == \E i \in DOMAIN TlsSuites(ssl.tls) : TlsSuites(ssl.tls)[i].id = id
      did == [r EXCEPT !.ssl.suite = suite]
  IN IF suite = Absent THEN TlsFail(r, 47, "UNKNOWN_CIPHER_RETURNED", N("set_client_ciphersuite"), N("statem/statem_clnt.c:1399")) ELSE IF TlsSuiteIsOff(ssl, suite, limits[1], limits[2]) THEN TlsFail(r, 47, "WRONG_CIPHER_RETURNED", N("set_client_ciphersuite"), N("statem/statem_clnt.c:1407")) ELSE IF ~isListed THEN TlsFail(r, 47, "WRONG_CIPHER_RETURNED", N("set_client_ciphersuite"), N("statem/statem_clnt.c:1415"))
     ELSE IF TlsIsModern(ssl) /\ ssl.suite # Absent /\ ssl.suite # suite THEN TlsFail(r, 47, "WRONG_CIPHER_RETURNED", N("set_client_ciphersuite"), N("statem/statem_clnt.c:1422")) ELSE IF ~ssl.isHit \/ ssl.session.suite = id THEN did
     ELSE IF ~TlsIsModern(ssl) THEN TlsFail(r, 47, "OLD_SESSION_CIPHER_NOT_RETURNED", N("set_client_ciphersuite"), N("statem/statem_clnt.c:1457")) ELSE IF TlsSessionHash(ssl.session) # suite.hash THEN TlsFail(r, 47, "CIPHERSUITE_DIGEST_HAS_CHANGED", N("set_client_ciphersuite"), N("statem/statem_clnt.c:1448")) ELSE did
\* A retry stands for the first hello by its digest.
TlsRetryHead(hash, hello) == LET digest == DigestOf(hash, hello) IN <<254, 0, 0, Len(digest)>> \o digest
TlsClientHelloTake(r, body) ==
  LET ssl == r.ssl
      took == TlsRead(TlsReader(body), <<<<"number", 2>>, <<"octets", 32>>, <<"sized", 1>>, <<"number", 2>>, <<"number", 1>>>>)
      legacy == took.v[1]
      isRetry == ssl.version = 772 /\ legacy = 771 /\ took.v[2] = TlsRetryRandom
      rest == SubSeq(body, took.reader.at + 1, Len(body))
      listed == IF rest = <<>> /\ ~isRetry THEN <<>> ELSE TlsWhole(rest, 2)
      began == [r EXCEPT !.ssl.serverRandom = took.v[2], !.ssl.retry = IF isRetry THEN "now" ELSE @]
      collected == TlsCollect(began, listed, IF isRetry THEN {"retry"} ELSE {"older", "modern"})
      list == collected.list
      chosen == IF isRetry THEN [collected.r EXCEPT !.ssl.version = 772, !.ssl.method = 772, !.ssl.read.version = 772, !.ssl.write.version = 772] ELSE TlsChooseClientVersion(collected.r, legacy, list)
      isModern == TlsIsModern(chosen.ssl)
      id == took.v[3]
      Wrong(item) == (IF isModern THEN "modern" ELSE "older") \notin TlsExtensionPlaces(item.type)
      \* After a retry.
      suited == TlsUseSuite(chosen, took.v[4])
      again == TlsClientReadAll(suited, {"retry"}, list)
      \* After a real hello.
      psk == TlsExtensionOf(list, 41)
      hitModern == IF psk = Absent THEN chosen ELSE TlsClientRead(chosen, {"modern"}, 41, psk)
      session == ssl.session
      isHitOlder == id # <<>> /\ id = session.id
      hit == IF isModern THEN hitModern ELSE [chosen EXCEPT !.ssl.isHit = isHitOlder]
      isHit == hit.ssl.isHit
      fresh == IF session.id # <<>> THEN [TlsNoSession EXCEPT !.timeout = ssl.tls.timeout, !.context = ssl.context, !.start = TlsSeconds(r.s)] ELSE session
      placed == IF isHit THEN hit ELSE [hit EXCEPT !.ssl.session = [fresh EXCEPT !.version = chosen.ssl.version, !.id = IF isModern THEN @ ELSE id]]
      ready == TlsUseSuite(placed, took.v[4])
      begun == [ready EXCEPT !.ssl.session.suite = IF ready.ssl.isHit /\ ~isModern THEN @ ELSE took.v[4], !.ssl.formats = <<>>, !.ssl.isEtm = FALSE, !.ssl.needsExtended = ssl.isExtended, !.ssl.isExtended = FALSE, !.ssl.ticketExpected = FALSE, !.ssl.protocol = IF ssl.isFirst THEN <<>> ELSE @]
      did == TlsClientReadAll(begun, {IF isModern THEN "modern" ELSE "older"}, SelectSeq(list, LAMBDA item : item.type # 41))
      final == TlsClientFinals(did, list)
      secrets == TlsBeginSecrets(final, final.ssl.premaster)
      server == TlsHandshakeSecret(secrets.ssl, FALSE)
      keyed == TlsLog(TlsReadWith([secrets EXCEPT !.ssl.clientHandshake = TlsHandshakeSecret(secrets.ssl, TRUE)], server), TlsServerHandshakeLabel, server)
      isFresh == 20 \notin ssl.options
  IN IF legacy = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1483")) ELSE IF isRetry /\ ssl.retry # "none" THEN TlsFail(r, 10, "UNEXPECTED_MESSAGE", N("tls_process_server_hello"), N("statem/statem_clnt.c:1493")) ELSE IF took.v[2] = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1509")) ELSE IF id = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1516")) ELSE IF Len(id) > 32 THEN TlsFail(r, 47, "SSL3_SESSION_ID_TOO_LONG", N("tls_process_server_hello"), N("statem/statem_clnt.c:1522"))
     ELSE IF took.v[4] = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1527")) ELSE IF took.v[5] = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1532")) ELSE IF listed = Empty THEN TlsFail(began, 50, "BAD_LENGTH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1541")) ELSE IF TlsIsLost(collected.r) THEN collected.r ELSE IF TlsIsLost(chosen) THEN chosen
     ELSE IF isModern /\ took.v[5] # 0 THEN TlsFail(chosen, 47, "INVALID_COMPRESSION_ALGORITHM", N("tls_process_server_hello"), N("statem/statem_clnt.c:1563")) ELSE IF isModern /\ id # ssl.id THEN TlsFail(chosen, 47, "INVALID_SESSION_ID", N("tls_process_server_hello"), N("statem/statem_clnt.c:1571"))
     ELSE IF isRetry THEN (IF TlsIsLost(suited) THEN suited ELSE IF TlsExtensionOf(list, 43) = Absent THEN TlsFail(suited, 109, "MISSING_SUPPORTED_VERSIONS_EXTENSION", N("final_supported_versions"), N("statem/extensions.c:1304")) ELSE IF TlsIsLost(again) THEN again ELSE IF again.ssl.cookie = <<>> /\ again.ssl.shares # <<>> THEN TlsFail(again, 47, "NO_CHANGE_FOLLOWING_HRR", N("tls_process_as_hello_retry_request"), N("statem/statem_clnt.c:1875"))
                           ELSE [again EXCEPT !.ssl.retry = "pending", !.ssl.state = "hello", !.ssl.transcript = TlsRetryHead(again.ssl.suite.hash, ssl.before) \o TlsMessageOf(2, body)])
     ELSE IF \E i \in DOMAIN list : Wrong(list[i]) THEN TlsFail(chosen, 47, "BAD_EXTENSION", N("tls_process_server_hello"), N("statem/statem_clnt.c:1592")) ELSE IF isModern /\ ssl.partial # <<>> THEN TlsFail(chosen, 10, "NOT_ON_RECORD_BOUNDARY", N("tls_process_server_hello"), N("statem/statem_clnt.c:1605")) ELSE IF TlsIsLost(hit) THEN hit
     ELSE IF isHit /\ hit.ssl.session.context # ssl.context /\ ~hit.ssl.session.isExternal THEN TlsFail(hit, 47, "ATTEMPT_TO_REUSE_SESSION_IN_DIFFERENT_CONTEXT", N("tls_process_server_hello"), N("statem/statem_clnt.c:1665")) ELSE IF placed.ssl.session.version # chosen.ssl.version THEN TlsFail(placed, 70, "SSL_SESSION_VERSION_MISMATCH", N("tls_process_server_hello"), N("statem/statem_clnt.c:1703")) ELSE IF TlsIsLost(ready) THEN ready
     ELSE IF took.v[5] # 0 THEN TlsFail(ready, 47, "COMPRESSION_DISABLED", N("tls_process_server_hello"), N("statem/statem_clnt.c:1741")) ELSE IF TlsIsLost(final) THEN final
     ELSE IF isModern THEN [(IF isFresh THEN TlsLog(TlsWriteWith(keyed, keyed.ssl.clientHandshake), TlsClientHandshakeLabel, keyed.ssl.clientHandshake) ELSE keyed) EXCEPT !.ssl.expects = {8}] ELSE TlsClientExpect(final, "hello")
\* What has to hold after the extensions of a server's hello.
TlsClientFinals(r, list) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      isCurved == TlsIsCurved(ssl.suite) \/ ssl.suite.auth = "ECDSA"
  IN IF TlsIsLost(r) THEN r ELSE IF ~isModern /\ TlsExtensionOf(list, 65281) = Absent /\ {2, 18} \cap ssl.options = {} THEN TlsFail(r, 40, "UNSAFE_LEGACY_RENEGOTIATION_DISABLED", N("final_renegotiate"), N("statem/extensions.c:897"))
     ELSE IF ~isModern /\ isCurved /\ 11 \in ssl.offered /\ ssl.formats # <<>> /\ 0 \notin Range(ssl.formats) THEN TlsFail(r, 47, "TLS_INVALID_ECPOINTFORMAT_LIST", N("final_ec_pt_formats"), N("statem/extensions.c:1069"))
     ELSE IF ~isModern /\ ssl.needsExtended /\ ~ssl.isExtended THEN TlsFail(r, 40, "INCONSISTENT_EXTMS", N("final_ems"), N("statem/extensions.c:1211")) ELSE IF ~isModern /\ ssl.isHit /\ ssl.isExtended # ssl.session.isExtended THEN TlsFail(r, 40, "INCONSISTENT_EXTMS", N("final_ems"), N("statem/extensions.c:1220"))
     ELSE IF isModern /\ TlsExtensionOf(list, 51) = Absent /\ 10 \notin ssl.options THEN TlsFail(r, 47, "NO_SUITABLE_KEY_SHARE", N("final_key_share"), N("statem/extensions.c:1335")) ELSE IF isModern /\ TlsExtensionOf(list, 51) = Absent /\ ~ssl.isHit THEN TlsFail(r, 109, "NO_SUITABLE_KEY_SHARE", N("final_key_share"), N("statem/extensions.c:1339")) ELSE r
\* What may come after a message of a server that speaks TLS 1.2 or less.
TlsClientExpect(r, after) ==
  LET ssl == r.ssl
      suite == ssl.suite
      asking == IF suite.auth \in {"NULL", "PSK", "SRP"} THEN {14} ELSE {13, 14}
      exchange == IF TlsIsCurved(suite) \/ TlsIsField(suite) THEN {12} ELSE IF TlsIsPsk(suite) THEN {12} \cup asking ELSE asking
      isPlain == suite.auth \in {"NULL", "PSK", "SRP"}
  IN [r EXCEPT !.ssl.expects =
       CASE after = "hello" -> (IF ssl.isHit THEN (IF ssl.ticketExpected THEN {4} ELSE {257}) ELSE IF isPlain THEN exchange ELSE {11}) [] after = "certificate" -> (IF ssl.statusExpected THEN {22} ELSE {}) \cup exchange
         [] after = "status" -> exchange [] after = "exchange" -> asking [] after = "request" -> {14} [] after = "sent" -> (IF ssl.ticketExpected THEN {4} ELSE {257}) [] OTHER -> {257}]

\* Certificates as [r, chain]. Lines are the client's or the server's.
TlsCertificateList(r, octets, isServer) ==
  LET isModern == TlsIsModern(r.ssl)
      IsRead(der) == NodeReadCertificate(der) # Empty
      Fail_(did, line) ==
        CASE line = "size" -> (IF isServer THEN TlsFail(did, 50, "CERT_LENGTH_MISMATCH", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3740")) ELSE TlsFail(did, 50, "CERT_LENGTH_MISMATCH", N("tls_process_server_certificate"), N("statem/statem_clnt.c:2028"))) [] line = "bad" -> (IF isServer THEN TlsFail(did, 50, "ERR_R_ASN1_LIB", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3751")) ELSE TlsFail(did, 42, "ERR_R_ASN1_LIB", N("tls_process_server_certificate"), N("statem/statem_clnt.c:2041"))) [] OTHER -> (IF isServer THEN TlsFail(did, 50, "BAD_LENGTH", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3765")) ELSE TlsFail(did, 50, "BAD_LENGTH", N("tls_process_server_certificate"), N("statem/statem_clnt.c:2055")))
      Next(acc, reader, i) ==
        LET der == TlsTakeSized(reader, 3)
            more == TlsTakeSized(der.reader, 2)
            collected == TlsCollect(acc.r, more.v, {"certificate"})
            did == IF i = 1 /\ ~isServer THEN TlsClientReadAll(collected.r, {"certificate"}, collected.list) ELSE collected.r
            chain == Append(acc.chain, der.v)
        IN IF der.v = Empty THEN [reader |-> reader, acc |-> [acc EXCEPT !.r = Fail_(@, "size")]] ELSE IF ~IsRead(der.v) THEN [reader |-> reader, acc |-> [acc EXCEPT !.r = Fail_(@, "bad")]]
           ELSE IF ~isModern THEN [reader |-> der.reader, acc |-> [acc EXCEPT !.chain = chain]] ELSE IF more.v = Empty THEN [reader |-> reader, acc |-> [acc EXCEPT !.r = Fail_(@, "more")]] ELSE [reader |-> more.reader, acc |-> [r |-> did, chain |-> chain]]
      Step(state, i) == IF TlsIsLost(state.acc.r) THEN state ELSE IF TlsLeft(state.reader) = 0 THEN state ELSE Next(state.acc, state.reader, i)
  IN WebFold(Step, [reader |-> TlsReader(octets), acc |-> [r |-> r, chain |-> <<>>]], [i \in 1..100 |-> i] @@ <<>>).acc
TlsVerified(r) == LET verified == TlsVerifyChain(r.ssl, r.ssl.session.chain, TlsSeconds(r.s)) IN [r EXCEPT !.ssl.verifyResult = verified, !.ssl.session.verify = verified]
TlsClientCertificate(r, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      octets == TlsWhole(IF isModern THEN Tail(body) ELSE body, 3)
      read == TlsCertificateList(r, octets, FALSE)
      held == TlsVerified([read.r EXCEPT !.ssl.session.chain = read.chain])
      key == NodeCertifiedKey(NodeReadCertificate(read.chain[1]))
  IN IF body = <<>> THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_certificate"), N("statem/statem_clnt.c:2022")) ELSE IF isModern /\ body[1] # 0 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_certificate"), N("statem/statem_clnt.c:2022")) ELSE IF octets \in {Empty, <<>>} THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_server_certificate"), N("statem/statem_clnt.c:2022")) ELSE IF TlsIsLost(read.r) THEN read.r
     ELSE IF key = Empty THEN TlsFail(held, 80, "UNABLE_TO_FIND_PUBLIC_KEY_PARAMETERS", N("tls_post_process_server_certificate"), N("statem/statem_clnt.c:2142")) ELSE IF key.name \notin NodeTlsKinds THEN TlsFail(held, 47, "UNKNOWN_CERTIFICATE_TYPE", N("tls_post_process_server_certificate"), N("statem/statem_clnt.c:2149")) ELSE IF ~isModern /\ key.name \notin TlsAuthKinds(ssl.suite.auth) THEN TlsFail(held, 47, "WRONG_CERTIFICATE_TYPE", N("tls_post_process_server_certificate"), N("statem/statem_clnt.c:2159"))
     ELSE IF isModern THEN [held EXCEPT !.ssl.expects = {15}] ELSE TlsClientExpect(held, "certificate")

\* The server's key exchange in TLS 1.2 and before.
TlsClientExchange(r, body) ==
  LET ssl == r.ssl
      suite == ssl.suite
      isPsk == TlsIsPsk(suite)
      start == TlsReader(body)
      hint == TlsTakeSized(start, 2)
      from == IF isPsk THEN hint.reader ELSE start
      field == TlsRead(from, <<<<"sized", 2>>, <<"sized", 2>>, <<"sized", 2>>>>)
      prime == BigFrom(field.v[1])
      base == BigFrom(field.v[2])
      public == BigFrom(field.v[3])
      isField == BNIsOdd(prime) /\ BigLess(<<1>>, base) /\ BigLess(base, BNSub(prime, <<1>>)) /\ BNBitLength(prime) >= 512 /\ TlsFieldHas(prime, public)
      curved == TlsRead(from, <<<<"number", 1>>, <<"number", 2>>, <<"sized", 1>>>>)
      group == curved.v[2]
      isAllowed == IF group = Empty THEN FALSE ELSE group \in Range(TlsGroupIds(ssl.tls)) /\ TlsGroupIsAllowed(ssl.tls, group)
      point == curved.v[3]
      part == TlsGroupParts(group)[1]
      isPoint == IF Len(point) # TlsPartSize(part, FALSE) THEN FALSE ELSE part[1] = "raw" \/ (point[1] = 4 /\ NodeReadPoint(NodeCurveOf(part[2]), point) # Empty)
      hinted == IF isPsk THEN [r EXCEPT !.ssl.session.hint = hint.v] ELSE r
      next == CASE TlsIsField(suite) -> (IF field.reader = Empty THEN TlsFail(hinted, 50, "LENGTH_MISMATCH", N("tls_process_ske_dhe"), N("statem/statem_clnt.c:2300")) ELSE IF ~isField THEN TlsFail(hinted, 47, "BAD_DH_VALUE", N("tls_process_ske_dhe"), N("statem/statem_clnt.c:2347")) ELSE IF NodeModulusStrength(BNBitLength(prime)) < (IF ssl.tls.level = 0 THEN 80 ELSE NodeLevelBits(ssl.tls.level)) THEN TlsFail(hinted, 40, "DH_KEY_TOO_SMALL", N("tls_process_ske_dhe"), N("statem/statem_clnt.c:2354"))
                                         ELSE [hinted EXCEPT !.ssl.their = [prime |-> prime, base |-> base, public |-> public]])
                [] TlsIsCurved(suite) -> (IF group = Empty THEN TlsFail(hinted, 50, "LENGTH_TOO_SHORT", N("tls_process_ske_ecdhe"), N("statem/statem_clnt.c:2394")) ELSE IF curved.v[1] # 3 \/ ~isAllowed THEN TlsFail(hinted, 47, "WRONG_CURVE", N("tls_process_ske_ecdhe"), N("statem/statem_clnt.c:2403")) ELSE IF point = Empty THEN TlsFail(hinted, 50, "LENGTH_MISMATCH", N("tls_process_ske_ecdhe"), N("statem/statem_clnt.c:2414")) ELSE IF ~isPoint THEN TlsFail(hinted, 47, "BAD_ECPOINT", N("tls_process_ske_ecdhe"), N("statem/statem_clnt.c:2422"))
                                          ELSE [hinted EXCEPT !.ssl.their = point, !.ssl.group = group, !.ssl.session.group = group])
                [] isPsk -> hinted
                [] OTHER -> TlsFail(r, 10, "UNEXPECTED_MESSAGE", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2483"))
      after == CASE TlsIsField(suite) -> field.reader [] TlsIsCurved(suite) -> curved.reader [] OTHER -> from
      isSigned == suite.auth \in {"RSA", "DSS", "ECDSA"} /\ suite.kx \in {"DHE", "ECDHE"}
      key == TlsPeerKey(ssl)
      named == TlsTakeNumber(after, 2)
      isNamed == ssl.version = 771
      checked == IF isNamed THEN TlsCheckScheme(next, named.v, key) ELSE [r |-> next, scheme |-> TlsSchemeOfKind(ssl, key.name)]
      signature == TlsTakeSized(IF isNamed THEN named.reader ELSE after, 2)
      signed == ssl.clientRandom \o ssl.serverRandom \o SubSeq(body, 1, after.at)
  IN IF isPsk /\ hint.v = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_ske_psk_preamble"), N("statem/statem_clnt.c:2210")) ELSE IF isPsk /\ Len(hint.v) > 256 THEN TlsFail(r, 40, "DATA_LENGTH_TOO_LONG", N("tls_process_ske_psk_preamble"), N("statem/statem_clnt.c:2221")) ELSE IF TlsIsLost(next) THEN next
     ELSE IF ~isSigned THEN (IF TlsLeft(after) # 0 THEN TlsFail(next, 50, "EXTRA_DATA_IN_MESSAGE", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2589")) ELSE TlsClientExpect(next, "exchange"))
     ELSE IF isNamed /\ named.v = Empty THEN TlsFail(next, 50, "LENGTH_TOO_SHORT", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2509")) ELSE IF TlsIsLost(checked.r) THEN checked.r ELSE IF checked.scheme = Absent THEN TlsFail(next, 80, "LEGACY_SIGALG_DISALLOWED_OR_UNSUPPORTED", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2518")) ELSE IF signature.v = Empty THEN TlsFail(checked.r, 50, "LENGTH_MISMATCH", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2533")) ELSE IF TlsLeft(signature.reader) # 0 THEN TlsFail(checked.r, 50, "LENGTH_MISMATCH", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2533"))
     ELSE IF ~TlsVerify(checked.scheme, key, signed, signature.v) THEN TlsFail(checked.r, 51, "BAD_SIGNATURE", N("tls_process_key_exchange"), N("statem/statem_clnt.c:2571")) ELSE TlsClientExpect([checked.r EXCEPT !.ssl.theirScheme = checked.scheme], "exchange")
TlsClientRequest(r, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      context == TlsTakeSized(TlsReader(body), 1)
      more == TlsTakeSized(context.reader, 2)
      collected == TlsCollect(r, more.v, {"request"})
      read == TlsClientReadAll([collected.r EXCEPT !.ssl.theirSchemes = Absent, !.ssl.theirCertificateSchemes = Absent], {"request"}, collected.list)
      Shared(did) == [did EXCEPT !.ssl.shared = IF did.ssl.theirSchemes = Absent THEN <<>> ELSE TlsShared(did.ssl, did.ssl.theirSchemes), !.ssl.asks = 1]
      isNamed == ssl.version = 771
      schemes == TlsPairs(more.v)
      older == [r EXCEPT !.ssl.theirSchemes = IF isNamed THEN schemes ELSE Absent, !.ssl.theirCertificateSchemes = Absent]
      names == TlsNamesOf(older, IF isNamed THEN more.reader ELSE context.reader)
  IN IF isModern THEN (IF context.v = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_certificate_request"), N("statem/statem_clnt.c:2640")) ELSE IF more.v = Empty THEN TlsFail(r, 50, "BAD_LENGTH", N("tls_process_certificate_request"), N("statem/statem_clnt.c:2645")) ELSE IF TlsIsLost(collected.r) THEN collected.r ELSE IF TlsIsLost(read) THEN read ELSE IF TlsExtensionOf(collected.list, 13) = Absent THEN TlsFail(read, 109, "MISSING_SIGALGS_EXTENSION", N("final_sig_algs"), N("statem/extensions.c:1292")) ELSE [Shared(read) EXCEPT !.ssl.expects = {11}])
     ELSE IF context.v = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_certificate_request"), N("statem/statem_clnt.c:2667")) ELSE IF isNamed /\ more.v = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_certificate_request"), N("statem/statem_clnt.c:2680")) ELSE IF isNamed /\ schemes = Empty THEN TlsFail(r, 80, "SIGNATURE_ALGORITHMS_ERROR", N("tls_process_certificate_request"), N("statem/statem_clnt.c:2690")) ELSE IF TlsIsLost(names.r) THEN names.r
     ELSE IF TlsLeft(names.reader) # 0 THEN TlsFail(names.r, 50, "LENGTH_MISMATCH", N("tls_process_certificate_request"), N("statem/statem_clnt.c:2707")) ELSE TlsClientExpect(Shared(names.r), "request")
\* After the server's part: its certificate fits the suite, and the owner takes the answer about its state.
TlsCheckServer(r) ==
  LET ssl == r.ssl
      key == TlsPeerKey(ssl)
      isCertified == ssl.suite.auth \in {"RSA", "DSS", "ECDSA"} /\ ~ssl.isHit
      asked == TlsAsk(r, "status", ssl.status)
  IN IF isCertified /\ key.name \notin TlsAuthKinds(ssl.suite.auth) THEN TlsFail(r, 40, "MISSING_SIGNING_CERT", N("ssl3_check_cert_and_algorithm"), N("statem/statem_clnt.c:3997")) ELSE IF isCertified /\ ssl.suite.kx \in {"RSA", "RSAPSK"} /\ key.name # "RSA" THEN TlsFail(r, 40, "MISSING_RSA_ENCRYPTING_CERT", N("ssl3_check_cert_and_algorithm"), N("statem/statem_clnt.c:4003"))
     ELSE IF ~ssl.asksStatus THEN r ELSE IF asked.v = 0 THEN TlsFail(asked.r, 113, "INVALID_STATUS_RESPONSE", N("tls_process_initial_server_flight"), N("statem/statem_clnt.c:2992")) ELSE asked.r
\* A ticket. In TLS 1.3 each one makes a session of its own.
TlsClientTicket(r, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      took == TlsRead(TlsReader(body), IF isModern THEN <<<<"octets", 4>>, <<"octets", 4>>, <<"sized", 1>>, <<"sized", 2>>, <<"sized", 2>>>> ELSE <<<<"octets", 4>>, <<"octets", 0>>, <<"octets", 0>>, <<"sized", 2>>>>)
      ticket == took.v[4]
      left == IF took.v[1][1] > 127 THEN 2147483647 ELSE TlsNumber(took.v[1])
      collected == TlsCollect(r, took.v[5], {"ticket"})
      read == TlsClientReadAll(collected.r, {"ticket"}, collected.list)
      hash == ssl.suite.hash
      session == [ssl.session EXCEPT !.start = TlsSeconds(r.s), !.ticket = ticket, !.lifetime = IF isModern /\ left > 604800 THEN 604800 ELSE left, !.ages = IF isModern THEN took.v[2] ELSE <<>>, !.id = DigestOf("SHA-256", ticket),
                                     !.isExternal = FALSE, !.master = IF isModern THEN WebWhole(TlsExpandLabel(hash, ssl.resumption, N("resumption"), took.v[3], DigestSizes[hash][2])) ELSE @]
  IN IF ticket = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_new_session_ticket"), N("statem/statem_clnt.c:2750")) ELSE IF isModern /\ ticket = <<>> THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_new_session_ticket"), N("statem/statem_clnt.c:2750")) ELSE IF ~isModern /\ TlsLeft(took.reader) # 0 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_new_session_ticket"), N("statem/statem_clnt.c:2750"))
     ELSE IF ~isModern THEN TlsClientExpect(IF ticket = <<>> THEN r ELSE [r EXCEPT !.ssl.session = session], "ticket")
     ELSE IF took.v[5] = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_new_session_ticket"), N("statem/statem_clnt.c:2830")) ELSE IF TlsLeft(took.reader) # 0 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_new_session_ticket"), N("statem/statem_clnt.c:2830")) ELSE IF TlsIsLost(read) THEN read ELSE TlsTell([read EXCEPT !.ssl.session = session], "session", session)

\* A message from the server.
TlsClientTake(r, type, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      listed == TlsWhole(body, 2)
      collected == TlsCollect(r, listed, {"encrypted"})
      finished == TlsTakeFinished(r, body)
      checked == TlsCheckServer(finished)
      told == TlsOpenSecrets(checked)
      opened == TlsReadWith(told, told.ssl.serverSecret)
      proved == TlsTakeProof(r, body)
  IN CASE type = 2 -> TlsClientHelloTake(r, body)
       [] type = 8 -> (IF listed = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_encrypted_extensions"), N("statem/statem_clnt.c:4085")) ELSE IF TlsIsLost(collected.r) THEN collected.r ELSE LET did == TlsClientReadAll(collected.r, {"encrypted"}, collected.list) IN IF TlsIsLost(did) THEN did ELSE [did EXCEPT !.ssl.expects = IF ssl.isHit THEN {20} ELSE {13, 11}])
       [] type = 11 -> TlsClientCertificate(r, body)
       [] type = 22 -> LET did == TlsClientStatus(r, body) IN IF TlsIsLost(did) THEN did ELSE TlsClientExpect(did, "status")
       [] type = 12 -> TlsClientExchange(r, body)
       [] type = 13 -> TlsClientRequest(r, body)
       [] type = 14 -> LET did == TlsCheckServer(r) IN IF TlsIsLost(did) THEN did ELSE [did EXCEPT !.ssl.state = "answer"]
       [] type = 15 -> (IF TlsIsLost(proved) THEN proved ELSE [proved EXCEPT !.ssl.expects = {20}])
       [] type = 4 -> TlsClientTicket(r, body)
       [] OTHER -> (IF TlsIsLost(finished) THEN finished ELSE IF isModern THEN (IF TlsIsLost(checked) THEN checked ELSE [opened EXCEPT !.ssl.state = "modern answer"]) ELSE IF ssl.isHit THEN [finished EXCEPT !.ssl.state = "hit answer"] ELSE TlsClientStored(finished))
\* A full handshake of TLS 1.2 or less ends with a session to keep.
TlsClientStored(r) == TlsDone(IF r.ssl.isHit \/ r.ssl.session.id = <<>> THEN r ELSE TlsTell(r, "session", r.ssl.session))

\* The client's certificate and its proof, or an empty one.
TlsClientIdentity(r) ==
  LET chosen == TlsChooseScheme(r, FALSE)
      isGiven == chosen.ssl.scheme # Absent
  IN IF r.ssl.asks = 0 THEN r ELSE TlsSend([chosen EXCEPT !.ssl.asks = IF isGiven THEN 1 ELSE 2], 11, TlsCertificateBody(chosen.ssl, IF isGiven THEN TlsPairChain(chosen, chosen.ssl.kind) ELSE <<>>))
\* The client's key exchange, as [r, premaster]: both the message and the secret.
TlsClientKeys(r) ==
  LET ssl == r.ssl
      suite == ssl.suite
      asked == TlsAsk(r, "clientPsk", IF ssl.session.hint = <<>> THEN Absent ELSE ssl.session.hint)
      isPsk == TlsIsPsk(suite)
      identity == IF isPsk THEN TlsLong(asked.v.identity) ELSE <<>>
      began == IF isPsk THEN [asked.r EXCEPT !.ssl.session.identity = asked.v.identity] ELSE r
      random == CryptoRandom(began.s, 46)
      plain == TlsPair(ssl.helloVersion) \o random.v
      key == TlsPeerKey(ssl)
      field == TlsFieldMake(began.s, ssl.their.prime, ssl.their.base)
      size == BigSize(ssl.their.prime)
      part == TlsGroupParts(ssl.group)[1]
      made == TlsPartMake(began.s, part)
      Sent(did, body, secret) == LET sent == TlsSend(did, 16, identity \o body) IN [r |-> sent, premaster |-> WebWhole(IF isPsk THEN TlsPskSecret(suite, asked.v.psk, secret) ELSE secret)]
      padded == TlsHideSecret(random.s, key, plain)
      logged == TlsTell([began EXCEPT !.s = padded.s], "log", <<N("RSA"), SubSeq(padded.octets, 1, 8), plain>>)
      agreed == TlsPartAgree(part, made.key, ssl.their)
      power == BigPower(ssl.their.public, field.x, ssl.their.prime)
  IN IF isPsk /\ ~ssl.hasPsk THEN [r |-> TlsFail(r, 80, "PSK_NO_CLIENT_CB", N("tls_construct_cke_psk_preamble"), N("statem/statem_clnt.c:3055")), premaster |-> <<>>] ELSE IF isPsk /\ asked.v = Absent THEN [r |-> TlsFail(asked.r, 40, "PSK_IDENTITY_NOT_FOUND", N("tls_construct_cke_psk_preamble"), N("statem/statem_clnt.c:3071")), premaster |-> <<>>]
     ELSE CASE suite.kx \in {"RSA", "RSAPSK"} -> Sent(logged, TlsLong(padded.octets), plain) [] TlsIsField(suite) -> Sent([began EXCEPT !.s = field.s], TlsLong(BigTo(field.y, size)), BigTo(power, BigSize(power)))
            [] TlsIsCurved(suite) -> (IF agreed \in {Empty, Absent} THEN [r |-> TlsFail(began, 47, "BAD_KEY_SHARE", N("ssl_derive"), N("s3_lib.c:5439")), premaster |-> <<>>] ELSE Sent([began EXCEPT !.s = made.s], TlsShort(made.public), agreed)) [] OTHER -> Sent(began, <<>>, <<>>)
\* PKCS #1 encryption of a secret, padded with random octets that aren't zero.
TlsHideSecret(s, key, plain) ==
  LET size == BigSize(key.n)
      random == CryptoRandom(s, size - Len(plain) - 3)
      filled == [i \in DOMAIN random.v |-> IF random.v[i] = 0 THEN 1 ELSE random.v[i]] @@ <<>>
  IN [s |-> random.s, octets |-> WebWhole(BigTo(RsaPublic(key, BigFrom(<<0, 2>> \o filled \o <<0>> \o plain)), size))]
\* Every message that the client writes.
TlsClientWrite(r) ==
  LET ssl == r.ssl
      suite == ssl.suite
      hash == suite.hash
      \* TLS 1.3 after the server's Finished.
      isPrefaced == 20 \in ssl.options /\ ssl.retry = "none"
      covered == IF 20 \notin ssl.options THEN r ELSE TlsLog(TlsWriteWith(IF isPrefaced THEN TlsSendChange(r) ELSE r, ssl.clientHandshake), TlsClientHandshakeLabel, ssl.clientHandshake)
      shown == TlsClientIdentity(covered)
      proved == IF shown.ssl.asks = 1 THEN TlsSendProof(shown) ELSE shown
      ended == TlsSendFinished(proved)
      secret == ssl.clientSecret
      opened == TlsLog(TlsWriteWith([ended EXCEPT !.ssl.resumption = WebWhole(TlsDerive(hash, ssl.master, N("res master"), ended.ssl.transcript))], secret), N("CLIENT_TRAFFIC_SECRET_0"), secret)
      \* TLS 1.2 and before, after the server's part.
      given == TlsClientIdentity(r)
      keys == TlsClientKeys(given)
      mastered == [keys.r EXCEPT !.ssl.session.master = TlsMasterOf(keys.r.ssl, keys.premaster)]
      signed == IF mastered.ssl.asks = 1 THEN TlsSendProof(mastered) ELSE mastered
      closed == TlsSendFinished(TlsWriteOlder(signed))
      resumed == TlsSendFinished(TlsWriteOlder(r))
  IN CASE ssl.state = "hello" -> TlsSendHello(r)
       [] ssl.state = "modern answer" -> TlsDone(opened)
       [] ssl.state = "hit answer" -> TlsClientStored(resumed)
       [] OTHER -> (IF TlsIsLost(keys.r) THEN keys.r ELSE TlsClientExpect([closed EXCEPT !.ssl.state = "read"], "sent"))
