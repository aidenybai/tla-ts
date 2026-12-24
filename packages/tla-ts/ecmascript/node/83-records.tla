\* The records of TLS and the secrets that cover them (RFC 5246, RFC 8446; OpenSSL's tls_common.c, tls1_meth.c, t1_enc.c and tls13_enc.c).
TlsPair(number) == <<number \div 256, number % 256>>
TlsTriple(number) == <<number \div 65536, (number \div 256) % 256, number % 256>>
TlsNumber(octets) == WebFold(LAMBDA sum, octet : 256 * sum + octet, 0, octets)
TlsCount(count) == <<0, 0, 0, 0, count \div 16777216, (count \div 65536) % 256, (count \div 256) % 256, count % 256>>
\* Octets after their own size, which takes one octet, two or three.
TlsShort(octets) == <<Len(octets)>> \o octets
TlsLong(octets) == TlsPair(Len(octets)) \o octets
TlsLonger(octets) == TlsTriple(Len(octets)) \o octets

\* Secrets.
TlsExpand(hash, secret, info, size) == ExpandFrom(hash, MacPad(hash, secret), info, <<>>, 1, size, <<>>)
TlsExpandLabel(hash, secret, label, context, size) == TlsExpand(hash, secret, TlsPair(size) \o TlsShort(N("tls13 ") \o label) \o TlsShort(context), size)
TlsDerive(hash, secret, label, messages) == TlsExpandLabel(hash, secret, label, DigestOf(hash, messages), DigestSizes[hash][2])
TlsZeros(hash) == Repeat(0, DigestSizes[hash][2])
\* The next of TLS 1.3's three secrets.
TlsAdvance(hash, secret, input) == MacOf(hash, IF secret = <<>> THEN TlsZeros(hash) ELSE TlsDerive(hash, secret, N("derived"), <<>>), input)
TlsStretchFrom(hash, padded, seed, last, size, acc) ==
  LET next == MacWith(hash, padded, last) IN IF Len(acc) >= size THEN SubSeq(acc, 1, size) ELSE TlsStretchFrom(hash, padded, seed, next, size, acc \o MacWith(hash, padded, next \o seed))
TlsStretch(hash, secret, seed, size) == TlsStretchFrom(hash, MacPad(hash, secret), seed, seed, size, <<>>)
\* The function that makes octets of a secret before TLS 1.3. The older versions join two digests.
TlsPrf(version, hash, secret, label, seed, size) ==
  LET half == (Len(secret) + 1) \div 2 IN
  IF version >= 771 THEN TlsStretch(hash, secret, label \o seed, size)
  ELSE WebWhole(DigestXor(TlsStretch("MD5", SubSeq(secret, 1, half), label \o seed, size), TlsStretch("SHA-1", SubSeq(secret, Len(secret) - half + 1, Len(secret)), label \o seed, size)))
TlsHash(version, suite) == IF version >= 771 THEN (IF suite.hash = "" THEN "SHA-256" ELSE suite.hash) ELSE "MD5"
TlsMessagesDigest(version, suite, messages) == IF version >= 771 THEN DigestOf(TlsHash(version, suite), messages) ELSE DigestOf("MD5", messages) \o DigestOf("SHA-1", messages)

\* A suite's cipher: how it covers octets, and the sizes of its key, of the part of its nonce that the secrets give and of its tag.
TlsCipher(enc) ==
  LET Row(kind, key, iv, tag) == [kind |-> kind, key |-> key, iv |-> iv, tag |-> tag] IN
  CASE enc = "AES128GCM" -> Row("gcm", 16, 4, 16) [] enc = "AES256GCM" -> Row("gcm", 32, 4, 16) [] enc = "AES128CCM" -> Row("ccm", 16, 4, 16) [] enc = "AES256CCM" -> Row("ccm", 32, 4, 16)
    [] enc = "AES128CCM8" -> Row("ccm", 16, 4, 8) [] enc = "AES256CCM8" -> Row("ccm", 32, 4, 8) [] enc = "CHACHA20" -> Row("poly", 32, 12, 16)
    [] enc = "AES128" -> Row("cbc", 16, 0, 0) [] enc = "AES256" -> Row("cbc", 32, 0, 0) [] enc = "NULL" -> Row("null", 0, 0, 0)
    [] OTHER -> NodeStop(N("tls"), "cipher " \o enc)
TlsMacName(mac) == CASE mac = "SHA1" -> "SHA-1" [] mac = "SHA256" -> "SHA-256" [] mac = "SHA384" -> "SHA-384" [] mac = "MD5" -> "MD5" [] OTHER -> ""
\* One way of a connection: the version, the cipher, the mac and its key, the nonce's part, how many records went and, for TLS 1.0, the last block.
TlsPlain(version) == [version |-> version, kind |-> "none", keys |-> <<>>, key |-> <<>>, iv |-> <<>>, mac |-> "", macKey |-> <<>>, tag |-> 0, count |-> 0, isEtm |-> FALSE, start |-> <<>>]
TlsWay(version, enc, mac, key, iv, macKey, isEtm) ==
  LET cipher == TlsCipher(enc)
      keys == CASE cipher.kind \in {"gcm"} -> GaloisStart(key, Repeat(0, 12)) [] cipher.kind \in {"ccm", "cbc"} -> CipherKeys(key) [] OTHER -> key
  IN [version |-> version, kind |-> cipher.kind, keys |-> keys, key |-> key, iv |-> iv, mac |-> mac, macKey |-> macKey, tag |-> cipher.tag, count |-> 0, isEtm |-> isEtm /\ cipher.kind = "cbc", start |-> <<>>]
TlsModernWay(suite, secret) ==
  LET Of(label, size) == TlsExpandLabel(suite.hash, secret, label, <<>>, size) IN TlsWay(772, suite.enc, "", Of(N("key"), TlsCipher(suite.enc).key), Of(N("iv"), 12), <<>>, FALSE)
\* Both ways of TLS 1.2 and before, the client's first.
TlsOlderWays(version, suite, block, isEtm) ==
  LET cipher == TlsCipher(suite.enc)
      mac == IF cipher.kind \in {"cbc", "null"} THEN TlsMacName(suite.mac) ELSE ""
      macSize == IF mac = "" THEN 0 ELSE DigestSizes[mac][2]
      ivSize == IF cipher.kind = "cbc" THEN 16 ELSE cipher.iv
      Part(from, size) == SubSeq(block, from + 1, from + size)
      Way(i) == TlsWay(version, suite.enc, mac, Part(2 * macSize + i * cipher.key, cipher.key), Part(2 * macSize + 2 * cipher.key + i * ivSize, ivSize), Part(i * macSize, macSize), isEtm)
  IN <<Way(0), Way(1)>>
TlsBlockSize(suite) ==
  LET cipher == TlsCipher(suite.enc) IN 2 * ((IF cipher.kind \in {"cbc", "null"} THEN DigestSizes[TlsMacName(suite.mac)][2] ELSE 0) + cipher.key + (IF cipher.kind = "cbc" THEN 16 ELSE cipher.iv))

\* Covers and opens octets with a cipher that authenticates them, as [octets, tag].
TlsCover(way, nonce, extra, octets, isBack) ==
  LET block == nonce \o <<0, 0, 0, 1>>
      start == [way.keys EXCEPT !.first = block]
      out == GaloisCover(start, octets)
      cover == ChaCover(way.key, nonce, octets)
  IN CASE way.kind = "gcm" -> [octets |-> out, tag |-> GaloisTag(start, extra, IF isBack THEN octets ELSE out, 16)]
       [] way.kind = "ccm" -> LET did == NodeCcm([family |-> "aes", mode |-> "ccm"], way.keys, nonce, extra, octets, way.tag, isBack) IN [octets |-> did.out, tag |-> did.tag]
       [] OTHER -> [octets |-> cover, tag |-> ChaTag(way.key, nonce, extra, IF isBack THEN octets ELSE cover)]
TlsNonce(way, explicit) == IF Len(way.iv) = 12 THEN WebWhole(DigestXor(way.iv, <<0, 0, 0, 0>> \o TlsCount(way.count))) ELSE way.iv \o explicit
TlsMacOf(way, type, version, octets) == MacOf(way.mac, way.macKey, TlsCount(way.count) \o <<type>> \o TlsPair(version) \o TlsLong(octets))
TlsRecordHead(type, version, size) == <<type>> \o TlsPair(version) \o TlsPair(size)
\* A record as [s, octets, way]. outer is the version that the record tells.
TlsSeal(s, way, type, outer, octets) ==
  LET next == [way EXCEPT !.count = @ + 1]
      isModern == way.version = 772
      random == CryptoRandom(s, IF way.kind = "cbc" THEN 16 ELSE 8)
      isFresh == (way.kind = "cbc" /\ way.version > 769) \/ (way.kind = "gcm" /\ ~isModern /\ way.start = <<>>)
      \* The part of a nonce that a GCM record tells counts from a random one.
      explicit == IF way.kind = "gcm" THEN (IF way.start = <<>> THEN random.v ELSE way.start) ELSE TlsCount(way.count)
      after == [s |-> IF isFresh THEN random.s ELSE s, way |-> next]
      Sealed(state, body, kind) == [s |-> state, octets |-> TlsRecordHead(kind, outer, Len(body)) \o body, way |-> next]
      inner == Append(octets, type)
      modern == TlsCover(way, TlsNonce(way, <<>>), TlsRecordHead(23, 771, Len(inner) + way.tag), inner, FALSE)
      older == TlsCover(way, TlsNonce(way, explicit), TlsCount(way.count) \o TlsRecordHead(type, way.version, Len(octets)), octets, FALSE)
      sealed == (IF way.kind = "poly" THEN <<>> ELSE explicit) \o older.octets \o older.tag
      sum == TlsMacOf(way, type, way.version, octets)
      plain == IF way.isEtm THEN octets ELSE octets \o sum
      fill == 16 - (Len(plain) % 16)
      iv == IF way.version > 769 THEN random.v ELSE way.iv
      covered == CipherChain(way.keys, iv, plain \o Repeat(fill - 1, fill))
      chained == (IF way.version > 769 THEN iv ELSE <<>>) \o covered
      whole == IF way.isEtm THEN chained \o TlsMacOf(way, type, way.version, chained) ELSE chained
  IN CASE way.kind = "none" -> Sealed(s, octets, type)
       [] isModern -> Sealed(s, modern.octets \o modern.tag, 23)
       [] way.kind = "null" -> Sealed(s, octets \o sum, type)
       [] way.kind = "cbc" -> [Sealed(after.s, whole, type) EXCEPT !.way.iv = IF way.version > 769 THEN @ ELSE SubSeq(covered, Len(covered) - 15, Len(covered))]
       [] OTHER -> [Sealed(after.s, sealed, type) EXCEPT !.way.start = IF way.kind = "gcm" THEN WebWhole(CipherCount(explicit, 8, 64, 1)) ELSE <<>>]
\* The octets of a record's body as [type, octets, way], or Empty for one that isn't the other side's.
TlsOpen(way, type, body) ==
  LET next == [way EXCEPT !.count = @ + 1]
      isModern == way.version = 772
      size == Len(body)
      skip == IF isModern \/ way.kind = "poly" THEN 0 ELSE 8
      inner == SubSeq(body, skip + 1, size - way.tag)
      extra == IF isModern THEN TlsRecordHead(type, 771, size) ELSE TlsCount(way.count) \o TlsRecordHead(type, way.version, Len(inner))
      shown == TlsCover(way, TlsNonce(way, SubSeq(body, 1, 8)), extra, inner, TRUE)
      isGood == shown.tag = SubSeq(body, size - way.tag + 1, size)
      last == TlsLastFilled(shown.octets, Len(shown.octets))
      macSize == IF way.mac = "" THEN 0 ELSE DigestSizes[way.mac][2]
      cut == size - macSize
      covered == IF way.isEtm THEN SubSeq(body, 1, cut) ELSE body
      isWhole == Len(covered) % 16 = 0 /\ Len(covered) >= (IF way.version > 769 THEN 32 ELSE 16)
      plain == IF way.version > 769 THEN CipherUnchain(way.keys, SubSeq(covered, 1, 16), SubSeq(covered, 17, Len(covered))) ELSE CipherUnchain(way.keys, way.iv, covered)
      fill == plain[Len(plain)] + 1
      kept == Len(plain) - fill - (IF way.isEtm THEN 0 ELSE macSize)
      isFilled == kept >= 0 /\ \A i \in (Len(plain) - fill + 1)..Len(plain) : plain[i] = fill - 1
      chained == [next EXCEPT !.iv = IF way.version > 769 THEN @ ELSE SubSeq(covered, Len(covered) - 15, Len(covered))]
      Given(octets, after) == [type |-> type, octets |-> octets, way |-> after]
  IN CASE way.kind = "none" -> Given(body, way)
       [] way.kind = "null" -> (IF cut < 0 THEN Empty ELSE IF TlsMacOf(way, type, way.version, SubSeq(body, 1, cut)) # SubSeq(body, cut + 1, size) THEN Empty ELSE Given(SubSeq(body, 1, cut), next))
       [] way.kind = "cbc" -> (IF cut < 0 THEN Empty ELSE IF ~isWhole THEN Empty ELSE IF way.isEtm /\ TlsMacOf(way, type, way.version, covered) # SubSeq(body, cut + 1, size) THEN Empty ELSE IF ~isFilled THEN Empty
                               ELSE IF ~way.isEtm /\ TlsMacOf(way, type, way.version, SubSeq(plain, 1, kept)) # SubSeq(plain, kept + 1, kept + macSize) THEN Empty ELSE Given(SubSeq(plain, 1, kept), chained))
       [] size < skip + way.tag -> Empty
       [] ~isGood -> Empty
       [] isModern -> [type |-> IF last = 0 THEN 0 ELSE shown.octets[last], octets |-> SubSeq(shown.octets, 1, last - 1), way |-> next]
       [] OTHER -> Given(shown.octets, next)
TlsLastFilled(octets, i) == IF i = 0 THEN 0 ELSE IF octets[i] # 0 THEN i ELSE TlsLastFilled(octets, i - 1)
