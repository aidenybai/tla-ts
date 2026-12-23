\* The key classes of the crypto binding (crypto_keys.cc). The library makes its own classes below native ones, which it gets in a callback.
NodeHiddenClass(s, id, callback) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"WebNodeHidden", id>>, 0, <<>>, TRUE, Empty, s.realmId))
      prototype == Alloc(f.s, PutProp(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), SV("constructor"), DataDesc(f.v, TRUE, FALSE, TRUE)))
      s1 == SetO(prototype.s, f.v, PutProp(O(prototype.s, f.v), SV("prototype"), DataDesc(prototype.v, TRUE, FALSE, FALSE)))
  IN Call(s1, callback, Undefined, <<f.v>>)
WebNodeHiddenBuiltin(s, f, m, this, a, nt) ==
  LET slots == IF m = "key" THEN [keyHandle |-> a[1]]
               ELSE [cryptoHandle |-> a[1], algorithm |-> a[2], usages |-> Arg(a, 3), isExtractable |-> Arg(a, 4), secondary |-> Arg(a, 5), seed |-> Arg(a, 6)]
  IN IF m = "capture" THEN NodeCaptureTrace(s, Arg(a, 1), Arg(a, 2)) ELSE IF m = "globalConstructor" THEN Ok(s, Undefined) ELSE IF m = "asyncGraph" THEN EsmAsyncGraph(s, this) ELSE OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", slots)
Node_crypto_createNativeKeyObjectClass(s, this, a) == NodeHiddenClass(s, "key", a[1])
Node_crypto_createCryptoKeyClass(s, this, a) == NodeHiddenClass(s, "cryptoKey", a[1])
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
