\* What both sides of a TLS connection choose from: extensions, groups, signatures, suites and sessions (OpenSSL's extensions.c, t1_lib.c, s3_lib.c and ssl_sess.c).
TlsReasons ==
  [APPLICATION_DATA_AFTER_CLOSE_NOTIFY |-> <<N("0A000123"), N("application data after close notify")>>, APP_DATA_IN_HANDSHAKE |-> <<N("0A000064"), N("app data in handshake")>>,
   ATTEMPT_TO_REUSE_SESSION_IN_DIFFERENT_CONTEXT |-> <<N("0A000110"), N("attempt to reuse session in different context")>>, BAD_CHANGE_CIPHER_SPEC |-> <<N("0A000067"), N("bad change cipher spec")>>,
   BAD_CIPHER |-> <<N("0A0000BA"), N("bad cipher")>>, BAD_DH_VALUE |-> <<N("0A000066"), N("bad dh value")>>, BAD_DIGEST_LENGTH |-> <<N("0A00006F"), N("bad digest length")>>, BAD_ECPOINT |-> <<N("0A000132"), N("bad ecpoint")>>,
   BAD_EXTENSION |-> <<N("0A00006E"), N("bad extension")>>, BAD_KEY_SHARE |-> <<N("0A00006C"), N("bad key share")>>, BAD_KEY_UPDATE |-> <<N("0A00007A"), N("bad key update")>>,
   BAD_LEGACY_VERSION |-> <<N("0A000124"), N("bad legacy version")>>, BAD_LENGTH |-> <<N("0A00010F"), N("bad length")>>, BAD_PACKET |-> <<N("0A0000F0"), N("bad packet")>>,
   BAD_PROTOCOL_VERSION_NUMBER |-> <<N("0A000074"), N("bad protocol version number")>>, BAD_PSK_IDENTITY |-> <<N("0A000072"), N("bad psk identity")>>, BAD_RECORD_TYPE |-> <<N("0A0001BB"), N("bad record type")>>,
   BAD_SIGNATURE |-> <<N("0A00007B"), N("bad signature")>>, BINDER_DOES_NOT_VERIFY |-> <<N("0A0000FD"), N("binder does not verify")>>, CALLBACK_FAILED |-> <<N("0A0000EA"), N("callback failed")>>,
   CCS_RECEIVED_EARLY |-> <<N("0A000085"), N("ccs received early")>>, CERT_CB_ERROR |-> <<N("0A000179"), N("cert cb error")>>, CERT_LENGTH_MISMATCH |-> <<N("0A000087"), N("cert length mismatch")>>,
   CIPHERSUITE_DIGEST_HAS_CHANGED |-> <<N("0A0000DA"), N("ciphersuite digest has changed")>>, COMPRESSION_DISABLED |-> <<N("0A000157"), N("compression disabled")>>,
   DATA_BETWEEN_CCS_AND_FINISHED |-> <<N("0A000091"), N("data between ccs and finished")>>, DATA_LENGTH_TOO_LONG |-> <<N("0A000092"), N("data length too long")>>, DECRYPTION_FAILED |-> <<N("0A000093"), N("decryption failed")>>,
   DECRYPTION_FAILED_OR_BAD_RECORD_MAC |-> <<N("0A000119"), N("decryption failed or bad record mac")>>, DH_KEY_TOO_SMALL |-> <<N("0A00018A"), N("dh key too small")>>,
   DH_PUBLIC_VALUE_LENGTH_IS_WRONG |-> <<N("0A000094"), N("dh public value length is wrong")>>, DIGEST_CHECK_FAILED |-> <<N("0A000095"), N("digest check failed")>>,
   ENCRYPTED_LENGTH_TOO_LONG |-> <<N("0A000096"), N("encrypted length too long")>>, ERROR_IN_RECEIVED_CIPHER_LIST |-> <<N("0A000097"), N("error in received cipher list")>>, ERR_R_ASN1_LIB |-> <<N("0A08000D"), N("ASN1 lib")>>,
   ERR_R_INTERNAL_ERROR |-> <<N("0A0C0103"), N("internal error")>>, EXCESSIVE_MESSAGE_SIZE |-> <<N("0A000098"), N("excessive message size")>>, EXTRA_DATA_IN_MESSAGE |-> <<N("0A000099"), N("extra data in message")>>,
   GOT_A_FIN_BEFORE_A_CCS |-> <<N("0A00009A"), N("got a fin before a ccs")>>, HTTPS_PROXY_REQUEST |-> <<N("0A00009B"), N("https proxy request")>>, HTTP_REQUEST |-> <<N("0A00009C"), N("http request")>>,
   INAPPROPRIATE_FALLBACK |-> <<N("0A000175"), N("inappropriate fallback")>>, INCONSISTENT_EXTMS |-> <<N("0A000068"), N("inconsistent extms")>>, INVALID_ALERT |-> <<N("0A0000CD"), N("invalid alert")>>,
   INVALID_CCS_MESSAGE |-> <<N("0A000104"), N("invalid ccs message")>>, INVALID_COMPRESSION_ALGORITHM |-> <<N("0A000155"), N("invalid compression algorithm")>>, INVALID_CONTEXT |-> <<N("0A00011A"), N("invalid context")>>,
   INVALID_MAX_EARLY_DATA |-> <<N("0A0000AE"), N("invalid max early data")>>, INVALID_SESSION_ID |-> <<N("0A0003E7"), N("invalid session id")>>, INVALID_STATUS_RESPONSE |-> <<N("0A000148"), N("invalid status response")>>,
   LEGACY_SIGALG_DISALLOWED_OR_UNSUPPORTED |-> <<N("0A00014D"), N("legacy sigalg disallowed or unsupported")>>, LENGTH_MISMATCH |-> <<N("0A00009F"), N("length mismatch")>>,
   LENGTH_TOO_SHORT |-> <<N("0A0000A0"), N("length too short")>>, MISSING_RSA_ENCRYPTING_CERT |-> <<N("0A0000A9"), N("missing rsa encrypting cert")>>,
   MISSING_SIGALGS_EXTENSION |-> <<N("0A000070"), N("missing sigalgs extension")>>, MISSING_SIGNING_CERT |-> <<N("0A0000DD"), N("missing signing cert")>>,
   MISSING_SUPPORTED_GROUPS_EXTENSION |-> <<N("0A0000D1"), N("missing supported groups extension")>>, MISSING_SUPPORTED_VERSIONS_EXTENSION |-> <<N("0A0001A4"), N("missing supported versions extension")>>,
   MISSING_TMP_DH_KEY |-> <<N("0A0000AB"), N("missing tmp dh key")>>, MISSING_TMP_ECDH_KEY |-> <<N("0A000137"), N("missing tmp ecdh key")>>,
   MIXED_HANDSHAKE_AND_NON_HANDSHAKE_DATA |-> <<N("0A000125"), N("mixed handshake and non handshake data")>>, NOT_ON_RECORD_BOUNDARY |-> <<N("0A0000B6"), N("not on record boundary")>>,
   NO_APPLICATION_PROTOCOL |-> <<N("0A0000EB"), N("no application protocol")>>, NO_CHANGE_FOLLOWING_HRR |-> <<N("0A0000D6"), N("no change following hrr")>>, NO_CIPHERS_AVAILABLE |-> <<N("0A0000B5"), N("no ciphers available")>>,
   NO_CIPHERS_SPECIFIED |-> <<N("0A0000B7"), N("no ciphers specified")>>, NO_COMPRESSION_SPECIFIED |-> <<N("0A0000BB"), N("no compression specified")>>, NO_PROTOCOLS_AVAILABLE |-> <<N("0A0000BF"), N("no protocols available")>>,
   NO_RENEGOTIATION |-> <<N("0A000153"), N("no renegotiation")>>, NO_SHARED_CIPHER |-> <<N("0A0000C1"), N("no shared cipher")>>, NO_SHARED_SIGNATURE_ALGORITHMS |-> <<N("0A000178"), N("no shared signature algorithms")>>,
   NO_SUITABLE_GROUPS |-> <<N("0A000127"), N("no suitable groups")>>, NO_SUITABLE_KEY_SHARE |-> <<N("0A000065"), N("no suitable key share")>>,
   NO_SUITABLE_SIGNATURE_ALGORITHM |-> <<N("0A000076"), N("no suitable signature algorithm")>>, OLD_SESSION_CIPHER_NOT_RETURNED |-> <<N("0A0000C5"), N("old session cipher not returned")>>,
   PEER_DID_NOT_RETURN_A_CERTIFICATE |-> <<N("0A0000C7"), N("peer did not return a certificate")>>, POST_HANDSHAKE_AUTH_ENCODING_ERR |-> <<N("0A000116"), N("post handshake auth encoding err")>>,
   PROTOCOL_IS_SHUTDOWN |-> <<N("0A0000CF"), N("protocol is shutdown")>>, PSK_IDENTITY_NOT_FOUND |-> <<N("0A0000DF"), N("psk identity not found")>>, PSK_NO_CLIENT_CB |-> <<N("0A0000E0"), N("psk no client cb")>>,
   PSK_NO_SERVER_CB |-> <<N("0A0000E1"), N("psk no server cb")>>, RECORD_LAYER_FAILURE |-> <<N("0A000139"), N("record layer failure")>>, RECORD_TOO_SMALL |-> <<N("0A00012A"), N("record too small")>>,
   RENEGOTIATION_ENCODING_ERR |-> <<N("0A000150"), N("renegotiation encoding err")>>, RENEGOTIATION_MISMATCH |-> <<N("0A000151"), N("renegotiation mismatch")>>,
   REQUIRED_CIPHER_MISSING |-> <<N("0A0000D7"), N("required cipher missing")>>, REQUIRED_COMPRESSION_ALGORITHM_MISSING |-> <<N("0A000156"), N("required compression algorithm missing")>>,
   SCSV_RECEIVED_WHEN_RENEGOTIATING |-> <<N("0A000159"), N("scsv received when renegotiating")>>, SESSION_ID_CONTEXT_UNINITIALIZED |-> <<N("0A000115"), N("session id context uninitialized")>>,
   SIGNATURE_ALGORITHMS_ERROR |-> <<N("0A000168"), N("signature algorithms error")>>, SIGNATURE_FOR_NON_SIGNING_CERTIFICATE |-> <<N("0A0000DC"), N("signature for non signing certificate")>>,
   SSL3_SESSION_ID_TOO_LONG |-> <<N("0A00012C"), N("ssl3 session id too long")>>, SSL_SESSION_VERSION_MISMATCH |-> <<N("0A0000D2"), N("ssl session version mismatch")>>,
   TLS_INVALID_ECPOINTFORMAT_LIST |-> <<N("0A00009D"), N("tls invalid ecpointformat list")>>, TOO_MANY_WARN_ALERTS |-> <<N("0A000199"), N("too many warn alerts")>>,
   UNABLE_TO_FIND_PUBLIC_KEY_PARAMETERS |-> <<N("0A0000EF"), N("unable to find public key parameters")>>, UNEXPECTED_CCS_MESSAGE |-> <<N("0A000106"), N("unexpected ccs message")>>,
   UNEXPECTED_MESSAGE |-> <<N("0A0000F4"), N("unexpected message")>>, UNEXPECTED_RECORD |-> <<N("0A0000F5"), N("unexpected record")>>, UNKNOWN_ALERT_TYPE |-> <<N("0A0000F6"), N("unknown alert type")>>,
   UNKNOWN_CERTIFICATE_TYPE |-> <<N("0A0000F7"), N("unknown certificate type")>>, UNKNOWN_CIPHER_RETURNED |-> <<N("0A0000F8"), N("unknown cipher returned")>>,
   UNSAFE_LEGACY_RENEGOTIATION_DISABLED |-> <<N("0A000152"), N("unsafe legacy renegotiation disabled")>>, UNSOLICITED_EXTENSION |-> <<N("0A0000D9"), N("unsolicited extension")>>,
   UNSUPPORTED_ELLIPTIC_CURVE |-> <<N("0A00013B"), N("unsupported elliptic curve")>>, UNSUPPORTED_PROTOCOL |-> <<N("0A000102"), N("unsupported protocol")>>,
   UNSUPPORTED_STATUS_TYPE |-> <<N("0A000149"), N("unsupported status type")>>, VERSION_TOO_LOW |-> <<N("0A00018C"), N("version too low")>>, WRONG_CERTIFICATE_TYPE |-> <<N("0A00017F"), N("wrong certificate type")>>,
   WRONG_CIPHER_RETURNED |-> <<N("0A000105"), N("wrong cipher returned")>>, WRONG_CURVE |-> <<N("0A00017A"), N("wrong curve")>>, WRONG_SIGNATURE_TYPE |-> <<N("0A000172"), N("wrong signature type")>>,
   WRONG_SSL_VERSION |-> <<N("0A00010A"), N("wrong ssl version")>>, WRONG_VERSION_NUMBER |-> <<N("0A00010B"), N("wrong version number")>>]
TlsAlertRows ==
  <<<<10, N("0A0003F2"), N("ssl/tls alert unexpected message")>>, <<20, N("0A0003FC"), N("ssl/tls alert bad record mac")>>, <<21, N("0A0003FD"), N("tlsv1 alert decryption failed")>>,
    <<22, N("0A0003FE"), N("tlsv1 alert record overflow")>>, <<30, N("0A000406"), N("ssl/tls alert decompression failure")>>, <<40, N("0A000410"), N("ssl/tls alert handshake failure")>>,
    <<41, N("0A000411"), N("ssl/tls alert no certificate")>>, <<42, N("0A000412"), N("ssl/tls alert bad certificate")>>, <<43, N("0A000413"), N("ssl/tls alert unsupported certificate")>>,
    <<44, N("0A000414"), N("ssl/tls alert certificate revoked")>>, <<45, N("0A000415"), N("ssl/tls alert certificate expired")>>, <<46, N("0A000416"), N("ssl/tls alert certificate unknown")>>,
    <<47, N("0A000417"), N("ssl/tls alert illegal parameter")>>, <<48, N("0A000418"), N("tlsv1 alert unknown ca")>>, <<49, N("0A000419"), N("tlsv1 alert access denied")>>, <<50, N("0A00041A"), N("tlsv1 alert decode error")>>,
    <<51, N("0A00041B"), N("tlsv1 alert decrypt error")>>, <<60, N("0A000424"), N("tlsv1 alert export restriction")>>, <<70, N("0A00042E"), N("tlsv1 alert protocol version")>>,
    <<71, N("0A00042F"), N("tlsv1 alert insufficient security")>>, <<80, N("0A000438"), N("tlsv1 alert internal error")>>, <<86, N("0A00043E"), N("tlsv1 alert inappropriate fallback")>>,
    <<90, N("0A000442"), N("tlsv1 alert user cancelled")>>, <<100, N("0A00044C"), N("tlsv1 alert no renegotiation")>>, <<109, N("0A000455"), N("tlsv13 alert missing extension")>>,
    <<110, N("0A000456"), N("tlsv1 unsupported extension")>>, <<111, N("0A000457"), N("tlsv1 certificate unobtainable")>>, <<112, N("0A000458"), N("tlsv1 unrecognized name")>>,
    <<113, N("0A000459"), N("tlsv1 bad certificate status response")>>, <<114, N("0A00045A"), N("tlsv1 bad certificate hash value")>>, <<115, N("0A00045B"), N("tlsv1 alert unknown psk identity")>>,
    <<116, N("0A00045C"), N("tlsv13 alert certificate required")>>, <<120, N("0A000460"), N("tlsv1 alert no application protocol")>>>>
\* The version, or 0 before the sides agree on one.
TlsVersionRow(tls, version) ==
  LET bit == CASE version = 769 -> 26 [] version = 770 -> 28 [] version = 771 -> 27 [] OTHER -> 29
  IN (tls.min = 0 \/ version >= tls.min) /\ (tls.max = 0 \/ version <= tls.max) /\ (version > 770 \/ tls.level = 0) /\ bit \notin tls.options
\* The lowest and the highest version, or Absent. A version that is off ends the run below it.
TlsVersionLimits(tls) ==
  LET Step(acc, version) == IF ~TlsVersionRow(tls, version) THEN [acc EXCEPT !.isHole = TRUE] ELSE IF acc.isHole THEN [min |-> version, max |-> version, isHole |-> FALSE] ELSE [acc EXCEPT !.min = version]
      did == WebFold(Step, [min |-> 0, max |-> 0, isHole |-> TRUE], <<772, 771, 770, 769>>)
  IN IF did.max = 0 THEN Absent ELSE <<did.min, did.max>>

\* Parts of messages. A reader is [octets, at], at being the place before the next octet, and Empty after it ran out.
TlsReader(octets) == [octets |-> octets, at |-> 0]
TlsLeft(reader) == Len(reader.octets) - reader.at
TlsTake(reader, count) ==
  IF reader = Empty THEN [reader |-> Empty, v |-> Empty] ELSE IF TlsLeft(reader) < count THEN [reader |-> Empty, v |-> Empty]
  ELSE [reader |-> [reader EXCEPT !.at = @ + count], v |-> SubSeq(reader.octets, reader.at + 1, reader.at + count)]
TlsTakeNumber(reader, count) == LET took == TlsTake(reader, count) IN IF took.v = Empty THEN took ELSE [took EXCEPT !.v = TlsNumber(@)]
TlsTakeSized(reader, count) == LET size == TlsTakeNumber(reader, count) IN IF size.v = Empty THEN size ELSE TlsTake(size.reader, size.v)
TlsRead(reader, kinds) ==
  LET Step(acc, kind) ==
        LET took == CASE kind[1] = "octets" -> TlsTake(acc.reader, kind[2]) [] kind[1] = "number" -> TlsTakeNumber(acc.reader, kind[2]) [] OTHER -> TlsTakeSized(acc.reader, kind[2])
        IN [reader |-> took.reader, v |-> Append(acc.v, took.v)]
  IN WebFold(Step, [reader |-> reader, v |-> <<>>], kinds)
\* Octets that are all of a list after its size, or Empty.
TlsWhole(octets, count) == LET took == TlsTakeSized(TlsReader(octets), count) IN IF took.v = Empty THEN Empty ELSE IF TlsLeft(took.reader) # 0 THEN Empty ELSE took.v
TlsPairs(octets) == IF Len(octets) % 2 = 1 THEN Empty ELSE [i \in 1..(Len(octets) \div 2) |-> 256 * octets[2 * i - 1] + octets[2 * i]] @@ <<>>
TlsPairsOf(numbers) == ConcatMap(numbers, TlsPair)
TlsSizedFrom(octets, at, count, acc) ==
  LET size == TlsNumber(SubSeq(octets, at + 1, at + count))
  IN IF at = Len(octets) THEN acc ELSE IF at + count > Len(octets) THEN Empty ELSE IF at + count + size > Len(octets) THEN Empty ELSE TlsSizedFrom(octets, at + count + size, count, Append(acc, SubSeq(octets, at + count + 1, at + count + size)))
TlsSizedList(octets, count) == TlsSizedFrom(octets, 0, count, <<>>)

\* Extensions, as [type, body] in the order in which they came.
TlsExtension(type, body) == TlsPair(type) \o TlsLong(body)
TlsExtensionsFrom(octets, at, acc) ==
  LET type == TlsNumber(SubSeq(octets, at + 1, at + 2))
      size == TlsNumber(SubSeq(octets, at + 3, at + 4))
  IN IF at = Len(octets) THEN acc ELSE IF at + 4 > Len(octets) THEN Empty ELSE IF at + 4 + size > Len(octets) THEN Empty ELSE TlsExtensionsFrom(octets, at + 4 + size, Append(acc, [type |-> type, body |-> SubSeq(octets, at + 5, at + 4 + size)]))
TlsExtensionOf(list, type) == LET found == SelectSeq(list, LAMBDA item : item.type = type) IN IF found = <<>> THEN Absent ELSE found[1].body
\* The messages in which an extension may come: of the client's hello, the server's in TLS 1.2 or 1.3, a retry, the encrypted extensions, a certificate, its request and a ticket.
TlsExtensionPlaces(type) ==
  CASE type \in {65281, 11, 35, 13172, 22, 23, 65000} -> {"client", "older"} [] type \in {0, 1, 10, 16, 19, 20} -> {"client", "older", "encrypted"} [] type \in {12, 49, 45, 21} -> {"client"}
    [] type \in {5, 18} -> {"client", "older", "certificate", "request"} [] type \in {50, 13, 27, 47} -> {"client", "request"} [] type \in {43, 51} -> {"client", "modern", "retry"}
    [] type = 44 -> {"client", "retry"} [] type = 42 -> {"client", "encrypted", "ticket"} [] type = 41 -> {"client", "modern"} [] type = 14 -> {} [] OTHER -> Absent
TlsOlderOnly == {65281, 12, 11, 35, 13172, 22, 23, 65000}
TlsModernOnly == {49, 45, 51, 44, 27, 42, 47, 41}
\* The extensions in a list of octets, as [r, list]. places are those that the message may be.
TlsCollect(r, octets, places) ==
  LET list == TlsExtensionsFrom(octets, 0, <<>>)
      isAsked == places \cap {"client", "request", "ticket"} # {}
      Reads(i) ==
        LET type == list[i].type
            known == TlsExtensionPlaces(type)
        IN IF known = Absent THEN "ok" ELSE IF known \cap places = {} \/ (\E j \in 1..(i - 1) : list[j].type = type) \/ (type = 41 /\ places = {"client"} /\ i # Len(list)) THEN "bad"
           ELSE IF ~isAsked /\ type \notin {44, 65281, 18} /\ ~(type = 65000 /\ "older" \in places) /\ type \notin r.ssl.offered THEN "unasked" ELSE "ok"
      wrong == SelectSeq([i \in DOMAIN list |-> Reads(i)] @@ <<>>, LAMBDA kind : kind # "ok")
  IN IF list = Empty THEN [r |-> TlsFail(r, 50, "BAD_EXTENSION", N("tls_collect_extensions"), N("statem/extensions.c:592")), list |-> <<>>] ELSE IF wrong = <<>> THEN [r |-> r, list |-> SelectSeq(list, LAMBDA item : TlsExtensionPlaces(item.type) # Absent)]
     ELSE IF wrong[1] = "bad" THEN [r |-> TlsFail(r, 47, "BAD_EXTENSION", N("tls_collect_extensions"), N("statem/extensions.c:605")), list |-> <<>>] ELSE [r |-> TlsFail(r, 110, "UNSOLICITED_EXTENSION", N("tls_collect_extensions"), N("statem/extensions.c:640")), list |-> <<>>]

\* Groups. A hybrid has two parts, whose shares and secrets follow each other.
TlsGroupParts(id) ==
  LET name == NodeGroupById(id).name IN
  CASE id = 4588 -> <<<<"kem", "ML-KEM-768">>, <<"raw", "X25519">>>> [] id = 4587 -> <<<<"curve", N("prime256v1")>>, <<"kem", "ML-KEM-768">>>> [] id = 4589 -> <<<<"curve", N("secp384r1")>>, <<"kem", "ML-KEM-1024">>>>
    [] id = 512 -> <<<<"kem", "ML-KEM-512">>>> [] id = 513 -> <<<<"kem", "ML-KEM-768">>>> [] id = 514 -> <<<<"kem", "ML-KEM-1024">>>> [] id = 29 -> <<<<"raw", "X25519">>>> [] id = 30 -> <<<<"raw", "X448">>>>
    [] id = 256 -> <<<<"field", 2048>>>> [] id = 257 -> <<<<"field", 3072>>>> [] id = 258 -> <<<<"field", 4096>>>> [] id = 259 -> <<<<"field", 6144>>>> [] id = 260 -> <<<<"field", 8192>>>>
    [] id = 23 -> <<<<"curve", N("prime256v1")>>>> [] id = 19 -> <<<<"curve", N("prime192v1")>>>> [] id \in {26, 31} -> <<<<"curve", N("brainpoolP256r1")>>>> [] id \in {27, 32} -> <<<<"curve", N("brainpoolP384r1")>>>>
    [] id \in {28, 33} -> <<<<"curve", N("brainpoolP512r1")>>>> [] id < 15 -> NodeStop(N("tls"), "group over a binary field") [] OTHER -> <<<<"curve", name>>>>
\* The primes of RFC 7919: 2^b - 2^(b-64) + ([2^(b-130) e] + X) 2^64 - 1.
TlsEulerFrom(sum, term, i) == LET next == BNDivModSmall(term, i)[1] IN IF next = <<>> THEN sum ELSE TlsEulerFrom(BNAdd(sum, next), next, i + 1)
TlsFieldPrime(bits, more) ==
  LET one == BNPow2(bits - 66)
      euler == BNShiftRight(TlsEulerFrom(one, one, 1), 64)
  IN BNSub(BNAdd(BNSub(BNPow2(bits), BNPow2(bits - 64)), BNShiftLeft(BNAdd(euler, BNFromInt(more)), 64)), <<1>>)
TlsField2048 == TlsFieldPrime(2048, 560316)
TlsField3072 == TlsFieldPrime(3072, 2625351)
TlsField4096 == TlsFieldPrime(4096, 5736041)
TlsField6144 == TlsFieldPrime(6144, 15705020)
TlsField8192 == TlsFieldPrime(8192, 10965728)
TlsField(bits) == CASE bits = 2048 -> TlsField2048 [] bits = 3072 -> TlsField3072 [] bits = 4096 -> TlsField4096 [] bits = 6144 -> TlsField6144 [] OTHER -> TlsField8192
TlsFieldMake(s, prime, base) == LET random == CryptoRandom(s, 32) IN [s |-> random.s, x |-> BigFrom(random.v), y |-> BigPower(base, BigFrom(random.v), prime)]
TlsFieldHas(prime, number) == BigLess(<<1>>, number) /\ BigLess(number, BNSub(prime, <<1>>))
TlsPartSize(part, isAnswer) ==
  CASE part[1] = "kem" -> (IF isAnswer THEN KemCipherSize(part[2]) ELSE KemPublicSize(part[2])) [] part[1] = "raw" -> CryptoPairSize(part[2]) [] part[1] = "field" -> part[2] \div 8 [] OTHER -> 2 * NodeCurveOf(part[2]).size + 1
\* A key of one's own for a part, as [s, key, public].
TlsPartMake(s, part) ==
  LET seed == CryptoRandom(s, 64)
      kem == KemKeys(part[2], seed.v)
      raw == NodeMakeRaw(s, part[2])
      curve == NodeMakeCurve(s, part[2], FALSE)
      field == TlsFieldMake(s, TlsField(part[2]), <<2>>)
  IN CASE part[1] = "kem" -> [s |-> seed.s, key |-> kem, public |-> kem.public] [] part[1] = "raw" -> [s |-> raw.s, key |-> raw.key, public |-> raw.key.public]
       [] part[1] = "field" -> [s |-> field.s, key |-> field.x, public |-> BigTo(field.y, part[2] \div 8)] [] OTHER -> [s |-> curve.s, key |-> curve.key, public |-> NodeCurveOctets(curve.key, FALSE)]
\* The secret of one's own key and the other side's share, Empty where that isn't one, or Absent where they agree on nothing.
TlsPartAgree(part, key, octets) ==
  LET curve == NodeCurveOf(part[2])
      point == NodeReadPoint(curve, octets)
      raw == NodeAgree(key, [key EXCEPT !.public = octets]).octets
      number == BigFrom(octets)
  IN IF Len(octets) # TlsPartSize(part, TRUE) THEN Empty
     ELSE CASE part[1] = "kem" -> KemUnwrap(part[2], key, octets) [] part[1] = "raw" -> (IF raw = Empty THEN Absent ELSE raw)
            [] part[1] = "field" -> (IF TlsFieldHas(TlsField(part[2]), number) THEN BigTo(BigPower(number, key, TlsField(part[2])), part[2] \div 8) ELSE Empty)
            [] OTHER -> (IF point = Empty \/ octets[1] # 4 THEN Empty ELSE NodeAgree(key, [key EXCEPT !.x = point.x, !.y = point.y]).octets)
\* The share and the secret that answer the other side's share, as [s, public, secret].
TlsPartAnswer(s, part, octets) ==
  LET random == CryptoRandom(s, 32)
      wrapped == KemWrap(part[2], octets, random.v)
      own == TlsPartMake(s, part)
  IN IF part[1] # "kem" THEN [s |-> own.s, public |-> own.public, secret |-> TlsPartAgree(part, own.key, octets)]
     ELSE IF Len(octets) # KemPublicSize(part[2]) THEN [s |-> s, public |-> <<>>, secret |-> Empty] ELSE IF ~KemIsPublic(part[2], octets) THEN [s |-> s, public |-> <<>>, secret |-> Empty]
     ELSE [s |-> random.s, public |-> wrapped.cipher, secret |-> wrapped.secret]
TlsJoinSecret(sum, secret) == IF sum = Empty \/ secret = Empty THEN Empty ELSE IF sum = Absent \/ secret = Absent THEN Absent ELSE sum \o secret
TlsShareMake(s, id) ==
  LET Step(acc, part) == LET made == TlsPartMake(acc.s, part) IN [s |-> made.s, keys |-> Append(acc.keys, made.key), public |-> acc.public \o made.public]
  IN WebFold(Step, [s |-> s, keys |-> <<>>, public |-> <<>>], TlsGroupParts(id))
TlsShareParts(id, octets, isAnswer) ==
  LET parts == TlsGroupParts(id)
      first == TlsPartSize(parts[1], isAnswer)
  IN IF Len(parts) = 1 THEN <<octets>> ELSE IF Len(octets) < first THEN <<octets, <<>>>> ELSE <<SubSeq(octets, 1, first), SubSeq(octets, first + 1, Len(octets))>>
TlsShareAgree(id, keys, octets) ==
  LET parts == TlsGroupParts(id)
      shares == TlsShareParts(id, octets, TRUE)
  IN WebFold(LAMBDA sum, i : TlsJoinSecret(sum, TlsPartAgree(parts[i], keys[i], shares[i])), <<>>, [i \in DOMAIN parts |-> i] @@ <<>>)
TlsShareAnswer(s, id, octets) ==
  LET parts == TlsGroupParts(id)
      shares == TlsShareParts(id, octets, FALSE)
      Step(acc, i) == LET did == TlsPartAnswer(acc.s, parts[i], shares[i]) IN [s |-> did.s, public |-> acc.public \o did.public, secret |-> TlsJoinSecret(acc.secret, did.secret)]
  IN WebFold(Step, [s |-> s, public |-> <<>>, secret |-> <<>>], [i \in DOMAIN parts |-> i] @@ <<>>)
TlsGroupIds(tls) == FoldLeftSeq(tls.groups.tuples)
TlsGroupIsAllowed(tls, id) == \E i \in DOMAIN NodeGroups : NodeGroups[i].id = id /\ (tls.level = 0 \/ NodeGroups[i].bits >= NodeLevelBits(tls.level))
TlsGroupFits(id, min, max) == LET row == NodeGroupById(id) IN max >= row.first /\ (row.last = 0 \/ min <= row.last)
\* The group of an elliptic key.
TlsGroupOfCurve(curve) == LET row == NodeGroupNamed(curve) IN IF row = Absent THEN 0 ELSE row.id

\* Signatures. Before TLS 1.2, RSA signs an MD5 digest and a SHA-1 one.
TlsOldRsa == [name |-> <<>>, other |-> <<>>, id |-> 0, hash |-> "MD5-SHA1", key |-> "RSA", padding |-> 1, curve |-> <<>>, isOld |-> TRUE]
TlsSchemeBits(scheme) ==
  CASE scheme.hash = "MD5-SHA1" -> 67 [] scheme.hash = "SHA-1" -> 64 [] scheme.hash = "SHA-224" -> 112 [] scheme.hash = "SHA-256" -> 128 [] scheme.hash = "SHA-384" -> 192 [] scheme.hash = "SHA-512" -> 256
    [] scheme.key \in {"Ed25519", "ML-DSA-44"} -> 128 [] scheme.key = "Ed448" -> 224 [] scheme.key = "ML-DSA-65" -> 192 [] OTHER -> 256
TlsSchemeIsAllowed(ssl, scheme) == ~(ssl.version = 772 /\ scheme.key = "DSA") /\ (ssl.tls.level = 0 \/ TlsSchemeBits(scheme) >= NodeLevelBits(ssl.tls.level))
\* An algorithm that only one version knows: ML-DSA and the Brainpool ones are for TLS 1.3.
TlsSchemeFits(ssl, scheme) == ssl.version = 772 \/ scheme.id \notin {2308, 2309, 2310, 2074, 2075, 2076}
TlsSchemes(tls) == IF tls.schemes = Absent THEN NodeSchemeDefault ELSE tls.schemes
\* The algorithm of a key where the other side named none.
TlsSchemeOfKind(ssl, kind) ==
  LET id == CASE kind = "RSA" -> 513 [] kind = "DSA" -> 514 [] kind = "EC" -> 515 [] kind = "Ed25519" -> 2055 [] kind = "Ed448" -> 2056 [] OTHER -> 0
      scheme == IF kind = "RSA" /\ ssl.version < 771 THEN TlsOldRsa ELSE NodeSchemeOf(id)
  IN IF scheme = Absent THEN Absent ELSE IF TlsSchemeIsAllowed(ssl, scheme) THEN scheme ELSE Absent
TlsShared(ssl, asked) ==
  LET own == TlsSchemes(ssl.tls)
      isOwnFirst == 22 \in ssl.options
      first == IF isOwnFirst THEN own ELSE asked
      other == Range(IF isOwnFirst THEN asked ELSE own)
      Fits(id) == LET scheme == NodeSchemeOf(id) IN IF scheme = Absent THEN FALSE ELSE id \in other /\ TlsSchemeIsAllowed(ssl, scheme)
  IN SelectSeq(first, Fits)
TlsOldDigest(octets) == DigestOf("MD5", octets) \o DigestOf("SHA-1", octets)
TlsOldEncoded(key, octets) == LET digest == TlsOldDigest(octets) IN <<1>> \o Repeat(255, BigSize(key.n) - Len(digest) - 3) \o <<0>> \o digest
TlsSignOptions(scheme) == [padding |-> IF scheme.padding = 0 THEN Absent ELSE scheme.padding, salt |-> IF scheme.padding = 6 THEN 0 - 1 ELSE Absent, isDer |-> TRUE, context |-> <<>>, isStream |-> FALSE]
TlsDigestName(scheme) == IF scheme.hash = "" THEN Absent ELSE scheme.hash
TlsSign(s, scheme, key, octets) ==
  IF scheme = TlsOldRsa THEN [s |-> s, octets |-> BigTo(NodeRsaSecret(key, BigFrom(TlsOldEncoded(key, octets))), BigSize(key.n))] ELSE NodeSign(s, key, TlsDigestName(scheme), octets, TlsSignOptions(scheme))
TlsVerify(scheme, key, octets, signature) ==
  IF scheme = TlsOldRsa THEN Len(signature) = BigSize(key.n) /\ BigTo(RsaPublic(key, BigFrom(signature)), BigSize(key.n)) = <<0>> \o TlsOldEncoded(key, octets) ELSE NodeVerify(key, TlsDigestName(scheme), octets, signature, TlsSignOptions(scheme)).isGood
\* Whether the key's modulus has room for the digest and a salt of its size.
TlsKeyHolds(key, scheme) == scheme.padding # 6 \/ BigSize(key.n) >= 2 * DigestSizes[scheme.hash][2] + 2
TlsPairAt(ssl, kind) == ssl.tls.pairs[kind]
TlsHasPair(ssl, kind) == LET pair == TlsPairAt(ssl, kind) IN pair.certificate # Absent /\ pair.key # Absent
\* Whether the own certificate of this kind can use the scheme, given what the other side takes in certificates.
TlsIsUsable(ssl, scheme, kind) ==
  LET algorithm == NodeReadCertificate(TlsPairAt(ssl, kind).certificate).algorithm
      Signs(id) == LET other == NodeSchemeOf(id) IN IF other = Absent THEN FALSE ELSE TlsSchemeSigned(other, algorithm)
  IN IF ~TlsHasPair(ssl, kind) THEN FALSE ELSE ssl.theirCertificateSchemes = Absent \/ \E i \in DOMAIN ssl.theirCertificateSchemes : Signs(ssl.theirCertificateSchemes[i])
\* The kind of a signature that a certificate carries, by its algorithm's DER.
TlsSchemeSigned(scheme, algorithm) ==
  LET items == DerItems(algorithm)
      oid == NodeDotted(items[1].body)
      Is(hash, key) == scheme.hash = hash /\ scheme.key \in key
      pss == NodeReadPss(items[2])
  IN CASE oid = N("1.2.840.113549.1.1.5") -> Is("SHA-1", {"RSA"}) /\ scheme.padding = 1 [] oid = N("1.2.840.113549.1.1.14") -> Is("SHA-224", {"RSA"}) /\ scheme.padding = 1 [] oid = N("1.2.840.113549.1.1.11") -> Is("SHA-256", {"RSA"}) /\ scheme.padding = 1
       [] oid = N("1.2.840.113549.1.1.12") -> Is("SHA-384", {"RSA"}) /\ scheme.padding = 1 [] oid = N("1.2.840.113549.1.1.13") -> Is("SHA-512", {"RSA"}) /\ scheme.padding = 1 [] oid = N("1.2.840.10045.4.1") -> Is("SHA-1", {"EC"})
       [] oid = N("1.2.840.10045.4.3.1") -> Is("SHA-224", {"EC"}) [] oid = N("1.2.840.10045.4.3.2") -> Is("SHA-256", {"EC"}) [] oid = N("1.2.840.10045.4.3.3") -> Is("SHA-384", {"EC"}) [] oid = N("1.2.840.10045.4.3.4") -> Is("SHA-512", {"EC"})
       [] oid = N("1.3.101.112") -> scheme.key = "Ed25519" [] oid = N("1.3.101.113") -> scheme.key = "Ed448" [] oid = N("1.2.840.113549.1.1.10") -> scheme.padding = 6 [] OTHER -> FALSE

\* Suites.
TlsAuthKinds(auth) == CASE auth = "RSA" -> {"RSA", "RSA-PSS"} [] auth = "DSS" -> {"DSA"} [] auth = "ECDSA" -> {"EC", "Ed25519", "Ed448"} [] OTHER -> {}
TlsIsCertified(suite) == suite.auth \in {"RSA", "DSS", "ECDSA"} \/ suite.min = 772
TlsIsPsk(suite) == suite.kx \in {"PSK", "RSAPSK", "DHEPSK", "ECDHEPSK"}
TlsIsCurved(suite) == suite.kx \in {"ECDHE", "ECDHEPSK"}
TlsIsField(suite) == suite.kx \in {"DHE", "DHEPSK"}
TlsSuiteById(id) == LET found == SelectSeq(NodeSuites, LAMBDA suite : suite.id = id) IN IF found = <<>> THEN Absent ELSE found[1]
TlsSuites(tls) == LET list == tls.modern \o tls.older IN [i \in DOMAIN list |-> NodeSuites[list[i]]] @@ <<>>
TlsSuiteIsSecure(tls, suite) ==
  LET least == NodeLevelBits(tls.level) IN
  tls.level = 0 \/ (suite.bits >= least /\ suite.auth # "NULL" /\ suite.mac # "MD5" /\ ~(least > 160 /\ suite.mac = "SHA1") /\ (tls.level < 3 \/ suite.min = 772 \/ TlsIsCurved(suite) \/ TlsIsField(suite)))
TlsSuiteMax(suite) == IF suite.min = 772 THEN 772 ELSE 771
\* A server may answer an old client with a curve.
TlsSuiteIsOff(ssl, suite, min, max) ==
  LET schemes == TlsSchemes(ssl.tls)
      Signs(kinds) == \E i \in DOMAIN schemes : NodeSchemeOf(schemes[i]).key \in kinds /\ TlsSchemeIsAllowed(ssl, NodeSchemeOf(schemes[i]))
  IN \/ (suite.auth \in {"RSA", "DSS", "ECDSA"} /\ ~Signs(TlsAuthKinds(suite.auth))) \/ (TlsIsPsk(suite) /\ ~ssl.hasPsk) \/ suite.auth = "SRP" \/ suite.kx = "SRP"
     \/ suite.min > max \/ TlsSuiteMax(suite) < min \/ ~TlsSuiteIsSecure(ssl.tls, suite)

\* Sessions. The tickets of a server hold them as DER (ssl_asn1.c).
TlsNoSession == [version |-> 0, suite |-> 0, id |-> <<>>, master |-> <<>>, context |-> <<>>, chain |-> <<>>, verify |-> 0, start |-> 0, timeout |-> 7200, name |-> <<>>, hint |-> <<>>, identity |-> <<>>, ticket |-> <<>>,
                 lifetime |-> 0, age |-> 0, ages |-> <<>>, protocol |-> <<>>, isExtended |-> FALSE, group |-> 0, isLasting |-> TRUE, isExternal |-> FALSE, isKept |-> FALSE]
TlsDerInt(number) == DerNumber(BNFromInt(number))
TlsSessionOctets(session) ==
  LET Give(isGiven, tag, item) == IF isGiven THEN DerItem(160 + tag, item) ELSE <<>>
      Octets(octets, tag) == Give(octets # <<>>, tag, DerItem(4, octets))
      Count(number, tag) == Give(number # 0, tag, TlsDerInt(number))
  IN DerItem(48, TlsDerInt(1) \o TlsDerInt(session.version) \o DerItem(4, TlsPair(session.suite)) \o DerItem(4, session.id) \o DerItem(4, session.master) \o Count(session.start, 1) \o Count(session.timeout, 2)
       \o Give(session.chain # <<>>, 3, IF session.chain = <<>> THEN <<>> ELSE session.chain[1]) \o Give(TRUE, 4, DerItem(4, session.context)) \o Count(session.verify, 5) \o Octets(session.name, 6) \o Octets(session.hint, 7) \o Octets(session.identity, 8)
       \o Count(session.lifetime, 9) \o Octets(session.ticket, 10) \o Count(IF session.isExtended THEN 1 ELSE 0, 13) \o Give(session.ages # <<>>, 14, DerNumber(BigFrom(session.ages)))
       \o Octets(session.protocol, 16) \o Count(session.group, 19))
\* The session of DER octets, or Empty.
TlsSessionOf(octets, now) ==
  LET first == NodeDerFirst(octets)
      items == DerItems(first.body)
      Field(tag) == LET found == SelectSeq(items, LAMBDA item : item.tag = 160 + tag) IN IF found = <<>> THEN Absent ELSE found[1].body
      Octets(tag) == IF Field(tag) = Absent THEN <<>> ELSE DerItems(Field(tag))[1].body
      Count(tag) == IF Field(tag) = Absent THEN 0 ELSE BNToInt(BigFrom(DerItems(Field(tag))[1].body))
      Number(item) == BNToInt(BigFrom(item.body))
  IN IF first = Empty THEN Empty ELSE IF first.tag # 48 \/ items = Empty THEN Empty ELSE IF Len(items) < 5 THEN Empty ELSE IF [i \in 1..5 |-> items[i].tag] # <<2, 2, 4, 4, 4>> THEN Empty
     ELSE IF Number(items[1]) # 1 \/ Number(items[2]) \notin 768..772 \/ Len(items[3].body) # 2 THEN Empty
     ELSE [TlsNoSession EXCEPT !.isKept = TRUE, !.version = Number(items[2]), !.suite = TlsNumber(items[3].body), !.id = items[4].body, !.master = items[5].body, !.start = IF Count(1) = 0 THEN now ELSE Count(1), !.timeout = IF Count(2) = 0 THEN 3 ELSE Count(2),
             !.chain = IF Field(3) = Absent THEN <<>> ELSE <<Field(3)>>, !.context = Octets(4), !.verify = Count(5), !.name = Octets(6), !.hint = Octets(7), !.identity = Octets(8), !.lifetime = Count(9), !.ticket = Octets(10),
             !.isExtended = Count(13) = 1, !.ages = IF Field(14) = Absent THEN <<>> ELSE BigTo(BigFrom(DerItems(Field(14))[1].body), 4), !.protocol = Octets(16), !.group = Count(19)]
