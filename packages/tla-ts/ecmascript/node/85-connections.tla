\* A TLS connection: its records, messages, secrets and what both sides do alike (OpenSSL's statem_lib.c, rec_layer_s3.c and tls_common.c).
\* A step takes and gives [s, v, ssl]: the state, the object that owns the connection, and the connection.
TlsConnection(tls, isServer) ==
  [isServer |-> isServer, tls |-> tls, store |-> tls.trust, fragment |-> 16384, isAgain |-> FALSE, options |-> tls.options \cup {8, 20}, verify |-> 0, name |-> <<>>, protos |-> <<>>, protocol |-> <<>>, hasPsk |-> FALSE, hint |-> <<>>, asksStatus |-> FALSE, status |-> <<>>, context |-> <<>>,
   state |-> "before", expects |-> {}, isWaiting |-> FALSE, version |-> 0, method |-> 0, isHelloing |-> FALSE, helloVersion |-> 0, isFirst |-> TRUE, isFirstRecord |-> TRUE,
   read |-> TlsPlain(0), write |-> TlsPlain(0), nextWays |-> <<>>, readSecret |-> <<>>, writeSecret |-> <<>>, clientSecret |-> <<>>, clientHandshake |-> <<>>, hello |-> Absent, theirSuites |-> <<>>, candidate |-> 0, place |-> 0,
   input |-> <<>>, output |-> <<>>, app |-> <<>>, partial |-> <<>>, before |-> <<>>, transcript |-> <<>>,
   session |-> Absent, suite |-> Absent, suites |-> <<>>, isHit |-> FALSE, retry |-> "none", group |-> 0, shares |-> <<>>, share |-> <<>>, clientRandom |-> <<>>, serverRandom |-> <<>>, id |-> <<>>, cookie |-> <<>>,
   offered |-> {}, ticketExpected |-> FALSE, statusExpected |-> FALSE, isExtended |-> FALSE, needsExtended |-> FALSE, isEtm |-> FALSE, isNamed |-> FALSE, formats |-> <<>>, theirGroups |-> <<>>, theirSchemes |-> Absent, theirCertificateSchemes |-> Absent,
   theirNames |-> <<>>, theirProtos |-> <<>>, pskModes |-> {}, shared |-> <<>>, scheme |-> Absent, theirScheme |-> Absent, kind |-> Absent, own |-> Absent, their |-> Absent, premaster |-> <<>>, psk |-> <<>>, external |-> Absent, identities |-> 0,
   early |-> <<>>, handshake |-> <<>>, master |-> <<>>, exporter |-> <<>>, serverSecret |-> <<>>, resumption |-> <<>>,
   asks |-> 0, askedCount |-> 0, clientDone |-> <<>>, serverDone |-> <<>>, isBound |-> FALSE, renegotiates |-> FALSE, verifyResult |-> 0, isShut |-> FALSE, isTheirShut |-> FALSE, isChanged |-> FALSE, isAppAllowed |-> FALSE, alerts |-> 0, empties |-> 0,
   errors |-> <<>>, nonce |-> 0, tickets |-> 0, updates |-> 0]
TlsIsModern(ssl) == ssl.method = 772
TlsPeerKey(ssl) == NodeCertifiedKey(NodeReadCertificate(ssl.session.chain[1]))
TlsIsLost(r) == r.ssl.state = "error"
TlsIsOpen(ssl) == ssl.state = "open"

\* Writing.
TlsOuter(ssl) == IF ssl.isHelloing THEN 769 ELSE IF ssl.version \in {0, 772} THEN 771 ELSE ssl.version
TlsWrite(r, type, octets) ==
  LET size == Len(octets)
      most == r.ssl.fragment
      did == TlsSeal(r.s, r.ssl.write, type, TlsOuter(r.ssl), IF size > most THEN SubSeq(octets, 1, most) ELSE octets)
      next == [r EXCEPT !.s = did.s, !.ssl.write = did.way, !.ssl.output = @ \o did.octets]
  IN IF size > most THEN TlsWrite(next, type, SubSeq(octets, most + 1, size)) ELSE next
\* TLS 1.0 sends an empty record first, so that nobody can choose what the next block meets.
TlsWriteData(r, octets) == TlsWrite(IF r.ssl.version = 769 /\ r.ssl.write.kind = "cbc" /\ 11 \notin r.ssl.options THEN TlsWrite(r, 23, <<>>) ELSE r, 23, octets)
TlsAlert(r, level, code) == IF r.ssl.isShut THEN r ELSE TlsWrite(r, 21, <<level, IF code \in {109, 116} /\ ~TlsIsModern(r.ssl) THEN 40 ELSE code>>)
\* Ends a connection for an error. Only the first one sends an alert, and none does where the alert is negative.
TlsFailWith(r, alert, reason, function, place, extra) ==
  LET told == [r EXCEPT !.ssl.errors = Append(@, [id |-> TlsReasons[reason][1], reason |-> TlsReasons[reason][2], function |-> function, place |-> place, extra |-> extra]), !.ssl.state = "error"]
  IN IF ~TlsIsLost(r) /\ alert >= 0 THEN TlsAlert(told, 2, alert) ELSE told
TlsFail(r, alert, reason, function, place) == TlsFailWith(r, alert, reason, function, place, <<>>)
TlsMessageOf(type, body) == <<type>> \o TlsLonger(body)
TlsSend(r, type, body) ==
  LET message == TlsMessageOf(type, body) IN TlsWrite(IF type = 0 \/ (TlsIsModern(r.ssl) /\ type \in {4, 24}) THEN r ELSE [r EXCEPT !.ssl.transcript = @ \o message], 22, message)
TlsSendChange(r) == TlsWrite(r, 20, <<1>>)

\* Reading records, as [r, record]: [type, octets], or Absent where the input ends or the connection does.
TlsBadRecord(r, alert, reason, function, place) ==
  LET did == TlsFail(r, 0 - 1, reason, function, place)
  IN [r |-> IF alert < 0 THEN did ELSE TlsFail([did EXCEPT !.ssl.state = r.ssl.state], alert, "RECORD_LAYER_FAILURE", <<>>, N("record/rec_layer_s3.c:703")), record |-> Absent]
TlsRequestLines == <<N("GET "), N("POST "), N("HEAD "), N("PATCH"), N("OPTIO"), N("DELET"), N("TRACE"), N("PUT ")>>
\* What is wrong with a record's head, or Absent.
TlsHeadFault(r, type, version, size) ==
  LET ssl == r.ssl
      way == ssl.read
      isSame == version \div 256 = way.version \div 256
      Starts(line) == FetchStarts(ssl.input, line)
  IN IF way.kind = "none" THEN
       CASE way.version = 0 /\ version \div 256 # 3 /\ ~ssl.isFirstRecord -> TlsBadRecord(r, 70, "WRONG_VERSION_NUMBER", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:82"))
         [] way.version = 0 /\ version \div 256 # 3 -> (IF \E i \in DOMAIN TlsRequestLines : Starts(TlsRequestLines[i]) THEN TlsBadRecord(r, 0 - 1, "HTTP_REQUEST", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:68")) ELSE IF Starts(N("CONNE")) THEN TlsBadRecord(r, 0 - 1, "HTTPS_PROXY_REQUEST", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:72")) ELSE TlsBadRecord(r, 0 - 1, "WRONG_VERSION_NUMBER", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:78")))
         [] way.version \notin {0, 772} /\ version # way.version -> (IF isSame /\ type = 21 THEN TlsBadRecord(r, 0 - 1, "WRONG_VERSION_NUMBER", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:104")) ELSE TlsBadRecord(r, 70, "WRONG_VERSION_NUMBER", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:111")))
         [] size > 16384 -> TlsBadRecord(r, 22, "DATA_LENGTH_TOO_LONG", N("tls_validate_record_header"), N("record/methods/tlsany_meth.c:121"))
         [] OTHER -> Absent
     ELSE IF way.version = 772 THEN
       CASE type # 23 /\ ~(type = 20 /\ ssl.isFirst) -> TlsBadRecord(r, 10, "BAD_RECORD_TYPE", N("tls13_validate_record_header"), N("record/methods/tls13_meth.c:263")) [] version # 771 -> TlsBadRecord(r, 50, "WRONG_VERSION_NUMBER", N("tls13_validate_record_header"), N("record/methods/tls13_meth.c:268")) [] size > 16640 -> TlsBadRecord(r, 22, "ENCRYPTED_LENGTH_TOO_LONG", N("tls13_validate_record_header"), N("record/methods/tls13_meth.c:274")) [] OTHER -> Absent
     ELSE CASE version # way.version -> TlsBadRecord(r, 70, "WRONG_VERSION_NUMBER", N("tls_default_validate_record_header"), N("record/methods/tls_common.c:1001")) [] size > 16704 -> TlsBadRecord(r, 22, "ENCRYPTED_LENGTH_TOO_LONG", N("tls_default_validate_record_header"), N("record/methods/tls_common.c:1016")) [] OTHER -> Absent
TlsPull(r) ==
  LET ssl == r.ssl
      input == ssl.input
      way == ssl.read
      type == input[1]
      size == 256 * input[4] + input[5]
      body == SubSeq(input, 6, 5 + size)
      fault == TlsHeadFault(r, type, 256 * input[2] + input[3], size)
      rest == [r EXCEPT !.ssl.input = SubSeq(input, 6 + size, Len(input)), !.ssl.isFirstRecord = FALSE]
      did == TlsOpen(way, type, body)
      opened == [rest EXCEPT !.ssl.read = did.way]
      emptied == [opened EXCEPT !.ssl.empties = IF did.octets = <<>> THEN @ + 1 ELSE 0]
      skipped == [rest EXCEPT !.ssl.empties = @ + 1]
  IN IF Len(input) < 5 THEN [r |-> r, record |-> Absent]
     ELSE IF ssl.isServer /\ ssl.isFirstRecord /\ type >= 128 /\ input[3] = 1 THEN NodeStop(N("tls"), "hello of SSL 2.0")
     ELSE IF fault # Absent THEN fault
     ELSE IF Len(input) < 5 + size THEN [r |-> r, record |-> Absent]
     ELSE IF type = 20 /\ way.version = 772 /\ ssl.isFirst THEN (IF body # <<1>> THEN TlsBadRecord(rest, 10, "INVALID_CCS_MESSAGE", N("tls_get_more_records"), N("record/methods/tls_common.c:752")) ELSE IF ssl.empties >= 32 THEN TlsBadRecord(rest, 10, "UNEXPECTED_CCS_MESSAGE", N("tls_get_more_records"), N("record/methods/tls_common.c:765")) ELSE TlsPull(skipped))
     ELSE IF way.isEtm /\ size < DigestSizes[way.mac][2] THEN TlsBadRecord(rest, 50, "LENGTH_TOO_SHORT", N("tls_get_more_records"), N("record/methods/tls_common.c:799"))
     ELSE IF did = Empty THEN (IF way.isEtm THEN TlsBadRecord(rest, 20, "DECRYPTION_FAILED_OR_BAD_RECORD_MAC", N("tls_get_more_records"), N("record/methods/tls_common.c:807")) ELSE IF way.mac = "" \/ (way.kind = "cbc" /\ size % 16 # 0) THEN TlsBadRecord(rest, 20, "DECRYPTION_FAILED_OR_BAD_RECORD_MAC", N("tls_get_more_records"), N("record/methods/tls_common.c:874")) ELSE TlsBadRecord(rest, 20, "DECRYPTION_FAILED_OR_BAD_RECORD_MAC", N("tls_get_more_records"), N("record/methods/tls_common.c:922")))
     ELSE IF way.kind # "none" /\ way.version = 772 /\ Len(did.octets) > 16384 THEN TlsBadRecord(opened, 22, "DATA_LENGTH_TOO_LONG", N("tls13_post_process_record"), N("record/methods/tls13_meth.c:302"))
     ELSE IF way.kind # "none" /\ way.version = 772 /\ did.type \notin 21..23 THEN TlsBadRecord(opened, 10, "BAD_RECORD_TYPE", N("tls13_common_post_process_record"), N("record/methods/tls_common.c:1097"))
     ELSE IF way.kind # "none" /\ way.version = 772 /\ did.type # 23 /\ did.octets = <<>> THEN TlsBadRecord(opened, 10, "BAD_LENGTH", N("tls13_common_post_process_record"), N("record/methods/tls_common.c:1114"))
     ELSE IF Len(did.octets) > 16384 THEN TlsBadRecord(opened, 22, "DATA_LENGTH_TOO_LONG", N("tls_default_post_process_record"), N("record/methods/tls_common.c:1084"))
     ELSE IF emptied.ssl.empties > 32 THEN TlsBadRecord(opened, 10, "RECORD_TOO_SMALL", N("tls_get_more_records"), N("record/methods/tls_common.c:963"))
     ELSE [r |-> emptied, record |-> [type |-> did.type, octets |-> did.octets]]

\* The next record of the wanted type, 22 or 23, after alerts and whatever else comes between (ssl3_read_bytes). Its type is 0 where the other side ended.
TlsNextRecord(r, wanted) ==
  LET pulled == TlsPull(r)
      type == pulled.record.type
      octets == pulled.record.octets
      isModern == TlsIsModern(pulled.r.ssl)
      next == IF type # 21 /\ octets # <<>> THEN [pulled.r EXCEPT !.ssl.alerts = 0] ELSE pulled.r
      ssl == next.ssl
      level == octets[1]
      code == octets[2]
      isWarning == IF isModern THEN code = 90 ELSE level = 1
      warned == [next EXCEPT !.ssl.alerts = @ + 1]
      Failed(did) == [r |-> did, record |-> Absent]
      Ended(did) == [r |-> did, record |-> [type |-> 0, octets |-> <<>>]]
      Row == SelectSeq(TlsAlertRows, LAMBDA item : item[1] = code)
      told == [id |-> IF Row = <<>> THEN NodeStop(N("tls"), "unknown alert") ELSE Row[1][2], reason |-> Row[1][3], function |-> N("ssl3_read_bytes"), place |-> N("record/rec_layer_s3.c:918"), extra |-> N("SSL alert number ") \o IntUnits(code)]
  IN IF pulled.record = Absent THEN pulled
     ELSE IF ssl.partial # <<>> /\ type # 22 /\ isModern THEN Failed(TlsFail(next, 10, "MIXED_HANDSHAKE_AND_NON_HANDSHAKE_DATA", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:719")))
     ELSE IF ssl.isChanged /\ type # 22 THEN Failed(TlsFail(next, 10, "DATA_BETWEEN_CCS_AND_FINISHED", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:736")))
     ELSE IF ssl.isTheirShut THEN Ended(next)
     ELSE IF type = wanted \/ (type = 20 /\ wanted = 22 /\ ~isModern) THEN
       (IF wanted = 23 /\ ssl.isFirst /\ ~TlsIsOpen(ssl) THEN Failed(TlsFail(next, 10, "APP_DATA_IN_HANDSHAKE", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:765"))) ELSE IF type = 20 /\ ssl.partial # <<>> THEN Failed(TlsFail(next, 10, "CCS_RECEIVED_EARLY", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:772"))) ELSE IF octets = <<>> THEN TlsNextRecord(next, wanted) ELSE [r |-> next, record |-> pulled.record])
     ELSE IF ssl.method = 0 /\ (ssl.isServer \/ type # 21) THEN Failed(TlsFail(next, 10, "UNEXPECTED_MESSAGE", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:855")))
     ELSE IF type = 21 THEN
       (IF Len(octets) # 2 THEN Failed(TlsFail(next, 10, "INVALID_ALERT", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:873"))) ELSE IF isWarning /\ warned.ssl.alerts = 5 THEN Failed(TlsFail(warned, 10, "TOO_MANY_WARN_ALERTS", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:900"))) ELSE IF isModern /\ code = 90 THEN TlsNextRecord(warned, wanted)
        ELSE IF code = 0 /\ (isModern \/ level = 1) THEN Ended([next EXCEPT !.ssl.isTheirShut = TRUE]) ELSE IF level = 2 \/ isModern THEN Failed([next EXCEPT !.ssl.errors = Append(@, told), !.ssl.state = "error", !.ssl.isTheirShut = TRUE])
        ELSE IF code = 100 THEN Failed(TlsFail(next, 40, "NO_RENEGOTIATION", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:935"))) ELSE IF level = 1 THEN TlsNextRecord(warned, wanted) ELSE Failed(TlsFail(next, 47, "UNKNOWN_ALERT_TYPE", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:942"))))
     ELSE IF ssl.isShut /\ type # 22 THEN Failed(TlsFail(next, 0 - 1, "APPLICATION_DATA_AFTER_CLOSE_NOTIFY", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:981")))
     ELSE IF ssl.isShut /\ ~isModern THEN TlsNextRecord(next, wanted)
     ELSE CASE type = 22 -> [r |-> next, record |-> pulled.record]
            [] type = 20 -> Failed(TlsFail(next, 10, "CCS_RECEIVED_EARLY", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:1018")))
            [] type = 23 /\ ssl.isAppAllowed -> TlsNextRecord([next EXCEPT !.ssl.app = Append(@, octets)], wanted)
            [] type = 23 -> Failed(TlsFail(next, 10, "UNEXPECTED_RECORD", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:1119")))
            [] OTHER -> Failed(TlsFail(next, 10, "UNEXPECTED_RECORD", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:1077")))

\* The next message of a handshake as [r, kind, body]. The kind is its type, 257 for a change of ciphers, or -1 where there is none. A message that may not come fails before its body is there.
TlsMessageLimit(ssl, type) ==
  CASE type = 257 -> 1 [] ssl.isServer /\ type = 1 -> 131396 [] type = 2 -> 65607 [] type = 11 -> 102400 [] type = 12 -> 102400 [] type = 13 -> 102400 [] type = 14 -> 0 [] type = 16 -> 2048 [] type = 15 -> 65539
    [] type = 20 -> 64 [] type = 4 -> (IF ssl.version = 772 THEN 131338 ELSE 65541) [] type = 22 -> 16384 [] type = 8 -> 20000 [] type = 24 -> 1 [] type = 0 -> 0 [] OTHER -> 16384
TlsNextMessage(r) ==
  LET partial == r.ssl.partial
      type == partial[1]
      size == TlsNumber(SubSeq(partial, 2, 4))
      message == SubSeq(partial, 1, 4 + size)
      rest == [r EXCEPT !.ssl.partial = SubSeq(partial, 5 + size, Len(partial))]
      kept == [rest EXCEPT !.ssl.before = rest.ssl.transcript, !.ssl.transcript = IF type = 0 \/ (TlsIsModern(r.ssl) /\ type \in {4, 24}) THEN @ ELSE @ \o message]
      next == TlsNextRecord(r, 22)
      Nothing(did) == [r |-> did, kind |-> 0 - 1, body |-> <<>>]
      Refused(did) == IF did.ssl.isServer THEN TlsFail(did, 10, "UNEXPECTED_MESSAGE", N("ossl_statem_server_read_transition"), N("statem/statem_srvr.c:340")) ELSE TlsFail(did, 10, "UNEXPECTED_MESSAGE", N("ossl_statem_client_read_transition"), N("statem/statem_clnt.c:423"))
  IN IF Len(partial) >= 4 THEN
       (IF type = 0 /\ size = 0 /\ ~r.ssl.isServer /\ ~TlsIsOpen(r.ssl) THEN TlsNextMessage(rest)
        ELSE IF type \notin r.ssl.expects THEN Nothing(Refused(r))
        ELSE IF size > TlsMessageLimit(r.ssl, type) THEN Nothing(TlsFail(r, 47, "EXCESSIVE_MESSAGE_SIZE", N("read_state_machine"), N("statem/statem.c:636")))
        ELSE IF Len(partial) >= 4 + size THEN [r |-> kept, kind |-> type, body |-> SubSeq(message, 5, 4 + size)]
        ELSE IF next.record = Absent \/ next.record.type = 0 THEN Nothing(next.r) ELSE IF next.record.type = 20 THEN Nothing(TlsFail(next.r, 10, "CCS_RECEIVED_EARLY", N("ssl3_read_bytes"), N("record/rec_layer_s3.c:772"))) ELSE TlsNextMessage([next.r EXCEPT !.ssl.partial = @ \o next.record.octets]))
     ELSE IF next.record = Absent THEN Nothing(next.r)
     ELSE CASE next.record.type = 0 -> Nothing(next.r)
            [] next.record.type = 20 -> (IF next.record.octets # <<1>> THEN Nothing(TlsFail(next.r, 10, "BAD_CHANGE_CIPHER_SPEC", N("tls_get_message_header"), N("statem/statem_lib.c:1582"))) ELSE IF 257 \notin r.ssl.expects THEN Nothing(Refused(next.r)) ELSE [r |-> next.r, kind |-> 257, body |-> <<>>])
            [] OTHER -> TlsNextMessage([next.r EXCEPT !.ssl.partial = @ \o next.record.octets])

\* Secrets of TLS 1.3.
TlsLog(r, label, secret) == TlsTell(r, "log", <<label, r.ssl.clientRandom, secret>>)
TlsReadWith(r, secret) == [r EXCEPT !.ssl.read = TlsModernWay(r.ssl.suite, secret), !.ssl.readSecret = secret]
TlsWriteWith(r, secret) == [r EXCEPT !.ssl.write = TlsModernWay(r.ssl.suite, secret), !.ssl.writeSecret = secret]
TlsEarlySecret(ssl, psk) == TlsAdvance(ssl.suite.hash, <<>>, IF psk = <<>> THEN TlsZeros(ssl.suite.hash) ELSE psk)
\* After the server's hello: the secrets of the handshake. A hit starts from its session's secret.
TlsBeginSecrets(r, shared) ==
  LET ssl == r.ssl
      hash == ssl.suite.hash
      handshake == TlsAdvance(hash, TlsEarlySecret(ssl, IF ssl.isHit THEN ssl.session.master ELSE <<>>), IF shared = <<>> THEN TlsZeros(hash) ELSE shared)
  IN [r EXCEPT !.ssl.handshake = WebWhole(handshake), !.ssl.master = WebWhole(TlsAdvance(hash, handshake, TlsZeros(hash)))]
TlsHandshakeSecret(ssl, isClient) == WebWhole(TlsDerive(ssl.suite.hash, ssl.handshake, IF isClient THEN N("c hs traffic") ELSE N("s hs traffic"), ssl.transcript))
TlsClientHandshakeLabel == N("CLIENT_HANDSHAKE_TRAFFIC_SECRET")
TlsServerHandshakeLabel == N("SERVER_HANDSHAKE_TRAFFIC_SECRET")
\* After the server's last message: the secrets of what follows, for the server's way at once.
TlsOpenSecrets(r) ==
  LET ssl == r.ssl
      Of(label) == WebWhole(TlsDerive(ssl.suite.hash, ssl.master, label, ssl.transcript))
      next == [r EXCEPT !.ssl.exporter = Of(N("exp master")), !.ssl.serverSecret = Of(N("s ap traffic")), !.ssl.clientSecret = Of(N("c ap traffic"))]
  IN TlsLog(TlsLog(next, N("EXPORTER_SECRET"), next.ssl.exporter), N("SERVER_TRAFFIC_SECRET_0"), next.ssl.serverSecret)
TlsFinishedMac(hash, secret, messages) == LET key == TlsExpandLabel(hash, secret, N("finished"), <<>>, DigestSizes[hash][2]) IN WebWhole(MacOf(hash, key, DigestOf(hash, messages)))
\* What a side's Finished says after the messages so far.
TlsFinishedOf(ssl, isServer, secret, messages) ==
  IF TlsIsModern(ssl) THEN TlsFinishedMac(ssl.suite.hash, secret, messages)
  ELSE TlsPrf(ssl.version, TlsHash(ssl.version, ssl.suite), ssl.session.master, IF isServer THEN N("server finished") ELSE N("client finished"), TlsMessagesDigest(ssl.version, ssl.suite, messages), 12)
TlsSendFinished(r) ==
  LET ssl == r.ssl
      octets == WebWhole(TlsFinishedOf(ssl, ssl.isServer, ssl.writeSecret, ssl.transcript))
      logged == IF TlsIsModern(ssl) THEN r ELSE TlsLog(r, N("CLIENT_RANDOM"), ssl.session.master)
  IN TlsSend(IF ssl.isServer THEN [logged EXCEPT !.ssl.serverDone = octets] ELSE [logged EXCEPT !.ssl.clientDone = octets], 20, octets)
TlsTakeFinished(r, body) ==
  LET ssl == r.ssl
      isModern == TlsIsModern(ssl)
      good == TlsFinishedOf(ssl, ~ssl.isServer, ssl.readSecret, ssl.before)
      next == [r EXCEPT !.ssl.isChanged = FALSE]
  IN IF isModern /\ ssl.partial # <<>> THEN TlsFail(r, 10, "NOT_ON_RECORD_BOUNDARY", N("tls_process_finished"), N("statem/statem_lib.c:874")) ELSE IF ~isModern /\ ~ssl.isChanged THEN TlsFail(r, 10, "GOT_A_FIN_BEFORE_A_CCS", N("tls_process_finished"), N("statem/statem_lib.c:880")) ELSE IF Len(body) # Len(good) THEN TlsFail(next, 50, "BAD_DIGEST_LENGTH", N("tls_process_finished"), N("statem/statem_lib.c:888")) ELSE IF body # WebWhole(good) THEN TlsFail(next, 51, "DIGEST_CHECK_FAILED", N("tls_process_finished"), N("statem/statem_lib.c:902"))
     ELSE IF ssl.isServer THEN [next EXCEPT !.ssl.clientDone = body] ELSE [next EXCEPT !.ssl.serverDone = body]

\* Secrets of TLS 1.2 and before.
TlsMasterOf(ssl, premaster) ==
  LET hash == TlsHash(ssl.version, ssl.suite) IN
  WebWhole(IF ssl.isExtended THEN TlsPrf(ssl.version, hash, premaster, N("extended master secret"), TlsMessagesDigest(ssl.version, ssl.suite, ssl.transcript), 48) ELSE TlsPrf(ssl.version, hash, premaster, N("master secret"), ssl.clientRandom \o ssl.serverRandom, 48))
TlsOlderKeys(r) ==
  LET ssl == r.ssl IN [r EXCEPT !.ssl.nextWays = TlsOlderWays(ssl.version, ssl.suite, WebWhole(TlsPrf(ssl.version, TlsHash(ssl.version, ssl.suite), ssl.session.master, N("key expansion"), ssl.serverRandom \o ssl.clientRandom, TlsBlockSize(ssl.suite))), ssl.isEtm)]
TlsWriteOlder(r) == LET keyed == IF r.ssl.nextWays = <<>> THEN TlsOlderKeys(r) ELSE r IN [TlsSendChange(keyed) EXCEPT !.ssl.write = keyed.ssl.nextWays[IF r.ssl.isServer THEN 2 ELSE 1]]
TlsTakeChange(r) ==
  LET keyed == IF r.ssl.nextWays = <<>> THEN TlsOlderKeys(r) ELSE r IN IF r.ssl.suite = Absent THEN TlsFail(r, 10, "CCS_RECEIVED_EARLY", N("tls_process_change_cipher_spec"), N("statem/statem_lib.c:815")) ELSE [keyed EXCEPT !.ssl.read = keyed.ssl.nextWays[IF r.ssl.isServer THEN 1 ELSE 2], !.ssl.isChanged = TRUE, !.ssl.expects = {20}]
\* The shared secret as TLS 1.2 uses it, with the PSK where the suite has one.
TlsPskSecret(suite, psk, other) == LET first == IF suite.kx = "PSK" THEN Repeat(0, Len(psk)) ELSE other IN IF TlsIsPsk(suite) THEN TlsLong(first) \o TlsLong(psk) ELSE other

\* The certificates of a pair as a message, and those of one that came: [r, chain], the first one being its sender's.
TlsPairChain(r, kind) == LET pair == TlsPairAt(r.ssl, kind) IN <<pair.certificate>> \o (IF pair.chain # <<>> THEN pair.chain ELSE TlsStoredChain([r.ssl.tls EXCEPT !.trust = r.ssl.store], pair.certificate, TlsSeconds(r.s)))
TlsCertificateBody(ssl, chain) ==
  LET isModern == TlsIsModern(ssl)
      First(i) == IF i = 1 /\ ssl.statusExpected /\ ssl.isServer THEN TlsExtension(5, <<1>> \o TlsLonger(ssl.status)) ELSE <<>>
  IN (IF isModern THEN <<0>> ELSE <<>>) \o TlsLonger(FoldLeftSeq([i \in DOMAIN chain |-> TlsLonger(chain[i]) \o (IF isModern THEN TlsLong(First(i)) ELSE <<>>)] @@ <<>>))
\* Text that a side signs to prove its key.
TlsProofText(ssl, isServer, messages) ==
  IF TlsIsModern(ssl) THEN Repeat(32, 64) \o (IF isServer THEN N("TLS 1.3, server CertificateVerify") ELSE N("TLS 1.3, client CertificateVerify")) \o <<0>> \o DigestOf(ssl.suite.hash, messages) ELSE messages
TlsSendProof(r) ==
  LET ssl == r.ssl
      signed == TlsSign(r.s, ssl.scheme, TlsPairAt(ssl, ssl.kind).key, TlsProofText(ssl, ssl.isServer, ssl.transcript))
  IN TlsSend([r EXCEPT !.s = signed.s], 15, (IF ssl.version >= 771 THEN TlsPair(ssl.scheme.id) ELSE <<>>) \o TlsLong(WebWhole(signed.octets)))
\* Checks an algorithm that the other side signs with (tls12_check_peer_sigalg), as [r, scheme].
TlsCheckScheme(r, id, key) ==
  LET ssl == r.ssl
      scheme == NodeSchemeOf(id)
      isModern == TlsIsModern(ssl)
      Bad(did) == [r |-> did, scheme |-> Absent]
      group == TlsGroupOfCurve(key.curve)
      isOurs == \E i \in DOMAIN TlsGroupIds(ssl.tls) : TlsGroupIds(ssl.tls)[i] = group
      isTheirs == ~ssl.isServer \/ ssl.theirGroups = <<>> \/ group \in Range(ssl.theirGroups)
  IN IF isModern /\ key.name = "DSA" THEN Bad(TlsFail(r, 47, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2718"))) ELSE IF scheme = Absent THEN Bad(TlsFail(r, 47, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2729"))) ELSE IF ~TlsSchemeFits(ssl, scheme) THEN Bad(TlsFail(r, 47, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2729")))
     ELSE IF isModern /\ (scheme.hash \in {"SHA-1", "SHA-224"} \/ scheme.padding = 1) THEN Bad(TlsFail(r, 47, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2758"))) ELSE IF scheme.key # key.name THEN (IF {scheme.key, key.name} \subseteq {"RSA", "RSA-PSS"} THEN Bad(TlsFail(r, 47, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2766"))) ELSE Bad(TlsFail(r, 47, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2758"))))
     ELSE IF key.name = "EC" /\ isModern /\ scheme.curve # <<>> /\ TlsGroupOfCurve(scheme.curve) # group THEN Bad(TlsFail(r, 47, "WRONG_CURVE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2777"))) ELSE IF key.name = "EC" /\ ~isModern /\ ~(isOurs /\ isTheirs /\ TlsGroupIsAllowed(ssl.tls, group)) THEN Bad(TlsFail(r, 47, "WRONG_CURVE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2784")))
     ELSE IF id \notin Range(TlsSchemes(ssl.tls)) /\ scheme.hash # "SHA-1" THEN Bad(TlsFail(r, 40, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2810"))) ELSE IF ssl.tls.level > 0 /\ TlsSchemeBits(scheme) < NodeLevelBits(ssl.tls.level) THEN Bad(TlsFail(r, 40, "WRONG_SIGNATURE_TYPE", N("tls12_check_peer_sigalg"), N("t1_lib.c:2825")))
     ELSE [r |-> [r EXCEPT !.ssl.theirScheme = scheme], scheme |-> scheme]
\* A Finished or a key exchange before TLS 1.2 names no algorithm, so the key does.
TlsTakeProof(r, body) ==
  LET ssl == r.ssl
      key == TlsPeerKey(ssl)
      isNamed == ssl.version >= 771
      named == TlsTakeNumber(TlsReader(body), 2)
      checked == TlsCheckScheme(r, named.v, key)
      took == TlsTakeSized(IF isNamed THEN named.reader ELSE TlsReader(body), 2)
      scheme == IF isNamed THEN checked.scheme ELSE TlsSchemeOfKind(ssl, key.name)
      next == IF isNamed THEN checked.r ELSE [r EXCEPT !.ssl.theirScheme = scheme]
  IN IF key.name \notin NodeTlsKinds THEN TlsFail(r, 47, "SIGNATURE_FOR_NON_SIGNING_CERTIFICATE", N("tls_process_cert_verify"), N("statem/statem_lib.c:472")) ELSE IF isNamed /\ named.v = Empty THEN TlsFail(r, 50, "BAD_PACKET", N("tls_process_cert_verify"), N("statem/statem_lib.c:480")) ELSE IF TlsIsLost(next) THEN next ELSE IF scheme = Absent THEN TlsFail(r, 80, "LEGACY_SIGALG_DISALLOWED_OR_UNSUPPORTED", N("tls_process_cert_verify"), N("statem/statem_lib.c:489"))
     ELSE IF took.v = Empty THEN TlsFail(next, 50, "LENGTH_MISMATCH", N("tls_process_cert_verify"), N("statem/statem_lib.c:518")) ELSE IF TlsLeft(took.reader) # 0 THEN TlsFail(next, 50, "LENGTH_MISMATCH", N("tls_process_cert_verify"), N("statem/statem_lib.c:527"))
     ELSE IF ~TlsVerify(scheme, key, TlsProofText(ssl, ~ssl.isServer, ssl.before), took.v) THEN TlsFail(next, 51, "BAD_SIGNATURE", N("tls_process_cert_verify"), N("statem/statem_lib.c:591")) ELSE next

\* Chooses the pair and the algorithm to sign with (tls_choose_sigalg). Without a fitting one, scheme is Absent, which fails where it has to be there.
TlsModernFits(ssl, id) ==
  LET scheme == NodeSchemeOf(id)
      key == TlsPairAt(ssl, scheme.key).key
  IN IF scheme.hash \in {"SHA-1", "SHA-224"} \/ scheme.key = "DSA" \/ scheme.padding = 1 THEN FALSE ELSE IF ~TlsIsUsable(ssl, scheme, scheme.key) THEN FALSE
     ELSE IF scheme.key = "EC" THEN scheme.curve = <<>> \/ TlsGroupOfCurve(key.curve) = TlsGroupOfCurve(scheme.curve) ELSE TlsKeyHolds(key, scheme)
TlsOlderFits(ssl, id) ==
  LET scheme == NodeSchemeOf(id) IN
  IF ~TlsSchemeFits(ssl, scheme) THEN FALSE ELSE IF ssl.isServer /\ (scheme.key \notin TlsAuthKinds(ssl.suite.auth) \/ (scheme.key = "RSA-PSS" /\ ssl.suite.kx = "RSA")) THEN FALSE ELSE IF ~ssl.isServer /\ scheme.key # ssl.tls.pair THEN FALSE
  ELSE IF ~TlsIsUsable(ssl, scheme, scheme.key) THEN FALSE ELSE TlsKeyHolds(TlsPairAt(ssl, scheme.key).key, scheme)
TlsLegacyKind(ssl) == IF ~ssl.isServer THEN ssl.tls.pair ELSE CASE ssl.suite.auth = "RSA" -> "RSA" [] ssl.suite.auth = "DSS" -> "DSA" [] ssl.suite.auth = "ECDSA" -> "EC" [] OTHER -> Absent
TlsChooseScheme(r, isFatal) ==
  LET ssl == r.ssl
      none == [r EXCEPT !.ssl.scheme = Absent, !.ssl.kind = Absent]
      isModern == TlsIsModern(ssl)
      fitting == SelectSeq(ssl.shared, LAMBDA id : IF isModern THEN TlsModernFits(ssl, id) ELSE TlsOlderFits(ssl, id))
      Chosen(scheme) == [r EXCEPT !.ssl.scheme = scheme, !.ssl.kind = IF scheme = TlsOldRsa THEN "RSA" ELSE scheme.key]
      kind == TlsLegacyKind(ssl)
      legacy == IF kind = Absent THEN Absent ELSE TlsSchemeOfKind(ssl, kind)
      Lost(did) == IF isFatal THEN did ELSE none
  IN CASE isModern -> (IF fitting = <<>> THEN Lost(TlsFail(none, 40, "NO_SUITABLE_SIGNATURE_ALGORITHM", N("tls_choose_sigalg"), N("t1_lib.c:4637"))) ELSE Chosen(NodeSchemeOf(fitting[1])))
       [] ~TlsIsCertified(ssl.suite) -> none
       [] ~ssl.isServer /\ kind = Absent -> none
       [] ~ssl.isServer /\ ~TlsHasPair(ssl, kind) -> none
       [] ssl.version = 771 /\ ssl.theirSchemes # Absent -> (IF fitting = <<>> THEN Lost(TlsFail(none, 40, "NO_SUITABLE_SIGNATURE_ALGORITHM", N("tls_choose_sigalg"), N("t1_lib.c:4716"))) ELSE Chosen(NodeSchemeOf(fitting[1])))
       [] ssl.version = 771 -> (IF legacy = Absent THEN Lost(TlsFail(none, 40, "NO_SUITABLE_SIGNATURE_ALGORITHM", N("tls_choose_sigalg"), N("t1_lib.c:4730"))) ELSE IF legacy.id \notin Range(TlsSchemes(ssl.tls)) \/ ~TlsHasPair(ssl, kind) THEN Lost(TlsFail(none, 40, "WRONG_SIGNATURE_TYPE", N("tls_choose_sigalg"), N("t1_lib.c:4745"))) ELSE Chosen(legacy))
       [] OTHER -> (IF legacy = Absent THEN Lost(TlsFail(none, 80, "NO_SUITABLE_SIGNATURE_ALGORITHM", N("tls_choose_sigalg"), N("t1_lib.c:4754"))) ELSE Chosen([legacy EXCEPT !.key = kind]))

\* A change of keys after a handshake in TLS 1.3. One that asks gets an answer.
TlsNextSecret(ssl, secret) == WebWhole(TlsExpandLabel(ssl.suite.hash, secret, N("traffic upd"), <<>>, DigestSizes[ssl.suite.hash][2]))
TlsSendUpdate(r, isAsking) == LET told == TlsSend(r, 24, <<IF isAsking THEN 1 ELSE 0>>) IN TlsWriteWith(told, TlsNextSecret(told.ssl, told.ssl.writeSecret))
TlsTakeUpdate(r, body) ==
  LET next == TlsReadWith(r, TlsNextSecret(r.ssl, r.ssl.readSecret)) IN
  IF r.ssl.partial # <<>> THEN TlsFail(r, 10, "NOT_ON_RECORD_BOUNDARY", N("tls_process_key_update"), N("statem/statem_lib.c:722")) ELSE IF Len(body) # 1 THEN TlsFail(r, 50, "BAD_KEY_UPDATE", N("tls_process_key_update"), N("statem/statem_lib.c:728")) ELSE IF body[1] > 1 THEN TlsFail(r, 47, "BAD_KEY_UPDATE", N("tls_process_key_update"), N("statem/statem_lib.c:738")) ELSE IF body[1] = 1 /\ ~r.ssl.isShut THEN TlsSendUpdate(next, FALSE) ELSE next
\* The octets that both sides can make of the connection's secrets (SSL_export_keying_material). context is Absent where none was given.
TlsExport(ssl, label, context, size) ==
  LET hash == ssl.suite.hash
      given == IF context = Absent THEN <<>> ELSE context
      seed == ssl.clientRandom \o ssl.serverRandom \o (IF context = Absent THEN <<>> ELSE TlsLong(context))
  IN IF TlsIsModern(ssl) THEN TlsExpandLabel(hash, TlsDerive(hash, ssl.exporter, label, <<>>), N("exporter"), DigestOf(hash, given), size) ELSE TlsPrf(ssl.version, TlsHash(ssl.version, ssl.suite), ssl.session.master, label, seed, size)

\* Runs a handshake as far as its input lets it.
TlsDone(r) == TlsTell([r EXCEPT !.ssl.state = "open", !.ssl.isFirst = FALSE, !.ssl.renegotiates = FALSE, !.ssl.isAppAllowed = FALSE, !.ssl.nextWays = <<>>, !.ssl.own = Absent, !.ssl.expects = IF TlsIsModern(r.ssl) THEN (IF r.ssl.isServer THEN {24} ELSE {4, 24}) ELSE IF r.ssl.isServer THEN {1} ELSE {0}], "done", Absent)
TlsRunHandshake(r) ==
  LET got == TlsNextMessage(r) IN
  IF TlsIsLost(r) \/ TlsIsOpen(r.ssl) \/ r.ssl.isWaiting THEN r
  ELSE IF r.ssl.state = "read" THEN (IF got.kind < 0 THEN got.r ELSE IF got.kind = 257 THEN TlsRunHandshake(TlsTakeChange(got.r)) ELSE TlsRunHandshake(IF r.ssl.isServer THEN TlsServerTake(got.r, got.kind, got.body) ELSE TlsClientTake(got.r, got.kind, got.body)))
  ELSE TlsRunHandshake(IF r.ssl.isServer THEN TlsServerWrite(r) ELSE TlsClientWrite(r))
\* A handshake's message after the first handshake.
TlsTakeLater(r, type, body) ==
  CASE type = 24 -> TlsTakeUpdate(r, body) [] type = 4 -> TlsClientTicket(r, body) [] type = 0 -> (IF 30 \in r.ssl.options THEN TlsAlert(r, 1, 100) ELSE TlsRunHandshake(TlsBegin([r EXCEPT !.ssl.renegotiates = TRUE])))
    [] OTHER -> TlsRunHandshake(TlsServerTake([TlsBegin([r EXCEPT !.ssl.renegotiates = TRUE]) EXCEPT !.ssl.transcript = TlsMessageOf(1, body), !.ssl.before = <<>>], 1, body))
\* Starts the handshake that waits for the connection's next use.
TlsReady(r) ==
  LET woken == [r EXCEPT !.ssl.isWaiting = FALSE] IN
  IF r.ssl.state = "before" THEN TlsBegin(woken) ELSE IF ~r.ssl.isAgain \/ ~TlsIsOpen(r.ssl) THEN woken ELSE IF r.ssl.isServer THEN NodeStop(N("tls"), "server that asks for a new handshake")
  ELSE TlsBegin([woken EXCEPT !.ssl.isAgain = FALSE, !.ssl.renegotiates = TRUE])
\* Writes octets, as [r, kind]: "done", "want" or "lost" (SSL_write).
TlsWriteAll(r, octets) ==
  LET ran == TlsRunHandshake(TlsReady(r)) IN
  IF r.ssl.isShut THEN [r |-> [TlsFail(r, 0 - 1, "PROTOCOL_IS_SHUTDOWN", N("ssl_write_internal"), N("ssl_lib.c:2552")) EXCEPT !.ssl.state = r.ssl.state], kind |-> "lost"] ELSE IF TlsIsLost(ran) THEN [r |-> ran, kind |-> "lost"] ELSE IF ~TlsIsOpen(ran.ssl) THEN [r |-> ran, kind |-> "want"]
  ELSE [r |-> TlsWriteData(ran, octets), kind |-> "done"]
\* Tells the other side that this one ends, and reads what is there already (SSL_shutdown, twice).
TlsShutdown(r) ==
  LET sent == IF r.ssl.isShut THEN r ELSE [TlsAlert(r, 1, 0) EXCEPT !.ssl.isShut = TRUE]
      next == TlsNextRecord(sent, 0)
  IN IF r.ssl.state = "before" THEN [r EXCEPT !.ssl.isShut = TRUE, !.ssl.isTheirShut = TRUE] ELSE IF ~TlsIsOpen(r.ssl) THEN r ELSE IF r.ssl.isTheirShut \/ r.ssl.input = <<>> THEN sent
     ELSE IF next.record = Absent THEN next.r ELSE IF next.record.type = 22 THEN [next.r EXCEPT !.ssl.partial = @ \o next.record.octets] ELSE next.r
\* Reads what the other side wrote, as [r, kind, octets]: "data", "want", "end" or "lost" (SSL_read).
TlsReadData(r) ==
  LET ran == TlsRunHandshake(TlsReady(r))
      ssl == ran.ssl
      next == TlsNextRecord(ran, 23)
      Give(did, kind, octets) == [r |-> did, kind |-> kind, octets |-> octets]
      message == TlsNextMessage(ran)
      Later(got) == IF got.kind < 0 THEN TlsReadIdle(got.r) ELSE TlsReadData(TlsTakeLater(got.r, got.kind, got.body))
  IN IF TlsIsLost(ran) THEN Give(ran, "lost", <<>>)
     ELSE IF ssl.app # <<>> THEN Give([ran EXCEPT !.ssl.app = Tail(@)], "data", ssl.app[1])
     ELSE IF ssl.isTheirShut THEN Give(ran, "end", <<>>)
     ELSE IF ~TlsIsOpen(ssl) THEN Give(ran, "want", <<>>)
     ELSE IF Len(ssl.partial) >= 4 THEN Later(message)
     ELSE IF next.record = Absent THEN TlsReadIdle(next.r)
     ELSE CASE next.record.type = 0 -> Give(next.r, "end", <<>>) [] next.record.type = 23 -> Give(next.r, "data", next.record.octets) [] OTHER -> TlsReadData([next.r EXCEPT !.ssl.partial = @ \o next.record.octets])
TlsReadIdle(r) == [r |-> r, kind |-> IF TlsIsLost(r) THEN "lost" ELSE IF r.ssl.isTheirShut THEN "end" ELSE "want", octets |-> <<>>]
