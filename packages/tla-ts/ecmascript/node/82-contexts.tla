\* SecureContext (crypto_context.cc), which is OpenSSL's SSL_CTX: versions, suites, groups, keys with their certificates, and what it trusts.
NodeTlsKinds == {"RSA", "RSA-PSS", "DSA", "EC", "Ed25519", "Ed448", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"}
NodePairNone == [certificate |-> Absent, key |-> Absent, chain |-> <<>>]
NodeTrustNone == [hasRoots |-> FALSE, certificates |-> <<>>, lists |-> <<>>, isPartial |-> FALSE]
NodeModernDefault == LET Of(name) == SelectSeq(NodeModernSuites, LAMBDA i : NodeSuites[i].std = name)[1] IN <<Of(N("TLS_AES_256_GCM_SHA384")), Of(N("TLS_CHACHA20_POLY1305_SHA256")), Of(N("TLS_AES_128_GCM_SHA256"))>>
NodeSecurityLevel == 2
NodeLevelBits(level) == <<0, 80, 112, 128, 192, 256>>[level + 1]
\* The bits of security of a modulus of so many bits (rsa_lib.c).
NodeModulusStrength(bits) ==
  LET known == SelectSeq(<<<<2048, 112>>, <<3072, 128>>, <<4096, 152>>, <<6144, 176>>, <<7680, 192>>, <<8192, 200>>, <<15360, 256>>>>, LAMBDA pair : pair[1] = bits)
      rows == <<8, 16, 41, 81, 137, 213, 308, 425, 565, 729, 919, 1137, 1382, 1657, 1962, 2300, 2670, 3074, 3513, 3989, 4501, 5052, 5642, 6272, 6944, 7681, 8414, 9215, 10060, 10952, 11890, 12876, 13911>>
  IN IF known # <<>> THEN known[1][2] ELSE 8 * (Len(SelectSeq(rows, LAMBDA least : least <= bits)) - 1)
\* The bits of security of a group of numbers (BN_security_bits).
NodeGroupStrength(bits, orderBits) ==
  LET least == IF bits >= 15360 THEN 256 ELSE IF bits >= 7680 THEN 192 ELSE IF bits >= 3072 THEN 128 ELSE IF bits >= 2048 THEN 112 ELSE IF bits >= 1024 THEN 80 ELSE 0
  IN IF orderBits = 0 THEN least ELSE IF orderBits \div 2 < 80 THEN 0 ELSE IF orderBits \div 2 < least THEN orderBits \div 2 ELSE least
NodeKeyStrength(key) ==
  CASE NodeKeyIsRsa(key.name) -> NodeModulusStrength(BNBitLength(key.n))
    [] key.name = "DSA" -> NodeGroupStrength(BNBitLength(key.params[1]), BNBitLength(key.params[2]))
    [] NodeKeyIsCurve(key.name) -> LET order == BNBitLength(NodeCurveOf(key.curve).order.modulus) IN IF order >= 512 THEN 256 ELSE IF order >= 384 THEN 192 ELSE IF order >= 256 THEN 128 ELSE IF order >= 224 THEN 112 ELSE IF order >= 160 THEN 80 ELSE order \div 2
    [] key.name \in {"Ed25519", "ML-DSA-44"} -> 128 [] key.name = "Ed448" -> 224 [] key.name = "ML-DSA-65" -> 192 [] key.name = "ML-DSA-87" -> 256
    [] OTHER -> 0

\* Text of PEM as the certificates that it starts with, and what stopped the reading, the last error first.
NodePemStarts(octets, labels) == Cardinality({i \in DOMAIN NodePemLines(octets) : \E label \in labels : NodePemLines(octets)[i] = NodePemStart \o label \o NodePemDashes})
NodeSslPemOf(number, reason) == NodeSsl(number, N("PEM routines"), N("PEM_"), reason)
NodeReadPemItems(octets, labels, tags, Reads(_)) ==
  LET blocks == SelectSeq(NodePemFrom(NodePemLines(octets), 1, <<>>), LAMBDA block : block.label \in labels)
      Step(got, block) ==
        LET errors == NodeDerErrors(block.octets, tags)
            read == Reads(block.octets)
        IN IF got.errors # <<>> THEN got ELSE IF block.octets = Empty THEN [got EXCEPT !.errors = <<NodeSslPemOf(N("04800064"), N("bad base64 decode"))>>]
           ELSE IF errors # <<>> THEN [got EXCEPT !.errors = <<NodeSslPemOf(N("0488000D"), N("ASN1 lib"))>> \o errors] ELSE IF read = Empty THEN (IF N("X509 CRL") \in labels THEN [got EXCEPT !.errors = <<NodeSslPemOf(N("0488000D"), N("ASN1 lib"))>>] ELSE NodeDamaged) ELSE [got EXCEPT !.items = Append(@, read)]
      did == WebFold(Step, [items |-> <<>>, errors |-> <<>>], blocks)
      isOpen == NodePemStarts(octets, labels) > Len(blocks)
  IN IF did.errors # <<>> THEN did ELSE IF isOpen THEN [did EXCEPT !.errors = <<NodeSslPemOf(N("04800066"), N("bad end line"))>>] ELSE did
NodeReadPemCertificates(octets) == NodeReadPemItems(octets, NodeCertificateLabels, <<48, 48, 3>>, NodeReadCertificate)
NodeSslNoStart == NodeSslPemOf(N("0480006C"), N("no start line"))
\* The error that is first in OpenSSL's queue, with the others as the stack.
NodeSslFirst(errors) == LET last == errors[Len(errors)] IN NodeFault(last.text, last, [i \in 1..(Len(errors) - 1) |-> errors[i].text] @@ <<>>)

\* A list of revoked certificates (RFC 5280, 5.1).
NodeReadRevoked(octets) ==
  LET first == NodeDerFirst(octets)
      outer == DerItems(first.body)
      items == DerItems(outer[1].body)
      from == IF items[1].tag = 2 THEN 1 ELSE 0
      IsTime(i) == IF i > Len(items) THEN FALSE ELSE items[i].tag \in {23, 24}
      hasNext == IsTime(from + 4)
      at == from + (IF hasNext THEN 5 ELSE 4)
      hasRows == IF at > Len(items) THEN FALSE ELSE items[at].tag = 48
      rows == IF hasRows THEN DerItems(items[at].body) ELSE <<>>
      rest == SubSeq(items, at + (IF hasRows THEN 1 ELSE 0), Len(items))
      listed == SelectSeq(rest, LAMBDA item : item.tag = 160)
      Row(row) == LET parts == DerItems(row.body) IN [serial |-> parts[1].body, more |-> IF Len(parts) < 3 THEN <<>> ELSE DerItems(parts[3].body)]
  IN IF first = Empty THEN Empty ELSE IF ~DerHas(outer, <<48, 48, 3>>) THEN Empty ELSE IF items = Empty THEN Empty ELSE IF Len(items) < from + 3 THEN Empty ELSE IF ~IsTime(from + 3) \/ rows = Empty THEN Empty ELSE IF NodeReadName(items[from + 2].body) = Empty THEN Empty
     ELSE [der |-> octets, tbs |-> DerItem(48, outer[1].body), inner |-> items[from + 1].body, algorithm |-> outer[2].body, signature |-> outer[3].body, issuerBody |-> items[from + 2].body,
           issuer |-> NodeReadName(items[from + 2].body), since |-> items[from + 3], until |-> IF hasNext THEN items[from + 4] ELSE Absent, rows |-> [i \in DOMAIN rows |-> Row(rows[i])] @@ <<>>,
           extensions |-> IF listed = <<>> THEN <<>> ELSE LET sent == DerItems(DerItems(listed[1].body)[1].body) IN [i \in DOMAIN sent |-> NodeReadExtension(sent[i])] @@ <<>>]

\* The context's state is in its slot tls, which is Absent before init and after close.
NodeTls(s, v) == Slots(s, v).tls
NodeTlsWith(s, v, tls) == Ok(SetSlots(s, v, [tls |-> tls]), Undefined)
\* What a program gives as PEM, or Absent where Node.js takes nothing from it.
NodeTlsText(s, v) == IF IsString(v) THEN NodeBytesOf(v.value, NodeUtf8) ELSE IF WebIsSource(s, v) THEN WebSourceBytes(s, v) ELSE Absent
Node_crypto_SecureContext_new(s, nt, a) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [tls |-> Absent])
NodeTlsMethods ==
  LET Rows(name, min, max) == <<<<name \o N("_method"), min, max, "both">>, <<name \o N("_server_method"), min, max, "server">>, <<name \o N("_client_method"), min, max, "client">>>>
  IN Rows(N("SSLv23"), Absent, 771) \o Rows(N("TLS"), 0, 772) \o Rows(N("TLSv1"), 769, 769) \o Rows(N("TLSv1_1"), 770, 770) \o Rows(N("TLSv1_2"), 771, 771)
Node_crypto_SecureContext_init(s, this, a) ==
  LET name == a[1].value
      found == IF IsString(a[1]) THEN SelectSeq(NodeTlsMethods, LAMBDA row : row[1] = name) ELSE <<<<<<>>, Absent, IF NodeInt(a[3]) = 0 THEN 772 ELSE NodeInt(a[3]), "both">>>>
      Fail(text) == NodeThrow(s, "TypeError", N("ERR_TLS_INVALID_PROTOCOL_METHOD"), text)
      IsOld(start) == name \in {start \o N("_method"), start \o N("_server_method"), start \o N("_client_method")}
      keys == CryptoRandom(s, 48)
      default == NodeSuitesFor(N("DEFAULT"), NodeSecurityLevel)
  IN IF found = <<>> THEN (IF IsOld(N("SSLv2")) THEN Fail(N("SSLv2 methods disabled")) ELSE IF IsOld(N("SSLv3")) THEN Fail(N("SSLv3 methods disabled")) ELSE Fail(N("Unknown method: ") \o name))
     ELSE NodeTlsWith(keys.s, this, [min |-> IF found[1][2] = Absent THEN NodeInt(a[2]) ELSE found[1][2], max |-> found[1][3], side |-> found[1][4], options |-> {}, level |-> NodeSecurityLevel,
            modern |-> NodeModernDefault, older |-> default.suites, groups |-> NodeGroupsFor(NodeGroupDefault), schemes |-> Absent, pairs |-> [kind \in NodeTlsKinds |-> NodePairNone] @@ <<>>, pair |-> Absent,
            trust |-> NodeTrustNone, hasOwnTrust |-> FALSE, asked |-> <<>>, certificate |-> Absent, issuer |-> Absent, issuerTrust |-> Absent, session |-> <<>>, timeout |-> 300, tickets |-> keys.v, asksTickets |-> FALSE,
            compression |-> <<>>, exchange |-> Absent])
Node_crypto_SecureContext_close(s, this, a) == NodeTlsWith(s, this, Absent)

\* Keys and certificates.
NodeTlsKind(key) == IF key.name \in NodeTlsKinds THEN key.name ELSE Absent
NodeSslKind == NodeSslTls(N("0A0000F7"), N("unknown certificate type"))
\* A key in a context as [tls, error].
NodeTlsUseKey(tls, key) ==
  LET kind == NodeTlsKind(key)
      pair == tls.pairs[kind]
      own == NodeCertifiedKey(NodeReadCertificate(pair.certificate))
  IN IF kind = Absent THEN [tls |-> tls, error |-> NodeSslKind]
     ELSE IF (IF pair.certificate = Absent THEN FALSE ELSE ~NodeKeyIsSame(own, NodePublicOf(key))) THEN [tls |-> tls, error |-> NodeSsl(N("05800074"), N("x509 certificate routines"), N("X509_"), N("key values mismatch"))]
     ELSE [tls |-> [tls EXCEPT !.pairs[kind].key = key, !.pair = kind], error |-> Absent]
Node_crypto_SecureContext_setKey(s, this, a) ==
  LET text == NodeTlsText(s, a[1])
      read == NodeParsePrivatePem(text, IF IsString(Arg(a, 2)) THEN NodeBytesOf(a[2].value, NodeUtf8) ELSE <<>>)
      did == NodeTlsUseKey(NodeTls(s, this), read.key)
  IN IF text = Absent THEN Ok(s, Undefined) ELSE IF read.key = Empty THEN NodeThrowFault(s, NodeSslFirst(read.fault.errors)) ELSE IF did.error # Absent THEN NodeThrowSsl(s, did.error, <<>>) ELSE NodeTlsWith(s, this, did.tls)
NodeTlsLacks(tls, certificate) == LET key == NodeCertifiedKey(certificate) IN IF key = Empty THEN tls.level > 0 ELSE NodeKeyStrength(key) < NodeLevelBits(tls.level)
\* A certificate and those that follow it, as [tls, error]. What went in before an error stays.
NodeTlsUseChain(tls, certificate, others) ==
  LET key == NodeCertifiedKey(certificate)
      kind == IF key = Empty THEN Absent ELSE NodeTlsKind(key)
      held == tls.pairs[kind].key
      isOther == IF held = Absent THEN FALSE ELSE ~NodeKeyIsSame(key, NodePublicOf(held))
      weak == SelectSeq([i \in DOMAIN others |-> i] @@ <<>>, LAMBDA i : NodeTlsLacks(tls, others[i]))
      count == IF weak = <<>> THEN Len(others) ELSE weak[1] - 1
      issuers == SelectSeq(others, LAMBDA other : NodeHasIssued(other, certificate))
      Fail(state, error) == [tls |-> state, error |-> error]
      cleared == [tls EXCEPT !.certificate = Absent, !.issuer = Absent, !.issuerTrust = Absent]
      set == [cleared EXCEPT !.pair = kind, !.pairs[kind] = [certificate |-> certificate.der, key |-> IF isOther THEN Absent ELSE held, chain |-> @.chain \o [i \in 1..count |-> others[i].der]]]
  IN IF NodeTlsLacks(tls, certificate) THEN Fail(cleared, NodeSslTls(N("0A00018F"), N("ee key too small"))) ELSE IF key = Empty THEN Fail(cleared, NodeSslTls(N("0A00010C"), N("x509 lib")))
     ELSE IF kind = Absent THEN Fail(cleared, NodeSslKind) ELSE IF weak # <<>> THEN Fail(set, NodeSslTls(N("0A00018D"), N("ca key too small")))
     ELSE [tls |-> [set EXCEPT !.certificate = certificate.der, !.issuer = IF issuers = <<>> THEN Absent ELSE issuers[1].der, !.issuerTrust = IF issuers = <<>> THEN tls.trust ELSE Absent], error |-> Absent]
Node_crypto_SecureContext_setCert(s, this, a) ==
  LET text == NodeTlsText(s, a[1])
      read == NodeReadPemCertificates(text)
      did == NodeTlsUseChain(NodeTls(s, this), read.items[1], Tail(read.items))
      lost == SetSlots(s, this, [tls |-> [NodeTls(s, this) EXCEPT !.certificate = Absent, !.issuer = Absent, !.issuerTrust = Absent]])
  IN IF text = Absent THEN Ok(s, Undefined) ELSE IF read.errors # <<>> THEN NodeThrowFault(lost, NodeSslFirst(read.errors)) ELSE IF read.items = <<>> THEN NodeThrowSsl(lost, NodeSslNoStart, <<>>)
     ELSE IF did.error # Absent THEN NodeThrowSsl(SetSlots(s, this, [tls |-> did.tls]), did.error, <<>>) ELSE NodeTlsWith(s, this, did.tls)
NodeOctetsOrNull(s, octets) == LET made == NodeBuffer(s, octets) IN IF octets = Absent THEN Ok(s, Null) ELSE Ok(made.s, made.v)
Node_crypto_SecureContext_getCertificate(s, this, a) == NodeOctetsOrNull(s, IF NodeTls(s, this) = Absent THEN Absent ELSE NodeTls(s, this).certificate)
\* The issuer is one that came with the certificate or that the context trusted then.
Node_crypto_SecureContext_getIssuer(s, this, a) ==
  LET tls == NodeTls(s, this)
      certificate == NodeReadCertificate(tls.certificate)
      found == SelectSeq(NodeTrusted(tls.issuerTrust, <<tls.certificate>>), LAMBDA der : NodeHasIssued(NodeReadCertificate(der), certificate))
  IN IF tls = Absent THEN Ok(s, Null) ELSE IF tls.issuer # Absent \/ tls.issuerTrust = Absent THEN NodeOctetsOrNull(s, tls.issuer) ELSE NodeOctetsOrNull(s, IF found = <<>> THEN Absent ELSE found[1])

\* The certificates that a context trusts and that could be about these ones. Of the certificates that come with Node.js there is only a
\* number for each name, made of its digest, which tells that none of them is about any.
NodeNameMark(name) ==
  LET core == NodeNameCore(name)
      digest == DigestOf("SHA-1", ConcatMap(core, LAMBDA entry : entry[2] \o [i \in DOMAIN entry[3][2] |-> entry[3][2][i] % 256]))
  IN 65536 * digest[1] + 256 * digest[2] + digest[3]
NodeRootMarks ==
  {284256, 345163, 355117, 437421, 442455, 664618, 765877, 944774, 949526, 1125424, 1276573, 1406821, 1520035, 1555963, 1586849, 1611525, 1615746, 1749676, 2061221, 2102805, 2211739, 2271488, 2408546, 2474782, 2522979, 2811702,
   2842397, 3226758, 3238590, 3359785, 3406341, 3518850, 3583294, 3800146, 4063497, 4173742, 4244778, 4330264, 4333412, 4409301, 4609585, 4665987, 4669632, 4688873, 4847515, 5434771, 5443984, 5828352, 5851972, 5989594, 6366189,
   6501049, 6577638, 6685909, 6706616, 6899886, 6957398, 7032830, 7177780, 7331660, 7415294, 7609064, 7664662, 8099266, 8355001, 8482247, 8608015, 8646885, 8678668, 8866875, 8919275, 8954214, 9012831, 9135645, 9149258, 9530757,
   9706962, 9802140, 9916557, 9972228, 10148698, 10221204, 10337941, 10428186, 10564819, 10655623, 10808085, 11042039, 11362698, 11628768, 11657201, 11930492, 12408764, 12587241, 12835657, 13003371, 13006964, 13438156, 13799626,
   14094515, 14115344, 14253624, 14257543, 14339612, 14866392, 14909329, 15152738, 15404375, 15408941, 15485337, 15613085, 15743943, 16185237, 16211800, 16221108, 16271137, 16342246, 16748008}
NodeTrusted(trust, others) ==
  LET IsRooted(der) == LET read == NodeReadCertificate(der) IN NodeNameMark(read.issuer) \in NodeRootMarks \/ NodeNameMark(read.subject) \in NodeRootMarks
      all == trust.certificates \o others
  IN IF trust.hasRoots /\ \E i \in DOMAIN all : IsRooted(all[i]) THEN NodeStop(N("crypto"), "bundled root certificates") ELSE trust.certificates
NodeUnited(list, added) == WebFold(LAMBDA sum, one : IF one \in Range(sum) THEN sum ELSE Append(sum, one), list, added)
Node_crypto_SecureContext_addCACert(s, this, a) ==
  LET text == NodeTlsText(s, a[1])
      items == NodeReadPemCertificates(text).items
      added == [i \in DOMAIN items |-> items[i].der] @@ <<>>
      tls == NodeTls(s, this)
  IN NodeTlsWith(s, this, IF text = Absent THEN [tls EXCEPT !.hasOwnTrust = TRUE] ELSE [tls EXCEPT !.hasOwnTrust = TRUE, !.trust.certificates = NodeUnited(@, added), !.asked = @ \o added])
Node_crypto_SecureContext_useOwnCA(s, this, a) == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.hasOwnTrust = TRUE])
Node_crypto_SecureContext_setAllowPartialTrustChain(s, this, a) == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.trust.isPartial = TRUE])
Node_crypto_SecureContext_addRootCerts(s, this, a) == LET extra == NodeExtraRoots(s) IN NodeTlsWith(extra, this, [NodeTls(s, this) EXCEPT !.trust = NodeRootTrust(extra)])
\* The certificates that every context trusts: those that the program gave, or else the ones that come with Node.js and the ones of the file that
\* the environment names. This host has no others: neither its keychain nor OpenSSL's own files hold any.
NodeRootTrust(s) ==
  LET node == NodeState(s) IN
  IF node.roots # Absent THEN [NodeTrustNone EXCEPT !.certificates = node.roots] ELSE [NodeTrustNone EXCEPT !.hasRoots = NodeFlag(s, N("--use-openssl-ca")) # True, !.certificates = NodeUnited(<<>>, node.extra)]
\* Reads the file with more certificates the first time that somebody asks for them, and warns where that fails.
NodeExtraRoots(s) ==
  LET path == NodeState(s).extraFile
      found == NodeFind(s, path, TRUE)
      read == NodeReadPemCertificates(NodeFileBytes(s, found))
      reason == IF found.error = "ENOENT" THEN N("error:80000002:system library::No such file or directory") ELSE IF found.error # "" THEN NodeStop(N("crypto"), "NODE_EXTRA_CA_CERTS without access") ELSE IF read.errors = <<>> THEN <<>> ELSE read.errors[1].text
      items == IF found.error # "" THEN <<>> ELSE read.items
      warned == IF reason = <<>> THEN s ELSE NodePrint(s, 2, WebUtf8Encode(N("Warning: Ignoring extra certs from `") \o path \o N("`, load failed: ") \o reason \o <<10>>))
  IN IF NodeState(s).extra # Absent THEN s ELSE IF path = <<>> THEN SetNode(s, [extra |-> <<>>]) ELSE SetNode(warned, [extra |-> [i \in DOMAIN items |-> items[i].der] @@ <<>>])
\* NODE_DEBUG_NATIVE names the categories that the native side writes about.
NodeDebugs(s, category) == LET named == NodeEnvGet(s, N("NODE_DEBUG_NATIVE")) IN IF named = Absent THEN FALSE ELSE \E one \in Range(WebSplitOn(WebLower(named), 44)) : one = category
Node_crypto_startLoadingCertificatesOffThread(s, this, a) ==
  LET isSystem == NodeFlag(s, N("--use-system-ca")) = True
      Started(isNew, kind) == IF isNew THEN N("Started loading ") \o kind \o N(" root certificates off-thread") \o <<10>> ELSE <<>>
      started == NodeState(s).loads
      text == N("StartLoadingCertificatesOffThread env=0x100000000") \o <<10>> \o Started("system" \notin started /\ isSystem, N("system")) \o Started("bundled" \notin started, N("bundled"))
              \o Started("bundled" \notin started /\ NodeState(s).extraFile # <<>>, N("extra"))
      told == IF NodeDebugs(s, N("crypto")) THEN NodePrint(s, 2, text) ELSE s
  IN Ok(IF NodeFlag(s, N("--use-openssl-ca")) = True THEN s ELSE NodeExtraRoots(SetNode(told, [loads |-> started \cup {"bundled"} \cup (IF isSystem THEN {"system"} ELSE {})])), Undefined)
NodeCertificateTexts(s, ders) == NodeListOf(s, [i \in DOMAIN ders |-> NodePemWrite(N("CERTIFICATE"), <<>>, ders[i])] @@ <<>>)
Node_crypto_getBundledRootCertificates(s, this, a) == NodeCompile(s, N("node:roots"))
Node_crypto_getSystemCACertificates(s, this, a) == CreateArrayFromList(s, <<>>)
Node_crypto_getExtraCACertificates(s, this, a) == LET extra == NodeExtraRoots(s) IN NodeCertificateTexts(extra, NodeState(extra).extra)
Node_crypto_getUserRootCertificates(s, this, a) == NodeCertificateTexts(s, NodeState(s).roots)
\* The certificates that the program gives are a set, in the order of their digests.
Node_crypto_resetRootCertStore(s, this, a) ==
  LET list == Val(CreateListFromArrayLike(s, a[1], "all"))
      read == [i \in DOMAIN list |-> NodeReadPemCertificates(NodeTlsText(s, list[i]))] @@ <<>>
      bad == {i \in DOMAIN read : read[i].errors # <<>>}
      first == CHOOSE i \in bad : \A j \in bad : i <= j
      ders == NodeUnited(<<>>, ConcatMap(read, LAMBDA one : [i \in DOMAIN one.items |-> one.items[i].der] @@ <<>>))
      marks == WebWhole([i \in DOMAIN ders |-> DigestOf("SHA-1", ders[i])] @@ <<>>)
      order == SortCodeUnits(Range(marks))
  IN IF bad # {} THEN NodeThrowSsl(s, read[first].errors[1], <<>>) ELSE IF list # <<>> /\ ders = <<>> THEN NodeThrowFailed(s, N("No valid certificates found in the provided array"))
     ELSE Ok(SetNode(s, [roots |-> [i \in DOMAIN order |-> ders[CHOOSE j \in DOMAIN marks : marks[j] = order[i]]] @@ <<>>]), Undefined)
Node_crypto_SecureContext_addCRL(s, this, a) ==
  LET text == NodeTlsText(s, a[1])
      read == NodeReadPemItems(text, {N("X509 CRL")}, <<48, 48, 3>>, NodeReadRevoked)
      tls == [NodeTls(s, this) EXCEPT !.trust.lists = NodeUnited(@, [i \in DOMAIN read.items |-> read.items[i].der] @@ <<>>)]
  IN IF text = Absent THEN Ok(s, Undefined) ELSE IF read.items = <<>> \/ read.errors # <<>> THEN NodeThrowFailed(SetSlots(s, this, [tls |-> tls]), N("Failed to parse CRL")) ELSE NodeTlsWith(s, this, tls)

\* Suites, groups, signature algorithms and Diffie-Hellman parameters.
Node_crypto_SecureContext_setCipherSuites(s, this, a) ==
  LET names == WebSplitOn(a[1].value, 58)
      Of(name) == SelectSeq([i \in DOMAIN NodeSuites |-> i] @@ <<>>, LAMBDA i : NodeSuites[i].std = WebStripSpaces(name))
      found == ConcatMap(names, Of)
  IN IF a[1].value # <<>> /\ found = <<>> THEN NodeThrowSsl(s, NodeSslNoSuite, <<>>) ELSE NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.modern = found])
Node_crypto_SecureContext_setCiphers(s, this, a) ==
  LET did == NodeSuitesFor(a[1].value, NodeTls(s, this).level)
      set == [NodeTls(s, this) EXCEPT !.level = did.level, !.older = did.suites]
  IN IF did.isBad THEN NodeThrowSsl(SetSlots(s, this, [tls |-> [NodeTls(s, this) EXCEPT !.level = did.level]]), NodeSslCommand, <<>>)
     ELSE IF did.suites = <<>> /\ a[1].value # <<>> THEN NodeThrowSsl(SetSlots(s, this, [tls |-> set]), NodeSslNoSuite, <<>>) ELSE NodeTlsWith(s, this, set)
Node_crypto_SecureContext_setSigalgs(s, this, a) ==
  LET schemes == NodeSchemesFor(a[1].value)
  IN IF schemes = Absent THEN NodeThrowSsl(s, Absent, N("error:00000000:lib(0)::reason(0)")) ELSE IF schemes = <<>> THEN NodeThrowSsl(s, NodeSslTls(N("0A080106"), N("passed invalid argument")), <<>>)
     ELSE NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.schemes = schemes])
Node_crypto_SecureContext_setECDHCurve(s, this, a) ==
  LET groups == NodeGroupsFor(a[1].value)
  IN IF a[1].value = N("auto") THEN Ok(s, Undefined) ELSE IF groups = Absent THEN NodeThrowFailed(s, N("Failed to set ECDH curve")) ELSE NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.groups = groups])
\* Parameters as [prime, generator], Absent for text without them. Those of X9.42 have more numbers.
NodeReadExchange(octets) ==
  LET blocks == SelectSeq(NodePemBlocks(octets), LAMBDA block : block.label \in {N("DH PARAMETERS"), N("X9.42 DH PARAMETERS")})
      numbers == NodeDerNaturals(SelectSeq(DerSequence(blocks[1].octets), LAMBDA item : item.tag = 2))
  IN IF blocks = <<>> THEN Absent ELSE IF NodeDerErrors(blocks[1].octets, <<2, 2>>) # <<>> THEN Absent ELSE IF numbers = Empty THEN Absent ELSE <<numbers[1], numbers[2]>>
Node_crypto_SecureContext_setDHParam(s, this, a) ==
  LET text == NodeTlsText(s, a[1])
      read == IF text = Absent THEN Absent ELSE NodeReadExchange(text)
      bits == BNBitLength(read[1])
      set == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.exchange = read])
  IN IF a[1] = True THEN NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.exchange = <<>>]) ELSE IF read = Absent THEN Ok(s, Undefined)
     ELSE IF bits < 1024 THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), N("DH parameter is less than 1024 bits"))
     ELSE IF NodeGroupStrength(bits, 0) < 80 \/ NodeGroupStrength(bits, 0) < NodeLevelBits(NodeTls(s, this).level) THEN NodeThrowFailed(s, N("Error setting temp DH parameter"))
     ELSE IF bits < 2048 THEN Ok(set.s, Str(N("DH parameter is less than 2048 bits"))) ELSE set

\* Versions, options, sessions and tickets.
Node_crypto_SecureContext_setMinProto(s, this, a) == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.min = NodeInt(a[1])])
Node_crypto_SecureContext_setMaxProto(s, this, a) == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.max = NodeInt(a[1])])
Node_crypto_SecureContext_getMinProto(s, this, a) == Ok(s, IntV(NodeTls(s, this).min))
Node_crypto_SecureContext_getMaxProto(s, this, a) == Ok(s, IntV(NodeTls(s, this).max))
Node_crypto_SecureContext_setOptions(s, this, a) ==
  LET number == NodeUintNat(a[1]) IN NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.options = @ \cup {bit \in 0..(BNBitLength(number) - 1) : BNTestBit(number, bit)}])
Node_crypto_SecureContext_setSessionIdContext(s, this, a) ==
  LET octets == NodeBytesOf(a[1].value, NodeUtf8) IN IF Len(octets) > 32 THEN NodeStop(N("crypto"), "error for a session id context of over 32 octets") ELSE NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.session = octets])
Node_crypto_SecureContext_setSessionTimeout(s, this, a) == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.timeout = NodeInt(a[1])])
Node_crypto_SecureContext_getTicketKeys(s, this, a) == NodeOctetsOrNull(s, NodeTls(s, this).tickets)
Node_crypto_SecureContext_setTicketKeys(s, this, a) == Ok(NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.tickets = WebSourceBytes(s, a[1])]).s, True)
Node_crypto_SecureContext_enableTicketKeyCallback(s, this, a) == NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.asksTickets = TRUE])
Node_crypto_SecureContext_setCertificateCompression(s, this, a) ==
  LET octets == BigTo(NodeUintNat(a[1]), 4)
      count == octets[4]
      kinds == [i \in 1..count |-> octets[4 - i]] @@ <<>>
      max == NodeTls(s, this).max
      Refused(text) == NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_VALUE"), text)
  IN IF max # 0 /\ max < 772 THEN Refused(N("certificateCompression requires a TLS protocol range that includes TLSv1.3")) ELSE IF count \notin 1..3 THEN Refused(N("certificateCompression must specify fewer than 3 algorithms"))
     ELSE IF ~(Range(kinds) \subseteq 1..3) \/ Cardinality(Range(kinds)) # count THEN NodeThrowFailed(s, N("Failed to set certificate compression preference")) ELSE NodeTlsWith(s, this, [NodeTls(s, this) EXCEPT !.compression = kinds])
Node_crypto_getCertificateCompressionAlgorithms(s, this, a) == CreateArrayFromList(s, <<SV("zlib"), SV("brotli"), SV("zstd")>>)
Node_crypto_SecureContext__external_get(s, this) == IF ~NodeHasSlot(s, this, "tls") THEN NodeRefuseReceiver(s) ELSE LET made == Alloc(s, MakeObject(Null, "ordinary", [isExternal |-> TRUE])) IN Ok(made.s, made.v)

\* A PKCS #12 bundle as the context's key, certificate and issuers.
Node_crypto_SecureContext_loadPKCS12(s, this, a) ==
  LET text == NodeTlsText(s, a[1])
      did == NodeOpenPairs(text, IF Len(a) < 2 THEN <<>> ELSE LET octets == WebSourceBytes(s, a[2]) IN SubSeq(octets, 1, WebFirstOf(octets, {0}, 1) - 1))
      Certificates(places) == [i \in DOMAIN places |-> did.certificates[places[i]]] @@ <<>>
      others == Certificates(did.others)
      used == NodeTlsUseChain(NodeTls(s, this), did.certificates[did.own], others)
      keyed == NodeTlsUseKey(used.tls, did.key)
      ders == [i \in DOMAIN others |-> others[i].der] @@ <<>>
      Say(state, units) == ThrowMessage(state, "Error", units)
      Put(tls) == SetSlots(s, this, [tls |-> tls])
      Fail(units) == NodeThrow(s, "Error", N("ERR_CRYPTO_UNSUPPORTED_OPERATION"), units)
  IN IF a = <<>> THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), N("PFX certificate argument is mandatory")) ELSE IF text = Absent THEN NodeThrowFailed(s, N("Unable to load PFX certificate"))
     ELSE IF (IF Len(a) < 2 THEN FALSE ELSE ~WebIsSource(s, a[2])) THEN NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("Pass phrase must be a buffer"))
     ELSE IF did.error = NodeSslUnsupported THEN Fail(N("Unsupported PKCS12 PFX data")) ELSE IF did.error # Absent THEN Say(s, did.error.reason)
     ELSE IF did.key = Absent THEN NodeThrowFailed(s, N("Unable to load private key from PFX data")) ELSE IF did.own = 0 THEN NodeThrowFailed(s, N("Unable to load certificate from PFX data"))
     ELSE IF used.error # Absent THEN Say(Put(used.tls), used.error.reason) ELSE IF keyed.error # Absent THEN Say(Put(keyed.tls), keyed.error.reason)
     ELSE NodeTlsWith(s, this, [keyed.tls EXCEPT !.trust.certificates = NodeUnited(@, ders), !.asked = @ \o ders])
