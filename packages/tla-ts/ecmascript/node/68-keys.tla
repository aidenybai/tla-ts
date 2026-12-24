\* The handles of keys (crypto_keys.cc), each with its type and what it holds: a secret's octets.
NodeKeyHandle(s, fields) == LET made == Construct(s, NodeField(s, "crypto", N("KeyObjectHandle")), <<>>, NodeField(s, "crypto", N("KeyObjectHandle"))) IN [s |-> SetSlots(made.s, Val(made), fields), v |-> Val(made)]
Node_crypto_KeyObjectHandle_new(s, nt, a) == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "ordinary", [type |-> 0 - 1])
Node_crypto_KeyObjectHandle_init(s, this, a) ==
  LET isJwk == IsNumber(Arg(a, 3)) /\ NodeInt(Arg(a, 3)) = 2
      given == Get(s, a[2], SV("k"))
  IN IF NodeInt(a[1]) # 0 THEN NodeStop(N("crypto"), "asymmetric keys")
     ELSE IF ~isJwk THEN Ok(SetSlots(s, this, [type |-> 0, secret |-> WebSourceBytes(s, a[2])]), Undefined)
     ELSE IF IsAbrupt(given) THEN given ELSE IF ~IsString(Val(given)) THEN NodeThrow(given.s, "TypeError", N("ERR_CRYPTO_INVALID_JWK"), N("Invalid JWK secret key format"))
     ELSE Ok(SetSlots(given.s, this, [type |-> 0, secret |-> NodeBytesOf(Val(given).value, NodeBase64)]), Undefined)
Node_crypto_KeyObjectHandle_getKeyType(s, this, a) == Ok(s, IntV(Slots(s, this).type))
Node_crypto_KeyObjectHandle_getSymmetricKeySize(s, this, a) == Ok(s, IntV(Len(Slots(s, this).secret)))
Node_crypto_KeyObjectHandle_export(s, this, a) == NodeEncoded(s, Slots(s, this).secret, NodeRaw)
Node_crypto_KeyObjectHandle_exportJwk(s, this, a) ==
  Ok(SetO(s, a[1], PutProp(PutProp(O(s, a[1]), SV("kty"), DataDesc(SV("oct"), TRUE, TRUE, TRUE)), SV("k"), DataDesc(Str(NodeTextOf(Slots(s, this).secret, NodeBase64Url)), TRUE, TRUE, TRUE))), a[1])
Node_crypto_KeyObjectHandle_equals(s, this, a) == Ok(s, Bool(Slots(s, this).secret = Slots(s, a[1]).secret))
Node_crypto_KeyObjectHandle_keyDetail(s, this, a) == Ok(NodeSet(s, a[1], N("length"), IntV(8 * Len(Slots(s, this).secret))), a[1])
