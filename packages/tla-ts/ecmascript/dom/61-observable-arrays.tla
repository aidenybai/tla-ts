\* Observable array exotic objects (Web IDL §3.10), of which adoptedStyleSheets is one. The handler's slot items is the
\* backing list.
ObservedTraps ==
  <<<<"defineProperty", SV("defineProperty")>>, <<"deleteProperty", SV("deleteProperty")>>, <<"get", SV("get")>>, <<"getOwnPropertyDescriptor", SV("getOwnPropertyDescriptor")>>,
    <<"has", SV("has")>>, <<"ownKeys", SV("ownKeys")>>, <<"preventExtensions", SV("preventExtensions")>>, <<"set", SV("set")>>>>
ObservedMake(s, owner, type) ==
  LET inner == CreateArrayFromList(s, <<>>)
      handler == Alloc(inner.s, MakeObject(Null, "ordinary", [items |-> <<>>, owner |-> owner, t |-> type]))
      Trapped(t, trap) == LET f == WebStep(t, "observed", trap[1]) IN CreateDataProperty(f.s, handler.v, trap[2], f.v).s
  IN ProxyCreate(WebFold(Trapped, handler.s, ObservedTraps), Val(inner), handler.v)
ObservedItems(s, array) == O(s, O(s, array).slots.handler).slots.items
\* Set the length.
ObservedResize(s, handler, length) ==
  LET whole == ToUint32(s, length)
      number == ToNumber(whole.s, length)
      items == O(number.s, handler).slots.items
      isShorter == ~NumLess(NumFromInt(Len(items)), Val(whole).value)
  IN IF IsAbrupt(whole) THEN whole ELSE IF IsAbrupt(number) THEN number
     ELSE IF NumSubtract(Val(whole).value, Val(number).value) # PosZero THEN ThrowError(number.s, "RangeError")
     ELSE IF ~isShorter THEN Ok(number.s, False) ELSE Ok(SetSlots(number.s, handler, [items |-> SubSeq(items, 1, NumToInt(Val(whole).value))]), True)
\* Set the indexed value.
ObservedPut(s, handler, index, v) ==
  LET slots == O(s, handler).slots
      item == WebConvert(s, v, slots.t)
      items == O(item.s, handler).slots.items
  IN IF index > Len(slots.items) THEN Ok(s, False) ELSE IF IsAbrupt(item) THEN item
     ELSE IF ~CssIsConstructed(item.s, slots.owner, Val(item)) THEN WebThrow(item.s, "NotAllowedError")
     ELSE Ok(SetSlots(item.s, handler, [items |-> IF index = Len(items) THEN Append(items, Val(item)) ELSE [items EXCEPT ![index + 1] = Val(item)]]), True)
\* Sets the whole attribute, to values that are converted already.
ObservedFill(s, array, list) ==
  LET handler == O(s, array).slots.handler
      Put(r, v) == IF IsAbrupt(r) THEN r ELSE ObservedPut(r.s, handler, Len(O(r.s, handler).slots.items), v)
      filled == WebFold(Put, Ok(SetSlots(s, handler, [items |-> <<>>]), True), list)
  IN IF IsAbrupt(filled) THEN filled ELSE Ok(filled.s, Undefined)
ObservedTrap(s, handler, trap, args) ==
  LET target == args[1]
      key == Arg(args, 2)
      items == O(s, handler).slots.items
      isLength == key = SV("length")
      isIndex == IsArrayIndex(key)
      index == IF Len(key.value) > 9 THEN Len(items) + 1 ELSE NumToInt(StrToNum(key.value))
      isThere == index < Len(items)
      described == ToPropertyDescriptor(s, Arg(args, 3))
      desc == Val(described)
      own == GetOwnProperty(s, target, key)
      keys == OwnPropertyKeys(s, target)
      isFixed == IF isLength THEN desc.configurable = True \/ desc.enumerable = True ELSE desc.configurable = False \/ desc.enumerable = False
  IN CASE trap = "preventExtensions" -> Ok(s, False)
       [] trap = "ownKeys" -> CreateArrayFromList(keys.s, [i \in DOMAIN items |-> Str(NumToString(NumFromInt(i - 1)))] \o Val(keys))
       [] trap = "defineProperty" ->
            IF IsAbrupt(described) THEN described ELSE IF ~isLength /\ ~isIndex THEN DefineOwnProperty(described.s, target, key, desc)
            ELSE IF IsAccessorDescriptor(desc) \/ isFixed \/ desc.writable = False THEN Ok(described.s, False)
            ELSE IF desc.value = Absent THEN Ok(described.s, True)
            ELSE IF isLength THEN ObservedResize(described.s, handler, desc.value) ELSE ObservedPut(described.s, handler, index, desc.value)
       [] trap = "deleteProperty" ->
            IF isLength THEN Ok(s, False) ELSE IF ~isIndex THEN Delete(s, target, key)
            ELSE IF index # Len(items) - 1 THEN Ok(s, False) ELSE Ok(SetSlots(s, handler, [items |-> SubSeq(items, 1, index)]), True)
       [] trap = "get" -> IF isLength THEN Ok(s, IntV(Len(items))) ELSE IF ~isIndex THEN GetV(s, target, key, Arg(args, 3)) ELSE Ok(s, IF isThere THEN items[index + 1] ELSE Undefined)
       [] trap = "getOwnPropertyDescriptor" ->
            IF isLength THEN FromPropertyDescriptor(s, DataDesc(IntV(Len(items)), TRUE, FALSE, FALSE))
            ELSE IF isIndex THEN FromPropertyDescriptor(s, IF isThere THEN DataDesc(items[index + 1], TRUE, TRUE, TRUE) ELSE Absent)
            ELSE IF IsAbrupt(own) THEN own ELSE FromPropertyDescriptor(own.s, Val(own))
       [] trap = "has" -> IF isLength THEN Ok(s, True) ELSE IF isIndex THEN Ok(s, Bool(isThere)) ELSE HasProperty(s, target, key)
       [] trap = "set" ->
            IF isLength THEN ObservedResize(s, handler, Arg(args, 3)) ELSE IF isIndex THEN ObservedPut(s, handler, index, Arg(args, 3)) ELSE SetV(s, target, key, Arg(args, 3), Arg(args, 4))
