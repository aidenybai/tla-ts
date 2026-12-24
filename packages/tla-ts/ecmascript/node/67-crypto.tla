\* The crypto binding (src/crypto): digests, message authentication, random octets, derived keys and secret keys.
\* An error of OpenSSL, by its number, its library, the library's short name and its reason.
NodeSsl(number, library, short, reason) ==
  [text |-> N("error:") \o number \o N(":") \o library \o N("::") \o reason, library |-> library, reason |-> reason,
   code |-> N("ERR_OSSL_") \o short \o WebUpper([i \in DOMAIN reason |-> IF reason[i] = 32 THEN 95 ELSE reason[i]])]
NodeSslEvp(number, reason) == NodeSsl(number, N("digital envelope routines"), N("EVP_"), reason)
NodeSslUnsupported == NodeSslEvp(N("0308010C"), N("unsupported"))
NodeSslStart == N("error:03000086:digital envelope routines::initialization error")
NodeSslNotLong == NodeSslEvp(N("030000B2"), N("not XOF or invalid length"))
NodeSslNone == [text |-> N("error:00000000:lib(0)::reason(0)"), library |-> Absent, reason |-> Absent, code |-> Absent]
\* What went wrong: a message, or that of the OpenSSL error, the error itself or Absent, and the texts of the errors below it.
\* A fault may also be [thrown], an error that the program can already see.
NodeFault(message, ssl, stack) == [message |-> message, ssl |-> ssl, stack |-> stack]
NodeSslFault(ssl) == NodeFault(ssl.text, ssl, <<>>)
NodeFaultError(s, fault) ==
  LET made == NodePlainError(s, "Error", fault.message)
      stack == NodeListOf(made.s, fault.stack)
      start == IF fault.stack = <<>> THEN <<>> ELSE <<<<SV("opensslErrorStack"), Val(stack)>>>>
      Given(name, text) == IF text = Absent THEN <<>> ELSE <<<<name, Str(text)>>>>
      \* A setter that the program put below errors may throw another one.
      Put(acc, pair) == LET set == SetV(acc.s, made.v, pair[1], pair[2], made.v) IN IF acc.isLost THEN acc ELSE [s |-> set.s, v |-> IF IsAbrupt(set) THEN Val(set) ELSE made.v, isLost |-> IsAbrupt(set)]
      With(pairs) == LET done == WebFold(Put, [s |-> stack.s, v |-> made.v, isLost |-> FALSE], start \o pairs) IN [s |-> done.s, v |-> done.v]
  IN IF "thrown" \in DOMAIN fault THEN [s |-> s, v |-> fault.thrown] ELSE IF fault.ssl = Absent THEN With(<<>>)
     ELSE IF fault.ssl.library = Absent THEN With(Given(SV("code"), fault.ssl.code))
     ELSE With(Given(SV("library"), fault.ssl.library) \o Given(SV("reason"), fault.ssl.reason) \o Given(SV("code"), fault.ssl.code))
NodeThrowFault(s, fault) == LET made == NodeFaultError(s, fault) IN ThrowValue(made.s, made.v)
NodeThrowSsl(s, ssl, message) == NodeThrowFault(s, IF ssl = Absent THEN NodeFault(message, Absent, <<>>) ELSE NodeSslFault(ssl))
NodeThrowDigest(s, units) == NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_DIGEST"), N("Invalid digest: ") \o units)

\* The octets of a string or of a buffer.
NodeOctets(s, v, encoding) == IF IsString(v) THEN NodeBytesOf(v.value, encoding) ELSE WebSourceBytes(s, v)
NodeOctetsOr(s, v) == IF v = Undefined THEN <<>> ELSE WebSourceBytes(s, v)
\* Octets as a string in an encoding, or as a Buffer.
NodeEncoded(s, bytes, encoding) == LET made == NodeBuffer(s, bytes) IN IF encoding = NodeRaw THEN Ok(made.s, made.v) ELSE Ok(s, Str(NodeTextOf(bytes, encoding)))

\* The digest of a name, which OpenSSL knows but can't use in FIPS mode.
NodeDigestNow(s, units) == LET name == NodeDigestNamed(units) IN IF name # "" /\ NodeIsFips(s) THEN "legacy" ELSE name
\* Hash. A copy starts with the pieces of its original.
NodeHashSize(name) == CASE name = "SHAKE128" -> 16 [] name = "SHAKE256" -> 32 [] OTHER -> NodeDigestSizes[name][2]
Node_crypto_Hash_new(s, nt, a) ==
  LET original == Slots(s, a[1])
      isCopy == IsObject(a[1])
      name == IF isCopy THEN original.digest ELSE NodeDigestNow(s, a[1].value)
      size == IF NodeIsGiven(a, 2) THEN NodeInt(a[2]) ELSE NodeHashSize(name)
      made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [digest |-> name, pieces |-> IF isCopy THEN original.pieces ELSE NoChunks, size |-> size, output |-> Absent])
  IN IF name = "legacy" THEN NodeThrowFault(s, NodeFault(NodeSslUnsupported.text, NodeSslUnsupported, IF NodeIsFips(s) THEN <<NodeSslStart>> ELSE <<>>))
     ELSE IF name = "" \/ NodeIsGiven(a, 5) \/ NodeIsGiven(a, 6) THEN NodeThrowSsl(s, Absent, N("Digest method not supported"))
     ELSE IF size # NodeHashSize(name) /\ name \notin NodeDigestLong THEN NodeThrowSsl(s, NodeSslNotLong, <<>>) ELSE made
NodeAddPiece(s, this, a) == Ok(SetSlots(s, this, [pieces |-> ChunkAppend(Slots(s, this).pieces, NodeOctets(s, a[1], NodeEncodingOf(Arg(a, 2), NodeUtf8)))]), True)
NodePieces(s, this) == FoldLeftSeq(ChunkValues(Slots(s, this).pieces))
Node_crypto_Hash_update(s, this, a) == NodeAddPiece(s, this, a)
Node_crypto_Hash_digest(s, this, a) ==
  LET slots == Slots(s, this)
      output == IF slots.output # Absent THEN slots.output ELSE NodeDigestSized(slots.digest, NodePieces(s, this), slots.size)
  IN NodeEncoded(SetSlots(s, this, [output |-> output]), output, NodeEncodingOf(Arg(a, 1), NodeRaw))
Node_crypto_oneShotDigest(s, this, a) ==
  LET name == NodeDigestNow(s, a[1].value)
      size == IF NodeIsGiven(a, 7) THEN NodeInt(a[7]) ELSE NodeHashSize(name)
      encoding == IF NodeIsGiven(a, 6) THEN NodeInt(a[6]) ELSE NodeEncodingOf(a[5], NodeHex)
  IN IF name = "legacy" THEN NodeThrowFault(s, NodeFault(NodeSslUnsupported.text, NodeSslUnsupported, <<NodeSslStart>>))
     ELSE IF name = "" THEN NodeThrowSsl(s, Absent, N("Digest method ") \o a[1].value \o N(" is not supported"))
     ELSE IF size # NodeHashSize(name) /\ name \notin NodeDigestLong THEN NodeThrowSsl(s, Absent, N("Output length ") \o IntUnits(size) \o N(" is invalid for ") \o a[1].value \o N(", which does not support XOF"))
     ELSE IF NodeIsGiven(a, 8) \/ NodeIsGiven(a, 9) THEN NodeThrowSsl(s, Absent, N("Digest options are not supported"))
     ELSE NodeEncoded(s, NodeDigestSized(name, NodeOctets(s, a[4], NodeUtf8), size), encoding)

\* Hmac, whose output is empty after the first.
Node_crypto_Hmac_new(s, nt, a) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [digest |-> "", key |-> <<>>, pieces |-> NoChunks])
NodeSecretOf(s, v) == IF NodeHasSlot(s, v, "secret") THEN Slots(s, v).secret ELSE NodeOctets(s, v, NodeUtf8)
Node_crypto_Hmac_init(s, this, a) ==
  LET name == NodeDigestNow(s, a[1].value) IN
  IF name = "" THEN NodeThrowDigest(s, a[1].value) ELSE IF name = "legacy" THEN NodeThrowSsl(s, NodeSslUnsupported, <<>>)
  ELSE IF name \in NodeDigestLong THEN NodeThrowSsl(s, Absent, NodeSslNone.text) ELSE Ok(SetSlots(s, this, [digest |-> name, key |-> NodeSecretOf(s, a[2])]), Undefined)
Node_crypto_Hmac_update(s, this, a) == IF Slots(s, this).digest = "" THEN Ok(s, False) ELSE NodeAddPiece(s, this, a)
Node_crypto_Hmac_digest(s, this, a) ==
  LET slots == Slots(s, this) IN
  NodeEncoded(SetSlots(s, this, [digest |-> "", pieces |-> NoChunks]), IF slots.digest = "" THEN <<>> ELSE MacOf(slots.digest, slots.key, NodePieces(s, this)), NodeEncodingOf(Arg(a, 1), NodeRaw))

\* A job works at once, later for a callback or later for a promise. Its work is a record that says what to do.
NodeJobModes == <<"async", "sync", "promise">>
NodeJob(s, nt, provider, a, work) == NodeWrap(s, nt, provider, [mode |-> NodeJobModes[NodeInt(a[1]) + 1], work |-> work])
NodeJobDid(s, v) == [s |-> s, fault |-> Absent, v |-> v]
NodeJobDidBytes(s, bytes) == LET made == StreamBufferOf(s, bytes) IN NodeJobDid(made.s, made.v)
NodeJobDidFail(s, fault) == [s |-> s, fault |-> fault, v |-> Undefined]
NodeJobDidRefuse(s, message) == NodeJobDidFail(s, NodeFault(message, Absent, <<>>))
NodeJobDidNothing(s) == NodeJobDidFail(s, NodeFault(N("Deriving bits failed"), [NodeSslNone EXCEPT !.code = N("ERR_CRYPTO_OPERATION_FAILED")], <<>>))
\* A failure of a derivation whose digest OpenSSL refused.
NodeJobDidLack(s, message, ssl) == NodeJobDidFail(s, NodeFault(message, ssl, <<ssl.text>>))
NodeCryptoJob_run(s, this, a) ==
  LET slots == Slots(s, this)
      did == NodeWork(s, slots.work)
      failed == NodeFaultError(did.s, did.fault)
      promise == StreamNewPromise(s)
  IN CASE slots.mode = "sync" -> (IF did.fault = Absent THEN CreateArrayFromList(did.s, <<Undefined, did.v>>) ELSE CreateArrayFromList(failed.s, <<failed.v, Undefined>>))
       [] slots.mode = "async" -> Ok(NodeRequest(s, [kind |-> "cryptoJob", job |-> this, promise |-> Absent]), Undefined)
       [] OTHER -> Ok(NodeRequest(promise.s, [kind |-> "cryptoJob", job |-> this, promise |-> promise.v]), promise.v)
NodeRunCryptoJob(s, task) ==
  LET slots == Slots(s, task.job)
      did == NodeWork(NodeRequestCount(s, 0 - 1), slots.work)
      failed == NodeFaultError(did.s, did.fault)
      args == IF did.fault = Absent THEN <<Undefined, did.v>> ELSE <<failed.v, Undefined>>
      s1 == IF did.fault = Absent THEN did.s ELSE failed.s
      Settle(state) == IF did.fault = Absent THEN NodeSettleJob(state, task.promise, did.v) ELSE NodeFailJob(state, task.promise, failed.v)
      done == IF task.promise = Absent THEN NodeCall(s1, task.job, SV("ondone"), args).s
              ELSE NodeAfterCall(NodePopAsync(Settle(NodePushAsync(NodeDeepen(s1, 1), slots.asyncId, slots.triggerId, task.job)), slots.asyncId))
  IN NodeEmitDestroy(done, slots.asyncId)
\* The promise doesn't look for a then that the program gave to Object.prototype.
NodeSettleJob(s, promise, v) ==
  LET o == O(s, v)
      isBare == IF IsObject(v) THEN OrdinaryGetOwnProperty(o, SV("then")) = Absent ELSE FALSE
      s1 == SetO(s, v, PutProp(o, SV("then"), DataDesc(Undefined, FALSE, FALSE, TRUE)))
  IN IF ~isBare THEN StreamResolve(s, promise, v) ELSE LET s2 == StreamResolve(s1, promise, v) IN SetO(s2, v, DropProp(O(s2, v), SV("then")))
NodeFailJob(s, promise, cause) ==
  LET class == NodeExport(s, N("DOMException"))
      options == NodeRecord(class.s, <<<<SV("name"), SV("OperationError")>>, <<SV("cause"), cause>>>>)
      made == Construct(options.s, class.v, <<SV("The operation failed for an operation-specific reason"), Val(options)>>, class.v)
  IN StreamReject(made.s, promise, Val(made))
NodeFipsFaults ==
  LET lacks == NodeSslUnsupported
      keyKind == NodeSslFault(NodeSslKeyKind)
  IN [random |-> NodeFault(lacks.text, lacks, <<N("error:12000090:random number generator::unable to fetch drbg")>>), argon |-> NodeFault(N("Argon2 derivation failed"), lacks, <<lacks.text>>), pair |-> NodeSslFault(lacks),
      sign |-> keyKind, agree |-> keyKind, rsa |-> keyKind, cipher |-> NodeSslFault(lacks), encapsulate |-> NodeFault(N("Encapsulation failed"), [NodeSslNone EXCEPT !.code = N("ERR_CRYPTO_OPERATION_FAILED")], <<>>)]
NodeWork(s, work) ==
  CASE NodeIsFips(s) /\ work.kind \in DOMAIN NodeFipsFaults -> NodeJobDidFail(s, NodeFipsFaults[work.kind])
    [] work.kind = "octets" -> NodeJobDidBytes(s, work.octets)
    [] work.kind = "flag" -> NodeJobDid(s, Bool(work.isTrue))
    [] work.kind = "hash" -> (IF work.isPlain THEN NodeJobDidBytes(s, NodeDigestSized(work.digest, work.data, work.size)) ELSE NodeJobDidNothing(s))
    [] work.kind = "hmac" -> NodeJobDidMac(s, work, IF work.digest \in NodeDigestLong \cup {"legacy"} THEN Absent ELSE MacOf(work.digest, work.key, work.data))
    [] work.kind = "kmac" -> NodeJobDidMac(s, work, IF work.size % 8 # 0 \/ Len(work.key) < 4 THEN Absent ELSE SpongeMac(work.name, work.key, 8 * Len(work.key), work.data, work.custom, work.size))
    [] work.kind = "random" -> LET octets == CryptoRandom(s, work.size) IN NodeJobDid(IF work.size = 0 THEN s ELSE NodeFillOctets(octets.s, work.buffer, work.from, octets.v), Undefined)
    [] work.kind = "secret" -> NodeWorkSecret(s, work)
    [] work.kind = "expand" -> NodeWorkExpand(s, work)
    [] work.kind = "stretch" -> NodeWorkStretch(s, work)
    [] work.kind = "scrypt" -> NodeJobDidBytes(s, IF work.size = 0 THEN <<>> ELSE ScryptOf(work.password, work.salt, work.count, work.block, work.lanes, work.size))
    [] work.kind = "argon" -> NodeWorkArgon(s, work)
    [] work.kind = "prime" -> NodeWorkPrime(s, work)
    [] work.kind = "isPrime" -> NodeJobDid(s, Bool(NodeIsPrime(work.number)))
    [] work.kind = "cipher" -> NodeWorkCipher(s, work)
    [] work.kind = "sign" -> NodeWorkSign(s, work)
    [] work.kind = "pair" -> NodeWorkPair(s, work)
    [] work.kind = "agree" -> NodeWorkAgree(s, work)
    [] work.kind = "encapsulate" -> NodeWorkEncapsulate(s, work)
    [] work.kind = "decapsulate" -> NodeWorkDecapsulate(s, work)
    [] work.kind = "rsa" -> NodeWorkRsa(s, work)
NodeJobDidMac(s, work, output) ==
  IF output = Absent THEN NodeJobDidNothing(s) ELSE IF work.isVerified THEN NodeJobDid(s, Bool(output = work.signature /\ (output # <<>> \/ work.kind = "kmac"))) ELSE NodeJobDidBytes(s, output)

NodeBases_crypto_HashJob == <<"CryptoJob", "Async">>
Node_crypto_HashJob_new(s, nt, a) ==
  LET name == NodeDigestNow(s, a[2].value)
      own == NodeDigestSizes[name][2]
      size == IF NodeIsGiven(a, 4) THEN NodeInt(a[4]) \div 8 ELSE own
  IN IF name = "" THEN NodeThrowDigest(s, a[2].value)
     ELSE IF size # own /\ name \notin NodeDigestLong THEN NodeThrow(s, "TypeError", N("ERR_CRYPTO_INVALID_DIGEST"), N("Digest method not supported"))
     ELSE NodeJob(s, nt, N("HASHREQUEST"), a, [kind |-> "hash", digest |-> name, data |-> WebSourceBytes(s, a[3]), size |-> size, isPlain |-> name # "legacy" /\ ~NodeIsGiven(a, 5) /\ ~NodeIsGiven(a, 6)])
NodeBases_crypto_TurboShakeJob == <<"CryptoJob", "Async">>
Node_crypto_TurboShakeJob_new(s, nt, a) ==
  NodeJob(s, nt, N("DERIVEBITSREQUEST"), a, [kind |-> "octets", octets |-> SpongeRun(WebSourceBytes(s, a[5]), IF a[2].value = N("TurboSHAKE128") THEN 168 ELSE 136, NodeInt(a[3]), 12, NodeInt(a[4]))])
NodeBases_crypto_KangarooTwelveJob == <<"CryptoJob", "Async">>
Node_crypto_KangarooTwelveJob_new(s, nt, a) ==
  NodeJob(s, nt, N("DERIVEBITSREQUEST"), a, [kind |-> "octets", octets |-> SpongeTree(WebSourceBytes(s, a[5]), IF a[2].value = N("KT128") THEN 168 ELSE 136, NodeOctetsOr(s, a[3]), NodeInt(a[4]))])
NodeBases_crypto_HmacJob == <<"CryptoJob", "Async">>
Node_crypto_HmacJob_new(s, nt, a) ==
  LET name == NodeDigestNow(s, a[3].value) IN
  IF name = "" THEN NodeThrowDigest(s, a[3].value)
  ELSE NodeJob(s, nt, N("SIGNREQUEST"), a, [kind |-> "hmac", digest |-> name, key |-> Slots(s, a[4]).secret, data |-> WebSourceBytes(s, a[5]), isVerified |-> NodeInt(a[2]) = 1, signature |-> NodeOctetsOr(s, Arg(a, 6))])
NodeBases_crypto_KmacJob == <<"CryptoJob", "Async">>
Node_crypto_KmacJob_new(s, nt, a) ==
  NodeJob(s, nt, N("SIGNREQUEST"), a,
          [kind |-> "kmac", key |-> Slots(s, a[3]).secret, name |-> IF a[4].value = N("KMAC128") THEN "KMAC128" ELSE "KMAC256", custom |-> NodeOctetsOr(s, a[5]), size |-> NodeInt(a[6]), data |-> WebSourceBytes(s, a[7]),
           isVerified |-> NodeInt(a[2]) = 1, signature |-> NodeOctetsOr(s, Arg(a, 8))])

\* The memory that OpenSSL keeps apart is ordinary memory where --secure-heap doesn't ask for it.
Node_crypto_secureBuffer(s, this, a) == LET made == StreamBytes(s, Repeat(0, NodeInt(a[1]))) IN Ok(made.s, made.v)
Node_crypto_secureHeapUsed(s, this, a) == IF NodeFlag(s, N("--secure-heap")) \notin {Undefined, Num(PosZero)} THEN NodeStop(N("crypto"), "--secure-heap") ELSE Ok(s, BigInt(BigIntOf(FALSE, <<>>)))
Node_crypto_testFipsCrypto(s, this, a) == Ok(s, False)
Node_crypto_timingSafeEqual(s, this, a) ==
  LET Refuse(name) == NodeThrow(s, "TypeError", N("ERR_INVALID_ARG_TYPE"), N("The \"") \o name \o N("\" argument must be an instance of ArrayBuffer, Buffer, TypedArray, or DataView."))
      one == WebSourceBytes(s, a[1])
      other == WebSourceBytes(s, a[2])
  IN IF ~WebIsSource(s, Arg(a, 1)) THEN Refuse(N("buf1")) ELSE IF ~WebIsSource(s, Arg(a, 2)) THEN Refuse(N("buf2"))
     ELSE IF Len(one) # Len(other) THEN NodeThrow(s, "RangeError", N("ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH"), N("Input buffers must have the same byte length")) ELSE Ok(s, Bool(one = other))

NodeFillOctets(s, v, from, octets) == IF O(s, v).class = "arrayBuffer" THEN SetBufferBytes(s, v, from, octets) ELSE NodePutBytes(s, v, from, octets)
Node_crypto_randomFillSync(s, this, a) == LET octets == CryptoRandom(s, NodeInt(a[3])) IN IF NodeInt(a[3]) = 0 THEN Ok(s, Undefined) ELSE Ok(NodeFillOctets(octets.s, a[1], NodeInt(a[2]), octets.v), Undefined)
NodeBases_crypto_RandomBytesJob == <<"CryptoJob", "Async">>
Node_crypto_RandomBytesJob_new(s, nt, a) == NodeJob(s, nt, N("RANDOMBYTESREQUEST"), a, [kind |-> "random", buffer |-> a[2], from |-> NodeInt(a[3]), size |-> NodeInt(a[4])])
NodeBases_crypto_SecretKeyGenJob == <<"CryptoJob", "Async">>
Node_crypto_SecretKeyGenJob_new(s, nt, a) == NodeJob(s, nt, N("KEYGENREQUEST"), a, [kind |-> "secret", bits |-> NodeInt(a[2]), isWeb |-> NodeInt(a[1]) = 2, algorithm |-> Arg(a, 3), uses |-> Arg(a, 4), isExtractable |-> Arg(a, 5)])
NodeWorkSecret(s, work) ==
  LET bits == work.bits
      size == IF work.isWeb THEN (bits + 7) \div 8 ELSE bits \div 8
      octets == CryptoRandom(s, size)
      whole == IF size = 0 THEN <<>> ELSE octets.v
      unused == 8 * size - bits
      kept == IF ~work.isWeb \/ unused = 0 THEN whole ELSE [whole EXCEPT ![size] = @ - (@ % (2 ^ unused))]
      made == IF work.isWeb THEN NodeCryptoKey(octets.s, NodeKeySecret, kept, work.algorithm, work.uses, work.isExtractable) ELSE NodeKeyHandle(octets.s, [type |-> NodeKeySecret, secret |-> kept])
  IN NodeJobDid(made.s, made.v)

\* The keys that a job takes: a handle or octets.
NodeHashJobDigest(s, units, Do(_)) == LET name == NodeDigestNow(s, units) IN IF name = "" THEN NodeThrowDigest(s, units) ELSE Do(name)
NodeThrowLength(s) == NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_KEYLEN"), N("Invalid key length"))
NodeBases_crypto_HKDFJob == <<"CryptoJob", "Async">>
Node_crypto_HKDFJob_new(s, nt, a) ==
  LET size == NodeInt(a[6])
      Do(name) == IF name # "legacy" /\ size > 255 * NodeDigestSizes[name][2] THEN NodeThrowLength(s)
                  ELSE NodeJob(s, nt, N("DERIVEBITSREQUEST"), a, [kind |-> "expand", digest |-> name, key |-> NodeSecretOf(s, a[3]), salt |-> WebSourceBytes(s, a[4]), info |-> WebSourceBytes(s, a[5]), size |-> size])
  IN NodeHashJobDigest(s, a[2].value, Do)
NodeWorkExpand(s, work) ==
  LET message == N("HKDF derivation failed") IN
  IF work.digest = "legacy" THEN NodeJobDidLack(s, message, NodeSslUnsupported)
  ELSE IF work.size = 0 \/ work.digest \in NodeDigestLong THEN NodeJobDidRefuse(s, message) ELSE NodeJobDidBytes(s, ExpandKey(work.digest, work.key, work.salt, work.info, work.size))
NodeBases_crypto_PBKDF2Job == <<"CryptoJob", "Async">>
Node_crypto_PBKDF2Job_new(s, nt, a) ==
  LET Do(name) == NodeJob(s, nt, N("PBKDF2REQUEST"), a, [kind |-> "stretch", digest |-> name, key |-> NodeSecretOf(s, a[2]), salt |-> WebSourceBytes(s, a[3]), rounds |-> NodeInt(a[4]), size |-> NodeInt(a[5])])
  IN NodeHashJobDigest(s, a[6].value, Do)
NodeWorkStretch(s, work) ==
  LET message == N("PBKDF2 derivation failed") IN
  IF work.digest = "legacy" THEN NodeJobDidLack(s, message, NodeSslUnsupported)
  ELSE IF work.digest \in NodeDigestLong THEN NodeJobDidLack(s, message, NodeSsl(N("1C8000B7"), N("Provider routines"), <<>>, N("xof digests not allowed")))
  ELSE IF work.size = 0 THEN NodeJobDidRefuse(s, message) ELSE NodeJobDidBytes(s, StretchKey(work.digest, work.key, work.salt, work.rounds, work.size))
NodeBases_crypto_Argon2Job == <<"CryptoJob", "Async">>
Node_crypto_Argon2Job_new(s, nt, a) ==
  NodeJob(s, nt, N("ARGON2REQUEST"), a, [kind |-> "argon", key |-> NodeSecretOf(s, a[2]), salt |-> WebSourceBytes(s, a[3]), lanes |-> NodeInt(a[4]), size |-> NodeInt(a[5]), memory |-> NodeInt(a[6]), passes |-> NodeInt(a[7]),
                                         secret |-> WebSourceBytes(s, a[8]), extra |-> WebSourceBytes(s, a[9]), type |-> NodeInt(a[10])])
NodeWorkArgon(s, work) ==
  LET Refuse(number, reason) == LET ssl == NodeSsl(number, N("Provider routines"), <<>>, reason) IN NodeJobDidFail(s, NodeFault(N("Argon2 derivation failed"), ssl, <<ssl.text>>))
  IN IF work.size = 0 THEN NodeJobDidBytes(s, <<>>) ELSE IF Len(work.salt) < 8 THEN Refuse(N("1C800070"), N("invalid salt length")) ELSE IF work.passes = 0 THEN Refuse(N("1C80007B"), N("invalid iteration count"))
     ELSE IF work.lanes \notin 1..16777215 THEN Refuse(N("1C8000EA"), N("invalid thread pool size")) ELSE IF work.memory \div 8 < work.lanes THEN Refuse(N("1C8000EB"), N("invalid memory size"))
     ELSE IF work.size < 4 THEN Refuse(N("1C8000D9"), N("invalid output length"))
     ELSE NodeJobDidBytes(s, ArgonOf(work.type, work.key, work.salt, work.lanes, work.memory, work.passes, work.secret, work.extra, work.size))

\* scrypt (RFC 7914), whose words are two halves, the highest first.
ScryptTurns == <<<<5, 1, 13, 7>>, <<9, 5, 1, 9>>, <<13, 9, 5, 13>>, <<1, 13, 9, 18>>>>
ScryptColumns == <<<<1, 5, 9, 13>>, <<6, 10, 14, 2>>, <<11, 15, 3, 7>>, <<16, 4, 8, 12>>>>
ScryptRows == <<<<1, 2, 3, 4>>, <<6, 7, 8, 5>>, <<11, 12, 9, 10>>, <<16, 13, 14, 15>>>>
ScryptQuarter(v, places) ==
  LET Turn(word, one, other, count) == WebWhole(DigestXor(word, NodeLeft(DigestSum(<<one, other>>), count)))
      b == Turn(v[places[2]], v[places[1]], v[places[4]], 7)
      c == Turn(v[places[3]], b, v[places[1]], 9)
      d == Turn(v[places[4]], c, b, 13)
  IN [v EXCEPT ![places[1]] = Turn(v[places[1]], d, c, 18), ![places[2]] = b, ![places[3]] = c, ![places[4]] = d]
ScryptSalsa(words) == LET done == WebFold(ScryptQuarter, words, FoldLeftSeq(Repeat(ScryptColumns \o ScryptRows, 4))) IN WebWhole([i \in 1..16 |-> DigestSum(<<words[i], done[i]>>)])
ScryptXor(one, other) == WebWhole([i \in DOMAIN one |-> WebWhole(DigestXor(one[i], other[i]))])
\* A block is 2 * size runs of 16 words.
ScryptMix(block) ==
  LET count == Len(block)
      Step(done, i) == Append(done, ScryptSalsa(ScryptXor(IF i = 1 THEN block[count] ELSE done[i - 1], block[i])))
      mixed == WebFold(Step, <<>>, [i \in 1..count |-> i])
  IN WebWhole([i \in 1..count |-> IF i <= count \div 2 THEN mixed[2 * i - 1] ELSE mixed[2 * i - count]])
ScryptRuns(octets) == LET words == FoldLeftSeq([i \in 1..(Len(octets) \div 64) |-> <<NodeLowWords(octets, 64 * (i - 1) + 1)>>]) IN WebWhole([i \in DOMAIN words |-> WebWhole([j \in 1..16 |-> WebWhole(words[i][j])])])
ScryptRest(word, count) == ((word[1] % 32768) * 65536 + word[2]) % count
ScryptFill(octets, count) ==
  LET start == ScryptRuns(octets)
      Grow(state, i) == [kept |-> Append(state.kept, state.block), block |-> ScryptMix(state.block)]
      grown == WebFold(Grow, [kept |-> <<>>, block |-> start], [i \in 1..count |-> i])
      Take(block, i) == LET other == grown.kept[ScryptRest(block[Len(block)][1], count) + 1] IN ScryptMix(WebWhole([j \in DOMAIN block |-> ScryptXor(block[j], other[j])]))
      done == WebFold(Take, grown.block, [i \in 1..count |-> i])
  IN ConcatMap(done, NodeLowOctets)
ScryptOf(password, salt, count, block, lanes, size) ==
  LET octets == StretchKey("SHA-256", password, salt, 1, 128 * block * lanes)
      mixed == FoldLeftSeq([i \in 1..lanes |-> ScryptFill(SubSeq(octets, 128 * block * (i - 1) + 1, 128 * block * i), count)])
  IN StretchKey("SHA-256", password, mixed, 1, size)
\* The octets that OpenSSL would take for some parameters, each of which has at most 32 bits.
NodeUintNat(v) == LET high == MathFloor(NumDivide(v.value, NumFromInt(65536))) IN BNAdd(BNShiftLeft(BNFromInt(NumToInt(high)), 16), BNFromInt(NumToInt(NumSub(v.value, NumMul(high, NumFromInt(65536))))))
ScryptMemory(count, block, lanes) == BNMul(BNMulSmall(block, 128), BNAdd(lanes, BNAdd(count, <<2>>)))
NodeBases_crypto_ScryptJob == <<"CryptoJob", "Async">>
Node_crypto_ScryptJob_new(s, nt, a) ==
  LET count == NodeUintNat(a[4])
      block == NodeUintNat(a[5])
      lanes == NodeUintNat(a[6])
      isPower == BNBitLength(count) > 1 /\ BNPow2(BNBitLength(count) - 1) = count
      isLarge == BNCompare(BNMul(block, lanes), BNFromInt(16777215)) > 0 \/ (block = <<1>> /\ BNBitLength(count) > 16)
      isOver == NumLess(a[7].value, BigIntToNumber(BigIntOf(FALSE, ScryptMemory(count, block, lanes))))
      Refuse(text) == NodeThrow(s, "RangeError", N("ERR_CRYPTO_INVALID_SCRYPT_PARAMS"), N("Invalid scrypt params") \o text)
  IN IF ~isPower \/ block = <<>> \/ lanes = <<>> THEN Refuse(<<>>)
     ELSE IF NodeIsFips(s) THEN Refuse(N(": ") \o NodeSslUnsupported.text)
     ELSE IF isLarge \/ isOver THEN Refuse(N(": error:030000AC:digital envelope routines::memory limit exceeded"))
     ELSE NodeJob(s, nt, N("SCRYPTREQUEST"), a, [kind |-> "scrypt", password |-> WebSourceBytes(s, a[2]), salt |-> WebSourceBytes(s, a[3]), count |-> NodeInt(a[4]), block |-> NodeInt(a[5]), lanes |-> NodeInt(a[6]), size |-> NodeInt(a[8])])

\* Primes (BN_generate_prime_ex). A safe one is also prime after its half.
NodeIsPrime(number) ==
  LET isSmall == BNFits(number) /\ BigLess(number, BNFromInt(4000000))
      Divides(small) == BNDivModSmall(number, small)[2] = 0
  IN IF number = <<2>> THEN TRUE ELSE IF ~BNIsOdd(number) \/ number = <<1>> THEN FALSE
     ELSE IF \E i \in DOMAIN RsaSmall : Divides(RsaSmall[i]) THEN \E i \in DOMAIN RsaSmall : number = <<RsaSmall[i]>>
     ELSE isSmall \/ (RsaIsPrime(number, <<2>>) /\ RsaIsPrime(number, <<3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37>>))
NodePrimeAfter(number, step, isSafe) ==
  IF NodeIsPrime(number) /\ (~isSafe \/ NodeIsPrime(BNShiftRight(number, 1))) THEN number ELSE NodePrimeAfter(BNAdd(number, step), step, isSafe)
\* The remainders by small primes rule out most numbers. One is 1 where the prime divides the half.
NodePrimeSieved(number, step, rests, steps, isSafe) ==
  LET Rules(rest) == rest = 0 \/ (isSafe /\ rest = 1)
      Turn(turned) == WebWhole([j \in DOMAIN RsaSmall |-> (turned[j] + steps[j]) % RsaSmall[j]])
  IN IF \E j \in DOMAIN RsaSmall : Rules(rests[j]) THEN NodePrimeSieved(BNAdd(number, step), step, Turn(rests), steps, isSafe)
     ELSE IF NodeIsPrime(number) /\ (~isSafe \/ NodeIsPrime(BNShiftRight(number, 1))) THEN number
     ELSE NodePrimeSieved(BNAdd(number, step), step, Turn(rests), steps, isSafe)
NodePrimeFrom(number, step, isSafe) ==
  LET Rests(value) == WebWhole([j \in DOMAIN RsaSmall |-> BNDivModSmall(value, RsaSmall[j])[2]])
  IN IF BNBitLength(number) < 32 THEN NodePrimeAfter(number, step, isSafe) ELSE NodePrimeSieved(number, step, Rests(number), Rests(step), isSafe)
NodePrimeStart(random, bits, isSafe) ==
  LET low == IF isSafe THEN 4 ELSE 2
      top == IF bits = 2 THEN <<2>> ELSE BNAdd(BNPow2(bits - 1), BNPow2(bits - 2))
      free == IF bits <= 3 THEN <<>> ELSE BNShiftLeft(BNShiftRight(BNLowBits(random, bits - 2), IF isSafe THEN 2 ELSE 1), IF isSafe THEN 2 ELSE 1)
  IN BNAdd(BNAdd(top, free), BNFromInt(IF bits <= 3 THEN 1 ELSE low - 1))
NodeBases_crypto_RandomPrimeJob == <<"CryptoJob", "Async">>
Node_crypto_RandomPrimeJob_new(s, nt, a) ==
  LET bits == NodeInt(a[2])
      add == IF NodeIsGiven(a, 4) THEN BigFrom(WebSourceBytes(s, a[4])) ELSE Absent
      rem == IF NodeIsGiven(a, 5) THEN BigFrom(WebSourceBytes(s, a[5])) ELSE Absent
      isLarge == IF add = Absent THEN FALSE ELSE BNBitLength(add) > bits
      isOver == IF add = Absent \/ rem = Absent THEN FALSE ELSE ~BigLess(rem, add)
      Refuse(text) == NodeThrow(s, "RangeError", N("ERR_OUT_OF_RANGE"), text)
  IN IF isLarge THEN Refuse(N("invalid options.add")) ELSE IF isOver THEN Refuse(N("invalid options.rem"))
     ELSE NodeJob(s, nt, N("RANDOMPRIMEREQUEST"), a, [kind |-> "prime", bits |-> bits, isSafe |-> NodeIsTrue(a[3]), add |-> add, rem |-> rem])
NodeWorkPrime(s, work) ==
  LET random == CryptoRandom(s, (work.bits + 7) \div 8)
      start == NodePrimeStart(BigFrom(random.v), work.bits, work.isSafe)
      drawn == BNAdd(BNPow2(work.bits - 1), IF work.bits < 3 THEN <<1>> ELSE BNAdd(BNShiftLeft(BNShiftRight(BNLowBits(BigFrom(random.v), work.bits - 1), 1), 1), <<1>>))
      rem == IF work.rem # Absent THEN work.rem ELSE IF work.isSafe THEN <<3>> ELSE <<1>>
      based == BNAdd(BNSub(drawn, BigRest(drawn, work.add)), rem)
      from == IF BNBitLength(based) < work.bits \/ BigLess(based, IF work.isSafe THEN <<5>> ELSE <<3>>) THEN BNAdd(based, work.add) ELSE based
      found == IF work.add = Absent THEN NodePrimeFrom(start, IF work.isSafe THEN <<4>> ELSE <<2>>, work.isSafe) ELSE NodePrimeFrom(from, work.add, work.isSafe)
  IN IF work.bits < 2 \/ (work.add = Absent /\ work.isSafe /\ work.bits < 6 /\ work.bits # 3)
     THEN NodeJobDidFail(s, NodeSslFault(NodeSsl(N("01800076"), N("bignum routines"), N("BN_"), N("bits too small"))))
     ELSE NodeJobDidBytes(random.s, BigTo(found, BigSize(found)))
NodeBases_crypto_CheckPrimeJob == <<"CryptoJob", "Async">>
Node_crypto_CheckPrimeJob_new(s, nt, a) ==
  LET isBuffer == O(s, a[2]).class = "arrayBuffer"
      over == (IF isBuffer THEN BufferBlock(s, a[2]).size ELSE NodeLengthOf(s, a[2])) - 67108856
      first == IF over <= 0 THEN <<>> ELSE IF isBuffer THEN BufferBytes(s, a[2], 0, over) ELSE NodeBytesIn(s, a[2], 0, over)
      isLong == \E i \in DOMAIN first : first[i] # 0
  IN IF isLong THEN NodeThrowFault(s, NodeSslFault(NodeSsl(N("01800072"), N("bignum routines"), N("BN_"), N("bignum too long"))))
     ELSE NodeJob(s, nt, N("CHECKPRIMEREQUEST"), a, [kind |-> "isPrime", number |-> BigFrom(WebSourceBytes(s, a[2]))])
