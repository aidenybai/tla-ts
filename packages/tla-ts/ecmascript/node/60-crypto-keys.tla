\* The key classes of the crypto binding (crypto_keys.cc). The library makes its own classes below native ones, which it gets in a callback.
NodeHiddenClass(s, id, callback) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"WebNodeHidden", id>>, 0, <<>>, TRUE, Empty, s.realmId))
      prototype == Alloc(f.s, PutProp(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), SV("constructor"), DataDesc(f.v, TRUE, FALSE, TRUE)))
      s1 == SetO(prototype.s, f.v, PutProp(O(prototype.s, f.v), SV("prototype"), DataDesc(prototype.v, TRUE, FALSE, FALSE)))
  IN Call(s1, callback, Undefined, <<f.v>>)
WebNodeHiddenBuiltin(s, f, m, this, a, nt) ==
  LET slots == IF m = "key" THEN [keyHandle |-> a[1]]
               ELSE [cryptoHandle |-> a[1], algorithm |-> a[2], usages |-> Arg(a, 3), isExtractable |-> Arg(a, 4), secondary |-> Arg(a, 5), seed |-> Arg(a, 6)]
  IN IF m = "verifyError" THEN NodeExchangeCheck(s, this) ELSE IF m \in NodeBlobMethods THEN NodeBlobCall(s, m, this, a) ELSE IF m = "capture" THEN NodeCaptureTrace(s, Arg(a, 1), Arg(a, 2)) ELSE IF m = "globalConstructor" THEN Ok(s, Undefined) ELSE IF m = "asyncGraph" THEN EsmAsyncGraph(s, this)
     ELSE IF m = "certificate" THEN NodeConstructCertificate(s, nt, a) ELSE OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", slots)
\* The other classes that the callback gives make the keys that messages bring.
Node_crypto_createNativeKeyObjectClass(s, this, a) ==
  LET given == NodeHiddenClass(s, "key", a[1])
      Take(r, i) == LET class == Get(r.s, Val(given), Index(NumFromInt(i))) IN IF IsAbrupt(class) THEN class ELSE NodeKeep(class.s, <<"secretKeyClass", "publicKeyClass", "privateKeyClass">>[i], Val(class))
  IN IF IsAbrupt(given) THEN given ELSE Ok(WebFold(Take, given, <<1, 2, 3>>).s, Val(given))
\* The second class that the callback gives makes the keys of jobs.
Node_crypto_createCryptoKeyClass(s, this, a) ==
  LET given == NodeHiddenClass(s, "cryptoKey", a[1])
      class == Get(given.s, Val(given), SV("1"))
  IN IF IsAbrupt(given) THEN given ELSE IF IsAbrupt(class) THEN class ELSE Ok(NodeKeep(class.s, "cryptoKeyClass", Val(class)).s, Val(given))
NodeHasSlot(s, v, name) == IF IsObject(v) THEN name \in DOMAIN O(s, v).slots ELSE FALSE
Node_crypto_isKeyObject(s, this, a) == Ok(s, Bool(NodeHasSlot(s, a[1], "keyHandle")))
Node_crypto_isCryptoKey(s, this, a) == Ok(s, Bool(NodeHasSlot(s, a[1], "cryptoHandle")))
NodeKeyType(s, handle) == IntV(Slots(s, handle).type)
Node_crypto_getKeyObjectSlots(s, this, a) ==
  IF ~NodeHasSlot(s, a[1], "keyHandle") THEN NodeThrow(s, "TypeError", N("ERR_INVALID_THIS"), N("Value of \"this\" must be of type KeyObject"))
  ELSE LET handle == Slots(s, a[1]).keyHandle IN CreateArrayFromList(s, <<NodeKeyType(s, handle), handle>>)
Node_crypto_getCryptoKeySlots(s, this, a) ==
  LET slots == Slots(s, a[1]) IN
  IF ~NodeHasSlot(s, a[1], "cryptoHandle") THEN NodeThrow(s, "TypeError", N("ERR_INVALID_THIS"), N("Value of \"this\" must be of type CryptoKey"))
  ELSE CreateArrayFromList(s, <<NodeKeyType(s, slots.cryptoHandle), slots.isExtractable, slots.algorithm, slots.usages, slots.cryptoHandle, slots.secondary, slots.seed>>)
\* No connection reads the certificates that the loading thread would find.
Node_crypto_startLoadingCertificatesOffThread(s, this, a) == Ok(s, Undefined)
\* How often the program turned FIPS mode on or off.
Node_crypto_getFipsCryptoGeneration(s, this, a) == Ok(s, BigInt(BigIntOf(FALSE, BNFromInt(NodeState(s).fips))))
\* FIPS mode needs a provider that this build of Node lacks, so OpenSSL finds no algorithm then. The mode is on while the number of its changes is odd.
NodeIsFips(s) == NodeState(s).fips % 2 = 1
NodeListAlgorithms(s, shape) == IF ~NodeIsFips(s) THEN NodeGiveShape(s, shape) ELSE IF shape.k = "array" THEN CreateArrayFromList(s, <<>>) ELSE NodeBare(s, <<>>)
Node_crypto_getFipsCrypto(s, this, a) == Ok(s, IntV(NodeState(s).fips % 2))
Node_crypto_setFipsCrypto(s, this, a) == Ok(IF (ToBoolean(Arg(a, 1)) = True) = NodeIsFips(s) THEN s ELSE SetNode(s, [fips |-> NodeState(s).fips + 1]), Undefined)
\* Its OpenSSL has one engine, which loads others.
Node_crypto_setEngine(s, this, a) == Ok(s, Bool(a[1].value = N("dynamic")))
Node_crypto_setupFipsIndicatorChannel(s, this, a) == Ok(s, Undefined)
Node_crypto_getHashes(s, this, a) == NodeListAlgorithms(s, NodeShape_crypto_getHashes)
Node_crypto_getCachedAliases(s, this, a) == NodeListAlgorithms(s, NodeShape_crypto_getCachedAliases)
Node_crypto_getCiphers(s, this, a) == NodeListAlgorithms(s, NodeShape_crypto_getCiphers)
Node_crypto_getSSLCiphers(s, this, a) ==
  LET ssl == NodeSsl(N("0A0000A1"), N("SSL routines"), N("SSL_"), N("library has no ciphers"))
      fault == [ssl EXCEPT !.code = N("ERR_SSL_LIBRARY_HAS_NO_CIPHERS")]
  IN IF NodeIsFips(s) THEN NodeThrowFault(s, NodeFault(ssl.text, fault, <<ssl.text>>)) ELSE NodeGiveShape(s, NodeShape_crypto_getSSLCiphers)
Node_crypto_getCurves(s, this, a) == NodeListAlgorithms(s, NodeShape_crypto_getCurves)
Node_crypto_getOpenSSLSecLevelCrypto(s, this, a) == NodeGiveShape(s, NodeShape_crypto_getOpenSSLSecLevelCrypto)
