\* Web storage (node_webstorage.cc), whose items are in the order of their keys' octets, as its database keeps them.
Node_webstorage_Storage_new(s, nt, a) ==
  LET made == OrdinaryCreateFromConstructor(s, nt, "ObjectPrototype", "exotic", [isHosted |-> TRUE, iface |-> "storage", items |-> <<>>, symbols |-> <<>>, path |-> a[2].value]) IN
  IF Arg(a, 1) # NodeSymbol("constructor_key_symbol") THEN NodeThrow(s, "TypeError", N("ERR_ILLEGAL_CONSTRUCTOR"), N("Illegal constructor")) ELSE made
NodeStorageGet(s, this, key) ==
  LET slots == Slots(s, this)
      held == SelectSeq(IF IsString(key) THEN slots.items ELSE slots.symbols, LAMBDA pair : pair[1] = key)
  IN IF held = <<>> THEN Absent ELSE held[1][2]
NodeKeyBefore(left, right) == LexLess(NodeBytesOf(left.value, NodeUcs2), NodeBytesOf(right.value, NodeUcs2))
NodeStoragePut(s, this, key, v) ==
  LET text == ToStr(s, v)
      slots == Slots(s, this)
      others == SelectSeq(slots.items, LAMBDA pair : pair[1] # key)
      before == SelectSeq(others, LAMBDA pair : NodeKeyBefore(pair[1], key))
      items == before \o <<<<key, Val(text)>>>> \o SubSeq(others, Len(before) + 1, Len(others))
      size == WebFold(LAMBDA sum, pair : sum + 2 * (Len(pair[1].value) + Len(pair[2].value)), 0, items)
      class == NodeExport(text.s, N("QuotaExceededError"))
      full == Construct(class.s, class.v, <<SV("Setting the value exceeded the quota")>>, class.v)
  IN IF IsAbrupt(text) THEN text
     ELSE IF ~IsString(key) THEN Ok(SetSlots(text.s, this, [symbols |-> Append(SelectSeq(slots.symbols, LAMBDA pair : pair[1] # key), <<key, Val(text)>>)]), True)
     ELSE IF size > 10485760 THEN (IF IsAbrupt(full) THEN full ELSE ThrowValue(full.s, Val(full))) ELSE Ok(SetSlots(text.s, this, [items |-> items]), True)
NodeStorageDrop(s, this, key) ==
  LET slots == Slots(s, this)
      Differs(pair) == pair[1] # key
  IN SetSlots(s, this, [items |-> SelectSeq(slots.items, Differs), symbols |-> SelectSeq(slots.symbols, Differs)])
NodeStorageExotic(s, m, this, a) ==
  LET key == Arg(a, 1)
      proto == O(s, this).proto
      isHidden == IF proto = Null THEN Ok(s, False) ELSE HasProperty(s, proto, key)
      held == NodeStorageGet(s, this, key)
  IN CASE m = "getOwn" -> IF IsAbrupt(isHidden) THEN isHidden ELSE Ok(s, IF Val(isHidden) = True \/ held = Absent THEN Absent ELSE DataDesc(held, TRUE, TRUE, TRUE))
       [] m = "keys" -> LET slots == Slots(s, this) IN Ok(s, [i \in DOMAIN slots.items |-> slots.items[i][1]] \o [i \in DOMAIN slots.symbols |-> slots.symbols[i][1]])
       [] m = "proto" -> Ok(s, proto)
       [] m = "set" -> NodeStoragePut(s, this, key, a[2])
       [] m = "delete" -> Ok(NodeStorageDrop(s, this, key), True)
       [] m = "define" -> IF a[2].value = Absent THEN Ok(s, True) ELSE NodeStoragePut(s, this, key, a[2].value)
       [] OTHER -> Ok(s, False)
NodeStorageCall(s, a, count, message, Do(_, _)) ==
  LET key == ToStr(s, Arg(a, 1)) IN
  IF Len(a) < count THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), message) ELSE IF IsAbrupt(key) THEN key ELSE Do(key.s, Val(key))
Node_webstorage_Storage_length_get(s, this) == Ok(s, IntV(Len(Slots(s, this).items)))
Node_webstorage_Storage_clear(s, this, a) == Ok(SetSlots(s, this, [items |-> <<>>]), Undefined)
Node_webstorage_Storage_getItem(s, this, a) ==
  NodeStorageCall(s, a, 1, N("Failed to execute 'getItem' on 'Storage': 1 argument required"),
                  LAMBDA t, key : Ok(t, LET held == NodeStorageGet(t, this, key) IN IF held = Absent THEN Null ELSE held))
Node_webstorage_Storage_removeItem(s, this, a) ==
  NodeStorageCall(s, a, 1, N("Failed to execute 'removeItem' on 'Storage': 1 argument required"), LAMBDA t, key : Ok(NodeStorageDrop(t, this, key), Undefined))
Node_webstorage_Storage_setItem(s, this, a) ==
  NodeStorageCall(s, a, 2, N("Failed to execute 'setItem' on 'Storage': 2 arguments required"),
                  LAMBDA t, key : LET put == NodeStoragePut(t, this, key, a[2]) IN IF IsAbrupt(put) THEN put ELSE Ok(put.s, Undefined))
Node_webstorage_Storage_key(s, this, a) ==
  LET index == ToInt32(s, Arg(a, 1))
      items == Slots(s, this).items
      at == NodeInt(Val(index)) + 1
  IN IF Len(a) < 1 THEN NodeThrow(s, "TypeError", N("ERR_MISSING_ARGS"), N("Failed to execute 'key' on 'Storage': 1 argument required"))
     ELSE IF IsAbrupt(index) THEN index ELSE Ok(index.s, IF at \in 1 .. Len(items) THEN items[at][1] ELSE Null)
NodeValue_webstorage_kConstructorKey(s) == [s |-> s, v |-> NodeSymbol("constructor_key_symbol")]
