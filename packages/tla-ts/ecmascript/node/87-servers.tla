\* The server's half of a TLS handshake (OpenSSL's statem_srvr.c, extensions_srvr.c and the choices of s3_lib.c and ssl_sess.c).
TlsServerSupports(ssl, version) == version \in 769..772 /\ TlsVersionRow(ssl.tls, version)
\* The version for a client's hello as [version, fault], fault being "" where there is one.
TlsChooseServerVersion(ssl, legacy, told) ==
  LET list == TlsWhole(told, 1)
      versions == TlsPairs(SubSeq(list, 1, Len(list) - (Len(list) % 2)))
      Best(numbers) == WebFold(LAMBDA best, version : IF version > best /\ TlsServerSupports(ssl, version) THEN version ELSE best, 0, numbers)
      best == Best(versions)
      highest == IF legacy >= 772 THEN 771 ELSE legacy
      older == SelectSeq(<<771, 770, 769>>, LAMBDA version : version <= highest)
      Give(version, fault) == [version |-> version, fault |-> fault]
  IN IF told = Absent THEN (IF ssl.retry # "none" THEN Give(0, "unsupported") ELSE IF Best(older) # 0 THEN Give(Best(older), "") ELSE IF older # <<>> THEN Give(0, "unsupported") ELSE Give(0, "low"))
     ELSE IF list = Empty THEN Give(0, "length") ELSE IF legacy <= 768 THEN Give(0, "legacy") ELSE IF Len(list) % 2 = 1 THEN Give(0, "length")
     ELSE IF best = 0 \/ (ssl.retry # "none" /\ best # 772) THEN Give(0, "unsupported") ELSE Give(best, "")

\* Whether a pair can serve a suite's way of proving (ssl_set_masks and tls1_check_chain).
TlsPairServes(ssl, kind) ==
  LET list == ssl.shared
      legacy == TlsSchemeOfKind(ssl, kind)
      isNamed == ssl.version = 771 /\ ssl.theirSchemes # Absent
      isShared == \E i \in DOMAIN list : NodeSchemeOf(list[i]).key = kind
      group == TlsGroupOfCurve(TlsPairAt(ssl, kind).key.curve)
  IN IF ~TlsHasPair(ssl, kind) THEN FALSE
     ELSE IF kind = "EC" /\ ~((ssl.theirGroups = <<>> \/ group \in Range(ssl.theirGroups)) /\ TlsGroupIsAllowed(ssl.tls, group)) THEN FALSE
     ELSE CASE isNamed -> isShared [] kind \in {"RSA-PSS", "Ed25519", "Ed448"} -> FALSE [] OTHER -> legacy # Absent
\* An elliptic certificate serves only where its key may sign.
TlsPairSigns(ssl) ==
  LET usage == NodeExtensionItem(NodeReadCertificate(TlsPairAt(ssl, "EC").certificate), NodeOidUsage, 3) IN IF usage = Empty \/ usage = Absent THEN TRUE ELSE Len(usage.body) < 2 \/ usage.body[2] >= 128
TlsServesSuite(ssl, suite) ==
  LET Serves(kind) == TlsPairServes(ssl, kind)
      canAgree == ssl.tls.exchange # Absent
      kx == suite.kx
      auth == suite.auth
      isProven == CASE auth = "RSA" -> Serves("RSA") \/ (Serves("RSA-PSS") /\ kx \notin {"RSA", "RSAPSK"} /\ ssl.version = 771) [] auth = "DSS" -> Serves("DSA") [] auth = "ECDSA" -> (Serves("EC") /\ TlsPairSigns(ssl)) \/ Serves("Ed25519") \/ Serves("Ed448")
                    [] auth \in {"NULL", "PSK"} -> TRUE [] OTHER -> FALSE
  IN isProven /\ (~TlsIsPsk(suite) \/ ssl.hasPsk) /\ (kx \notin {"RSA", "RSAPSK"} \/ Serves("RSA")) /\ (~TlsIsField(suite) \/ canAgree) /\ (~TlsIsCurved(suite) \/ TlsSharedGroup(ssl) # 0) /\ kx # "SRP"
\* The first group before TLS 1.3 that both sides know, or 0.
TlsSharedGroup(ssl) ==
  LET own == TlsGroupIds(ssl.tls)
      their == IF ssl.theirGroups = <<>> THEN own ELSE ssl.theirGroups
      first == IF 22 \in ssl.options THEN own ELSE their
      other == Range(IF 22 \in ssl.options THEN their ELSE own)
      good == SelectSeq(first, LAMBDA id : id \in other /\ TlsGroupIsAllowed(ssl.tls, id) /\ TlsGroupFits(id, ssl.version, ssl.version))
  IN IF good = <<>> THEN 0 ELSE good[1]
\* The suite for a client's list of numbers, or Absent (ssl3_choose_cipher).
TlsChooseSuite(ssl, asked) ==
  LET own == TlsSuites(ssl.tls)
      their == SelectSeq([i \in DOMAIN asked |-> TlsSuiteById(asked[i])] @@ <<>>, LAMBDA suite : suite # Absent)
      isOwnFirst == 22 \in ssl.options
      others == Range(IF isOwnFirst THEN their ELSE own)
      isModern == ssl.version = 772
      Fits(suite) == suite.min <= ssl.version /\ TlsSuiteMax(suite) >= ssl.version /\ suite \in others /\ TlsSuiteIsSecure(ssl.tls, suite) /\ (isModern \/ TlsServesSuite(ssl, suite))
      good == SelectSeq(IF isOwnFirst THEN own ELSE their, Fits)
      short == SelectSeq(good, LAMBDA suite : suite.hash = "SHA-256")
      isBare == isModern /\ ssl.hasPsk /\ \A kind \in NodeTlsKinds : ~TlsHasPair(ssl, kind)
  IN IF good = <<>> THEN Absent ELSE IF isBare /\ short # <<>> THEN short[1] ELSE good[1]

\* Tickets. Their owner gives the keys as [result, name, iv, key, mac]: result is 0 for no ticket, below 0 for a failure.
TlsSealTicket(r, session) ==
  LET asked == TlsAsk(r, "ticketKeys", Absent)
      keys == asked.v
      octets == WebWhole(TlsSessionOctets(session))
      fill == 16 - (Len(octets) % 16)
      hidden == CipherChain(CipherKeys(keys.key), keys.iv, octets \o Repeat(fill, fill))
      head == keys.name \o keys.iv \o hidden
  IN [r |-> asked.r, octets |-> IF keys.result < 0 THEN Empty ELSE IF keys.result = 0 THEN <<>> ELSE WebWhole(head \o MacOf("SHA-256", keys.mac, WebWhole(head)))]
\* A client's ticket as [r, status, session]: "none", "fatal", "good" or "renew".
TlsOpenTicket(r, ticket, id) ==
  LET size == Len(ticket)
      asked == TlsAsk(r, "ticketKeys", <<SubSeq(ticket, 1, 16), SubSeq(ticket, 17, 32)>>)
      keys == asked.v
      hidden == SubSeq(ticket, 33, size - 32)
      isWhole == Len(hidden) > 0 /\ Len(hidden) % 16 = 0
      padded == WebWhole(CipherUnchain(CipherKeys(keys.key), keys.iv, hidden))
      fill == padded[Len(padded)]
      isPadded == fill \in 1..16 /\ \A i \in 0..(fill - 1) : padded[Len(padded) - i] = fill
      session == IF isPadded THEN TlsSessionOf(SubSeq(padded, 1, Len(padded) - fill), TlsSeconds(r.s)) ELSE Empty
      Missed(did) == [r |-> did, status |-> "none", session |-> Absent]
  IN IF size < 32 THEN Missed(r) ELSE IF keys.result < 0 THEN [r |-> asked.r, status |-> "fatal", session |-> Absent] ELSE IF keys.result = 0 \/ size < 64 \/ ~isWhole THEN Missed(asked.r)
     ELSE IF WebWhole(MacOf("SHA-256", keys.mac, SubSeq(ticket, 1, size - 32))) # SubSeq(ticket, size - 31, size) THEN Missed(asked.r) ELSE IF session = Empty THEN Missed(asked.r)
     ELSE [r |-> asked.r, status |-> IF keys.result = 2 THEN "renew" ELSE "good", session |-> [session EXCEPT !.id = id]]

\* What the extensions of a client's hello say.
TlsServerRead(r, type, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      listed == TlsWhole(body, 1)
      wide == TlsWhole(body, 2)
      name == TlsRead(TlsReader(wide), <<<<"number", 1>>, <<"sized", 2>>>>)
      hadDone == IF ssl.renegotiates THEN ssl.clientDone ELSE <<>>
      numbers == TlsPairs(wide)
      protos == TlsSizedList(wide, 1)
      isAead == TlsMacName(ssl.suite.mac) = ""
      status == TlsRead(TlsReader(body), <<<<"number", 1>>, <<"sized", 2>>, <<"sized", 2>>>>)
      ids == TlsSizedList(status.v[2], 2)
  IN CASE type = 65281 -> (IF listed = Empty THEN TlsFail(r, 50, "RENEGOTIATION_ENCODING_ERR", N("tls_parse_ctos_renegotiate"), N("statem/extensions_srvr.c:53")) ELSE IF Len(listed) # Len(hadDone) THEN TlsFail(r, 40, "RENEGOTIATION_MISMATCH", N("tls_parse_ctos_renegotiate"), N("statem/extensions_srvr.c:59")) ELSE IF listed # hadDone THEN TlsFail(r, 40, "RENEGOTIATION_MISMATCH", N("tls_parse_ctos_renegotiate"), N("statem/extensions_srvr.c:73")) ELSE [r EXCEPT !.ssl.isBound = TRUE])
       [] type = 0 -> (IF wide \in {Empty, <<>>} THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_server_name"), N("statem/extensions_srvr.c:114")) ELSE IF name.reader = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_server_name"), N("statem/extensions_srvr.c:132")) ELSE IF name.v[1] # 0 \/ TlsLeft(name.reader) # 0 THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_server_name"), N("statem/extensions_srvr.c:132"))
                        ELSE IF ssl.isHit /\ ~isModern THEN [r EXCEPT !.ssl.isNamed = name.v[2] = ssl.session.name] ELSE IF Len(name.v[2]) > 255 THEN TlsFail(r, 112, "BAD_EXTENSION", N("tls_parse_ctos_server_name"), N("statem/extensions_srvr.c:142")) ELSE IF 0 \in Range(name.v[2]) THEN TlsFail(r, 112, "BAD_EXTENSION", N("tls_parse_ctos_server_name"), N("statem/extensions_srvr.c:147")) ELSE [r EXCEPT !.ssl.name = name.v[2], !.ssl.isNamed = TRUE])
       [] type = 11 -> (IF listed \in {Empty, <<>>} THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_ec_pt_formats"), N("statem/extensions_srvr.c:248")) ELSE IF ssl.isHit THEN r ELSE [r EXCEPT !.ssl.formats = listed])
       [] type = 10 -> (IF wide \in {Empty, <<>>} THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_supported_groups"), N("statem/extensions_srvr.c:1240")) ELSE IF numbers = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_supported_groups"), N("statem/extensions_srvr.c:1240")) ELSE IF ssl.isHit /\ ~isModern THEN r ELSE [r EXCEPT !.ssl.theirGroups = numbers])
       [] type = 5 -> (IF ssl.isHit THEN r ELSE IF body = <<>> THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_status_request"), N("statem/extensions_srvr.c:344")) ELSE IF body[1] # 1 THEN r ELSE IF status.v[2] = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_status_request"), N("statem/extensions_srvr.c:357")) ELSE IF ids = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_status_request"), N("statem/extensions_srvr.c:383")) ELSE IF status.reader = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_status_request"), N("statem/extensions_srvr.c:412")) ELSE IF TlsLeft(status.reader) # 0 THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_status_request"), N("statem/extensions_srvr.c:412"))
                        ELSE [r EXCEPT !.ssl.asksStatus = TRUE])
       [] type = 16 -> (IF ~ssl.isFirst THEN r ELSE IF wide = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_alpn"), N("statem/extensions_srvr.c:461")) ELSE IF Len(wide) < 2 THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_alpn"), N("statem/extensions_srvr.c:461")) ELSE IF protos = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_alpn"), N("statem/extensions_srvr.c:470")) ELSE IF <<>> \in Range(protos) THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_alpn"), N("statem/extensions_srvr.c:470")) ELSE [r EXCEPT !.ssl.theirProtos = protos])
       [] type = 22 -> [r EXCEPT !.ssl.isEtm = 19 \notin ssl.options]
       [] type = 50 -> (IF wide \in {Empty, <<>>} THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_sig_algs_cert"), N("statem/extensions_srvr.c:285")) ELSE IF ssl.isHit THEN r ELSE IF numbers = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_sig_algs_cert"), N("statem/extensions_srvr.c:296")) ELSE [r EXCEPT !.ssl.theirCertificateSchemes = numbers])
       [] type = 13 -> (IF wide \in {Empty, <<>>} THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_sig_algs"), N("statem/extensions_srvr.c:310")) ELSE IF ssl.isHit THEN r ELSE IF numbers = Empty THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_sig_algs"), N("statem/extensions_srvr.c:321")) ELSE [r EXCEPT !.ssl.theirSchemes = numbers])
       [] type = 51 -> TlsServerShares(r, body)
       [] type = 42 -> (IF body # <<>> THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_early_data"), N("statem/extensions_srvr.c:1280")) ELSE IF ssl.retry # "none" THEN TlsFail(r, 47, "BAD_EXTENSION", N("tls_parse_ctos_early_data"), N("statem/extensions_srvr.c:1285")) ELSE r)
       [] type = 49 -> (IF body # <<>> THEN TlsFail(r, 50, "POST_HANDSHAKE_AUTH_ENCODING_ERR", N("tls_parse_ctos_post_handshake_auth"), N("statem/extensions_srvr.c:1582")) ELSE r)
       [] type = 47 -> LET names == TlsNamesOf(r, TlsReader(body)) IN IF TlsIsLost(names.r) THEN names.r ELSE IF TlsLeft(names.reader) # 0 THEN TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_certificate_authorities"), N("statem/extensions.c:1272")) ELSE names.r
       [] OTHER -> r
\* The client's shares: one that fits becomes the share, or else a group to ask for (tls_parse_ctos_key_share).
TlsServerShares(r, body) ==
  LET ssl == r.ssl
      list == TlsWhole(body, 2)
      isAgain == ssl.retry # "none"
      own == Range(TlsGroupIds(ssl.tls))
      Suits(id) == id \in own /\ TlsGroupIsAllowed(ssl.tls, id) /\ TlsGroupFits(id, 772, 772)
      Step(acc, i) ==
        LET took == TlsRead(acc.reader, <<<<"number", 2>>, <<"sized", 2>>>>)
            id == took.v[1]
            place == SelectSeq([j \in DOMAIN ssl.theirGroups |-> j] @@ <<>>, LAMBDA j : ssl.theirGroups[j] = id)
        IN IF acc.isDone THEN acc ELSE IF TlsLeft(acc.reader) = 0 THEN [acc EXCEPT !.isDone = TRUE] ELSE IF took.v[2] \in {Empty, <<>>} THEN [acc EXCEPT !.isDone = TRUE, !.r = TlsFail(@, 50, "LENGTH_MISMATCH", N("extract_keyshares"), N("statem/extensions_srvr.c:679"))]
           ELSE IF isAgain /\ (id # ssl.group \/ TlsLeft(took.reader) # 0) THEN [acc EXCEPT !.isDone = TRUE, !.r = TlsFail(@, 47, "BAD_KEY_SHARE", N("extract_keyshares"), N("statem/extensions_srvr.c:690"))]
           ELSE IF place = <<>> THEN [acc EXCEPT !.isDone = TRUE, !.r = TlsFail(@, 47, "BAD_KEY_SHARE", N("extract_keyshares"), N("statem/extensions_srvr.c:703"))]
           ELSE [acc EXCEPT !.reader = took.reader, !.list = IF Suits(id) THEN Append(@, [id |-> id, octets |-> took.v[2]]) ELSE @]
      did == WebFold(Step, [r |-> r, reader |-> TlsReader(list), list |-> <<>>, isDone |-> FALSE], [i \in 1..(Len(ssl.theirGroups) + 1) |-> i] @@ <<>>)
      ids == [i \in DOMAIN did.list |-> did.list[i].id] @@ <<>>
      isOwnFirst == 22 \in ssl.options
      \* The first of one list that is in the other, by the order that counts.
      Pick(tuple, their) == LET good == SelectSeq(IF isOwnFirst THEN tuple ELSE their, LAMBDA id : id \in Range(IF isOwnFirst THEN their ELSE tuple) /\ Suits(id)) IN IF good = <<>> THEN 0 ELSE good[1]
      Choose(acc, tuple) == IF acc[1] # 0 \/ acc[2] # 0 THEN acc ELSE LET held == Pick(tuple, ids) IN IF held # 0 THEN <<held, 0>> ELSE <<0, Pick(tuple, ssl.theirGroups)>>
      picked == IF isAgain THEN <<ssl.group, 0>> ELSE WebFold(Choose, <<0, 0>>, ssl.tls.groups.tuples)
      share == SelectSeq(did.list, LAMBDA item : item.id = picked[1])[1]
      IsWhole(item) == Len(item.octets) = TlsSizeSum([i \in DOMAIN TlsGroupParts(item.id) |-> TlsPartSize(TlsGroupParts(item.id)[i], FALSE)])
  IN IF ssl.isHit /\ 1 \notin ssl.pskModes THEN r ELSE IF list = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_parse_ctos_key_share"), N("statem/extensions_srvr.c:855")) ELSE IF ssl.theirGroups = <<>> THEN TlsFail(r, 109, "MISSING_SUPPORTED_GROUPS_EXTENSION", N("tls_parse_ctos_key_share"), N("statem/extensions_srvr.c:872")) ELSE IF isAgain /\ list = <<>> THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("tls_parse_ctos_key_share"), N("statem/extensions_srvr.c:882")) ELSE IF TlsIsLost(did.r) THEN did.r
     ELSE IF picked[1] = 0 THEN [r EXCEPT !.ssl.candidate = picked[2]] ELSE IF ~IsWhole(share) THEN TlsFail(r, 47, "BAD_ECPOINT", N("tls_accept_ksgroup"), N("statem/extensions_srvr.c:637")) ELSE [r EXCEPT !.ssl.group = share.id, !.ssl.share = share.octets, !.ssl.session.group = share.id]
TlsSizeSum(sizes) == IF Len(sizes) = 1 THEN sizes[1] ELSE sizes[1] + sizes[2]
TlsServerReadAll(r, list, types) ==
  LET Step(acc, type) == LET body == TlsExtensionOf(list, type) IN IF body = Absent THEN acc ELSE IF TlsIsLost(acc) THEN acc ELSE TlsServerRead(acc, type, body) IN WebFold(Step, r, SelectSeq(types, LAMBDA type : type \notin (IF TlsIsModern(r.ssl) THEN TlsOlderOnly ELSE TlsModernOnly)))

\* A session to go on with, as [r, session], Absent where the handshake is a full one.
\* The binder of a session that the client named, over its message up to the binders.
TlsPskChoose(r, list, message) ==
  LET ssl == r.ssl
      reader == TlsReader(TlsExtensionOf(list, 41))
      names == TlsTakeSized(reader, 2)
      proofs == TlsTakeSized(names.reader, 2)
      now == TlsSeconds(r.s)
      hash == ssl.suite.hash
      size == DigestSizes[hash][2]
      Give(did, session, place) == [r |-> did, session |-> session, place |-> place]
      Next(acc, took, place) ==
        LET identity == took.v[1]
            began == [acc.r EXCEPT !.ssl.ticketExpected = FALSE]
            asked == TlsAsk(began, "serverPsk", identity)
            isAsked == ssl.hasPsk /\ Len(identity) <= 256
            psk == IF isAsked THEN asked.v ELSE Absent
            given == IF isAsked THEN asked.r ELSE began
            external == [TlsExternalSession(identity, psk) EXCEPT !.context = ssl.context]
            isStateful == 14 \in ssl.options
            found == TlsAsk(given, "find", identity)
            opened == TlsOpenTicket(given, identity, <<>>)
            did == IF isStateful THEN (IF Len(identity) = 32 THEN found.r ELSE given) ELSE IF opened.status \in {"none", "renew"} THEN [opened.r EXCEPT !.ssl.ticketExpected = TRUE] ELSE opened.r
            session == IF isStateful THEN (IF Len(identity) = 32 THEN found.v ELSE Absent) ELSE opened.session
            renewed == IF isStateful THEN [did EXCEPT !.ssl.ticketExpected = TRUE] ELSE did
        IN IF psk # Absent THEN (IF TlsSessionHash(external) = hash THEN Give([given EXCEPT !.ssl.ticketExpected = TRUE], external, place) ELSE [acc EXCEPT !.r = [given EXCEPT !.ssl.ticketExpected = TRUE]])
           ELSE IF ~isStateful /\ opened.status = "fatal" THEN Give(TlsFail(did, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1460")), Absent, place) ELSE IF session = Absent THEN [acc EXCEPT !.r = did]
           ELSE IF session.version # 772 THEN [acc EXCEPT !.r = did] ELSE IF TlsSessionHash(session) # hash THEN [acc EXCEPT !.r.s = did.s, !.r.ssl.ticketExpected = TRUE] ELSE Give(renewed, session, place)
      Step(state, i) ==
        LET took == TlsRead(state.reader, <<<<"sized", 2>>, <<"octets", 4>>>>) IN
        IF state.acc.session # Absent \/ TlsIsLost(state.acc.r) THEN state ELSE IF TlsLeft(state.reader) = 0 THEN state ELSE IF took.reader = Empty THEN [state EXCEPT !.acc.r = TlsFail(@, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1354"))] ELSE [reader |-> took.reader, acc |-> Next(state.acc, took, i - 1)]
      chosen == WebFold(Step, [reader |-> TlsReader(names.v), acc |-> Give([r EXCEPT !.ssl.ticketExpected = FALSE], Absent, 0)], [i \in 1..16 |-> i] @@ <<>>).acc
      binders == TlsSizedList(proofs.v, 1)
      prefix == ssl.before \o SubSeq(message, 1, Len(message) - Len(proofs.v) - 2)
      isGood == binders[chosen.place + 1] = TlsBinder(hash, chosen.session, prefix)
  IN IF names.v = Empty THEN Give(TlsFail(r, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1342")), Absent, 0) ELSE IF chosen.session = Absent \/ TlsIsLost(chosen.r) THEN [chosen EXCEPT !.session = Absent]
     ELSE IF proofs.v = Empty THEN Give(TlsFail(chosen.r, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1542")), Absent, 0) ELSE IF binders = Empty THEN Give(TlsFail(chosen.r, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1548")), Absent, 0) ELSE IF Len(binders) <= chosen.place THEN Give(TlsFail(chosen.r, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1548")), Absent, 0)
     ELSE IF Len(binders[chosen.place + 1]) # size THEN Give(TlsFail(chosen.r, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk"), N("statem/extensions_srvr.c:1554")), Absent, 0) ELSE IF ~isGood THEN Give(TlsFail(chosen.r, 51, "BINDER_DOES_NOT_VERIFY", N("tls_psk_do_binder"), N("statem/extensions.c:1625")), Absent, 0) ELSE chosen
\* The session that the client asks for, with everything that keeps it from being used (ssl_get_prev_session).
TlsResume(r, list, id, message) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      modes == TlsWhole(TlsExtensionOf(list, 45), 1)
      isModed == TlsExtensionOf(list, 45) # Absent
      began == IF isModern THEN [r EXCEPT !.ssl.ticketExpected = TRUE, !.ssl.pskModes = IF isModed THEN Range(modes) \cap (IF 10 \in ssl.options THEN {0, 1} ELSE {1}) ELSE {}] ELSE [r EXCEPT !.ssl.ticketExpected = FALSE]
      chosen == TlsPskChoose(began, list, message)
      ticket == TlsExtensionOf(list, 35)
      isTicketed == ssl.version >= 769 /\ 14 \notin ssl.options /\ ticket # Absent
      opened == TlsOpenTicket(began, ticket, id)
      isOpened == isTicketed /\ ticket # <<>>
      isLooking == ~isModern /\ ~isOpened /\ id # <<>>
      found == TlsAsk(began, "find", id)
      did == CASE isModern -> (IF ~isModed \/ TlsExtensionOf(list, 41) = Absent \/ began.ssl.pskModes = {} THEN [r |-> began, session |-> Absent] ELSE [r |-> chosen.r, session |-> chosen.session])
               [] isOpened -> [r |-> IF opened.status = "good" THEN opened.r ELSE [opened.r EXCEPT !.ssl.ticketExpected = TRUE], session |-> opened.session]
               [] isLooking -> [r |-> [found.r EXCEPT !.ssl.ticketExpected = isTicketed], session |-> found.v]
               [] OTHER -> [r |-> [began EXCEPT !.ssl.ticketExpected = isTicketed], session |-> Absent]
      session == did.session
      Dropped(one) == [r |-> IF isLooking THEN one ELSE [one EXCEPT !.ssl.ticketExpected = isModern \/ isTicketed], session |-> Absent, place |-> 0]
      isOld == TlsSeconds(r.s) > session.start + session.timeout
  IN IF isModern /\ isModed /\ modes \in {Empty, <<>>} THEN [r |-> TlsFail(began, 50, "BAD_EXTENSION", N("tls_parse_ctos_psk_kex_modes"), N("statem/extensions_srvr.c:578")), session |-> Absent, place |-> 0] ELSE IF ~isModern /\ isOpened /\ opened.status = "fatal" THEN [r |-> TlsFail(opened.r, 80, "ERR_R_INTERNAL_ERROR", N("ssl_get_prev_session"), N("ssl_sess.c:618")), session |-> Absent, place |-> 0]
     ELSE IF TlsIsLost(did.r) THEN [r |-> did.r, session |-> Absent, place |-> 0] ELSE IF session = Absent THEN [r |-> did.r, session |-> Absent, place |-> 0]
     ELSE IF session.version # ssl.version \/ session.context # ssl.context THEN Dropped(did.r) ELSE IF ssl.verify % 2 = 1 /\ ssl.context = <<>> THEN [r |-> TlsFail(did.r, 80, "SESSION_ID_CONTEXT_UNINITIALIZED", N("ssl_get_prev_session"), N("ssl_sess.c:665")), session |-> Absent, place |-> 0]
     ELSE IF isOld /\ ~session.isExternal THEN Dropped(did.r) ELSE IF session.isExtended /\ ~ssl.isExtended THEN [r |-> TlsFail(did.r, 40, "INCONSISTENT_EXTMS", N("ssl_get_prev_session"), N("ssl_sess.c:683")), session |-> Absent, place |-> 0] ELSE IF ssl.isExtended /\ ~session.isExtended /\ ~isModern THEN Dropped(did.r)
     ELSE [r |-> did.r, session |-> session, place |-> IF isModern THEN chosen.place ELSE 0]

\* The client's hello. Its owner may hold it before anything is chosen, and again before a certificate is.
TlsServerHelloTake(r, body) ==
  LET ssl == r.ssl
      took == TlsRead(TlsReader(body), <<<<"number", 2>>, <<"octets", 32>>, <<"sized", 1>>, <<"sized", 2>>, <<"sized", 1>>>>)
      id == took.v[3]
      rest == SubSeq(body, took.reader.at + 1, Len(body))
      listed == IF rest = <<>> THEN <<>> ELSE TlsWhole(rest, 2)
      collected == TlsCollect(r, listed, {"client"})
      isUnwanted == ~ssl.isFirst /\ (30 \in ssl.options \/ (~ssl.isBound /\ 18 \notin ssl.options))
  IN IF ssl.renegotiates /\ isUnwanted THEN [TlsAlert(r, 1, 100) EXCEPT !.ssl.state = "open", !.ssl.expects = {1}, !.ssl.renegotiates = FALSE]
     ELSE IF took.v[1] = Empty THEN TlsFail(r, 50, "LENGTH_TOO_SHORT", N("tls_process_client_hello"), N("statem/statem_srvr.c:1578")) ELSE IF took.v[2] = Empty \/ id = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_client_hello"), N("statem/statem_srvr.c:1640")) ELSE IF Len(id) > 32 THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_client_hello"), N("statem/statem_srvr.c:1640")) ELSE IF took.v[4] = Empty \/ took.v[5] = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_client_hello"), N("statem/statem_srvr.c:1669")) ELSE IF listed = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_client_hello"), N("statem/statem_srvr.c:1684"))
     ELSE IF TlsIsLost(collected.r) THEN collected.r
     ELSE [r EXCEPT !.ssl.state = "hello", !.ssl.hello = [legacy |-> took.v[1], random |-> took.v[2], id |-> id, suites |-> took.v[4], methods |-> took.v[5], list |-> collected.list, message |-> TlsMessageOf(1, body)]]
TlsServerHelloRead(r) ==
  LET hello == r.ssl.hello
      list == hello.list
      Named(body) == LET name == TlsRead(TlsReader(TlsWhole(body, 2)), <<<<"number", 1>>, <<"sized", 2>>>>) IN IF TlsWhole(body, 2) = Empty THEN Empty ELSE IF name.reader = Empty THEN Empty ELSE name.v[2]
      wanted == TlsExtensionOf(list, 0)
      asked == TlsAsk(r, "hello", [id |-> hello.id, name |-> IF wanted = Absent THEN <<>> ELSE Named(wanted), hasTicket |-> TlsExtensionOf(list, 35) \notin {Absent, <<>>}])
      ssl == asked.r.ssl
      chosen == TlsChooseServerVersion(ssl, hello.legacy, TlsExtensionOf(list, 43))
      version == chosen.version
      isModern == version = 772
      began == [asked.r EXCEPT !.ssl.clientRandom = hello.random, !.ssl.helloVersion = hello.legacy, !.ssl.version = IF version = 0 THEN (IF ssl.isFirst THEN hello.legacy ELSE @) ELSE version, !.ssl.id = hello.id, !.ssl.isHit = FALSE]
      versioned == [began EXCEPT !.ssl.method = version, !.ssl.read.version = version, !.ssl.write.version = version, !.ssl.isBound = FALSE]
      ids == TlsPairs(hello.suites)
      isFallback == 22016 \in Range(ids) /\ \E above \in (version + 1)..772 : TlsServerSupports(ssl, above)
      bound == [versioned EXCEPT !.ssl.isBound = 255 \in Range(ids)]
      suite == IF isModern THEN TlsChooseSuite(bound.ssl, ids) ELSE Absent
      suited == [bound EXCEPT !.ssl.suite = IF isModern THEN suite ELSE @, !.ssl.theirSuites = ids, !.ssl.needsExtended = ssl.isExtended, !.ssl.isExtended = 0 \notin ssl.options /\ ~isModern /\ TlsExtensionOf(list, 23) # Absent]
      resumed == TlsResume(suited, list, hello.id, hello.message)
      isHit == resumed.session # Absent
      fresh == CryptoRandom(resumed.r.s, 32)
      isNumbered == ~isModern /\ ~resumed.r.ssl.ticketExpected
      new == [TlsNoSession EXCEPT !.version = version, !.context = ssl.context, !.timeout = ssl.tls.timeout, !.start = TlsSeconds(r.s), !.id = IF isNumbered THEN fresh.v ELSE <<>>, !.isExtended = suited.ssl.isExtended]
      placed == IF isHit THEN [resumed.r EXCEPT !.ssl.session = resumed.session, !.ssl.isHit = TRUE, !.ssl.place = resumed.place, !.ssl.verifyResult = resumed.session.verify] ELSE [resumed.r EXCEPT !.s = IF isNumbered THEN fresh.s ELSE @, !.ssl.session = new]
      reset == [placed EXCEPT !.ssl.isNamed = FALSE, !.ssl.asksStatus = FALSE, !.ssl.theirProtos = <<>>, !.ssl.isEtm = FALSE, !.ssl.theirNames = <<>>, !.ssl.candidate = 0, !.ssl.share = <<>>, !.ssl.shared = <<>>,
                                !.ssl.theirSchemes = IF isHit THEN @ ELSE Absent, !.ssl.theirCertificateSchemes = IF isHit THEN @ ELSE Absent, !.ssl.theirGroups = <<>>, !.ssl.formats = IF isHit THEN @ ELSE <<>>]
      \* TLS 1.3 reads the groups before the shares, which come after them in this order too.
      read == TlsServerReadAll(reset, list, TlsExtensionOrder)
      final == TlsServerFinals(read, list)
      random == CryptoRandom(final.s, 32)
      isLower == ~isModern /\ TlsServerSupports(ssl, 772)
      isLowest == version < 771 /\ TlsServerSupports(ssl, 771)
      marked == IF isLower \/ isLowest THEN SubSeq(random.v, 1, 24) \o N("DOWNGRD") \o <<IF isLower /\ version = 771 THEN 1 ELSE 0>> ELSE random.v
      hasServer == [final EXCEPT !.s = random.s, !.ssl.serverRandom = marked]
      schemes == IF hasServer.ssl.theirSchemes = Absent THEN <<>> ELSE TlsShared(hasServer.ssl, hasServer.ssl.theirSchemes)
  IN IF asked.v < 0 THEN [asked.r EXCEPT !.ssl.isWaiting = TRUE] ELSE IF asked.v > 1 THEN [TlsFail(asked.r, asked.v, "CALLBACK_FAILED", TlsHelloFault[1], TlsHelloFault[2]) EXCEPT !.ssl.hello = Absent]
     ELSE CASE chosen.fault = "unsupported" -> TlsFail(began, 70, "UNSUPPORTED_PROTOCOL", TlsVersionFault[1], TlsVersionFault[2]) [] chosen.fault = "low" -> TlsFail(began, 70, "VERSION_TOO_LOW", TlsVersionFault[1], TlsVersionFault[2])
            [] chosen.fault = "length" -> TlsFail(began, 70, "LENGTH_MISMATCH", TlsVersionFault[1], TlsVersionFault[2]) [] chosen.fault = "legacy" -> TlsFail(began, 70, "BAD_LEGACY_VERSION", TlsVersionFault[1], TlsVersionFault[2])
            [] ~ssl.isFirst /\ version # ssl.method -> TlsFail(began, 70, "WRONG_SSL_VERSION", TlsVersionFault[1], TlsVersionFault[2])
            [] isModern /\ ssl.partial # <<>> -> TlsFail(versioned, 10, "NOT_ON_RECORD_BOUNDARY", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1819")) [] hello.suites = <<>> -> TlsFail(versioned, 50, "NO_CIPHERS_SPECIFIED", N("ssl_cache_cipherlist"), N("ssl_lib.c:7121")) [] ids = Empty -> TlsFail(versioned, 50, "ERROR_IN_RECEIVED_CIPHER_LIST", N("ssl_cache_cipherlist"), N("ssl_lib.c:7126"))
            [] ssl.renegotiates /\ 255 \in Range(ids) -> TlsFail(bound, 40, "SCSV_RECEIVED_WHEN_RENEGOTIATING", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1866")) [] isFallback -> TlsFail(bound, 86, "INAPPROPRIATE_FALLBACK", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1879"))
            [] isModern /\ suite = Absent -> TlsFail(bound, 40, "NO_SHARED_CIPHER", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1890")) [] isModern /\ ssl.retry = "pending" /\ ssl.suite # suite -> TlsFail(bound, 47, "BAD_CIPHER", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1900"))
            [] TlsIsLost(resumed.r) -> resumed.r [] ~isModern /\ isHit /\ resumed.session.suite \notin Range(ids) -> TlsFail(placed, 47, "REQUIRED_CIPHER_MISSING", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1987"))
            [] hello.methods = <<>> -> TlsFail(placed, 50, "NO_COMPRESSION_SPECIFIED", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1996")) [] 0 \notin Range(hello.methods) -> TlsFail(placed, 47, "REQUIRED_COMPRESSION_ALGORITHM_MISSING", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:2004")) [] TlsIsLost(read) -> read [] TlsIsLost(final) -> final
            [] ~isHit /\ schemes = <<>> /\ (hasServer.ssl.theirSchemes # Absent \/ hasServer.ssl.theirCertificateSchemes # Absent) -> TlsFail(hasServer, 40, "NO_SHARED_SIGNATURE_ALGORITHMS", N("tls1_set_server_sigalgs"), N("t1_lib.c:3000"))
            [] isModern /\ Len(hello.methods) # 1 -> TlsFail(hasServer, 47, "INVALID_COMPRESSION_ALGORITHM", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:2107"))
            [] OTHER -> [hasServer EXCEPT !.ssl.shared = schemes, !.ssl.state = "choose", !.ssl.hello = Absent]
\* What has to hold after the extensions of a client's hello.
TlsServerFinals(r, list) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      isSent == TlsExtensionOf(list, 51) # Absent
      isBound == TlsExtensionOf(list, 65281) # Absent
      named == IF ssl.isNamed /\ ~ssl.isHit THEN [r EXCEPT !.ssl.session.name = ssl.name] ELSE r
      alpn == IF isModern THEN TlsServerProtocol(named) ELSE named
      isPicky == ~ssl.isHit \/ 1 \in ssl.pskModes
      retried == [alpn EXCEPT !.ssl.group = ssl.candidate, !.ssl.retry = "pending"]
      canRetry == ssl.retry = "none" /\ isSent /\ isPicky /\ ssl.candidate # 0
  IN IF TlsIsLost(r) THEN r ELSE IF ~isModern /\ ssl.renegotiates /\ ~isBound /\ 18 \notin ssl.options THEN TlsFail(r, 40, "UNSAFE_LEGACY_RENEGOTIATION_DISABLED", N("final_renegotiate"), N("statem/extensions.c:909")) ELSE IF ~isModern /\ ssl.needsExtended /\ ~ssl.isExtended THEN TlsFail(named, 40, "INCONSISTENT_EXTMS", N("final_ems"), N("statem/extensions.c:1211")) ELSE IF TlsIsLost(alpn) THEN alpn
     ELSE IF isModern /\ ~ssl.isHit /\ TlsExtensionOf(list, 13) = Absent THEN TlsFail(alpn, 109, "MISSING_SIGALGS_EXTENSION", N("final_sig_algs"), N("statem/extensions.c:1292"))
     ELSE IF ~isModern \/ ssl.share # <<>> THEN (IF ssl.retry = "pending" THEN [alpn EXCEPT !.ssl.retry = "done"] ELSE alpn) ELSE IF canRetry THEN retried ELSE IF ssl.isHit /\ 0 \in ssl.pskModes THEN alpn
     ELSE IF isSent THEN TlsFail(alpn, 40, "NO_SUITABLE_KEY_SHARE", N("final_key_share"), N("statem/extensions.c:1412")) ELSE TlsFail(alpn, 109, "NO_SUITABLE_KEY_SHARE", N("final_key_share"), N("statem/extensions.c:1412"))
\* The owner picks a protocol of those that the client named: Absent for none of them, Empty to refuse.
TlsServerProtocol(r) ==
  LET asked == TlsAsk(r, "protocol", r.ssl.theirProtos) IN
  IF r.ssl.theirProtos = <<>> THEN r ELSE IF asked.v = Absent THEN asked.r ELSE IF asked.v = Empty THEN TlsFail(asked.r, 120, "NO_APPLICATION_PROTOCOL", N("tls_handle_alpn"), N("statem/statem_srvr.c:2336")) ELSE [asked.r EXCEPT !.ssl.protocol = asked.v, !.ssl.session.protocol = IF r.ssl.isHit THEN @ ELSE asked.v]
TlsHelloFault == LET Of(alert, reason, function, place) == <<function, place>> IN Of(80, "CALLBACK_FAILED", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1747"))
TlsVersionFault == LET Of(alert, reason, function, place) == <<function, place>> IN Of(70, "UNSUPPORTED_PROTOCOL", N("tls_early_post_process_client_hello"), N("statem/statem_srvr.c:1812"))
\* After the owner had its say about the certificate: the suite, the algorithm, an answer about the certificate's state and the protocol.
TlsServerChoose(r) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      asked == IF ssl.isHit THEN [r |-> r, v |-> 1] ELSE TlsAsk(r, "certificate", Absent)
      suite == IF isModern THEN ssl.suite ELSE IF ssl.isHit THEN TlsSuiteById(ssl.session.suite) ELSE TlsChooseSuite(asked.r.ssl, ssl.theirSuites)
      suited == [asked.r EXCEPT !.ssl.suite = suite, !.ssl.session.suite = IF ssl.isHit THEN @ ELSE suite.id]
      signed == IF ssl.isHit THEN suited ELSE TlsChooseScheme(suited, TRUE)
      status == TlsAsk(signed, "answer", Absent)
      answered == IF signed.ssl.asksStatus THEN [status.r EXCEPT !.ssl.statusExpected = status.v # <<>>, !.ssl.status = status.v] ELSE [signed EXCEPT !.ssl.statusExpected = FALSE]
      did == IF isModern THEN answered ELSE TlsServerProtocol(answered)
  IN IF asked.v < 0 THEN [asked.r EXCEPT !.ssl.isWaiting = TRUE] ELSE IF asked.v = 0 THEN TlsFail(asked.r, 80, "CERT_CB_ERROR", N("tls_post_process_client_hello"), N("statem/statem_srvr.c:2377")) ELSE IF suite = Absent THEN TlsFail(asked.r, 40, "NO_SHARED_CIPHER", N("tls_post_process_client_hello"), N("statem/statem_srvr.c:2394")) ELSE IF TlsIsLost(signed) THEN signed ELSE IF TlsIsLost(did) THEN did
     ELSE [did EXCEPT !.ssl.state = "answer", !.ssl.isEtm = @ /\ ~isModern /\ TlsMacName(suite.mac) # ""]

\* Whether the server asks for a certificate (send_certificate_request). Verifying is a set of bits: 1 asks, 2 insists, 4 asks once.
TlsWantsCertificate(ssl) ==
  LET IsOn(bit) == (ssl.verify \div bit) % 2 = 1 IN IsOn(1) /\ (~IsOn(4) \/ ssl.askedCount = 0) /\ (ssl.suite.auth # "NULL" \/ IsOn(2)) /\ ssl.suite.auth \notin {"SRP", "PSK"}
TlsAskingNames(tls) == ConcatMap(tls.asked, LAMBDA name : TlsLong(name))
TlsOwnSchemes(ssl) == TlsPairsOf(SelectSeq(TlsSchemes(ssl.tls), LAMBDA id : TlsSchemeFits(ssl, NodeSchemeOf(id)) /\ TlsSchemeIsAllowed(ssl, NodeSchemeOf(id))))
TlsSendRequest(r) ==
  LET ssl == r.ssl
      names == TlsAskingNames(ssl.tls)
      schemes == TlsSchemes(ssl.tls)
      Signs(kinds) == \E i \in DOMAIN schemes : NodeSchemeOf(schemes[i]).key \in kinds /\ TlsSchemeIsAllowed(ssl, NodeSchemeOf(schemes[i]))
      kinds == (IF Signs({"RSA", "RSA-PSS"}) THEN <<1>> ELSE <<>>) \o (IF Signs({"DSA"}) THEN <<2>> ELSE <<>>) \o (IF Signs({"EC", "Ed25519", "Ed448"}) THEN <<64>> ELSE <<>>)
      body == IF TlsIsModern(ssl) THEN <<0>> \o TlsLong(TlsExtension(13, TlsLong(TlsOwnSchemes(ssl))) \o (IF names = <<>> THEN <<>> ELSE TlsExtension(47, TlsLong(names))))
              ELSE TlsShort(kinds) \o (IF ssl.version = 771 THEN TlsLong(TlsOwnSchemes(ssl)) ELSE <<>>) \o TlsLong(names)
  IN TlsSend([r EXCEPT !.ssl.asks = 1, !.ssl.askedCount = @ + 1], 13, body)
\* The server's hello, or a retry that asks for another share.
TlsSendServerHello(r) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      isRetry == ssl.retry = "pending"
      suite == ssl.suite
      isCurved == TlsIsCurved(suite) \/ suite.auth = "ECDSA"
      Give(isSent, type, body) == IF isSent THEN TlsExtension(type, body) ELSE <<>>
      answer == TlsShareAnswer(r.s, ssl.group, ssl.share)
      isShared == ssl.share # <<>> /\ ~isRetry
      older == Give(ssl.isBound, 65281, TlsShort(IF ssl.renegotiates THEN ssl.clientDone \o ssl.serverDone ELSE <<>>)) \o Give(ssl.isNamed /\ ~ssl.isHit, 0, <<>>) \o Give(isCurved /\ ssl.formats # <<>>, 11, <<3, 0, 1, 2>>)
                 \o Give(ssl.ticketExpected /\ 14 \notin ssl.options, 35, <<>>) \o Give(ssl.statusExpected, 5, <<>>) \o Give(ssl.protocol # <<>> /\ ssl.theirProtos # <<>>, 16, TlsLong(TlsShort(ssl.protocol))) \o Give(ssl.isEtm, 22, <<>>) \o Give(ssl.isExtended, 23, <<>>)
      modern == TlsExtension(43, <<3, 4>>) \o (IF isRetry THEN Give(ssl.share = <<>>, 51, TlsPair(ssl.group)) ELSE Give(isShared, 51, TlsPair(ssl.group) \o TlsLong(answer.public)) \o Give(ssl.isHit, 41, TlsPair(ssl.place)))
      list == IF isModern THEN modern ELSE older
      id == IF isModern THEN ssl.id ELSE ssl.session.id
      body == TlsPair(IF isModern THEN 771 ELSE ssl.version) \o (IF isRetry THEN TlsRetryRandom ELSE ssl.serverRandom) \o TlsShort(id) \o TlsPair(suite.id) \o <<0>> \o (IF list = <<>> THEN <<>> ELSE TlsLong(list))
      base == IF isRetry THEN [r EXCEPT !.ssl.transcript = TlsRetryHead(suite.hash, @)] ELSE IF isModern /\ isShared THEN [r EXCEPT !.s = answer.s, !.ssl.premaster = WebWhole(answer.secret)] ELSE [r EXCEPT !.ssl.premaster = <<>>]
      sent == TlsSend(base, 2, WebWhole(body))
  IN IF isModern /\ isShared /\ answer.secret = Empty THEN TlsFail(r, 47, "BAD_ECPOINT", N("tls_accept_ksgroup"), N("statem/extensions_srvr.c:637")) ELSE IF isModern /\ isShared /\ answer.secret = Absent THEN TlsFail(r, 47, "BAD_KEY_SHARE", N("ssl_encapsulate"), N("s3_lib.c:5544")) ELSE sent
\* The rest of a server's part in TLS 1.3, up to its Finished.
TlsServerModern(r) ==
  LET sent == TlsSendServerHello(r)
      changed == IF 20 \in r.ssl.options /\ r.ssl.retry # "done" THEN TlsSendChange(sent) ELSE sent
      secrets == TlsBeginSecrets(changed, sent.ssl.premaster)
      server == TlsHandshakeSecret(secrets.ssl, FALSE)
      client == TlsHandshakeSecret(secrets.ssl, TRUE)
      keyed == TlsLog(TlsReadWith(TlsLog(TlsWriteWith(secrets, server), TlsServerHandshakeLabel, server), client), TlsClientHandshakeLabel, client)
      ssl == keyed.ssl
      groups == SelectSeq(TlsGroupIds(ssl.tls), LAMBDA id : TlsGroupFits(id, 772, 772) /\ TlsGroupIsAllowed(ssl.tls, id))
      isShown == ssl.theirGroups # <<>> /\ groups # <<>> /\ (IF groups = <<>> THEN FALSE ELSE groups[1] # ssl.group)
      extensions == (IF ssl.isNamed THEN TlsExtension(0, <<>>) ELSE <<>>) \o (IF isShown THEN TlsExtension(10, TlsLong(TlsPairsOf(groups))) ELSE <<>>) \o (IF ssl.protocol # <<>> /\ ssl.theirProtos # <<>> THEN TlsExtension(16, TlsLong(TlsShort(ssl.protocol))) ELSE <<>>)
      told == TlsSend(keyed, 8, TlsLong(extensions))
      asking == IF TlsWantsCertificate(ssl) THEN TlsSendRequest(told) ELSE told
      shown == TlsSendProof(TlsSend(asking, 11, TlsCertificateBody(ssl, TlsPairChain(r, ssl.kind))))
      ended == TlsSendFinished(IF ssl.isHit THEN told ELSE shown)
      opened == TlsOpenSecrets(ended)
      next == TlsWriteWith(opened, opened.ssl.serverSecret)
  IN IF TlsIsLost(sent) THEN sent ELSE IF r.ssl.retry = "pending" THEN [changed EXCEPT !.ssl.state = "read", !.ssl.expects = {1}] ELSE [next EXCEPT !.ssl.state = "read", !.ssl.expects = IF next.ssl.asks = 1 THEN {11} ELSE {20}]
\* The parameters of a group for DH that OpenSSL picks by itself, by the bits of the certificate's key (ssl_get_auto_dh).
TlsAutoField(ssl) ==
  LET given == CASE ssl.suite.auth \in {"NULL", "PSK"} -> (IF ssl.suite.bits = 256 THEN 128 ELSE 80) [] OTHER -> NodeKeyStrength(TlsPairAt(ssl, ssl.kind).key)
      least == NodeLevelBits(ssl.tls.level)
      bits == IF given < least THEN least ELSE given
      Of(size) == LET row == SelectSeq(NodeGroupRows, LAMBDA one : one[1] = size)[1] IN NodeGroupPrime(row[1], row[2])
  IN Of(CASE bits >= 192 -> 8192 [] bits >= 152 -> 4096 [] bits >= 128 -> 3072 [] bits >= 112 -> 2048 [] OTHER -> 1024)
\* The key exchange of TLS 1.2 and before.
TlsSendExchange(r) ==
  LET ssl == r.ssl
      suite == ssl.suite
      exchange == ssl.tls.exchange
      field == IF exchange = <<>> THEN <<TlsAutoField(ssl), <<2>>>> ELSE exchange
      made == TlsFieldMake(r.s, field[1], field[2])
      group == TlsSharedGroup(ssl)
      part == TlsGroupParts(group)[1]
      curve == TlsPartMake(r.s, part)
      hint == IF TlsIsPsk(suite) THEN TlsLong(ssl.hint) ELSE <<>>
      size == BigSize(field[1])
      isField == TlsIsField(suite)
      params == hint \o (CASE isField -> TlsLong(BigTo(field[1], size)) \o TlsLong(BigTo(field[2], BigSize(field[2]))) \o TlsLong(BigTo(made.y, size)) [] TlsIsCurved(suite) -> <<3>> \o TlsPair(group) \o TlsShort(curve.public) [] OTHER -> <<>>)
      isSigned == TlsIsCertified(suite) /\ ~TlsIsPsk(suite)
      kept == CASE isField -> [r EXCEPT !.s = made.s, !.ssl.own = [prime |-> field[1], x |-> made.x]] [] TlsIsCurved(suite) -> [r EXCEPT !.s = curve.s, !.ssl.own = curve.key, !.ssl.group = group, !.ssl.session.group = group] [] OTHER -> r
      whole == WebWhole(params)
      signed == TlsSign(kept.s, ssl.scheme, TlsPairAt(ssl, ssl.kind).key, ssl.clientRandom \o ssl.serverRandom \o whole)
      proof == (IF ssl.version = 771 THEN TlsPair(ssl.scheme.id) ELSE <<>>) \o TlsLong(WebWhole(signed.octets))
      isWeak == ssl.tls.level > 0 /\ NodeModulusStrength(BNBitLength(field[1])) < NodeLevelBits(ssl.tls.level)
  IN IF isField /\ (isWeak \/ BNBitLength(field[1]) < 1024) THEN TlsFail(r, 40, "DH_KEY_TOO_SMALL", N("tls_construct_server_key_exchange"), N("statem/statem_srvr.c:2663")) ELSE IF TlsIsCurved(suite) /\ group = 0 THEN TlsFail(r, 40, "UNSUPPORTED_ELLIPTIC_CURVE", N("tls_construct_server_key_exchange"), N("statem/statem_srvr.c:2702")) ELSE IF isSigned THEN TlsSend([kept EXCEPT !.s = signed.s], 12, whole \o proof) ELSE TlsSend(kept, 12, whole)
TlsServerOlder(r) ==
  LET ssl == r.ssl
      suite == ssl.suite
      sent == TlsSendServerHello([r EXCEPT !.ssl.session.id = IF ssl.isHit THEN (IF ssl.id = <<>> THEN @ ELSE ssl.id) ELSE @, !.ssl.ticketExpected = @ /\ 14 \notin ssl.options])
      ticketed == IF sent.ssl.ticketExpected THEN TlsSendOlderTicket(sent) ELSE sent
      resumed == TlsSendFinished(TlsWriteOlder(ticketed))
      shown == IF TlsIsCertified(suite) THEN TlsSend(sent, 11, TlsCertificateBody(sent.ssl, TlsPairChain(r, ssl.kind))) ELSE sent
      stated == IF ssl.statusExpected /\ TlsIsCertified(suite) THEN TlsSend(shown, 22, <<1>> \o TlsLonger(ssl.status)) ELSE shown
      needs == TlsIsField(suite) \/ TlsIsCurved(suite) \/ (TlsIsPsk(suite) /\ ssl.hint # <<>>)
      exchanged == IF needs THEN TlsSendExchange(stated) ELSE stated
      asking == IF TlsWantsCertificate(ssl) THEN TlsSendRequest(exchanged) ELSE exchanged
      ended == TlsSend(asking, 14, <<>>)
  IN IF ssl.isHit THEN (IF TlsIsLost(ticketed) THEN ticketed ELSE [resumed EXCEPT !.ssl.state = "read", !.ssl.expects = {257}])
     ELSE IF TlsIsLost(exchanged) THEN exchanged ELSE [ended EXCEPT !.ssl.state = "read", !.ssl.expects = IF ended.ssl.asks = 1 THEN {11} ELSE {16}]
TlsSendOlderTicket(r) ==
  LET sealed == TlsSealTicket(r, r.ssl.session) IN
  IF sealed.octets = Empty THEN TlsFail(sealed.r, 80, "CALLBACK_FAILED", N("construct_stateless_ticket"), N("statem/statem_srvr.c:4136")) ELSE IF sealed.octets = <<>> THEN TlsSend(sealed.r, 4, <<0, 0, 0, 0, 0, 0>>) ELSE TlsSend(sealed.r, 4, BigTo(BNFromInt(IF r.ssl.isHit THEN 0 ELSE r.ssl.session.timeout), 4) \o TlsLong(sealed.octets))
\* A ticket of TLS 1.3. Each has a session of its own, whose number the store or the ticket stands for.
TlsSendModernTicket(r) ==
  LET ssl == r.ssl
      hash == ssl.suite.hash
      random == CryptoRandom(r.s, 36)
      count == BigTo(BNFromInt(ssl.nonce), 8)
      session == [ssl.session EXCEPT !.id = SubSeq(random.v, 1, 32), !.ages = SubSeq(random.v, 33, 36), !.master = WebWhole(TlsExpandLabel(hash, ssl.resumption, N("resumption"), count, DigestSizes[hash][2])), !.start = TlsSeconds(r.s),
                                     !.protocol = IF ssl.protocol = <<>> THEN @ ELSE ssl.protocol, !.isExternal = FALSE]
      began == [r EXCEPT !.s = random.s, !.ssl.session = session, !.ssl.tickets = @ + 1]
      isStateful == 14 \in ssl.options
      sealed == IF isStateful THEN [r |-> began, octets |-> session.id] ELSE TlsSealTicket(began, session)
      lifetime == IF session.timeout > 604800 THEN 604800 ELSE session.timeout
      sent == TlsSend([sealed.r EXCEPT !.ssl.nonce = @ + 1], 4, BigTo(BNFromInt(lifetime), 4) \o session.ages \o TlsShort(count) \o TlsLong(sealed.octets) \o <<0, 0>>)
  IN IF sealed.octets = Empty THEN TlsFail(sealed.r, 80, "CALLBACK_FAILED", N("construct_stateless_ticket"), N("statem/statem_srvr.c:4136")) ELSE IF sealed.octets = <<>> THEN sealed.r ELSE TlsServerStored(sent)
\* A session with a number goes to the owner's store.
TlsServerStored(r) == IF r.ssl.session.id = <<>> \/ (r.ssl.context = <<>> /\ r.ssl.verify % 2 = 1) THEN r ELSE TlsTell(r, "session", r.ssl.session)
TlsServerWrite(r) ==
  CASE r.ssl.state = "hello" -> TlsServerHelloRead(r) [] r.ssl.state = "choose" -> TlsServerChoose(r) [] TlsIsModern(r.ssl) -> TlsServerModern(r) [] OTHER -> TlsServerOlder(r)

\* The client's certificate, or none.
TlsServerCertificate(r, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      context == TlsTakeSized(TlsReader(body), 1)
      octets == TlsWhole(IF isModern THEN SubSeq(body, 2, Len(body)) ELSE body, 3)
      read == TlsCertificateList(r, octets, TRUE)
      key == NodeCertifiedKey(NodeReadCertificate(read.chain[1]))
      insists == ssl.verify % 4 = 3
      held == TlsVerified([read.r EXCEPT !.ssl.session.chain = read.chain])
      Next(did, isShown) == [did EXCEPT !.ssl.tickets = 0, !.ssl.expects = IF isModern THEN (IF isShown THEN {15} ELSE {20}) ELSE {16}]
  IN IF isModern /\ context.v # <<>> THEN TlsFail(r, 50, "INVALID_CONTEXT", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3727")) ELSE IF octets = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3733")) ELSE IF TlsIsLost(read.r) THEN read.r
     ELSE IF read.chain = <<>> THEN (IF insists THEN TlsFail(r, 116, "PEER_DID_NOT_RETURN_A_CERTIFICATE", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3797")) ELSE Next([r EXCEPT !.ssl.session.chain = <<>>], FALSE)) ELSE IF key = Empty THEN TlsFail(held, 40, "UNKNOWN_CERTIFICATE_TYPE", N("tls_process_client_certificate"), N("statem/statem_srvr.c:3816")) ELSE Next(held, TRUE)
\* RSA's premaster secret. Wrong padding gives random octets, so nobody learns of it.
TlsRsaSecret(r, octets) ==
  LET key == TlsPairAt(r.ssl, "RSA").key
      size == BigSize(key.n)
      number == BigFrom(octets)
      random == CryptoRandom(r.s, 48)
      shown == BigTo(NodeRsaSecret(key, number), size)
      isGood == shown[1] = 0 /\ shown[2] = 2 /\ shown[size - 48] = 0 /\ (\A i \in 3..(size - 49) : shown[i] # 0) /\ SubSeq(shown, size - 47, size - 46) = TlsPair(r.ssl.helloVersion)
  IN IF Len(octets) # size \/ ~BigLess(number, key.n) THEN [s |-> r.s, octets |-> Empty] ELSE [s |-> random.s, octets |-> WebWhole(IF isGood THEN SubSeq(shown, size - 47, size) ELSE random.v)]
TlsServerKeys(r, body) ==
  LET ssl == r.ssl
      suite == ssl.suite
      isPsk == TlsIsPsk(suite)
      named == TlsTakeSized(TlsReader(body), 2)
      asked == TlsAsk(r, "serverPsk", named.v)
      psk == asked.v
      began == IF isPsk THEN [asked.r EXCEPT !.ssl.session.identity = named.v] ELSE r
      rest == IF isPsk THEN SubSeq(body, named.reader.at + 1, Len(body)) ELSE body
      wide == TlsWhole(rest, 2)
      short == TlsWhole(rest, 1)
      rsa == TlsRsaSecret(began, wide)
      field == ssl.own.prime
      number == BigFrom(wide)
      power == BigPower(number, ssl.own.x, field)
      part == TlsGroupParts(ssl.group)[1]
      agreed == IF part[1] = "curve" /\ short[1] # 4 THEN Empty ELSE TlsPartAgree(part, ssl.own, short)
      Next(did, secret) == [did EXCEPT !.ssl.session.master = TlsMasterOf(did.ssl, WebWhole(IF isPsk THEN TlsPskSecret(suite, psk, secret) ELSE secret)), !.ssl.expects = IF ssl.session.chain # <<>> THEN {15} ELSE {257}]
  IN IF isPsk /\ named.v = Empty THEN TlsFail(r, 50, "LENGTH_MISMATCH", N("tls_process_cke_psk_preamble"), N("statem/statem_srvr.c:2988")) ELSE IF isPsk /\ Len(named.v) > 256 THEN TlsFail(r, 50, "DATA_LENGTH_TOO_LONG", N("tls_process_cke_psk_preamble"), N("statem/statem_srvr.c:2992")) ELSE IF isPsk /\ ~ssl.hasPsk THEN TlsFail(r, 80, "PSK_NO_SERVER_CB", N("tls_process_cke_psk_preamble"), N("statem/statem_srvr.c:2996")) ELSE IF isPsk /\ psk = Absent THEN TlsFail(asked.r, 115, "PSK_IDENTITY_NOT_FOUND", N("tls_process_cke_psk_preamble"), N("statem/statem_srvr.c:3016"))
     ELSE CASE suite.kx \in {"RSA", "RSAPSK"} -> (IF wide = Empty THEN TlsFail(began, 50, "LENGTH_MISMATCH", N("tls_process_cke_rsa"), N("statem/statem_srvr.c:3063")) ELSE IF rsa.octets = Empty THEN TlsFail(began, 51, "DECRYPTION_FAILED", N("tls_process_cke_rsa"), N("statem/statem_srvr.c:3111")) ELSE Next([began EXCEPT !.s = rsa.s], rsa.octets))
            [] TlsIsField(suite) -> (IF wide = Empty THEN TlsFail(began, 50, "DH_PUBLIC_VALUE_LENGTH_IS_WRONG", N("tls_process_cke_dhe"), N("statem/statem_srvr.c:3147")) ELSE IF wide = <<>> THEN TlsFail(began, 50, "MISSING_TMP_DH_KEY", N("tls_process_cke_dhe"), N("statem/statem_srvr.c:3157")) ELSE IF ~TlsFieldHas(field, number) THEN TlsFail(began, 47, "BAD_KEY_SHARE", N("tls_process_cke_dhe"), N("statem/statem_srvr.c:3172")) ELSE Next(began, BigTo(power, BigSize(power))))
            [] TlsIsCurved(suite) -> (IF rest = <<>> THEN TlsFail(began, 40, "MISSING_TMP_ECDH_KEY", N("tls_process_cke_ecdhe"), N("statem/statem_srvr.c:3197")) ELSE IF short = Empty THEN TlsFail(began, 50, "LENGTH_MISMATCH", N("tls_process_cke_ecdhe"), N("statem/statem_srvr.c:3211")) ELSE IF short = <<>> \/ agreed = Empty THEN TlsFail(began, 47, "BAD_KEY_SHARE", N("tls_process_cke_ecdhe"), N("statem/statem_srvr.c:3226")) ELSE IF agreed = Absent THEN TlsFail(began, 47, "BAD_KEY_SHARE", N("ssl_derive"), N("s3_lib.c:5439")) ELSE Next(began, agreed))
            [] OTHER -> (IF rest # <<>> THEN TlsFail(began, 50, "LENGTH_MISMATCH", N("tls_process_client_key_exchange"), N("statem/statem_srvr.c:3483")) ELSE Next(began, <<>>))
\* A message from the client.
TlsServerTake(r, type, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      finished == TlsTakeFinished(r, body)
      proved == TlsTakeProof(r, body)
      opened == TlsLog(TlsReadWith([finished EXCEPT !.ssl.resumption = WebWhole(TlsDerive(ssl.suite.hash, ssl.master, N("res master"), ssl.transcript))], ssl.clientSecret), N("CLIENT_TRAFFIC_SECRET_0"), ssl.clientSecret)
      done == TlsDone(opened)
      first == TlsSendModernTicket(done)
      ticketed == IF ~ssl.ticketExpected THEN done ELSE IF ssl.isHit \/ TlsIsLost(first) THEN first ELSE TlsSendModernTicket(first)
      older == IF ssl.isHit THEN finished ELSE TlsSendFinished(TlsWriteOlder(IF ssl.ticketExpected THEN TlsSendOlderTicket(finished) ELSE finished))
  IN CASE type = 1 -> TlsServerHelloTake(r, body)
       [] type = 11 -> TlsServerCertificate(r, body)
       [] type = 16 -> TlsServerKeys(r, body)
       [] type = 15 -> (IF TlsIsLost(proved) THEN proved ELSE [proved EXCEPT !.ssl.expects = IF isModern THEN {20} ELSE {257}])
       [] OTHER -> (IF TlsIsLost(finished) THEN finished ELSE IF isModern THEN ticketed ELSE IF TlsIsLost(older) THEN older ELSE TlsDone(IF ssl.isHit THEN older ELSE TlsServerStored(older)))
